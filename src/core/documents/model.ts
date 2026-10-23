/**
 * Modelo interno del editor de documentos.
 *
 * Es JSON de ProseMirror (el mismo que usa el editor TipTap) con nombres de nodos y marcas fijos.
 * Los datos de nivel de documento (estilos, encabezado, pie, comentarios) van en los atributos del
 * nodo raíz «doc», y la configuración de página en cada nodo «section». Este archivo no depende del
 * DOM ni de Electron: lo usan el lector y el escritor de DOCX, las plantillas y las pruebas.
 */

export interface PMMark {
  type: string
  attrs?: Record<string, unknown>
}

export interface PMNode {
  type: string
  attrs?: Record<string, unknown>
  content?: PMNode[]
  marks?: PMMark[]
  text?: string
}

/** Medidas de página en twips (1/20 de punto, la unidad de Word). */
export interface PageSetup {
  /** Ancho y alto reales (ya girados si es apaisado). */
  width: number
  height: number
  orientation: 'portrait' | 'landscape'
  margins: { top: number; right: number; bottom: number; left: number; header: number; footer: number }
  columns: number
  /** Espacio entre columnas. */
  columnSpace: number
  /** Cómo empieza la sección en Word. En pantalla todas empiezan en una hoja nueva. */
  breakType: 'nextPage' | 'continuous' | 'evenPage' | 'oddPage'
}

/** Definición de un estilo de párrafo ya resuelto (con su herencia). Tamaños y espacios en puntos. */
export interface StyleDef {
  font?: string
  size?: number
  color?: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  align?: TextAlign
  spaceBefore?: number
  spaceAfter?: number
  /** Interlineado: múltiplo (1, 1.15…) o puntos exactos ("14pt"). */
  lineHeight?: string
  indentLeft?: number
  indentRight?: number
  firstLine?: number
  keepNext?: boolean
}

export type TextAlign = 'left' | 'center' | 'right' | 'justify'

export const STYLE_IDS = ['Normal', 'Title', 'Subtitle', 'Heading1', 'Heading2', 'Heading3', 'Quote'] as const
export type StyleId = (typeof STYLE_IDS)[number]

export const STYLE_LABELS: Record<StyleId, string> = {
  Normal: 'Normal',
  Title: 'Título',
  Subtitle: 'Subtítulo',
  Heading1: 'Título 1',
  Heading2: 'Título 2',
  Heading3: 'Título 3',
  Quote: 'Cita'
}

export type StyleSheet = Record<StyleId, StyleDef>

export interface CommentReply {
  id: string
  author: string
  date: string
  text: string
}

export interface DocComment extends CommentReply {
  resolved: boolean
  replies: CommentReply[]
}

export interface DocMeta {
  title?: string
  creator?: string
}

/** Atributos del nodo «doc». */
export interface DocAttrs {
  styles: StyleSheet
  /** Párrafos del encabezado y del pie (pueden contener campos de número de página). */
  header: PMNode[]
  footer: PMNode[]
  comments: DocComment[]
  meta: DocMeta
  /** Control de cambios activado (se guarda en settings.xml como w:trackRevisions). */
  trackChanges: boolean
}

/** Atributos de párrafo. Medidas en puntos. */
export interface ParagraphAttrs {
  styleId: string
  textAlign: TextAlign | null
  indentLeft: number | null
  indentRight: number | null
  firstLine: number | null
  lineHeight: string | null
  spaceBefore: number | null
  spaceAfter: number | null
  /** Marcador (destino de enlaces internos y de la tabla de contenido). */
  bid: string | null
}

export const PARAGRAPH_DEFAULTS: ParagraphAttrs = {
  styleId: 'Normal',
  textAlign: null,
  indentLeft: null,
  indentRight: null,
  firstLine: null,
  lineHeight: null,
  spaceBefore: null,
  spaceAfter: null,
  bid: null
}

export interface TocEntry {
  text: string
  level: number
  bid: string
}

export const twipsPerCm = 1440 / 2.54
export const cmToTwips = (cm: number) => Math.round(cm * twipsPerCm)
export const twipsToCm = (tw: number) => Math.round((tw / twipsPerCm) * 100) / 100
/** px a 96 ppp → EMU */
export const EMU_PER_PX = 9525

export const PAPER_SIZES = {
  A4: { label: 'A4', width: 11906, height: 16838 },
  A5: { label: 'A5', width: 8391, height: 11906 },
  Letter: { label: 'Carta', width: 12240, height: 15840 },
  Legal: { label: 'Legal', width: 12240, height: 20160 }
} as const
export type PaperId = keyof typeof PAPER_SIZES

/** Identifica el tamaño de papel (en cualquier orientación) con una tolerancia de 1 mm. */
export function paperOf(setup: Pick<PageSetup, 'width' | 'height'>): PaperId | null {
  const short = Math.min(setup.width, setup.height)
  const long = Math.max(setup.width, setup.height)
  for (const [id, p] of Object.entries(PAPER_SIZES)) {
    if (Math.abs(p.width - short) <= 57 && Math.abs(p.height - long) <= 57) return id as PaperId
  }
  return null
}

export function defaultPage(): PageSetup {
  return {
    width: 11906,
    height: 16838,
    orientation: 'portrait',
    margins: { top: 1417, right: 1417, bottom: 1417, left: 1417, header: 708, footer: 708 },
    columns: 1,
    columnSpace: 708,
    breakType: 'nextPage'
  }
}

export const DEFAULT_FONT = 'Calibri'

/** Aspecto de los estilos en documentos que no los definen (inspirado en Office, con identidad propia). */
export function defaultStyles(normal: StyleDef = { font: DEFAULT_FONT, size: 11 }): StyleSheet {
  const base: StyleDef = { font: DEFAULT_FONT, size: 11, color: '000000', spaceBefore: 0, spaceAfter: 0, lineHeight: '1', ...normal }
  return {
    Normal: base,
    Title: { ...base, size: 28, spaceAfter: 4, lineHeight: '1', keepNext: true },
    Subtitle: { ...base, size: 15, color: '595959', spaceAfter: 8 },
    Heading1: { ...base, size: 16, color: '2F5496', spaceBefore: 12, spaceAfter: 4, keepNext: true },
    Heading2: { ...base, size: 13, color: '2F5496', spaceBefore: 8, spaceAfter: 2, keepNext: true },
    Heading3: { ...base, size: 12, color: '1F3763', spaceBefore: 6, spaceAfter: 2, keepNext: true },
    Quote: { ...base, italic: true, color: '404040', align: 'center', indentLeft: 36, indentRight: 36, spaceBefore: 10, spaceAfter: 10 }
  }
}

export function defaultDocAttrs(): DocAttrs {
  return { styles: defaultStyles(), header: [], footer: [], comments: [], meta: {}, trackChanges: false }
}

export function emptyParagraph(attrs: Partial<ParagraphAttrs> = {}): PMNode {
  return { type: 'paragraph', attrs: { ...PARAGRAPH_DEFAULTS, ...attrs } }
}

export function emptyDoc(): PMNode {
  return {
    type: 'doc',
    attrs: defaultDocAttrs() as unknown as Record<string, unknown>,
    content: [{ type: 'section', attrs: { page: defaultPage() }, content: [emptyParagraph()] }]
  }
}

/** Resultado de importar: el modelo y lo que no se ha podido representar. */
export interface ImportResult {
  doc: PMNode
  /** Elementos que no se muestran y se perderán al guardar (en español, en plural: «formas»…). */
  lost: string[]
  /** Elementos que se muestran de forma aproximada. */
  approximated: string[]
}

export class DocxError extends Error {
  constructor(
    message: string,
    readonly code: 'corrupt' | 'unsupported' = 'corrupt'
  ) {
    super(message)
    this.name = 'DocxError'
  }
}

/* ── Utilidades sobre el JSON ─────────────────────────────────────────── */

export function docAttrs(doc: PMNode): DocAttrs {
  return { ...defaultDocAttrs(), ...(doc.attrs as Partial<DocAttrs> | undefined) }
}

/** Recorre todos los nodos en orden de documento. */
export function walk(node: PMNode, fn: (n: PMNode, parent: PMNode | null) => void, parent: PMNode | null = null) {
  fn(node, parent)
  for (const c of node.content ?? []) walk(c, fn, node)
}

/** Texto plano de un nodo (los bloques se separan con saltos de línea). */
export function textOf(node: PMNode): string {
  if (node.type === 'text') return node.text ?? ''
  if (node.type === 'hardBreak') return '\n'
  if (node.type === 'footnote' || node.type === 'image' || node.type === 'field') return ''
  const inner = (node.content ?? []).map(textOf)
  const isBlockContainer = (node.content ?? []).some((c) => c.type !== 'text' && !INLINE_TYPES.has(c.type))
  return inner.join(isBlockContainer ? '\n' : '')
}

export const INLINE_TYPES = new Set(['text', 'hardBreak', 'image', 'footnote', 'field'])

export function hasMark(node: PMNode, type: string) {
  return !!node.marks?.some((m) => m.type === type)
}

export function markOf(node: PMNode, type: string): PMMark | undefined {
  return node.marks?.find((m) => m.type === type)
}

/** Recuento de palabras y caracteres como Word (las palabras se separan por espacios). */
export function countText(text: string) {
  const words = text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length
  const chars = [...text.replace(/\n/g, '')].length
  return { words, chars }
}
