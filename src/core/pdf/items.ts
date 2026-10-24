import { normRect } from './geometry'
import type { Item, Point, Quad, Rect } from './types'

/** Edición geométrica de elementos (mover y cambiar de tamaño), en espacio de usuario. */

const tp = ([x, y]: Point, dx: number, dy: number): Point => [x + dx, y + dy]
const tr = (r: Rect, dx: number, dy: number): Rect => [r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy]

export function translateItem(item: Item, dx: number, dy: number): Item {
  switch (item.kind) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
      return { ...item, quads: item.quads.map((q) => q.map((v, i) => v + (i % 2 ? dy : dx)) as Quad) }
    case 'ink':
      return { ...item, paths: item.paths.map((p) => p.map((pt) => tp(pt, dx, dy))) }
    case 'line':
    case 'arrow':
      return { ...item, from: tp(item.from, dx, dy), to: tp(item.to, dx, dy) }
    case 'note':
      return { ...item, at: tp(item.at, dx, dy) }
    default:
      return { ...item, rect: tr(item.rect, dx, dy) }
  }
}

export function isResizable(item: Item): boolean {
  return item.kind === 'rect' || item.kind === 'ellipse' || item.kind === 'text' || item.kind === 'image'
}

export function isMovable(item: Item): boolean {
  return item.kind !== 'highlight' && item.kind !== 'underline' && item.kind !== 'strikeout'
}

/**
 * Nuevo rectángulo al arrastrar una esquina: `fixed` es la esquina opuesta (que no se mueve) y
 * `to` el punto del puntero. `aspect` (ancho/alto) mantiene la proporción de imágenes y firmas.
 */
export function resizeRect(fixed: Point, to: Point, aspect?: number, min = 4): Rect {
  let w = Math.max(min, Math.abs(to[0] - fixed[0]))
  let h = Math.max(min, Math.abs(to[1] - fixed[1]))
  if (aspect && aspect > 0) {
    if (w / h > aspect) h = w / aspect
    else w = h * aspect
  }
  const sx = to[0] >= fixed[0] ? 1 : -1
  const sy = to[1] >= fixed[1] ? 1 : -1
  return normRect([fixed[0], fixed[1], fixed[0] + sx * w, fixed[1] + sy * h])
}

export function withRect(item: Item, rect: Rect): Item {
  if (item.kind === 'rect' || item.kind === 'ellipse' || item.kind === 'text' || item.kind === 'image') return { ...item, rect: normRect(rect) }
  return item
}
