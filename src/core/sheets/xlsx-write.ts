/**
 * Escritura de libros XLSX desde el modelo de `model.ts`.
 *
 * ExcelJS escribe celdas, estilos, columnas, filas, combinaciones, vistas, formato condicional,
 * validación, filtros, tablas, notas y configuración de página. Después se retoca el ZIP para lo
 * que ExcelJS no sabe escribir: gráficos (DrawingML) y nombres definidos con ámbito o constantes.
 */
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { colToName, rectToA1, sqrefToText } from './address'
import { chartData, CHART_COLORS } from './charts'
import { parseEn, toFile } from './formula/parser'
import { getCell, type BorderSide, type CfRule, type CfStyle, type Chart, type Sheet, type Style, type Workbook } from './model'
import { isError, type Scalar, type XError } from './values'

const PAPER_SIZE: Record<Sheet['page']['paper'], number> = { Letter: 1, Legal: 5, A3: 8, A4: 9, A5: 11 }

const argb = (hex: string | undefined) => (hex ? { argb: `FF${hex.replace('#', '').toUpperCase().padStart(6, '0').slice(-6)}` } : undefined)

function fileFormula(f: string): string {
  try {
    return toFile(parseEn(f))
  } catch {
    return f
  }
}

const errorCode = (v: unknown): string | null => {
  if (isError(v)) return (v as XError).code
  if (v && typeof v === 'object' && 'code' in (v as object) && typeof (v as { code: unknown }).code === 'string') return (v as { code: string }).code
  return null
}

function resultOf(v: Scalar): ExcelJS.CellValue {
  const code = errorCode(v)
  if (code) return { error: (code === '#CIRC!' ? '#VALUE!' : code) as ExcelJS.CellErrorValue['error'] }
  return v as ExcelJS.CellValue
}

function toExStyle(s: Style | undefined): Partial<ExcelJS.Style> | undefined {
  if (!s) return undefined
  const out: Partial<ExcelJS.Style> = {}
  if (s.font) {
    out.font = {
      name: s.font.name ?? 'Calibri',
      size: s.font.size ?? 11,
      bold: s.font.b || undefined,
      italic: s.font.i || undefined,
      underline: s.font.u || undefined,
      strike: s.font.s || undefined,
      color: argb(s.font.color)
    }
  }
  if (s.fill) out.fill = { type: 'pattern', pattern: 'solid', fgColor: argb(s.fill), bgColor: argb(s.fill) }
  if (s.border) {
    const side = (b: BorderSide | undefined): Partial<ExcelJS.Border> | undefined => (b ? { style: b.style as ExcelJS.BorderStyle, color: argb(b.color) } : undefined)
    out.border = { top: side(s.border.t), right: side(s.border.r), bottom: side(s.border.b), left: side(s.border.l) }
  }
  if (s.h || s.v || s.wrap || s.indent || s.rot) {
    out.alignment = {
      horizontal: s.h as ExcelJS.Alignment['horizontal'],
      vertical: s.v as ExcelJS.Alignment['vertical'],
      wrapText: s.wrap || undefined,
      indent: s.indent || undefined,
      textRotation: s.rot || undefined
    }
  }
  if (s.fmt) out.numFmt = s.fmt
  return out
}

function dxf(s: CfStyle): Partial<ExcelJS.Style> {
  const out: Partial<ExcelJS.Style> = {}
  if (s.font) out.font = { bold: s.font.b || undefined, italic: s.font.i || undefined, underline: s.font.u || undefined, strike: s.font.s || undefined, color: argb(s.font.color) }
  if (s.fill) out.fill = { type: 'pattern', pattern: 'solid', bgColor: argb(s.fill), fgColor: argb(s.fill) }
  if (s.fmt) out.numFmt = s.fmt
  return out
}

function cfRule(rule: CfRule, priority: number, stop?: boolean): ExcelJS.ConditionalFormattingRule | null {
  const base = { priority, ...(stop ? { stopIfTrue: true } : {}) }
  switch (rule.type) {
    case 'cellIs':
      return { ...base, type: 'cellIs', operator: rule.op, formulae: [fileFormula(rule.f1), ...(rule.f2 !== undefined ? [fileFormula(rule.f2)] : [])], style: dxf(rule.style) } as ExcelJS.ConditionalFormattingRule
    case 'containsText':
      return { ...base, type: 'containsText', operator: 'containsText', text: rule.text, style: dxf(rule.style) } as ExcelJS.ConditionalFormattingRule
    case 'duplicateValues':
    case 'uniqueValues':
      return { ...base, type: rule.type, style: dxf(rule.style) } as unknown as ExcelJS.ConditionalFormattingRule
    case 'expression':
      return { ...base, type: 'expression', formulae: [fileFormula(rule.f)], style: dxf(rule.style) } as ExcelJS.ConditionalFormattingRule
    case 'colorScale':
      return {
        ...base,
        type: 'colorScale',
        cfvo: rule.points.map((p) => ({ type: p.type, value: p.value === undefined ? undefined : p.type === 'formula' ? fileFormula(String(p.value)) : Number(p.value) })),
        color: rule.colors.map((c) => argb(c)!)
      } as ExcelJS.ConditionalFormattingRule
    case 'dataBar':
      return {
        ...base,
        type: 'dataBar',
        cfvo: [rule.min, rule.max].map((p) => ({ type: p.type, value: p.value === undefined ? undefined : p.type === 'formula' ? fileFormula(String(p.value)) : Number(p.value) })),
        color: argb(rule.color)
      } as unknown as ExcelJS.ConditionalFormattingRule
    case 'top10':
      return { ...base, type: 'top10', rank: rule.rank, percent: !!rule.percent, bottom: !!rule.bottom, style: dxf(rule.style) } as ExcelJS.ConditionalFormattingRule
    case 'aboveAverage':
      return { ...base, type: 'aboveAverage', aboveAverage: !rule.below, style: dxf(rule.style) } as ExcelJS.ConditionalFormattingRule
  }
}

const escXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/* ── Gráficos ──────────────────────────────────────────────────────────── */

function cacheXml(kind: 'str' | 'num', values: (string | number | null)[]): string {
  const pts = values
    .map((v, i) => (v === null || v === '' ? '' : `<c:pt idx="${i}"><c:v>${escXml(String(v))}</c:v></c:pt>`))
    .join('')
  return kind === 'str'
    ? `<c:strCache><c:ptCount val="${values.length}"/>${pts}</c:strCache>`
    : `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${values.length}"/>${pts}</c:numCache>`
}

function chartXml(wb: Workbook, sheet: Sheet, chart: Chart): string {
  const data = chartData(wb, chart, sheet)
  const ref = (f: string | undefined) => (f ? escXml(fileFormula(f)) : '')
  const title = (t: string | undefined) =>
    t ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${escXml(t)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>` : ''
  const isPie = chart.type === 'pie'
  const isScatter = chart.type === 'scatter'
  const ser = chart.series
    .map((s, i) => {
      const color = (s.color ?? CHART_COLORS[i % CHART_COLORS.length]!).replace('#', '')
      const name = s.nameRef
        ? `<c:tx><c:strRef><c:f>${ref(s.nameRef)}</c:f>${cacheXml('str', [data.series[i]?.name ?? ''])}</c:strRef></c:tx>`
        : s.name
          ? `<c:tx><c:v>${escXml(s.name)}</c:v></c:tx>`
          : ''
      const line = chart.type === 'line' || isScatter
      const spPr = isPie
        ? ''
        : line
          ? `<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:round/></a:ln></c:spPr>`
          : `<c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></c:spPr>`
      const marker = line ? (isScatter ? '<c:marker><c:symbol val="circle"/><c:size val="5"/></c:marker>' : '<c:marker><c:symbol val="none"/></c:marker>') : ''
      const vals = data.series[i]?.values ?? []
      const cats = s.cat
        ? isScatter
          ? `<c:xVal><c:numRef><c:f>${ref(s.cat)}</c:f>${cacheXml('num', data.xValues)}</c:numRef></c:xVal>`
          : `<c:cat><c:strRef><c:f>${ref(s.cat)}</c:f>${cacheXml('str', data.categories)}</c:strRef></c:cat>`
        : ''
      const valTag = isScatter ? 'c:yVal' : 'c:val'
      const pieColors = isPie
        ? data.categories.map((_, k) => `<c:dPt><c:idx val="${k}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="${CHART_COLORS[k % CHART_COLORS.length]!.replace('#', '')}"/></a:solidFill></c:spPr></c:dPt>`).join('')
        : ''
      return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${name}${spPr}${marker}${pieColors}${cats}<${valTag}><c:numRef><c:f>${ref(s.val)}</c:f>${cacheXml('num', vals)}</c:numRef></${valTag}>${line && !isScatter ? '<c:smooth val="0"/>' : ''}${isScatter ? '<c:smooth val="0"/>' : ''}</c:ser>`
    })
    .join('')
  const dLbls = chart.dataLabels
    ? `<c:dLbls><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>`
    : ''
  const grouping = chart.stacked ? 'stacked' : chart.type === 'line' ? 'standard' : 'clustered'
  let group: string
  switch (chart.type) {
    case 'column':
    case 'bar':
      group = `<c:barChart><c:barDir val="${chart.type === 'bar' ? 'bar' : 'col'}"/><c:grouping val="${grouping}"/><c:varyColors val="0"/>${ser}${dLbls}<c:gapWidth val="150"/>${chart.stacked ? '<c:overlap val="100"/>' : ''}<c:axId val="111"/><c:axId val="222"/></c:barChart>`
      break
    case 'line':
      group = `<c:lineChart><c:grouping val="${grouping}"/><c:varyColors val="0"/>${ser}${dLbls}<c:marker val="1"/><c:axId val="111"/><c:axId val="222"/></c:lineChart>`
      break
    case 'area':
      group = `<c:areaChart><c:grouping val="${chart.stacked ? 'stacked' : 'standard'}"/><c:varyColors val="0"/>${ser}${dLbls}<c:axId val="111"/><c:axId val="222"/></c:areaChart>`
      break
    case 'pie':
      group = `<c:pieChart><c:varyColors val="1"/>${ser}${dLbls}<c:firstSliceAng val="0"/></c:pieChart>`
      break
    case 'scatter':
      group = `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${ser}${dLbls}<c:axId val="111"/><c:axId val="222"/></c:scatterChart>`
      break
  }
  const gridlines = chart.gridlines !== false ? '<c:majorGridlines/>' : ''
  const axTitle = (t: string | undefined) => title(t)
  const catPos = chart.type === 'bar' ? 'l' : 'b'
  const valPos = chart.type === 'bar' ? 'b' : 'l'
  const axes = isPie
    ? ''
    : isScatter
      ? `<c:valAx><c:axId val="111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>${axTitle(chart.xTitle)}<c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="222"/><c:crosses val="autoZero"/><c:crossBetween val="midCat"/></c:valAx><c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/>${gridlines}${axTitle(chart.yTitle)}<c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="111"/><c:crosses val="autoZero"/><c:crossBetween val="midCat"/></c:valAx>`
      : `<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="${chart.type === 'bar' ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${catPos}"/>${axTitle(chart.type === 'bar' ? chart.yTitle : chart.xTitle)}<c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="222"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx><c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${valPos}"/>${gridlines}${axTitle(chart.type === 'bar' ? chart.xTitle : chart.yTitle)}<c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="111"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`
  const legend = chart.legend === 'none' ? '' : `<c:legend><c:legendPos val="${chart.legend}"/><c:overlay val="0"/></c:legend>`
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:roundedCorners val="0"/><c:chart>${title(chart.title)}<c:autoTitleDeleted val="${chart.title ? 0 : 1}"/><c:plotArea><c:layout/>${group}${axes}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr></c:chartSpace>`
}

/** Celda y desplazamiento (en EMU) donde termina un gráfico de w×h píxeles. */
function endMarker(sheet: Sheet, chart: Chart) {
  const width = (c: number) => (sheet.hiddenCols.has(c) ? 0 : (sheet.colWidths.get(c) ?? sheet.defaultColWidth))
  const height = (r: number) => (sheet.hiddenRows.has(r) || sheet.filteredRows.has(r) ? 0 : (sheet.rowHeights.get(r) ?? sheet.defaultRowHeight))
  let c = chart.anchor.c
  let x = chart.anchor.dx + chart.anchor.w
  while (x > width(c) && c < 16383) {
    x -= width(c)
    c++
  }
  let r = chart.anchor.r
  let y = chart.anchor.dy + chart.anchor.h
  while (y > height(r) && r < 1048575) {
    y -= height(r)
    r++
  }
  return { c, r, dx: Math.round(x * 9525), dy: Math.round(y * 9525) }
}

function drawingXml(sheet: Sheet, charts: { chart: Chart; rid: string }[]): string {
  const anchors = charts
    .map(({ chart, rid }, i) => {
      const end = endMarker(sheet, chart)
      return `<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${chart.anchor.c}</xdr:col><xdr:colOff>${Math.round(chart.anchor.dx * 9525)}</xdr:colOff><xdr:row>${chart.anchor.r}</xdr:row><xdr:rowOff>${Math.round(chart.anchor.dy * 9525)}</xdr:rowOff></xdr:from><xdr:to><xdr:col>${end.c}</xdr:col><xdr:colOff>${end.dx}</xdr:colOff><xdr:row>${end.r}</xdr:row><xdr:rowOff>${end.dy}</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="${escXml(chart.title || `Gráfico ${i + 1}`)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${rid}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`
    })
    .join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${anchors}</xdr:wsDr>`
}

const REL_DRAWING = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing'
const REL_CHART = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart'

function addOverride(ct: string, part: string, type: string): string {
  if (ct.includes(`PartName="/${part}"`)) return ct
  return ct.replace('</Types>', `<Override PartName="/${part}" ContentType="${type}"/></Types>`)
}

function addRelationship(rels: string | null, id: string, type: string, target: string): string {
  const base = rels ?? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'
  return base.replace('</Relationships>', `<Relationship Id="${id}" Type="${type}" Target="${target}"/></Relationships>`)
}

/**
 * Posición donde va <drawing> dentro de <worksheet>: antes del primer hijo directo que debe ir
 * detrás (legacyDrawing, tableParts, extLst…). Hay <extLst> anidados dentro del formato
 * condicional, por eso se cuenta la profundidad.
 */
function rootInsertPoint(xml: string): number {
  const after = new Set(['legacyDrawing', 'legacyDrawingHF', 'drawingHF', 'picture', 'oleObjects', 'controls', 'webPublishItems', 'tableParts', 'extLst'])
  const dataEnd = xml.indexOf('</sheetData>')
  const start = dataEnd >= 0 ? dataEnd + '</sheetData>'.length : xml.indexOf('>', xml.indexOf('<worksheet')) + 1
  const re = /<(\/?)([\w:]+)[^>]*?(\/?)>/g
  re.lastIndex = start
  let depth = 1
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const closing = m[1] === '/'
    const self = m[3] === '/'
    const name = m[2]!.slice(m[2]!.indexOf(':') + 1)
    if (closing) {
      depth--
      if (depth === 0) return m.index
      continue
    }
    if (depth === 1 && after.has(name)) return m.index
    if (!self) depth++
  }
  return xml.lastIndexOf('</worksheet>')
}

async function sheetPaths(zip: JSZip): Promise<string[]> {
  const wbXml = await zip.file('xl/workbook.xml')!.async('string')
  const rels = await zip.file('xl/_rels/workbook.xml.rels')!.async('string')
  const targets = new Map<string, string>()
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /Id="([^"]+)"/.exec(m[0])?.[1]
    const target = /Target="([^"]+)"/.exec(m[0])?.[1]
    if (id && target) targets.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`)
  }
  const out: string[] = []
  for (const m of wbXml.matchAll(/<sheet\b[^>]*>/g)) {
    const id = /r:id="([^"]+)"/.exec(m[0])?.[1]
    out.push(id ? (targets.get(id) ?? '') : '')
  }
  return out
}

async function injectCharts(zip: JSZip, wb: Workbook) {
  const paths = await sheetPaths(zip)
  let ct = await zip.file('[Content_Types].xml')!.async('string')
  let chartNo = 0
  let drawingNo = 0
  for (let i = 0; i < wb.sheets.length; i++) {
    const sheet = wb.sheets[i]!
    const path = paths[i]
    if (!sheet.charts.length || !path) continue
    const sheetXml = await zip.file(path)?.async('string')
    if (!sheetXml || /<drawing\s/.test(sheetXml)) continue
    drawingNo++
    const drawingPath = `xl/drawings/drawing${drawingNo}.xml`
    while (zip.file(drawingPath)) drawingNo++
    const items: { chart: Chart; rid: string }[] = []
    let drawingRels: string | null = null
    for (const chart of sheet.charts) {
      chartNo++
      const chartPath = `xl/charts/chart${chartNo}.xml`
      zip.file(chartPath, chartXml(wb, sheet, chart))
      ct = addOverride(ct, chartPath, 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml')
      const rid = `rId${items.length + 1}`
      drawingRels = addRelationship(drawingRels, rid, REL_CHART, `../charts/chart${chartNo}.xml`)
      items.push({ chart, rid })
    }
    zip.file(`xl/drawings/drawing${drawingNo}.xml`, drawingXml(sheet, items))
    zip.file(`xl/drawings/_rels/drawing${drawingNo}.xml.rels`, drawingRels!)
    ct = addOverride(ct, `xl/drawings/drawing${drawingNo}.xml`, 'application/vnd.openxmlformats-officedocument.drawing+xml')
    const dir = path.split('/').slice(0, -1).join('/')
    const relsPath = `${dir}/_rels/${path.split('/').pop()}.rels`
    const sheetRels = (await zip.file(relsPath)?.async('string')) ?? null
    const rid = 'rIdAstraDrawing'
    zip.file(relsPath, addRelationship(sheetRels, rid, REL_DRAWING, `../drawings/drawing${drawingNo}.xml`))
    const tag = `<drawing r:id="${rid}"/>`
    const at = rootInsertPoint(sheetXml)
    let next = sheetXml.slice(0, at) + tag + sheetXml.slice(at)
    if (!/xmlns:r=/.test(next.slice(0, 600))) next = next.replace('<worksheet ', '<worksheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ')
    zip.file(path, next)
  }
  zip.file('[Content_Types].xml', ct)
}

async function injectNames(zip: JSZip, wb: Workbook) {
  if (!wb.names.length) return
  let xml = await zip.file('xl/workbook.xml')!.async('string')
  const items = wb.names
    .map((n) => {
      const idx = n.scope !== undefined ? wb.sheets.findIndex((s) => s.id === n.scope) : -1
      return `<definedName name="${escXml(n.name)}"${idx >= 0 ? ` localSheetId="${idx}"` : ''}${n.hidden ? ' hidden="1"' : ''}${n.comment ? ` comment="${escXml(n.comment)}"` : ''}>${escXml(fileFormula(n.ref))}</definedName>`
    })
    .join('')
  if (/<definedNames>/.test(xml)) xml = xml.replace('</definedNames>', `${items}</definedNames>`)
  else if (/<definedNames\/>/.test(xml)) xml = xml.replace('<definedNames/>', `<definedNames>${items}</definedNames>`)
  else xml = xml.replace('</sheets>', `</sheets><definedNames>${items}</definedNames>`)
  zip.file('xl/workbook.xml', xml)
}

/* ── Escritura principal ───────────────────────────────────────────────── */

export async function writeXlsx(wb: Workbook): Promise<Uint8Array> {
  const ex = new ExcelJS.Workbook()
  ex.creator = wb.props.creator ?? 'Astra Archives'
  ex.lastModifiedBy = 'Astra Archives'
  ex.created = wb.props.created ?? new Date()
  ex.modified = new Date()
  if (wb.props.title) ex.title = wb.props.title
  // Excel recalcula al abrir: así las funciones que Astra no calcula se actualizan allí.
  ex.calcProperties.fullCalcOnLoad = true
  ex.views = [{ x: 0, y: 0, width: 20000, height: 12000, firstSheet: 0, activeTab: wb.active, visibility: 'visible' }]

  for (const sh of wb.sheets) {
    const views: Partial<ExcelJS.WorksheetView>[] = [
      {
        state: sh.freeze.rows || sh.freeze.cols ? 'frozen' : 'normal',
        ...(sh.freeze.rows || sh.freeze.cols ? { xSplit: sh.freeze.cols, ySplit: sh.freeze.rows, topLeftCell: `${colToName(sh.freeze.cols)}${sh.freeze.rows + 1}` } : {}),
        showGridLines: sh.showGridLines,
        zoomScale: sh.zoom,
        activeCell: sh.active ? `${colToName(sh.active.c)}${sh.active.r + 1}` : undefined
      } as Partial<ExcelJS.WorksheetView>
    ]
    const ws = ex.addWorksheet(sh.name, {
      state: sh.state,
      views: views as ExcelJS.WorksheetView[],
      properties: {
        tabColor: argb(sh.tabColor),
        defaultRowHeight: Math.round(sh.defaultRowHeight * 0.75 * 100) / 100,
        ...(sh.defaultColWidth !== 64 ? { defaultColWidth: Math.round(((sh.defaultColWidth - 5) / 7) * 100) / 100 } : {})
      } as Partial<ExcelJS.WorksheetProperties>
    })

    // Columnas
    const colKeys = new Set([...sh.colWidths.keys(), ...sh.hiddenCols, ...sh.colStyles.keys()])
    for (const c of [...colKeys].sort((a, b) => a - b)) {
      const col = ws.getColumn(c + 1)
      const w = sh.colWidths.get(c)
      if (w !== undefined) col.width = Math.max(0, Math.round(((w - 5) / 7) * 100) / 100)
      if (sh.hiddenCols.has(c)) col.hidden = true
      const st = toExStyle(sh.colStyles.get(c))
      if (st) col.style = st
    }

    // Tablas: ExcelJS escribe sus valores; las celdas se vuelven a poner después.
    for (const t of sh.tables) {
      const header = t.headerRow ? t.rect.r1 : -1
      const dataStart = t.headerRow ? t.rect.r1 + 1 : t.rect.r1
      const dataEnd = t.totalsRow ? t.rect.r2 - 1 : t.rect.r2
      const rows: ExcelJS.CellValue[][] = []
      for (let r = dataStart; r <= dataEnd; r++) {
        const row: ExcelJS.CellValue[] = []
        for (let c = t.rect.c1; c <= t.rect.c2; c++) {
          const v = getCell(sh, r, c)?.v ?? null
          row.push(errorCode(v) ? null : (v as ExcelJS.CellValue))
        }
        rows.push(row)
      }
      const columns = t.columns.map((name, i) => {
        const hv = header >= 0 ? getCell(sh, header, t.rect.c1 + i)?.v : undefined
        return { name: hv !== undefined && hv !== null && !errorCode(hv) ? String(hv) : name, filterButton: t.showFilter }
      })
      try {
        ws.addTable({
          name: t.name.replace(/[^A-Za-z0-9_.\\]/g, '_'),
          displayName: t.name,
          ref: `${colToName(t.rect.c1)}${t.rect.r1 + 1}`,
          headerRow: t.headerRow,
          totalsRow: t.totalsRow,
          style: { theme: t.style as ExcelJS.TableStyleProperties['theme'], showRowStripes: t.bandedRows, showColumnStripes: !!t.bandedCols, showFirstColumn: !!t.firstCol, showLastColumn: !!t.lastCol },
          columns,
          rows: rows.length ? rows : [columns.map(() => null)]
        } as ExcelJS.TableProperties)
      } catch {
        /* una tabla con datos no válidos se guarda como celdas normales */
      }
    }

    // Celdas
    for (const [r, row] of sh.rows) {
      for (const [c, cell] of row) {
        const xc = ws.getCell(r + 1, c + 1)
        if (cell.f !== undefined) {
          const formula = fileFormula(cell.f)
          if (cell.arr) xc.value = { formula, result: resultOf(cell.v), shareType: 'array', ref: cell.arr } as unknown as ExcelJS.CellValue
          else xc.value = { formula, result: resultOf(cell.v) } as ExcelJS.CellFormulaValue
        } else if (cell.link) {
          xc.value = { text: cell.v === null ? cell.link : String(errorCode(cell.v) ?? cell.v), hyperlink: cell.link } as ExcelJS.CellHyperlinkValue
        } else if (cell.v !== null) {
          xc.value = resultOf(cell.v)
        } else {
          xc.value = null
        }
        const st = toExStyle(cell.s)
        if (st) xc.style = st
        if (cell.note) xc.note = cell.note
      }
    }

    // Filas
    const rowKeys = new Set([...sh.rowHeights.keys(), ...sh.hiddenRows, ...sh.filteredRows])
    for (const r of rowKeys) {
      const row = ws.getRow(r + 1)
      const h = sh.rowHeights.get(r)
      if (h !== undefined) row.height = Math.round(h * 0.75 * 100) / 100
      if (sh.hiddenRows.has(r) || sh.filteredRows.has(r)) row.hidden = true
    }

    // Combinaciones
    for (const m of sh.merges) {
      try {
        ws.mergeCells(m.r1 + 1, m.c1 + 1, m.r2 + 1, m.c2 + 1)
      } catch {
        /* combinaciones solapadas: se omite la repetida */
      }
    }

    // Formato condicional
    let priority = 1
    for (const cf of sh.cf) {
      const rule = cfRule(cf.rule, priority++, cf.stop)
      if (rule) ws.addConditionalFormatting({ ref: sqrefToText(cf.ranges), rules: [rule] })
    }

    // Validación de datos
    for (const v of sh.validations) {
      const formulae: (string | number)[] = []
      if (v.f1 !== undefined) formulae.push(fileFormula(v.f1))
      if (v.f2 !== undefined) formulae.push(fileFormula(v.f2))
      for (const r of v.ranges) {
        ;(ws as unknown as { dataValidations: { add(address: string, v: ExcelJS.DataValidation): void } }).dataValidations.add(rectToA1(r), {
          type: v.type,
          operator: v.op,
          formulae,
          allowBlank: v.allowBlank,
          showInputMessage: !!v.prompt,
          showErrorMessage: true,
          errorStyle: v.errorStyle,
          errorTitle: v.errorTitle,
          error: v.error,
          promptTitle: v.promptTitle,
          prompt: v.prompt
        } as ExcelJS.DataValidation)
      }
    }

    if (sh.autoFilter) ws.autoFilter = rectToA1(sh.autoFilter.rect)

    const p = sh.page
    ws.pageSetup = {
      ...ws.pageSetup,
      orientation: p.orientation,
      paperSize: PAPER_SIZE[p.paper] as ExcelJS.PageSetup['paperSize'],
      scale: p.scale,
      fitToPage: p.fit !== 'none',
      fitToWidth: p.fit !== 'none' ? 1 : undefined,
      fitToHeight: p.fit === 'page' ? 1 : p.fit === 'width' ? 0 : undefined,
      margins: p.margins,
      horizontalCentered: !!p.center,
      showGridLines: p.gridlines,
      ...(p.printArea ? { printArea: rectToA1(p.printArea) } : {}),
      ...(p.titleRows ? { printTitlesRow: `${p.titleRows.r1 + 1}:${p.titleRows.r2 + 1}` } : {})
    } as ExcelJS.PageSetup
  }

  const buffer = await ex.xlsx.writeBuffer()
  const zip = await JSZip.loadAsync(buffer)
  await injectNames(zip, wb)
  await injectCharts(zip, wb)
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } })
}

