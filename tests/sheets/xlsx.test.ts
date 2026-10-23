import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import ExcelJS from 'exceljs'
import { readXlsx } from '../../src/core/sheets/xlsx-read'
import { writeXlsx } from '../../src/core/sheets/xlsx-write'
import { Engine } from '../../src/core/sheets/engine'
import { esToEn } from '../../src/core/sheets/formula/parser'
import { getCell, intern, newSheet, newWorkbook, setCellRaw, type Workbook } from '../../src/core/sheets/model'
import { dateToSerial } from '../../src/core/sheets/dates'
import { chartData } from '../../src/core/sheets/charts'
import { isError } from '../../src/core/sheets/values'

function sample(): Workbook {
  const wb = newWorkbook()
  const sh = wb.sheets[0]!
  sh.name = 'Ventas'
  const put = (r: number, c: number, v: string | number | boolean | null, extra: Partial<Parameters<typeof setCellRaw>[3]> = {}) =>
    setCellRaw(sh, r, c, { v, ...extra } as never)
  put(0, 0, 'Mes', { s: intern({ font: { b: true }, fill: '#dde4ff' }) })
  put(0, 1, 'Importe', { s: intern({ font: { b: true }, fill: '#dde4ff', h: 'center' }) })
  const months = ['Enero', 'Febrero', 'Marzo']
  months.forEach((m, i) => {
    put(i + 1, 0, m)
    put(i + 1, 1, (i + 1) * 100, { s: intern({ fmt: '#,##0.00 "€"', border: { b: { style: 'thin', color: '#808080' } } }) })
  })
  setCellRaw(sh, 4, 1, { v: null, f: esToEn('SUMA(B2:B4)') })
  setCellRaw(sh, 5, 1, { v: null, f: esToEn('B2/0') })
  setCellRaw(sh, 6, 0, { v: dateToSerial(2026, 3, 15)!, s: intern({ fmt: 'dd/mm/yyyy' }) })
  setCellRaw(sh, 6, 1, { v: true })
  setCellRaw(sh, 7, 0, { v: 'Web', link: 'https://example.com', note: 'Enlace de prueba' })
  sh.colWidths.set(0, 120)
  sh.rowHeights.set(0, 30)
  sh.hiddenCols.add(5)
  sh.freeze = { rows: 1, cols: 0 }
  sh.merges.push({ r1: 9, c1: 0, r2: 9, c2: 2 })
  setCellRaw(sh, 9, 0, { v: 'Combinada' })
  sh.cf.push({ id: 'a', ranges: [{ r1: 1, c1: 1, r2: 3, c2: 1 }], rule: { type: 'cellIs', op: 'greaterThan', f1: '150', style: { fill: '#ffc7ce', font: { color: '#9c0006' } } } })
  sh.cf.push({ id: 'b', ranges: [{ r1: 1, c1: 2, r2: 3, c2: 2 }], rule: { type: 'colorScale', colors: ['#f8696b', '#63be7b'], points: [{ type: 'min' }, { type: 'max' }] } })
  sh.cf.push({ id: 'd', ranges: [{ r1: 1, c1: 1, r2: 3, c2: 1 }], rule: { type: 'dataBar', color: '#63be7b', min: { type: 'min' }, max: { type: 'max' } } })
  sh.validations.push({ id: 'v', ranges: [{ r1: 1, c1: 3, r2: 1048575, c2: 3 }], type: 'list', f1: '"Sí,No"', allowBlank: true, showDropdown: true })
  sh.validations.push({ id: 'w', ranges: [{ r1: 1, c1: 4, r2: 20, c2: 4 }], type: 'whole', op: 'between', f1: '1', f2: '10', error: 'Entre 1 y 10' })
  sh.autoFilter = { rect: { r1: 0, c1: 0, r2: 3, c2: 1 }, columns: [] }
  sh.charts.push({
    id: 'c1',
    type: 'column',
    title: 'Ventas por mes',
    series: [{ nameRef: 'Ventas!$B$1', cat: 'Ventas!$A$2:$A$4', val: 'Ventas!$B$2:$B$4' }],
    legend: 'b',
    anchor: { r: 1, c: 6, dx: 0, dy: 0, w: 400, h: 240 },
    gridlines: true
  })
  sh.page = { ...sh.page, orientation: 'landscape', fit: 'width', printArea: { r1: 0, c1: 0, r2: 9, c2: 3 }, titleRows: { r1: 0, r2: 0 } }
  sh.tabColor = '#ff0000'
  const other = newSheet(wb.nextSheetId++, 'Datos ocultos')
  other.state = 'hidden'
  setCellRaw(other, 0, 0, { v: 'Producto' })
  setCellRaw(other, 0, 1, { v: 'Precio' })
  setCellRaw(other, 1, 0, { v: 'A' })
  setCellRaw(other, 1, 1, { v: 3 })
  setCellRaw(other, 2, 0, { v: 'B' })
  setCellRaw(other, 2, 1, { v: 4 })
  other.tables.push({ name: 'Precios', rect: { r1: 0, c1: 0, r2: 2, c2: 1 }, headerRow: true, totalsRow: false, columns: ['Producto', 'Precio'], style: 'TableStyleMedium2', bandedRows: true, showFilter: true })
  wb.sheets.push(other)
  wb.names.push({ name: 'Total', ref: 'Ventas!$B$5' })
  wb.names.push({ name: 'IVA', ref: '0.21', scope: sh.id })
  const engine = new Engine(wb)
  engine.fullSync()
  return wb
}

describe('XLSX: escritura y lectura', () => {
  it('conserva valores, fórmulas, estilos y estructura', async () => {
    const bytes = await writeXlsx(sample())
    const wb = await readXlsx(bytes)
    expect(wb.sheets.map((s) => s.name)).toEqual(['Ventas', 'Datos ocultos'])
    const sh = wb.sheets[0]!
    expect(getCell(sh, 0, 0)?.v).toBe('Mes')
    expect(getCell(sh, 0, 0)?.s?.font?.b).toBe(true)
    expect(getCell(sh, 0, 0)?.s?.fill).toBe('#dde4ff')
    expect(getCell(sh, 0, 1)?.s?.h).toBe('center')
    expect(getCell(sh, 2, 1)?.v).toBe(200)
    expect(getCell(sh, 2, 1)?.s?.fmt).toBe('#,##0.00 "€"')
    expect(getCell(sh, 2, 1)?.s?.border?.b).toEqual({ style: 'thin', color: '#808080' })
    expect(getCell(sh, 4, 1)?.f).toBe('SUM(B2:B4)')
    expect(getCell(sh, 4, 1)?.v).toBe(600)
    const e = getCell(sh, 5, 1)?.v
    expect(isError(e) && e.code).toBe('#DIV/0!')
    expect(getCell(sh, 6, 0)?.v).toBe(dateToSerial(2026, 3, 15))
    expect(getCell(sh, 6, 1)?.v).toBe(true)
    expect(getCell(sh, 7, 0)?.link).toBe('https://example.com')
    expect(getCell(sh, 7, 0)?.note).toBe('Enlace de prueba')
    expect(sh.colWidths.get(0)).toBe(120)
    expect(sh.rowHeights.get(0)).toBe(30)
    expect(sh.hiddenCols.has(5)).toBe(true)
    expect(sh.freeze).toEqual({ rows: 1, cols: 0 })
    expect(sh.merges).toEqual([{ r1: 9, c1: 0, r2: 9, c2: 2 }])
    expect(sh.tabColor).toBe('#ff0000')
    expect(sh.autoFilter?.rect).toEqual({ r1: 0, c1: 0, r2: 3, c2: 1 })
    expect(sh.page.orientation).toBe('landscape')
    expect(sh.page.fit).toBe('width')
    expect(sh.page.printArea).toEqual({ r1: 0, c1: 0, r2: 9, c2: 3 })
    expect(sh.page.titleRows).toEqual({ r1: 0, r2: 0 })
    expect(wb.sheets[1]!.state).toBe('hidden')
    expect(wb.unsupported).toEqual([])
  })

  it('conserva formato condicional, validación (también de columnas enteras) y nombres', async () => {
    const wb = await readXlsx(await writeXlsx(sample()))
    const sh = wb.sheets[0]!
    const cell = sh.cf.find((c) => c.rule.type === 'cellIs')!
    expect(cell.rule).toMatchObject({ type: 'cellIs', op: 'greaterThan', f1: '150', style: { fill: '#ffc7ce', font: { color: '#9c0006' } } })
    expect(sh.cf.find((c) => c.rule.type === 'colorScale')?.rule).toMatchObject({ colors: ['#f8696b', '#63be7b'] })
    expect(sh.cf.find((c) => c.rule.type === 'dataBar')?.rule).toMatchObject({ color: '#63be7b' })
    const list = sh.validations.find((v) => v.type === 'list')!
    expect(list.f1).toBe('"Sí,No"')
    expect(list.ranges).toEqual([{ r1: 1, c1: 3, r2: 1048575, c2: 3 }])
    const whole = sh.validations.find((v) => v.type === 'whole')!
    expect(whole).toMatchObject({ op: 'between', f1: '1', f2: '10', error: 'Entre 1 y 10' })
    expect(wb.names.find((n) => n.name === 'Total')).toMatchObject({ ref: 'Ventas!$B$5' })
    expect(wb.names.find((n) => n.name === 'IVA')).toMatchObject({ ref: '0.21', scope: sh.id })
  })

  it('conserva tablas y gráficos (DrawingML)', async () => {
    const bytes = await writeXlsx(sample())
    const wb = await readXlsx(bytes)
    const t = wb.sheets[1]!.tables[0]!
    expect(t).toMatchObject({ name: 'Precios', rect: { r1: 0, c1: 0, r2: 2, c2: 1 }, headerRow: true, columns: ['Producto', 'Precio'] })
    const chart = wb.sheets[0]!.charts[0]!
    expect(chart).toMatchObject({ type: 'column', title: 'Ventas por mes', legend: 'b' })
    expect(chart.series[0]).toMatchObject({ nameRef: 'Ventas!$B$1', cat: 'Ventas!$A$2:$A$4', val: 'Ventas!$B$2:$B$4' })
    expect(chart.anchor).toMatchObject({ r: 1, c: 6 })
    expect(Math.abs(chart.anchor.w - 400)).toBeLessThan(2)
    const data = chartData(wb, chart, wb.sheets[0])
    expect(data.categories).toEqual(['Enero', 'Febrero', 'Marzo'])
    expect(data.series[0]).toMatchObject({ name: 'Importe', values: [100, 200, 300] })
    // El paquete es válido para ExcelJS (y declara el gráfico en [Content_Types]).
    const zip = await JSZip.loadAsync(bytes)
    expect(await zip.file('[Content_Types].xml')!.async('string')).toContain('drawingml.chart+xml')
    const ex = new ExcelJS.Workbook()
    await ex.xlsx.load(bytes as unknown as ArrayBuffer)
    expect(ex.worksheets.length).toBe(2)
  })

  it('rechaza archivos que no son XLSX con un mensaje claro', async () => {
    await expect(readXlsx(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow('no es un libro XLSX válido')
    await expect(readXlsx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]))).rejects.toThrow('contraseña')
  })
})
