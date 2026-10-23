import { describe, expect, it } from 'vitest'
import { calc } from './util'

const nums = { A1: 2, A2: 4, A3: 4, A4: 4, A5: 5, A6: 5, A7: 7, A8: 9 }
const mixed = { A1: 10, A2: 'texto', A3: true, A4: null, A5: 20 }
const sales = {
  A1: 'Zona',
  B1: 'Producto',
  C1: 'Importe',
  A2: 'Norte',
  B2: 'Manzana',
  C2: 100,
  A3: 'Sur',
  B3: 'Pera',
  C3: 50,
  A4: 'Norte',
  B4: 'Pera',
  C4: 75,
  A5: 'Este',
  B5: 'Manzana',
  C5: 25,
  A6: 'Norte',
  B6: 'Melón',
  C6: '=1/0'
}

function cases(title: string, list: [string, unknown, Record<string, unknown>?][]) {
  describe(title, () => {
    for (const [f, want, data] of list) {
      it(`${f} = ${String(want)}`, () => {
        const got = calc(f, (data ?? {}) as Record<string, never>)
        if (typeof want === 'number' && typeof got === 'number') expect(got).toBeCloseTo(want, 9)
        else expect(got).toEqual(want)
      })
    }
  })
}

cases('PROMEDIO, MIN, MAX, CONTAR…', [
  ['PROMEDIO(A1:A8)', 5, nums],
  ['PROMEDIO(A1:A5)', 15, mixed],
  ['PROMEDIO(A20:A30)', '#¡DIV/0!'],
  ['PROMEDIO(1;2;"3")', 2],
  ['PROMEDIOA(A1:A5)', 31 / 4, mixed],
  ['MIN(A1:A8)', 2, nums],
  ['MIN(A20:A30)', 0],
  ['MIN(A1:A5;-1)', -1, mixed],
  ['MAX(A1:A8)', 9, nums],
  ['MAX(A1:A5)', 20, mixed],
  ['MAXA(A1:A2)', 1, { A1: -5, A2: true }],
  ['MINA(A1:A2)', 0, { A1: 5, A2: 'x' }],
  ['CONTAR(A1:A5)', 2, mixed],
  ['CONTAR(1;"2";"x";VERDADERO)', 3],
  ['CONTARA(A1:A5)', 4, mixed],
  ['CONTARA(1;"";"x")', 3],
  ['CONTAR.BLANCO(A1:A5)', 1, mixed],
  ['CONTAR.BLANCO(A1:A2)', 2, { A1: '=""' }],
  ['MAX(A1:A2)', '#¡DIV/0!', { A1: 1, A2: '=1/0' }]
])

cases('estadística', [
  ['MEDIANA(A1:A8)', 4.5, nums],
  ['MEDIANA(1;3;2)', 2],
  ['MEDIANA(A20)', '#¡NUM!'],
  ['MODA(A1:A8)', 4, nums],
  ['MODA(1;2;3)', '#N/D'],
  ['MODA(1;2;2;1)', 1],
  ['MODA.UNO(5;5;1)', 5],
  ['DESVEST(A1:A8)', 2.1380899353, nums],
  ['DESVEST.M(A1:A8)', 2.1380899353, nums],
  ['DESVEST.P(A1:A8)', 2, nums],
  ['DESVESTP(A1:A8)', 2, nums],
  ['DESVEST(1)', '#¡DIV/0!'],
  ['VAR(A1:A8)', 4.5714285714, nums],
  ['VAR.S(A1:A8)', 4.5714285714, nums],
  ['VAR.P(A1:A8)', 4, nums],
  ['VARP(A1:A8)', 4, nums],
  ['K.ESIMO.MAYOR(A1:A8;1)', 9, nums],
  ['K.ESIMO.MAYOR(A1:A8;3)', 5, nums],
  ['K.ESIMO.MAYOR(A1:A8;9)', '#¡NUM!', nums],
  ['K.ESIMO.MENOR(A1:A8;2)', 4, nums],
  ['K.ESIMO.MENOR(A1:A8;0)', '#¡NUM!', nums],
  ['JERARQUIA(7;A1:A8)', 2, nums],
  ['JERARQUIA(4;A1:A8)', 5, nums],
  ['JERARQUIA(4;A1:A8;1)', 2, nums],
  ['JERARQUIA(3;A1:A8)', '#N/D', nums],
  ['JERARQUIA.EQV(9;A1:A8)', 1, nums]
])

cases('condicionales (SUMAR.SI y compañía)', [
  ['SUMAR.SI(A2:A6;"Norte";C2:C6)', '#¡DIV/0!', sales],
  ['SUMAR.SI(A2:A5;"Norte";C2:C5)', 175, sales],
  ['SUMAR.SI(A2:A5;"norte";C2)', 175, sales],
  ['SUMAR.SI(C2:C5;">50")', 175, sales],
  ['SUMAR.SI(C2:C5;">=50")', 225, sales],
  ['SUMAR.SI(C2:C5;"<>50")', 200, sales],
  ['SUMAR.SI(C2:C5;50)', 50, sales],
  ['SUMAR.SI(B2:B5;"M*";C2:C5)', 125, sales],
  ['SUMAR.SI(B2:B5;"?era";C2:C5)', 125, sales],
  ['SUMAR.SI(A2:A5;"Oeste";C2:C5)', 0, sales],
  ['SUMAR.SI.CONJUNTO(C2:C5;A2:A5;"Norte";B2:B5;"Pera")', 75, sales],
  ['SUMAR.SI.CONJUNTO(C2:C5;A2:A5;"Norte";C2:C5;">80")', 100, sales],
  ['SUMAR.SI.CONJUNTO(C2:C5;A2:A4;"Norte")', '#¡VALOR!', sales],
  ['CONTAR.SI(A2:A6;"Norte")', 3, sales],
  ['CONTAR.SI(C2:C5;">=50")', 3, sales],
  ['CONTAR.SI(A2:A6;"<>Norte")', 2, sales],
  ['CONTAR.SI(A1:A3;"")', 1, { A1: 'x', A2: null, A3: 'y' }],
  ['CONTAR.SI(A1:A3;"<>")', 2, { A1: 'x', A2: null, A3: 'y' }],
  ['CONTAR.SI(A1:A3;"5")', 2, { A1: 5, A2: '5', A3: 'y' }],
  ['CONTAR.SI(A1:A2;"~*")', 1, { A1: '*', A2: 'a' }],
  ['CONTAR.SI(A1:A2;VERDADERO)', 1, { A1: true, A2: 1 }],
  ['CONTAR.SI.CONJUNTO(A2:A6;"Norte";B2:B6;"Pera")', 1, sales],
  ['CONTAR.SI.CONJUNTO(A2:A6;"Norte";B2:B6)', '#¡VALOR!', sales],
  ['PROMEDIO.SI(A2:A5;"Norte";C2:C5)', 87.5, sales],
  ['PROMEDIO.SI(A2:A5;"Oeste";C2:C5)', '#¡DIV/0!', sales],
  ['PROMEDIO.SI.CONJUNTO(C2:C5;B2:B5;"Pera")', 62.5, sales],
  ['MAX.SI.CONJUNTO(C2:C5;A2:A5;"Norte")', 100, sales],
  ['MIN.SI.CONJUNTO(C2:C5;A2:A5;"Norte")', 75, sales]
])

describe('MODA con texto en el rango', () => {
  it('ignora el texto', () => {
    expect(calc('MODA(A1:A4)', { A1: 'a', A2: 3, A3: 3, A4: 'a' })).toBe(3)
  })
})
