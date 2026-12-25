import { app, BrowserWindow, Menu, nativeTheme, screen, session, shell } from 'electron'
import { promises as fs, existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { IPC } from '@shared/api'
import { cleanupStaleTemps } from '@core/files/atomic'
import { sanitizeLibrary } from '@core/files/library'
import { formatFromExtension } from '@core/formats/registry'
import { sanitizeSettings } from '@core/settings'
import { MIN_WINDOW, sanitizeWindowState, type WindowState } from '@core/windowState'
import { attachContextMenu } from './contextMenu'
import { installCrashLogging, log } from './log'
import { registerIpc, type MainContext } from './ipc'
import { APP_ORIGIN, registerAppScheme, serveRenderer } from './protocol'
import { JsonStore } from './store'
import { Updater, filesAfterUpdate } from './updates'
import { FileWatcher } from './watcher'

const isDev = !!process.env['ELECTRON_RENDERER_URL']

/** Mica requiere Windows 11 (compilación 22000 o superior). */
function supportsMica(): boolean {
  if (process.platform !== 'win32') return false
  const build = Number(os.release().split('.')[2] ?? 0)
  return build >= 22000
}

/** Archivos pasados por línea de comandos (doble clic en el Explorador o «Abrir con»). */
function filesFromArgv(argv: string[]): string[] {
  return argv
    .slice(app.isPackaged ? 1 : 2)
    .filter((a) => !a.startsWith('-') && formatFromExtension(a) && path.isAbsolute(a) && existsSync(a))
    .map((a) => path.resolve(a))
}

registerAppScheme()

// Las pruebas automáticas usan una carpeta de datos aislada para no tocar la del usuario.
if (process.env['ASTRA_USER_DATA']) app.setPath('userData', process.env['ASTRA_USER_DATA'])

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  let mainWindow: BrowserWindow | null = null
  const ctx: Partial<MainContext> & { pendingOpens: string[]; granted: Set<string> } = {
    pendingOpens: filesFromArgv(process.argv),
    uiReady: false,
    granted: new Set(),
    unsaved: 0,
    allowClose: false,
    updateHold: true,
    openFiles: []
  }
  // Tras una actualización vuelven los archivos que estaban abiertos.
  ctx.pendingOpens.unshift(...filesAfterUpdate().filter((f) => !ctx.pendingOpens.includes(f)))
  ctx.pendingOpens.forEach((p) => ctx.granted.add(p))

  app.on('second-instance', (_e, argv) => {
    const files = filesFromArgv(argv)
    files.forEach((p) => ctx.granted.add(p))
    // Mientras arranca, la interfaz aún no escucha: los recogerá con los del inicio.
    if (!mainWindow || !ctx.uiReady) ctx.pendingOpens.push(...files)
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
      if (files.length && ctx.uiReady) mainWindow.webContents.send(IPC.openRequest, files)
    }
  })

  const createWindow = (settings: JsonStore<import('@shared/types').Settings>, bounds: JsonStore<WindowState>) => {
    const mica = supportsMica()
    ctx.mica = mica
    const dark =
      settings.get().theme === 'dark' || (settings.get().theme === 'system' && nativeTheme.shouldUseDarkColors)

    // La ventana se abre con el tamaño y la posición con que se cerró.
    const saved = sanitizeWindowState(bounds.get(), screen.getAllDisplays().map((d) => d.workArea))
    mainWindow = new BrowserWindow({
      width: saved.width,
      height: saved.height,
      ...(saved.x !== undefined && saved.y !== undefined ? { x: saved.x, y: saved.y } : {}),
      minWidth: MIN_WINDOW.width,
      minHeight: MIN_WINDOW.height,
      show: false,
      title: 'Astra Archives',
      backgroundColor: mica ? '#00000000' : dark ? '#1c1c1e' : '#f5f5f7',
      ...(process.platform === 'win32'
        ? {
            titleBarStyle: 'hidden' as const,
            titleBarOverlay: { color: '#00000000', symbolColor: dark ? '#f5f5f7' : '#1d1d1f', height: 44 },
            ...(mica ? { backgroundMaterial: 'mica' as const } : {})
          }
        : process.platform === 'darwin'
          ? { titleBarStyle: 'hiddenInset' as const }
          : {}),
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: true
      }
    })

    mainWindow.once('ready-to-show', () => {
      if (saved.maximized) mainWindow?.maximize()
      mainWindow?.show()
    })
    const remember = () => {
      const w = mainWindow
      if (!w || w.isDestroyed() || w.isMinimized() || w.isFullScreen()) return
      const b = w.getNormalBounds()
      void bounds.update(() => ({ width: b.width, height: b.height, x: b.x, y: b.y, maximized: w.isMaximized() })).catch(() => undefined)
    }
    let rememberTimer: NodeJS.Timeout | undefined
    const rememberSoon = () => {
      clearTimeout(rememberTimer)
      rememberTimer = setTimeout(remember, 600)
    }
    mainWindow.on('resize', rememberSoon)
    mainWindow.on('move', rememberSoon)
    mainWindow.on('maximize', remember)
    mainWindow.on('unmaximize', remember)
    attachContextMenu(mainWindow)

    // Con cambios sin guardar, cerrar la ventana pregunta antes (la interfaz muestra el diálogo).
    mainWindow.on('close', (event) => {
      if (ctx.allowClose || !ctx.unsaved) return
      event.preventDefault()
      mainWindow?.webContents.send(IPC.closeRequest)
    })
    mainWindow.on('closed', () => {
      mainWindow = null
      ctx.uiReady = false
    })

    // La ventana nunca navega fuera de la aplicación; los enlaces externos se abren en el navegador.
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
    mainWindow.webContents.on('will-navigate', (event, url) => {
      const allowed = isDev ? url.startsWith(process.env['ELECTRON_RENDERER_URL']!) : url.startsWith(APP_ORIGIN)
      if (!allowed) event.preventDefault()
    })

    if (isDev) void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']!)
    else void mainWindow.loadURL(`${APP_ORIGIN}/index.html`)
  }

  void app.whenReady().then(async () => {
    installCrashLogging()
    log('info', 'main', `Inicio de Astra Archives ${app.getVersion()} en ${process.platform} ${os.release()}`)
    app.setAppUserModelId('com.jgrry.astraarchives')
    if (!isDev) serveRenderer(path.join(__dirname, '../renderer'))
    // Sin menú nativo: la aplicación tiene sus propios atajos y así Ctrl +/− no amplía toda la ventana.
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null)

    // Ningún permiso del navegador (cámara, micrófono, ubicación…) se concede a la interfaz, salvo
    // escribir en el portapapeles al copiar y la pantalla completa de las presentaciones. Leer el
    // portapapeles sigue sin estar permitido: el pegado llega solo con Ctrl V.
    const allowed = new Set(['clipboard-sanitized-write', 'fullscreen'])
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)))
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission))

    const userData = app.getPath('userData')
    const dirs = { versions: path.join(userData, 'versiones'), recovery: path.join(userData, 'recuperacion') }
    await fs.mkdir(dirs.versions, { recursive: true })
    await fs.mkdir(dirs.recovery, { recursive: true })
    await cleanupStaleTemps(userData)

    const library = await JsonStore.load(path.join(userData, 'biblioteca.json'), sanitizeLibrary)
    const settings = await JsonStore.load(path.join(userData, 'ajustes.json'), sanitizeSettings)
    const windowState = await JsonStore.load(path.join(userData, 'ventana.json'), (raw) =>
      sanitizeWindowState(raw, screen.getAllDisplays().map((d) => d.workArea))
    )
    const watcher = new FileWatcher((event) => mainWindow?.webContents.send(IPC.filesExternalChange, event))

    Object.assign(ctx, { library, settings, watcher, dirs, window: () => mainWindow })
    const updater = new Updater(ctx as MainContext)
    registerIpc(ctx as MainContext, updater)
    createWindow(settings, windowState)
    updater.start()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(settings, windowState)
    })
    app.on('before-quit', () => {
      watcher.dispose()
      updater.stop()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
