import { app, BrowserWindow, dialog, ipcMain, shell, type OpenDialogOptions } from 'electron'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { IPC } from '@shared/api'
import type { DocKind, FileStamp, LibraryState, Settings } from '@shared/types'
import { AstraError, attempt } from '@core/errors'
import { atomicWrite } from '@core/files/atomic'
import { createDocument, duplicateDocument, openDocument, renameDocument } from '@core/files/documents'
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
import { firstFreeName } from '@core/files/names'
import { discardSnapshot, listSnapshots } from '@core/files/recovery'
import { scanFolder } from '@core/files/scan'
import { DEFAULT_FORMAT, FORMATS, OPENABLE_EXTENSIONS, formatFromExtension } from '@core/formats/registry'
import { mergeSettings } from '@core/settings'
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
  mica: boolean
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

function requirePath(value: unknown): string {
  if (typeof value !== 'string' || !path.isAbsolute(value)) {
    throw new AstraError('access-denied', 'Ruta no válida.')
  }
  return path.resolve(value)
}

export function registerIpc(ctx: MainContext) {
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

  ipcMain.handle(IPC.takePendingOpens, () => ctx.pendingOpens.splice(0))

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

  ipcMain.handle(IPC.filesRename, (_e, p: unknown, newName: unknown) =>
    attempt(async () => {
      const from = granted(p)
      if (typeof newName !== 'string') throw new AstraError('invalid-name', 'Nombre no válido.')
      const to = await renameDocument(from, newName)
      grant(to)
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
  ipcMain.handle(IPC.recoveryDiscard, (_e, id: unknown) =>
    typeof id === 'string' ? discardSnapshot(ctx.dirs.recovery, id) : undefined
  )

  // ── Ajustes ───────────────────────────────────────────────────────────────
  ipcMain.handle(IPC.settingsGet, () => ctx.settings.get())
  ipcMain.handle(IPC.settingsUpdate, async (_e, patch: Partial<Settings>) => {
    const next = await ctx.settings.update((s) => mergeSettings(s, patch ?? {}))
    send(IPC.settingsChanged, next)
    return next
  })
}
