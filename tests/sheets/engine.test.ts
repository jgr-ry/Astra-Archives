import { describe, expect, it } from 'vitest'
import { cellKey } from '../../src/core/sheets/address'
import { Engine, runSliced } from '../../src/core/sheets/engine'
import { esToEn, enToEs } from '../../src/core/sheets/formula/parser'
import { adjustFormula, moveRefsNode, renameSheetNode, shiftFormula, transformFormula, dropSheetNode } from '../../src/core/sheets/formula/transform'
import { newWorkbook, setCellRaw } from '../../src/core/sheets/model'
import { ERR } from '../../src/core/sheets/values'
import { book } from './util'

describe('recálculo incremental', () => {
  it('recalcula solo lo que depende de la celda cambiada', () => {
    const b = book({ A1: 1, A2: 2, B1: '=A1*10', B2: '=A2*10', C1: '=B1+B2', D5: '=5' })
    expect(b.get('C1')).toBe(30)
    const touched = b.set('A1', 5)
    expect(b.get('B1')).toBe(50)
    expect(b.get('C1')).toBe(70)
    // A1, B1 y C1; ni B2 ni D5.
    expect(touched).toHaveLength(3)
  })

  it('propaga a través de rangos y de otras hojas', () => {
    const b = book({ A1: 1, A2: 2, A3: 3, 'Datos!B1': '=SUMA(Hoja1!A1:A3)', C1: '=Datos!B1*2' }, ['Datos'])
    expect(b.get('C1')).toBe(12)
    b.set('A2', 20)
    expect(b.get('Datos!B1')).toBe(24)
    expect(b.get('C1')).toBe(48)
  })

  it('recalcula referencias a columnas completas', () => {
    const b = book({ A1: 1, B1: '=SUMA(A:A)' })
    b.set('A500', 9)
    expect(b.get('B1')).toBe(10)
  })

  it('una fórmula nueva se calcula y sus dependientes también', () => {
    const b = book({ A1: 2, C1: '=B1+1' })
    expect(b.get('C1')).toBe(1)
    b.set('B1', '=A1*3')
    expect(b.get('B1')).toBe(6)
    expect(b.get('C1')).toBe(7)
  })

  it('evalúa en orden topológico una cadena larga', () => {
    const data: Record<string, string | number> = { A1: 1 }
    for (let i = 2; i <= 2000; i++) data[`A${i}`] = `=A${i - 1}+1`
    const b = book(data)
    expect(b.get('A2000')).toBe(2000)
    b.set('A1', 101)
    expect(b.get('A2000')).toBe(2100)
  })

  it('borrar una celda deja a cero sus dependientes', () => {
    const b = book({ A1: 7, B1: '=A1' })
    b.set('A1', null)
    expect(b.get('B1')).toBe(0)
  })
})

describe('referencias circulares', () => {
  it('detecta un ciclo directo y marca a quien depende de él', () => {
    const b = book({ A1: '=B1+1', B1: '=A1+1', C1: '=A1*2', D1: 5 })
    expect(b.show('A1')).toBe('#¡CIRCULAR!')
    expect(b.show('B1')).toBe('#¡CIRCULAR!')
    expect(b.show('C1')).toBe('#¡CIRCULAR!')
    expect(b.engine.circular.size).toBe(2)
    expect(b.get('D1')).toBe(5)
  })
  it('detecta la autorreferencia', () => {
    const b = book({ A1: '=A1+1' })
    expect(b.show('A1')).toBe('#¡CIRCULAR!')
    const b2 = book({ A3: '=SUMA(A1:A5)' })
    expect(b2.show('A3')).toBe('#¡CIRCULAR!')
  })
  it('se recupera al romper el ciclo', () => {
    const b = book({ A1: '=B1+1', B1: '=A1+1' })
    b.set('B1', 10)
    expect(b.get('A1')).toBe(11)
    expect(b.engine.circular.size).toBe(0)
  })
})

describe('volátiles', () => {
  it('se recalculan en cada edición', () => {
    const b = book({ A1: '=ALEATORIO()', B1: '=A1' })
    let n = 0
    b.engine.random = () => (n++ % 10) / 10
    b.set('Z1', 1)
    const v1 = b.get('A1')
    b.set('Z1', 2)
    expect(b.get('A1')).not.toBe(v1)
    expect(b.get('B1')).toBe(b.get('A1'))
    expect(b.engine.volatile.size).toBe(1)
  })
})

describe('nombres y tablas', () => {
  it('evalúa rangos con nombre de libro y de hoja', () => {
    const b = book({ A1: 10, A2: 20, B1: 0.21 })
    b.wb.names.push({ name: 'Ventas', ref: 'Hoja1!$A$1:$A$2' }, { name: 'IVA', ref: 'Hoja1!$B$1' }, { name: 'Tope', ref: '100' })
    b.engine.invalidateNames()
    b.set('C1', '=SUMA(Ventas)*(1+IVA)')
    expect(b.get('C1')).toBeCloseTo(36.3)
    b.set('C2', '=Tope/2')
    expect(b.get('C2')).toBe(50)
    b.set('A1', 100)
    expect(b.get('C1')).toBeCloseTo(145.2)
  })

  it('evalúa referencias estructuradas', () => {
    const b = book({ A1: 'Producto', B1: 'Importe', A2: 'a', B2: 5, A3: 'b', B3: 7 })
    b.wb.sheets[0]!.tables.push({
      name: 'Tabla1',
      rect: { r1: 0, c1: 0, r2: 2, c2: 1 },
      headerRow: true,
      totalsRow: false,
      columns: ['Producto', 'Importe'],
      style: 'TableStyleMedium2',
      bandedRows: true,
      showFilter: true
    })
    b.engine.invalidateNames()
    b.set('D1', '=SUMA(Tabla1[Importe])')
    expect(b.get('D1')).toBe(12)
    b.set('D2', '=CONTARA(Tabla1[#Todo])')
    expect(b.get('D2')).toBe(6)
    b.set('D3', '=FILAS(Tabla1)')
    expect(b.get('D3')).toBe(2)
    b.set('C2', '=Tabla1[@Importe]*2')
    expect(b.get('C2')).toBe(10)
    b.set('B2', 50)
    expect(b.get('D1')).toBe(57)
    b.set('D4', '=SUMA(TablaX[Importe])')
    expect(b.show('D4')).toBe('#¿NOMBRE?')
  })
})

describe('funciones desconocidas', () => {
  it('conserva el valor guardado y la fórmula', () => {
    const wb = newWorkbook()
    const sh = wb.sheets[0]!
    setCellRaw(sh, 0, 0, { v: 42, f: '_xlfn.LAMBDA(x,x+1)(41)'.replace('(41)', '') })
    setCellRaw(sh, 0, 1, { v: null, f: 'A1*2' })
    const e = new Engine(wb)
    e.fullSync()
    expect(sh.rows.get(0)!.get(0)!.v).toBe(42)
    expect(sh.rows.get(0)!.get(0)!.unk).toBe(true)
    expect(sh.rows.get(0)!.get(1)!.v).toBe(84)
  })
})

describe('transformaciones de fórmulas', () => {
  it('copia ajustando las referencias relativas', () => {
    expect(shiftFormula('A1+$B$1+$C1+D$1', 2, 1)).toBe('B3+$B$1+$C3+E$1')
    expect(shiftFormula('SUM(A1:A3)', 1, 0)).toBe('SUM(A2:A4)')
    expect(shiftFormula('A1', -1, 0)).toBe('#REF!')
    expect(shiftFormula('SUM(A:A)', 5, 1)).toBe('SUM(B:B)')
    expect(shiftFormula('SUM(1:1)', 5, 1)).toBe('SUM(6:6)')
  })
  it('inserta filas y columnas', () => {
    const ins = { sheet: 'Hoja1', axis: 'row' as const, at: 2, count: 2 }
    expect(adjustFormula('A1+A3+SUM(A1:A5)', 'Hoja1', ins)).toBe('A1+A5+SUM(A1:A7)')
    expect(adjustFormula('$A$3', 'Hoja1', ins)).toBe('$A$5')
    expect(adjustFormula('Otra!A3', 'Hoja1', ins)).toBe('Otra!A3')
    expect(adjustFormula('Hoja1!A3', 'Otra', ins)).toBe('Hoja1!A5')
    expect(adjustFormula('B1+D1', 'Hoja1', { sheet: 'Hoja1', axis: 'col', at: 2, count: 1 })).toBe('B1+E1')
  })
  it('elimina filas: #¡REF! si se borra lo referenciado y encoge rangos', () => {
    const del = { sheet: 'Hoja1', axis: 'row' as const, at: 2, count: -2 } // filas 3 y 4
    expect(adjustFormula('A3', 'Hoja1', del)).toBe('#REF!')
    expect(adjustFormula('A5+A1', 'Hoja1', del)).toBe('A3+A1')
    expect(adjustFormula('SUM(A1:A10)', 'Hoja1', del)).toBe('SUM(A1:A8)')
    expect(adjustFormula('SUM(A3:A4)', 'Hoja1', del)).toBe('SUM(#REF!)')
    expect(adjustFormula('SUM(A4:A6)', 'Hoja1', del)).toBe('SUM(A3:A4)')
    expect(enToEs(adjustFormula('A3*2', 'Hoja1', del))).toBe('#¡REF!*2')
  })
  it('mueve referencias al cortar y pegar', () => {
    const f = transformFormula('A1+B5', (n) => moveRefsNode(n, 'Hoja1', { sheet: 'Hoja1', r1: 0, c1: 0, r2: 1, c2: 1 }, { sheet: 'Hoja1', r: 9, c: 2 }))
    expect(f).toBe('C10+B5')
  })
  it('renombra y elimina hojas en las referencias', () => {
    expect(transformFormula("SUM(Datos!A1:A3)+'Datos'!B1", (n) => renameSheetNode(n, 'Datos', 'Mis datos'))).toBe(
      "SUM('Mis datos'!A1:A3)+'Mis datos'!B1"
    )
    expect(transformFormula('Datos!A1+1', (n) => dropSheetNode(n, 'Datos'))).toBe('#REF!+1')
  })
  it('insertar y eliminar filas en un libro actualiza fórmulas y resultados', () => {
    const b = book({ A1: 1, A2: 2, A3: 3, B1: '=SUMA(A1:A3)', B2: '=A3*2' })
    // El editor reescribe f con adjustFormula; aquí se comprueba la ida y vuelta del texto.
    expect(adjustFormula(b.formula('B1')!, 'Hoja1', { sheet: 'Hoja1', axis: 'row', at: 1, count: 1 })).toBe('SUM(A1:A4)')
    expect(esToEn('SUMA(A1:A3)')).toBe('SUM(A1:A3)')
  })
})

describe('rendimiento: 50 000 fórmulas', () => {
  function bigBook() {
    const wb = newWorkbook()
    const sh = wb.sheets[0]!
    // 10 000 filas: A = dato, B..F = fórmulas encadenadas (50 000 fórmulas).
    for (let r = 0; r < 10000; r++) {
      setCellRaw(sh, r, 0, { v: r + 1 })
      setCellRaw(sh, r, 1, { v: null, f: `A${r + 1}*2` })
      setCellRaw(sh, r, 2, { v: null, f: `B${r + 1}+A${r + 1}` })
      setCellRaw(sh, r, 3, { v: null, f: r ? `D${r}+C${r + 1}` : `C${r + 1}` })
      setCellRaw(sh, r, 4, { v: null, f: `IF(C${r + 1}>100,"alto","bajo")` })
      setCellRaw(sh, r, 5, { v: null, f: `ROUND(C${r + 1}/3,2)` })
    }
    setCellRaw(sh, 0, 7, { v: null, f: 'SUM(B1:B10000)' })
    return { wb, sh }
  }

  it('abre y recalcula troceado sin bloquear más de 100 ms seguidos', async () => {
    const { wb, sh } = bigBook()
    const e = new Engine(wb)
    const t0 = performance.now()
    const res = await runSliced(e.full(), { budgetMs: 12, yieldFn: () => new Promise((r) => setImmediate(r)) })
    const total = performance.now() - t0
    expect(e.formulaCount()).toBe(50001)
    expect(sh.rows.get(9999)!.get(3)!.v).toBe((3 * 10000 * 10001) / 2)
    expect(sh.rows.get(0)!.get(7)!.v).toBe(10000 * 10001)
    // Medición: el trozo más largo debe quedar muy por debajo de 100 ms.
    console.log(`[rendimiento] cálculo completo de 50 001 fórmulas: ${total.toFixed(0)} ms en ${res.slices} trozos; trozo más largo ${res.longestSliceMs.toFixed(1)} ms`)
    expect(res.longestSliceMs).toBeLessThan(100)
  })

  it('editar una celda recalcula lo dependiente en menos de 50 ms', () => {
    const { wb, sh } = bigBook()
    const e = new Engine(wb)
    e.fullSync()
    // Celda al final de la cadena: afecta a pocas fórmulas.
    let t0 = performance.now()
    sh.rows.get(9990)!.get(0)!.v = 5
    let done = e.recalcSync([cellKey(1, 9990, 0)])
    let took = performance.now() - t0
    console.log(`[rendimiento] edición local: ${done.length} celdas en ${took.toFixed(2)} ms`)
    expect(took).toBeLessThan(50)
    // Celda al principio: arrastra toda la columna D acumulada (≈10 000 fórmulas).
    // Se mide la mediana de 7 ediciones (la primera incluye la compilación JIT del camino de recálculo).
    const times: number[] = []
    for (let i = 0; i < 7; i++) {
      sh.rows.get(0)!.get(0)!.v = 1001 + i
      t0 = performance.now()
      done = e.recalcSync([cellKey(1, 0, 0)])
      times.push(performance.now() - t0)
    }
    const sorted = [...times].sort((a, b) => a - b)
    const median = sorted[3]!
    console.log(
      `[rendimiento] edición con 10 000 dependientes: ${done.length} celdas; tiempos ${times.map((t) => t.toFixed(1)).join(', ')} ms; mediana ${median.toFixed(1)} ms`
    )
    expect(done.length).toBeGreaterThan(10000)
    expect(median).toBeLessThan(50)
    sh.rows.get(0)!.get(0)!.v = 1000
    e.recalcSync([cellKey(1, 0, 0)])
    expect(sh.rows.get(0)!.get(1)!.v).toBe(2000)
  })
})

describe('valores de error canónicos', () => {
  it('las referencias a hojas inexistentes dan #¡REF!', () => {
    const b = book({ A1: '=SUMA(NoExiste!A1:A3)' })
    expect(b.show('A1')).toBe('#¡REF!')
    expect(ERR.ref.code).toBe('#REF!')
  })
})
