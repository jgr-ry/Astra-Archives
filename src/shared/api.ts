import type {
  AppInfo,
  AssociationState,
  FileFilter,
  UpdateInfo,
  UpdateOffer,
  UpdateProgress,
  PickedFile,
  PrintOptions,
  SavedFile,
  DocKind,
  FileStamp,
  FileVersion,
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
    /** Número de pestañas con cambios sin guardar; con más de 0, cerrar la ventana pide confirmación. */
    setUnsavedCount(n: number): void
    onCloseRequest(cb: () => void): () => void
    /** Cierra la ventana aunque haya cambios sin guardar (el usuario ya lo confirmó). */
    forceClose(): void
    /** Pega en el elemento con el foco (evento «paste» normal), como «Pegar» del menú nativo. */
    paste(): void
    /** Convierte HTML autocontenido en PDF con el motor de la aplicación, sin red ni JavaScript. */
    printToPdf(html: string, options?: PrintOptions): Promise<Result<Uint8Array>>
    /** Abre el diálogo de impresión de Windows para un HTML autocontenido. */
    printHtml(html: string, options?: PrintOptions): Promise<Result<void>>
    /** Consulta si hay una versión nueva (usa Internet). */
    checkForUpdates(): Promise<UpdateInfo>
    /** Descarga la versión encontrada, la comprueba y la instala: si sale bien, la aplicación se reinicia. */
    installUpdate(): Promise<Result<void>>
    onUpdateAvailable(cb: (offer: UpdateOffer) => void): () => void
    onUpdateProgress(cb: (p: UpdateProgress) => void): () => void
    /** Versión a la que se acaba de actualizar (una sola vez), para contar las novedades. */
    takeUpdatedTo(): Promise<string | null>
    /** Si reiniciar ahora haría perder algo a medias, y qué archivos volver a abrir después. */
    setUpdateState(state: { hold: boolean; files: string[] }): void
    /** Abre en el navegador la página de descarga de una versión (solo github.com). */
    openReleasePage(url: string): Promise<void>
    /** Abre la carpeta de registros de diagnóstico. */
    openLogs(): Promise<void>
    /** Anota un error de la interfaz en el registro local. */
    logError(message: string, detail?: string): void
    associations(): Promise<AssociationState>
    setAssociated(associated: boolean): Promise<Result<AssociationState>>
  }
  /** Canales propios de cada módulo; solo se admiten los que empiezan por 'mod:'. */
  invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T>
  files: {
    openDialog(): Promise<Result<string[]>>
    open(path: string): Promise<Result<OpenedFile>>
    readBytes(path: string): Promise<Result<Uint8Array>>
    /** Pide ubicación y crea un documento vacío. `null` si el usuario cancela. */
    create(kind: DocKind): Promise<Result<OpenedFile | null>>
    /** Pide ubicación y crea un documento a partir de una plantilla (contenido ya generado). */
    createFrom(kind: DocKind, suggestedName: string, data: Uint8Array): Promise<Result<OpenedFile | null>>
    save(path: string, data: Uint8Array, expected: FileStamp | null): Promise<Result<FileStamp>>
    /**
     * Pide destino y escribe un archivo nuevo («Guardar como», «Exportar»). Si el usuario elige un
     * archivo existente, Windows ya le ha pedido confirmación para reemplazarlo. `null` si cancela.
     */
    saveAs(options: { title?: string; defaultName: string; filters: FileFilter[] }, data: Uint8Array): Promise<Result<SavedFile | null>>
    /** Pide una carpeta y escribe varios archivos con nombres libres (nunca sobrescribe). Devuelve las rutas. */
    saveMany(options: { title?: string }, files: { name: string; data: Uint8Array }[]): Promise<Result<string[] | null>>
    /** Pide uno o varios archivos y devuelve su contenido. Lista vacía si cancela. */
    pick(options: { title?: string; filters: FileFilter[]; multiple?: boolean }): Promise<Result<PickedFile[]>>
    /**
     * Archivos soltados sobre la ventana desde el Explorador: se autoriza su acceso (el usuario los
     * ha elegido al arrastrarlos) y se devuelven sus rutas.
     */
    openDropped(files: File[]): Promise<Result<string[]>>
    rename(path: string, newName: string): Promise<Result<string>>
    duplicate(path: string): Promise<Result<string>>
    /** Versiones anteriores guardadas automáticamente al sobrescribir el archivo (más reciente primero). */
    versions(path: string): Promise<Result<FileVersion[]>>
    versionBytes(path: string, id: string): Promise<Result<Uint8Array>>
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
    save(
      snapshot: { id: string; originalPath: string | null; title: string; kind: DocKind; format: string },
      data: Uint8Array
    ): Promise<void>
    read(id: string): Promise<Result<Uint8Array>>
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
  unsavedCount: 'app:unsaved-count',
  closeRequest: 'app:close-request',
  forceClose: 'app:force-close',
  paste: 'app:paste',
  printToPdf: 'app:print-to-pdf',
  printHtml: 'app:print-html',
  checkUpdates: 'app:check-updates',
  installUpdate: 'app:install-update',
  updateAvailable: 'app:update-available',
  updateProgress: 'app:update-progress',
  updatedTo: 'app:updated-to',
  updateState: 'app:update-state',
  openReleasePage: 'app:open-release-page',
  openLogs: 'app:open-logs',
  logError: 'app:log-error',
  associations: 'app:associations',
  setAssociated: 'app:set-associated',
  filesCreateFrom: 'files:create-from',
  filesSaveAs: 'files:save-as',
  filesSaveMany: 'files:save-many',
  filesPick: 'files:pick',
  filesGrantDropped: 'files:grant-dropped',
  recoverySave: 'recovery:save',
  recoveryRead: 'recovery:read',
  filesOpenDialog: 'files:open-dialog',
  filesOpen: 'files:open',
  filesReadBytes: 'files:read-bytes',
  filesCreate: 'files:create',
  filesSave: 'files:save',
  filesRename: 'files:rename',
  filesDuplicate: 'files:duplicate',
  filesTrash: 'files:trash',
  filesVersions: 'files:versions',
  filesVersionBytes: 'files:version-bytes',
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
