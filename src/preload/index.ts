import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type AstraApi } from '../shared/api'

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: AstraApi = {
  app: {
    info: () => ipcRenderer.invoke(IPC.appInfo),
    takePendingOpens: () => ipcRenderer.invoke(IPC.takePendingOpens),
    onOpenRequest: (cb) => subscribe(IPC.openRequest, cb),
    setTitleBarTheme: (theme) => ipcRenderer.send(IPC.titleBarTheme, theme)
  },
  files: {
    openDialog: () => ipcRenderer.invoke(IPC.filesOpenDialog),
    open: (path) => ipcRenderer.invoke(IPC.filesOpen, path),
    readBytes: (path) => ipcRenderer.invoke(IPC.filesReadBytes, path),
    create: (kind) => ipcRenderer.invoke(IPC.filesCreate, kind),
    save: (path, data, expected) => ipcRenderer.invoke(IPC.filesSave, path, data, expected),
    rename: (path, newName) => ipcRenderer.invoke(IPC.filesRename, path, newName),
    duplicate: (path) => ipcRenderer.invoke(IPC.filesDuplicate, path),
    trash: (path) => ipcRenderer.invoke(IPC.filesTrash, path),
    showInFolder: (path) => ipcRenderer.invoke(IPC.filesShowInFolder, path),
    watch: (path, stamp) => ipcRenderer.invoke(IPC.filesWatch, path, stamp),
    unwatch: (path) => ipcRenderer.invoke(IPC.filesUnwatch, path),
    onExternalChange: (cb) => subscribe(IPC.filesExternalChange, cb)
  },
  library: {
    get: () => ipcRenderer.invoke(IPC.libraryGet),
    onChange: (cb) => subscribe(IPC.libraryChanged, cb),
    setFavorite: (path, favorite) => ipcRenderer.invoke(IPC.librarySetFavorite, path, favorite),
    removeRecent: (path) => ipcRenderer.invoke(IPC.libraryRemoveRecent, path),
    addFolder: () => ipcRenderer.invoke(IPC.libraryAddFolder),
    removeFolder: (path) => ipcRenderer.invoke(IPC.libraryRemoveFolder, path),
    scanFolder: (path) => ipcRenderer.invoke(IPC.libraryScanFolder, path)
  },
  recovery: {
    list: () => ipcRenderer.invoke(IPC.recoveryList),
    discard: (id) => ipcRenderer.invoke(IPC.recoveryDiscard, id)
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC.settingsGet),
    update: (patch) => ipcRenderer.invoke(IPC.settingsUpdate, patch),
    onChange: (cb) => subscribe(IPC.settingsChanged, cb)
  }
}

contextBridge.exposeInMainWorld('astra', api)
