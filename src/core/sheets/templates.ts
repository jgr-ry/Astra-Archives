/**
 * Plantillas de hojas de cálculo: libros reales con fórmulas en español (guardadas en la forma
 * canónica del archivo), formatos y, donde ayuda, tablas, validación y formato condicional.
 */
import { Engine } from './engine'
import { esToEn } from './formula/parser'
import { intern, newSheet, newWorkbook, setCellRaw, type Sheet, type Style, type Workbook } from './model'
import { writeXlsx } from './xlsx-write'
import { dateToSerial, jsDateToSerial } from './dates'
import { FORMAT_PRESETS } from './format'

export interface SheetTemplate {
  id: string
  name: string
  description: string
  build(): Promise<Uint8Array>
}

const ACCENT = '#2f5597'
const S = {
  title: intern({ font: { size: 18, b: true, color: ACCENT } }),
  subtitle: intern({ font: { color: '#6e6e80' } }),
  head: intern({ font: { b: true, color: '#ffffff' }, fill: ACCENT, h: 'center', v: 'middle' }),
  label: intern({ font: { b: true } }),
  euro: intern({ fmt: FORMAT_PRESETS.currency }),
  euroBold: intern({ fmt: FORMAT_PRESETS.currency, font: { b: true }, border: { t: { style: 'thin' }, b: { style: 'double' } } }),
  date: intern({ fmt: 'dd/mm/yyyy' }),
  pct: intern({ fmt: '0%' }),
  input: intern({ fill: '#fff8e1' }),
  inputEuro: intern({ fill: '#fff8e1', fmt: FORMAT_PRESETS.currency })
}

function put(sh: Sheet, ref: string, v: string | number | boolean | null, s?: Style) {
  const m = /^([A-Z]+)(\d+)$/.exec(ref)!
  let c = 0
  for (const ch of m[1]!) c = c * 26 + ch.charCodeAt(0) - 64
  const r = Number(m[2]) - 1
  c -= 1
  if (typeof v === 'string' && v.startsWith('=')) setCellRaw(sh, r, c, { v: null, f: esToEn(v.slice(1)), s })
  else setCellRaw(sh, r, c, { v, s })
}

function widths(sh: Sheet, px: number[]) {
  px.forEach((w, i) => sh.colWidths.set(i, w))
}

async function finish(wb: Workbook): Promise<Uint8Array> {
  new Engine(wb).fullSync()
  return writeXlsx(wb)
}

const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']

export const SHEET_TEMPLATES: SheetTemplate[] = [
  {
    id: 'presupuesto',
    name: 'Presupuesto mensual',
    description: 'Ingresos y gastos por categoría con totales, diferencia y gráfico.',
    build: async () => {
      const wb = newWorkbook()
      const sh = wb.sheets[0]!
      sh.name = 'Presupuesto'
      put(sh, 'A1', 'Presupuesto mensual', S.title)
      put(sh, 'A2', 'Escribe tus importes en las celdas amarillas; los totales se calculan solos.', S.subtitle)
      ;['Concepto', 'Previsto', 'Real', 'Diferencia'].forEach((t, i) => put(sh, `${'ABCD'[i]}4`, t, S.head))
      put(sh, 'A5', 'Ingresos', S.label)
      const ingresos = [['Nómina', 2100, 2100], ['Otros ingresos', 150, 90]] as const
      ingresos.forEach(([n, p, r], i) => {
        const row = 6 + i
        put(sh, `A${row}`, n)
        put(sh, `B${row}`, p, S.inputEuro)
        put(sh, `C${row}`, r, S.inputEuro)
        put(sh, `D${row}`, `=C${row}-B${row}`, S.euro)
      })
      put(sh, 'A8', 'Total ingresos', S.label)
      put(sh, 'B8', '=SUMA(B6:B7)', S.euroBold)
      put(sh, 'C8', '=SUMA(C6:C7)', S.euroBold)
      put(sh, 'D8', '=C8-B8', S.euroBold)
      put(sh, 'A10', 'Gastos', S.label)
      const gastos = [['Vivienda', 750, 750], ['Suministros', 120, 134], ['Alimentación', 380, 352], ['Transporte', 90, 105], ['Ocio', 150, 180], ['Ahorro', 300, 300], ['Otros', 80, 45]] as const
      gastos.forEach(([n, p, r], i) => {
        const row = 11 + i
        put(sh, `A${row}`, n)
        put(sh, `B${row}`, p, S.inputEuro)
        put(sh, `C${row}`, r, S.inputEuro)
        put(sh, `D${row}`, `=B${row}-C${row}`, S.euro)
      })
      put(sh, 'A18', 'Total gastos', S.label)
      put(sh, 'B18', '=SUMA(B11:B17)', S.euroBold)
      put(sh, 'C18', '=SUMA(C11:C17)', S.euroBold)
      put(sh, 'D18', '=B18-C18', S.euroBold)
      put(sh, 'A20', 'Saldo del mes', intern({ font: { b: true, size: 13 } }))
      put(sh, 'C20', '=C8-C18', intern({ fmt: FORMAT_PRESETS.currency, font: { b: true, size: 13 } }))
      widths(sh, [170, 110, 110, 110])
      sh.rowHeights.set(3, 26)
      sh.freeze = { rows: 4, cols: 0 }
      sh.cf.push({ id: 'neg', ranges: [{ r1: 10, c1: 3, r2: 16, c2: 3 }], rule: { type: 'cellIs', op: 'lessThan', f1: '0', style: { fill: '#ffc7ce', font: { color: '#9c0006' } } } })
      sh.charts.push({
        id: 'c1',
        type: 'bar',
        title: 'Gastos: previsto y real',
        series: [
          { nameRef: 'Presupuesto!$B$4', cat: 'Presupuesto!$A$11:$A$17', val: 'Presupuesto!$B$11:$B$17' },
          { nameRef: 'Presupuesto!$C$4', cat: 'Presupuesto!$A$11:$A$17', val: 'Presupuesto!$C$11:$C$17' }
        ],
        legend: 'b',
        anchor: { r: 3, c: 5, dx: 0, dy: 0, w: 440, h: 300 },
        gridlines: true
      })
      return finish(wb)
    }
  },
  {
    id: 'factura',
    name: 'Factura',
    description: 'Factura con líneas, base imponible, IVA y total; fecha de vencimiento automática.',
    build: async () => {
      const wb = newWorkbook()
      const sh = wb.sheets[0]!
      sh.name = 'Factura'
      sh.showGridLines = false
      put(sh, 'A1', 'FACTURA', intern({ font: { size: 22, b: true, color: ACCENT } }))
      put(sh, 'A3', 'Tu empresa S.L.', S.label)
      put(sh, 'A4', 'Calle Ejemplo 1, 28001 Madrid')
      put(sh, 'A5', 'NIF: B00000000')
      put(sh, 'D3', 'Nº de factura', S.label)
      put(sh, 'E3', '2026-001', S.input)
      put(sh, 'D4', 'Fecha', S.label)
      put(sh, 'E4', jsDateToSerial(new Date()) | 0, intern({ fmt: 'dd/mm/yyyy', fill: '#fff8e1' }))
      put(sh, 'D5', 'Vencimiento', S.label)
      put(sh, 'E5', '=E4+30', S.date)
      put(sh, 'A7', 'Cliente', S.label)
      put(sh, 'A8', 'Nombre del cliente', S.input)
      put(sh, 'A9', 'Dirección del cliente', S.input)
      ;['Descripción', 'Cantidad', 'Precio', 'Dto.', 'Importe'].forEach((t, i) => put(sh, `${'ABCDE'[i]}11`, t, S.head))
      const lines = [['Servicio de consultoría (horas)', 10, 45, 0], ['Licencia anual', 1, 300, 0.1], ['', null, null, null], ['', null, null, null], ['', null, null, null]] as const
      lines.forEach(([d, q, p, dto], i) => {
        const row = 12 + i
        put(sh, `A${row}`, d || null, S.input)
        put(sh, `B${row}`, q, S.input)
        put(sh, `C${row}`, p, S.inputEuro)
        put(sh, `D${row}`, dto, intern({ fmt: '0%', fill: '#fff8e1' }))
        put(sh, `E${row}`, `=SI(B${row}="";"";B${row}*C${row}*(1-D${row}))`, S.euro)
      })
      put(sh, 'D18', 'Base imponible', S.label)
      put(sh, 'E18', '=SUMA(E12:E16)', S.euro)
      put(sh, 'C19', 0.21, intern({ fmt: '0%', fill: '#fff8e1' }))
      put(sh, 'D19', 'IVA', S.label)
      put(sh, 'E19', '=E18*C19', S.euro)
      put(sh, 'D20', 'TOTAL', intern({ font: { b: true, size: 13 } }))
      put(sh, 'E20', '=E18+E19', intern({ fmt: FORMAT_PRESETS.currency, font: { b: true, size: 13 }, border: { t: { style: 'thin' }, b: { style: 'double' } } }))
      put(sh, 'A23', 'Forma de pago: transferencia a ES00 0000 0000 0000 0000 0000', S.subtitle)
      widths(sh, [260, 80, 100, 110, 120])
      sh.validations.push({ id: 'iva', ranges: [{ r1: 18, c1: 2, r2: 18, c2: 2 }], type: 'list', f1: '"4%,10%,21%"', allowBlank: false, showDropdown: true })
      sh.page = { ...sh.page, fit: 'width' }
      return finish(wb)
    }
  },
  {
    id: 'gastos',
    name: 'Control de gastos',
    description: 'Tabla de gastos con categorías desplegables, filtros y resumen por categoría.',
    build: async () => {
      const wb = newWorkbook()
      const sh = wb.sheets[0]!
      sh.name = 'Gastos'
      const cats = ['Vivienda', 'Alimentación', 'Transporte', 'Ocio', 'Salud', 'Otros']
      ;['Fecha', 'Concepto', 'Categoría', 'Importe'].forEach((t, i) => put(sh, `${'ABCD'[i]}1`, t))
      const rows = [
        [dateToSerial(2026, 1, 3), 'Supermercado', 'Alimentación', 64.3],
        [dateToSerial(2026, 1, 5), 'Abono transporte', 'Transporte', 54.6],
        [dateToSerial(2026, 1, 8), 'Cine', 'Ocio', 17],
        [dateToSerial(2026, 1, 12), 'Farmacia', 'Salud', 12.45],
        [dateToSerial(2026, 1, 15), 'Alquiler', 'Vivienda', 750],
        [dateToSerial(2026, 1, 20), 'Mercado', 'Alimentación', 38.9]
      ] as const
      rows.forEach(([d, concepto, cat, imp], i) => {
        const r = i + 2
        put(sh, `A${r}`, d, S.date)
        put(sh, `B${r}`, concepto)
        put(sh, `C${r}`, cat)
        put(sh, `D${r}`, imp, S.euro)
      })
      sh.tables.push({ name: 'Gastos', rect: { r1: 0, c1: 0, r2: rows.length, c2: 3 }, headerRow: true, totalsRow: false, columns: ['Fecha', 'Concepto', 'Categoría', 'Importe'], style: 'TableStyleMedium2', bandedRows: true, showFilter: true })
      sh.validations.push({ id: 'cat', ranges: [{ r1: 1, c1: 2, r2: 500, c2: 2 }], type: 'list', f1: `"${cats.join(',')}"`, allowBlank: true, showDropdown: true, errorStyle: 'stop', error: 'Elige una categoría de la lista.' })
      put(sh, 'F1', 'Resumen', intern({ font: { b: true, size: 13, color: ACCENT } }))
      put(sh, 'F2', 'Categoría', S.head)
      put(sh, 'G2', 'Total', S.head)
      cats.forEach((c, i) => {
        put(sh, `F${i + 3}`, c)
        put(sh, `G${i + 3}`, `=SUMAR.SI(Gastos[Categoría];F${i + 3};Gastos[Importe])`, S.euro)
      })
      put(sh, 'F9', 'Total', S.label)
      put(sh, 'G9', '=SUMA(G3:G8)', S.euroBold)
      widths(sh, [96, 220, 130, 100, 24, 130, 110])
      sh.freeze = { rows: 1, cols: 0 }
      sh.charts.push({ id: 'c1', type: 'pie', title: 'Gastos por categoría', series: [{ cat: 'Gastos!$F$3:$F$8', val: 'Gastos!$G$3:$G$8' }], legend: 'r', anchor: { r: 10, c: 5, dx: 0, dy: 0, w: 380, h: 260 } })
      return finish(wb)
    }
  },
  {
    id: 'horario',
    name: 'Horario semanal',
    description: 'Cuadrícula de lunes a domingo en franjas de una hora.',
    build: async () => {
      const wb = newWorkbook()
      const sh = wb.sheets[0]!
      sh.name = 'Horario'
      put(sh, 'A1', 'Horario semanal', S.title)
      const days = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
      put(sh, 'A3', 'Hora', S.head)
      days.forEach((d, i) => put(sh, `${'BCDEFGH'[i]}3`, d, S.head))
      const cell = intern({ border: { t: { style: 'thin', color: '#d0d0d0' }, b: { style: 'thin', color: '#d0d0d0' }, l: { style: 'thin', color: '#d0d0d0' }, r: { style: 'thin', color: '#d0d0d0' } }, wrap: true, v: 'top' })
      for (let h = 8; h <= 21; h++) {
        const row = 4 + h - 8
        put(sh, `A${row}`, h / 24, intern({ fmt: 'h:mm', font: { b: true, color: '#6e6e80' }, v: 'top' }))
        for (let d = 0; d < 7; d++) put(sh, `${'BCDEFGH'[d]}${row}`, null, cell)
        sh.rowHeights.set(row - 1, 34)
      }
      widths(sh, [60, 120, 120, 120, 120, 120, 120, 120])
      sh.freeze = { rows: 3, cols: 1 }
      sh.page = { ...sh.page, orientation: 'landscape', fit: 'page' }
      return finish(wb)
    }
  },
  {
    id: 'ventas',
    name: 'Ventas por mes',
    description: 'Doce meses con objetivo, cumplimiento en porcentaje y gráfico de líneas.',
    build: async () => {
      const wb = newWorkbook()
      const sh = wb.sheets[0]!
      sh.name = 'Ventas'
      put(sh, 'A1', 'Ventas del año', S.title)
      ;['Mes', 'Objetivo', 'Ventas', 'Cumplimiento'].forEach((t, i) => put(sh, `${'ABCD'[i]}3`, t, S.head))
      const sales = [8200, 7900, 9400, 10100, 11800, 12500, 9900, 7600, 10800, 11200, 12900, 15400]
      MONTHS.forEach((m, i) => {
        const r = 4 + i
        put(sh, `A${r}`, m)
        put(sh, `B${r}`, 10000, S.inputEuro)
        put(sh, `C${r}`, sales[i]!, S.inputEuro)
        put(sh, `D${r}`, `=SI(B${r}=0;"";C${r}/B${r})`, S.pct)
      })
      put(sh, 'A16', 'Total', S.label)
      put(sh, 'B16', '=SUMA(B4:B15)', S.euroBold)
      put(sh, 'C16', '=SUMA(C4:C15)', S.euroBold)
      put(sh, 'D16', '=C16/B16', intern({ fmt: '0%', font: { b: true } }))
      widths(sh, [110, 110, 110, 110])
      sh.cf.push({ id: 'cs', ranges: [{ r1: 3, c1: 3, r2: 14, c2: 3 }], rule: { type: 'colorScale', colors: ['#f8696b', '#ffeb84', '#63be7b'], points: [{ type: 'min' }, { type: 'percentile', value: 50 }, { type: 'max' }] } })
      sh.charts.push({
        id: 'c1',
        type: 'line',
        title: 'Ventas frente al objetivo',
        series: [
          { nameRef: 'Ventas!$B$3', cat: 'Ventas!$A$4:$A$15', val: 'Ventas!$B$4:$B$15', color: '#a5a5a5' },
          { nameRef: 'Ventas!$C$3', cat: 'Ventas!$A$4:$A$15', val: 'Ventas!$C$4:$C$15', color: '#4472c4' }
        ],
        legend: 'b',
        anchor: { r: 2, c: 5, dx: 0, dy: 0, w: 480, h: 290 },
        gridlines: true
      })
      // Hoja de notas para que se vea el uso de varias hojas.
      const notes = newSheet(wb.nextSheetId++, 'Notas')
      put(notes, 'A1', 'Notas', S.title)
      put(notes, 'A3', 'Total vendido en el año:')
      put(notes, 'B3', '=Ventas!C16', S.euro)
      notes.colWidths.set(0, 200)
      wb.sheets.push(notes)
      return finish(wb)
    }
  }
]
