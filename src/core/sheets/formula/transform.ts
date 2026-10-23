/**
 * Transformaciones del árbol de una fórmula: desplazar referencias relativas (copiar, rellenar),
 * ajustar al insertar o eliminar filas y columnas (con #¡REF! si se borra lo referenciado),
 * mover celdas y renombrar o borrar hojas.
 */
import { MAX_COLS, MAX_ROWS } from '../address'
import { ERR } from '../values'
import type { CellRefNode, Node, RangeRefNode } from './ast'
import { parseEn, toEn } from './parser'

function mapNode(n: Node, f: (n: Node) => Node | null): Node {
  const own = f(n)
  if (own) return own
  switch (n.t) {
    case 'fn':
      return { ...n, args: n.args.map((a) => mapNode(a, f)) }
    case 'un':
      return { ...n, x: mapNode(n.x, f) }
    case 'paren':
      return { ...n, x: mapNode(n.x, f) }
    case 'bin':
      return { ...n, a: mapNode(n.a, f), b: mapNode(n.b, f) }
    default:
      return n
  }
}

const refErr = (sheet?: string): Node => (sheet !== undefined ? { t: 'err', v: ERR.ref, sheet } : { t: 'err', v: ERR.ref })

/** Desplaza las partes relativas de las referencias (copiar de una celda a otra). */
export function shiftNode(node: Node, dr: number, dc: number): Node {
  return mapNode(node, (n) => {
    if (n.t === 'cell') {
      const r = n.ar ? n.r : n.r + dr
      const c = n.ac ? n.c : n.c + dc
      if (r < 0 || c < 0 || r >= MAX_ROWS || c >= MAX_COLS) return refErr(n.sheet)
      return { ...n, r, c }
    }
    if (n.t === 'range') {
      const out: RangeRefNode = { ...n }
      if (n.kind !== 'cols') {
        out.r1 = n.ar1 ? n.r1 : n.r1 + dr
        out.r2 = n.ar2 ? n.r2 : n.r2 + dr
      }
      if (n.kind !== 'rows') {
        out.c1 = n.ac1 ? n.c1 : n.c1 + dc
        out.c2 = n.ac2 ? n.c2 : n.c2 + dc
      }
      if (out.r1 < 0 || out.r2 < 0 || out.c1 < 0 || out.c2 < 0 || out.r1 >= MAX_ROWS || out.r2 >= MAX_ROWS || out.c1 >= MAX_COLS || out.c2 >= MAX_COLS)
        return refErr(n.sheet)
      return out
    }
    return null
  })
}

export function shiftFormula(f: string, dr: number, dc: number): string {
  try {
    return toEn(shiftNode(parseEn(f), dr, dc))
  } catch {
    return f
  }
}

export interface StructuralChange {
  /** Hoja donde se insertan o eliminan filas/columnas. */
  sheet: string
  axis: 'row' | 'col'
  /** Primera fila o columna afectada (0-based). */
  at: number
  /** Positivo: se insertan; negativo: se eliminan. */
  count: number
}

/**
 * Ajusta una fórmula situada en `hostSheet` a una inserción o eliminación de filas/columnas.
 * Las referencias (absolutas o relativas) que apuntan más allá se desplazan; las que caen
 * enteras en lo eliminado pasan a #¡REF!; los rangos se encogen o crecen.
 */
export function adjustNode(node: Node, hostSheet: string, ch: StructuralChange): Node {
  const same = (s?: string) => (s ?? hostSheet).toLowerCase() === ch.sheet.toLowerCase()
  const max = ch.axis === 'row' ? MAX_ROWS : MAX_COLS
  const del = ch.count < 0
  const n0 = ch.at
  const n1 = ch.at - ch.count - 1 // último eliminado (si del)

  const moveIdx = (i: number): number | null => {
    if (!del) return i >= n0 ? i + ch.count : i
    if (i < n0) return i
    if (i <= n1) return null
    return i + ch.count
  }
  const moveSpan = (a: number, b: number): [number, number] | null => {
    if (!del) {
      const na = a >= n0 ? a + ch.count : a
      const nb = b >= n0 ? b + ch.count : b
      return [Math.min(na, max - 1), Math.min(nb, max - 1)]
    }
    // Eliminación: recorta el tramo borrado.
    if (a >= n0 && b <= n1) return null
    const na = a < n0 ? a : a <= n1 ? n0 : a + ch.count
    const nb = b < n0 ? b : b <= n1 ? n0 - 1 : b + ch.count
    if (nb < na) return null
    return [na, nb]
  }

  return mapNode(node, (n) => {
    if (n.t === 'cell') {
      if (!same(n.sheet)) return n
      const idx = ch.axis === 'row' ? n.r : n.c
      const m = moveIdx(idx)
      if (m === null) return refErr(n.sheet)
      return ch.axis === 'row' ? { ...n, r: m } : { ...n, c: m }
    }
    if (n.t === 'range') {
      if (!same(n.sheet)) return n
      // Rangos de filas completas no cambian al insertar columnas (y viceversa).
      if (ch.axis === 'row' && n.kind === 'cols') return n
      if (ch.axis === 'col' && n.kind === 'rows') return n
      const [a, b] = ch.axis === 'row' ? [Math.min(n.r1, n.r2), Math.max(n.r1, n.r2)] : [Math.min(n.c1, n.c2), Math.max(n.c1, n.c2)]
      const span = moveSpan(a, b)
      if (!span) return refErr(n.sheet)
      const out: RangeRefNode = { ...n }
      if (ch.axis === 'row') {
        out.r1 = span[0]
        out.r2 = span[1]
      } else {
        out.c1 = span[0]
        out.c2 = span[1]
      }
      return out
    }
    return null
  })
}

export function adjustFormula(f: string, hostSheet: string, ch: StructuralChange): string {
  try {
    return toEn(adjustNode(parseEn(f), hostSheet, ch))
  } catch {
    return f
  }
}

/**
 * Mueve un bloque de celdas (cortar y pegar, arrastrar): las referencias que apuntan dentro del
 * bloque de origen pasan a apuntar al destino.
 */
export function moveRefsNode(
  node: Node,
  hostSheet: string,
  src: { sheet: string; r1: number; c1: number; r2: number; c2: number },
  dst: { sheet: string; r: number; c: number }
): Node {
  const dr = dst.r - src.r1
  const dc = dst.c - src.c1
  const inSrc = (s: string | undefined, r: number, c: number) =>
    (s ?? hostSheet).toLowerCase() === src.sheet.toLowerCase() && r >= src.r1 && r <= src.r2 && c >= src.c1 && c <= src.c2
  const target = (s: string | undefined) => {
    if (dst.sheet.toLowerCase() === hostSheet.toLowerCase() && s === undefined) return undefined
    if (dst.sheet.toLowerCase() === (s ?? hostSheet).toLowerCase()) return s
    return dst.sheet
  }
  return mapNode(node, (n) => {
    if (n.t === 'cell' && inSrc(n.sheet, n.r, n.c)) {
      const out: CellRefNode = { ...n, r: n.r + dr, c: n.c + dc }
      const s = target(n.sheet)
      if (s === undefined) delete out.sheet
      else out.sheet = s
      return out
    }
    if (n.t === 'range' && n.kind === 'cells' && inSrc(n.sheet, n.r1, n.c1) && inSrc(n.sheet, n.r2, n.c2)) {
      const out: RangeRefNode = { ...n, r1: n.r1 + dr, r2: n.r2 + dr, c1: n.c1 + dc, c2: n.c2 + dc }
      const s = target(n.sheet)
      if (s === undefined) delete out.sheet
      else out.sheet = s
      return out
    }
    return null
  })
}

/** Cambia el nombre de una hoja en las referencias. */
export function renameSheetNode(node: Node, from: string, to: string): Node {
  const low = from.toLowerCase()
  return mapNode(node, (n) => {
    if ((n.t === 'cell' || n.t === 'range' || n.t === 'name' || n.t === 'err') && n.sheet?.toLowerCase() === low) return { ...n, sheet: to }
    return null
  })
}

/** Referencias a una hoja eliminada: #¡REF!. */
export function dropSheetNode(node: Node, name: string): Node {
  const low = name.toLowerCase()
  return mapNode(node, (n) => {
    if ((n.t === 'cell' || n.t === 'range' || n.t === 'name') && n.sheet?.toLowerCase() === low) return refErr()
    return null
  })
}

/** Cambia el nombre de una tabla en las referencias estructuradas. */
export function renameTableNode(node: Node, from: string, to: string): Node {
  const low = from.toLowerCase()
  return mapNode(node, (n) => {
    if (n.t === 'struct' && n.table.toLowerCase() === low) return { ...n, table: to }
    if (n.t === 'name' && !n.sheet && n.name.toLowerCase() === low) return { ...n, name: to }
    return null
  })
}

/** ¿La fórmula hace referencia a la hoja indicada? */
export function mentionsSheet(node: Node, name: string): boolean {
  let found = false
  const low = name.toLowerCase()
  mapNode(node, (n) => {
    if ((n.t === 'cell' || n.t === 'range' || n.t === 'name') && n.sheet?.toLowerCase() === low) found = true
    return null
  })
  return found
}

/** Aplica una transformación a una fórmula en texto (canónico). Devuelve el texto nuevo. */
export function transformFormula(f: string, fn: (n: Node) => Node): string {
  try {
    return toEn(fn(parseEn(f)))
  } catch {
    return f
  }
}
