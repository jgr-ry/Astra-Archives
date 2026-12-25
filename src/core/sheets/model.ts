/**
 * Modelo del libro: hojas con celdas dispersas, estilos internados, y todo lo que se guarda en el
 * XLSX (combinadas, anchos, inmovilizar, validación, formato condicional, tablas, gráficos…).
 *
 * Es un modelo de datos plano (sin clases con lógica de interfaz) para poder clonarlo, pasarlo a
 * un Web Worker y probarlo en Node.
 */
import type { Rect } from './address'
import type { Node } from './formula/ast'
import type { Scalar } from './values'

export interface BorderSide {
  style: 'thin' | 'medium' | 'thick' | 'dashed' | 'dotted' | 'double' | 'hair' | 'mediumDashed' | 'dashDot' | 'mediumDashDot' | 'dashDotDot' | 'mediumDashDotDot' | 'slantDashDot'
  color?: string
}

export interface Style {
  font?: { name?: string; size?: number; b?: boolean; i?: boolean; u?: boolean; s?: boolean; color?: string }
  /** Relleno sólido, '#rrggbb'. */
  fill?: string
  border?: { t?: BorderSide; r?: BorderSide; b?: BorderSide; l?: BorderSide }
  h?: 'left' | 'center' | 'right' | 'justify' | 'fill' | 'centerContinuous' | 'distributed'
  v?: 'top' | 'middle' | 'bottom'
  wrap?: boolean
  indent?: number
  rot?: number
  /** Código de formato de número canónico (como en el archivo). */
  fmt?: string
}

export interface Cell {
  /** Valor (para una fórmula, el último resultado calculado o el guardado por Excel). */
  v: Scalar
  /** Fórmula canónica en inglés, sin «=». */
  f?: string
  /** Estilo internado (comparable por identidad). */
  s?: Style
  /** Fórmula matricial: rango que ocupa (A1:B3). */
  arr?: string
  /** Árbol analizado de la fórmula (caché, no se guarda). */
  n?: Node | null
  /** La fórmula usa funciones que Astra Archives no calcula: se conserva el valor guardado. */
  unk?: boolean
  /** Hipervínculo. */
  link?: string
  /** Nota o comentario. */
  note?: string
  /** Cómo estaba escrita en el CSV: mientras no cambien su valor ni su formato, se guarda igual. */
  csv?: { text: string; v: Scalar; fmt?: string }
}

export type CfRule =
  | { type: 'cellIs'; op: 'greaterThan' | 'lessThan' | 'between' | 'equal' | 'notEqual' | 'greaterThanOrEqual' | 'lessThanOrEqual' | 'notBetween'; f1: string; f2?: string; style: CfStyle }
  | { type: 'containsText'; text: string; style: CfStyle }
  | { type: 'duplicateValues'; style: CfStyle }
  | { type: 'uniqueValues'; style: CfStyle }
  | { type: 'expression'; f: string; style: CfStyle }
  | { type: 'colorScale'; colors: string[]; points: CfPoint[] }
  | { type: 'dataBar'; color: string; min: CfPoint; max: CfPoint }
  | { type: 'top10'; rank: number; bottom?: boolean; percent?: boolean; style: CfStyle }
  | { type: 'aboveAverage'; below?: boolean; style: CfStyle }

export interface CfPoint {
  type: 'min' | 'max' | 'num' | 'percent' | 'percentile' | 'formula'
  value?: number | string
}

export interface CfStyle {
  font?: { b?: boolean; i?: boolean; u?: boolean; s?: boolean; color?: string }
  fill?: string
  fmt?: string
}

export interface CondFormat {
  id: string
  ranges: Rect[]
  rule: CfRule
  /** Detener si se cumple. */
  stop?: boolean
}

export interface Validation {
  id: string
  ranges: Rect[]
  type: 'list' | 'whole' | 'decimal' | 'date' | 'time' | 'textLength' | 'custom'
  op?: 'between' | 'notBetween' | 'equal' | 'notEqual' | 'greaterThan' | 'lessThan' | 'greaterThanOrEqual' | 'lessThanOrEqual'
  /** Fórmulas o valores canónicos (sin «=»): para lista, «"a,b,c"» o una referencia. */
  f1?: string
  f2?: string
  allowBlank?: boolean
  showDropdown?: boolean
  errorStyle?: 'stop' | 'warning' | 'information'
  errorTitle?: string
  error?: string
  promptTitle?: string
  prompt?: string
}

export interface FilterColumn {
  /** Índice de columna dentro del rango del filtro. */
  col: number
  /** Valores mostrados (texto tal como se ve). Ausente: sin filtro de valores. */
  values?: string[]
  /** Mostrar celdas vacías (con filtro de valores). */
  blanks?: boolean
  /** Filtro personalizado (hasta dos condiciones). */
  custom?: { and: boolean; conds: { op: 'equal' | 'notEqual' | 'greaterThan' | 'greaterThanOrEqual' | 'lessThan' | 'lessThanOrEqual'; val: string }[] }
}

export interface AutoFilter {
  rect: Rect
  columns: FilterColumn[]
}

export interface Table {
  name: string
  rect: Rect
  headerRow: boolean
  totalsRow: boolean
  columns: string[]
  style: string
  bandedRows: boolean
  bandedCols?: boolean
  firstCol?: boolean
  lastCol?: boolean
  /** Filtro de la tabla (botones en el encabezado). */
  filter?: FilterColumn[]
  showFilter: boolean
}

export type ChartType = 'column' | 'bar' | 'line' | 'area' | 'pie' | 'scatter'

export interface ChartSeries {
  name?: string
  /** Referencia canónica del nombre (Hoja1!$B$1). */
  nameRef?: string
  /** Referencias canónicas: categorías (o X en dispersión) y valores. */
  cat?: string
  val: string
  color?: string
}

export interface Chart {
  id: string
  type: ChartType
  title?: string
  series: ChartSeries[]
  legend: 'r' | 'b' | 't' | 'l' | 'none'
  /** Posición: celda superior izquierda con desplazamiento en píxeles, y tamaño en píxeles. */
  anchor: { r: number; c: number; dx: number; dy: number; w: number; h: number }
  xTitle?: string
  yTitle?: string
  stacked?: boolean
  gridlines?: boolean
  dataLabels?: boolean
}

export interface PageSetup {
  orientation: 'portrait' | 'landscape'
  paper: 'A4' | 'A3' | 'A5' | 'Letter' | 'Legal'
  /** Escala en % (si fit es 'none'). */
  scale: number
  fit: 'none' | 'width' | 'page'
  gridlines: boolean
  headings: boolean
  /** Filas que se repiten arriba (0-based, incluidas). */
  titleRows?: { r1: number; r2: number }
  printArea?: Rect
  /** Márgenes en pulgadas. */
  margins: { top: number; bottom: number; left: number; right: number; header: number; footer: number }
  center?: boolean
}

export interface Sheet {
  id: number
  name: string
  /** Filas → columnas → celda. */
  rows: Map<number, Map<number, Cell>>
  /** Anchos en píxeles (los que no están usan defaultColWidth). */
  colWidths: Map<number, number>
  rowHeights: Map<number, number>
  hiddenCols: Set<number>
  /** Filas ocultas a mano (no por filtro). */
  hiddenRows: Set<number>
  /** Filas ocultas por un filtro. */
  filteredRows: Set<number>
  /** Estilo de columna completa (de columnas formateadas en el archivo). */
  colStyles: Map<number, Style>
  defaultColWidth: number
  defaultRowHeight: number
  merges: Rect[]
  /** Filas y columnas inmovilizadas. */
  freeze: { rows: number; cols: number }
  cf: CondFormat[]
  validations: Validation[]
  autoFilter?: AutoFilter
  tables: Table[]
  charts: Chart[]
  page: PageSetup
  state: 'visible' | 'hidden' | 'veryHidden'
  tabColor?: string
  showGridLines: boolean
  zoom: number
  /** Celda activa guardada en el archivo. */
  active?: { r: number; c: number }
}

export interface DefinedName {
  name: string
  /** Fórmula canónica (sin «=»): Hoja1!$A$1:$B$5 o una constante. */
  ref: string
  /** Ámbito: id de hoja o undefined (libro). */
  scope?: number
  hidden?: boolean
  comment?: string
}

export interface Workbook {
  sheets: Sheet[]
  names: DefinedName[]
  /** Hoja activa (índice). */
  active: number
  nextSheetId: number
  /** Propiedades del documento. */
  props: { creator?: string; title?: string; created?: Date; modified?: Date }
  /** Elementos del archivo que no se pueden representar (para el aviso al abrir). */
  unsupported: string[]
  /** Fecha y hora de referencia para HOY/AHORA (número de serie). Undefined: la del sistema. */
  fixedNow?: number
}

/** 8,43 caracteres de Calibri 11 ≈ 64 píxeles, la columna estándar de Excel. */
export const DEFAULT_COL_WIDTH = 64
export const DEFAULT_ROW_HEIGHT = 20

export function defaultPageSetup(): PageSetup {
  return {
    orientation: 'portrait',
    paper: 'A4',
    scale: 100,
    fit: 'none',
    gridlines: false,
    headings: false,
    margins: { top: 0.75, bottom: 0.75, left: 0.7, right: 0.7, header: 0.3, footer: 0.3 }
  }
}

export function newSheet(id: number, name: string): Sheet {
  return {
    id,
    name,
    rows: new Map(),
    colWidths: new Map(),
    rowHeights: new Map(),
    hiddenCols: new Set(),
    hiddenRows: new Set(),
    filteredRows: new Set(),
    colStyles: new Map(),
    defaultColWidth: DEFAULT_COL_WIDTH,
    defaultRowHeight: DEFAULT_ROW_HEIGHT,
    merges: [],
    freeze: { rows: 0, cols: 0 },
    cf: [],
    validations: [],
    tables: [],
    charts: [],
    page: defaultPageSetup(),
    state: 'visible',
    showGridLines: true,
    zoom: 100
  }
}

export function newWorkbook(): Workbook {
  return { sheets: [newSheet(1, 'Hoja1')], names: [], active: 0, nextSheetId: 2, props: {}, unsupported: [] }
}

// ─── Estilos internados ────────────────────────────────────────────────────

const styleIntern = new Map<string, Style>()

function stableKey(o: unknown): string {
  if (o === null || typeof o !== 'object') return JSON.stringify(o)
  const keys = Object.keys(o as object)
    .filter((k) => (o as Record<string, unknown>)[k] !== undefined)
    .sort()
  return `{${keys.map((k) => `${k}:${stableKey((o as Record<string, unknown>)[k])}`).join(',')}}`
}

function prune<T extends object>(o: T): T | undefined {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === false || v === null) continue
    if (typeof v === 'object' && !Array.isArray(v)) {
      const p = prune(v as object)
      if (p) out[k] = p
    } else out[k] = v
  }
  return Object.keys(out).length ? (out as T) : undefined
}

/** Devuelve el estilo único equivalente (o undefined si está vacío). Comparable con ===. */
export function intern(style: Style | undefined): Style | undefined {
  if (!style) return undefined
  const p = prune(style)
  if (!p) return undefined
  if (p.fmt === 'General') delete p.fmt
  if (!Object.keys(p).length) return undefined
  const key = stableKey(p)
  let s = styleIntern.get(key)
  if (!s) {
    s = Object.freeze(p) as Style
    styleIntern.set(key, s)
  }
  return s
}

/** Combina un estilo con cambios (los undefined explícitos en font/border borran). */
export function patchStyle(base: Style | undefined, patch: StylePatch): Style | undefined {
  const s: Style = { ...(base ?? {}) }
  if (patch.font) s.font = { ...(s.font ?? {}), ...patch.font }
  if ('fill' in patch) s.fill = patch.fill
  if (patch.border) s.border = { ...(s.border ?? {}), ...patch.border }
  if ('borderReset' in patch && patch.borderReset) s.border = undefined
  for (const k of ['h', 'v', 'wrap', 'indent', 'rot', 'fmt'] as const) if (k in patch) (s as Record<string, unknown>)[k] = patch[k]
  return intern(s)
}

export type StylePatch = {
  font?: Partial<NonNullable<Style['font']>>
  fill?: string | undefined
  border?: Partial<NonNullable<Style['border']>>
  borderReset?: boolean
  h?: Style['h'] | undefined
  v?: Style['v'] | undefined
  wrap?: boolean | undefined
  indent?: number | undefined
  rot?: number | undefined
  fmt?: string | undefined
}

// ─── Acceso a celdas ──────────────────────────────────────────────────────

export function getCell(sh: Sheet, r: number, c: number): Cell | undefined {
  return sh.rows.get(r)?.get(c)
}

export function setCellRaw(sh: Sheet, r: number, c: number, cell: Cell | undefined) {
  if (!cell || (cell.v === null && cell.f === undefined && !cell.s && !cell.link && !cell.note)) {
    const row = sh.rows.get(r)
    if (row) {
      row.delete(c)
      if (!row.size) sh.rows.delete(r)
    }
    return
  }
  let row = sh.rows.get(r)
  if (!row) {
    row = new Map()
    sh.rows.set(r, row)
  }
  row.set(c, cell)
}

/** Área con contenido o formato (null si la hoja está vacía). */
export function usedRect(sh: Sheet): Rect | null {
  let r1 = Infinity
  let r2 = -1
  let c1 = Infinity
  let c2 = -1
  for (const [r, row] of sh.rows) {
    if (!row.size) continue
    if (r < r1) r1 = r
    if (r > r2) r2 = r
    for (const c of row.keys()) {
      if (c < c1) c1 = c
      if (c > c2) c2 = c
    }
  }
  if (r2 < 0) return null
  return { r1, c1, r2, c2 }
}

/** Recorre las celdas de un área ordenadas por fila y columna. */
export function eachCellIn(sh: Sheet, rect: Rect, cb: (cell: Cell, r: number, c: number) => void) {
  const height = rect.r2 - rect.r1 + 1
  const rowKeys = height <= sh.rows.size * 2 ? null : [...sh.rows.keys()].filter((r) => r >= rect.r1 && r <= rect.r2).sort((a, b) => a - b)
  const visitRow = (r: number, row: Map<number, Cell>) => {
    const width = rect.c2 - rect.c1 + 1
    if (width <= row.size * 2) {
      for (let c = rect.c1; c <= rect.c2; c++) {
        const cell = row.get(c)
        if (cell) cb(cell, r, c)
      }
    } else {
      const cols = [...row.keys()].filter((c) => c >= rect.c1 && c <= rect.c2).sort((a, b) => a - b)
      for (const c of cols) cb(row.get(c)!, r, c)
    }
  }
  if (rowKeys) {
    for (const r of rowKeys) visitRow(r, sh.rows.get(r)!)
  } else {
    for (let r = rect.r1; r <= rect.r2; r++) {
      const row = sh.rows.get(r)
      if (row) visitRow(r, row)
    }
  }
}

export function sheetById(wb: Workbook, id: number): Sheet | undefined {
  return wb.sheets.find((s) => s.id === id)
}

export function sheetByName(wb: Workbook, name: string): Sheet | undefined {
  const low = name.toLowerCase()
  return wb.sheets.find((s) => s.name.toLowerCase() === low)
}

export const colWidth = (sh: Sheet, c: number) => (sh.hiddenCols.has(c) ? 0 : (sh.colWidths.get(c) ?? sh.defaultColWidth))
export const rowHeight = (sh: Sheet, r: number) =>
  sh.hiddenRows.has(r) || sh.filteredRows.has(r) ? 0 : (sh.rowHeights.get(r) ?? sh.defaultRowHeight)

/** Celda combinada que contiene (r, c), si la hay. */
export function mergeAt(sh: Sheet, r: number, c: number): Rect | undefined {
  for (const m of sh.merges) if (r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2) return m
  return undefined
}

/** Nombre de hoja válido para Excel: 1-31 caracteres, sin : \ / ? * [ ] y sin apóstrofo al principio o final. */
export function validateSheetName(wb: Workbook, name: string, exceptId?: number): string | null {
  const n = name.trim()
  if (!n) return 'El nombre de la hoja no puede estar vacío.'
  if (n.length > 31) return 'El nombre de la hoja puede tener como máximo 31 caracteres.'
  if (/[:\\/?*[\]]/.test(n)) return 'El nombre no puede contener : \\ / ? * [ ni ].'
  if (n.startsWith("'") || n.endsWith("'")) return 'El nombre no puede empezar ni terminar con un apóstrofo.'
  if (n.toLowerCase() === 'historial') return '«Historial» es un nombre reservado por Excel.'
  if (wb.sheets.some((s) => s.id !== exceptId && s.name.toLowerCase() === n.toLowerCase())) return `Ya hay una hoja llamada «${n}».`
  return null
}

/** Nombre definido válido: empieza por letra o «_», sin espacios, y no puede parecer una celda. */
export function validateDefinedName(name: string): string | null {
  if (!name) return 'Escribe un nombre.'
  if (name.length > 255) return 'El nombre es demasiado largo.'
  if (!/^[A-Za-z_\\À-￿][\w.À-￿]*$/.test(name)) return 'El nombre debe empezar por una letra o «_» y no puede tener espacios.'
  if (/^[A-Za-z]{1,3}\d+$/.test(name) || /^[RC]$/i.test(name) || /^R\d*C\d*$/i.test(name)) return 'El nombre no puede parecer una referencia de celda.'
  if (/^(TRUE|FALSE|VERDADERO|FALSO)$/i.test(name)) return 'Ese nombre está reservado.'
  return null
}

export function nextSheetName(wb: Workbook, base = 'Hoja'): string {
  for (let i = wb.sheets.length + 1; ; i++) {
    const name = `${base}${i}`
    if (!sheetByName(wb, name)) return name
  }
}

/** Copia profunda de las propiedades de una hoja (sin celdas) para deshacer. */
export function cloneSheetMeta(sh: Sheet): Omit<Sheet, 'rows'> {
  return {
    id: sh.id,
    name: sh.name,
    colWidths: new Map(sh.colWidths),
    rowHeights: new Map(sh.rowHeights),
    hiddenCols: new Set(sh.hiddenCols),
    hiddenRows: new Set(sh.hiddenRows),
    filteredRows: new Set(sh.filteredRows),
    colStyles: new Map(sh.colStyles),
    defaultColWidth: sh.defaultColWidth,
    defaultRowHeight: sh.defaultRowHeight,
    merges: sh.merges.map((m) => ({ ...m })),
    freeze: { ...sh.freeze },
    cf: structuredClone(sh.cf),
    validations: structuredClone(sh.validations),
    autoFilter: sh.autoFilter ? structuredClone(sh.autoFilter) : undefined,
    tables: structuredClone(sh.tables),
    charts: structuredClone(sh.charts),
    page: structuredClone(sh.page),
    state: sh.state,
    tabColor: sh.tabColor,
    showGridLines: sh.showGridLines,
    zoom: sh.zoom,
    active: sh.active ? { ...sh.active } : undefined
  }
}

export function restoreSheetMeta(sh: Sheet, meta: Omit<Sheet, 'rows'>) {
  const copy = cloneSheetMeta({ ...meta, rows: sh.rows })
  Object.assign(sh, copy)
}

/** Copia de una celda sin la caché del árbol. */
export function cloneCell(cell: Cell | undefined): Cell | undefined {
  if (!cell) return undefined
  const { n: _n, ...rest } = cell
  return { ...rest }
}
