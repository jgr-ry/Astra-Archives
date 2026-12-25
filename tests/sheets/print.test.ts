import { describe, expect, it } from 'vitest'
import { Book } from '@core/sheets/book'
import { intern, newWorkbook, setCellRaw } from '@core/sheets/model'
import { printableWorkbook } from '../../src/renderer/src/modules/sheets/print'

describe('Imprimir y exportar a PDF una hoja', () => {
  it('una celda con otra fuente conserva la negrita, el tamaño, la alineación y los bordes', () => {
    const wb = newWorkbook()
    setCellRaw(wb.sheets[0]!, 0, 0, { v: 'Total', s: intern({ font: { name: 'Arial', size: 20, b: true }, h: 'center', border: { b: { style: 'thin', color: '#808080' } } }) })
    const cell = /<td style="([^"]*)">Total<\/td>/.exec(printableWorkbook(new Book(wb)))
    const css = cell?.[1]?.replace(/&quot;/g, '"')
    expect(css).toContain('font-family:"Arial"')
    for (const rule of ['font-size:20pt', 'font-weight:700', 'text-align:center', 'border-bottom:1px solid #808080']) expect(css).toContain(rule)
  })
})
