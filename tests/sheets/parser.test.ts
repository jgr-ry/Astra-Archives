import { describe, expect, it } from 'vitest'
import { FUNCTION_NAMES } from '../../src/core/sheets/formula/names'
import { FUNCTIONS } from '../../src/core/sheets/formula/functions'
import { FormulaSyntaxError, enToEs, esToEn, parseEn, parseEs, toEs, toFile } from '../../src/core/sheets/formula/parser'

describe('tabla de traducción', () => {
  it('cada función implementada tiene nombre en español y cada nombre de la tabla está implementado', () => {
    const table = new Set(FUNCTION_NAMES.map((f) => f.en))
    for (const name of Object.keys(FUNCTIONS)) expect(table.has(name), name).toBe(true)
    for (const f of FUNCTION_NAMES) expect(FUNCTIONS[f.en], f.en).toBeDefined()
  })

  it('no hay nombres en español repetidos', () => {
    const seen = new Set<string>()
    for (const f of FUNCTION_NAMES) {
      expect(seen.has(f.es), f.es).toBe(false)
      seen.add(f.es)
    }
  })

  it('incluye todas las funciones obligatorias del encargo', () => {
    const required =
      'SUMA PROMEDIO MIN MAX CONTAR CONTARA CONTAR.BLANCO SI SI.CONJUNTO SI.ERROR SI.ND Y O NO XO SUMAR.SI SUMAR.SI.CONJUNTO CONTAR.SI CONTAR.SI.CONJUNTO PROMEDIO.SI PROMEDIO.SI.CONJUNTO BUSCARV BUSCARH BUSCARX INDICE COINCIDIR COINCIDIRX ELEGIR REDONDEAR REDONDEAR.MAS REDONDEAR.MENOS ENTERO ABS RESIDUO POTENCIA RAIZ PI ALEATORIO ALEATORIO.ENTRE PRODUCTO SUMAPRODUCTO MULTIPLO.SUPERIOR MULTIPLO.INFERIOR LN LOG LOG10 EXP SIGNO TRUNCAR MEDIANA MODA DESVEST DESVEST.M DESVEST.P VAR VAR.S VAR.P K.ESIMO.MAYOR K.ESIMO.MENOR JERARQUIA CONCAT CONCATENAR UNIRCADENAS IZQUIERDA DERECHA EXTRAE LARGO MINUSC MAYUSC NOMPROPIO ESPACIOS SUSTITUIR REEMPLAZAR ENCONTRAR HALLAR TEXTO VALOR REPETIR IGUAL HOY AHORA FECHA NSHORA AÑO MES DIA HORA MINUTO SEGUNDO DIASEM NUM.DE.SEMANA FECHA.MES FIN.MES SIFECHA DIAS.LAB DIAS ESBLANCO ESNUMERO ESTEXTO ESERROR ESNOD'.split(
        ' '
      )
    const es = new Set(FUNCTION_NAMES.map((f) => f.es))
    for (const r of required) expect(es.has(r), r).toBe(true)
  })
})

describe('traducción español ⇄ inglés', () => {
  const pairs: [string, string][] = [
    ['SUMA(A1:B5)', 'SUM(A1:B5)'],
    ['SI(A1>0;"sí";"no")', 'IF(A1>0,"sí","no")'],
    ['BUSCARV(A1;Hoja2!$A$1:$C$10;3;FALSO)', 'VLOOKUP(A1,Hoja2!$A$1:$C$10,3,FALSE)'],
    ["SUMA('Mi hoja'!A1:B3)", "SUM('Mi hoja'!A1:B3)"],
    ['1,5*2', '1.5*2'],
    ['CONTAR.SI.CONJUNTO(A:A;">5";B:B;"x")', 'COUNTIFS(A:A,">5",B:B,"x")'],
    ['SI.ERROR(1/0;#N/D)', 'IFERROR(1/0,#N/A)'],
    ['{1\\2;3\\4}', '{1,2;3,4}'],
    ['VERDADERO', 'TRUE'],
    ['SUMA(1:1)', 'SUM(1:1)'],
    ['A1%', 'A1%'],
    ['-A1^2', '-A1^2'],
    ['(A1+B1)*C1', '(A1+B1)*C1'],
    ['"a ""b"" c"&A1', '"a ""b"" c"&A1'],
    ['REDONDEAR(PI();2)', 'ROUND(PI(),2)'],
    ['AÑO(HOY())', 'YEAR(TODAY())'],
    ['#¡DIV/0!', '#DIV/0!'],
    ['SUMA(A1:B3 B2:C4)', 'SUM(A1:B3 B2:C4)'],
    ['Tabla1[Importe]', 'Tabla1[Importe]'],
    ['SUMA(Tabla1[[#Datos];[Importe]])', 'SUM(Tabla1[[#Data],[Importe]])'],
    ['[@Precio]*2', '[@Precio]*2'],
    ['1,5E+3', '1500'],
    ['SI(A1;;3)', 'IF(A1,,3)']
  ]
  for (const [es, en] of pairs) {
    it(`${es} → ${en}`, () => {
      expect(esToEn(es)).toBe(en)
    })
  }

  it('acepta los nombres en inglés al escribir en español', () => {
    expect(esToEn('SUM(A1;2)')).toBe('SUM(A1,2)')
    expect(esToEn('vlookup(1;A1:B2;2;0)')).toBe('VLOOKUP(1,A1:B2,2,0)')
    expect(esToEn('suma(a1:a3)')).toBe('SUM(A1:A3)')
  })

  it('muestra en español las fórmulas guardadas en inglés', () => {
    expect(enToEs('IFERROR(VLOOKUP(A2,Sheet2!A:C,3,FALSE),"")')).toBe('SI.ERROR(BUSCARV(A2;Sheet2!A:C;3;FALSO);"")')
    expect(enToEs('ROUND(1.25,1)')).toBe('REDONDEAR(1,25;1)')
    expect(enToEs('_xlfn.XLOOKUP(A1,B:B,C:C)')).toBe('BUSCARX(A1;B:B;C:C)')
  })

  it('escribe en el archivo el prefijo _xlfn. de las funciones nuevas', () => {
    expect(toFile(parseEs('BUSCARX(A1;B:B;C:C)'))).toBe('_xlfn.XLOOKUP(A1,B:B,C:C)')
    expect(toFile(parseEs('SI.CONJUNTO(A1>1;1;VERDADERO;2)'))).toBe('_xlfn.IFS(A1>1,1,TRUE,2)')
    expect(toFile(parseEs('CONCAT(A1;B1)'))).toBe('_xlfn.CONCAT(A1,B1)')
    expect(toFile(parseEs('DESVEST.M(A1:A9)'))).toBe('_xlfn.STDEV.S(A1:A9)')
    expect(toFile(parseEs('SUMA(A1)'))).toBe('SUM(A1)')
  })

  it('conserva intactas las funciones desconocidas (también con su prefijo)', () => {
    const n = parseEn('_xlfn.LAMBDA(x,x+1)(2)'.replace('(2)', '')) // LAMBDA(x,x+1)
    expect(n.t).toBe('fn')
    expect(toFile(n)).toBe('_xlfn.LAMBDA(x,x+1)')
    expect(toFile(parseEn('MIFUNCION(A1,2)'))).toBe('MIFUNCION(A1,2)')
    expect(toEs(parseEn('_xlfn.FILTER(A1:A5,B1:B5>2)'))).toBe('FILTER(A1:A5;B1:B5>2)')
  })

  it('preserva las referencias absolutas, mixtas y de otras hojas', () => {
    expect(esToEn('$A1+A$1+$A$1+A1')).toBe('$A1+A$1+$A$1+A1')
    expect(esToEn("'Hoja con ''apóstrofo'''!B2")).toBe("'Hoja con ''apóstrofo'''!B2")
    expect(esToEn('Hoja2!A:A')).toBe('Hoja2!A:A')
    expect(esToEn('Ventas2026!A1')).toBe('Ventas2026!A1')
  })

  it('no confunde funciones con celdas (LOG10, ATAN2…)', () => {
    expect(parseEs('LOG10(100)')).toMatchObject({ t: 'fn', name: 'LOG10' })
    expect(parseEn('LOG10(100)')).toMatchObject({ t: 'fn', name: 'LOG10' })
  })
})

describe('precedencia de operadores (como Excel)', () => {
  const cases: [string, string][] = [
    ['1+2*3', '1+2*3'],
    ['(1+2)*3', '(1+2)*3'],
    ['-2^2', '-2^2'],
    ['2^3^2', '2^3^2'],
    ['1&2=12', '1&2=12'],
    ['10%^2', '10%^2']
  ]
  for (const [src, out] of cases) it(src, () => expect(toEs(parseEs(src))).toBe(out.replace(/\./g, ',')))

  it('agrupa la negación antes que la potencia', () => {
    const n = parseEs('-2^2')
    expect(n).toMatchObject({ t: 'bin', op: '^', a: { t: 'un', op: '-' } })
  })
  it('la potencia es asociativa por la izquierda', () => {
    expect(parseEs('2^3^2')).toMatchObject({ t: 'bin', op: '^', a: { t: 'bin', op: '^' } })
  })
  it('la comparación tiene la menor precedencia', () => {
    expect(parseEs('1+1=2')).toMatchObject({ t: 'bin', op: '=' })
    expect(parseEs('"a"&"b"="ab"')).toMatchObject({ t: 'bin', op: '=', a: { t: 'bin', op: '&' } })
  })
})

describe('errores de sintaxis con mensaje claro', () => {
  const bad: [string, RegExp][] = [
    ['SUMA(1;2', /paréntesis/],
    ['1+', /incompleta/],
    ['"abc', /comillas/],
    ['SUMA(A1,B1)', /«;»/],
    ['1)', /paréntesis/],
    ['*2', /antes de/],
    ['{1\\2;3}', /mismo tamaño/],
    ['A1 ?', /no válido/]
  ]
  for (const [src, re] of bad) {
    it(src, () => {
      let error: unknown
      try {
        parseEs(src)
      } catch (e) {
        error = e
      }
      expect(error).toBeInstanceOf(FormulaSyntaxError)
      expect((error as Error).message).toMatch(re)
    })
  }
})
