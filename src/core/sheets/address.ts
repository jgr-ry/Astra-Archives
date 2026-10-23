/**
 * Direcciones de celdas y rangos (A1, $A$1, A:A, 1:1). Todo es 0-based por dentro:
 * la fila 0 es la «1» de Excel y la columna 0 es la «A».
 */

export const MAX_ROWS = 1_048_576
export const MAX_COLS = 16_384

export interface Rect {
  r1: number
  c1: number
  r2: number
  c2: number
}

export function colToName(c: number): string {
  let n = c + 1
  let s = ''
  while (n > 0) {
    const m = (n - 1) % 26
    s = String.fromCharCode(65 + m) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

/** «A» → 0, «AB» → 27. -1 si no es una columna válida. */
export function nameToCol(name: string): number {
  if (!/^[A-Za-z]{1,3}$/.test(name)) return -1
  let n = 0
  for (const ch of name.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1 < MAX_COLS ? n - 1 : -1
}

export function a1(r: number, c: number, absR = false, absC = false): string {
  return `${absC ? '$' : ''}${colToName(c)}${absR ? '$' : ''}${r + 1}`
}

/** «B3» o «$B$3» → { row, col }. */
export function parseA1(text: string): { row: number; col: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(text.trim())
  if (!m) return null
  const col = nameToCol(m[1]!)
  const row = Number(m[2]) - 1
  if (col < 0 || row < 0 || row >= MAX_ROWS) return null
  return { row, col }
}

/** «A1:B5», «A1», «A:C», «2:4» → rectángulo normalizado. */
export function parseRect(text: string): Rect | null {
  const t = text.trim().replace(/\$/g, '')
  const parts = t.split(':')
  if (parts.length === 1) {
    const p = parseA1(parts[0]!)
    return p ? { r1: p.row, c1: p.col, r2: p.row, c2: p.col } : null
  }
  if (parts.length !== 2) return null
  const [a, b] = parts as [string, string]
  const pa = parseA1(a)
  const pb = parseA1(b)
  if (pa && pb) return normRect({ r1: pa.row, c1: pa.col, r2: pb.row, c2: pb.col })
  const ca = nameToCol(a)
  const cb = nameToCol(b)
  if (ca >= 0 && cb >= 0) return normRect({ r1: 0, c1: ca, r2: MAX_ROWS - 1, c2: cb })
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
    const ra = Number(a) - 1
    const rb = Number(b) - 1
    if (ra < 0 || rb < 0 || ra >= MAX_ROWS || rb >= MAX_ROWS) return null
    return normRect({ r1: ra, c1: 0, r2: rb, c2: MAX_COLS - 1 })
  }
  return null
}

export function normRect(r: Rect): Rect {
  return {
    r1: Math.min(r.r1, r.r2),
    c1: Math.min(r.c1, r.c2),
    r2: Math.max(r.r1, r.r2),
    c2: Math.max(r.c1, r.c2)
  }
}

export function rectToA1(r: Rect): string {
  if (r.r1 === 0 && r.r2 === MAX_ROWS - 1) return `${colToName(r.c1)}:${colToName(r.c2)}`
  if (r.c1 === 0 && r.c2 === MAX_COLS - 1) return `${r.r1 + 1}:${r.r2 + 1}`
  if (r.r1 === r.r2 && r.c1 === r.c2) return a1(r.r1, r.c1)
  return `${a1(r.r1, r.c1)}:${a1(r.r2, r.c2)}`
}

export function rectToAbsA1(r: Rect): string {
  if (r.r1 === 0 && r.r2 === MAX_ROWS - 1) return `$${colToName(r.c1)}:$${colToName(r.c2)}`
  if (r.c1 === 0 && r.c2 === MAX_COLS - 1) return `$${r.r1 + 1}:$${r.r2 + 1}`
  if (r.r1 === r.r2 && r.c1 === r.c2) return a1(r.r1, r.c1, true, true)
  return `${a1(r.r1, r.c1, true, true)}:${a1(r.r2, r.c2, true, true)}`
}

export const rectContains = (r: Rect, row: number, col: number) =>
  row >= r.r1 && row <= r.r2 && col >= r.c1 && col <= r.c2

export const rectsIntersect = (a: Rect, b: Rect) => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2

export function rectIntersection(a: Rect, b: Rect): Rect | null {
  if (!rectsIntersect(a, b)) return null
  return { r1: Math.max(a.r1, b.r1), c1: Math.max(a.c1, b.c1), r2: Math.min(a.r2, b.r2), c2: Math.min(a.c2, b.c2) }
}

export const rectSize = (r: Rect) => (r.r2 - r.r1 + 1) * (r.c2 - r.c1 + 1)
export const sameRect = (a: Rect, b: Rect) => a.r1 === b.r1 && a.c1 === b.c1 && a.r2 === b.r2 && a.c2 === b.c2

/** Nombre de hoja tal y como se escribe en una fórmula (entre comillas si hace falta). */
export function quoteSheetName(name: string): string {
  if (/^[A-Za-z_À-￿][\w.À-￿]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) && !/^R\d*C\d*$/i.test(name)) {
    return name
  }
  return `'${name.replace(/'/g, "''")}'`
}

/** Clave numérica única de una celda en el libro (id de hoja, fila, columna). */
export const cellKey = (sid: number, r: number, c: number) => (sid * MAX_ROWS + r) * MAX_COLS + c

export function decodeKey(key: number): { sid: number; r: number; c: number } {
  const c = key % MAX_COLS
  const rest = (key - c) / MAX_COLS
  const r = rest % MAX_ROWS
  const sid = (rest - r) / MAX_ROWS
  return { sid, r, c }
}

/** Lista de rangos separada por espacios (sqref de OOXML): «A1:B2 D4». */
export function parseSqref(text: string): Rect[] {
  return text
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((p) => parseRect(p))
    .filter((r): r is Rect => !!r)
}

export const sqrefToText = (rects: Rect[]) => rects.map(rectToA1).join(' ')
