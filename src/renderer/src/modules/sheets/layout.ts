import { MAX_COLS, MAX_ROWS } from '@core/sheets/address'
import type { Sheet } from '@core/sheets/model'

/**
 * Posiciones de filas o columnas con tamaños por defecto y excepciones (anchos propios, ocultas).
 * pos(i) y index(px) en O(log n) sobre las excepciones: sirve igual para 20 filas que para un millón.
 */
export class Axis {
  private keys: number[]
  private prefix: number[]

  constructor(
    readonly count: number,
    readonly def: number,
    private sizes: Map<number, number>
  ) {
    this.keys = [...sizes.keys()].filter((k) => k >= 0 && k < count).sort((a, b) => a - b)
    this.prefix = [0]
    for (const k of this.keys) this.prefix.push(this.prefix[this.prefix.length - 1]! + (this.sizes.get(k)! - def))
  }

  size(i: number): number {
    return this.sizes.get(i) ?? this.def
  }

  /** Número de excepciones con índice menor que i. */
  private before(i: number): number {
    let lo = 0
    let hi = this.keys.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.keys[mid]! < i) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  /** Posición del borde izquierdo/superior del elemento i. */
  pos(i: number): number {
    return i * this.def + this.prefix[this.before(i)]!
  }

  /** Elemento que está en la posición px (el último si px está más allá). */
  index(px: number): number {
    if (px <= 0) return 0
    let lo = 0
    let hi = this.count - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (this.pos(mid) <= px) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  /** Siguiente elemento visible (tamaño > 0) a partir de i en la dirección dada. */
  visible(i: number, dir: 1 | -1): number {
    let j = i
    while (j >= 0 && j < this.count && this.size(j) === 0) j += dir
    if (j < 0 || j >= this.count) {
      j = i
      while (j >= 0 && j < this.count && this.size(j) === 0) j -= dir
    }
    return Math.max(0, Math.min(this.count - 1, j))
  }
}

/** `auto`: altos calculados para las filas sin alto propio (letra grande, texto ajustado). */
export function rowAxis(sh: Sheet, auto?: Map<number, number>): Axis {
  const sizes = new Map(auto)
  for (const [r, h] of sh.rowHeights) sizes.set(r, h)
  for (const r of sh.hiddenRows) sizes.set(r, 0)
  for (const r of sh.filteredRows) sizes.set(r, 0)
  return new Axis(MAX_ROWS, sh.defaultRowHeight, sizes)
}

export function colAxis(sh: Sheet): Axis {
  const sizes = new Map(sh.colWidths)
  for (const c of sh.hiddenCols) sizes.set(c, 0)
  return new Axis(MAX_COLS, sh.defaultColWidth, sizes)
}

/** Ancho de la columna de números de fila según cuántas cifras hagan falta. */
export function rowHeaderWidth(lastVisibleRow: number): number {
  const digits = String(lastVisibleRow + 1).length
  return Math.max(40, 14 + digits * 8)
}

export const COL_HEADER_H = 22
