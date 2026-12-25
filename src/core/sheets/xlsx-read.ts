/**
 * Lectura de libros XLSX al modelo de `model.ts`.
 *
 * Se usa ExcelJS para celdas, estilos, combinaciones, columnas, filas, vistas, formatos
 * condicionales, tablas, notas y configuración de página. Lo que ExcelJS no lee (o lee mal) se
 * lee directamente del XML: gráficos (DrawingML), validación de datos, nombres definidos con su
 * ámbito, colores del tema y la detección de lo que no se puede conservar.
 */
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { parseXml, type XNode } from '../documents/xml'
import { MAX_COLS, MAX_ROWS, parseRect, parseSqref, type Rect } from './address'
import { utcDateToSerial } from './dates'
import { parseEn, toEn } from './formula/parser'
import {
  intern,
  newSheet,
  setCellRaw,
  type BorderSide,
  type Cell,
  type CfPoint,
  type CfRule,
  type CfStyle,
  type Chart,
  type ChartSeries,
  type ChartType,
  type CondFormat,
  type DefinedName,
  type Sheet,
  type Style,
  type Table,
  type Validation,
  type Workbook
} from './model'
import { err, parseErrorLiteral, type Scalar } from './values'

export class XlsxError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'XlsxError'
  }
}

/* ── XML con prefijos variables ─────────────────────────────────────────── */

const local = (n: XNode) => n.name.slice(n.name.indexOf(':') + 1)
const kid = (n: XNode | undefined, name: string) => n?.children.find((c) => local(c) === name)
const kids = (n: XNode | undefined, name: string) => (n ? n.children.filter((c) => local(c) === name) : [])
function deep(n: XNode | undefined, name: string): XNode | undefined {
  if (!n) return undefined
  for (const c of n.children) {
    if (local(c) === name) return c
    const d = deep(c, name)
    if (d) return d
  }
  return undefined
}
function deepAll(n: XNode | undefined, name: string, out: XNode[] = []): XNode[] {
  if (!n) return out
  for (const c of n.children) {
    if (local(c) === name) out.push(c)
    deepAll(c, name, out)
  }
  return out
}
const text = (n: XNode | undefined): string => (n ? (n.text ?? n.children.map(text).join('')) : '')
const at = (n: XNode | undefined, name: string): string | undefined => {
  if (!n) return undefined
  if (name in n.attrs) return n.attrs[name]
  const k = Object.keys(n.attrs).find((a) => a.slice(a.indexOf(':') + 1) === name)
  return k ? n.attrs[k] : undefined
}

function resolvePath(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const parts = base.split('/').slice(0, -1)
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg !== '.') parts.push(seg)
  }
  return parts.join('/')
}

async function readRels(zip: JSZip, partPath: string): Promise<Map<string, { target: string; type: string }>> {
  const dir = partPath.split('/').slice(0, -1).join('/')
  const file = zip.file(`${dir}/_rels/${partPath.split('/').pop()}.rels`)
  const out = new Map<string, { target: string; type: string }>()
  if (!file) return out
  const root = parseXml(await file.async('string'))
  for (const r of kids(root, 'Relationship')) {
    const id = at(r, 'Id')
    const target = at(r, 'Target')
    if (id && target) out.set(id, { target: at(r, 'TargetMode') === 'External' ? target : resolvePath(partPath, target), type: at(r, 'Type') ?? '' })
  }
  return out
}

/* ── Colores ───────────────────────────────────────────────────────────── */

const DEFAULT_THEME = ['FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47', '0563C1', '954F72']

const INDEXED = [
  '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00',
  'FF00FF', '00FFFF', '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080', '9999FF', '993366', 'FFFFCC', 'CCFFFF',
  '660066', 'FF8080', '0066CC', 'CCCCFF', '000080', 'FF00FF', 'FFFF00', '00FFFF', '800080', '800000', '008080', '0000FF', '00CCFF', 'CCFFFF',
  'CCFFCC', 'FFFF99', '99CCFF', 'FF99CC', 'CC99FF', 'FFCC99', '3366FF', '33CCCC', '99CC00', 'FFCC00', 'FF9900', 'FF6600', '666699', '969696',
  '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333'
]

function applyTint(hex: string, tint: number): string {
  if (!tint) return hex
  const ch = [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
  const [r, g, b] = ch as [number, number, number]
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  let h = 0
  let s = 0
  let l = (max + min) / 2
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    h /= 6
  }
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint
  const hue = (p: number, q: number, t: number) => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  let out: number[]
  if (s === 0) out = [l, l, l]
  else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s
    const p = 2 * l - q
    out = [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)]
  }
  return out.map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()
}

type XColor = { argb?: string; theme?: number; tint?: number; indexed?: number } | undefined

function makeColor(theme: string[]) {
  return (c: XColor): string | undefined => {
    if (!c) return undefined
    let hex: string | undefined
    if (c.argb && /^[0-9a-f]{6,8}$/i.test(c.argb)) hex = c.argb.slice(-6)
    else if (c.theme !== undefined) hex = theme[c.theme] ?? DEFAULT_THEME[c.theme]
    else if (c.indexed !== undefined) {
      if (c.indexed === 64 || c.indexed === 65) return undefined // automático
      hex = INDEXED[c.indexed]
    }
    if (!hex) return undefined
    return `#${applyTint(hex.toUpperCase(), c.tint ?? 0).toLowerCase()}`
  }
}

async function readTheme(zip: JSZip): Promise<string[]> {
  const f = zip.file('xl/theme/theme1.xml')
  if (!f) return DEFAULT_THEME
  try {
    const root = parseXml(await f.async('string'))
    const scheme = deep(root, 'clrScheme')
    const get = (name: string) => {
      const n = kid(scheme, name)
      const srgb = kid(n, 'srgbClr')
      if (srgb) return at(srgb, 'val')
      return at(kid(n, 'sysClr'), 'lastClr')
    }
    const order = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']
    return order.map((k, i) => get(k) ?? DEFAULT_THEME[i]!)
  } catch {
    return DEFAULT_THEME
  }
}

/* ── Estilos ───────────────────────────────────────────────────────────── */

const BORDER_STYLES = new Set<BorderSide['style']>([
  'thin', 'medium', 'thick', 'dashed', 'dotted', 'double', 'hair', 'mediumDashed', 'dashDot', 'mediumDashDot', 'dashDotDot', 'mediumDashDotDot', 'slantDashDot'
])

function convertStyle(s: Partial<ExcelJS.Style> | undefined, color: (c: XColor) => string | undefined): Style | undefined {
  if (!s) return undefined
  const out: Style = {}
  const f = s.font
  if (f) {
    const font: NonNullable<Style['font']> = {}
    if (f.name && f.name !== 'Calibri') font.name = f.name
    if (f.size && f.size !== 11) font.size = f.size
    if (f.bold) font.b = true
    if (f.italic) font.i = true
    if (f.underline && f.underline !== 'none') font.u = true
    if (f.strike) font.s = true
    const fc = color(f.color as XColor)
    if (fc && fc !== '#000000') font.color = fc
    if (Object.keys(font).length) out.font = font
  }
  const fill = s.fill as ExcelJS.FillPattern | undefined
  if (fill && fill.type === 'pattern' && fill.pattern && fill.pattern !== 'none') {
    const c = color((fill.pattern === 'solid' ? fill.fgColor : (fill.fgColor ?? fill.bgColor)) as XColor)
    if (c) out.fill = c
  }
  const b = s.border
  if (b) {
    const side = (x: Partial<ExcelJS.Border> | undefined): BorderSide | undefined => {
      if (!x || !x.style || !BORDER_STYLES.has(x.style as BorderSide['style'])) return undefined
      const c = color(x.color as XColor)
      return c && c !== '#000000' ? { style: x.style as BorderSide['style'], color: c } : { style: x.style as BorderSide['style'] }
    }
    const border = { t: side(b.top), r: side(b.right), b: side(b.bottom), l: side(b.left) }
    if (border.t || border.r || border.b || border.l) out.border = border
  }
  const a = s.alignment
  if (a) {
    if (a.horizontal && (a.horizontal as string) !== 'general') out.h = a.horizontal as Style['h']
    if (a.vertical && a.vertical !== 'bottom') out.v = a.vertical === 'distributed' || a.vertical === 'justify' ? 'middle' : (a.vertical as Style['v'])
    if (a.wrapText) out.wrap = true
    if (a.indent) out.indent = a.indent
    if (typeof a.textRotation === 'number' && a.textRotation) out.rot = a.textRotation
  }
  if (s.numFmt && s.numFmt !== 'General') out.fmt = s.numFmt
  return intern(out)
}

/* ── Fórmulas ──────────────────────────────────────────────────────────── */

/** Forma canónica de una fórmula del archivo (sin «=», sin prefijos _xlfn.). */
function canonicalFormula(f: string): string {
  const src = f.startsWith('=') ? f.slice(1) : f
  try {
    return toEn(parseEn(src))
  } catch {
    return src
  }
}

function scalarOf(v: unknown): Scalar {
  if (v === null || v === undefined) return null
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v
  if (v instanceof Date) return utcDateToSerial(v)
  if (typeof v === 'object') {
    const o = v as { error?: string; richText?: { text: string }[]; text?: unknown }
    if (o.error) return parseErrorLiteral(o.error) ?? err('#VALUE!')
    if (o.richText) return o.richText.map((t) => t.text).join('')
    if (o.text !== undefined) return scalarOf(o.text)
  }
  return null
}

/* ── Validación de datos (del XML: ExcelJS expande cada celda) ─────────── */

const VALIDATION_TYPES = new Set(['list', 'whole', 'decimal', 'date', 'time', 'textLength', 'custom'])

function readValidations(sheetXml: XNode, lost: Set<string>): Validation[] {
  const out: Validation[] = []
  let i = 0
  for (const dv of kids(kid(sheetXml, 'dataValidations'), 'dataValidation')) {
    const type = at(dv, 'type') ?? 'none'
    const ranges = parseSqref(at(dv, 'sqref') ?? '')
    if (type === 'none' || !ranges.length) continue
    if (!VALIDATION_TYPES.has(type)) {
      lost.add('validaciones de datos de tipos no admitidos')
      continue
    }
    const f1 = text(kid(dv, 'formula1')) || undefined
    const f2 = text(kid(dv, 'formula2')) || undefined
    out.push({
      id: `v${++i}`,
      ranges,
      type: type as Validation['type'],
      op: (at(dv, 'operator') as Validation['op']) ?? (type === 'list' || type === 'custom' ? undefined : 'between'),
      f1: f1 !== undefined ? canonicalFormula(f1) : undefined,
      f2: f2 !== undefined ? canonicalFormula(f2) : undefined,
      allowBlank: at(dv, 'allowBlank') === '1' || at(dv, 'allowBlank') === 'true',
      showDropdown: !(at(dv, 'showDropDown') === '1' || at(dv, 'showDropDown') === 'true'),
      errorStyle: (at(dv, 'errorStyle') as Validation['errorStyle']) ?? 'stop',
      errorTitle: at(dv, 'errorTitle'),
      error: at(dv, 'error'),
      promptTitle: at(dv, 'promptTitle'),
      prompt: at(dv, 'prompt')
    })
  }
  // Validaciones de Excel 2010+ (listas que apuntan a otras hojas) en extLst.
  for (const dv of deepAll(kid(sheetXml, 'extLst'), 'dataValidation')) {
    const type = at(dv, 'type') ?? 'none'
    const sqref = text(deep(dv, 'sqref'))
    const ranges = parseSqref(sqref)
    if (!VALIDATION_TYPES.has(type) || !ranges.length) continue
    const f1 = text(deep(kid(dv, 'formula1'), 'f')) || undefined
    const f2 = text(deep(kid(dv, 'formula2'), 'f')) || undefined
    out.push({
      id: `v${++i}`,
      ranges,
      type: type as Validation['type'],
      op: (at(dv, 'operator') as Validation['op']) ?? (type === 'list' || type === 'custom' ? undefined : 'between'),
      f1: f1 !== undefined ? canonicalFormula(f1) : undefined,
      f2: f2 !== undefined ? canonicalFormula(f2) : undefined,
      allowBlank: at(dv, 'allowBlank') === '1',
      showDropdown: at(dv, 'showDropDown') !== '1',
      errorStyle: (at(dv, 'errorStyle') as Validation['errorStyle']) ?? 'stop',
      errorTitle: at(dv, 'errorTitle'),
      error: at(dv, 'error'),
      promptTitle: at(dv, 'promptTitle'),
      prompt: at(dv, 'prompt')
    })
  }
  return out
}

/* ── Gráficos (DrawingML) ──────────────────────────────────────────────── */

interface RawAnchor {
  from: { c: number; r: number; dx: number; dy: number }
  to?: { c: number; r: number; dx: number; dy: number }
  ext?: { w: number; h: number }
}

const EMU_PX = 9525

function readMarker(n: XNode | undefined) {
  return {
    c: Number(text(kid(n, 'col')) || 0),
    r: Number(text(kid(n, 'row')) || 0),
    dx: Math.round(Number(text(kid(n, 'colOff')) || 0) / EMU_PX),
    dy: Math.round(Number(text(kid(n, 'rowOff')) || 0) / EMU_PX)
  }
}

function seriesRef(n: XNode | undefined): string | undefined {
  const f = deep(n, 'f')
  return f ? canonicalFormula(text(f)) : undefined
}

function richTitle(n: XNode | undefined): string | undefined {
  if (!n) return undefined
  const runs = deepAll(n, 't').map(text)
  if (runs.length) return runs.join('')
  const ref = deep(n, 'f')
  return ref ? undefined : undefined
}

function readChartXml(root: XNode, lost: Set<string>): Omit<Chart, 'id' | 'anchor'> | null {
  const chart = kid(root, 'chart')
  const plot = kid(chart, 'plotArea')
  if (!plot) return null
  const groups = plot.children.filter((c) => /Chart$/.test(local(c)))
  const g = groups[0]
  if (!g) return null
  if (groups.length > 1) lost.add('gráficos combinados (se muestra solo el primer tipo)')
  const kind = local(g)
  let type: ChartType
  switch (kind) {
    case 'barChart':
    case 'bar3DChart':
      type = at(kid(g, 'barDir'), 'val') === 'bar' ? 'bar' : 'column'
      break
    case 'lineChart':
    case 'line3DChart':
    case 'stockChart':
      type = 'line'
      break
    case 'areaChart':
    case 'area3DChart':
      type = 'area'
      break
    case 'pieChart':
    case 'pie3DChart':
    case 'doughnutChart':
    case 'ofPieChart':
      type = 'pie'
      break
    case 'scatterChart':
    case 'bubbleChart':
      type = 'scatter'
      break
    default:
      lost.add('gráficos de tipos no admitidos (radar, superficie…)')
      return null
  }
  if (/3D|doughnut|ofPie|bubble|stock/.test(kind)) lost.add('gráficos 3D, de anillos o de burbujas (se muestran como su tipo básico)')
  const grouping = at(kid(g, 'grouping'), 'val')
  const series: ChartSeries[] = kids(g, 'ser').map((s) => {
    const tx = kid(s, 'tx')
    const nameRef = seriesRef(tx)
    const literal = text(deep(tx, 'v')) || undefined
    const color = at(deep(kid(s, 'spPr'), 'srgbClr'), 'val')
    const cat = type === 'scatter' ? seriesRef(kid(s, 'xVal')) : seriesRef(kid(s, 'cat'))
    const val = type === 'scatter' ? seriesRef(kid(s, 'yVal')) : seriesRef(kid(s, 'val'))
    return { name: literal, nameRef, cat, val: val ?? '', color: color && /^[0-9a-f]{6}$/i.test(color) ? `#${color.toLowerCase()}` : undefined }
  })
  if (!series.length || series.some((s) => !s.val)) return null
  const legendPos = at(kid(kid(chart, 'legend'), 'legendPos'), 'val')
  const axes = [...kids(plot, 'catAx'), ...kids(plot, 'valAx'), ...kids(plot, 'dateAx')]
  const catAx = axes.find((a) => at(kid(a, 'axPos'), 'val') === 'b' || at(kid(a, 'axPos'), 'val') === 'l') ?? axes[0]
  const valAx = axes.find((a) => a !== catAx && local(a) === 'valAx')
  const axisTitle = (a: XNode | undefined) => richTitle(kid(a, 'title'))
  const autoDeleted = at(kid(chart, 'autoTitleDeleted'), 'val') === '1'
  let title = richTitle(kid(chart, 'title'))
  if (!title && kid(chart, 'title') && !autoDeleted && series.length === 1) title = series[0]!.name
  return {
    type,
    title,
    series,
    legend: kid(chart, 'legend') ? ((legendPos as Chart['legend']) ?? 'r') : 'none',
    xTitle: axisTitle(type === 'bar' ? valAx : catAx),
    yTitle: axisTitle(type === 'bar' ? catAx : valAx),
    stacked: grouping === 'stacked' || grouping === 'percentStacked',
    gridlines: !!(valAx && kid(valAx, 'majorGridlines')),
    dataLabels: at(deep(kid(g, 'dLbls'), 'showVal'), 'val') === '1'
  }
}

async function readDrawing(zip: JSZip, drawingPath: string, lost: Set<string>): Promise<{ chart: Omit<Chart, 'id' | 'anchor'>; anchor: RawAnchor }[]> {
  const file = zip.file(drawingPath)
  if (!file) return []
  const root = parseXml(await file.async('string'))
  const rels = await readRels(zip, drawingPath)
  const out: { chart: Omit<Chart, 'id' | 'anchor'>; anchor: RawAnchor }[] = []
  for (const a of root.children.filter((c) => /Anchor$/.test(local(c)))) {
    const anchor: RawAnchor = { from: readMarker(kid(a, 'from')) }
    if (kid(a, 'to')) anchor.to = readMarker(kid(a, 'to'))
    const ext = kid(a, 'ext')
    if (ext) anchor.ext = { w: Math.round(Number(at(ext, 'cx') ?? 0) / EMU_PX), h: Math.round(Number(at(ext, 'cy') ?? 0) / EMU_PX) }
    if (local(a) === 'absoluteAnchor') {
      const pos = kid(a, 'pos')
      anchor.from = { c: 0, r: 0, dx: Math.round(Number(at(pos, 'x') ?? 0) / EMU_PX), dy: Math.round(Number(at(pos, 'y') ?? 0) / EMU_PX) }
    }
    if (kid(a, 'pic')) {
      lost.add('imágenes')
      continue
    }
    if (kid(a, 'sp') || kid(a, 'grpSp') || kid(a, 'cxnSp')) {
      lost.add('formas y cuadros de texto')
      continue
    }
    const frame = kid(a, 'graphicFrame')
    if (!frame) continue
    const chartRef = deep(frame, 'chart')
    const rid = chartRef ? at(chartRef, 'id') : undefined
    const target = rid ? rels.get(rid) : undefined
    if (!target || !/\/chart$/.test(target.type)) {
      lost.add('objetos incrustados')
      continue
    }
    const cf = zip.file(target.target)
    if (!cf) continue
    try {
      const chart = readChartXml(parseXml(await cf.async('string')), lost)
      if (chart) out.push({ chart, anchor })
      else lost.add('gráficos que no se pudieron leer')
    } catch {
      lost.add('gráficos que no se pudieron leer')
    }
  }
  return out
}

/* ── Formato condicional ───────────────────────────────────────────────── */

type XRule = {
  type: string
  operator?: string
  formulae?: (string | number)[]
  style?: Partial<ExcelJS.Style>
  text?: string
  rank?: number
  percent?: boolean
  bottom?: boolean
  aboveAverage?: boolean
  cfvo?: { type: string; value?: number | string }[]
  color?: XColor[] | XColor
  stopIfTrue?: boolean
  priority?: number
}

function cfStyle(s: Partial<ExcelJS.Style> | undefined, color: (c: XColor) => string | undefined): CfStyle {
  const out: CfStyle = {}
  if (s?.font) {
    const f = s.font
    const font: NonNullable<CfStyle['font']> = {}
    if (f.bold) font.b = true
    if (f.italic) font.i = true
    if (f.underline && f.underline !== 'none') font.u = true
    if (f.strike) font.s = true
    const c = color(f.color as XColor)
    if (c) font.color = c
    if (Object.keys(font).length) out.font = font
  }
  const fill = s?.fill as ExcelJS.FillPattern | undefined
  if (fill && fill.type === 'pattern') {
    const c = color((fill.bgColor ?? fill.fgColor) as XColor) ?? color(fill.fgColor as XColor)
    if (c) out.fill = c
  }
  if (s?.numFmt) out.fmt = typeof s.numFmt === 'string' ? s.numFmt : undefined
  return out
}

function cfPoint(p: { type: string; value?: number | string } | undefined, fallback: CfPoint['type']): CfPoint {
  if (!p) return { type: fallback }
  const t = (['min', 'max', 'num', 'percent', 'percentile', 'formula'] as const).find((x) => x === p.type)
  if (!t) return { type: fallback }
  return p.value !== undefined ? { type: t, value: t === 'formula' ? canonicalFormula(String(p.value)) : Number(p.value) } : { type: t }
}

function convertCf(ref: string, rules: XRule[], color: (c: XColor) => string | undefined, lost: Set<string>, nextId: () => string): CondFormat[] {
  const ranges = parseSqref(ref)
  if (!ranges.length) return []
  const out: CondFormat[] = []
  for (const r of [...rules].sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))) {
    const f = (i: number) => (r.formulae?.[i] !== undefined ? canonicalFormula(String(r.formulae[i])) : undefined)
    let rule: CfRule | null = null
    switch (r.type) {
      case 'cellIs': {
        const op = r.operator as Extract<CfRule, { type: 'cellIs' }>['op']
        if (f(0) !== undefined) rule = { type: 'cellIs', op, f1: f(0)!, f2: f(1), style: cfStyle(r.style, color) }
        break
      }
      case 'containsText':
        if (r.operator === 'containsText' || r.operator === undefined) rule = { type: 'containsText', text: r.text ?? '', style: cfStyle(r.style, color) }
        break
      case 'duplicateValues':
        rule = { type: 'duplicateValues', style: cfStyle(r.style, color) }
        break
      case 'uniqueValues':
        rule = { type: 'uniqueValues', style: cfStyle(r.style, color) }
        break
      case 'expression':
        if (f(0) !== undefined) rule = { type: 'expression', f: f(0)!, style: cfStyle(r.style, color) }
        break
      case 'colorScale': {
        const colors = (Array.isArray(r.color) ? r.color : r.color ? [r.color] : []).map((c) => color(c) ?? '#ffffff')
        const points = (r.cfvo ?? []).map((p, i, all) => cfPoint(p, i === 0 ? 'min' : i === all.length - 1 ? 'max' : 'percentile'))
        if (colors.length >= 2 && colors.length === points.length) rule = { type: 'colorScale', colors, points }
        break
      }
      case 'dataBar': {
        const cfvo = r.cfvo ?? []
        const bar = Array.isArray(r.color) ? r.color[0] : (r.color as XColor | undefined)
        rule = { type: 'dataBar', color: color(bar) ?? '#638ec6', min: cfPoint(cfvo[0], 'min'), max: cfPoint(cfvo[1], 'max') }
        break
      }
      case 'top10':
        rule = { type: 'top10', rank: r.rank ?? 10, bottom: !!r.bottom, percent: !!r.percent, style: cfStyle(r.style, color) }
        break
      case 'aboveAverage':
        rule = { type: 'aboveAverage', below: r.aboveAverage === false, style: cfStyle(r.style, color) }
        break
      case 'iconSet':
        lost.add('conjuntos de iconos del formato condicional')
        break
      default:
        lost.add('algunas reglas de formato condicional')
    }
    if (rule) out.push({ id: nextId(), ranges, rule, stop: r.stopIfTrue || undefined })
  }
  return out
}

/* ── Configuración de página ───────────────────────────────────────────── */

const PAPER: Record<number, Sheet['page']['paper']> = { 1: 'Letter', 5: 'Legal', 8: 'A3', 9: 'A4', 11: 'A5' }

/* ── Lectura principal ─────────────────────────────────────────────────── */

interface SheetInfo {
  name: string
  path: string
  state: 'visible' | 'hidden' | 'veryHidden'
  validations: Validation[]
  drawing?: string
}

function decodeRowsSpec(spec: string): { r1: number; r2: number } | undefined {
  const m = /^\$?(\d+):\$?(\d+)$/.exec(spec.trim())
  if (!m) return undefined
  return { r1: Number(m[1]) - 1, r2: Number(m[2]) - 1 }
}

export async function readXlsx(bytes: Uint8Array): Promise<Workbook> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch {
    // Los XLSX con contraseña son un contenedor OLE (CFB), no un ZIP.
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new XlsxError('El libro está protegido con contraseña o es un .xls antiguo. Ábrelo en Excel, quítale la contraseña o guárdalo como .xlsx.')
    throw new XlsxError('El archivo no es un libro XLSX válido.')
  }
  const wbFile = zip.file('xl/workbook.xml')
  if (!wbFile) throw new XlsxError('El archivo no es un libro de Excel (falta xl/workbook.xml).')
  const lost = new Set<string>()
  const wbXml = parseXml(await wbFile.async('string'))
  const wbRels = await readRels(zip, 'xl/workbook.xml')
  const theme = await readTheme(zip)
  const color = makeColor(theme)

  if (zip.file('xl/vbaProject.bin')) lost.add('macros (no se ejecutan ni se conservan)')
  if (Object.keys(zip.files).some((p) => p.startsWith('xl/pivotTables/'))) lost.add('tablas dinámicas (se conservan los valores, no la tabla dinámica)')
  if (Object.keys(zip.files).some((p) => p.startsWith('xl/slicers/') || p.startsWith('xl/timelines/'))) lost.add('segmentaciones de datos')
  if (Object.keys(zip.files).some((p) => p.startsWith('xl/externalLinks/'))) lost.add('vínculos a otros libros (se conserva el último valor)')
  if (at(kid(wbXml, 'workbookPr'), 'date1904') === '1' || at(kid(wbXml, 'workbookPr'), 'date1904') === 'true') lost.add('sistema de fechas 1904 (las fechas se convierten al sistema 1900)')

  if (kid(wbXml, 'workbookProtection')) lost.add('protección de hojas o del libro')
  for (const dn of kids(kid(wbXml, 'definedNames'), 'definedName')) {
    if (at(dn, 'name') === '_xlnm.Print_Titles' && /\$?[A-Z]+:\$?[A-Z]+/.test(text(dn).replace(/'[^']*'!/g, ''))) lost.add('columnas que se repiten al imprimir')
  }

  const infos: SheetInfo[] = []
  for (const s of kids(kid(wbXml, 'sheets'), 'sheet')) {
    const rid = at(s, 'id')
    const rel = rid ? wbRels.get(rid) : undefined
    if (!rel) continue
    if (!/\/worksheet$/.test(rel.type)) {
      lost.add('hojas de gráfico o de macros')
      continue
    }
    infos.push({ name: at(s, 'name') ?? `Hoja${infos.length + 1}`, path: rel.target, state: (at(s, 'state') as SheetInfo['state']) ?? 'visible', validations: [] })
  }

  // Validaciones y dibujos se leen del XML; las validaciones se quitan antes de pasar el libro
  // a ExcelJS (las expandiría celda a celda: una columna entera son un millón de entradas).
  let modified = false
  for (const info of infos) {
    const f = zip.file(info.path)
    if (!f) continue
    let xml = await f.async('string')
    const head = xml.replace(/<sheetData[\s\S]*<\/sheetData>|<sheetData\/>/, '')
    const sheetRoot = parseXml(head)
    info.validations = readValidations(sheetRoot, lost)
    if (/sparklineGroups/.test(head)) lost.add('minigráficos')
    if (kid(sheetRoot, 'sheetProtection')) lost.add('protección de hojas o del libro')
    if (/<(?:row|col)\b[^>]*\boutlineLevel="[1-9]/.test(xml)) lost.add('agrupaciones de filas o columnas')
    if (/<(?:odd|even|first)(?:Header|Footer)[^>]*>[^<]/.test(head)) lost.add('encabezados y pies de página')
    if (/<brk\b/.test(head)) lost.add('saltos de página manuales')
    if (/<filterColumn\b[^>]*[^/]>/.test(head)) lost.add('criterios de los filtros (las filas ocultas siguen ocultas)')
    const drawing = kid(sheetRoot, 'drawing')
    if (drawing) {
      const rels = await readRels(zip, info.path)
      const rid = at(drawing, 'id')
      if (rid && rels.get(rid)) info.drawing = rels.get(rid)!.target
    }
    if (/<dataValidations[\s>]/.test(xml) || /<x14:dataValidations/.test(xml)) {
      xml = xml.replace(/<dataValidations[\s\S]*?<\/dataValidations>/, '').replace(/<x14:dataValidations[\s\S]*?<\/x14:dataValidations>/, '')
      zip.file(info.path, xml)
      modified = true
    }
  }

  const ex = new ExcelJS.Workbook()
  try {
    const data = modified ? await zip.generateAsync({ type: 'uint8array' }) : bytes
    await ex.xlsx.load(data as unknown as ArrayBuffer)
  } catch (e) {
    throw new XlsxError(`No se pudo leer el libro: ${e instanceof Error ? e.message : String(e)}`)
  }

  const wb: Workbook = { sheets: [], names: [], active: 0, nextSheetId: 1, props: {}, unsupported: [] }
  wb.props = {
    creator: ex.creator || undefined,
    title: ex.title || undefined,
    created: ex.created instanceof Date ? ex.created : undefined,
    modified: ex.modified instanceof Date ? ex.modified : undefined
  }
  let cfSeq = 0
  const nextCf = () => `cf${++cfSeq}`

  for (const ws of ex.worksheets) {
    const info = infos.find((i) => i.name === ws.name) ?? infos[ex.worksheets.indexOf(ws)]
    const sh = newSheet(wb.nextSheetId++, ws.name)
    sh.state = (ws.state as Sheet['state']) ?? info?.state ?? 'visible'
    const props = ws.properties as Partial<ExcelJS.WorksheetProperties> & { tabColor?: XColor }
    if (props.tabColor) sh.tabColor = color(props.tabColor)
    if (props.defaultColWidth) sh.defaultColWidth = Math.round(props.defaultColWidth * 7 + 5)
    if (props.defaultRowHeight && Math.abs(props.defaultRowHeight - 15) > 0.01) sh.defaultRowHeight = Math.round((props.defaultRowHeight * 4) / 3)

    // Columnas
    const cols = ((ws as unknown as { _columns?: (ExcelJS.Column | undefined)[] })._columns ?? []).slice(0, MAX_COLS)
    cols.forEach((col, i) => {
      if (!col) return
      const w = col.width
      if (w !== undefined && w !== null) sh.colWidths.set(i, Math.round(w * 7 + 5))
      if (col.hidden) sh.hiddenCols.add(i)
      const st = convertStyle(col.style, color)
      if (st) sh.colStyles.set(i, st)
    })

    // Filas y celdas
    const rows = (ws as unknown as { _rows?: (ExcelJS.Row | undefined)[] })._rows ?? []
    for (let ri = 0; ri < rows.length && ri < MAX_ROWS; ri++) {
      const row = rows[ri]
      if (!row) continue
      if (row.height && Math.abs(row.height - 15) > 0.01) sh.rowHeights.set(ri, Math.round((row.height * 4) / 3))
      if (row.hidden) sh.hiddenRows.add(ri)
      const cells = (row as unknown as { _cells?: (ExcelJS.Cell | undefined)[] })._cells ?? []
      for (let ci = 0; ci < cells.length; ci++) {
        const cell = cells[ci]
        if (!cell) continue
        const s = convertStyle(cell.style, color)
        const isSlave = cell.isMerged && cell.master !== cell
        const out: Cell = { v: null }
        if (!isSlave) {
          const val = cell.value as unknown
          switch (cell.type) {
            case ExcelJS.ValueType.Formula: {
              const fv = val as { formula?: string; sharedFormula?: string; result?: unknown; shareType?: string; ref?: string }
              const formula = cell.formula
              if (formula) out.f = canonicalFormula(formula)
              out.v = scalarOf(fv.result)
              if (fv.shareType === 'array' && fv.ref) out.arr = fv.ref
              break
            }
            case ExcelJS.ValueType.Hyperlink: {
              const hv = val as { text?: unknown; hyperlink?: string }
              out.v = scalarOf(hv.text)
              if (hv.hyperlink) out.link = hv.hyperlink
              break
            }
            default:
              out.v = scalarOf(val)
          }
          const runs = (val as { richText?: { font?: unknown }[] } | null)?.richText
          if (runs && new Set(runs.map((t) => JSON.stringify(t.font))).size > 1) lost.add('texto con varios formatos en una misma celda')
          const note = cell.note as string | { texts?: { text: string }[] } | undefined
          if (note) out.note = typeof note === 'string' ? note : (note.texts ?? []).map((t) => t.text).join('')
        }
        // Un número de fecha sin formato propio: ExcelJS lo da como Date si el formato es de fecha.
        if (out.v === null && out.f === undefined && !s && !out.note) continue
        if (s) out.s = s
        setCellRaw(sh, ri, ci, out)
      }
    }

    // Combinaciones
    const merges = (ws as unknown as { _merges?: Record<string, { model: { top: number; left: number; bottom: number; right: number } }> })._merges ?? {}
    for (const m of Object.values(merges)) sh.merges.push({ r1: m.model.top - 1, c1: m.model.left - 1, r2: m.model.bottom - 1, c2: m.model.right - 1 })

    // Vista
    const view = ws.views?.[0] as (Partial<ExcelJS.WorksheetView> & { xSplit?: number; ySplit?: number; activeCell?: string; zoomScale?: number }) | undefined
    if (view) {
      if (view.state === 'frozen') sh.freeze = { rows: view.ySplit ?? 0, cols: view.xSplit ?? 0 }
      else if (view.state === 'split') lost.add('paneles divididos (se muestran sin dividir)')
      if (view.showGridLines === false) sh.showGridLines = false
      if (view.zoomScale) sh.zoom = view.zoomScale
      if (view.activeCell) {
        const p = parseRect(view.activeCell)
        if (p) sh.active = { r: p.r1, c: p.c1 }
      }
    }

    // Formato condicional
    for (const cf of (ws as unknown as { conditionalFormattings?: { ref: string; rules: XRule[] }[] }).conditionalFormattings ?? []) {
      sh.cf.push(...convertCf(cf.ref, cf.rules, color, lost, nextCf))
    }

    sh.validations = info?.validations ?? []

    // Filtro automático
    const af = ws.autoFilter as string | { from: string | { row: number; column: number }; to: string | { row: number; column: number } } | undefined
    if (af) {
      let rect: Rect | null = null
      if (typeof af === 'string') rect = parseRect(af)
      else {
        const pt = (x: string | { row: number; column: number }) => (typeof x === 'string' ? parseRect(x) : { r1: x.row - 1, c1: x.column - 1, r2: x.row - 1, c2: x.column - 1 })
        const a = pt(af.from)
        const b = pt(af.to)
        if (a && b) rect = { r1: a.r1, c1: a.c1, r2: b.r2, c2: b.c2 }
      }
      if (rect) {
        sh.autoFilter = { rect, columns: [] }
        // Las filas ocultas dentro del filtro son filas filtradas.
        for (const r of [...sh.hiddenRows]) {
          if (r > rect.r1 && r <= rect.r2) {
            sh.hiddenRows.delete(r)
            sh.filteredRows.add(r)
          }
        }
      }
    }

    // Tablas
    for (const t of Object.values((ws as unknown as { tables?: Record<string, { table?: XTable; model?: XTable }> }).tables ?? {})) {
      const m = t.table ?? t.model
      if (!m) continue
      const rect = parseRect(m.tableRef ?? m.ref ?? '')
      if (!rect) continue
      const table: Table = {
        name: m.displayName ?? m.name ?? `Tabla${sh.tables.length + 1}`,
        rect,
        headerRow: m.headerRow !== false,
        totalsRow: !!m.totalsRow,
        columns: (m.columns ?? []).map((c, i) => c.name ?? `Columna${i + 1}`),
        style: m.style?.theme ?? 'TableStyleMedium2',
        bandedRows: m.style?.showRowStripes !== false,
        bandedCols: !!m.style?.showColumnStripes,
        firstCol: !!m.style?.showFirstColumn,
        lastCol: !!m.style?.showLastColumn,
        showFilter: m.autoFilterRef !== undefined || (m.columns ?? []).some((c) => c.filterButton !== false)
      }
      sh.tables.push(table)
    }

    // Página
    const ps = ws.pageSetup as Partial<ExcelJS.PageSetup> & { printTitlesRow?: string; printArea?: string; showRowColHeaders?: boolean }
    if (ps) {
      sh.page.orientation = ps.orientation === 'landscape' ? 'landscape' : 'portrait'
      sh.page.paper = (ps.paperSize && PAPER[ps.paperSize]) || 'A4'
      if (ps.scale) sh.page.scale = ps.scale
      if (ps.fitToPage) sh.page.fit = ps.fitToHeight === 0 || ps.fitToHeight === undefined ? 'width' : 'page'
      if (ps.showGridLines) sh.page.gridlines = true
      if (ps.showRowColHeaders) sh.page.headings = true
      if (ps.horizontalCentered) sh.page.center = true
      if (ps.margins) sh.page.margins = { ...sh.page.margins, ...ps.margins }
      if (ps.printArea) {
        const r = parseRect(ps.printArea.split(',')[0]!.replace(/^.*!/, ''))
        if (r) sh.page.printArea = r
      }
      if (ps.printTitlesRow) sh.page.titleRows = decodeRowsSpec(ps.printTitlesRow)
    }

    // Gráficos
    if (info?.drawing) {
      const found = await readDrawing(zip, info.drawing, lost)
      for (const { chart, anchor } of found) {
        let w = anchor.ext?.w ?? 480
        let h = anchor.ext?.h ?? 288
        if (anchor.to) {
          w = 0
          for (let c = anchor.from.c; c < anchor.to.c; c++) w += sh.hiddenCols.has(c) ? 0 : (sh.colWidths.get(c) ?? sh.defaultColWidth)
          w += anchor.to.dx - anchor.from.dx
          h = 0
          for (let r = anchor.from.r; r < anchor.to.r; r++) h += sh.hiddenRows.has(r) ? 0 : (sh.rowHeights.get(r) ?? sh.defaultRowHeight)
          h += anchor.to.dy - anchor.from.dy
        }
        sh.charts.push({
          id: `ch${sh.id}-${sh.charts.length + 1}`,
          ...chart,
          anchor: { r: anchor.from.r, c: anchor.from.c, dx: anchor.from.dx, dy: anchor.from.dy, w: Math.max(80, w), h: Math.max(60, h) }
        })
      }
    }

    // Imágenes que ExcelJS sí ve
    if (ws.getImages().length) lost.add('imágenes')
    wb.sheets.push(sh)
  }

  // Nombres definidos (del XML: ExcelJS pierde el ámbito y los que no son rangos).
  for (const dn of kids(kid(wbXml, 'definedNames'), 'definedName')) {
    const name = at(dn, 'name') ?? ''
    if (!name || name.startsWith('_xlnm.')) continue
    const localId = at(dn, 'localSheetId')
    const scope = localId !== undefined ? wb.sheets[Number(localId)]?.id : undefined
    const ref = canonicalFormula(text(dn))
    const d: DefinedName = { name, ref, scope, hidden: at(dn, 'hidden') === '1' || undefined, comment: at(dn, 'comment') }
    wb.names.push(d)
  }

  const activeTab = Number(at(kid(kid(wbXml, 'bookViews'), 'workbookView'), 'activeTab') ?? 0)
  wb.active = Math.min(Math.max(0, activeTab), Math.max(0, wb.sheets.length - 1))
  if (wb.sheets[wb.active]?.state !== 'visible') wb.active = Math.max(0, wb.sheets.findIndex((s) => s.state === 'visible'))
  if (!wb.sheets.length) throw new XlsxError('El libro no tiene hojas de cálculo.')
  wb.unsupported = [...lost]
  return wb
}

interface XTable {
  name?: string
  displayName?: string
  tableRef?: string
  ref?: string
  headerRow?: boolean
  totalsRow?: boolean
  autoFilterRef?: string
  columns?: { name?: string; filterButton?: boolean }[]
  style?: { theme?: string; showRowStripes?: boolean; showColumnStripes?: boolean; showFirstColumn?: boolean; showLastColumn?: boolean }
}

