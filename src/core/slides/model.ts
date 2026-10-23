/**
 * Modelo propio de presentación de Astra Archives.
 *
 * Unidades:
 * - Tamaño de la diapositiva en EMU (como OOXML): 914 400 EMU = 1 pulgada, 12 700 EMU = 1 punto.
 * - Geometría de los elementos, tamaños de letra, márgenes y grosores en puntos (pt).
 *   El renderizador pinta 1 pt = 1 px CSS a escala 1 y luego escala todo junto.
 * - Ángulos en grados (sentido horario). Duraciones en milisegundos.
 *
 * El modelo es inmutable: cada edición crea objetos nuevos (así deshacer/rehacer es trivial).
 * No importa nada del DOM ni de Electron.
 */

export const EMU_PER_INCH = 914400
export const EMU_PER_PT = 12700
export const PT_PER_INCH = 72

/** Sangría de cada nivel de párrafo y de las viñetas (pt). La usan el escritor y el renderizador. */
export const LEVEL_INDENT_PT = 36
export const BULLET_INDENT_PT = 22.5

export const SIZE_16_9 = { cx: 12192000, cy: 6858000 } as const // 13,333 × 7,5 in
export const SIZE_4_3 = { cx: 9144000, cy: 6858000 } as const // 10 × 7,5 in

/** Nombres de color del tema (los de OOXML tras aplicar el mapa de colores estándar). */
export const THEME_COLOR_NAMES = ['tx1', 'bg1', 'tx2', 'bg2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink'] as const
export type ThemeColorName = (typeof THEME_COLOR_NAMES)[number]

/** Color: «RRGGBB» en hexadecimal (sin #) o un nombre de color del tema. */
export type Color = string

export interface ThemePalette {
  /** Texto principal (dk1 → tx1). */
  dk1: string
  /** Fondo principal (lt1 → bg1). */
  lt1: string
  dk2: string
  lt2: string
  accent1: string
  accent2: string
  accent3: string
  accent4: string
  accent5: string
  accent6: string
  hlink: string
  folHlink: string
}

export interface Theme {
  id: string
  name: string
  fonts: { heading: string; body: string }
  colors: ThemePalette
}

export type Fill =
  | { type: 'none' }
  | { type: 'solid'; color: Color; alpha?: number }
  | { type: 'gradient'; angle: number; stops: { pos: number; color: Color }[] }

export type DashStyle = 'solid' | 'dash' | 'dot' | 'dashDot' | 'lgDash'
export type ArrowEnd = 'none' | 'arrow' | 'triangle' | 'oval' | 'diamond' | 'stealth'

export type Line =
  | { type: 'none' }
  | { type: 'solid'; color: Color; width: number; dash?: DashStyle; head?: ArrowEnd; tail?: ArrowEnd }

export type Background =
  | { type: 'solid'; color: Color }
  | { type: 'gradient'; angle: number; stops: { pos: number; color: Color }[] }
  | { type: 'image'; mediaId: string }

export interface Run {
  /** Texto. Un salto de línea dentro del párrafo (a:br) se representa con «\n». */
  text: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  /** Tamaño en puntos. */
  size?: number
  color?: Color
  /** Fuente: nombre, o «+mj-lt»/«+mn-lt» para la fuente de títulos/cuerpo del tema. */
  font?: string
  /** Enlace externo (http/https/mailto). */
  link?: string
}

export type Align = 'left' | 'center' | 'right' | 'justify'
export type BulletKind = 'none' | 'bullet' | 'number'

export interface Paragraph {
  runs: Run[]
  align?: Align
  bullet?: BulletKind
  /** Nivel de sangría 0–4. */
  level?: number
  /** Interlineado como múltiplo (1 = sencillo). */
  lineSpacing?: number
  spaceBefore?: number
  spaceAfter?: number
  /** Formato del párrafo vacío / del texto nuevo (tamaño, color…). */
  endRun?: Omit<Run, 'text'>
}

export interface TextBody {
  paragraphs: Paragraph[]
  anchor: 'top' | 'middle' | 'bottom'
  /** Márgenes interiores [izquierda, arriba, derecha, abajo] en pt. */
  insets: [number, number, number, number]
  wrap: boolean
  /** «grow»: la altura del cuadro crece con el texto al editar. */
  autofit: 'none' | 'grow' | 'shrink'
  /** Formato por defecto de los runs del cuadro (heredado del diseño o del tema). */
  defaults?: Omit<Run, 'text'>
}

export type PlaceholderRole = 'title' | 'subTitle' | 'body' | 'pic' | 'other'

export type AnimationType = 'appear' | 'fade' | 'fly' | 'zoom'
export type Direction = 'left' | 'right' | 'top' | 'bottom'

export interface Animation {
  type: AnimationType
  /** Solo para «fly»: lado desde el que entra. */
  dir?: Direction
  duration: number
  /** Orden de aparición por clic (1, 2, 3…). */
  order: number
}

export interface ElementBase {
  id: string
  name?: string
  x: number
  y: number
  w: number
  h: number
  /** Giro en grados. */
  rot: number
  flipH?: boolean
  flipV?: boolean
  /** Elementos con el mismo groupId forman un grupo (contiguos en el orden de capas). */
  groupId?: string
  placeholder?: PlaceholderRole
  anim?: Animation
}

export interface ShapeElement extends ElementBase {
  kind: 'shape'
  /** Geometría predefinida OOXML (rect, roundRect, ellipse, triangle, rightArrow, line…). */
  geom: string
  /** Ajustes de la geometría (p. ej. adj de roundRect, 0–50000). */
  adj?: Record<string, number>
  fill: Fill
  line: Line
  text?: TextBody
  /** Cuadro de texto (p:cNvSpPr txBox="1"). */
  textBox?: boolean
}

export interface ImageElement extends ElementBase {
  kind: 'image'
  mediaId: string
  /** Recorte como fracciones (0–1) de cada lado de la imagen original. */
  crop?: { l: number; t: number; r: number; b: number }
  line: Line
  alt?: string
}

export interface TableCell {
  paragraphs: Paragraph[]
  fill?: Fill
  /** Celdas combinadas: la de origen guarda el tamaño; las cubiertas tienen merged = true. */
  colSpan?: number
  rowSpan?: number
  merged?: boolean
  anchor?: 'top' | 'middle' | 'bottom'
  borders?: { l?: Line; r?: Line; t?: Line; b?: Line }
}

export interface TableElement extends ElementBase {
  kind: 'table'
  /** Anchos de columna en pt. */
  cols: number[]
  rows: { h: number; cells: TableCell[] }[]
}

export type ChartType = 'bar' | 'column' | 'line' | 'pie'

export interface ChartSeries {
  name: string
  values: number[]
  color?: Color
}

export interface ChartElement extends ElementBase {
  kind: 'chart'
  chartType: ChartType
  categories: string[]
  series: ChartSeries[]
  title?: string
  showLegend: boolean
  showValues: boolean
}

/** Nodo de icono (formato de lucide: [etiqueta, atributos]). */
export type IconNode = [string, Record<string, string | number>]

export interface IconElement extends ElementBase {
  kind: 'icon'
  iconName: string
  nodes: IconNode[]
  color: Color
  strokeWidth: number
}

export type SlideElement = ShapeElement | ImageElement | TableElement | ChartElement | IconElement

export type TransitionType = 'none' | 'fade' | 'push' | 'wipe' | 'zoom'

export interface Transition {
  type: TransitionType
  duration: number
  dir?: Direction
}

export const LAYOUT_IDS = ['title', 'title-content', 'two-content', 'title-only', 'section', 'picture', 'blank', 'custom'] as const
export type LayoutId = (typeof LAYOUT_IDS)[number]

export interface Slide {
  id: string
  layout: LayoutId
  /** Sin fondo propio se usa el fondo del tema (bg1). */
  background?: Background
  elements: SlideElement[]
  notes: string
  transition?: Transition
  hidden?: boolean
}

export interface Media {
  mime: string
  data: Uint8Array
}

export interface Presentation {
  size: { cx: number; cy: number }
  theme: Theme
  slides: Slide[]
  media: Record<string, Media>
  title?: string
}

// ── Identificadores ────────────────────────────────────────────────────────

let idSeq = 0
const idSalt = Math.random().toString(36).slice(2, 6)
/** Identificador único dentro de la sesión. */
export function newId(prefix = 'e'): string {
  idSeq++
  return `${prefix}${idSeq.toString(36)}${idSalt}`
}

// ── Medidas ────────────────────────────────────────────────────────────────

export const slideWidth = (p: Pick<Presentation, 'size'>) => p.size.cx / EMU_PER_PT
export const slideHeight = (p: Pick<Presentation, 'size'>) => p.size.cy / EMU_PER_PT
export const ptToEmu = (pt: number) => Math.round(pt * EMU_PER_PT)
export const emuToPt = (emu: number) => emu / EMU_PER_PT

export function aspectLabel(size: { cx: number; cy: number }): '16:9' | '4:3' | 'otro' {
  const r = size.cx / size.cy
  if (Math.abs(r - 16 / 9) < 0.02) return '16:9'
  if (Math.abs(r - 4 / 3) < 0.02) return '4:3'
  return 'otro'
}

// ── Colores del tema ───────────────────────────────────────────────────────

export function isThemeColor(c: string): c is ThemeColorName {
  return (THEME_COLOR_NAMES as readonly string[]).includes(c)
}

const HEX = /^[0-9a-f]{6}$/i

/** Resuelve un color del modelo a «RRGGBB». */
export function resolveColor(c: Color | undefined, theme: Theme, fallback = '000000'): string {
  if (!c) return fallback
  if (HEX.test(c)) return c.toUpperCase()
  const p = theme.colors
  switch (c) {
    case 'tx1':
      return p.dk1
    case 'bg1':
      return p.lt1
    case 'tx2':
      return p.dk2
    case 'bg2':
      return p.lt2
    case 'hlink':
      return p.hlink
    default:
      if (c in p) return p[c as keyof ThemePalette]
      return fallback
  }
}

export const cssColor = (c: Color | undefined, theme: Theme, fallback = '000000') => `#${resolveColor(c, theme, fallback)}`

export function resolveFont(font: string | undefined, theme: Theme, role: 'heading' | 'body' = 'body'): string {
  if (!font) return role === 'heading' ? theme.fonts.heading : theme.fonts.body
  if (font === '+mj-lt' || font === '+mj-ea' || font === '+mj-cs') return theme.fonts.heading
  if (font === '+mn-lt' || font === '+mn-ea' || font === '+mn-cs') return theme.fonts.body
  return font
}

// ── Texto ──────────────────────────────────────────────────────────────────

export function textBody(paragraphs: Paragraph[], over: Partial<TextBody> = {}): TextBody {
  return {
    paragraphs,
    anchor: 'top',
    insets: [7.2, 3.6, 7.2, 3.6],
    wrap: true,
    autofit: 'grow',
    ...over
  }
}

export function para(text: string, over: Partial<Paragraph> = {}, run: Omit<Run, 'text'> = {}): Paragraph {
  return { runs: text ? [{ text, ...run }] : [], ...over }
}

export const paragraphText = (p: Paragraph) => p.runs.map((r) => r.text).join('')
export const bodyText = (b: { paragraphs: Paragraph[] } | undefined) => (b ? b.paragraphs.map(paragraphText).join('\n') : '')

export function elementText(el: SlideElement): string {
  switch (el.kind) {
    case 'shape':
      return bodyText(el.text)
    case 'table':
      return el.rows.map((r) => r.cells.map((c) => bodyText(c)).join('\t')).join('\n')
    case 'chart':
      return [el.title ?? '', ...el.series.map((s) => s.name)].join(' ')
    default:
      return ''
  }
}

export const isEmptyBody = (b: TextBody | undefined) => !b || b.paragraphs.every((p) => paragraphText(p).trim() === '')

/** Título de la diapositiva para la lista de miniaturas y la navegación. */
export function slideTitle(s: Slide): string {
  const t = s.elements.find((e) => e.kind === 'shape' && e.placeholder === 'title' && !isEmptyBody(e.text)) as ShapeElement | undefined
  if (t) return bodyText(t.text).trim().split('\n')[0] ?? ''
  const any = s.elements.find((e) => e.kind === 'shape' && !isEmptyBody(e.text)) as ShapeElement | undefined
  return any ? (bodyText(any.text).trim().split('\n')[0] ?? '') : ''
}

// ── Presentación nueva ─────────────────────────────────────────────────────

export function emptySlide(layout: LayoutId = 'blank'): Slide {
  return { id: newId('s'), layout, elements: [], notes: '' }
}

export function emptyPresentation(theme: Theme, size: { cx: number; cy: number } = SIZE_16_9): Presentation {
  return { size: { ...size }, theme, slides: [], media: {} }
}

/** Copia profunda segura de un elemento con identificador nuevo (para pegar y duplicar). */
export function cloneElement<T extends SlideElement>(el: T, over: Partial<SlideElement> = {}): T {
  const copy = structuredClone(el) as T
  copy.id = newId()
  return Object.assign(copy, over)
}

/** Lista de medios que realmente usan las diapositivas (para no guardar imágenes huérfanas). */
export function usedMedia(p: Presentation): Set<string> {
  const used = new Set<string>()
  for (const s of p.slides) {
    if (s.background?.type === 'image') used.add(s.background.mediaId)
    for (const e of s.elements) if (e.kind === 'image') used.add(e.mediaId)
  }
  return used
}
