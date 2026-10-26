import { describe, expect, it } from 'vitest'
import { calc } from './util'

const table = {
  A1: 'Código',
  B1: 'Nombre',
  C1: 'Precio',
  A2: 101,
  B2: 'Lápiz',
  C2: 0.5,
  A3: 102,
  B3: 'Cuaderno',
  C3: 2.25,
  A4: 105,
  B4: 'Mochila',
  C4: 19.9,
  A5: 110,
  B5: 'Regla',
  C5: 1.2
}
const htable = { A1: 'Ene', B1: 'Feb', C1: 'Mar', A2: 10, B2: 20, C2: 30, A3: 1, B3: 2, C3: 3 }
const grades = { A1: 0, B1: 'Suspenso', A2: 5, B2: 'Aprobado', A3: 7, B3: 'Notable', A4: 9, B4: 'Sobresaliente' }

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

cases('lógicas', [
  ['SI(1>0;"sí";"no")', 'sí'],
  ['SI(0;"sí";"no")', 'no'],
  ['SI(FALSO;1)', false],
  ['SI(VERDADERO;;2)', 0],
  ['SI("VERDADERO";1;2)', 1],
  ['SI("hola";1;2)', '#¡VALOR!'],
  ['SI(1/0;1;2)', '#¡DIV/0!'],
  ['SI(1;2;1/0)', 2],
  ['SUMA(SI(A1:A3>1;A1:A3;0))', 5, { A1: 1, A2: 2, A3: 3 }],
  ['SI.CONJUNTO(A1>8;"A";A1>5;"B";VERDADERO;"C")', 'B', { A1: 6 }],
  ['SI.CONJUNTO(A1>8;"A")', '#N/D', { A1: 6 }],
  ['SI.CONJUNTO(A1>8;"A";VERDADERO)', '#¡VALOR!', { A1: 6 }],
  ['SI.ERROR(1/0;"error")', 'error'],
  ['SI.ERROR(5;"error")', 5],
  ['SI.ERROR(#N/D;0)', 0],
  ['SI.ERROR(A1;"x")', 'x', { A1: '=1/0' }],
  ['SI.ND(#N/D;"no está")', 'no está'],
  ['SI.ND(1/0;"no está")', '#¡DIV/0!'],
  ['SI.ND(3;"x")', 3],
  ['Y(VERDADERO;1;"VERDADERO")', true],
  ['Y(VERDADERO;0)', false],
  ['Y(A1:A3)', true, { A1: true, A2: 'texto', A3: 1 }],
  ['Y(A5:A6)', '#¡VALOR!'],
  ['Y("hola")', '#¡VALOR!'],
  ['O(FALSO;0;1)', true],
  ['O(FALSO;0)', false],
  ['O(1/0;VERDADERO)', '#¡DIV/0!'],
  ['NO(VERDADERO)', false],
  ['NO(0)', true],
  ['NO("x")', '#¡VALOR!'],
  ['XO(VERDADERO;VERDADERO)', false],
  ['XO(VERDADERO;FALSO;VERDADERO;VERDADERO)', true],
  ['VERDADERO()', true],
  ['FALSO()', false],
  ['CAMBIAR(2;1;"uno";2;"dos";"otro")', 'dos'],
  ['CAMBIAR(9;1;"uno";"otro")', 'otro'],
  ['CAMBIAR(9;1;"uno")', '#N/D']
])

cases('BUSCARV / BUSCARH / BUSCAR', [
  ['BUSCARV(102;A2:C5;2;FALSO)', 'Cuaderno', table],
  ['BUSCARV(102;A2:C5;3;0)', 2.25, table],
  ['BUSCARV(103;A2:C5;2;FALSO)', '#N/D', table],
  ['BUSCARV(103;A2:C5;2;VERDADERO)', 'Cuaderno', table],
  ['BUSCARV(103;A2:C5;2)', 'Cuaderno', table],
  ['BUSCARV(1;A2:C5;2)', '#N/D', table],
  ['BUSCARV(999;A2:C5;2)', 'Regla', table],
  ['BUSCARV(102;A2:C5;4;FALSO)', '#¡REF!', table],
  ['BUSCARV(102;A2:C5;0;FALSO)', '#¡VALOR!', table],
  ['BUSCARV("mochila";B2:C5;2;FALSO)', 19.9, table],
  ['BUSCARV("Cua*";B2:C5;2;FALSO)', 2.25, table],
  ['BUSCARV("?ápiz";B2:C5;2;FALSO)', 0.5, table],
  ['BUSCARV(102;A:C;2;FALSO)', 'Cuaderno', table],
  ['BUSCARV(6,5;A1:B4;2)', 'Aprobado', grades],
  ['BUSCARV(9;A1:B4;2)', 'Sobresaliente', grades],
  ['BUSCARV(#N/D;A1:B4;2)', '#N/D', grades],
  ['BUSCARV("102";A2:C5;2;FALSO)', '#N/D', table],
  ['BUSCARH("Feb";A1:C3;2;FALSO)', 20, htable],
  ['BUSCARH("Mar";A1:C3;3;FALSO)', 3, htable],
  ['BUSCARH("Abr";A1:C3;2;FALSO)', '#N/D', htable],
  ['BUSCARH("Feb";A1:C3;4;FALSO)', '#¡REF!', htable],
  ['BUSCAR(7,5;A1:A4;B1:B4)', 'Notable', grades],
  ['BUSCAR(7,5;A1:B4)', 'Notable', grades]
])

cases('BUSCARX / COINCIDIR / COINCIDIRX / INDICE / ELEGIR', [
  ['BUSCARX(105;A2:A5;B2:B5)', 'Mochila', table],
  ['BUSCARX(103;A2:A5;B2:B5)', '#N/D', table],
  ['BUSCARX(103;A2:A5;B2:B5;"no hay")', 'no hay', table],
  ['BUSCARX(103;A2:A5;B2:B5;;-1)', 'Cuaderno', table],
  ['BUSCARX(103;A2:A5;B2:B5;;1)', 'Mochila', table],
  ['BUSCARX("re*";B2:B5;C2:C5;;2)', 1.2, table],
  ['BUSCARX("Feb";A1:C1;A2:C2)', 20, htable],
  ['BUSCARX(105;A2:A5;B2:B4)', '#¡VALOR!', table],
  ['SUMA(BUSCARX(102;A2:A5;B2:C5))', 2.25, table],
  ['BUSCARX(110;A2:A5;B2:B5;;0;-1)', 'Regla', table],
  ['BUSCARX(103;A2:A5;B2:B5;;-1;2)', 'Cuaderno', table],
  ['COINCIDIR(105;A2:A5;0)', 3, table],
  ['COINCIDIR(104;A2:A5;0)', '#N/D', table],
  ['COINCIDIR(104;A2:A5)', 2, table],
  ['COINCIDIR(104;A2:A5;1)', 2, table],
  ['COINCIDIR(50;A2:A5)', '#N/D', table],
  ['COINCIDIR("M*";B2:B5;0)', 3, table],
  ['COINCIDIR(6;{9\\7\\5\\0};-1)', 2],
  ['COINCIDIR(105;A2:C5;0)', '#N/D', table],
  ['COINCIDIRX(105;A2:A5)', 3, table],
  ['COINCIDIRX(104;A2:A5;1)', 3, table],
  ['COINCIDIRX(104;A2:A5;-1)', 2, table],
  ['COINCIDIRX(104;A2:A5)', '#N/D', table],
  ['COINCIDIRX(104;A2:A5;5)', '#¡VALOR!', table],
  ['INDICE(A2:C5;3;2)', 'Mochila', table],
  ['INDICE(A2:C5;5;1)', '#¡REF!', table],
  ['INDICE(B2:B5;2)', 'Cuaderno', table],
  ['INDICE(A1:C1;2)', 'Nombre', table],
  ['SUMA(INDICE(A2:C5;0;3))', 23.85, table],
  ['SUMA(INDICE(A2:C5;2;0))', 104.25, table],
  ['INDICE({1\\2;3\\4};2;1)', 3],
  ['INDICE(B2:B5;COINCIDIR(110;A2:A5;0))', 'Regla', table],
  ['SUMA(A2:INDICE(A2:A5;2))', 203, table],
  ['ELEGIR(2;"a";"b";"c")', 'b'],
  ['ELEGIR(4;"a";"b";"c")', '#¡VALOR!'],
  ['ELEGIR(0;"a")', '#¡VALOR!'],
  ['SUMA(ELEGIR(2;A2:A3;C2:C3))', 2.75, table],
  ['FILA(C7)', 7],
  ['COLUMNA(C7)', 3],
  ['FILAS(A1:C5)', 5],
  ['COLUMNAS(A1:C5)', 3]
])

describe('FILA() y COLUMNA() sin argumentos', () => {
  it('devuelven la posición de la propia celda', () => {
    expect(calc('FILA()')).toBe(1000)
    expect(calc('COLUMNA()')).toBe(702) // ZZ
  })
})
