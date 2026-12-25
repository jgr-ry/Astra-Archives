import JSZip from 'jszip'
import {
  EMU_PER_PT,
  newId,
  type Align,
  type Animation,
  type Background,
  type BulletKind,
  type ChartElement,
  type ChartType,
  type Color,
  type DashStyle,
  type Direction,
  type Fill,
  type IconElement,
  type IconNode,
  type ImageElement,
  type LayoutId,
  type Line,
  type Media,
  type Paragraph,
  type PlaceholderRole,
  type Presentation,
  type Run,
  type ShapeElement,
  type Slide,
  type SlideElement,
  type TableCell,
  type TableElement,
  type TextBody,
  type Theme,
  type ThemePalette,
  type Transition
} from './model'
import { isKnownGeom, isLineGeom } from './geometry'
import { DEFAULT_THEME, LAYOUT_NAMES } from './themes'
import { attr, boolAttr, child, children, findAll, local, numAttr, parseXml, type XNode } from './xml'

/**
 * Lector propio de PPTX (jszip + fast-xml-parser) al modelo de Astra Archives.
 *
 * Qué entiende: orden y tamaño de diapositivas, tema (colores y fuentes), fondos (diapositiva,
 * diseño y patrón), cuadros de texto y formas predefinidas con relleno, línea y texto, imágenes,
 * grupos (aplanados con sus transformaciones), marcadores de posición que heredan posición y
 * estilo del diseño y del patrón, colores del tema con modificadores, tablas, gráficos sencillos
 * (barras, columnas, líneas, circular), notas, transiciones y animaciones de entrada.
 * Lo demás se avisa en `warnings` (lo que se perderá al guardar).
 */

export class PptxReadError extends Error {
  constructor(
    message: string,
    readonly code: 'corrupt' | 'encrypted' | 'empty'
  ) {
    super(message)
  }
}

export interface ReadResult {
  pres: Presentation
  /** Frases en español: qué contiene el archivo que no se puede representar. */
  warnings: string[]
}

// ── Utilidades de paquete ──────────────────────────────────────────────────

type Rels = Map<string, { target: string; type: string; external: boolean }>

function dirname(p: string) {
  const i = p.lastIndexOf('/')
  return i < 0 ? '' : p.slice(0, i)
}

function resolvePath(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const parts = (base ? base.split('/') : []).concat(target.split('/'))
  const out: string[] = []
  for (const part of parts) {
    if (part === '..') out.pop()
    else if (part !== '.' && part !== '') out.push(part)
  }
  return out.join('/')
}

const relsPathOf = (part: string) => `${dirname(part)}/_rels/${part.slice(part.lastIndexOf('/') + 1)}.rels`

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  emf: 'image/x-emf',
  wmf: 'image/x-wmf',
  tif: 'image/tiff',
  tiff: 'image/tiff'
}
/** Formatos que el motor de la interfaz puede pintar. */
const DRAWABLE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/bmp', 'image/webp', 'image/svg+xml'])

/** Detecta el tipo real por la firma (la extensión puede mentir). */
function sniffMime(data: Uint8Array, fallback: string): string {
  const b = data
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57) return 'image/webp'
  return fallback
}

// ── Avisos ─────────────────────────────────────────────────────────────────

const WARN_LABELS: Record<string, string> = {
  chart: 'gráficos de Office de tipos no compatibles',
  smartart: 'gráficos SmartArt',
  video: 'vídeos',
  audio: 'audio',
  math: 'ecuaciones',
  ole: 'objetos incrustados',
  ink: 'dibujos a mano alzada',
  custgeom: 'formas libres',
  shape: 'formas especiales (se muestran como rectángulos)',
  image: 'imágenes en formatos EMF, WMF o TIFF',
  anim: 'animaciones que no son de entrada',
  animtype: 'animaciones de entrada especiales (se convierten en «desvanecer»)',
  transition: 'transiciones especiales (se convierten en «desvanecer»)',
  pattern: 'rellenos con trama o textura',
  zoom: 'zooms de diapositiva y sección'
}

function warningText(keys: Set<string>): string[] {
  const list = [...keys].filter((k) => WARN_LABELS[k]).map((k) => WARN_LABELS[k]!)
  if (!list.length) return []
  const joined = list.length === 1 ? list[0]! : `${list.slice(0, -1).join(', ')} y ${list[list.length - 1]}`
  return [`Este archivo contiene ${joined} que todavía no se pueden representar; se perderán si lo guardas.`]
}

// ── Contexto de color y estilo ─────────────────────────────────────────────

interface Ctx {
  theme: Theme
  /** Mapa de colores del patrón: bg1 → lt1, tx1 → dk1… */
  clrMap: Record<string, string>
  warn: Set<string>
}

const SLOT_TO_MODEL: Record<string, string> = { dk1: 'tx1', lt1: 'bg1', dk2: 'tx2', lt2: 'bg2', hlink: 'hlink' }

function hexToRgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)]
}
const toHex = (r: number, g: number, b: number) =>
  [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase()

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return [h / 6, s, l]
}
function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const f = (t: number) => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255]
}

const PRESET_COLORS: Record<string, string> = {
  black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00',
  gray: '808080', grey: '808080', orange: 'FFA500', purple: '800080', darkGray: 'A9A9A9', lightGray: 'D3D3D3', navy: '000080'
}

/** Lee un nodo de color (srgbClr, schemeClr…). Devuelve color del modelo y transparencia (0–1). */
function readColorNode(node: XNode | undefined, ctx: Ctx, phClr?: Color): { color: Color; alpha?: number } | undefined {
  if (!node) return undefined
  let base: Color | undefined
  switch (local(node.name)) {
    case 'srgbClr':
      base = (attr(node, 'val') ?? '000000').toUpperCase()
      break
    case 'sysClr':
      base = (attr(node, 'lastClr') ?? (attr(node, 'val') === 'window' ? 'FFFFFF' : '000000')).toUpperCase()
      break
    case 'prstClr':
      base = PRESET_COLORS[attr(node, 'val') ?? ''] ?? '000000'
      break
    case 'scrgbClr': {
      const c = (k: string) => ((numAttr(node, k) ?? 0) / 100000) * 255
      base = toHex(c('r'), c('g'), c('b'))
      break
    }
    case 'hslClr': {
      const [r, g, b] = hslToRgb((numAttr(node, 'hue') ?? 0) / 21600000, (numAttr(node, 'sat') ?? 0) / 100000, (numAttr(node, 'lum') ?? 0) / 100000)
      base = toHex(r, g, b)
      break
    }
    case 'schemeClr': {
      const v = attr(node, 'val') ?? 'tx1'
      if (v === 'phClr') base = phClr ?? 'tx1'
      else {
        const slot = ctx.clrMap[v] ?? v
        base = SLOT_TO_MODEL[slot] ?? (slot.startsWith('accent') ? slot : slot === 'folHlink' ? ctx.theme.colors.folHlink : 'tx1')
      }
      break
    }
    default:
      return undefined
  }
  // Modificadores: si hay alguno, el color pasa a ser fijo (hexadecimal).
  let alpha: number | undefined
  const mods = node.children.filter((c) => local(c.name) !== 'alpha')
  const alphaNode = child(node, 'alpha')
  if (alphaNode) alpha = (numAttr(alphaNode, 'val') ?? 100000) / 100000
  if (!mods.length) return { color: base, alpha }
  const hex = resolveModelColor(base, ctx.theme)
  let [r, g, b] = hexToRgb(hex)
  for (const m of mods) {
    const val = (numAttr(m, 'val') ?? 0) / 100000
    switch (local(m.name)) {
      case 'lumMod':
      case 'lumOff': {
        const [h, s, l] = rgbToHsl(r, g, b)
        const nl = local(m.name) === 'lumMod' ? l * val : l + val
        ;[r, g, b] = hslToRgb(h, s, Math.max(0, Math.min(1, nl)))
        break
      }
      case 'tint':
        r = r + (255 - r) * (1 - val)
        g = g + (255 - g) * (1 - val)
        b = b + (255 - b) * (1 - val)
        break
      case 'shade':
        r *= val
        g *= val
        b *= val
        break
      case 'satMod': {
        const [h, s, l] = rgbToHsl(r, g, b)
        ;[r, g, b] = hslToRgb(h, Math.max(0, Math.min(1, s * val)), l)
        break
      }
    }
  }
  return { color: toHex(r, g, b), alpha }
}

function resolveModelColor(c: Color, theme: Theme): string {
  if (/^[0-9A-F]{6}$/i.test(c)) return c.toUpperCase()
  const p = theme.colors
  const map: Record<string, string> = { tx1: p.dk1, bg1: p.lt1, tx2: p.dk2, bg2: p.lt2, hlink: p.hlink }
  return map[c] ?? (p as unknown as Record<string, string>)[c] ?? '000000'
}

const COLOR_TAGS = new Set(['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr', 'hslClr'])
const colorChild = (n: XNode | undefined) => n?.children.find((c) => COLOR_TAGS.has(local(c.name)))

/** Relleno de un nodo spPr/bgPr/tcPr. `undefined` si no especifica relleno. */
function readFill(node: XNode | undefined, ctx: Ctx, phClr?: Color): Fill | undefined {
  if (!node) return undefined
  for (const c of node.children) {
    switch (local(c.name)) {
      case 'noFill':
        return { type: 'none' }
      case 'solidFill': {
        const col = readColorNode(colorChild(c), ctx, phClr)
        if (!col) return { type: 'none' }
        return { type: 'solid', color: col.color, ...(col.alpha !== undefined && col.alpha < 1 ? { alpha: col.alpha } : {}) }
      }
      case 'gradFill': {
        const stops = children(child(c, 'gsLst'), 'gs')
          .map((gs) => ({ pos: (numAttr(gs, 'pos') ?? 0) / 100000, color: readColorNode(colorChild(gs), ctx, phClr)?.color ?? 'FFFFFF' }))
          .sort((a, b) => a.pos - b.pos)
        const lin = child(c, 'lin')
        const angle = lin ? (numAttr(lin, 'ang') ?? 0) / 60000 : 90
        if (stops.length >= 2) return { type: 'gradient', angle, stops }
        if (stops.length === 1) return { type: 'solid', color: stops[0]!.color }
        return { type: 'none' }
      }
      case 'pattFill': {
        ctx.warn.add('pattern')
        const fg = readColorNode(colorChild(child(c, 'fgClr')), ctx, phClr)
        return fg ? { type: 'solid', color: fg.color } : { type: 'none' }
      }
      case 'grpFill':
        return undefined
    }
  }
  return undefined
}

const DASH: Record<string, DashStyle> = {
  solid: 'solid',
  dash: 'dash',
  sysDash: 'dash',
  lgDash: 'lgDash',
  dot: 'dot',
  sysDot: 'dot',
  dashDot: 'dashDot',
  lgDashDot: 'dashDot',
  sysDashDot: 'dashDot'
}
const ARROWS = new Set(['arrow', 'triangle', 'oval', 'diamond', 'stealth'])

function readLine(ln: XNode | undefined, ctx: Ctx, styleColor?: Color, styleWidth?: number): Line | undefined {
  if (!ln) return styleColor ? { type: 'solid', color: styleColor, width: styleWidth ?? 0.75 } : undefined
  if (child(ln, 'noFill')) return { type: 'none' }
  const width = numAttr(ln, 'w') !== undefined ? numAttr(ln, 'w')! / EMU_PER_PT : (styleWidth ?? 0.75)
  const fill = readFill(ln, ctx)
  const color = fill?.type === 'solid' ? fill.color : fill?.type === 'gradient' ? fill.stops[0]!.color : styleColor
  if (!color) return undefined
  const dash = DASH[attr(child(ln, 'prstDash'), 'val') ?? 'solid'] ?? 'solid'
  const head = attr(child(ln, 'headEnd'), 'type')
  const tail = attr(child(ln, 'tailEnd'), 'type')
  return {
    type: 'solid',
    color,
    width,
    ...(dash !== 'solid' ? { dash } : {}),
    ...(head && ARROWS.has(head) ? { head: head as 'arrow' } : {}),
    ...(tail && ARROWS.has(tail) ? { tail: tail as 'arrow' } : {})
  }
}

// ── Estilos de texto (herencia) ────────────────────────────────────────────

type RunProps = Omit<Run, 'text'>

interface LevelProps {
  align?: Align
  bullet?: BulletKind
  lineSpacing?: number
  spaceBefore?: number
  spaceAfter?: number
  /** Espaciado expresado en % del tamaño de letra (se resuelve al final). */
  spaceBeforePct?: number
  spaceAfterPct?: number
  run: RunProps
}

const ALIGN: Record<string, Align> = { l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify', justLow: 'justify' }

function readRunProps(n: XNode | undefined, ctx: Ctx, rels?: Rels): RunProps {
  if (!n) return {}
  const out: RunProps = {}
  const sz = numAttr(n, 'sz')
  if (sz) out.size = sz / 100
  const b = boolAttr(n, 'b')
  if (b !== undefined) out.bold = b
  const i = boolAttr(n, 'i')
  if (i !== undefined) out.italic = i
  const u = attr(n, 'u')
  if (u !== undefined) out.underline = u !== 'none'
  const st = attr(n, 'strike')
  if (st !== undefined) out.strike = st !== 'noStrike'
  const fill = readFill(n, ctx)
  if (fill?.type === 'solid') out.color = fill.color
  else if (fill?.type === 'gradient') out.color = fill.stops[0]!.color
  const latin = attr(child(n, 'latin'), 'typeface')
  if (latin) out.font = latin
  const link = child(n, 'hlinkClick')
  const rid = attr(link, 'r:id')
  if (rid && rels) {
    const target = rels.get(rid)
    if (target?.external && /^(https?:|mailto:)/i.test(target.target)) out.link = target.target
  }
  return out
}

function readLevel(p: XNode | undefined, ctx: Ctx): Partial<LevelProps> & { run: RunProps } {
  const out: Partial<LevelProps> & { run: RunProps } = { run: {} }
  if (!p) return out
  const algn = attr(p, 'algn')
  if (algn && ALIGN[algn]) out.align = ALIGN[algn]
  if (child(p, 'buNone')) out.bullet = 'none'
  else if (child(p, 'buAutoNum')) out.bullet = 'number'
  else if (child(p, 'buChar') || child(p, 'buBlip')) out.bullet = 'bullet'
  const lnPct = numAttr(child(p, 'lnSpc/spcPct'), 'val')
  if (lnPct !== undefined) out.lineSpacing = lnPct / 100000
  const befPts = numAttr(child(p, 'spcBef/spcPts'), 'val')
  if (befPts !== undefined) out.spaceBefore = befPts / 100
  const befPct = numAttr(child(p, 'spcBef/spcPct'), 'val')
  if (befPct !== undefined) out.spaceBeforePct = befPct / 100000
  const aftPts = numAttr(child(p, 'spcAft/spcPts'), 'val')
  if (aftPts !== undefined) out.spaceAfter = aftPts / 100
  const aftPct = numAttr(child(p, 'spcAft/spcPct'), 'val')
  if (aftPct !== undefined) out.spaceAfterPct = aftPct / 100000
  out.run = readRunProps(child(p, 'defRPr'), ctx)
  return out
}

/** Estilo de lista (lstStyle, titleStyle…): nivel 0–8 → propiedades. */
type ListStyle = (Partial<LevelProps> & { run: RunProps })[]

function readListStyle(n: XNode | undefined, ctx: Ctx): ListStyle | undefined {
  if (!n) return undefined
  const out: ListStyle = []
  for (let l = 0; l < 9; l++) {
    const lvl = child(n, `lvl${l + 1}pPr`)
    out[l] = readLevel(lvl, ctx)
  }
  return out
}

function mergeLevel(chain: (ListStyle | undefined)[], level: number): LevelProps {
  const out: LevelProps = { run: {} }
  for (const s of chain) {
    const l = s?.[level]
    if (!l) continue
    const { run, ...rest } = l
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) (out as unknown as Record<string, unknown>)[k] = v
    for (const [k, v] of Object.entries(run)) if (v !== undefined) (out.run as Record<string, unknown>)[k] = v
  }
  return out
}

// ── Cuerpo de texto ────────────────────────────────────────────────────────

interface BodyProps {
  anchor?: TextBody['anchor']
  insets: [number | undefined, number | undefined, number | undefined, number | undefined]
  wrap?: boolean
  autofit?: TextBody['autofit']
  fontScale?: number
}

function readBodyPr(n: XNode | undefined): BodyProps {
  const out: BodyProps = { insets: [undefined, undefined, undefined, undefined] }
  if (!n) return out
  const a = attr(n, 'anchor')
  if (a) out.anchor = a === 't' ? 'top' : a === 'b' ? 'bottom' : 'middle'
  const ins = ['lIns', 'tIns', 'rIns', 'bIns'].map((k) => numAttr(n, k))
  out.insets = ins.map((v) => (v === undefined ? undefined : v / EMU_PER_PT)) as BodyProps['insets']
  const w = attr(n, 'wrap')
  if (w) out.wrap = w !== 'none'
  if (child(n, 'spAutoFit')) out.autofit = 'grow'
  else if (child(n, 'normAutofit')) {
    out.autofit = 'shrink'
    const fs = numAttr(child(n, 'normAutofit'), 'fontScale')
    if (fs) out.fontScale = fs / 100000
  } else if (child(n, 'noAutofit')) out.autofit = 'none'
  return out
}

function mergeBodyPr(chain: BodyProps[]): { anchor: TextBody['anchor']; insets: [number, number, number, number]; wrap: boolean; autofit: TextBody['autofit']; fontScale?: number } {
  const def: [number, number, number, number] = [7.2, 3.6, 7.2, 3.6]
  const out = { anchor: 'top' as TextBody['anchor'], insets: def, wrap: true, autofit: 'none' as TextBody['autofit'], fontScale: undefined as number | undefined }
  const insets: (number | undefined)[] = [undefined, undefined, undefined, undefined]
  for (const b of chain) {
    if (b.anchor) out.anchor = b.anchor
    if (b.wrap !== undefined) out.wrap = b.wrap
    if (b.autofit) out.autofit = b.autofit
    if (b.fontScale) out.fontScale = b.fontScale
    b.insets.forEach((v, i) => {
      if (v !== undefined) insets[i] = v
    })
  }
  out.insets = insets.map((v, i) => v ?? def[i]!) as [number, number, number, number]
  return out
}

function readParagraphs(txBody: XNode, chain: (ListStyle | undefined)[], ctx: Ctx, rels: Rels | undefined, fontScale = 1): Paragraph[] {
  const out: Paragraph[] = []
  const own = readListStyle(child(txBody, 'lstStyle'), ctx)
  const fullChain = [...chain, own]
  for (const p of children(txBody, 'p')) {
    const pPr = child(p, 'pPr')
    const level = Math.max(0, Math.min(8, numAttr(pPr, 'lvl') ?? 0))
    const inherited = mergeLevel(fullChain, level)
    const local_ = readLevel(pPr, ctx)
    const props: LevelProps = { ...inherited, ...Object.fromEntries(Object.entries(local_).filter(([, v]) => v !== undefined)), run: { ...inherited.run, ...local_.run } }
    const base: RunProps = { ...props.run }
    const runs: Run[] = []
    for (const r of p.children) {
      const name = local(r.name)
      if (name === 'r' || name === 'fld') {
        const rp = { ...base, ...readRunProps(child(r, 'rPr'), ctx, rels) }
        const text = child(r, 't')?.text ?? ''
        if (text) runs.push(clean({ text, ...rp, size: rp.size !== undefined ? round1(rp.size * fontScale) : undefined }))
      } else if (name === 'br') {
        const rp = { ...base, ...readRunProps(child(r, 'rPr'), ctx, rels) }
        const last = runs[runs.length - 1]
        if (last) last.text += '\n'
        else runs.push(clean({ text: '\n', ...rp }))
      }
    }
    const end = { ...base, ...readRunProps(child(p, 'endParaRPr'), ctx, rels) }
    const size = (runs[0]?.size ?? end.size ?? 18) / (fontScale || 1)
    const para: Paragraph = { runs }
    if (props.align && props.align !== 'left') para.align = props.align
    if (props.bullet && props.bullet !== 'none') para.bullet = props.bullet
    if (level) para.level = level
    if (props.lineSpacing && Math.abs(props.lineSpacing - 1) > 0.01) para.lineSpacing = round2(props.lineSpacing)
    const before = props.spaceBefore ?? (props.spaceBeforePct ? props.spaceBeforePct * size * 1.2 : 0)
    const after = props.spaceAfter ?? (props.spaceAfterPct ? props.spaceAfterPct * size * 1.2 : 0)
    if (before) para.spaceBefore = round1(before)
    if (after) para.spaceAfter = round1(after)
    const endRun = clean({ text: '', ...end, size: end.size !== undefined ? round1(end.size * fontScale) : undefined })
    const { text: _t, ...endProps } = endRun
    if (Object.keys(endProps).length) para.endRun = endProps
    out.push(para)
  }
  if (!out.length) out.push({ runs: [] })
  return out
}

/** Quita de los runs lo que ya dicen los valores por defecto del cuadro (modelo más limpio). */
function stripDefaults(p: Paragraph, d: Omit<Run, 'text'>) {
  const keys = ['size', 'color', 'font', 'bold', 'italic', 'underline', 'strike'] as const
  const strip = (r: Omit<Run, 'text'>) => {
    for (const k of keys) {
      const v = r[k]
      if (v === undefined) continue
      if (v === d[k] || (v === false && !d[k])) delete r[k]
    }
  }
  p.runs.forEach(strip)
  if (p.endRun) {
    strip(p.endRun)
    if (!Object.keys(p.endRun).length) delete p.endRun
  }
}

const round1 = (v: number) => Math.round(v * 10) / 10
const round2 = (v: number) => Math.round(v * 100) / 100

function clean<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k]
  return o
}

// ── Diseños, patrones y marcadores ─────────────────────────────────────────

interface PhInfo {
  type: string
  idx?: string
  node: XNode
}

interface MasterInfo {
  path: string
  root: XNode
  rels: Rels
  clrMap: Record<string, string>
  titleStyle?: ListStyle
  bodyStyle?: ListStyle
  otherStyle?: ListStyle
  phs: PhInfo[]
}

interface LayoutInfo {
  path: string
  root: XNode
  rels: Rels
  master: MasterInfo
  phs: PhInfo[]
  layoutId: LayoutId
}

function phOf(sp: XNode): PhInfo | undefined {
  const nv = sp.children.find((c) => /^nv.*Pr$/.test(local(c.name)))
  const ph = child(nv, 'nvPr/ph')
  if (!ph) return undefined
  return { type: attr(ph, 'type') ?? 'body', idx: attr(ph, 'idx'), node: sp }
}

function collectPhs(root: XNode): PhInfo[] {
  const tree = child(root, 'cSld/spTree')
  const out: PhInfo[] = []
  for (const c of tree?.children ?? []) {
    const p = phOf(c)
    if (p) out.push(p)
  }
  return out
}

const normType = (t: string) => (t === 'ctrTitle' ? 'title' : t === 'obj' ? 'body' : t)

function matchPh(list: PhInfo[], ph: PhInfo, master = false): PhInfo | undefined {
  if (!master && ph.idx !== undefined) {
    const byIdx = list.find((p) => p.idx === ph.idx)
    if (byIdx) return byIdx
  }
  const t = normType(ph.type)
  const byType = list.find((p) => normType(p.type) === t)
  if (byType) return byType
  if (master) {
    // En el patrón, subtítulo y contenido usan el cuerpo.
    if (t === 'subTitle' || t === 'pic' || t === 'tbl' || t === 'chart' || t === 'media' || t === 'clipArt' || t === 'dgm') return list.find((p) => p.type === 'body')
  }
  return undefined
}

const LAYOUT_TYPES: Record<string, LayoutId> = {
  title: 'title',
  obj: 'title-content',
  tx: 'title-content',
  twoObj: 'two-content',
  twoTxTwoObj: 'two-content',
  titleOnly: 'title-only',
  secHead: 'section',
  picTx: 'picture',
  blank: 'blank'
}

function layoutIdOf(root: XNode): LayoutId {
  const name = attr(child(root, 'cSld'), 'name') ?? ''
  for (const [id, label] of Object.entries(LAYOUT_NAMES)) if (label === name) return id as LayoutId
  return LAYOUT_TYPES[attr(root, 'type') ?? ''] ?? 'custom'
}

// ── Lector ─────────────────────────────────────────────────────────────────

interface Xfrm {
  x: number
  y: number
  w: number
  h: number
  rot: number
  flipH: boolean
  flipV: boolean
  chX?: number
  chY?: number
  chW?: number
  chH?: number
}

function readXfrm(n: XNode | undefined): Xfrm | undefined {
  if (!n) return undefined
  const off = child(n, 'off')
  const ext = child(n, 'ext')
  if (!off || !ext) return undefined
  const x: Xfrm = {
    x: (numAttr(off, 'x') ?? 0) / EMU_PER_PT,
    y: (numAttr(off, 'y') ?? 0) / EMU_PER_PT,
    w: (numAttr(ext, 'cx') ?? 0) / EMU_PER_PT,
    h: (numAttr(ext, 'cy') ?? 0) / EMU_PER_PT,
    rot: (numAttr(n, 'rot') ?? 0) / 60000,
    flipH: boolAttr(n, 'flipH') ?? false,
    flipV: boolAttr(n, 'flipV') ?? false
  }
  const chOff = child(n, 'chOff')
  const chExt = child(n, 'chExt')
  if (chOff && chExt) {
    x.chX = (numAttr(chOff, 'x') ?? 0) / EMU_PER_PT
    x.chY = (numAttr(chOff, 'y') ?? 0) / EMU_PER_PT
    x.chW = (numAttr(chExt, 'cx') ?? 0) / EMU_PER_PT
    x.chH = (numAttr(chExt, 'cy') ?? 0) / EMU_PER_PT
  }
  return x
}

/** Transformación acumulada de los grupos: de coordenadas hijas a coordenadas de diapositiva. */
type GroupTf = (b: { x: number; y: number; w: number; h: number; rot: number; flipH: boolean; flipV: boolean }) => {
  x: number
  y: number
  w: number
  h: number
  rot: number
  flipH: boolean
  flipV: boolean
}

const identity: GroupTf = (b) => b

function groupTransform(g: Xfrm, parent: GroupTf): GroupTf {
  const sx = g.chW ? g.w / g.chW : 1
  const sy = g.chH ? g.h / g.chH : 1
  const chX = g.chX ?? 0
  const chY = g.chY ?? 0
  return (b) => {
    // Escala y desplazamiento del espacio hijo al espacio del grupo.
    let cx = g.x + (b.x + b.w / 2 - chX) * sx
    let cy = g.y + (b.y + b.h / 2 - chY) * sy
    const w = b.w * sx
    const h = b.h * sy
    const gcx = g.x + g.w / 2
    const gcy = g.y + g.h / 2
    let flipH = b.flipH
    let flipV = b.flipV
    let rot = b.rot
    if (g.flipH) {
      cx = 2 * gcx - cx
      flipH = !flipH
      rot = -rot
    }
    if (g.flipV) {
      cy = 2 * gcy - cy
      flipV = !flipV
      rot = -rot
    }
    if (g.rot) {
      const r = (g.rot * Math.PI) / 180
      const dx = cx - gcx
      const dy = cy - gcy
      cx = gcx + dx * Math.cos(r) - dy * Math.sin(r)
      cy = gcy + dx * Math.sin(r) + dy * Math.cos(r)
      rot += g.rot
    }
    return parent({ x: cx - w / 2, y: cy - h / 2, w, h, rot: ((rot % 360) + 360) % 360, flipH, flipV })
  }
}

interface SlideCtx extends Ctx {
  rels: Rels
  partDir: string
  layout?: LayoutInfo
  /** cNvPr id del archivo → id del elemento (para las animaciones). */
  spIds: Map<string, string>
  isMaster: boolean
}

class Reader {
  zip: JSZip
  warn = new Set<string>()
  media: Record<string, Media> = {}
  mediaByPath = new Map<string, string>()
  theme: Theme = structuredClone(DEFAULT_THEME)
  masters = new Map<string, MasterInfo>()
  layouts = new Map<string, LayoutInfo>()
  defaultTextStyle?: ListStyle
  /** Estilos de relleno/línea del tema (idx de p:style). */
  lineWidths: number[] = [0.5, 1, 1.5]

  constructor(zip: JSZip) {
    this.zip = zip
  }

  async text(path: string): Promise<string | undefined> {
    const f = this.zip.file(path)
    return f ? f.async('string') : undefined
  }

  async xml(path: string): Promise<XNode | undefined> {
    const t = await this.text(path)
    if (t === undefined) return undefined
    try {
      return parseXml(t)
    } catch {
      throw new PptxReadError(`La parte «${path}» de la presentación está dañada.`, 'corrupt')
    }
  }

  async rels(part: string): Promise<Rels> {
    const out: Rels = new Map()
    const root = await this.xml(relsPathOf(part))
    for (const r of children(root, 'Relationship')) {
      const id = attr(r, 'Id')
      const target = attr(r, 'Target')
      if (!id || !target) continue
      const external = attr(r, 'TargetMode') === 'External'
      out.set(id, { target: external ? target : resolvePath(dirname(part), target), type: attr(r, 'Type') ?? '', external })
    }
    return out
  }

  async mediaFor(path: string): Promise<string | undefined> {
    const known = this.mediaByPath.get(path)
    if (known) return known
    const f = this.zip.file(path)
    if (!f) return undefined
    const data = await f.async('uint8array')
    const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
    const mime = sniffMime(data, MIME[ext] ?? 'application/octet-stream')
    if (!DRAWABLE.has(mime)) {
      this.warn.add('image')
      return undefined
    }
    const id = newId('m')
    this.media[id] = { mime, data }
    this.mediaByPath.set(path, id)
    return id
  }

  readTheme(root: XNode) {
    const els = child(root, 'themeElements')
    const scheme = child(els, 'clrScheme')
    const colors = { ...this.theme.colors } as ThemePalette
    for (const key of Object.keys(colors) as (keyof ThemePalette)[]) {
      const n = colorChild(child(scheme, key))
      if (!n) continue
      const hex = local(n.name) === 'srgbClr' ? attr(n, 'val') : local(n.name) === 'sysClr' ? attr(n, 'lastClr') : colors[key]
      colors[key] = hex && /^[0-9a-f]{6}$/i.test(hex) ? hex.toUpperCase() : '000000'
    }
    const fonts = child(els, 'fontScheme')
    const heading = attr(child(fonts, 'majorFont/latin'), 'typeface') || this.theme.fonts.heading
    const body = attr(child(fonts, 'minorFont/latin'), 'typeface') || this.theme.fonts.body
    const lnStyles = children(child(els, 'fmtScheme/lnStyleLst'), 'ln')
    if (lnStyles.length) this.lineWidths = lnStyles.map((l) => (numAttr(l, 'w') ?? 12700) / EMU_PER_PT)
    this.theme = { id: 'importado', name: attr(root, 'name') || attr(scheme, 'name') || 'Tema del archivo', fonts: { heading, body }, colors }
  }

  baseCtx(clrMap: Record<string, string>): Ctx {
    return { theme: this.theme, clrMap, warn: this.warn }
  }

  async master(path: string): Promise<MasterInfo> {
    const cached = this.masters.get(path)
    if (cached) return cached
    const root = await this.xml(path)
    if (!root) throw new PptxReadError('Falta el patrón de diapositivas.', 'corrupt')
    const rels = await this.rels(path)
    const themeRel = [...rels.values()].find((r) => r.type.endsWith('/theme'))
    if (themeRel && this.masters.size === 0) {
      const t = await this.xml(themeRel.target)
      if (t) this.readTheme(t)
    }
    const clrMap: Record<string, string> = { ...(child(root, 'clrMap')?.attrs ?? {}) }
    if (!Object.keys(clrMap).length) Object.assign(clrMap, { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' })
    const ctx = this.baseCtx(clrMap)
    const tx = child(root, 'txStyles')
    const info: MasterInfo = {
      path,
      root,
      rels,
      clrMap,
      titleStyle: readListStyle(child(tx, 'titleStyle'), ctx),
      bodyStyle: readListStyle(child(tx, 'bodyStyle'), ctx),
      otherStyle: readListStyle(child(tx, 'otherStyle'), ctx),
      phs: collectPhs(root)
    }
    this.masters.set(path, info)
    return info
  }

  async layout(path: string): Promise<LayoutInfo | undefined> {
    const cached = this.layouts.get(path)
    if (cached) return cached
    const root = await this.xml(path)
    if (!root) return undefined
    const rels = await this.rels(path)
    const masterRel = [...rels.values()].find((r) => r.type.endsWith('/slideMaster'))
    if (!masterRel) return undefined
    const master = await this.master(masterRel.target)
    const info: LayoutInfo = { path, root, rels, master, phs: collectPhs(root), layoutId: layoutIdOf(root) }
    this.layouts.set(path, info)
    return info
  }

  // ── Elementos ────────────────────────────────────────────────────────────

  /** Cadena de estilos de texto para un marcador o para un cuadro normal. */
  textChain(ph: PhInfo | undefined, layout: LayoutInfo | undefined, ctx: Ctx): (ListStyle | undefined)[] {
    const master = layout?.master
    if (!ph || !layout || !master) return [this.defaultTextStyle]
    const t = normType(ph.type)
    const base = t === 'title' ? master.titleStyle : t === 'dt' || t === 'ftr' || t === 'sldNum' ? master.otherStyle : master.bodyStyle
    const mPh = matchPh(master.phs, ph, true)
    const lPh = matchPh(layout.phs, ph)
    return [
      this.defaultTextStyle,
      base,
      readListStyle(child(mPh?.node, 'txBody/lstStyle'), ctx),
      readListStyle(child(lPh?.node, 'txBody/lstStyle'), ctx)
    ]
  }

  async readSpTree(tree: XNode | undefined, ctx: SlideCtx, tf: GroupTf, groupId: string | undefined, out: SlideElement[]) {
    for (const node of tree?.children ?? []) {
      await this.readNode(node, ctx, tf, groupId, out)
    }
  }

  async readNode(node: XNode, ctx: SlideCtx, tf: GroupTf, groupId: string | undefined, out: SlideElement[]) {
    const name = local(node.name)
    switch (name) {
      case 'sp':
      case 'cxnSp': {
        const el = this.readShape(node, ctx, tf, groupId)
        if (el) out.push(el)
        break
      }
      case 'pic': {
        const el = await this.readPic(node, ctx, tf, groupId)
        if (el) out.push(el)
        break
      }
      case 'grpSp': {
        const x = readXfrm(child(node, 'grpSpPr/xfrm'))
        const inner = x ? groupTransform(x, tf) : tf
        // Los grupos anidados se aplanan en el grupo de primer nivel.
        await this.readSpTree(node, ctx, inner, groupId ?? newId('g'), out)
        break
      }
      case 'graphicFrame': {
        const el = await this.readGraphicFrame(node, ctx, tf, groupId)
        if (el) out.push(el)
        break
      }
      case 'AlternateContent': {
        const choice = child(node, 'Choice')
        const req = attr(choice, 'Requires') ?? ''
        if (findAll(node, 'oMath').length || findAll(node, 'oMathPara').length) {
          ctx.warn.add('math')
          break
        }
        if (/\bp14\b|\ba14\b/.test(req) && choice?.children.some((c) => ['sp', 'pic', 'grpSp', 'graphicFrame'].includes(local(c.name)))) {
          for (const c of choice.children) await this.readNode(c, ctx, tf, groupId, out)
        } else {
          const fb = child(node, 'Fallback')
          if (findAll(choice ?? node, 'sectionZm').length || findAll(choice ?? node, 'sldZm').length) ctx.warn.add('zoom')
          for (const c of fb?.children ?? []) await this.readNode(c, ctx, tf, groupId, out)
        }
        break
      }
      case 'contentPart':
        ctx.warn.add('ink')
        break
    }
  }

  base(node: XNode, ctx: SlideCtx, xfrm: Xfrm | undefined, tf: GroupTf, groupId: string | undefined) {
    const nv = node.children.find((c) => /^nv.*Pr$/.test(local(c.name)))
    const cNvPr = child(nv, 'cNvPr')
    const id = newId()
    const spid = attr(cNvPr, 'id')
    if (spid) ctx.spIds.set(spid, id)
    const x = xfrm ?? { x: 0, y: 0, w: 0, h: 0, rot: 0, flipH: false, flipV: false }
    const t = tf({ x: x.x, y: x.y, w: x.w, h: x.h, rot: x.rot, flipH: x.flipH, flipV: x.flipV })
    return {
      id,
      ...(attr(cNvPr, 'name') ? { name: attr(cNvPr, 'name') } : {}),
      x: round2(t.x),
      y: round2(t.y),
      w: round2(t.w),
      h: round2(t.h),
      rot: round2(t.rot),
      ...(t.flipH ? { flipH: true } : {}),
      ...(t.flipV ? { flipV: true } : {}),
      ...(groupId ? { groupId } : {}),
      descr: attr(cNvPr, 'descr')
    }
  }

  phChain(ph: PhInfo | undefined, ctx: SlideCtx): XNode[] {
    if (!ph || !ctx.layout) return []
    const l = matchPh(ctx.layout.phs, ph)?.node
    const m = matchPh(ctx.layout.master.phs, ph, true)?.node
    return [m, l].filter((n): n is XNode => !!n)
  }

  readShape(node: XNode, ctx: SlideCtx, tf: GroupTf, groupId: string | undefined): ShapeElement | undefined {
    const ph = phOf(node)
    const phType = ph ? normType(ph.type) : undefined
    // Fecha, pie y número del patrón solo aparecen si la diapositiva los tiene.
    if (ctx.isMaster && ph) return undefined
    const inherited = this.phChain(ph, ctx)
    const spPr = child(node, 'spPr')
    let xfrm = readXfrm(child(spPr, 'xfrm'))
    for (const n of [...inherited].reverse()) if (!xfrm) xfrm = readXfrm(child(n, 'spPr/xfrm'))
    if (!xfrm) return undefined
    const base = this.base(node, ctx, xfrm, tf, groupId)
    const style = child(node, 'style')
    const geomNode = child(spPr, 'prstGeom') ?? inherited.map((n) => child(n, 'spPr/prstGeom')).find(Boolean)
    let geom = attr(geomNode, 'prst') ?? 'rect'
    if (child(spPr, 'custGeom')) {
      ctx.warn.add('custgeom')
      geom = 'rect'
    } else if (!isKnownGeom(geom)) {
      if (isLineGeom(geom)) geom = 'line'
      else {
        ctx.warn.add('shape')
        geom = 'rect'
      }
    }
    const adj: Record<string, number> = {}
    for (const gd of children(child(geomNode, 'avLst'), 'gd')) {
      const m = /^val\s+(-?\d+)/.exec(attr(gd, 'fmla') ?? '')
      if (m && attr(gd, 'name')) adj[attr(gd, 'name')!] = Number(m[1])
    }
    // Relleno y línea: propios, heredados del marcador, o de la referencia de estilo.
    const styleFill = numAttr(child(style, 'fillRef'), 'idx') ? readColorNode(colorChild(child(style, 'fillRef')), ctx) : undefined
    const lnIdx = numAttr(child(style, 'lnRef'), 'idx') ?? 0
    const styleLn = lnIdx ? readColorNode(colorChild(child(style, 'lnRef')), ctx) : undefined
    let fill = readFill(spPr, ctx, styleFill?.color)
    for (const n of [...inherited].reverse()) if (!fill) fill = readFill(child(n, 'spPr'), ctx)
    if (!fill) fill = styleFill && !isLineGeom(geom) ? { type: 'solid', color: styleFill.color } : { type: 'none' }
    let line = readLine(child(spPr, 'ln'), ctx, styleLn?.color, lnIdx ? this.lineWidths[lnIdx - 1] : undefined)
    for (const n of [...inherited].reverse()) if (!line) line = readLine(child(n, 'spPr/ln'), ctx)
    if (!line) line = { type: 'none' }
    if (isLineGeom(geom) && line.type === 'none' && styleLn) line = { type: 'solid', color: styleLn.color, width: 0.75 }

    const el: ShapeElement = {
      ...base,
      kind: 'shape',
      geom,
      ...(Object.keys(adj).length ? { adj } : {}),
      fill,
      line
    }
    delete (el as { descr?: string }).descr
    if (attr(child(node, 'nvSpPr/cNvSpPr'), 'txBox') === '1') el.textBox = true
    if (ph) el.placeholder = roleOf(ph.type)

    const txBody = child(node, 'txBody')
    if (txBody || (ph && phType !== 'pic')) {
      const chain = this.textChain(ph, ctx.layout, ctx)
      // Color de texto de la referencia de estilo (p. ej. texto blanco en formas con relleno).
      const fontRef = child(style, 'fontRef')
      const fontRefColor = readColorNode(colorChild(fontRef), ctx)
      if (fontRefColor) {
        // Va después de los estilos heredados y antes del lstStyle propio y del formato de cada run.
        chain.push(Array.from({ length: 9 }, () => ({ run: { color: fontRefColor.color } })))
      }
      const bodyChain = [...inherited.map((n) => readBodyPr(child(n, 'txBody/bodyPr'))), readBodyPr(child(txBody, 'bodyPr'))]
      const bp = mergeBodyPr(bodyChain)
      const paragraphs = txBody ? readParagraphs(txBody, chain, ctx, ctx.rels, bp.fontScale) : [{ runs: [] }]
      const lvl0 = mergeLevel([...chain, txBody ? readListStyle(child(txBody, 'lstStyle'), ctx) : undefined], 0)
      const defaults: Omit<Run, 'text'> = clean({
        size: lvl0.run.size ?? 18,
        color: lvl0.run.color ?? 'tx1',
        font: lvl0.run.font ?? (phType === 'title' ? '+mj-lt' : '+mn-lt'),
        bold: lvl0.run.bold || undefined,
        italic: lvl0.run.italic || undefined
      })
      if (!bp.fontScale) for (const p of paragraphs) stripDefaults(p, defaults)
      el.text = {
        paragraphs,
        anchor: bp.anchor,
        insets: bp.insets.map((v) => round2(v)) as TextBody['insets'],
        wrap: bp.wrap,
        autofit: bp.autofit,
        defaults
      }
      // Alineación por defecto heredada (p. ej. títulos centrados en el diseño «Título»).
      if (lvl0.align && lvl0.align !== 'left') for (const p of paragraphs) if (!p.align && !txBody) p.align = lvl0.align
    }
    return el
  }

  async readPic(node: XNode, ctx: SlideCtx, tf: GroupTf, groupId: string | undefined): Promise<SlideElement | undefined> {
    const nvPr = child(node, 'nvPicPr/nvPr')
    if (child(nvPr, 'videoFile') || findAll(nvPr ?? node, 'media').some((m) => /video/i.test(JSON.stringify(m.attrs)))) ctx.warn.add('video')
    if (child(nvPr, 'audioFile') || child(nvPr, 'wavAudioFile')) ctx.warn.add('audio')
    const ph = phOf(node)
    if (ctx.isMaster && ph) return undefined
    let xfrm = readXfrm(child(node, 'spPr/xfrm'))
    for (const n of this.phChain(ph, ctx).reverse()) if (!xfrm) xfrm = readXfrm(child(n, 'spPr/xfrm'))
    if (!xfrm) return undefined
    const blip = child(node, 'blipFill/blip')
    const svg = findAll(blip ?? node, 'svgBlip')[0]
    const rid = attr(svg, 'r:embed') ?? attr(blip, 'r:embed')
    const rel = rid ? ctx.rels.get(rid) : undefined
    if (!rel || rel.external) return undefined
    const base = this.base(node, ctx, xfrm, tf, groupId)
    const descr = base.descr
    delete (base as { descr?: string }).descr
    // Iconos guardados por Astra Archives: se recuperan como iconos editables.
    const iconName = /^Icono (.+)$/.exec(base.name ?? '')?.[1]
    if (iconName && svg) {
      const svgText = await this.text(rel.target)
      const icon = svgText ? parseIconSvg(svgText) : undefined
      if (icon) return { ...base, kind: 'icon', iconName, ...icon } satisfies IconElement
    }
    const mediaId = await this.mediaFor(rel.target)
    if (!mediaId) return undefined
    const src = child(node, 'blipFill/srcRect')
    const crop = src
      ? { l: (numAttr(src, 'l') ?? 0) / 100000, t: (numAttr(src, 't') ?? 0) / 100000, r: (numAttr(src, 'r') ?? 0) / 100000, b: (numAttr(src, 'b') ?? 0) / 100000 }
      : undefined
    const line = readLine(child(node, 'spPr/ln'), ctx) ?? { type: 'none' }
    const el: ImageElement = {
      ...base,
      kind: 'image',
      mediaId,
      line,
      ...(crop && (crop.l || crop.t || crop.r || crop.b) ? { crop } : {}),
      ...(descr ? { alt: descr } : {}),
      ...(ph ? { placeholder: roleOf(ph.type) } : {})
    }
    return el
  }

  async readGraphicFrame(node: XNode, ctx: SlideCtx, tf: GroupTf, groupId: string | undefined): Promise<SlideElement | undefined> {
    const data = child(node, 'graphic/graphicData')
    const uri = attr(data, 'uri') ?? ''
    const xfrm = readXfrm(child(node, 'xfrm'))
    if (uri.endsWith('/table')) {
      const tbl = child(data, 'tbl')
      if (!tbl || !xfrm) return undefined
      const base = this.base(node, ctx, xfrm, tf, groupId)
      delete (base as { descr?: string }).descr
      return this.readTable(tbl, base, ctx)
    }
    if (uri.endsWith('/chart')) {
      const rid = attr(child(data, 'chart'), 'r:id')
      const rel = rid ? ctx.rels.get(rid) : undefined
      const root = rel ? await this.xml(rel.target) : undefined
      const parsed = root ? readChart(root, ctx) : undefined
      if (!parsed || !xfrm) {
        ctx.warn.add('chart')
        return undefined
      }
      const base = this.base(node, ctx, xfrm, tf, groupId)
      delete (base as { descr?: string }).descr
      return { ...base, kind: 'chart', ...parsed } satisfies ChartElement
    }
    if (uri.includes('/diagram')) ctx.warn.add('smartart')
    else if (uri.includes('/ole') || uri.includes('presentationml/2006/ole')) ctx.warn.add('ole')
    else if (uri.includes('chartex') || uri.includes('chart')) ctx.warn.add('chart')
    else ctx.warn.add('ole')
    return undefined
  }

  readTable(tbl: XNode, base: Omit<TableElement, 'kind' | 'cols' | 'rows'>, ctx: SlideCtx): TableElement {
    const cols = children(child(tbl, 'tblGrid'), 'gridCol').map((c) => round2((numAttr(c, 'w') ?? 0) / EMU_PER_PT))
    const tblPr = child(tbl, 'tblPr')
    const styled = !!child(tblPr, 'tableStyleId')
    const firstRow = boolAttr(tblPr, 'firstRow') ?? false
    const bandRow = boolAttr(tblPr, 'bandRow') ?? false
    const rows: TableElement['rows'] = []
    const trs = children(tbl, 'tr')
    trs.forEach((tr, ri) => {
      const cells: TableCell[] = []
      for (const tc of children(tr, 'tc')) {
        const tcPr = child(tc, 'tcPr')
        const txBody = child(tc, 'txBody')
        const paragraphs = txBody ? readParagraphs(txBody, [this.defaultTextStyle], ctx, ctx.rels) : [{ runs: [] }]
        const cell: TableCell = { paragraphs }
        const fill = readFill(tcPr, ctx)
        if (fill) cell.fill = fill
        const gs = numAttr(tc, 'gridSpan')
        const rs = numAttr(tc, 'rowSpan')
        if (gs && gs > 1) cell.colSpan = gs
        if (rs && rs > 1) cell.rowSpan = rs
        if (boolAttr(tc, 'hMerge') || boolAttr(tc, 'vMerge')) cell.merged = true
        const anchor = attr(tcPr, 'anchor')
        if (anchor) cell.anchor = anchor === 't' ? 'top' : anchor === 'b' ? 'bottom' : 'middle'
        const borders: TableCell['borders'] = {}
        for (const [k, tag] of [['l', 'lnL'], ['r', 'lnR'], ['t', 'lnT'], ['b', 'lnB']] as const) {
          const ln = readLine(child(tcPr, tag), ctx)
          if (ln && !(ln.type === 'solid' && ln.width === 0)) borders[k] = ln
        }
        if (Object.keys(borders).length) cell.borders = borders
        // Aproximación del estilo de tabla de Office: encabezado con el color de énfasis y filas alternas.
        if (styled && !cell.fill) {
          if (firstRow && ri === 0) {
            cell.fill = { type: 'solid', color: 'accent1' }
            for (const p of cell.paragraphs) for (const r of p.runs) {
              r.color ??= 'bg1'
              r.bold ??= true
            }
          } else if (bandRow && (ri - (firstRow ? 1 : 0)) % 2 === 0) cell.fill = { type: 'solid', color: 'bg2' }
        }
        cells.push(cell)
      }
      rows.push({ h: round2((numAttr(tr, 'h') ?? 0) / EMU_PER_PT), cells })
    })
    // Normaliza: todas las filas con tantas celdas como columnas.
    const ncols = Math.max(cols.length, ...rows.map((r) => r.cells.length))
    while (cols.length < ncols) cols.push(cols[cols.length - 1] ?? 72)
    for (const r of rows) while (r.cells.length < ncols) r.cells.push({ paragraphs: [{ runs: [] }] })
    for (const r of rows) if (!r.h) r.h = Math.max(20, base.h / Math.max(1, rows.length))
    return { ...base, kind: 'table', cols, rows }
  }

  // ── Fondos ───────────────────────────────────────────────────────────────

  async readBackground(root: XNode, rels: Rels, ctx: Ctx): Promise<Background | 'none' | undefined> {
    const bg = child(root, 'cSld/bg')
    if (!bg) return undefined
    const bgPr = child(bg, 'bgPr')
    if (bgPr) {
      const blip = child(bgPr, 'blipFill/blip')
      if (blip) {
        const rel = rels.get(attr(blip, 'r:embed') ?? '')
        const mediaId = rel && !rel.external ? await this.mediaFor(rel.target) : undefined
        if (mediaId) return { type: 'image', mediaId }
        return undefined
      }
      const fill = readFill(bgPr, ctx)
      if (fill?.type === 'solid') return { type: 'solid', color: fill.color }
      if (fill?.type === 'gradient') return { type: 'gradient', angle: fill.angle, stops: fill.stops }
      return undefined
    }
    const ref = child(bg, 'bgRef')
    if (ref) {
      const c = readColorNode(colorChild(ref), ctx)
      if (c) return { type: 'solid', color: c.color }
    }
    return undefined
  }
}

function roleOf(type: string): PlaceholderRole {
  const t = normType(type)
  if (t === 'title') return 'title'
  if (t === 'subTitle') return 'subTitle'
  if (t === 'body') return 'body'
  if (t === 'pic') return 'pic'
  return 'other'
}

/** Reconstruye un icono a partir del SVG que escribe Astra Archives. */
function parseIconSvg(svg: string): Pick<IconElement, 'nodes' | 'color' | 'strokeWidth'> | undefined {
  try {
    const root = parseXml(svg)
    if (local(root.name) !== 'svg') return undefined
    const nodes: IconNode[] = []
    const ALLOWED = new Set(['path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse'])
    for (const c of root.children) {
      if (!ALLOWED.has(local(c.name))) continue
      const a: Record<string, string> = {}
      for (const [k, v] of Object.entries(c.attrs)) if (/^[a-z][a-zA-Z0-9-]*$/.test(k)) a[k] = v
      nodes.push([local(c.name), a])
    }
    if (!nodes.length) return undefined
    const color = (attr(root, 'stroke') ?? '#000000').replace('#', '').toUpperCase()
    return { nodes, color: /^[0-9A-F]{6}$/.test(color) ? color : '000000', strokeWidth: Number(attr(root, 'stroke-width') ?? 2) || 2 }
  } catch {
    return undefined
  }
}

// ── Gráficos ───────────────────────────────────────────────────────────────

function readChart(root: XNode, ctx: Ctx): Pick<ChartElement, 'chartType' | 'categories' | 'series' | 'title' | 'showLegend' | 'showValues'> | undefined {
  const chart = child(root, 'chart')
  const plot = child(chart, 'plotArea')
  if (!plot) return undefined
  const kinds = plot.children.filter((c) => local(c.name).endsWith('Chart'))
  if (kinds.length !== 1) return undefined
  const k = kinds[0]!
  let chartType: ChartType
  switch (local(k.name)) {
    case 'barChart':
      chartType = attr(child(k, 'barDir'), 'val') === 'bar' ? 'bar' : 'column'
      break
    case 'lineChart':
      chartType = 'line'
      break
    case 'pieChart':
    case 'doughnutChart':
      chartType = 'pie'
      break
    default:
      return undefined
  }
  const ptValues = (n: XNode | undefined): string[] => {
    const cache = n ? (findAll(n, 'strCache')[0] ?? findAll(n, 'numCache')[0] ?? findAll(n, 'multiLvlStrCache')[0]) : undefined
    if (!cache) return []
    const count = numAttr(child(cache, 'ptCount'), 'val') ?? 0
    const out: string[] = Array.from({ length: count }, () => '')
    const pts = local(cache.name) === 'multiLvlStrCache' ? children(child(cache, 'lvl'), 'pt') : children(cache, 'pt')
    for (const pt of pts) {
      const i = numAttr(pt, 'idx') ?? 0
      out[i] = child(pt, 'v')?.text ?? ''
    }
    return out
  }
  const series = children(k, 'ser').map((ser, i) => {
    const name = ptValues(child(ser, 'tx'))[0] ?? child(ser, 'tx/v')?.text ?? `Serie ${i + 1}`
    const values = ptValues(child(ser, 'val')).map((v) => Number(v) || 0)
    const fill = readFill(child(ser, 'spPr'), ctx)
    const line = readLine(child(ser, 'spPr/ln'), ctx)
    const color = fill?.type === 'solid' ? fill.color : line?.type === 'solid' && chartType === 'line' ? line.color : undefined
    return { name, values, ...(color ? { color } : {}) }
  })
  if (!series.length) return undefined
  const categories = ptValues(child(children(k, 'ser')[0], 'cat'))
  const n = Math.max(categories.length, ...series.map((s) => s.values.length))
  while (categories.length < n) categories.push(String(categories.length + 1))
  for (const s of series) while (s.values.length < n) s.values.push(0)
  const titleNode = child(chart, 'title')
  const title = titleNode ? findAll(titleNode, 't').map((t) => t.text).join('') || undefined : undefined
  const autoDeleted = attr(child(chart, 'autoTitleDeleted'), 'val') === '1'
  const showValues = findAll(k, 'showVal').some((v) => attr(v, 'val') === '1')
  return {
    chartType,
    categories,
    series,
    ...(title && !autoDeleted ? { title } : title ? { title } : {}),
    showLegend: !!child(chart, 'legend'),
    showValues
  }
}

// ── Transiciones y animaciones ─────────────────────────────────────────────

const DIR_FROM: Record<string, Direction> = { l: 'right', r: 'left', u: 'bottom', d: 'top' }

function readTransition(root: XNode, warn: Set<string>): Transition | undefined {
  let tr = child(root, 'transition')
  let p14dur: number | undefined
  if (!tr) {
    const alt = root.children.find((c) => local(c.name) === 'AlternateContent' && findAll(c, 'transition').length)
    if (alt) {
      const choiceTr = findAll(child(alt, 'Choice')!, 'transition')[0]
      p14dur = numAttr(choiceTr, 'p14:dur')
      // Las transiciones de PowerPoint 2010+ (p14) se leen de la alternativa clásica.
      const choiceKind = choiceTr?.children[0] ? local(choiceTr.children[0].name) : undefined
      tr = choiceKind && ['fade', 'push', 'wipe', 'zoom'].includes(choiceKind) ? choiceTr : (findAll(child(alt, 'Fallback') ?? alt, 'transition')[0] ?? choiceTr)
      if (choiceKind && !['fade', 'push', 'wipe', 'zoom'].includes(choiceKind)) warn.add('transition')
    }
  }
  if (!tr) return undefined
  const spd = attr(tr, 'spd')
  const duration = p14dur ?? numAttr(tr, 'p14:dur') ?? numAttr(tr, 'dur') ?? (spd === 'fast' ? 500 : spd === 'slow' ? 1000 : 750)
  const kindNode = tr.children.find((c) => !['sndAc', 'extLst'].includes(local(c.name)))
  if (!kindNode) return undefined
  const kind = local(kindNode.name)
  const dir = attr(kindNode, 'dir')
  switch (kind) {
    case 'fade':
      return { type: 'fade', duration }
    case 'push':
      return { type: 'push', duration, dir: DIR_FROM[dir ?? 'u'] ?? 'bottom' }
    case 'wipe':
      return { type: 'wipe', duration, dir: DIR_FROM[dir ?? 'l'] ?? 'right' }
    case 'zoom':
      return { type: 'zoom', duration }
    default:
      warn.add('transition')
      return { type: 'fade', duration }
  }
}

const FLY_SUBTYPE: Record<string, Direction> = { '8': 'left', '2': 'right', '1': 'top', '4': 'bottom' }

/** Animaciones de entrada por clic: spid del archivo → animación. */
function readAnimations(root: XNode, warn: Set<string>): Map<string, Animation> {
  const out = new Map<string, Animation>()
  const timing = child(root, 'timing')
  if (!timing) return out
  const mainSeq = findAll(timing, 'cTn').find((c) => attr(c, 'nodeType') === 'mainSeq')
  const clicks = children(child(mainSeq, 'childTnLst'), 'par')
  let order = 0
  for (const click of clicks) {
    order++
    for (const ctn of findAll(click, 'cTn')) {
      const cls = attr(ctn, 'presetClass')
      if (!cls) continue
      if (cls !== 'entr') {
        warn.add('anim')
        continue
      }
      const spid = attr(findAll(ctn, 'spTgt')[0], 'spid')
      if (!spid || out.has(spid)) continue
      const durs = findAll(ctn, 'cTn').map((c) => Number(attr(c, 'dur'))).filter((d) => Number.isFinite(d) && d > 1)
      const duration = durs.length ? Math.max(...durs) : 500
      const preset = attr(ctn, 'presetID')
      let anim: Animation
      if (preset === '1') anim = { type: 'appear', duration: 0, order }
      else if (preset === '10') anim = { type: 'fade', duration, order }
      else if (preset === '2') anim = { type: 'fly', dir: FLY_SUBTYPE[attr(ctn, 'presetSubtype') ?? '4'] ?? 'bottom', duration, order }
      else if (preset === '23' || preset === '53') anim = { type: 'zoom', duration, order }
      else {
        warn.add('animtype')
        anim = { type: 'fade', duration, order }
      }
      out.set(spid, anim)
    }
  }
  // Renumera los clics sin huecos.
  const orders = [...new Set([...out.values()].map((a) => a.order))].sort((a, b) => a - b)
  for (const a of out.values()) a.order = orders.indexOf(a.order) + 1
  return out
}

// ── Entrada principal ──────────────────────────────────────────────────────

/** Lee un PPTX. Lanza PptxReadError con un mensaje claro si no se puede abrir. */
export async function readPptx(bytes: Uint8Array): Promise<ReadResult> {
  if (bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new PptxReadError('La presentación está protegida con contraseña o es del formato antiguo de PowerPoint (.ppt).', 'encrypted')
  }
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch {
    throw new PptxReadError('El archivo no es una presentación PPTX válida o está dañado.', 'corrupt')
  }
  const r = new Reader(zip)
  // Documento principal desde _rels/.rels (normalmente ppt/presentation.xml).
  const pkgRels = await r.rels('')
  const main = [...pkgRels.values()].find((x) => x.type.endsWith('/officeDocument'))?.target ?? 'ppt/presentation.xml'
  const presRoot = await r.xml(main)
  if (!presRoot || local(presRoot.name) !== 'presentation') {
    throw new PptxReadError('El archivo no contiene una presentación de PowerPoint.', 'corrupt')
  }
  const presRels = await r.rels(main)
  const sldSz = child(presRoot, 'sldSz')
  const size = { cx: numAttr(sldSz, 'cx') ?? 12192000, cy: numAttr(sldSz, 'cy') ?? 6858000 }
  if (size.cx <= 0 || size.cy <= 0) throw new PptxReadError('El tamaño de las diapositivas no es válido.', 'corrupt')

  // Tema y estilos por defecto (del primer patrón).
  const firstMaster = children(child(presRoot, 'sldMasterIdLst'), 'sldMasterId')[0]
  const masterRel = firstMaster ? presRels.get(attr(firstMaster, 'r:id') ?? '') : undefined
  if (masterRel) await r.master(masterRel.target)
  const firstMasterInfo = masterRel ? r.masters.get(masterRel.target) : undefined
  r.defaultTextStyle = readListStyle(child(presRoot, 'defaultTextStyle'), r.baseCtx(firstMasterInfo?.clrMap ?? { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' }))

  const slides: Slide[] = []
  for (const sldId of children(child(presRoot, 'sldIdLst'), 'sldId')) {
    const rel = presRels.get(attr(sldId, 'r:id') ?? '')
    if (!rel) continue
    const path = rel.target
    const root = await r.xml(path)
    if (!root) continue
    const rels = await r.rels(path)
    const layoutRel = [...rels.values()].find((x) => x.type.endsWith('/slideLayout'))
    const layout = layoutRel ? await r.layout(layoutRel.target) : undefined
    const clrMap = layout?.master.clrMap ?? { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' }
    const ctx: SlideCtx = { ...r.baseCtx(clrMap), rels, partDir: dirname(path), layout, spIds: new Map(), isMaster: false }
    const elements: SlideElement[] = []

    // Elementos decorativos del patrón y del diseño (si la diapositiva los muestra).
    const showMaster = attr(root, 'showMasterSp') !== '0'
    if (layout && showMaster) {
      if (attr(layout.root, 'showMasterSp') !== '0') {
        const mctx: SlideCtx = { ...ctx, rels: layout.master.rels, spIds: new Map(), isMaster: true, layout: undefined }
        await r.readSpTree(child(layout.master.root, 'cSld/spTree'), mctx, identity, undefined, elements)
      }
      const lctx: SlideCtx = { ...ctx, rels: layout.rels, spIds: new Map(), isMaster: true, layout: undefined }
      await r.readSpTree(child(layout.root, 'cSld/spTree'), lctx, identity, undefined, elements)
    }
    await r.readSpTree(child(root, 'cSld/spTree'), ctx, identity, undefined, elements)

    // Fondo: diapositiva → diseño → patrón. El blanco del tema (bg1) no se guarda.
    let background = await r.readBackground(root, rels, ctx)
    if (!background && layout) background = await r.readBackground(layout.root, layout.rels, ctx)
    if (!background && layout) background = await r.readBackground(layout.master.root, layout.master.rels, ctx)
    const bg = background && background !== 'none' && !(background.type === 'solid' && background.color === 'bg1') ? background : undefined

    // Notas del presentador.
    let notes = ''
    const notesRel = [...rels.values()].find((x) => x.type.endsWith('/notesSlide'))
    if (notesRel) {
      const nroot = await r.xml(notesRel.target)
      const body = (nroot ? collectPhs(nroot) : []).find((p) => p.type === 'body')
      const tx = child(body?.node, 'txBody')
      if (tx) {
        notes = children(tx, 'p')
          .map((p) =>
            p.children
              .map((c) => (local(c.name) === 'r' || local(c.name) === 'fld' ? (child(c, 't')?.text ?? '') : local(c.name) === 'br' ? '\n' : ''))
              .join('')
          )
          .join('\n')
          .replace(/\s+$/, '')
      }
    }

    const transition = readTransition(root, r.warn)
    const anims = readAnimations(root, r.warn)
    for (const [spid, anim] of anims) {
      const id = ctx.spIds.get(spid)
      const el = id ? elements.find((e) => e.id === id) : undefined
      if (el) el.anim = anim
    }

    const slide: Slide = {
      id: newId('s'),
      layout: layout?.layoutId ?? 'custom',
      elements,
      notes,
      ...(bg ? { background: bg } : {}),
      ...(transition && transition.type !== 'none' ? { transition } : {}),
      ...(attr(root, 'show') === '0' ? { hidden: true } : {})
    }
    slides.push(slide)
  }

  const coreXml = await r.xml('docProps/core.xml').catch(() => undefined)
  const title = child(coreXml, 'title')?.text || undefined
  const pres: Presentation = { size, theme: r.theme, slides, media: r.media, ...(title ? { title } : {}) }
  return { pres, warnings: warningText(r.warn) }
}
