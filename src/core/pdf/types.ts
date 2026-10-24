/**
 * Modelo de edición del módulo PDF. Todas las ediciones se acumulan en un `PdfEditState`
 * inmutable (para deshacer/rehacer) y se aplican de una vez al guardar con `buildDocument`.
 *
 * Coordenadas: siempre en el espacio de usuario de la página de origen (puntos PDF, origen
 * abajo a la izquierda), sin la rotación de la página. La interfaz convierte con `makeViewport`;
 * así una anotación sigue en su sitio aunque se gire la página después.
 */

export type Color = [number, number, number]
/** [x0, y0, x1, y1] normalizado (x0 <= x1, y0 <= y1). */
export type Rect = [number, number, number, number]
export type Point = [number, number]
/** Cuadrilátero de QuadPoints: arriba-izquierda, arriba-derecha, abajo-izquierda, abajo-derecha (visuales). */
export type Quad = [number, number, number, number, number, number, number, number]

/** Una página del documento resultante. */
export interface PageInst {
  /** Identificador estable de la página dentro de la sesión. */
  id: string
  /** Índice del documento de origen (0 = el archivo abierto, 1… = PDF insertados); -1 = página en blanco. */
  src: number
  /** Índice de la página dentro del origen (0-based). */
  index: number
  /** Giro añadido por el usuario (múltiplo de 90). */
  rotate: number
  /** Tamaño de la página en blanco, en puntos. */
  size?: [number, number]
  /**
   * Redacción aplicada: id de la imagen (PNG) que sustituye por completo el contenido de la página.
   * El texto, las imágenes y las anotaciones originales de esa página desaparecen del archivo.
   */
  raster?: string
}

interface ItemBase {
  id: string
  /** Rotación visual de la página cuando se creó: el contenido se dibuja derecho respecto a ella. */
  rot: number
}

export type MarkupKind = 'highlight' | 'underline' | 'strikeout'

export type Item =
  | (ItemBase & { kind: MarkupKind; quads: Quad[]; color: Color; opacity: number; comment?: string })
  | (ItemBase & { kind: 'ink'; paths: Point[][]; color: Color; width: number; opacity: number })
  | (ItemBase & { kind: 'text'; rect: Rect; text: string; size: number; color: Color })
  | (ItemBase & { kind: 'rect' | 'ellipse'; rect: Rect; color: Color; width: number; fill: Color | null })
  | (ItemBase & { kind: 'line' | 'arrow'; from: Point; to: Point; color: Color; width: number })
  | (ItemBase & { kind: 'note'; at: Point; text: string; color: Color })
  /** Imagen o firma visual: se dibuja en el contenido de la página al guardar. */
  | (ItemBase & { kind: 'image'; rect: Rect; asset: string; signature?: boolean })

export type ItemKind = Item['kind']

export interface OcrWord {
  text: string
  rect: Rect
}

/** Texto reconocido de una página: capa invisible que hace el PDF buscable. */
export interface OcrPage {
  /** Rotación visual de la página al reconocerla (sentido de lectura). */
  rot: number
  words: OcrWord[]
}

export type StampPosition = 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right'

/** Numeración, encabezado o pie. `{n}` = número de página, `{total}` = total de páginas. */
export interface Stamp {
  id: string
  text: string
  position: StampPosition
  size: number
  color: Color
  /** Distancia al borde, en puntos. */
  margin: number
  /** Primera y última página (1-based, en el orden final). `to` null = hasta el final. */
  from: number
  to: number | null
  /** Número que se muestra en la página `from`. */
  startAt: number
}

/** Marca de agua de texto, centrada en la página. */
export interface Watermark {
  id: string
  text: string
  size: number
  color: Color
  /** 0–1 */
  opacity: number
  diagonal: boolean
  from: number
  to: number | null
}

export type FieldValue = string | boolean | string[]

export interface FormEdits {
  /** Valores por nombre completo de campo. Botones de opción: valor de exportación elegido. */
  values: Record<string, FieldValue>
  /** Convertir los campos en contenido fijo de la página al guardar. */
  flatten: boolean
}

export interface MetaEdits {
  title?: string
  author?: string
  subject?: string
  keywords?: string
  /** Quitar todos los metadatos (diccionario Info y XMP). */
  strip: boolean
}

export interface Permissions {
  print: boolean
  copy: boolean
  modify: boolean
  annotate: boolean
  fillForms: boolean
  assemble: boolean
}

export interface Security {
  /** Contraseña para abrir; vacía = se abre sin contraseña (solo restricciones). */
  userPassword: string
  ownerPassword: string
  permissions: Permissions
}

export interface PdfEditState {
  pages: PageInst[]
  items: Record<string, Item[]>
  /** Zonas marcadas para redactar que todavía no se han aplicado. */
  redactions: Record<string, Rect[]>
  ocr: Record<string, OcrPage>
  stamps: Stamp[]
  watermarks: Watermark[]
  forms: FormEdits
  meta: MetaEdits
  /** null = sin contraseña. */
  security: Security | null
}

export interface SourceDoc {
  bytes: Uint8Array
  password?: string
}

/** Imágenes usadas por elementos `image` y páginas redactadas (PNG o JPEG). */
export type Assets = Record<string, Uint8Array>

export const FULL_PERMISSIONS: Permissions = {
  print: true,
  copy: true,
  modify: true,
  annotate: true,
  fillForms: true,
  assemble: true
}

export function emptyState(pages: PageInst[]): PdfEditState {
  return {
    pages,
    items: {},
    redactions: {},
    ocr: {},
    stamps: [],
    watermarks: [],
    forms: { values: {}, flatten: false },
    meta: { strip: false },
    security: null
  }
}

export function initialPages(count: number, prefix = 'p', src = 0): PageInst[] {
  return Array.from({ length: count }, (_, i) => ({ id: `${prefix}${i}`, src, index: i, rotate: 0 }))
}

/** La primera aparición de cada página del archivo original conserva su objeto (anotaciones, campos…). */
export function originalPageIds(pages: PageInst[]): Set<string> {
  const seen = new Set<number>()
  const out = new Set<string>()
  for (const p of pages) {
    if (p.src !== 0 || seen.has(p.index)) continue
    seen.add(p.index)
    out.add(p.id)
  }
  return out
}

/** Hay algo que guardar distinto del archivo original. */
export function hasEdits(state: PdfEditState, pageCount: number): boolean {
  const s = state
  const pagesSame =
    s.pages.length === pageCount && s.pages.every((p, i) => p.src === 0 && p.index === i && p.rotate % 360 === 0 && !p.raster)
  return (
    !pagesSame ||
    Object.values(s.items).some((l) => l.length > 0) ||
    Object.values(s.redactions).some((l) => l.length > 0) ||
    Object.keys(s.ocr).length > 0 ||
    s.stamps.length > 0 ||
    s.watermarks.length > 0 ||
    Object.keys(s.forms.values).length > 0 ||
    s.forms.flatten ||
    s.meta.strip ||
    s.meta.title !== undefined ||
    s.meta.author !== undefined ||
    s.meta.subject !== undefined ||
    s.meta.keywords !== undefined
  )
}
