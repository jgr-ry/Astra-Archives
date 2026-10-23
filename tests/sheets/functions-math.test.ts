import { describe, expect, it } from 'vitest'
import { calc } from './util'

const nums = { A1: 1, A2: 2, A3: 3, A4: 4, A5: 5 }
const mixed = { A1: 10, A2: 'texto', A3: true, A4: null, A5: 20 }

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

cases('operadores', [
  ['1+2', 3],
  ['5-7', -2],
  ['3*4', 12],
  ['7/2', 3.5],
  ['2^10', 1024],
  ['"a"&"b"&1', 'ab1'],
  ['50%', 0.5],
  ['200*10%', 20],
  ['-(-3)', 3],
  ['+5', 5],
  ['1=1', true],
  ['1<>1', false],
  ['2<3', true],
  ['3>2', true],
  ['2<=2', true],
  ['3>=4', false],
  ['"a"="A"', true],
  ['"b">"a"', true],
  ['1<"a"', true],
  ['"z"<VERDADERO', true],
  ['"3"+4', 7],
  ['"1,5"*2', 3],
  ['VERDADERO+1', 2],
  ['A1+1', 1],
  ['A1&"x"', 'x'],
  ['"a"+1', '#¡VALOR!'],
  ['1/0', '#¡DIV/0!'],
  ['0^0', '#¡NUM!'],
  ['0^-1', '#¡DIV/0!'],
  ['(-8)^(1/3)', '#¡NUM!'],
  ['10^400', '#¡NUM!'],
  ['#N/D+1', '#N/D'],
  ['1/0+#N/D', '#¡DIV/0!'],
  ['SUMA(A1:A3 A2:B3)', 5, { A1: 1, A2: 2, A3: 3 }],
  ['SUMA(A1:A2 C1:C2)', '#¡NULO!'],
  ['SUMA(A1:B2:C3)', 0]
])

cases('SUMA / PRODUCTO / SUMAPRODUCTO', [
  ['SUMA(A1:A5)', 15, nums],
  ['SUMA(A1:A5;10;"5")', 30, nums],
  ['SUMA(A1:A5)', 30, mixed],
  ['SUMA(VERDADERO;1)', 2],
  ['SUMA("x")', '#¡VALOR!'],
  ['SUMA(A1:A2)', '#¡DIV/0!', { A1: 1, A2: '=1/0' }],
  ['SUMA(A:A)', 15, nums],
  ['SUMA(1:1)', 6, { A1: 1, B1: 2, C1: 3 }],
  ['SUMA({1\\2;3\\4})', 10],
  ['SUMA()', '#¡VALOR!'],
  ['PRODUCTO(A1:A5)', 120, nums],
  ['PRODUCTO(2;3;"4")', 24],
  ['PRODUCTO(A10:A11)', 0],
  ['SUMAPRODUCTO(A1:A3;B1:B3)', 32, { A1: 1, A2: 2, A3: 3, B1: 4, B2: 5, B3: 6 }],
  ['SUMAPRODUCTO(A1:A3;B1:B2)', '#¡VALOR!', { A1: 1, B1: 1 }],
  ['SUMAPRODUCTO((A1:A3>1)*B1:B3)', 11, { A1: 1, A2: 2, A3: 3, B1: 4, B2: 5, B3: 6 }],
  ['SUMAPRODUCTO(A1:A2;B1:B2)', 4, { A1: 'x', A2: 2, B1: 3, B2: 2 }]
])

cases('redondeos', [
  ['REDONDEAR(2,5;0)', 3],
  ['REDONDEAR(-2,5;0)', -3],
  ['REDONDEAR(2,675;2)', 2.68],
  ['REDONDEAR(1234,567;-2)', 1200],
  ['REDONDEAR(1,005;2)', 1.01],
  ['REDONDEAR.MAS(3,2;0)', 4],
  ['REDONDEAR.MAS(-3,2;0)', -4],
  ['REDONDEAR.MAS(3,14159;3)', 3.142],
  ['REDONDEAR.MAS(31415;-2)', 31500],
  ['REDONDEAR.MENOS(3,9;0)', 3],
  ['REDONDEAR.MENOS(-3,9;0)', -3],
  ['REDONDEAR.MENOS(0,1+0,2;1)', 0.3],
  ['ENTERO(8,9)', 8],
  ['ENTERO(-8,9)', -9],
  ['TRUNCAR(8,9)', 8],
  ['TRUNCAR(-8,9)', -8],
  ['TRUNCAR(3,14159;2)', 3.14],
  ['MULTIPLO.SUPERIOR(2,5;1)', 3],
  ['MULTIPLO.SUPERIOR(-2,5;-2)', -4],
  ['MULTIPLO.SUPERIOR(1,5;0,1)', 1.5],
  ['MULTIPLO.SUPERIOR(-2,5;2)', -2],
  ['MULTIPLO.SUPERIOR(2,5;-2)', '#¡NUM!'],
  ['MULTIPLO.SUPERIOR(5;0)', 0],
  ['MULTIPLO.INFERIOR(3,7;2)', 2],
  ['MULTIPLO.INFERIOR(-2,5;-2)', -2],
  ['MULTIPLO.INFERIOR(1,58;0,1)', 1.5],
  ['MULTIPLO.INFERIOR(2,5;-2)', '#¡NUM!'],
  ['MULTIPLO.INFERIOR(5;0)', '#¡DIV/0!'],
  ['REDOND.MULT(10;3)', 9],
  ['REDOND.MULT(-10;3)', '#¡NUM!'],
  ['REDONDEA.PAR(1,5)', 2],
  ['REDONDEA.IMPAR(2)', 3],
  ['REDONDEAR("a";1)', '#¡VALOR!']
])

cases('matemáticas', [
  ['ABS(-4)', 4],
  ['ABS("-4")', 4],
  ['RESIDUO(3;2)', 1],
  ['RESIDUO(-3;2)', 1],
  ['RESIDUO(3;-2)', -1],
  ['RESIDUO(-3;-2)', -1],
  ['RESIDUO(5,5;2)', 1.5],
  ['RESIDUO(1;0)', '#¡DIV/0!'],
  ['COCIENTE(7;2)', 3],
  ['POTENCIA(5;2)', 25],
  ['POTENCIA(4;0,5)', 2],
  ['POTENCIA(-1;0,5)', '#¡NUM!'],
  ['RAIZ(16)', 4],
  ['RAIZ(-1)', '#¡NUM!'],
  ['PI()', Math.PI],
  ['LN(EXP(1))', 1],
  ['LN(0)', '#¡NUM!'],
  ['LOG(100)', 2],
  ['LOG(8;2)', 3],
  ['LOG(10;1)', '#¡DIV/0!'],
  ['LOG(-1)', '#¡NUM!'],
  ['LOG10(1000)', 3],
  ['LOG10(0)', '#¡NUM!'],
  ['EXP(0)', 1],
  ['EXP(1000)', '#¡NUM!'],
  ['SIGNO(-3)', -1],
  ['SIGNO(0)', 0],
  ['SIGNO(5)', 1],
  ['SUMA.CUADRADOS(3;4)', 25],
  ['SUBTOTALES(9;A1:A5)', 15, nums],
  ['SUBTOTALES(1;A1:A5)', 3, nums],
  ['SUBTOTALES(109;A1:A5)', 15, nums],
  ['SUBTOTALES(3;A1:A5)', 4, mixed],
  ['SUBTOTALES(99;A1:A5)', '#¡VALOR!', nums],
  ['SUBTOTALES(9;A1:A3)', 3, { A1: 1, A2: 2, A3: '=SUBTOTALES(9;A1:A2)' }],
  ['ENTERO(A1:A2)', 1, { A1: 1.5, A2: 2.5 }]
])

describe('ALEATORIO y ALEATORIO.ENTRE', () => {
  it('ALEATORIO está entre 0 y 1', () => {
    for (let i = 0; i < 20; i++) {
      const v = calc('ALEATORIO()') as number
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })
  it('ALEATORIO.ENTRE da enteros dentro del intervalo', () => {
    for (let i = 0; i < 30; i++) {
      const v = calc('ALEATORIO.ENTRE(5;7)') as number
      expect(Number.isInteger(v)).toBe(true)
      expect(v).toBeGreaterThanOrEqual(5)
      expect(v).toBeLessThanOrEqual(7)
    }
    expect(calc('ALEATORIO.ENTRE(7;5)')).toBe('#¡NUM!')
  })
})

cases('número incorrecto de argumentos', [
  ['ABS()', '#¡VALOR!'],
  ['ABS(1;2)', '#¡VALOR!'],
  ['PI(1)', '#¡VALOR!'],
  ['FUNCIONQUENOEXISTE(1)', '#¿NOMBRE?'],
  ['nombre_no_definido+1', '#¿NOMBRE?']
])
