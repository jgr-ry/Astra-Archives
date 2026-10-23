import type {
  AppInfo,
  DocKind,
  FileStamp,
  FolderFile,
  LibraryState,
  OpenedFile,
  RecoverySnapshot,
  Result,
  Settings
} from './types'

/**
 * Contrato entre la interfaz y el proceso principal. La interfaz no tiene acceso
 * a Node ni al disco: todo pasa por aquí, y el proceso principal solo toca rutas
 * que el usuario ha elegido (diálogos, recientes, favoritos o carpetas añadidas).
 */
export interface AstraApi {
  app: {
    info(): Promise<AppInfo>
    /** Rutas recibidas al iniciar (doble clic en un archivo) que aún no se han atendido. */
    takePendingOpens(): Promise<string[]>
    onOpenRequest(cb: (paths: string[]) => void): () => void
    setTitleBarTheme(theme: { dark: boolean }): void
  }
  files: {
    openDialog(): Promise<Result<string[]>>
    open(path: string): Promise<Result<OpenedFile>>
    readBytes(path: string): Promise<Result<Uint8Array>>
    /** Pide ubicación y crea un documento vacío. `null` si el usuario cancela. */
    create(kind: DocKind): Promise<Result<OpenedFile | null>>
    save(path: string, data: Uint8Array, expected: FileStamp | null): Promise<Result<FileStamp>>
    rename(path: string, newName: string): Promise<Result<string>>
    duplicate(path: string): Promise<Result<string>>
    /** Mueve a la papelera de Windows (recuperable). La interfaz pide confirmación antes. */
    trash(path: string): Promise<Result<void>>
    showInFolder(path: string): Promise<void>
    watch(path: string, stamp: FileStamp): Promise<void>
    unwatch(path: string): Promise<void>
    onExternalChange(cb: (event: { path: string; deleted: boolean }) => void): () => void
  }
  library: {
    get(): Promise<LibraryState>
    onChange(cb: (lib: LibraryState) => void): () => void
    setFavorite(path: string, favorite: boolean): Promise<void>
    removeRecent(path: string): Promise<void>
    addFolder(): Promise<Result<string | null>>
    removeFolder(path: string): Promise<void>
    scanFolder(path: string): Promise<Result<FolderFile[]>>
  }
  recovery: {
    list(): Promise<RecoverySnapshot[]>
    discard(id: string): Promise<void>
  }
  settings: {
    get(): Promise<Settings>
    update(patch: Partial<Settings>): Promise<Settings>
    onChange(cb: (s: Settings) => void): () => void
  }
}

/** Nombres de los canales IPC, en un solo sitio para que main y preload no diverjan. */
export const IPC = {
  appInfo: 'app:info',
  takePendingOpens: 'app:take-pending-opens',
  openRequest: 'app:open-request',
  titleBarTheme: 'app:title-bar-theme',
  filesOpenDialog: 'files:open-dialog',
  filesOpen: 'files:open',
  filesReadBytes: 'files:read-bytes',
  filesCreate: 'files:create',
  filesSave: 'files:save',
  filesRename: 'files:rename',
  filesDuplicate: 'files:duplicate',
  filesTrash: 'files:trash',
  filesShowInFolder: 'files:show-in-folder',
  filesWatch: 'files:watch',
  filesUnwatch: 'files:unwatch',
  filesExternalChange: 'files:external-change',
  libraryGet: 'library:get',
  libraryChanged: 'library:changed',
  librarySetFavorite: 'library:set-favorite',
  libraryRemoveRecent: 'library:remove-recent',
  libraryAddFolder: 'library:add-folder',
  libraryRemoveFolder: 'library:remove-folder',
  libraryScanFolder: 'library:scan-folder',
  recoveryList: 'recovery:list',
  recoveryDiscard: 'recovery:discard',
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  settingsChanged: 'settings:changed'
} as const
