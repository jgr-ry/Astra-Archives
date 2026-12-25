import type { FileFilter, PickedFile, PrintOptions, SavedFile } from '@shared/types'
import type { Tab } from '../state/store'

/**
 * Contrato entre la aplicación y cada editor (documentos, hojas, presentaciones, PDF).
 *
 * La aplicación se encarga de: leer el archivo, pestañas, guardar (Ctrl S), guardar como
 * (Ctrl Mayús S), exportar a PDF, imprimir, copias de recuperación, avisos de cambios sin
 * guardar y de cambios externos. El editor solo edita y sabe convertir su contenido a bytes.
 */
export interface EditorHandle {
  /** Termina los ajustes que el editor tenga a medias, para que entren en lo que se va a guardar. */
  settle?(): Promise<void>
  /** Contenido actual en el formato del archivo abierto (docx, xlsx, pptx, csv o pdf). */
  serialize(): Promise<Uint8Array>
  /**
   * HTML autocontenido (estilos e imágenes incrustados, sin scripts) para exportar a PDF
   * e imprimir. Las páginas se definen con @page. Opcional si el editor implementa exportPdf.
   */
  toPrintableHtml?(): Promise<{ html: string; options?: PrintOptions }>
  /** Exportación a PDF propia (p. ej. el módulo PDF devuelve el propio documento). */
  exportPdf?(): Promise<Uint8Array>
}

export interface EditorServices {
  toast(tone: 'info' | 'error' | 'success', title: string, detail?: string): void
  /** Elegir archivos (imágenes, PDF…). Muestra él mismo el error si falla. Lista vacía si cancela. */
  pickFiles(options: { title?: string; filters: FileFilter[]; multiple?: boolean }): Promise<PickedFile[]>
  /** Guardar un archivo nuevo con diálogo. `null` si cancela o falla (el error ya se mostró). */
  saveFile(options: { title?: string; defaultName: string; filters: FileFilter[] }, data: Uint8Array): Promise<SavedFile | null>
  /** Guardar varios archivos en una carpeta elegida (p. ej. páginas como imágenes). */
  saveMany(options: { title?: string }, files: { name: string; data: Uint8Array }[]): Promise<string[] | null>
  /** HTML → PDF con el motor de la aplicación. `null` si falla (el error ya se mostró). */
  printToPdf(html: string, options?: PrintOptions): Promise<Uint8Array | null>
  /** Abrir archivos en pestañas nuevas. */
  openPaths(paths: string[]): Promise<void>
  /**
   * Pega el portapapeles en el elemento con el foco, como «Pegar» del menú nativo: llega un evento
   * `paste` normal. Sirve para las opciones «Pegar» de los menús propios de los editores.
   */
  paste(): void
}

export interface EditorProps {
  tab: Tab
  /** Contenido inicial: el archivo en disco o, al recuperar, la copia de recuperación. */
  bytes: Uint8Array
  /** Avisa de si hay cambios sin guardar respecto a lo último guardado. */
  setDirty(dirty: boolean): void
  /** Registra (o retira con null) las funciones de guardado y exportación. */
  register(handle: EditorHandle | null): void
  services: EditorServices
}
