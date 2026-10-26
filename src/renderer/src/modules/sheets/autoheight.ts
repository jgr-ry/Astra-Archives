import { formatValue } from '@core/sheets/format'
import type { Sheet } from '@core/sheets/model'
import type { Axis } from './layout'
import { FONT_STACK, wrapLines } from './paint'

/**
 * Alto automático de las filas, como en Excel: una fila sin alto propio crece para que quepa la
 * letra más grande que contiene y el texto ajustado en varias líneas. Las filas con alto puesto a
 * mano (o guardado en el archivo) no cambian.
 */

const PAD = 3
const lineHeight = (pt: number) => ((pt * 4) / 3) * 1.22

let ctx: OffscreenCanvasRenderingContext2D | null = null
const measure = () => (ctx ??= new OffscreenCanvas(1, 1).getContext('2d'))

// Medir texto ajustado es lo único caro: se recuerda por texto, fuente y ancho.
const cache = new Map<string, number>()

function wrappedLines(text: string, font: string, width: number): number {
  const key = `${font}\u0001${width}\u0001${text}`
  let n = cache.get(key)
  if (n === undefined) {
    const c = measure()
    if (!c) return 1
    c.font = font
    n = wrapLines(c, text, Math.max(4, width)).length
    if (cache.size > 20_000) cache.clear()
    cache.set(key, n)
  }
  return n
}

export function autoRowHeights(sh: Sheet, cols: Axis): Map<number, number> {
  const out = new Map<number, number>()
  const def = sh.defaultRowHeight
  const inMerge = (r: number, c: number) => sh.merges.some((m) => r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2 && m.r1 !== m.r2)
  for (const [r, row] of sh.rows) {
    if (sh.rowHeights.has(r)) continue
    let need = def
    for (const [c, cell] of row) {
      const s = cell.s
      if (!s) continue
      const pt = s.font?.size ?? 11
      const v = cell.v
      if (v === null || v === '') continue
      if (!s.wrap && pt <= 11) continue
      const lh = lineHeight(pt)
      let lines = 1
      if (s.wrap && cols.size(c) > 0 && !inMerge(r, c)) {
        const text = formatValue(v, s.fmt).text
        if (text.length > 0) {
          const font = `${s.font?.i ? 'italic ' : ''}${s.font?.b ? '700 ' : ''}${((pt * 4) / 3).toFixed(2)}px ${FONT_STACK(s.font?.name)}`
          lines = wrappedLines(text, font, cols.size(c) - PAD * 2 - (s.indent ?? 0) * 9)
        }
      }
      need = Math.max(need, Math.ceil(lines * lh + PAD))
    }
    if (need > def) out.set(r, Math.min(800, need))
  }
  return out
}
