import type { Rect } from '../address'
import type { Scalar } from '../values'
import type { Node, StructItem } from './ast'

/** Referencia a un área de una hoja (resultado de evaluar A1:B5 o INDICE). */
export interface RefValue {
  kind: 'ref'
  sid: number
  r1: number
  c1: number
  r2: number
  c2: number
}

/** Matriz de valores (constantes {1;2}, resultados de operaciones sobre rangos). */
export interface ArrValue {
  kind: 'arr'
  rows: Scalar[][]
}

export type Value = Scalar | RefValue | ArrValue

export const isRef = (v: unknown): v is RefValue => typeof v === 'object' && v !== null && (v as RefValue).kind === 'ref'
export const isArr = (v: unknown): v is ArrValue => typeof v === 'object' && v !== null && (v as ArrValue).kind === 'arr'

export interface TableInfo {
  name: string
  sid: number
  /** Rectángulo completo, encabezado y totales incluidos. */
  rect: Rect
  headerRow: boolean
  totalsRow: boolean
  columns: string[]
}

/** Lo que el evaluador necesita saber del libro. */
export interface EvalContext {
  /** Hoja de la celda que se calcula. */
  sid: number
  row: number
  col: number
  get(sid: number, r: number, c: number): Scalar
  /** Recorre las celdas no vacías de un área (por filas). */
  each(sid: number, rect: Rect, cb: (v: Scalar, r: number, c: number) => void): void
  /** Área usada de la hoja (para recortar A:A o 1:1). null si está vacía. */
  used(sid: number): Rect | null
  sheetId(name: string): number
  /** Nombre definido (ámbito de hoja primero, luego libro) como árbol, o null. */
  name(name: string, sid: number): Node | null
  table(name: string): TableInfo | null
  /** Tabla que contiene la celda (para «[@Col]»). */
  tableAt(sid: number, r: number, c: number): TableInfo | null
  now(): number
  random(): number
  /** Se ha usado una función volátil. */
  markVolatile(): void
  /** Celda cuyo valor depende de un nombre o tabla (para el grafo de dependencias). */
  formulaText?(sid: number, r: number, c: number): string | null
  /** Fila oculta: 1 por un filtro, 2 a mano, 0 visible (para SUBTOTALES). */
  rowHidden?(sid: number, r: number): 0 | 1 | 2
}

export type StructRefParts = { table: string; items: StructItem[]; col1?: string; col2?: string }
