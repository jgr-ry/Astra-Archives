/**
 * Datos de un gráfico a partir de sus referencias (Hoja1!$B$2:$B$5). Lo usan la vista (SVG),
 * la exportación a PDF y el escritor XLSX (cachés de valores en el XML del gráfico).
 */
import type { Node } from './formula/ast'
import { parseEn } from './formula/parser'
import { formatValue } from './format'
import { getCell, sheetByName, type Chart, type Sheet, type Workbook } from './model'
import { isError, type Scalar } from './values'

export interface ResolvedRef {
  sheet: Sheet
  r1: number
  c1: number
  r2: number
  c2: number
}

/** Resuelve una referencia canónica a una hoja y un rectángulo (null si no es una referencia válida). */
export function resolveRef(wb: Workbook, ref: string | undefined, hostSheet?: Sheet): ResolvedRef | null {
  if (!ref) return null
  let node: Node
  try {
    node = parseEn(ref)
  } catch {
    return null
  }
  if (node.t === 'paren') node = node.x
  const sheetOf = (name?: string) => (name ? sheetByName(wb, name) : (hostSheet ?? wb.sheets[0]))
  if (node.t === 'cell') {
    const sheet = sheetOf(node.sheet)
    return sheet ? { sheet, r1: node.r, c1: node.c, r2: node.r, c2: node.c } : null
  }
  if (node.t === 'range' && node.kind === 'cells') {
    const sheet = sheetOf(node.sheet)
    return sheet
      ? { sheet, r1: Math.min(node.r1, node.r2), c1: Math.min(node.c1, node.c2), r2: Math.max(node.r1, node.r2), c2: Math.max(node.c1, node.c2) }
      : null
  }
  return null
}

/** Valores de una referencia en orden (por filas o por columnas, según su forma). */
export function refValues(wb: Workbook, ref: string | undefined, hostSheet?: Sheet): Scalar[] {
  const r = resolveRef(wb, ref, hostSheet)
  if (!r) return []
  const out: Scalar[] = []
  const cells = (r.r2 - r.r1 + 1) * (r.c2 - r.c1 + 1)
  if (cells > 20000) return out
  for (let row = r.r1; row <= r.r2; row++) for (let col = r.c1; col <= r.c2; col++) out.push(getCell(r.sheet, row, col)?.v ?? null)
  return out
}

/** Texto de una celda tal como se ve (para categorías). */
function shown(wb: Workbook, ref: string | undefined, hostSheet?: Sheet): string[] {
  const r = resolveRef(wb, ref, hostSheet)
  if (!r) return []
  const out: string[] = []
  for (let row = r.r1; row <= r.r2; row++)
    for (let col = r.c1; col <= r.c2; col++) {
      const cell = getCell(r.sheet, row, col)
      out.push(formatValue(cell?.v ?? null, cell?.s?.fmt).text)
    }
  return out
}

export interface ChartData {
  categories: string[]
  /** Para dispersión: valores X numéricos. */
  xValues: number[]
  series: { name: string; values: (number | null)[]; color?: string }[]
}

export const CHART_COLORS = ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47', '#264478', '#9e480e', '#636363', '#997300']

export function chartData(wb: Workbook, chart: Chart, hostSheet?: Sheet): ChartData {
  const num = (v: Scalar): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'boolean' || v === null || isError(v) ? null : null)
  const series = chart.series.map((s, i) => {
    const nameCell = s.nameRef ? refValues(wb, s.nameRef, hostSheet)[0] : undefined
    const name = s.name ?? (nameCell !== undefined && nameCell !== null && !isError(nameCell) ? String(nameCell) : `Serie ${i + 1}`)
    return { name, values: refValues(wb, s.val, hostSheet).map(num), color: s.color }
  })
  const first = chart.series[0]
  const categories = first?.cat ? shown(wb, first.cat, hostSheet) : (series[0]?.values.map((_, i) => String(i + 1)) ?? [])
  const xValues = chart.type === 'scatter' && first?.cat ? refValues(wb, first.cat, hostSheet).map((v) => num(v) ?? 0) : []
  return { categories, xValues, series }
}
