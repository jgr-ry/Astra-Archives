import { app, BrowserWindow, dialog, ipcMain, shell, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { IPC } from '@shared/api'
import type { DocKind, FileFilter, FileStamp, LibraryState, PrintOptions, Settings } from '@shared/types'
import { AstraError, attempt } from '@core/errors'
import { atomicWrite, listVersions, moveVersions, readVersion } from '@core/files/atomic'
import { createDocument, createDocumentFrom, duplicateDocument, openDocument, renameDocument } from '@core/files/documents'
import {
  addFolder,
  forgetPath,
  isPathGranted,
  removeFolder,
  removeRecent,
  renamePath,
  samePath,
  setFavorite,
  touchRecent
} from '@core/files/library'
import { firstFreeName, validateFileName } from '@core/files/names'
import { discardSnapshot, listSnapshots, readSnapshot, saveSnapshot } from '@core/files/recovery'
import { scanFolder } from '@core/files/scan'
import { DEFAULT_FORMAT, FORMATS, OPENABLE_EXTENSIONS, formatFromExtension } from '@core/formats/registry'
import { mergeSettings } from '@core/settings'
import { registerModules } from './modules'
import { associate, associationsAvailable, dissociate, isAssociated } from './associations'
import { log, logDir } from './log'
import { printHtml, printHtmlToPdf } from './print'
import { takeUpdatedTo, updateMessage, type Updater } from './updates'
import type { JsonStore } from './store'
import type { FileWatcher } from './watcher'

export interface MainContext {
  window: () => BrowserWindow | null
  library: JsonStore<LibraryState>
  settings: JsonStore<Settings>
  watcher: FileWatcher
  dirs: { versions: string; recovery: string }
  /** Rutas concedidas en esta sesión (diálogos, argumentos de inicio). */
  granted: Set<string>
  pendingOpens: string[]
  /** La interfaz ya ha recogido los archivos del inicio y escucha los siguientes. */
  uiReady: boolean
  mica: boolean
  /** Pestañas con cambios sin guardar, según la interfaz. */
  unsaved: number
  /** El usuario confirmó cerrar sin guardar. */
  allowClose: boolean
  /** La interfaz tiene algo a medias (un diálogo, una presentación): no es momento de reiniciar. */
  updateHold: boolean
  /** Archivos abiertos, para volver a abrirlos tras una actualización. */
  openFiles: string[]
}

const NEW_NAMES: Record<DocKind, string> = {
  document: 'Documento sin título',
  spreadsheet: 'Libro sin título',
  presentation: 'Presentación sin título',
  pdf: 'PDF sin título'
}

const DIALOG_FILTERS: OpenDialogOptions['filters'] = [
  { name: 'Todos los compatibles', extensions: OPENABLE_EXTENSIONS },
  { name: 'Documentos', extensions: ['docx', 'odt', 'doc'] },
  { name: 'Hojas de cálculo', extensions: ['xlsx', 'csv', 'ods', 'xls'] },
  { name: 'Presentaciones', extensions: ['pptx', 'odp', 'ppt'] },
  { name: 'PDF', extensions: ['pdf'] }
]

function sanitizeFilters(raw: unknown): FileFilter[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((f): f is FileFilter => !!f && typeof f.name === 'string' && Array.isArray(f.extensions))
    .map((f) => ({
      name: f.name.slice(0, 80),
      extensions: f.extensions.filter((e) => typeof e === 'string' && /^[a-z0-9*]{1,10}$/i.test(e))
    }))
}

function requireBytes(value: unknown): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new AstraError('unknown', 'Contenido no válido.')
  return value
}

function requirePath(value: unknown): string {
  if (typeof value !== 'string' || !path.isAbsolute(value)) {
    throw new AstraError('access-denied', 'Ruta no válida.')
  }
  return path.resolve(value)
}

export function registerIpc(ctx: MainContext, updater: Updater) {
  const send = (channel: string, payload: unknown) => ctx.window()?.webContents.send(channel, payload)

  const updateLibrary = async (fn: (l: LibraryState) => LibraryState) => {
    const lib = await ctx.library.update(fn)
    send(IPC.libraryChanged, lib)
    return lib
  }

  /** Única puerta de acceso al disco desde la interfaz. */
  const granted = (value: unknown): string => {
    const p = requirePath(value)
    if (!isPathGranted(ctx.library.get(), ctx.granted, p)) {
      throw new AstraError('access-denied', 'Astra Archives solo abre archivos que tú has elegido.')
    }
    return p
  }

  const grant = (p: string) => ctx.granted.add(path.resolve(p))

  // ── Aplicación ────────────────────────────────────────────────────────────
  ipcMain.handle(IPC.appInfo, () => ({
    version: app.getVersion(),
    platform: process.platform,
    mica: ctx.mica,
    documentsDir: app.getPath('documents')
  }))

  ipcMain.handle(IPC.takePendingOpens, () => {
    ctx.uiReady = true
    return ctx.pendingOpens.splice(0)
  })

  ipcMain.on(IPC.unsavedCount, (_e, n: unknown) => {
    ctx.unsaved = typeof n === 'number' && n > 0 ? Math.floor(n) : 0
  })
  // Pegar desde un menú propio de la interfaz: la acción la inicia el usuario y el contenido solo
  // llega al elemento con el foco como un pegado normal (la interfaz no puede leer el portapapeles).
  ipcMain.on(IPC.paste, (e) => {
    if (e.sender === ctx.window()?.webContents) e.sender.paste()
  })
  ipcMain.on(IPC.forceClose, () => {
    ctx.allowClose = true
    ctx.window()?.close()
  })

  ipcMain.handle(IPC.checkUpdates, () => updater.check())
  ipcMain.handle(IPC.installUpdate, () =>
    attempt(async () => {
      try {
        await updater.install()
      } catch (err) {
        throw new AstraError('unknown', updateMessage(err))
      }
    })
  )
  ipcMain.handle(IPC.updatedTo, () => takeUpdatedTo())
  ipcMain.on(IPC.updateState, (_e, state: { hold?: unknown; files?: unknown } | undefined) => {
    ctx.updateHold = state?.hold !== false
    ctx.openFiles = (Array.isArray(state?.files) ? state.files : [])
      .filter((f): f is string => typeof f === 'string' && path.isAbsolute(f) && isPathGranted(ctx.library.get(), ctx.granted, f))
      .slice(0, 50)
  })
  ipcMain.handle(IPC.openReleasePage, async (_e, url: unknown) => {
    if (typeof url === 'string' && /^https:\/\/github\.com\//.test(url)) await shell.openExternal(url)
  })
  ipcMain.handle(IPC.openLogs, async () => {
    await shell.openPath(logDir())
  })
  ipcMain.on(IPC.logError, (_e, message: unknown, detail: unknown) => {
    log('error', 'interfaz', String(message).slice(0, 2000), detail === undefined ? undefined : String(detail).slice(0, 8000))
  })
  const associationState = async () => ({ available: associationsAvailable(), associated: await isAssociated() })
  ipcMain.handle(IPC.associations, associationState)
  ipcMain.handle(IPC.setAssociated, (_e, value: unknown) =>
    attempt(async () => {
      try {
        if (value === true) await associate()
        else await dissociate()
      } catch (err) {
        throw new AstraError('unknown', 'No se ha podido cambiar la asociación de archivos.', String(err))
      }
      return associationState()
    })
  )

  ipcMain.handle(IPC.printHtml, (_e, html: unknown, options: PrintOptions | undefined) =>
    attempt(async () => {
      if (typeof html !== 'string') throw new AstraError('unknown', 'Documento no válido para imprimir.')
      try {
        await printHtml(html, options ?? {})
      } catch (err) {
        throw new AstraError('unknown', 'No se ha podido imprimir.', String(err))
      }
    })
  )

  ipcMain.handle(IPC.printToPdf, (_e, html: unknown, options: PrintOptions | undefined) =>
    attempt(async () => {
      if (typeof html !== 'string') throw new AstraError('unknown', 'Documento no válido para exportar.')
      try {
        return await printHtmlToPdf(html, options ?? {})
      } catch (err) {
        throw new AstraError('unknown', 'No se ha podido generar el PDF.', String(err))
      }
    })
  )

  ipcMain.on(IPC.titleBarTheme, (_e, theme: { dark?: unknown }) => {
    const win = ctx.window()
    if (!win || process.platform !== 'win32') return
    try {
      win.setTitleBarOverlay({ color: '#00000000', symbolColor: theme?.dark ? '#f5f5f7' : '#1d1d1f', height: 44 })
    } catch {
      // Ventanas sin overlay: no hay nada que ajustar.
    }
  })

  // ── Archivos ──────────────────────────────────────────────────────────────
  ipcMain.handle(IPC.filesOpenDialog, () =>
    attempt(async () => {
      const win = ctx.window()
      const options: OpenDialogOptions = {
        title: 'Abrir',
        properties: ['openFile', 'multiSelections'],
        filters: DIALOG_FILTERS
      }
      const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (res.canceled) return []
      res.filePaths.forEach(grant)
      return res.filePaths.map((p) => path.resolve(p))
    })
  )

  ipcMain.handle(IPC.filesOpen, (_e, p: unknown) =>
    attempt(async () => {
      const filePath = granted(p)
      const { file } = await openDocument(filePath)
      await updateLibrary((l) => touchRecent(l, filePath, file.format.kind))
      return file
    })
  )

  ipcMain.handle(IPC.filesReadBytes, (_e, p: unknown) =>
    attempt(async () => new Uint8Array(await fs.readFile(granted(p))))
  )

  ipcMain.handle(IPC.filesCreate, (_e, kind: DocKind) =>
    attempt(async () => {
      if (!(kind in NEW_NAMES)) throw new AstraError('unsupported', 'Tipo de documento desconocido.')
      const format = FORMATS[DEFAULT_FORMAT[kind]]
      const suggested = await firstFreeName(app.getPath('documents'), NEW_NAMES[kind], format.extension)
      const win = ctx.window()
      const options = {
        title: `Crear ${format.label.toLowerCase()}`,
        defaultPath: suggested,
        buttonLabel: 'Crear',
        filters: [{ name: format.label, extensions: [format.extension] }]
      }
      const res = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
      if (res.canceled || !res.filePath) return null
      // El diálogo de Windows ya pidió confirmación si el nombre existía; aun así no se sobrescribe:
      // createDocument falla con 'exists' y la interfaz lo explica.
      const file = await createDocument(kind, res.filePath)
      grant(file.path)
      await updateLibrary((l) => touchRecent(l, file.path, kind))
      return file
    })
  )

  ipcMain.handle(IPC.filesCreateFrom, (_e, kind: DocKind, suggestedName: unknown, data: unknown) =>
    attempt(async () => {
      if (!(kind in NEW_NAMES)) throw new AstraError('unsupported', 'Tipo de documento desconocido.')
      const bytes = requireBytes(data)
      const format = FORMATS[DEFAULT_FORMAT[kind]]
      const stem = typeof suggestedName === 'string' && suggestedName.trim() ? validateFileName(suggestedName) : NEW_NAMES[kind]
      const suggested = await firstFreeName(app.getPath('documents'), stem, format.extension)
      const win = ctx.window()
      const options = {
        title: `Crear ${format.label.toLowerCase()}`,
        defaultPath: suggested,
        buttonLabel: 'Crear',
        filters: [{ name: format.label, extensions: [format.extension] }]
      }
      const res = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
      if (res.canceled || !res.filePath) return null
      const file = await createDocumentFrom(kind, res.filePath, bytes)
      grant(file.path)
      await updateLibrary((l) => touchRecent(l, file.path, kind))
      return file
    })
  )

  ipcMain.handle(IPC.filesSave, (_e, p: unknown, data: unknown, expected: FileStamp | null) =>
    attempt(async () => {
      const filePath = granted(p)
      if (!(data instanceof Uint8Array)) throw new AstraError('unknown', 'Contenido no válido.')
      const stamp = await atomicWrite(filePath, data, {
        expectedStamp: expected ?? undefined,
        versionsDir: ctx.dirs.versions,
        versionsToKeep: ctx.settings.get().versionsToKeep
      })
      ctx.watcher.acknowledge(filePath, stamp)
      return stamp
    })
  )

  ipcMain.handle(IPC.filesSaveAs, (_e, options: { title?: unknown; defaultName?: unknown; filters?: unknown }, data: unknown) =>
    attempt(async () => {
      const bytes = requireBytes(data)
      const filters = sanitizeFilters(options?.filters)
      const defaultName = typeof options?.defaultName === 'string' ? options.defaultName : 'Sin título'
      const base = path.isAbsolute(defaultName) ? defaultName : path.join(app.getPath('documents'), path.basename(defaultName))
      const win = ctx.window()
      const dialogOptions: SaveDialogOptions = {
        title: typeof options?.title === 'string' ? options.title : 'Guardar como',
        defaultPath: base,
        filters
      }
      const res = win ? await dialog.showSaveDialog(win, dialogOptions) : await dialog.showSaveDialog(dialogOptions)
      if (res.canceled || !res.filePath) return null
      let target = path.resolve(res.filePath)
      const ext = filters[0]?.extensions[0]
      if (ext && ext !== '*' && path.extname(target).toLowerCase() !== `.${ext.toLowerCase()}`) target += `.${ext}`
      // El diálogo de Windows ya pidió confirmación si el archivo existía: se guarda versión previa.
      const stamp = await atomicWrite(target, bytes, {
        versionsDir: ctx.dirs.versions,
        versionsToKeep: ctx.settings.get().versionsToKeep
      })
      grant(target)
      ctx.watcher.acknowledge(target, stamp)
      const format = formatFromExtension(target)
      if (format && format.support !== 'unsupported') await updateLibrary((l) => touchRecent(l, target, format.kind))
      return { path: target, name: path.basename(target), stamp }
    })
  )

  ipcMain.handle(IPC.filesSaveMany, (_e, options: { title?: unknown }, files: unknown) =>
    attempt(async () => {
      if (!Array.isArray(files) || files.length === 0) throw new AstraError('unknown', 'No hay archivos que guardar.')
      const win = ctx.window()
      const dialogOptions: OpenDialogOptions = {
        title: typeof options?.title === 'string' ? options.title : 'Elegir carpeta',
        properties: ['openDirectory', 'createDirectory'],
        buttonLabel: 'Guardar aquí'
      }
      const res = win ? await dialog.showOpenDialog(win, dialogOptions) : await dialog.showOpenDialog(dialogOptions)
      if (res.canceled || !res.filePaths[0]) return null
      const folder = path.resolve(res.filePaths[0])
      const written: string[] = []
      for (const f of files as { name?: unknown; data?: unknown }[]) {
        const name = validateFileName(typeof f?.name === 'string' ? f.name : 'archivo')
        const ext = path.extname(name).replace('.', '')
        const target = await firstFreeName(folder, path.basename(name, path.extname(name)), ext || 'bin')
        await atomicWrite(target, requireBytes(f?.data), { overwrite: false })
        grant(target)
        written.push(target)
      }
      return written
    })
  )

  ipcMain.handle(IPC.filesPick, (_e, options: { title?: unknown; filters?: unknown; multiple?: unknown }) =>
    attempt(async () => {
      const win = ctx.window()
      const dialogOptions: OpenDialogOptions = {
        title: typeof options?.title === 'string' ? options.title : 'Elegir archivo',
        properties: options?.multiple === true ? ['openFile', 'multiSelections'] : ['openFile'],
        filters: sanitizeFilters(options?.filters)
      }
      const res = win ? await dialog.showOpenDialog(win, dialogOptions) : await dialog.showOpenDialog(dialogOptions)
      if (res.canceled) return []
      const out = []
      for (const p of res.filePaths) {
        const st = await fs.stat(p)
        if (st.size > 512 * 1024 * 1024) throw new AstraError('too-large', `«${path.basename(p)}» es demasiado grande.`)
        grant(p)
        out.push({ path: path.resolve(p), name: path.basename(p), bytes: new Uint8Array(await fs.readFile(p)) })
      }
      return out
    })
  )

  ipcMain.handle(IPC.filesGrantDropped, (_e, paths: unknown) =>
    attempt(async () => {
      if (!Array.isArray(paths)) return []
      const out: string[] = []
      for (const p of paths.slice(0, 50)) {
        if (typeof p !== 'string' || !path.isAbsolute(p)) continue
        const st = await fs.stat(p).catch(() => null)
        if (!st?.isFile()) continue
        grant(p)
        out.push(path.resolve(p))
      }
      return out
    })
  )

  ipcMain.handle(IPC.filesRename, (_e, p: unknown, newName: unknown) =>
    attempt(async () => {
      const from = granted(p)
      if (typeof newName !== 'string') throw new AstraError('invalid-name', 'Nombre no válido.')
      const to = await renameDocument(from, newName)
      grant(to)
      // El historial de versiones acompaña al archivo renombrado.
      await moveVersions(ctx.dirs.versions, from, to).catch(() => undefined)
      ctx.watcher.unwatch(from)
      await updateLibrary((l) => renamePath(l, from, to))
      return to
    })
  )

  ipcMain.handle(IPC.filesDuplicate, (_e, p: unknown) =>
    attempt(async () => {
      const copy = await duplicateDocument(granted(p))
      grant(copy)
      const format = formatFromExtension(copy)
      if (format) await updateLibrary((l) => touchRecent(l, copy, format.kind))
      return copy
    })
  )

  ipcMain.handle(IPC.filesTrash, (_e, p: unknown) =>
    attempt(async () => {
      const filePath = granted(p)
      ctx.watcher.unwatch(filePath)
      try {
        await shell.trashItem(filePath)
      } catch (err) {
        throw new AstraError(
          'locked',
          'No se ha podido mover a la papelera. Puede que el archivo esté abierto en otra aplicación.',
          String(err)
        )
      }
      ctx.granted.delete(filePath)
      await updateLibrary((l) => forgetPath(l, filePath))
    })
  )

  ipcMain.handle(IPC.filesVersions, (_e, p: unknown) => attempt(() => listVersions(ctx.dirs.versions, granted(p))))
  ipcMain.handle(IPC.filesVersionBytes, (_e, p: unknown, id: unknown) =>
    attempt(() => readVersion(ctx.dirs.versions, granted(p), typeof id === 'string' ? id : ''))
  )

  ipcMain.handle(IPC.filesShowInFolder, (_e, p: unknown) => {
    try {
      shell.showItemInFolder(granted(p))
    } catch {
      // Ruta no concedida: no se hace nada.
    }
  })

  ipcMain.handle(IPC.filesWatch, (_e, p: unknown, stamp: FileStamp) => {
    try {
      ctx.watcher.watch(granted(p), stamp)
    } catch {
      // Ruta no concedida: no se vigila.
    }
  })

  ipcMain.handle(IPC.filesUnwatch, (_e, p: unknown) => {
    if (typeof p === 'string') ctx.watcher.unwatch(p)
  })

  // ── Biblioteca ────────────────────────────────────────────────────────────
  ipcMain.handle(IPC.libraryGet, () => ctx.library.get())

  ipcMain.handle(IPC.librarySetFavorite, async (_e, p: unknown, favorite: unknown) => {
    const filePath = granted(p)
    await updateLibrary((l) => setFavorite(l, filePath, favorite === true))
  })

  ipcMain.handle(IPC.libraryRemoveRecent, async (_e, p: unknown) => {
    if (typeof p === 'string') await updateLibrary((l) => removeRecent(l, p))
  })

  ipcMain.handle(IPC.libraryAddFolder, () =>
    attempt(async () => {
      const win = ctx.window()
      const options: OpenDialogOptions = { title: 'Añadir carpeta', properties: ['openDirectory'] }
      const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (res.canceled || !res.filePaths[0]) return null
      const folder = path.resolve(res.filePaths[0])
      await updateLibrary((l) => addFolder(l, folder))
      return folder
    })
  )

  ipcMain.handle(IPC.libraryRemoveFolder, async (_e, p: unknown) => {
    if (typeof p === 'string') await updateLibrary((l) => removeFolder(l, p))
  })

  ipcMain.handle(IPC.libraryScanFolder, (_e, p: unknown) =>
    attempt(async () => {
      const folder = requirePath(p)
      if (!ctx.library.get().folders.some((f) => samePath(f, folder))) {
        throw new AstraError('access-denied', 'Esa carpeta no está en tu biblioteca.')
      }
      return scanFolder(folder)
    })
  )

  // ── Recuperación ──────────────────────────────────────────────────────────
  ipcMain.handle(IPC.recoveryList, () => listSnapshots(ctx.dirs.recovery))
  ipcMain.handle(
    IPC.recoverySave,
    async (_e, snap: { id: string; originalPath: string | null; title: string; kind: DocKind; format: string }, data: unknown) => {
      if (!snap || typeof snap.id !== 'string' || typeof snap.title !== 'string') return
      await saveSnapshot(
        ctx.dirs.recovery,
        {
          id: snap.id,
          originalPath: typeof snap.originalPath === 'string' ? snap.originalPath : null,
          title: snap.title.slice(0, 200),
          kind: snap.kind,
          format: String(snap.format).slice(0, 10)
        },
        requireBytes(data)
      )
    }
  )
  ipcMain.handle(IPC.recoveryRead, (_e, id: unknown) =>
    attempt(async () => {
      if (typeof id !== 'string') throw new AstraError('not-found', 'Instantánea no válida.')
      const list = await listSnapshots(ctx.dirs.recovery)
      const snap = list.find((s) => s.id === id)
      if (!snap) throw new AstraError('not-found', 'La copia de recuperación ya no existe.')
      // El documento original vuelve a ser accesible para poder guardarlo encima.
      if (snap.originalPath) grant(snap.originalPath)
      return readSnapshot(ctx.dirs.recovery, id)
    })
  )
  ipcMain.handle(IPC.recoveryDiscard, (_e, id: unknown) =>
    typeof id === 'string' ? discardSnapshot(ctx.dirs.recovery, id) : undefined
  )

  // ── Ajustes ───────────────────────────────────────────────────────────────
  ipcMain.handle(IPC.settingsGet, () => ctx.settings.get())
  registerModules(ctx)
  ipcMain.handle(IPC.settingsUpdate, async (_e, patch: Partial<Settings>) => {
    const next = await ctx.settings.update((s) => mergeSettings(s, patch ?? {}))
    send(IPC.settingsChanged, next)
    return next
  })
}
