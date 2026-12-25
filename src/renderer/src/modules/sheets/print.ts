import { colToName, type Rect } from '@core/sheets/address'
import type { Book } from '@core/sheets/book'
import { SheetFormatter } from '@core/sheets/cf'
import { formatValue } from '@core/sheets/format'
import { getCell, usedRect, type BorderSide, type Sheet } from '@core/sheets/model'
import { tableStyleColors } from '@core/sheets/ops'
import { isError } from '@core/sheets/values'
import { chartSvg } from './chartSvg'

/**
 * HTML para imprimir o exportar a PDF: cada hoja visible con su configuración de página
 * (orientación, papel, márgenes, ajuste, área de impresión, filas repetidas, cuadrícula).
 */

const PAPER_MM: Record<Sheet['page']['paper'], [number, number]> = { A4: [210, 297], A3: [297, 420], A5: [148, 210], Letter: [215.9, 279.4], Legal: [215.9, 355.6] }
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function borderCss(b: BorderSide | undefined): string | null {
  if (!b) return null
  const w = b.style === 'medium' || b.style.startsWith('medium') ? 2 : b.style === 'thick' || b.style === 'double' ? 3 : 1
  const style = b.style === 'double' ? 'double' : /dash/i.test(b.style) ? 'dashed' : b.style === 'dotted' || b.style === 'hair' ? 'dotted' : 'solid'
  return `${w}px ${style} ${b.color ?? '#000'}`
}

function printArea(sh: Sheet): Rect | null {
  if (sh.page.printArea) return sh.page.printArea
  const u = usedRect(sh)
  let r2 = u?.r2 ?? -1
  let c2 = u?.c2 ?? -1
  for (const m of sh.merges) {
    r2 = Math.max(r2, m.r2)
    c2 = Math.max(c2, m.c2)
  }
  // Que quepan los gráficos.
  for (const ch of sh.charts) {
    let w = ch.anchor.dx + ch.anchor.w
    let c = ch.anchor.c
    while (w > 0 && c < 16383) {
      w -= sh.hiddenCols.has(c) ? 0 : (sh.colWidths.get(c) ?? sh.defaultColWidth)
      c++
    }
    let h = ch.anchor.dy + ch.anchor.h
    let r = ch.anchor.r
    while (h > 0 && r < 1048575) {
      h -= sh.rowHeights.get(r) ?? sh.defaultRowHeight
      r++
    }
    r2 = Math.max(r2, r - 1)
    c2 = Math.max(c2, c - 1)
  }
  if (r2 < 0) return null
  return { r1: 0, c1: 0, r2, c2 }
}

function sheetHtml(book: Book, sh: Sheet, index: number, fmt: SheetFormatter): { css: string; html: string } | null {
  const area = printArea(sh)
  if (!area) return null
  const p = sh.page
  const [pw, ph] = PAPER_MM[p.paper]
  const [w, h] = p.orientation === 'landscape' ? [ph, pw] : [pw, ph]
  const inch = 25.4
  const mL = p.margins.left * inch
  const mR = p.margins.right * inch
  const mT = p.margins.top * inch
  const mB = p.margins.bottom * inch
  const availW = ((w - mL - mR) / 25.4) * 96
  const availH = ((h - mT - mB) / 25.4) * 96
  const cols: number[] = []
  for (let c = area.c1; c <= area.c2; c++) if (!sh.hiddenCols.has(c)) cols.push(c)
  const rows: number[] = []
  for (let r = area.r1; r <= area.r2; r++) if (!sh.hiddenRows.has(r) && !sh.filteredRows.has(r)) rows.push(r)
  const width = (c: number) => sh.colWidths.get(c) ?? sh.defaultColWidth
  const height = (r: number) => sh.rowHeights.get(r) ?? sh.defaultRowHeight
  const hdrW = p.headings ? 36 : 0
  const totalW = cols.reduce((a, c) => a + width(c), 0) + hdrW
  const totalH = rows.reduce((a, r) => a + height(r), 0) + (p.headings ? 20 : 0)
  let zoom = p.scale / 100
  if (p.fit === 'width') zoom = Math.min(1, availW / totalW)
  if (p.fit === 'page') zoom = Math.min(1, availW / totalW, availH / totalH)

  const merged = new Map<string, Rect>()
  const covered = new Set<string>()
  for (const m of sh.merges) {
    merged.set(`${m.r1}:${m.c1}`, m)
    for (let r = m.r1; r <= m.r2; r++) for (let c = m.c1; c <= m.c2; c++) if (r !== m.r1 || c !== m.c1) covered.add(`${r}:${c}`)
  }
  const tableRole = (r: number, c: number) => {
    for (const t of sh.tables) {
      const R = t.rect
      if (r < R.r1 || r > R.r2 || c < R.c1 || c > R.c2) continue
      const colors = tableStyleColors(t.style)
      const header = t.headerRow && r === R.r1
      const totals = t.totalsRow && r === R.r2
      const band = !header && !totals && t.bandedRows && (r - R.r1 - (t.headerRow ? 1 : 0)) % 2 === 0
      return { colors, header, totals, band }
    }
    return null
  }

  const grid = p.gridlines ? '1px solid #d0d0d0' : 'none'
  const rowHtml = (r: number) => {
    const cells: string[] = []
    if (p.headings) cells.push(`<th class="h">${r + 1}</th>`)
    for (const c of cols) {
      const key = `${r}:${c}`
      if (covered.has(key)) continue
      const m = merged.get(key)
      const cell = getCell(sh, r, c)
      const s = cell?.s ?? sh.colStyles.get(c)
      const cf = fmt.at(sh, r, c)
      const role = sh.tables.length ? tableRole(r, c) : null
      const v = cell?.v ?? null
      const f = formatValue(v, cf?.fmt ?? s?.fmt)
      const css: string[] = []
      const fill = cf?.fill ?? s?.fill ?? (role?.header ? role.colors.header : role?.band ? role.colors.band : undefined)
      if (fill) css.push(`background:${fill}`)
      const color = cf?.font?.color ?? f.color ?? s?.font?.color ?? (role?.header ? role.colors.headerText : undefined) ?? (cell?.link ? '#0563c1' : undefined)
      if (color) css.push(`color:${color}`)
      if (s?.font?.name) css.push(`font-family:"${s.font.name}",Calibri,Carlito,sans-serif`)
      if (s?.font?.size) css.push(`font-size:${s.font.size}pt`)
      if (cf?.font?.b ?? s?.font?.b ?? (role?.header || role?.totals)) css.push('font-weight:700')
      if (cf?.font?.i ?? s?.font?.i) css.push('font-style:italic')
      const deco = [cf?.font?.u ?? s?.font?.u ? 'underline' : '', cf?.font?.s ?? s?.font?.s ? 'line-through' : ''].filter(Boolean).join(' ')
      if (deco) css.push(`text-decoration:${deco}`)
      let align = s?.h
      if (!align || align === 'fill' || align === 'distributed') align = typeof v === 'number' ? 'right' : typeof v === 'boolean' || isError(v) ? 'center' : 'left'
      if (align === 'centerContinuous') align = 'center'
      css.push(`text-align:${align}`)
      css.push(`vertical-align:${s?.v === 'top' ? 'top' : s?.v === 'middle' ? 'middle' : 'bottom'}`)
      if (s?.wrap) css.push('white-space:pre-wrap')
      if (s?.indent) css.push(`padding-left:${3 + s.indent * 9}px`)
      const b = s?.border
      const bt = borderCss(b?.t)
      const bb = borderCss(b?.b)
      const bl = borderCss(b?.l)
      const br = borderCss(b?.r)
      if (bt) css.push(`border-top:${bt}`)
      if (bb) css.push(`border-bottom:${bb}`)
      if (bl) css.push(`border-left:${bl}`)
      if (br) css.push(`border-right:${br}`)
      let text = esc(f.text)
      if (cf?.bar && typeof v === 'number') text = `<span class="bar" style="width:${Math.round(cf.bar.ratio * 100)}%;background:${cf.bar.color}"></span>${text}`
      const span = m ? ` colspan="${cols.filter((x) => x >= m.c1 && x <= m.c2).length}" rowspan="${rows.filter((x) => x >= m.r1 && x <= m.r2).length}"` : ''
      cells.push(`<td${span}${css.length ? ` style="${esc(css.join(';'))}"` : ''}>${text}</td>`)
    }
    return `<tr style="height:${height(r)}px">${cells.join('')}</tr>`
  }
  const titleRows = p.titleRows ? rows.filter((r) => r >= p.titleRows!.r1 && r <= p.titleRows!.r2) : []
  const bodyRows = rows.filter((r) => !titleRows.includes(r))
  const colgroup = `<colgroup>${p.headings ? `<col style="width:${hdrW}px">` : ''}${cols.map((c) => `<col style="width:${width(c)}px">`).join('')}</colgroup>`
  const headRow = p.headings ? `<tr class="hr"><th class="h"></th>${cols.map((c) => `<th class="h">${colToName(c)}</th>`).join('')}</tr>` : ''
  const thead = headRow || titleRows.length ? `<thead>${headRow}${titleRows.map(rowHtml).join('')}</thead>` : ''

  // Gráficos en su posición (relativa a la esquina del área impresa).
  const xOf = (c: number) => cols.filter((x) => x < c).reduce((a, x) => a + width(x), 0) + hdrW
  const yOf = (r: number) => rows.filter((x) => x < r).reduce((a, x) => a + height(x), 0) + (p.headings ? 20 : 0)
  const charts = sh.charts
    .filter((ch) => ch.anchor.r >= area.r1 && ch.anchor.c >= area.c1)
    .map((ch) => `<div class="chart" style="left:${xOf(ch.anchor.c) + ch.anchor.dx}px;top:${yOf(ch.anchor.r) + ch.anchor.dy}px;width:${ch.anchor.w}px;height:${ch.anchor.h}px">${chartSvg(book.wb, sh, ch, Math.round(ch.anchor.w), Math.round(ch.anchor.h))}</div>`)
    .join('')

  const css = `@page s${index}{size:${w}mm ${h}mm;margin:${mT}mm ${mR}mm ${mB}mm ${mL}mm}
.sheet-${index}{page:s${index};${index > 0 ? 'break-before:page;' : ''}}
.sheet-${index} td{border:${grid}}`
  const html = `<section class="sheet sheet-${index}"><div class="wrap" style="zoom:${zoom.toFixed(4)};${p.center ? 'margin:0 auto;' : ''}width:${totalW}px"><table style="width:${totalW}px">${colgroup}${thead}<tbody>${bodyRows.map(rowHtml).join('')}</tbody></table>${charts}</div></section>`
  return { css, html }
}

export function printableWorkbook(book: Book): string {
  const fmt = new SheetFormatter(book)
  const parts: { css: string; html: string }[] = []
  let i = 0
  for (const sh of book.wb.sheets) {
    if (sh.state !== 'visible') continue
    const out = sheetHtml(book, sh, i, fmt)
    if (out) {
      parts.push(out)
      i++
    }
  }
  const title = esc(book.wb.props.title ?? 'Libro')
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${title}</title><style>
html,body{margin:0;padding:0;background:#fff;color:#000;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:Calibri,Carlito,"Segoe UI",Arial,sans-serif;font-size:11pt;text-rendering:geometricPrecision}
.wrap{position:relative}
table{border-collapse:collapse;table-layout:fixed}
td,th{padding:0 3px;overflow:hidden;white-space:nowrap;line-height:1.15;position:relative}
th.h{background:#f2f2f2;border:1px solid #bfbfbf;font-weight:400;font-size:9pt;color:#444;text-align:center}
tr{break-inside:avoid}
thead{display:table-header-group}
.bar{position:absolute;left:2px;top:2px;bottom:2px;opacity:.55;z-index:0}
.chart{position:absolute;break-inside:avoid}
.chart svg{display:block}
${parts.map((p) => p.css).join('\n')}
</style></head><body>${parts.length ? parts.map((p) => p.html).join('') : '<p style="font-family:sans-serif;color:#666;padding:2cm">El libro está vacío.</p>'}</body></html>`
}
