import { colToName, type Rect } from '@core/sheets/address'
import type { Book } from '@core/sheets/book'
import type { SheetFormatter, CfResult } from '@core/sheets/cf'
import { formatValue } from '@core/sheets/format'
import { getCell, type BorderSide, type Cell, type Sheet, type Style, type Table } from '@core/sheets/model'
import { tableStyleColors } from '@core/sheets/ops'
import { isError } from '@core/sheets/values'
import { COL_HEADER_H, type Axis } from './layout'

/**
 * Dibujo de la hoja en un canvas: solo lo visible, en cuatro zonas (paneles inmovilizados).
 * Coordenadas: x = cabecera + (pos(col) − desplazamiento) × zoom; las filas y columnas
 * inmovilizadas no se desplazan.
 */

export interface Selection {
  ranges: Rect[]
  active: { r: number; c: number }
}

export interface PaintInput {
  book: Book
  sh: Sheet
  rows: Axis
  cols: Axis
  zoom: number
  /** Desplazamiento (px sin zoom) de la parte que se desplaza. */
  scrollX: number
  scrollY: number
  width: number
  height: number
  hdrW: number
  sel: Selection
  copyRect: Rect | null
  /** Rangos que aparecen en la fórmula que se edita (con su color). */
  refs: { rect: Rect; color: string }[]
  editing: { r: number; c: number } | null
  fmt: SheetFormatter
  dark: boolean
  /** Paso del trazo discontinuo animado de «copiar». */
  dash: number
  fillPreview: Rect | null
}

export interface Theme {
  bg: string
  grid: string
  header: string
  headerText: string
  headerSel: string
  headerSelText: string
  line: string
  accent: string
  accentFill: string
}

export function theme(dark: boolean, accent: string): Theme {
  return dark
    ? { bg: '#ffffff', grid: '#d4d4d4', header: '#2a2a2d', headerText: '#b8b8be', headerSel: '#3a3f55', headerSelText: '#ffffff', line: '#46464b', accent, accentFill: hexA(accent, 0.12) }
    : { bg: '#ffffff', grid: '#e1e1e1', header: '#f5f5f7', headerText: '#5f6368', headerSel: '#dfe5f7', headerSelText: '#1a1a1a', line: '#d2d2d7', accent, accentFill: hexA(accent, 0.12) }
}

function hexA(hex: string, a: number) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return `rgba(0,113,227,${a})`
  const n = Number.parseInt(m[1]!, 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

export const FONT_STACK = (name?: string) => `"${(name ?? 'Calibri').replace(/"/g, '')}", "Carlito", "Segoe UI", Arial, sans-serif`

interface TableRole {
  table: Table
  header: boolean
  totals: boolean
  band: boolean
  first: boolean
  last: boolean
}

function tableRole(sh: Sheet, r: number, c: number): TableRole | null {
  for (const t of sh.tables) {
    const R = t.rect
    if (r < R.r1 || r > R.r2 || c < R.c1 || c > R.c2) continue
    const header = t.headerRow && r === R.r1
    const totals = t.totalsRow && r === R.r2
    const dataIdx = r - R.r1 - (t.headerRow ? 1 : 0)
    const colIdx = c - R.c1
    const band = !header && !totals && ((t.bandedRows && dataIdx % 2 === 0) || (!!t.bandedCols && colIdx % 2 === 0))
    return { table: t, header, totals, band, first: !!t.firstCol && c === R.c1, last: !!t.lastCol && c === R.c2 }
  }
  return null
}

export interface Region {
  x: number
  y: number
  w: number
  h: number
  r1: number
  r2: number
  c1: number
  c2: number
  /** Columnas/filas desplazadas o fijas. */
  scrollCols: boolean
  scrollRows: boolean
}

export function cellX(p: PaintInput, c: number): number {
  const fc = p.sh.freeze.cols
  return p.hdrW + (p.cols.pos(c) - (c >= fc ? p.scrollX : 0)) * p.zoom
}

export function cellY(p: PaintInput, r: number): number {
  const fr = p.sh.freeze.rows
  return COL_HEADER_H + (p.rows.pos(r) - (r >= fr ? p.scrollY : 0)) * p.zoom
}

export function regions(p: PaintInput): Region[] {
  const { sh, rows, cols, zoom } = p
  const fr = sh.freeze.rows
  const fc = sh.freeze.cols
  const FW = cols.pos(fc) * zoom
  const FH = rows.pos(fr) * zoom
  const mainX = p.hdrW + FW
  const mainY = COL_HEADER_H + FH
  const mainW = Math.max(0, p.width - mainX)
  const mainH = Math.max(0, p.height - mainY)
  const firstR = Math.max(fr, rows.index(p.scrollY + rows.pos(fr)))
  const lastR = Math.min(rows.count - 1, rows.index(p.scrollY + rows.pos(fr) + mainH / zoom) + 1)
  const firstC = Math.max(fc, cols.index(p.scrollX + cols.pos(fc)))
  const lastC = Math.min(cols.count - 1, cols.index(p.scrollX + cols.pos(fc) + mainW / zoom) + 1)
  const out: Region[] = [{ x: mainX, y: mainY, w: mainW, h: mainH, r1: firstR, r2: lastR, c1: firstC, c2: lastC, scrollCols: true, scrollRows: true }]
  if (fr > 0) out.push({ x: mainX, y: COL_HEADER_H, w: mainW, h: FH, r1: 0, r2: fr - 1, c1: firstC, c2: lastC, scrollCols: true, scrollRows: false })
  if (fc > 0) out.push({ x: p.hdrW, y: mainY, w: FW, h: mainH, r1: firstR, r2: lastR, c1: 0, c2: fc - 1, scrollCols: false, scrollRows: true })
  if (fr > 0 && fc > 0) out.push({ x: p.hdrW, y: COL_HEADER_H, w: FW, h: FH, r1: 0, r2: fr - 1, c1: 0, c2: fc - 1, scrollCols: false, scrollRows: false })
  return out
}

function borderWidth(b: BorderSide): number {
  switch (b.style) {
    case 'medium':
    case 'mediumDashed':
    case 'mediumDashDot':
    case 'mediumDashDotDot':
    case 'slantDashDot':
      return 2
    case 'thick':
      return 3
    case 'double':
      return 3
    default:
      return 1
  }
}

function dashOf(b: BorderSide): number[] {
  switch (b.style) {
    case 'dashed':
    case 'mediumDashed':
      return [4, 2]
    case 'dotted':
    case 'hair':
      return [1, 1]
    case 'dashDot':
    case 'mediumDashDot':
    case 'slantDashDot':
      return [6, 2, 2, 2]
    case 'dashDotDot':
    case 'mediumDashDotDot':
      return [6, 2, 2, 2, 2, 2]
    default:
      return []
  }
}

function drawBorder(ctx: CanvasRenderingContext2D, b: BorderSide, x1: number, y1: number, x2: number, y2: number) {
  ctx.strokeStyle = b.color ?? '#000000'
  ctx.setLineDash(dashOf(b))
  if (b.style === 'double') {
    ctx.lineWidth = 1
    const horizontal = y1 === y2
    for (const d of [-1, 1]) {
      ctx.beginPath()
      if (horizontal) {
        ctx.moveTo(x1, y1 + d + 0.5)
        ctx.lineTo(x2, y2 + d + 0.5)
      } else {
        ctx.moveTo(x1 + d + 0.5, y1)
        ctx.lineTo(x2 + d + 0.5, y2)
      }
      ctx.stroke()
    }
    ctx.setLineDash([])
    return
  }
  const w = borderWidth(b)
  ctx.lineWidth = w
  const off = w % 2 ? 0.5 : 0
  ctx.beginPath()
  ctx.moveTo(Math.round(x1) + (y1 === y2 ? 0 : off), Math.round(y1) + (y1 === y2 ? off : 0))
  ctx.lineTo(Math.round(x2) + (y1 === y2 ? 0 : off), Math.round(y2) + (y1 === y2 ? off : 0))
  ctx.stroke()
  ctx.setLineDash([])
}

/** Texto en varias líneas para «ajustar texto». */
export function wrapLines(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = []
  for (const para of text.split('\n')) {
    const words = para.split(/(\s+)/)
    let line = ''
    for (const w of words) {
      const next = line + w
      if (line && ctx.measureText(next).width > width) {
        out.push(line.trimEnd())
        line = w.trimStart()
        // Palabras más largas que la celda: se cortan por caracteres.
        while (ctx.measureText(line).width > width && line.length > 1) {
          let k = line.length - 1
          while (k > 1 && ctx.measureText(line.slice(0, k)).width > width) k--
          out.push(line.slice(0, k))
          line = line.slice(k)
        }
      } else line = next
    }
    out.push(line)
  }
  return out
}

interface CellLook {
  text: string
  color: string
  fill?: string
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  font?: string
  sizePt: number
  h: Style['h'] | 'general'
  v: Style['v']
  wrap: boolean
  indent: number
  numeric: boolean
  /** Sin formato de número (General): se puede compactar si no cabe. */
  general: boolean
  fillAt?: number
  bar?: CfResult['bar']
}

function look(p: PaintInput, cell: Cell | undefined, r: number, c: number, role: TableRole | null): CellLook {
  const s = cell?.s ?? p.sh.colStyles.get(c)
  const cf = cell ? p.fmt.at(p.sh, r, c) : p.sh.cf.length ? p.fmt.at(p.sh, r, c) : null
  const v = cell?.v ?? null
  const fmtCode = cf?.fmt ?? s?.fmt
  const f = formatValue(v, fmtCode)
  const ts = role ? tableStyleColors(role.table.style) : null
  let fill = s?.fill
  if (!fill && role && ts) {
    if (role.header) fill = ts.header
    else if (role.band) fill = ts.band
  }
  if (cf?.fill) fill = cf.fill
  const bold = !!(cf?.font?.b ?? s?.font?.b) || !!(role && (role.header || role.totals || role.first || role.last))
  let color = cf?.font?.color ?? f.color ?? s?.font?.color ?? (role?.header && ts ? ts.headerText : '#000000')
  if (cell?.link && !s?.font?.color && !cf?.font?.color) color = '#0563c1'
  return {
    text: f.text,
    color,
    fill,
    bold,
    italic: !!(cf?.font?.i ?? s?.font?.i),
    underline: !!(cf?.font?.u ?? s?.font?.u) || (!!cell?.link && !s?.font),
    strike: !!(cf?.font?.s ?? s?.font?.s),
    font: s?.font?.name,
    sizePt: s?.font?.size ?? 11,
    h: s?.h ?? 'general',
    v: s?.v ?? 'bottom',
    wrap: !!s?.wrap,
    indent: s?.indent ?? 0,
    numeric: typeof v === 'number',
    general: !fmtCode || fmtCode === 'General',
    fillAt: f.fillAt,
    bar: cf?.bar
  }
}

export function paint(ctx: CanvasRenderingContext2D, p: PaintInput, th: Theme) {
  const { sh, zoom } = p
  ctx.save()
  ctx.fillStyle = th.bg
  ctx.fillRect(0, 0, p.width, p.height)
  ctx.textBaseline = 'alphabetic'

  const mergeTopLeft = new Map<string, Rect>()
  const inMerge = (r: number, c: number) => {
    for (const m of sh.merges) if (r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2) return m
    return undefined
  }
  for (const m of sh.merges) mergeTopLeft.set(`${m.r1}:${m.c1}`, m)

  for (const reg of regions(p)) {
    if (reg.w <= 0 || reg.h <= 0) continue
    ctx.save()
    ctx.beginPath()
    ctx.rect(reg.x, reg.y, reg.w, reg.h)
    ctx.clip()
    paintRegion(ctx, p, th, reg, inMerge, mergeTopLeft)
    ctx.restore()
  }

  // Líneas de inmovilizar
  const fr = sh.freeze.rows
  const fc = sh.freeze.cols
  ctx.strokeStyle = '#9aa0a6'
  ctx.lineWidth = 1.5
  if (fr > 0) {
    const y = COL_HEADER_H + p.rows.pos(fr) * zoom
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(p.width, y)
    ctx.stroke()
  }
  if (fc > 0) {
    const x = p.hdrW + p.cols.pos(fc) * zoom
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, p.height)
    ctx.stroke()
  }
  paintHeaders(ctx, p, th)
  ctx.restore()
}

function paintRegion(
  ctx: CanvasRenderingContext2D,
  p: PaintInput,
  th: Theme,
  reg: Region,
  inMerge: (r: number, c: number) => Rect | undefined,
  mergeTopLeft: Map<string, Rect>
) {
  const { sh, rows, cols, zoom } = p
  const visRows: number[] = []
  for (let r = reg.r1; r <= reg.r2; r++) if (rows.size(r) > 0) visRows.push(r)
  const visCols: number[] = []
  for (let c = reg.c1; c <= reg.c2; c++) if (cols.size(c) > 0) visCols.push(c)
  const X = (c: number) => cellX(p, c)
  const Y = (r: number) => cellY(p, r)
  const right = reg.x + reg.w
  const bottom = reg.y + reg.h

  // Cuadrícula
  if (sh.showGridLines) {
    ctx.strokeStyle = th.grid
    ctx.lineWidth = 1
    ctx.beginPath()
    for (const c of visCols) {
      const x = Math.round(X(c) + cols.size(c) * zoom) - 0.5
      ctx.moveTo(x, reg.y)
      ctx.lineTo(x, bottom)
    }
    for (const r of visRows) {
      const y = Math.round(Y(r) + rows.size(r) * zoom) - 0.5
      ctx.moveTo(reg.x, y)
      ctx.lineTo(right, y)
    }
    ctx.stroke()
  }

  // Celdas combinadas que empiezan fuera de lo visible pero lo cubren.
  const mergesHere = sh.merges.filter((m) => m.r2 >= reg.r1 && m.r1 <= reg.r2 && m.c2 >= reg.c1 && m.c1 <= reg.c2)

  interface Job {
    r: number
    c: number
    x: number
    y: number
    w: number
    h: number
    cell: Cell | undefined
    lk: CellLook
  }
  const jobs: Job[] = []
  const covered = new Set<string>()

  const collect = (r: number, c: number, area?: Rect) => {
    const cell = getCell(sh, r, c)
    const role = sh.tables.length ? tableRole(sh, r, c) : null
    if (!cell && !role && !sh.colStyles.has(c) && !sh.cf.length) return
    const lk = look(p, cell, r, c, role)
    const x = X(area ? area.c1 : c)
    const y = Y(area ? area.r1 : r)
    const w = area ? X(area.c2) + cols.size(area.c2) * zoom - x : cols.size(c) * zoom
    const h = area ? Y(area.r2) + rows.size(area.r2) * zoom - y : rows.size(r) * zoom
    jobs.push({ r, c, x, y, w, h, cell, lk })
  }

  for (const m of mergesHere) {
    for (let r = m.r1; r <= m.r2; r++) for (let c = m.c1; c <= m.c2; c++) covered.add(`${r}:${c}`)
    collect(m.r1, m.c1, m)
    const j = jobs[jobs.length - 1]
    if (!j || j.r !== m.r1 || j.c !== m.c1) {
      // Combinada vacía: tapar la cuadrícula interior.
      const x = X(m.c1)
      const y = Y(m.r1)
      ctx.fillStyle = th.bg
      ctx.fillRect(x + 0.5, y + 0.5, X(m.c2) + cols.size(m.c2) * zoom - x - 1, Y(m.r2) + rows.size(m.r2) * zoom - y - 1)
    }
  }
  for (const r of visRows) {
    const row = sh.rows.get(r)
    if (!row && !sh.tables.length && !sh.colStyles.size && !sh.cf.length) continue
    for (const c of visCols) {
      if (covered.has(`${r}:${c}`)) continue
      collect(r, c)
    }
  }

  // Rellenos
  for (const j of jobs) {
    const merged = mergeTopLeft.has(`${j.r}:${j.c}`)
    if (j.lk.fill || merged) {
      ctx.fillStyle = j.lk.fill ?? th.bg
      ctx.fillRect(j.x, j.y, j.w - (merged && !j.lk.fill ? 1 : 0), j.h - (merged && !j.lk.fill ? 1 : 0))
    }
    if (j.lk.bar) {
      const pad = 2
      const bw = Math.max(1, (j.w - pad * 2) * j.lk.bar.ratio)
      const g = ctx.createLinearGradient(j.x + pad, 0, j.x + pad + bw, 0)
      g.addColorStop(0, j.lk.bar.color)
      g.addColorStop(1, hexA(j.lk.bar.color, 0.25))
      ctx.fillStyle = g
      ctx.fillRect(j.x + pad, j.y + pad, bw, j.h - pad * 2)
    }
  }

  // Texto
  const isEmpty = (r: number, c: number) => {
    const cell = getCell(sh, r, c)
    return (!cell || (cell.v === null || cell.v === '')) && !inMerge(r, c)
  }
  for (const j of jobs) {
    if (j.lk.text === '' || (p.editing && p.editing.r === j.r && p.editing.c === j.c)) continue
    paintText(ctx, p, j, isEmpty, th)
  }

  // Bordes de celda
  for (const j of jobs) {
    const b = j.cell?.s?.border ?? sh.colStyles.get(j.c)?.border
    if (!b) continue
    if (b.t) drawBorder(ctx, b.t, j.x, j.y, j.x + j.w, j.y)
    if (b.b) drawBorder(ctx, b.b, j.x, j.y + j.h - 1, j.x + j.w, j.y + j.h - 1)
    if (b.l) drawBorder(ctx, b.l, j.x, j.y, j.x, j.y + j.h)
    if (b.r) drawBorder(ctx, b.r, j.x + j.w - 1, j.y, j.x + j.w - 1, j.y + j.h)
  }

  // Indicadores: notas, filtros, desplegables de validación
  for (const j of jobs) {
    if (j.cell?.note) {
      ctx.fillStyle = '#d93025'
      ctx.beginPath()
      ctx.moveTo(j.x + j.w - 7, j.y + 1)
      ctx.lineTo(j.x + j.w - 1, j.y + 1)
      ctx.lineTo(j.x + j.w - 1, j.y + 7)
      ctx.fill()
    }
  }
  paintFilterButtons(ctx, p, reg)
  paintSelection(ctx, p, th, reg)
}

function paintText(
  ctx: CanvasRenderingContext2D,
  p: PaintInput,
  j: { r: number; c: number; x: number; y: number; w: number; h: number; cell: Cell | undefined; lk: CellLook },
  isEmpty: (r: number, c: number) => boolean,
  th: Theme
) {
  const { zoom, sh, cols } = p
  const lk = j.lk
  const px = (lk.sizePt * 4) / 3 * zoom
  ctx.font = `${lk.italic ? 'italic ' : ''}${lk.bold ? '700 ' : ''}${px.toFixed(2)}px ${FONT_STACK(lk.font)}`
  ctx.fillStyle = lk.color
  const pad = 3 * zoom
  const indent = lk.indent * 9 * zoom
  let h = lk.h
  if (h === 'general' || h === undefined) {
    const v = j.cell?.v
    h = typeof v === 'number' ? 'right' : typeof v === 'boolean' || isError(v) ? 'center' : 'left'
  }
  if (h === 'fill' || h === 'distributed' || h === 'justify') h = 'left'
  if (h === 'centerContinuous') h = 'center'

  const ascent = px * 0.78
  const lineH = px * 1.22
  let text = lk.text
  const avail = j.w - pad * 2 - indent

  if (lk.wrap) {
    const lines = wrapLines(ctx, text, Math.max(4, avail))
    const total = lines.length * lineH
    let y0 = lk.v === 'top' ? j.y + pad : lk.v === 'middle' ? j.y + (j.h - total) / 2 : j.y + j.h - total - pad * 0.5
    ctx.save()
    ctx.beginPath()
    ctx.rect(j.x, j.y, j.w, j.h)
    ctx.clip()
    for (const line of lines) {
      const tw = ctx.measureText(line).width
      const x = h === 'right' ? j.x + j.w - pad - tw - indent : h === 'center' ? j.x + (j.w - tw) / 2 : j.x + pad + indent
      ctx.fillText(line, x, y0 + ascent)
      decorate(ctx, lk, x, y0 + ascent, tw, px)
      y0 += lineH
    }
    ctx.restore()
    return
  }

  // Formato de contabilidad: el texto se reparte a los dos lados.
  if (lk.fillAt !== undefined && lk.fillAt > 0 && lk.fillAt < text.length) {
    const left = text.slice(0, lk.fillAt)
    const rightT = text.slice(lk.fillAt)
    const yb = baseline(j, lk, pad, ascent, px)
    ctx.save()
    ctx.beginPath()
    ctx.rect(j.x, j.y, j.w, j.h)
    ctx.clip()
    ctx.fillText(left, j.x + pad, yb)
    const rw = ctx.measureText(rightT).width
    ctx.fillText(rightT, j.x + j.w - pad - rw, yb)
    ctx.restore()
    return
  }

  let tw = ctx.measureText(text).width
  // Números con formato General que no caben: menos decimales o notación científica (como Excel).
  if (lk.numeric && tw > avail && lk.general && typeof j.cell?.v === 'number') {
    const v = j.cell.v
    const fit = (t: string) => ctx.measureText(t).width <= avail
    let found: string | null = null
    if (!Number.isInteger(v)) {
      for (let d = 9; d >= 0 && !found; d--) {
        const t = Number(v.toFixed(d)).toString().replace('.', ',')
        if (fit(t) && Math.abs(v) >= 1) found = t
      }
    }
    for (let d = 5; d >= 0 && !found; d--) {
      const [m, e] = v.toExponential(d).split('e') as [string, string]
      const t = `${m.replace('.', ',')}E${Number(e) < 0 ? '-' : '+'}${String(Math.abs(Number(e))).padStart(2, '0')}`
      if (fit(t)) found = t
    }
    if (found) {
      text = found
      tw = ctx.measureText(text).width
    }
  }
  // Números que no caben: ### (como Excel).
  if (lk.numeric && tw > avail) {
    const hashes = Math.max(1, Math.floor(avail / Math.max(1, ctx.measureText('#').width)))
    text = '#'.repeat(hashes)
    tw = ctx.measureText(text).width
  }
  let clipX1 = j.x
  let clipX2 = j.x + j.w
  // El texto que no cabe invade las celdas vacías de al lado.
  if (!lk.numeric && tw > avail && !mergeAtCell(sh, j.r, j.c)) {
    if (h === 'left' || h === 'center') {
      let c = j.c + 1
      let edge = j.x + j.w
      const need = h === 'center' ? j.x + (j.w + tw) / 2 + pad : j.x + pad + indent + tw + pad
      while (edge < need && c < cols.count && isEmpty(j.r, c)) {
        edge += cols.size(c) * zoom
        c++
      }
      clipX2 = edge
    }
    if (h === 'right' || h === 'center') {
      let c = j.c - 1
      let edge = j.x
      const need = h === 'center' ? j.x + (j.w - tw) / 2 - pad : j.x + j.w - pad - indent - tw - pad
      while (edge > need && c >= 0 && isEmpty(j.r, c)) {
        edge -= cols.size(c) * zoom
        c--
      }
      clipX1 = edge
    }
    if (clipX2 > j.x + j.w || clipX1 < j.x) {
      ctx.fillStyle = th.bg
      if (clipX2 > j.x + j.w) ctx.fillRect(j.x + j.w - 1, j.y, clipX2 - (j.x + j.w) + 1, j.h - 1)
      if (clipX1 < j.x) ctx.fillRect(clipX1, j.y, j.x - clipX1 + 1, j.h - 1)
      ctx.fillStyle = lk.color
    }
  }
  const x = h === 'right' ? j.x + j.w - pad - tw - indent : h === 'center' ? j.x + (j.w - tw) / 2 : j.x + pad + indent
  const yb = baseline(j, lk, pad, ascent, px)
  ctx.save()
  ctx.beginPath()
  ctx.rect(clipX1, j.y, clipX2 - clipX1, j.h)
  ctx.clip()
  ctx.fillText(text, x, yb)
  decorate(ctx, lk, x, yb, tw, px)
  ctx.restore()
}

function mergeAtCell(sh: Sheet, r: number, c: number) {
  return sh.merges.some((m) => r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2)
}

function baseline(j: { y: number; h: number }, lk: CellLook, pad: number, ascent: number, px: number) {
  if (lk.v === 'top') return j.y + pad + ascent
  if (lk.v === 'middle') return j.y + j.h / 2 + ascent - px * 0.5
  return j.y + j.h - pad * 0.9 - (px * 0.22)
}

function decorate(ctx: CanvasRenderingContext2D, lk: CellLook, x: number, y: number, w: number, px: number) {
  if (!lk.underline && !lk.strike) return
  ctx.strokeStyle = lk.color
  ctx.lineWidth = Math.max(1, px / 14)
  ctx.beginPath()
  if (lk.underline) {
    ctx.moveTo(x, y + px * 0.12)
    ctx.lineTo(x + w, y + px * 0.12)
  }
  if (lk.strike) {
    ctx.moveTo(x, y - px * 0.28)
    ctx.lineTo(x + w, y - px * 0.28)
  }
  ctx.stroke()
}

/** Botones de filtro (encabezados de filtro automático y de tablas). Devuelve sus áreas para el ratón. */
export function filterButtons(p: PaintInput): { r: number; c: number; x: number; y: number; w: number; h: number; active: boolean }[] {
  const out: { r: number; c: number; x: number; y: number; w: number; h: number; active: boolean }[] = []
  const add = (r: number, c: number, active: boolean) => {
    if (p.rows.size(r) === 0 || p.cols.size(c) === 0) return
    const size = Math.min(16, p.rows.size(r) * p.zoom - 3)
    const x = cellX(p, c) + p.cols.size(c) * p.zoom - size - 2
    const y = cellY(p, r) + p.rows.size(r) * p.zoom - size - 2
    out.push({ r, c, x, y, w: size, h: size, active })
  }
  const af = p.sh.autoFilter
  if (af) for (let c = af.rect.c1; c <= af.rect.c2; c++) add(af.rect.r1, c, af.columns.some((x) => x.col === c - af.rect.c1))
  for (const t of p.sh.tables) {
    if (!t.showFilter || !t.headerRow) continue
    for (let c = t.rect.c1; c <= t.rect.c2; c++) add(t.rect.r1, c, !!t.filter?.some((x) => x.col === c - t.rect.c1))
  }
  return out
}

function paintFilterButtons(ctx: CanvasRenderingContext2D, p: PaintInput, reg: Region) {
  for (const b of filterButtons(p)) {
    if (b.r < reg.r1 || b.r > reg.r2 || b.c < reg.c1 || b.c > reg.c2) continue
    ctx.fillStyle = b.active ? '#e8f0fe' : '#ffffff'
    ctx.strokeStyle = b.active ? '#1a73e8' : '#b0b0b0'
    ctx.lineWidth = 1
    ctx.fillRect(b.x, b.y, b.w, b.h)
    ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1)
    ctx.fillStyle = b.active ? '#1a73e8' : '#5f6368'
    ctx.beginPath()
    if (b.active) {
      // Embudo
      ctx.moveTo(b.x + 3, b.y + 4)
      ctx.lineTo(b.x + b.w - 3, b.y + 4)
      ctx.lineTo(b.x + b.w / 2 + 1, b.y + b.h / 2 + 1)
      ctx.lineTo(b.x + b.w / 2 + 1, b.y + b.h - 3)
      ctx.lineTo(b.x + b.w / 2 - 1, b.y + b.h - 4)
      ctx.lineTo(b.x + b.w / 2 - 1, b.y + b.h / 2 + 1)
    } else {
      ctx.moveTo(b.x + 4, b.y + b.h / 2 - 2)
      ctx.lineTo(b.x + b.w - 4, b.y + b.h / 2 - 2)
      ctx.lineTo(b.x + b.w / 2, b.y + b.h / 2 + 3)
    }
    ctx.fill()
  }
}

export function rectBox(p: PaintInput, rect: Rect): { x: number; y: number; w: number; h: number } {
  const x = cellX(p, rect.c1)
  const y = cellY(p, rect.r1)
  const x2 = cellX(p, Math.min(rect.c2, p.cols.count - 1)) + p.cols.size(Math.min(rect.c2, p.cols.count - 1)) * p.zoom
  const y2 = cellY(p, Math.min(rect.r2, p.rows.count - 1)) + p.rows.size(Math.min(rect.r2, p.rows.count - 1)) * p.zoom
  return { x, y, w: x2 - x, h: y2 - y }
}

function paintSelection(ctx: CanvasRenderingContext2D, p: PaintInput, th: Theme, reg: Region) {
  const { sel } = p
  const intersects = (r: Rect) => r.r2 >= reg.r1 && r.r1 <= reg.r2 && r.c2 >= reg.c1 && r.c1 <= reg.c2
  // Referencias de la fórmula que se edita
  for (const ref of p.refs) {
    if (!intersects(ref.rect)) continue
    const b = rectBox(p, ref.rect)
    ctx.fillStyle = hexA(ref.color, 0.1)
    ctx.fillRect(b.x, b.y, b.w, b.h)
    ctx.strokeStyle = ref.color
    ctx.lineWidth = 2
    ctx.setLineDash([])
    ctx.strokeRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2)
  }
  const act = sel.active
  const am = p.sh.merges.find((m) => act.r >= m.r1 && act.r <= m.r2 && act.c >= m.c1 && act.c <= m.c2) ?? { r1: act.r, c1: act.c, r2: act.r, c2: act.c }
  const ab = rectBox(p, am)
  for (const r of sel.ranges) {
    if (!intersects(r)) continue
    const single = r.r1 === am.r1 && r.c1 === am.c1 && r.r2 === am.r2 && r.c2 === am.c2
    if (single) continue
    const b = rectBox(p, r)
    // Se sombrea el área menos la celda activa (como en Excel).
    ctx.fillStyle = th.accentFill
    ctx.beginPath()
    ctx.rect(b.x, b.y, b.w, b.h)
    if (act.r >= r.r1 && act.r <= r.r2 && act.c >= r.c1 && act.c <= r.c2) ctx.rect(ab.x, ab.y, ab.w, ab.h)
    ctx.fill('evenodd')
  }
  if (p.fillPreview && intersects(p.fillPreview)) {
    const b = rectBox(p, p.fillPreview)
    ctx.strokeStyle = '#5f6368'
    ctx.setLineDash([3, 2])
    ctx.lineWidth = 1
    ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1)
    ctx.setLineDash([])
  }
  const last = sel.ranges[sel.ranges.length - 1]
  for (const r of sel.ranges) {
    if (!intersects(r)) continue
    const b = rectBox(p, r)
    ctx.strokeStyle = th.accent
    ctx.lineWidth = 2
    ctx.strokeRect(b.x, b.y, b.w, b.h)
    if (r === last && !p.editing) {
      ctx.fillStyle = th.accent
      ctx.fillRect(b.x + b.w - 3.5, b.y + b.h - 3.5, 7, 7)
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(b.x + b.w - 4.5, b.y + b.h - 4.5, 1, 1)
    }
  }
  if (intersects(am)) {
    const b = rectBox(p, am)
    ctx.strokeStyle = th.accent
    ctx.lineWidth = 2
    ctx.strokeRect(b.x, b.y, b.w, b.h)
  }
  if (p.copyRect && intersects(p.copyRect)) {
    const b = rectBox(p, p.copyRect)
    ctx.strokeStyle = th.accent
    ctx.lineWidth = 2
    ctx.setLineDash([5, 3])
    ctx.lineDashOffset = -p.dash
    ctx.strokeRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2)
    ctx.setLineDash([])
    ctx.lineDashOffset = 0
  }
}

function paintHeaders(ctx: CanvasRenderingContext2D, p: PaintInput, th: Theme) {
  const { sh, rows, cols, zoom, sel } = p
  const fr = sh.freeze.rows
  const fc = sh.freeze.cols
  const selCols = (c: number) => sel.ranges.some((r) => c >= r.c1 && c <= r.c2)
  const selRows = (r: number) => sel.ranges.some((x) => r >= x.r1 && r <= x.r2)
  const fullCol = (c: number) => sel.ranges.some((r) => r.r1 === 0 && r.r2 >= rows.count - 1 && c >= r.c1 && c <= r.c2)
  const fullRow = (r: number) => sel.ranges.some((x) => x.c1 === 0 && x.c2 >= cols.count - 1 && r >= x.r1 && r <= x.r2)

  ctx.font = `${Math.round(11 * Math.max(0.85, Math.min(zoom, 1.4)))}px "Segoe UI", system-ui, sans-serif`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'

  // Cabecera de columnas
  ctx.fillStyle = th.header
  ctx.fillRect(p.hdrW, 0, p.width - p.hdrW, COL_HEADER_H)
  const colRanges: [number, number, boolean][] = []
  if (fc > 0) colRanges.push([0, fc - 1, false])
  const regs = regions(p)
  const main = regs[0]!
  colRanges.push([main.c1, main.c2, true])
  for (const [c1, c2] of colRanges) {
    const clipX = c1 < fc ? p.hdrW : p.hdrW + cols.pos(fc) * zoom
    const clipW = c1 < fc ? cols.pos(fc) * zoom : p.width - clipX
    ctx.save()
    ctx.beginPath()
    ctx.rect(clipX, 0, clipW, COL_HEADER_H)
    ctx.clip()
    for (let c = c1; c <= c2; c++) {
      const w = cols.size(c) * zoom
      if (w <= 0) continue
      const x = cellX(p, c)
      const s = selCols(c)
      if (s) {
        ctx.fillStyle = fullCol(c) ? th.accent : th.headerSel
        ctx.fillRect(x, 0, w, COL_HEADER_H)
      }
      ctx.fillStyle = fullCol(c) ? '#ffffff' : s ? th.headerSelText : th.headerText
      if (w > 10) ctx.fillText(colToName(c), x + w / 2, COL_HEADER_H / 2 + 0.5)
      ctx.strokeStyle = th.line
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(Math.round(x + w) - 0.5, 0)
      ctx.lineTo(Math.round(x + w) - 0.5, COL_HEADER_H)
      ctx.stroke()
      if (s) {
        ctx.fillStyle = th.accent
        ctx.fillRect(x, COL_HEADER_H - 2, w, 2)
      }
    }
    ctx.restore()
  }

  // Cabecera de filas
  ctx.fillStyle = th.header
  ctx.fillRect(0, COL_HEADER_H, p.hdrW, p.height - COL_HEADER_H)
  const rowRanges: [number, number][] = []
  if (fr > 0) rowRanges.push([0, fr - 1])
  rowRanges.push([main.r1, main.r2])
  for (const [r1, r2] of rowRanges) {
    const clipY = r1 < fr ? COL_HEADER_H : COL_HEADER_H + rows.pos(fr) * zoom
    const clipH = r1 < fr ? rows.pos(fr) * zoom : p.height - clipY
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, clipY, p.hdrW, clipH)
    ctx.clip()
    for (let r = r1; r <= r2; r++) {
      const h = rows.size(r) * zoom
      if (h <= 0) continue
      const y = cellY(p, r)
      const s = selRows(r)
      if (s) {
        ctx.fillStyle = fullRow(r) ? th.accent : th.headerSel
        ctx.fillRect(0, y, p.hdrW, h)
      }
      ctx.fillStyle = fullRow(r) ? '#ffffff' : s ? th.headerSelText : th.headerText
      if (h > 8) ctx.fillText(String(r + 1), p.hdrW / 2, y + h / 2 + 0.5)
      ctx.strokeStyle = th.line
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(0, Math.round(y + h) - 0.5)
      ctx.lineTo(p.hdrW, Math.round(y + h) - 0.5)
      ctx.stroke()
      if (s) {
        ctx.fillStyle = th.accent
        ctx.fillRect(p.hdrW - 2, y, 2, h)
      }
    }
    ctx.restore()
  }
  // Esquina y separadores
  ctx.fillStyle = th.header
  ctx.fillRect(0, 0, p.hdrW, COL_HEADER_H)
  ctx.fillStyle = th.headerText
  ctx.beginPath()
  ctx.moveTo(p.hdrW - 4, COL_HEADER_H - 4)
  ctx.lineTo(p.hdrW - 4, COL_HEADER_H - 12)
  ctx.lineTo(p.hdrW - 12, COL_HEADER_H - 4)
  ctx.fill()
  ctx.strokeStyle = th.line
  ctx.beginPath()
  ctx.moveTo(0, COL_HEADER_H - 0.5)
  ctx.lineTo(p.width, COL_HEADER_H - 0.5)
  ctx.moveTo(p.hdrW - 0.5, 0)
  ctx.lineTo(p.hdrW - 0.5, p.height)
  ctx.stroke()
  ctx.textAlign = 'start'
  ctx.textBaseline = 'alphabetic'
}
