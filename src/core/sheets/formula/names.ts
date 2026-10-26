/**
 * Tabla de traducción de funciones: nombre canónico en inglés (como se guarda en el XLSX),
 * nombre en español de España (como lo muestra y acepta Excel en español) y si en el archivo
 * lleva el prefijo «_xlfn.» (funciones añadidas a partir de Excel 2010; sin el prefijo,
 * Excel las mostraría como #¿NOMBRE?).
 */
export interface FnName {
  en: string
  es: string
  xlfn?: boolean
}

export const FUNCTION_NAMES: FnName[] = [
  // Matemáticas y agregados
  { en: 'SUM', es: 'SUMA' },
  { en: 'AVERAGE', es: 'PROMEDIO' },
  { en: 'AVERAGEA', es: 'PROMEDIOA' },
  { en: 'MIN', es: 'MIN' },
  { en: 'MAX', es: 'MAX' },
  { en: 'MINA', es: 'MINA' },
  { en: 'MAXA', es: 'MAXA' },
  { en: 'COUNT', es: 'CONTAR' },
  { en: 'COUNTA', es: 'CONTARA' },
  { en: 'COUNTBLANK', es: 'CONTAR.BLANCO' },
  { en: 'SUMIF', es: 'SUMAR.SI' },
  { en: 'SUMIFS', es: 'SUMAR.SI.CONJUNTO' },
  { en: 'COUNTIF', es: 'CONTAR.SI' },
  { en: 'COUNTIFS', es: 'CONTAR.SI.CONJUNTO' },
  { en: 'AVERAGEIF', es: 'PROMEDIO.SI' },
  { en: 'AVERAGEIFS', es: 'PROMEDIO.SI.CONJUNTO' },
  { en: 'MAXIFS', es: 'MAX.SI.CONJUNTO', xlfn: true },
  { en: 'MINIFS', es: 'MIN.SI.CONJUNTO', xlfn: true },
  { en: 'ROUND', es: 'REDONDEAR' },
  { en: 'ROUNDUP', es: 'REDONDEAR.MAS' },
  { en: 'ROUNDDOWN', es: 'REDONDEAR.MENOS' },
  { en: 'INT', es: 'ENTERO' },
  { en: 'ABS', es: 'ABS' },
  { en: 'MOD', es: 'RESIDUO' },
  { en: 'POWER', es: 'POTENCIA' },
  { en: 'SQRT', es: 'RAIZ' },
  { en: 'PI', es: 'PI' },
  { en: 'RAND', es: 'ALEATORIO' },
  { en: 'RANDBETWEEN', es: 'ALEATORIO.ENTRE' },
  { en: 'PRODUCT', es: 'PRODUCTO' },
  { en: 'SUMPRODUCT', es: 'SUMAPRODUCTO' },
  { en: 'SUMSQ', es: 'SUMA.CUADRADOS' },
  { en: 'CEILING', es: 'MULTIPLO.SUPERIOR' },
  { en: 'FLOOR', es: 'MULTIPLO.INFERIOR' },
  { en: 'CEILING.MATH', es: 'MULTIPLO.SUPERIOR.MAT', xlfn: true },
  { en: 'FLOOR.MATH', es: 'MULTIPLO.INFERIOR.MAT', xlfn: true },
  { en: 'MROUND', es: 'REDOND.MULT' },
  { en: 'LN', es: 'LN' },
  { en: 'LOG', es: 'LOG' },
  { en: 'LOG10', es: 'LOG10' },
  { en: 'EXP', es: 'EXP' },
  { en: 'SIGN', es: 'SIGNO' },
  { en: 'TRUNC', es: 'TRUNCAR' },
  { en: 'EVEN', es: 'REDONDEA.PAR' },
  { en: 'ODD', es: 'REDONDEA.IMPAR' },
  { en: 'QUOTIENT', es: 'COCIENTE' },
  { en: 'SUBTOTAL', es: 'SUBTOTALES' },
  // Estadística
  { en: 'MEDIAN', es: 'MEDIANA' },
  { en: 'MODE', es: 'MODA' },
  { en: 'MODE.SNGL', es: 'MODA.UNO', xlfn: true },
  { en: 'STDEV', es: 'DESVEST' },
  { en: 'STDEV.S', es: 'DESVEST.M', xlfn: true },
  { en: 'STDEV.P', es: 'DESVEST.P', xlfn: true },
  { en: 'STDEVP', es: 'DESVESTP' },
  { en: 'VAR', es: 'VAR' },
  { en: 'VAR.S', es: 'VAR.S', xlfn: true },
  { en: 'VAR.P', es: 'VAR.P', xlfn: true },
  { en: 'VARP', es: 'VARP' },
  { en: 'LARGE', es: 'K.ESIMO.MAYOR' },
  { en: 'SMALL', es: 'K.ESIMO.MENOR' },
  { en: 'RANK', es: 'JERARQUIA' },
  { en: 'RANK.EQ', es: 'JERARQUIA.EQV', xlfn: true },
  // Lógicas
  { en: 'IF', es: 'SI' },
  { en: 'IFS', es: 'SI.CONJUNTO', xlfn: true },
  { en: 'IFERROR', es: 'SI.ERROR' },
  { en: 'IFNA', es: 'SI.ND', xlfn: true },
  { en: 'AND', es: 'Y' },
  { en: 'OR', es: 'O' },
  { en: 'NOT', es: 'NO' },
  { en: 'XOR', es: 'XO', xlfn: true },
  { en: 'TRUE', es: 'VERDADERO' },
  { en: 'FALSE', es: 'FALSO' },
  { en: 'SWITCH', es: 'CAMBIAR', xlfn: true },
  // Búsqueda y referencia
  { en: 'VLOOKUP', es: 'BUSCARV' },
  { en: 'HLOOKUP', es: 'BUSCARH' },
  { en: 'XLOOKUP', es: 'BUSCARX', xlfn: true },
  { en: 'LOOKUP', es: 'BUSCAR' },
  { en: 'INDEX', es: 'INDICE' },
  { en: 'MATCH', es: 'COINCIDIR' },
  { en: 'XMATCH', es: 'COINCIDIRX', xlfn: true },
  { en: 'CHOOSE', es: 'ELEGIR' },
  { en: 'ROW', es: 'FILA' },
  { en: 'COLUMN', es: 'COLUMNA' },
  { en: 'ROWS', es: 'FILAS' },
  { en: 'COLUMNS', es: 'COLUMNAS' },
  // Texto
  { en: 'CONCAT', es: 'CONCAT', xlfn: true },
  { en: 'CONCATENATE', es: 'CONCATENAR' },
  { en: 'TEXTJOIN', es: 'UNIRCADENAS', xlfn: true },
  { en: 'LEFT', es: 'IZQUIERDA' },
  { en: 'RIGHT', es: 'DERECHA' },
  { en: 'MID', es: 'EXTRAE' },
  { en: 'LEN', es: 'LARGO' },
  { en: 'LOWER', es: 'MINUSC' },
  { en: 'UPPER', es: 'MAYUSC' },
  { en: 'PROPER', es: 'NOMPROPIO' },
  { en: 'TRIM', es: 'ESPACIOS' },
  { en: 'CLEAN', es: 'LIMPIAR' },
  { en: 'SUBSTITUTE', es: 'SUSTITUIR' },
  { en: 'REPLACE', es: 'REEMPLAZAR' },
  { en: 'FIND', es: 'ENCONTRAR' },
  { en: 'SEARCH', es: 'HALLAR' },
  { en: 'TEXT', es: 'TEXTO' },
  { en: 'VALUE', es: 'VALOR' },
  { en: 'REPT', es: 'REPETIR' },
  { en: 'EXACT', es: 'IGUAL' },
  { en: 'CHAR', es: 'CARACTER' },
  { en: 'CODE', es: 'CODIGO' },
  { en: 'T', es: 'T' },
  { en: 'N', es: 'N' },
  // Fecha y hora
  { en: 'TODAY', es: 'HOY' },
  { en: 'NOW', es: 'AHORA' },
  { en: 'DATE', es: 'FECHA' },
  { en: 'TIME', es: 'NSHORA' },
  { en: 'YEAR', es: 'AÑO' },
  { en: 'MONTH', es: 'MES' },
  { en: 'DAY', es: 'DIA' },
  { en: 'HOUR', es: 'HORA' },
  { en: 'MINUTE', es: 'MINUTO' },
  { en: 'SECOND', es: 'SEGUNDO' },
  { en: 'WEEKDAY', es: 'DIASEM' },
  { en: 'WEEKNUM', es: 'NUM.DE.SEMANA' },
  { en: 'EDATE', es: 'FECHA.MES' },
  { en: 'EOMONTH', es: 'FIN.MES' },
  { en: 'DATEDIF', es: 'SIFECHA' },
  { en: 'NETWORKDAYS', es: 'DIAS.LAB' },
  { en: 'WORKDAY', es: 'DIA.LAB' },
  { en: 'DAYS', es: 'DIAS', xlfn: true },
  { en: 'DATEVALUE', es: 'FECHANUMERO' },
  { en: 'TIMEVALUE', es: 'HORANUMERO' },
  // Información
  { en: 'ISBLANK', es: 'ESBLANCO' },
  { en: 'ISNUMBER', es: 'ESNUMERO' },
  { en: 'ISTEXT', es: 'ESTEXTO' },
  { en: 'ISNONTEXT', es: 'ESNOTEXTO' },
  { en: 'ISLOGICAL', es: 'ESLOGICO' },
  { en: 'ISERROR', es: 'ESERROR' },
  { en: 'ISERR', es: 'ESERR' },
  { en: 'ISNA', es: 'ESNOD' },
  { en: 'ISEVEN', es: 'ES.PAR' },
  { en: 'ISODD', es: 'ES.IMPAR' },
  { en: 'NA', es: 'NOD' }
]

const BY_EN = new Map<string, FnName>()
const BY_ES = new Map<string, FnName>()
for (const f of FUNCTION_NAMES) {
  BY_EN.set(f.en, f)
  BY_ES.set(f.es, f)
}

/** Quita los prefijos de compatibilidad que Excel añade en el archivo. */
export function stripPrefix(name: string): string {
  return name.replace(/^(_xlfn\.|_xlws\.|_xludf\.)+/i, '')
}

/** Nombre canónico (inglés) a partir de lo que escribió el usuario o lo que trae el archivo. */
export function canonicalFunction(name: string, localized: boolean): FnName | null {
  const up = stripPrefix(name).toUpperCase()
  if (localized) return BY_ES.get(up) ?? BY_EN.get(up) ?? null
  return BY_EN.get(up) ?? null
}

export const fnByEn = (en: string) => BY_EN.get(en)

/** Nombre tal y como se guarda en el archivo (con «_xlfn.» si hace falta). */
export function fileName(en: string): string {
  const f = BY_EN.get(en)
  return f?.xlfn ? `_xlfn.${en}` : en
}

export const esName = (en: string) => BY_EN.get(en)?.es ?? en
