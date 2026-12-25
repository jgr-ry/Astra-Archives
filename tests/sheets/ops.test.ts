import { describe, expect, it } from 'vitest'
import { Book } from '../../src/core/sheets/book'
import { newWorkbook, getCell, sheetByName } from '../../src/core/sheets/model'
import * as ops from '../../src/core/sheets/ops'
import { enToEs } from '../../src/core/sheets/formula/parser'
import { readCsv, writeCsv } from '../../src/core/sheets/csv'
import { isError } from '../../src/core/sheets/values'
import { parseA1 } from '../../src/core/sheets/address'

function setup(data: Record<string, string> = {}) {
  const book = new Book(newWorkbook())
  const sid = book.wb.sheets[0]!.id
  book.engine.fullSync()
  const at = (ref: string) => {
    const p = parseA1(ref)!
    return { r: p.row, c: p.col }
  }
  const put = (ref: string, raw: string) =>
    book.edit('Escribir', (tx) => {
      const { r, c } = at(ref)
      ops.setInput(tx, sid, r, c, raw)
    })
  for (const [k, v] of Object.entries(data)) put(k, v)
  const sh = () => book.wb.sheets.find((s) => s.id === sid)!
  const v = (ref: string) => {
    const { r, c } = at(ref)
    const x = getCell(sh(), r, c)?.v ?? null
    return isError(x) ? x.code : x
  }
  const f = (ref: string) => {
    const { r, c } = at(ref)
    const x = getCell(sh(), r, c)?.f
    return x === undefined ? undefined : enToEs(x)
  }
  return { book, sid, put, v, f, sh, at }
}

describe('Edición de hojas: entrada, deshacer y recálculo', () => {
  it('interpreta números, porcentajes, euros, fechas y fórmulas en español', () => {
    const t = setup({ A1: '1.234,5', A2: '15%', A3: '12,50 €', A4: '15/03/2026', A5: '=SUMA(A1;A3)', A6: 'VERDADERO', A7: "'0012" })
    expect(t.v('A1')).toBe(1234.5)
    expect(t.v('A2')).toBe(0.15)
    expect(t.v('A3')).toBe(12.5)
    expect(getCell(t.sh(), 2, 0)?.s?.fmt).toBe('#,##0.00 "€"')
    expect(getCell(t.sh(), 3, 0)?.s?.fmt).toBe('dd/mm/yyyy')
    expect(t.v('A5')).toBe(1247)
    expect(t.f('A5')).toBe('SUMA(A1;A3)')
    expect(t.v('A6')).toBe(true)
    expect(t.v('A7')).toBe('0012')
  })

  it('rechaza fórmulas mal escritas con un mensaje', () => {
    const t = setup()
    expect(() => t.put('A1', '=1+*2')).toThrow(/error en la fórmula/)
    expect(t.v('A1')).toBe(null)
    // Como Excel, se cierran los paréntesis que faltan al final.
    t.put('A2', '=PROMEDIO(1;SUMA(2;3')
    expect(t.v('A2')).toBe(3)
    expect(t.f('A2')).toBe('PROMEDIO(1;SUMA(2;3))')
  })

  it('recalcula lo dependiente y deshace/rehace', () => {
    const t = setup({ A1: '2', A2: '=A1*10' })
    expect(t.v('A2')).toBe(20)
    t.put('A1', '5')
    expect(t.v('A2')).toBe(50)
    t.book.undo()
    expect(t.v('A1')).toBe(2)
    expect(t.v('A2')).toBe(20)
    t.book.redo()
    expect(t.v('A2')).toBe(50)
  })

  it('insertar y eliminar filas ajusta las fórmulas (con #¡REF! si se borra lo referenciado)', () => {
    const t = setup({ A1: '1', A2: '2', A3: '3', B1: '=SUMA(A1:A3)', C1: '=A3' })
    t.book.edit('Insertar', (tx) => ops.insertRows(tx, t.sid, 1, 2))
    expect(t.v('A4')).toBe(2)
    expect(t.f('B1')).toBe('SUMA(A1:A5)')
    expect(t.f('C1')).toBe('A5')
    expect(t.v('B1')).toBe(6)
    t.book.edit('Eliminar', (tx) => ops.deleteRows(tx, t.sid, 4, 1))
    expect(t.f('C1')).toBe('#¡REF!')
    expect(t.v('C1')).toBe('#REF!')
    t.book.undo()
    t.book.undo()
    expect(t.f('B1')).toBe('SUMA(A1:A3)')
    expect(t.v('A2')).toBe(2)
  })

  it('ordena por varias claves (vacías al final) desplazando las fórmulas', () => {
    const t = setup({ A1: 'Nombre', B1: 'Edad', A2: 'Lucía', B2: '30', A3: 'Ana', B3: '25', A4: 'Pedro', B4: '30', A5: 'Zoe', C2: '=B2*2' })
    t.book.edit('Ordenar', (tx) =>
      ops.sortRange(tx, t.sid, { r1: 0, c1: 0, r2: 4, c2: 2 }, [{ col: 1, desc: true }, { col: 0, desc: false }], true)
    )
    expect([t.v('A2'), t.v('A3'), t.v('A4'), t.v('A5')]).toEqual(['Lucía', 'Pedro', 'Ana', 'Zoe'])
    expect(t.f('C2')).toBe('B2*2')
    expect(t.v('C2')).toBe(60)
  })

  it('rellena series de números, fechas, meses y texto con número', () => {
    const t = setup({ A1: '1', A2: '3', B1: 'enero', C1: 'Trimestre 1', D1: '01/01/2026', E1: '=A1*2' })
    t.book.edit('Rellenar', (tx) => ops.fillRange(tx, t.sid, { r1: 0, c1: 0, r2: 1, c2: 0 }, { r1: 0, c1: 0, r2: 4, c2: 0 }))
    expect([t.v('A3'), t.v('A4'), t.v('A5')]).toEqual([5, 7, 9])
    t.book.edit('Rellenar', (tx) => ops.fillRange(tx, t.sid, { r1: 0, c1: 1, r2: 0, c2: 4 }, { r1: 0, c1: 1, r2: 2, c2: 4 }))
    expect(t.v('B3')).toBe('marzo')
    expect(t.v('C2')).toBe('Trimestre 2')
    expect((t.v('D3') as number) - (t.v('D1') as number)).toBe(2)
    expect(t.f('E3')).toBe('A3*2')
    expect(t.v('E3')).toBe(10)
  })

  it('copiar y pegar desplaza referencias relativas; cortar mueve y actualiza quien apunta', () => {
    const t = setup({ A1: '1', A2: '2', B1: '=A1+$A$2', D1: '=B1' })
    const clip = ops.copyClip(t.book.wb, t.sid, { r1: 0, c1: 1, r2: 0, c2: 1 })
    t.book.edit('Pegar', (tx) => ops.paste(tx, t.sid, { r: 1, c: 1 }, clip))
    expect(t.f('B2')).toBe('A2+$A$2')
    expect(t.v('B2')).toBe(4)
    const cut = ops.copyClip(t.book.wb, t.sid, { r1: 0, c1: 1, r2: 0, c2: 1 }, true)
    t.book.edit('Mover', (tx) => ops.paste(tx, t.sid, { r: 5, c: 5 }, cut))
    expect(t.v('B1')).toBe(null)
    expect(t.f('F6')).toBe('A1+$A$2')
    expect(t.f('D1')).toBe('F6')
    expect(t.v('D1')).toBe(3)
  })

  it('pegar valores y transponer', () => {
    const t = setup({ A1: '1', B1: '2', C1: '=A1+B1' })
    const clip = ops.copyClip(t.book.wb, t.sid, { r1: 0, c1: 0, r2: 0, c2: 2 })
    t.book.edit('Pegar', (tx) => ops.paste(tx, t.sid, { r: 2, c: 0 }, clip, 'transpose'))
    expect([t.v('A3'), t.v('A4')]).toEqual([1, 2])
    t.book.edit('Pegar', (tx) => ops.paste(tx, t.sid, { r: 2, c: 3 }, clip, 'values'))
    expect(t.v('F3')).toBe(3)
    expect(t.f('F3')).toBeUndefined()
  })

  it('renombrar o eliminar hojas actualiza las fórmulas', () => {
    const t = setup()
    let other = 0
    t.book.edit('Hoja', (tx) => {
      other = ops.addSheet(tx, 'Datos').id
      ops.setInput(tx, other, 0, 0, '7')
      ops.setInput(tx, t.sid, 0, 0, '=Datos!A1*2')
    })
    expect(t.v('A1')).toBe(14)
    t.book.edit('Renombrar', (tx) => ops.renameSheet(tx, other, 'Precios 2026'))
    expect(t.f('A1')).toBe("'Precios 2026'!A1*2")
    expect(t.v('A1')).toBe(14)
    expect(() => t.book.edit('Renombrar', (tx) => ops.renameSheet(tx, other, 'Hoja1'))).toThrow(/Ya hay una hoja/)
    t.book.edit('Eliminar', (tx) => ops.deleteSheet(tx, other))
    expect(t.v('A1')).toBe('#REF!')
    t.book.undo()
    expect(sheetByName(t.book.wb, 'Precios 2026')).toBeTruthy()
    expect(t.v('A1')).toBe(14)
  })

  it('filtro automático oculta filas y se puede quitar', () => {
    const t = setup({ A1: 'Ciudad', A2: 'Madrid', A3: 'Sevilla', A4: 'Madrid', A5: '' })
    t.book.edit('Filtro', (tx) => ops.setAutoFilter(tx, t.sid, { r1: 0, c1: 0, r2: 4, c2: 0 }))
    expect(ops.filterValues(t.sh(), 0)).toEqual({ values: ['Madrid', 'Sevilla'], blanks: true })
    t.book.edit('Filtrar', (tx) => ops.setFilterColumn(tx, t.sid, 0, { values: ['Madrid'] }))
    expect([...t.sh().filteredRows].sort()).toEqual([2, 4])
    t.book.undo()
    expect(t.sh().filteredRows.size).toBe(0)
  })

  it('las tablas filtran desde su encabezado', () => {
    const t = setup({ A1: 'Fruta', B1: 'Kilos', A2: 'Pera', B2: '2', A3: 'Uva', B3: '5', A4: 'Pera', B4: '1' })
    t.book.edit('Tabla', (tx) => ops.createTable(tx, t.sid, { r1: 0, c1: 0, r2: 3, c2: 1 }, true))
    expect(ops.filterTargetAt(t.sh(), 0, 1)?.table).toBe('Tabla1')
    t.book.edit('Filtrar', (tx) => ops.setFilterColumn(tx, t.sid, 0, { values: ['Pera'] }, 0))
    expect([...t.sh().filteredRows]).toEqual([2])
    expect(() => t.book.edit('Filtro', (tx) => ops.setAutoFilter(tx, t.sid, { r1: 0, c1: 0, r2: 3, c2: 1 }))).toThrow(/propio filtro/)
    t.book.undo()
    expect(t.sh().filteredRows.size).toBe(0)
  })

  it('combinar conserva el valor de arriba a la izquierda', () => {
    const t = setup({ A1: '', B1: 'Hola', A2: 'x' })
    t.book.edit('Combinar', (tx) => ops.mergeCells(tx, t.sid, { r1: 0, c1: 0, r2: 1, c2: 1 }))
    expect(t.v('A1')).toBe('Hola')
    expect(t.v('B1')).toBe(null)
    expect(t.sh().merges).toEqual([{ r1: 0, c1: 0, r2: 1, c2: 1 }])
  })

  it('tablas con fila de totales y referencias estructuradas', () => {
    const t = setup({ A1: 'Producto', B1: 'Precio', A2: 'A', B2: '3', A3: 'B', B3: '4' })
    t.book.edit('Tabla', (tx) => ops.createTable(tx, t.sid, { r1: 0, c1: 0, r2: 2, c2: 1 }, true))
    t.book.edit('Totales', (tx) => ops.updateTable(tx, t.sid, 'Tabla1', { totalsRow: true }))
    expect(t.v('B4')).toBe(7)
    t.put('D1', '=SUMA(Tabla1[Precio])')
    expect(t.v('D1')).toBe(7)
    t.book.edit('Renombrar', (tx) => ops.updateTable(tx, t.sid, 'Tabla1', { name: 'Precios' }))
    expect(t.f('D1')).toBe('SUMA(Precios[Precio])')
    expect(t.v('D1')).toBe(7)
  })

  it('buscar y reemplazar', () => {
    const t = setup({ A1: 'Madrid centro', A2: 'madrid', B1: '=A1' })
    const hits = ops.findCells(t.book.wb, { text: 'madrid', matchCase: false, wholeCell: false, inFormulas: false }, enToEs)
    expect(hits.length).toBe(3)
    const n = t.book.edit('Reemplazar', (tx) => ops.replaceInCells(tx, hits, { text: 'madrid', matchCase: false, wholeCell: false, inFormulas: false }, 'Toledo'))
    expect(n).toBe(2)
    expect(t.v('A1')).toBe('Toledo centro')
    expect(t.v('B1')).toBe('Toledo centro')
  })

  it('gráfico a partir de un área con encabezados', () => {
    const t = setup({ A1: 'Mes', B1: 'Ventas', C1: 'Gastos', A2: 'Enero', B2: '10', C2: '5', A3: 'Febrero', B3: '20', C3: '8' })
    const c = ops.chartFromRange(t.sh(), { r1: 0, c1: 0, r2: 2, c2: 2 }, 'column')
    expect(c.series).toEqual([
      { nameRef: 'Hoja1!$B$1', cat: 'Hoja1!$A$2:$A$3', val: 'Hoja1!$B$2:$B$3' },
      { nameRef: 'Hoja1!$C$1', cat: 'Hoja1!$A$2:$A$3', val: 'Hoja1!$C$2:$C$3' }
    ])
  })
})

describe('CSV', () => {
  it('detecta «;» con coma decimal y lo conserva al guardar', () => {
    const src = 'Nombre;Importe\r\nAna;12,5\r\n"Pérez; Juan";1.000\r\n'
    const { wb, dialect } = readCsv(new TextEncoder().encode(src))
    expect(dialect).toMatchObject({ sep: ';', decimal: ',', eol: '\r\n' })
    expect(getCell(wb.sheets[0]!, 1, 1)?.v).toBe(12.5)
    expect(getCell(wb.sheets[0]!, 2, 0)?.v).toBe('Pérez; Juan')
    expect(getCell(wb.sheets[0]!, 2, 1)?.v).toBe(1000)
    expect(new TextDecoder().decode(writeCsv(wb, 0, dialect))).toBe('Nombre;Importe\r\nAna;12,5\r\n"Pérez; Juan";1.000\r\n')
  })

  it('detecta «,» con punto decimal', () => {
    const { wb, dialect } = readCsv(new TextEncoder().encode('a,b\n1.5,2\n'))
    expect(dialect).toMatchObject({ sep: ',', decimal: '.' })
    expect(getCell(wb.sheets[0]!, 1, 0)?.v).toBe(1.5)
    expect(new TextDecoder().decode(writeCsv(wb, 0, dialect))).toBe('a,b\n1.5,2\n')
  })
})
