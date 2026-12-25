import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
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
    setTitleBarTheme: (theme) => ipcRenderer.send(IPC.titleBarTheme, theme),
    setUnsavedCount: (n) => ipcRenderer.send(IPC.unsavedCount, n),
    onCloseRequest: (cb) => subscribe(IPC.closeRequest, cb),
    forceClose: () => ipcRenderer.send(IPC.forceClose),
    paste: () => ipcRenderer.send(IPC.paste),
    printToPdf: (html, options) => ipcRenderer.invoke(IPC.printToPdf, html, options),
    printHtml: (html, options) => ipcRenderer.invoke(IPC.printHtml, html, options),
    checkForUpdates: () => ipcRenderer.invoke(IPC.checkUpdates),
    installUpdate: () => ipcRenderer.invoke(IPC.installUpdate),
    onUpdateAvailable: (cb) => subscribe(IPC.updateAvailable, cb),
    onUpdateProgress: (cb) => subscribe(IPC.updateProgress, cb),
    takeUpdatedTo: () => ipcRenderer.invoke(IPC.updatedTo),
    setUpdateState: (state) => ipcRenderer.send(IPC.updateState, state),
    openReleasePage: (url) => ipcRenderer.invoke(IPC.openReleasePage, url),
    openLogs: () => ipcRenderer.invoke(IPC.openLogs),
    logError: (message, detail) => ipcRenderer.send(IPC.logError, message, detail),
    associations: () => ipcRenderer.invoke(IPC.associations),
    setAssociated: (associated) => ipcRenderer.invoke(IPC.setAssociated, associated)
  },
  invoke: (channel, ...args) => {
    if (typeof channel !== 'string' || !channel.startsWith('mod:')) {
      return Promise.reject(new Error(`Canal no permitido: ${String(channel)}`))
    }
    return ipcRenderer.invoke(channel, ...args)
  },
  files: {
    openDialog: () => ipcRenderer.invoke(IPC.filesOpenDialog),
    open: (path) => ipcRenderer.invoke(IPC.filesOpen, path),
    readBytes: (path) => ipcRenderer.invoke(IPC.filesReadBytes, path),
    create: (kind) => ipcRenderer.invoke(IPC.filesCreate, kind),
    createFrom: (kind, suggestedName, data) => ipcRenderer.invoke(IPC.filesCreateFrom, kind, suggestedName, data),
    save: (path, data, expected) => ipcRenderer.invoke(IPC.filesSave, path, data, expected),
    saveAs: (options, data) => ipcRenderer.invoke(IPC.filesSaveAs, options, data),
    saveMany: (options, files) => ipcRenderer.invoke(IPC.filesSaveMany, options, files),
    pick: (options) => ipcRenderer.invoke(IPC.filesPick, options),
    // Las rutas se obtienen aquí (no en la interfaz): solo valen objetos File reales del sistema.
    openDropped: (files) => ipcRenderer.invoke(IPC.filesGrantDropped, files.map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
    rename: (path, newName) => ipcRenderer.invoke(IPC.filesRename, path, newName),
    duplicate: (path) => ipcRenderer.invoke(IPC.filesDuplicate, path),
    trash: (path) => ipcRenderer.invoke(IPC.filesTrash, path),
    versions: (path) => ipcRenderer.invoke(IPC.filesVersions, path),
    versionBytes: (path, id) => ipcRenderer.invoke(IPC.filesVersionBytes, path, id),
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
    save: (snapshot, data) => ipcRenderer.invoke(IPC.recoverySave, snapshot, data),
    read: (id) => ipcRenderer.invoke(IPC.recoveryRead, id),
    discard: (id) => ipcRenderer.invoke(IPC.recoveryDiscard, id)
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC.settingsGet),
    update: (patch) => ipcRenderer.invoke(IPC.settingsUpdate, patch),
    onChange: (cb) => subscribe(IPC.settingsChanged, cb)
  }
}

contextBridge.exposeInMainWorld('astra', api)
