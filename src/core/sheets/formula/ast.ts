import type { XError } from '../values'

/**
 * Árbol de una fórmula. Las referencias guardan coordenadas absolutas (0-based) junto con qué
 * partes llevan «$»; así copiar, insertar filas o renombrar hojas es transformar el árbol.
 */
export type Node =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'err'; v: XError; sheet?: string }
  | CellRefNode
  | RangeRefNode
  | { t: 'name'; name: string; sheet?: string }
  /** known: función implementada. prefix: prefijo original del archivo («_xlfn.») si es desconocida. */
  | { t: 'fn'; name: string; known: boolean; args: Node[]; prefix?: string }
  | { t: 'un'; op: '-' | '+' | '%'; x: Node }
  | { t: 'bin'; op: BinOp; a: Node; b: Node }
  | { t: 'paren'; x: Node }
  | { t: 'arr'; rows: Node[][] }
  | { t: 'missing' }
  | StructRefNode

export type BinOp = '+' | '-' | '*' | '/' | '^' | '&' | '=' | '<>' | '<' | '>' | '<=' | '>=' | ':' | ' '

export interface CellRefNode {
  t: 'cell'
  sheet?: string
  r: number
  c: number
  ar: boolean
  ac: boolean
}

export interface RangeRefNode {
  t: 'range'
  sheet?: string
  /** cells: A1:B2; cols: A:B; rows: 1:2. */
  kind: 'cells' | 'cols' | 'rows'
  r1: number
  c1: number
  r2: number
  c2: number
  ar1: boolean
  ac1: boolean
  ar2: boolean
  ac2: boolean
}

/** Partes especiales de una referencia estructurada (Tabla1[#Datos]). */
export type StructItem = 'all' | 'data' | 'headers' | 'totals' | 'thisRow'

/** Referencia estructurada: Tabla1[Columna], Tabla1[[#Esta fila];[Columna]], Tabla1[[Col1]:[Col2]]. */
export interface StructRefNode {
  t: 'struct'
  /** Tabla; vacío si se escribió «[@Col]» dentro de la propia tabla. */
  table: string
  items: StructItem[]
  /** Columna inicial y final (iguales si es una). Ausentes: todas las columnas. */
  col1?: string
  col2?: string
}

export interface Locale {
  /** Separador de argumentos. */
  argSep: string
  decimal: string
  /** Separadores de matrices constantes {1,2;3,4}. */
  arrCol: string
  arrRow: string
  /** Nombres de funciones y valores lógicos en español. */
  es: boolean
}

export const LOCALE_EN: Locale = { argSep: ',', decimal: '.', arrCol: ',', arrRow: ';', es: false }
/** Como Excel en español de España: «;» entre argumentos, coma decimal y «\» entre columnas de matriz. */
export const LOCALE_ES: Locale = { argSep: ';', decimal: ',', arrCol: '\\', arrRow: ';', es: true }
