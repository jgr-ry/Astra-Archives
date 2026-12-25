/**
 * Tipos compartidos entre el proceso principal, el preload y la interfaz.
 * No importan nada de Node ni de Electron: deben poder usarse en ambos lados.
 */

/** Las cuatro familias de documentos de la suite. */
export type DocKind = 'document' | 'spreadsheet' | 'presentation' | 'pdf'

/** Formatos concretos que la capa de archivos sabe reconocer. */
export type FormatId =
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'pdf'
  | 'csv'
  | 'odt'
  | 'ods'
  | 'odp'
  | 'legacy-ole' // .doc / .xls / .ppt antiguos u OOXML cifrado (contenedor CFB)

export type FormatSupport = 'full' | 'readonly' | 'unsupported'

export interface FormatInfo {
  id: FormatId
  kind: DocKind
  extension: string
  label: string
  /** Qué puede hacer hoy la aplicación con este formato. */
  support: FormatSupport
}

/** Códigos de error estables que la interfaz traduce a mensajes claros. */
export type AstraErrorCode =
  | 'not-found'
  | 'access-denied'
  | 'locked'
  | 'corrupt'
  | 'unsupported'
  | 'encrypted'
  | 'empty'
  | 'too-large'
  | 'exists'
  | 'conflict'
  | 'cancelled'
  | 'invalid-name'
  | 'unknown'

export interface AstraErrorPayload {
  code: AstraErrorCode
  message: string
  detail?: string
}

/** Resultado de las operaciones que cruzan el IPC: nunca lanzan, siempre informan. */
export type Result<T> = { ok: true; value: T } | { ok: false; error: AstraErrorPayload }

/** Huella de un archivo en disco para detectar cambios externos y conflictos. */
export interface FileStamp {
  mtimeMs: number
  size: number
}

/** Versión anterior de un archivo, guardada automáticamente antes de sobrescribirlo. */
export interface FileVersion {
  /** Nombre del archivo de la versión (identificador estable). */
  id: string
  /** Momento en que se guardó (ISO). */
  savedAt: string
  size: number
}

/** Información real extraída del archivo al abrirlo. */
export type FileSummary =
  | { kind: 'document'; paragraphs: number; words: number; preview: string; pageSize?: { widthMm: number; heightMm: number } }
  | { kind: 'spreadsheet'; sheets: { name: string; rows: number; columns: number }[] }
  | { kind: 'presentation'; slides: number; widthIn?: number; heightIn?: number }
  | { kind: 'pdf'; pages: number; title?: string; encrypted: boolean }

export interface OpenedFile {
  path: string
  name: string
  format: FormatInfo
  stamp: FileStamp
  summary: FileSummary
  /** Avisos no bloqueantes, p. ej. extensión que no coincide con el contenido. */
  warnings: string[]
}

export interface LibraryEntry {
  path: string
  name: string
  kind: DocKind
  /** ISO 8601 */
  lastOpenedAt: string
  favorite: boolean
}

export interface LibraryState {
  recents: LibraryEntry[]
  favorites: string[]
  folders: string[]
}

export interface FolderFile {
  path: string
  name: string
  relativePath: string
  kind: DocKind
  size: number
  modifiedAt: string
}

export type ThemePreference = 'system' | 'light' | 'dark'

export interface Settings {
  theme: ThemePreference
  /** Color de acento en formato #rrggbb. */
  accent: string
  /** Segundos entre autoguardados de recuperación; 0 lo desactiva. */
  autosaveSeconds: number
  /** Copias anteriores que se guardan de cada archivo al sobrescribirlo. */
  versionsToKeep: number
  /** Buscar actualizaciones al iniciar y cada 6 horas (la única función que usa Internet). */
  checkUpdates: boolean
  /** Descargarlas de fondo e instalarlas cuando nadie usa el equipo. */
  autoUpdate: boolean
}

export interface RecoverySnapshot {
  id: string
  originalPath: string | null
  title: string
  kind: DocKind
  savedAt: string
  size: number
}

export interface AppInfo {
  version: string
  platform: string
  /** Si la ventana usa el material Mica de Windows 11. */
  mica: boolean
  documentsDir: string
}

/** Opciones para convertir HTML en PDF (ver app.printToPdf). Medidas de pageSize en pulgadas. */
export interface PrintOptions {
  pageSize?: 'A3' | 'A4' | 'A5' | 'Legal' | 'Letter' | 'Tabloid' | { width: number; height: number }
  landscape?: boolean
  /** Por defecto se usan las páginas y márgenes definidos con @page en el CSS. */
  preferCSSPageSize?: boolean
  /** Márgenes en pulgadas; por defecto 0 (los pone el CSS con @page). */
  margins?: { top?: number; bottom?: number; left?: number; right?: number }
}

/** Archivo elegido por el usuario con su contenido (insertar imágenes, unir PDF…). */
export interface PickedFile {
  path: string
  name: string
  bytes: Uint8Array
}

export interface SavedFile {
  path: string
  name: string
  stamp: FileStamp
}

export interface FileFilter {
  name: string
  extensions: string[]
}

export type UpdateInfo =
  | { status: 'available'; current: string; latest: string; notes: string[]; installable: boolean }
  | { status: 'current'; current: string }
  | { status: 'error'; current: string; message: string }

export type UpdateProgress = { kind: 'downloading'; done: number; total: number } | { kind: 'installing' }

/** Aviso de versión nueva. `auto`: se instalará sola; `installable`: esta copia puede instalarla. */
export interface UpdateOffer {
  version: string
  auto: boolean
  installable: boolean
}

export interface AssociationState {
  /** Solo en la versión instalada para Windows. */
  available: boolean
  associated: boolean
}
