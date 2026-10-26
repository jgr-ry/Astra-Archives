import type { Point, Quad, Rect } from './types'

/**
 * Geometría de página. `makeViewport` reproduce exactamente la transformación de
 * `PageViewport` de pdf.js (espacio de usuario PDF → píxeles de pantalla con el origen arriba a
 * la izquierda), para que la interfaz y el núcleo coincidan sin depender de pdf.js.
 */

export type Matrix = [number, number, number, number, number, number]

export interface Viewport {
  width: number
  height: number
  scale: number
  rotation: number
  /** Espacio de usuario → pantalla. */
  transform: Matrix
  toView(p: Point): Point
  toPdf(p: Point): Point
  /** Rectángulo de usuario → rectángulo de pantalla [left, top, right, bottom]. */
  rectToView(r: Rect): Rect
  /** Rectángulo de pantalla (en cualquier orden) → rectángulo de usuario normalizado. */
  rectToPdf(r: Rect): Rect
}

export function normRot(r: number): number {
  const v = ((Math.round(r / 90) * 90) % 360 + 360) % 360
  return v
}

export function apply(m: Matrix, [x, y]: Point): Point {
  return [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]]
}

export function invert(m: Matrix): Matrix {
  const d = m[0] * m[3] - m[1] * m[2]
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]
}

export function multiply(a: Matrix, b: Matrix): Matrix {
  // Primero a, luego b (como en PDF: cm de a dentro de b).
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5]
  ]
}

export function normRect(r: Rect): Rect {
  return [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])]
}

/** `view` es la caja visible (CropBox) [x0, y0, x1, y1] en espacio de usuario. */
export function makeViewport(view: Rect, rotation: number, scale: number): Viewport {
  const rot = normRot(rotation)
  const [x0, y0, x1, y1] = view
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  let a: number, b: number, c: number, d: number
  switch (rot) {
    case 180:
      ;[a, b, c, d] = [-1, 0, 0, 1]
      break
    case 90:
      ;[a, b, c, d] = [0, 1, 1, 0]
      break
    case 270:
      ;[a, b, c, d] = [0, -1, -1, 0]
      break
    default:
      ;[a, b, c, d] = [1, 0, 0, -1]
  }
  let ox: number, oy: number, width: number, height: number
  if (a === 0) {
    ox = Math.abs(cy - y0) * scale
    oy = Math.abs(cx - x0) * scale
    width = (y1 - y0) * scale
    height = (x1 - x0) * scale
  } else {
    ox = Math.abs(cx - x0) * scale
    oy = Math.abs(cy - y0) * scale
    width = (x1 - x0) * scale
    height = (y1 - y0) * scale
  }
  const transform: Matrix = [
    a * scale,
    b * scale,
    c * scale,
    d * scale,
    ox - a * scale * cx - c * scale * cy,
    oy - b * scale * cx - d * scale * cy
  ]
  const inv = invert(transform)
  const toView = (p: Point) => apply(transform, p)
  const toPdf = (p: Point) => apply(inv, p)
  return {
    width: Math.abs(width),
    height: Math.abs(height),
    scale,
    rotation: rot,
    transform,
    toView,
    toPdf,
    rectToView: (r) => {
      const p = toView([r[0], r[1]])
      const q = toView([r[2], r[3]])
      return normRect([p[0], p[1], q[0], q[1]])
    },
    rectToPdf: (r) => {
      const p = toPdf([r[0], r[1]])
      const q = toPdf([r[2], r[3]])
      return normRect([p[0], p[1], q[0], q[1]])
    }
  }
}

/**
 * Matriz que lleva un marco local «derecho» (x hacia la derecha visual, y hacia arriba visual,
 * origen en la esquina inferior izquierda visual del rectángulo) al espacio de usuario de una
 * página que se muestra girada `rot` grados. Devuelve también el ancho y alto visuales.
 */
export function uprightFrame(rect: Rect, rot: number): { matrix: Matrix; width: number; height: number } {
  const r = normRot(rot)
  const [x0, y0, x1, y1] = normRect(rect)
  const w = x1 - x0
  const h = y1 - y0
  switch (r) {
    case 90:
      // Página girada 90° en el sentido de las agujas: derecha visual = +y de usuario, arriba visual = -x.
      return { matrix: [0, 1, -1, 0, x1, y0], width: h, height: w }
    case 180:
      return { matrix: [-1, 0, 0, -1, x1, y1], width: w, height: h }
    case 270:
      return { matrix: [0, -1, 1, 0, x0, y1], width: h, height: w }
    default:
      return { matrix: [1, 0, 0, 1, x0, y0], width: w, height: h }
  }
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
}

export function quadToRect(q: Quad): Rect {
  const xs = [q[0], q[2], q[4], q[6]]
  const ys = [q[1], q[3], q[5], q[7]]
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

/**
 * Cuadrilátero de QuadPoints para un rectángulo de usuario visto con rotación `rot`:
 * orden arriba-izquierda, arriba-derecha, abajo-izquierda, abajo-derecha en sentido visual.
 */
export function rectToQuad(rect: Rect, rot: number): Quad {
  const { matrix, width, height } = uprightFrame(rect, rot)
  const tl = apply(matrix, [0, height])
  const tr = apply(matrix, [width, height])
  const bl = apply(matrix, [0, 0])
  const br = apply(matrix, [width, 0])
  return [tl[0], tl[1], tr[0], tr[1], bl[0], bl[1], br[0], br[1]]
}

export function boundsOf(points: Point[]): Rect {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const [x, y] of points) {
    if (x < x0) x0 = x
    if (y < y0) y0 = y
    if (x > x1) x1 = x
    if (y > y1) y1 = y
  }
  return [x0, y0, x1, y1]
}

export function inflate(r: Rect, by: number): Rect {
  return [r[0] - by, r[1] - by, r[2] + by, r[3] + by]
}

/**
 * Une rectángulos de selección de texto (en pantalla) por líneas: los que se solapan en
 * vertical y se tocan en horizontal pasan a ser uno. Así un resaltado no queda a trozos.
 */
export function mergeLineRects(rects: Rect[]): Rect[] {
  const sorted = rects
    .filter((r) => r[2] - r[0] > 0.5 && r[3] - r[1] > 0.5)
    .map(normRect)
    .sort((a, b) => a[1] - b[1] || a[0] - b[0])
  const out: Rect[] = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last) {
      const overlap = Math.min(last[3], r[3]) - Math.max(last[1], r[1])
      const minH = Math.min(last[3] - last[1], r[3] - r[1])
      if (overlap > minH * 0.5 && r[0] <= last[2] + minH * 0.6) {
        out[out.length - 1] = [Math.min(last[0], r[0]), Math.min(last[1], r[1]), Math.max(last[2], r[2]), Math.max(last[3], r[3])]
        continue
      }
    }
    out.push(r)
  }
  return out
}
