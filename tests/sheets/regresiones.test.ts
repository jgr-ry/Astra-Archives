import { describe, expect, it } from 'vitest'
import { Book } from '../../src/core/sheets/book'
import JSZip from 'jszip'
import ExcelJS from 'exceljs'
import { editText, formatValue } from '../../src/core/sheets/format'
import { readXlsx } from '../../src/core/sheets/xlsx-read'
import { writeXlsx } from '../../src/core/sheets/xlsx-write'
import { getCell, newWorkbook, setCellRaw } from '../../src/core/sheets/model'
import { readCsv, writeCsv } from '../../src/core/sheets/csv'
import * as ops from '../../src/core/sheets/ops'
import { parseA1 } from '../../src/core/sheets/address'
import { isError } from '../../src/core/sheets/values'
import { calc } from './util'

/** Errores encontrados usando la hoja como un usuario de Excel; cada prueba evita que vuelvan. */

function setup(data: Record<string, string> = {}) {
  const book = new Book(newWorkbook())
  const sid = book.wb.sheets[0]!.id
  book.engine.fullSync()
  const at = (ref: string) => {
    const p = parseA1(ref)!
    return { r: p.row, c: p.col }
  }
  const put = (ref: string, raw: string) => book.edit('Escribir', (tx) => ops.setInput(tx, sid, at(ref).r, at(ref).c, raw))
  for (const [k, v] of Object.entries(data)) put(k, v)
  const sh = () => book.wb.sheets.find((s) => s.id === sid)!
  const v = (ref: string) => {
    const x = getCell(sh(), at(ref).r, at(ref).c)?.v ?? null
    return isError(x) ? x.code : x
  }
  return { book, sid, put, v, sh }
}

describe('REDONDEAR con números muy pequeños o muy grandes', () => {
  // Antes daban #¡NUM!: el número en notación científica («1.5e-7») no admitía otro exponente.
  it.each([
    ['REDONDEAR(0,00000015;8)', 0.00000015],
    ['REDONDEAR(0,0000001;2)', 0],
    ['REDONDEAR(-0,00000015;7)', -0.0000002],
    ['REDONDEAR(1E+22;-21)', 1e22],
    ['REDONDEAR(123456789012345678;-3)', 123456789012346000],
    ['REDONDEAR(5;400)', 5],
    ['REDONDEAR(5;-400)', 0],
    ['REDONDEAR.MAS(0,00000011;7)', 0.0000002],
    ['REDONDEAR.MENOS(0,00000019;7)', 0.0000001],
    ['TRUNCAR(1,23E-7;8)', 0.00000012],
    ['REDONDEAR(2,675;2)', 2.68]
  ])('%s = %s', (f, want) => expect(calc(f)).toBe(want))
})

describe('comparaciones con 15 cifras significativas, como Excel', () => {
  it.each([
    ['0,1+0,2=0,3', true],
    ['0,1+0,2<>0,3', false],
    ['0,1+0,2<=0,3', true],
    ['0,1+0,2>0,3', false],
    ['1=1,0000000000001', false],
    ['SI(A1*3=0,3;"cuadra";"no")', 'cuadra']
  ])('%s', (f, want) => expect(calc(f, { A1: 0.1 })).toBe(want))

  it('BUSCARV, COINCIDIR y CONTAR.SI encuentran 0,3 aunque venga de 0,1+0,2', () => {
    const data = { A1: '=0,1+0,2', B1: 'ok' }
    expect(calc('BUSCARV(0,3;A1:B1;2;FALSO)', data)).toBe('ok')
    expect(calc('COINCIDIR(0,3;A1:A1;0)', data)).toBe(1)
    expect(calc('CONTAR.SI(A1:A1;0,3)', data)).toBe(1)
    expect(calc('CONTAR.SI(A1:A1;"=0,3")', data)).toBe(1)
  })
})

describe('números unidos a texto con &, CONCATENAR o LARGO', () => {
  // Antes usaban el formato General de una celda estrecha: «1,23457E+12» o «0,3333333333».
  it.each([
    ['A1&""', '1234567890123', { A1: 1234567890123 }],
    ['"Ref: "&A1', 'Ref: 600123456', { A1: 600123456 }],
    ['1/3&""', '0,333333333333333', {}],
    ['LARGO(1/3)', 17, {}],
    ['CONCATENAR(0,1+0,2)', '0,3', {}],
    ['123456789012345&""', '123456789012345', {}],
    ['1234567890123456&""', '1,23456789012346E+15', {}],
    ['0,0001&""', '0,0001', {}],
    ['1E-10&""', '1E-10', {}],
    ['-2,5&""', '-2,5', {}]
  ])('%s = %s', (f, want, data) => expect(calc(f, data as never)).toBe(want))
})

describe('restas que solo dejan error binario dan 0', () => {
  it.each([
    ['0,5-0,4-0,1', 0],
    ['1-0,9-0,1', 0],
    ['(0,1+0,2)-0,3', 0],
    ['100,1-100', 0.09999999999999432],
    ['1E-20-0', 1e-20]
  ])('%s = %s', (f, want) => expect(calc(f)).toBe(want))

  it('un saldo cuadrado no muestra -5,68E-14', () => {
    const t = setup({ A1: '100,1', A2: '200,2', A3: '=A1+A2', B1: '150,15', B2: '150,15', B3: '=B1+B2', C3: '=A3-B3' })
    expect(t.v('C3')).toBe(0)
  })
})

describe('editar un número muestra 15 cifras significativas', () => {
  it('0,1+0,2 pegado como valor se edita como 0,3', () => {
    expect(editText(0.1 + 0.2)).toBe('0,3')
    expect(editText(1 / 3)).toBe('0,333333333333333')
    expect(editText(1234.5)).toBe('1234,5')
    expect(editText(-1e-20)).toBe('-1E-20')
  })
})

describe('SUBTOTALES no cuenta las filas filtradas', () => {
  it('un filtro cambia el resultado de SUBTOTALES(9) y de SUBTOTALES(109)', () => {
    const t = setup({ A1: 'Ciudad', B1: 'Ventas', A2: 'Madrid', B2: '10', A3: 'Sevilla', B3: '20', A4: 'Madrid', B4: '30', D1: '=SUBTOTALES(9;B2:B4)', D2: '=SUBTOTALES(109;B2:B4)', D3: '=SUMA(B2:B4)', D4: '=D1*2' })
    expect([t.v('D1'), t.v('D2'), t.v('D3')]).toEqual([60, 60, 60])
    t.book.edit('Filtro', (tx) => ops.setAutoFilter(tx, t.sid, { r1: 0, c1: 0, r2: 3, c2: 1 }))
    t.book.edit('Filtrar', (tx) => ops.setFilterColumn(tx, t.sid, 0, { values: ['Madrid'] }))
    expect([t.v('D1'), t.v('D2'), t.v('D3'), t.v('D4')]).toEqual([40, 40, 60, 80])
    t.book.undo()
    expect([t.v('D1'), t.v('D2'), t.v('D4')]).toEqual([60, 60, 120])
  })

  it('las filas ocultas a mano solo las ignoran los códigos 101-111', () => {
    const t = setup({ B2: '10', B3: '20', B4: '30', D1: '=SUBTOTALES(9;B2:B4)', D2: '=SUBTOTALES(109;B2:B4)', D3: '=SUBTOTALES(102;B2:B4)' })
    t.book.edit('Ocultar', (tx) => ops.setHidden(tx, t.sid, 'row', 2, 2, true))
    expect([t.v('D1'), t.v('D2'), t.v('D3')]).toEqual([60, 40, 2])
    t.book.edit('Mostrar', (tx) => ops.setHidden(tx, t.sid, 'row', 2, 2, false))
    expect([t.v('D1'), t.v('D2'), t.v('D3')]).toEqual([60, 60, 3])
  })

  it('la fila de totales de una tabla suma solo lo que se ve al filtrar', () => {
    const t = setup({ A1: 'Fruta', B1: 'Kilos', A2: 'Pera', B2: '2', A3: 'Uva', B3: '5', A4: 'Pera', B4: '1' })
    t.book.edit('Tabla', (tx) => ops.createTable(tx, t.sid, { r1: 0, c1: 0, r2: 3, c2: 1 }, true))
    t.book.edit('Totales', (tx) => ops.updateTable(tx, t.sid, 'Tabla1', { totalsRow: true }))
    expect(t.v('B5')).toBe(8)
    t.book.edit('Filtrar', (tx) => ops.setFilterColumn(tx, t.sid, 0, { values: ['Pera'] }, 0))
    expect(t.v('B5')).toBe(3)
  })
})

describe('filtro personalizado con números y fechas en español', () => {
  it('«mayor que 01/03/2026» compara fechas, no textos', () => {
    const t = setup({ A1: 'Fecha', A2: '15/02/2026', A3: '05/03/2026', A4: '20/12/2025', A5: '01/04/2026' })
    t.book.edit('Filtro', (tx) => ops.setAutoFilter(tx, t.sid, { r1: 0, c1: 0, r2: 4, c2: 0 }))
    t.book.edit('Filtrar', (tx) => ops.setFilterColumn(tx, t.sid, 0, { custom: { and: true, conds: [{ op: 'greaterThan', val: '01/03/2026' }] } }))
    expect([...t.sh().filteredRows].sort()).toEqual([1, 3])
  })

  it('«mayor o igual que 1.234,5» entiende el punto de miles', () => {
    const t = setup({ A1: 'Importe', A2: '1234,5', A3: '999', A4: '20000' })
    t.book.edit('Filtro', (tx) => ops.setAutoFilter(tx, t.sid, { r1: 0, c1: 0, r2: 3, c2: 0 }))
    t.book.edit('Filtrar', (tx) => ops.setFilterColumn(tx, t.sid, 0, { custom: { and: true, conds: [{ op: 'greaterThanOrEqual', val: '1.234,5' }] } }))
    expect([...t.sh().filteredRows]).toEqual([2])
  })
})

describe('horas y duraciones de un XLSX', () => {
  it('una hora sola (12:00) o una duración «[h]:mm» se leen con su número, no como una fecha del año 3799', async () => {
    const w = new ExcelJS.Workbook()
    const ws = w.addWorksheet('Horario')
    const put = (ref: string, v: number, fmt: string) => {
      ws.getCell(ref).value = v
      ws.getCell(ref).numFmt = fmt
    }
    put('A1', 0.5, 'h:mm')
    put('A2', 0.375, 'hh:mm:ss')
    put('A3', 1.5, '[h]:mm')
    put('A4', 46096.75, 'dd/mm/yyyy h:mm')
    put('A5', 46096, 'dd/mm/yyyy')
    ws.getCell('A6').value = { formula: 'SUM(A1:A3)', result: 2.375 } as never
    const wb = await readXlsx(new Uint8Array(await w.xlsx.writeBuffer()))
    const sh = wb.sheets[0]!
    expect([0, 1, 2, 3, 4].map((r) => getCell(sh, r, 0)?.v)).toEqual([0.5, 0.375, 1.5, 46096.75, 46096])
    expect(formatValue(getCell(sh, 2, 0)!.v, getCell(sh, 2, 0)!.s?.fmt).text).toBe('36:00')
    // Y al guardar se escriben los mismos números.
    const back = await readXlsx(await writeXlsx(wb))
    expect([0, 1, 2, 3, 4].map((r) => getCell(back.sheets[0]!, r, 0)?.v)).toEqual([0.5, 0.375, 1.5, 46096.75, 46096])
  })
})

describe('una fórmula recién escrita toma el formato que le daría Excel', () => {
  const fmt = (t: ReturnType<typeof setup>, ref: string) => {
    const p = parseA1(ref)!
    return getCell(t.sh(), p.row, p.col)?.s?.fmt
  }
  it('HOY(), AHORA(), FECHA(), FECHA.MES() y NSHORA() se ven como fecha u hora', () => {
    const t = setup({ A1: '=HOY()', A2: '=AHORA()', A3: '=FECHA(2026;3;5)', A4: '=FECHA.MES(A3;1)', A5: '=NSHORA(9;30;0)', A6: '=FIN.MES(A3;0)' })
    expect(['A1', 'A2', 'A3', 'A4', 'A5', 'A6'].map((r) => fmt(t, r))).toEqual(['dd/mm/yyyy', 'dd/mm/yyyy h:mm', 'dd/mm/yyyy', 'dd/mm/yyyy', 'h:mm', 'dd/mm/yyyy'])
  })
  it('una operación o una suma hereda el formato de la primera celda con formato', () => {
    const t = setup({ A1: '15/03/2026', B1: '12,50 €', B2: '3', C1: '25%', D1: '=A1+30', D2: '=SUMA(B1:B2)', D3: '=B2*B1', D4: '=C1*2', D5: '=SUMAR.SI(B2:B2;">0";B1:B1)' })
    expect(['D1', 'D2', 'D3', 'D4', 'D5'].map((r) => fmt(t, r))).toEqual(['dd/mm/yyyy', '#,##0.00 "€"', '#,##0.00 "€"', '0%', '#,##0.00 "€"'])
  })
  it('las funciones que no conservan las unidades no heredan nada', () => {
    const t = setup({ A1: '15/03/2026', B1: '=AÑO(A1)', B2: '=CONTAR(A1)', B3: '=TEXTO(A1;"dd")', B4: '=A1>0', B5: '=DIAS(A1;A1)' })
    expect(['B1', 'B2', 'B3', 'B4', 'B5'].map((r) => fmt(t, r))).toEqual([undefined, undefined, undefined, undefined, undefined])
  })
  it('no cambia el formato que ya tenía la celda', () => {
    const t = setup({ A1: '15/03/2026' })
    t.book.edit('Formato', (tx) => ops.styleRange(tx, t.sid, [{ r1: 0, c1: 1, r2: 0, c2: 1 }], { fmt: '0.00' }))
    t.put('B1', '=A1+1')
    expect(fmt(t, 'B1')).toBe('0.00')
  })
})

describe('avisos al abrir un XLSX', () => {
  it('dice lo que se perdería al guardar: protección, agrupaciones, pie, texto con varios formatos…', async () => {
    const ex = new ExcelJS.Workbook()
    const ws = ex.addWorksheet('A', { headerFooter: { oddFooter: 'Página &P' } })
    ws.getCell('A1').value = { richText: [{ text: 'a', font: { bold: true } }, { text: 'b' }] }
    ws.getCell('B1').value = 12
    ws.getRow(2).outlineLevel = 1
    ws.getCell('A2').value = 1
    ws.getRow(3).addPageBreak()
    ws.pageSetup.printTitlesColumn = 'A:A'
    await ws.protect('clave', {})
    const wb = await readXlsx(new Uint8Array(await ex.xlsx.writeBuffer()))
    expect(wb.unsupported.sort()).toEqual([
      'agrupaciones de filas o columnas',
      'columnas que se repiten al imprimir',
      'encabezados y pies de página',
      'protección de hojas o del libro',
      'saltos de página manuales',
      'texto con varios formatos en una misma celda'
    ])
  })
  it('un filtro puesto con criterios avisa; sin criterios, no', async () => {
    const ex = new ExcelJS.Workbook()
    const ws = ex.addWorksheet('A')
    ws.addRow(['x'])
    ws.addRow([1])
    ws.autoFilter = 'A1:A2'
    const plain = new Uint8Array(await ex.xlsx.writeBuffer())
    expect((await readXlsx(plain)).unsupported).toEqual([])
    const zip = await JSZip.loadAsync(plain)
    const f = 'xl/worksheets/sheet1.xml'
    const xml = await zip.file(f)!.async('string')
    zip.file(f, xml.replace(/<autoFilter ref="A1:A2"\/>/, '<autoFilter ref="A1:A2"><filterColumn colId="0"><filters><filter val="1"/></filters></filterColumn></autoFilter>'))
    expect((await readXlsx(await zip.generateAsync({ type: 'uint8array' }))).unsupported).toEqual(['criterios de los filtros (las filas ocultas siguen ocultas)'])
  })
})

describe('CSV', () => {
  const roundTrip = (src: string) => {
    const { wb, dialect } = readCsv(new TextEncoder().encode(src))
    return { wb, text: new TextDecoder().decode(writeCsv(wb, 0, dialect)) }
  }
  it('las fechas, horas y porcentajes se guardan como se ven, no como su número de serie', () => {
    const { text } = roundTrip('Fecha;Hora;Parte;Importe\r\n01/02/2026;8:30;15%;1.234,50\r\n15/02/2026;17:05;12,5%;-3,5\r\n')
    expect(text).toBe('Fecha;Hora;Parte;Importe\r\n01/02/2026;8:30;15%;1.234,50\r\n15/02/2026;17:05;12,5%;-3,5\r\n')
  })
  it('un resultado con error binario se guarda con 15 cifras', () => {
    const { wb, dialect } = readCsv(new TextEncoder().encode('a;b\r\n1;2\r\n'))
    setCellRaw(wb.sheets[0]!, 1, 1, { v: 0.1 + 0.2 })
    expect(new TextDecoder().decode(writeCsv(wb, 0, dialect))).toBe('a;b\r\n1;0,3\r\n')
  })
  it('lo que no se ha tocado se guarda tal y como estaba', () => {
    const es = 'CP;Teléfono;Talla;Cuenta;Alta;Ref;Total\r\n08001;034666111222;10-12;12345678901234567890;2026-12-25;1E5;1,50\r\n'
    expect(roundTrip(es).text).toBe(es)
    const en = "zip,active,code,when\n00501,TRUE,'x,1/2/2026\n"
    expect(roundTrip(en).text).toBe(en)
    // La marca UTF-8 del principio, que Excel necesita para leer bien las tildes.
    const { wb, dialect } = readCsv(new TextEncoder().encode('\ufeffaño;b\r\n1;2\r\n'))
    expect([...writeCsv(wb, 0, dialect).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
  })
  it('al cambiar una celda solo cambia esa', () => {
    const { wb, dialect } = readCsv(new TextEncoder().encode('CP;Total\r\n08001;1,50\r\n08002;2,50\r\n'))
    const cell = getCell(wb.sheets[0]!, 1, 1)!
    setCellRaw(wb.sheets[0]!, 1, 1, { ...cell, v: 3 })
    expect(new TextDecoder().decode(writeCsv(wb, 0, dialect))).toBe('CP;Total\r\n08001;3\r\n08002;2,50\r\n')
    // Con otro formato, la fecha se guarda como se ve.
    const d = readCsv(new TextEncoder().encode('a;b\r\n1;2026-12-25\r\n'))
    const date = getCell(d.wb.sheets[0]!, 1, 1)!
    setCellRaw(d.wb.sheets[0]!, 1, 1, { ...date, s: { fmt: 'dd/mm/yy' } })
    expect(new TextDecoder().decode(writeCsv(d.wb, 0, d.dialect))).toBe('a;b\r\n1;25/12/26\r\n')
  })
  it('un CSV de Excel en Windows-1252 se guarda con la misma codificación', () => {
    const bytes = new Uint8Array([...'Ciudad;Precio\r\nLogro\xf1o;5 \x80\r\n'].map((c) => c.charCodeAt(0)))
    const { wb, dialect } = readCsv(bytes)
    expect(getCell(wb.sheets[0]!, 1, 0)?.v).toBe('Logroño')
    expect([...writeCsv(wb, 0, dialect)]).toEqual([...bytes])
    // Algo que no cabe en esa codificación: UTF-8 con marca, para que Excel lo lea bien.
    setCellRaw(wb.sheets[0]!, 1, 0, { v: 'Ōsaka' })
    expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(writeCsv(wb, 0, dialect))).toBe('\ufeffCiudad;Precio\r\nŌsaka;5 €\r\n')
  })
  it('un CSV en inglés con comas de miles lee números, no textos', () => {
    const { wb } = roundTrip('Item,Amount\nA,"1,234.50"\nB,"-12,000"\n')
    expect(getCell(wb.sheets[0]!, 1, 1)?.v).toBe(1234.5)
    expect(getCell(wb.sheets[0]!, 2, 1)?.v).toBe(-12000)
  })
})

describe('validación de datos', () => {
  it('un valor rechazado no vuelve con Rehacer', () => {
    const t = setup({ A1: 'Sí' })
    t.put('A1', 'Quizá')
    t.book.rollback()
    expect(t.v('A1')).toBe('Sí')
    expect(t.book.canRedo()).toBe(false)
    expect(t.book.redo()).toBe(null)
    expect(t.v('A1')).toBe('Sí')
  })
})

describe('controlador de relleno', () => {
  it('conserva los ceros a la izquierda de «Producto 001»', () => {
    const t = setup({ A1: 'Producto 001', B1: 'Pedido 09', C1: 'T1' })
    t.book.edit('Rellenar', (tx) => ops.fillRange(tx, t.sid, { r1: 0, c1: 0, r2: 0, c2: 2 }, { r1: 0, c1: 0, r2: 2, c2: 2 }))
    expect([t.v('A2'), t.v('A3'), t.v('B2'), t.v('B3'), t.v('C3')]).toEqual(['Producto 002', 'Producto 003', 'Pedido 10', 'Pedido 11', 'T3'])
  })
})
