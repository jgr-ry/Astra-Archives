/**
 * Valores de las celdas y errores de Excel. Por dentro los errores usan su código canónico
 * en inglés (como se guardan en el archivo); en pantalla se muestran en español de España.
 */

export type ErrorCode =
  | '#NULL!'
  | '#DIV/0!'
  | '#VALUE!'
  | '#REF!'
  | '#NAME?'
  | '#NUM!'
  | '#N/A'
  | '#SPILL!'
  | '#CALC!'
  | '#GETTING_DATA'
  /** Referencia circular: no existe en Excel (Excel muestra 0); se guarda como 0. */
  | '#CIRC!'

export class XError {
  constructor(readonly code: ErrorCode) {}
  toString() {
    return this.code
  }
}

const POOL = new Map<ErrorCode, XError>()
export function err(code: ErrorCode): XError {
  let e = POOL.get(code)
  if (!e) {
    e = new XError(code)
    POOL.set(code, e)
  }
  return e
}

export const ERR = {
  null: err('#NULL!'),
  div0: err('#DIV/0!'),
  value: err('#VALUE!'),
  ref: err('#REF!'),
  name: err('#NAME?'),
  num: err('#NUM!'),
  na: err('#N/A'),
  circ: err('#CIRC!'),
  calc: err('#CALC!')
}

/** Valor escalar de una celda. `null` es una celda vacía. */
export type Scalar = number | string | boolean | XError | null

export const isError = (v: unknown): v is XError => v instanceof XError

export const ERROR_ES: Record<ErrorCode, string> = {
  '#NULL!': '#¡NULO!',
  '#DIV/0!': '#¡DIV/0!',
  '#VALUE!': '#¡VALOR!',
  '#REF!': '#¡REF!',
  '#NAME?': '#¿NOMBRE?',
  '#NUM!': '#¡NUM!',
  '#N/A': '#N/D',
  '#SPILL!': '#¡DESBORDAMIENTO!',
  '#CALC!': '#¡CALC!',
  '#GETTING_DATA': '#OBTENIENDO_DATOS',
  '#CIRC!': '#¡CIRCULAR!'
}

const ERROR_LOOKUP = new Map<string, ErrorCode>()
for (const [code, es] of Object.entries(ERROR_ES) as [ErrorCode, string][]) {
  ERROR_LOOKUP.set(code.toUpperCase(), code)
  ERROR_LOOKUP.set(es.toUpperCase(), code)
}
ERROR_LOOKUP.delete('#CIRC!')
ERROR_LOOKUP.delete('#¡CIRCULAR!')

/** Reconoce un error escrito en inglés o en español («#N/D», «#DIV/0!», «#¡VALOR!»…). */
export function parseErrorLiteral(text: string): XError | null {
  const code = ERROR_LOOKUP.get(text.trim().toUpperCase())
  return code ? err(code) : null
}

/** Todos los literales de error reconocibles, de más largo a más corto (para el tokenizador). */
export const ERROR_LITERALS = [...ERROR_LOOKUP.keys()].sort((a, b) => b.length - a.length)

export const errorToEs = (e: XError) => ERROR_ES[e.code]

export const boolToEs = (b: boolean) => (b ? 'VERDADERO' : 'FALSO')

/** Tipo para ordenar y comparar como Excel: números < texto < lógicos; los errores aparte. */
export function typeRank(v: Scalar): number {
  if (v === null) return 0
  if (typeof v === 'number') return 1
  if (typeof v === 'string') return 2
  if (typeof v === 'boolean') return 3
  return 4
}
