/**
 * Geometrías predefinidas (a:prstGeom) convertidas a trazados SVG en el espacio del elemento
 * (0,0)–(w,h). Las fórmulas siguen presetShapeDefinitions.xml de OOXML de forma simplificada,
 * con los valores de ajuste por defecto de PowerPoint.
 */

export interface ShapeDef {
  id: string
  name: string
  /** Se ofrece en la galería de «Insertar forma». */
  gallery: boolean
}

/** Formas que Astra Archives sabe dibujar. El resto se dibuja como rectángulo y se avisa. */
export const SHAPES: ShapeDef[] = [
  { id: 'rect', name: 'Rectángulo', gallery: true },
  { id: 'roundRect', name: 'Rectángulo redondeado', gallery: true },
  { id: 'ellipse', name: 'Elipse', gallery: true },
  { id: 'triangle', name: 'Triángulo', gallery: true },
  { id: 'rtTriangle', name: 'Triángulo rectángulo', gallery: true },
  { id: 'diamond', name: 'Rombo', gallery: true },
  { id: 'parallelogram', name: 'Paralelogramo', gallery: true },
  { id: 'trapezoid', name: 'Trapecio', gallery: false },
  { id: 'pentagon', name: 'Pentágono', gallery: true },
  { id: 'hexagon', name: 'Hexágono', gallery: true },
  { id: 'octagon', name: 'Octógono', gallery: false },
  { id: 'rightArrow', name: 'Flecha derecha', gallery: true },
  { id: 'leftArrow', name: 'Flecha izquierda', gallery: true },
  { id: 'upArrow', name: 'Flecha arriba', gallery: true },
  { id: 'downArrow', name: 'Flecha abajo', gallery: true },
  { id: 'leftRightArrow', name: 'Flecha doble', gallery: true },
  { id: 'chevron', name: 'Cheurón', gallery: true },
  { id: 'homePlate', name: 'Flecha pentágono', gallery: true },
  { id: 'star4', name: 'Estrella de 4 puntas', gallery: false },
  { id: 'star5', name: 'Estrella', gallery: true },
  { id: 'star6', name: 'Estrella de 6 puntas', gallery: false },
  { id: 'heart', name: 'Corazón', gallery: true },
  { id: 'plus', name: 'Cruz', gallery: true },
  { id: 'donut', name: 'Anillo', gallery: false },
  { id: 'wedgeRectCallout', name: 'Bocadillo rectangular', gallery: true },
  { id: 'wedgeRoundRectCallout', name: 'Bocadillo redondeado', gallery: true },
  { id: 'wedgeEllipseCallout', name: 'Bocadillo ovalado', gallery: true },
  { id: 'cloud', name: 'Nube', gallery: false },
  { id: 'line', name: 'Línea', gallery: true },
  { id: 'straightConnector1', name: 'Conector', gallery: false }
]

const KNOWN = new Set(SHAPES.map((s) => s.id))
export const isKnownGeom = (g: string) => KNOWN.has(g)
export const isLineGeom = (g: string) => g === 'line' || g === 'straightConnector1' || g.startsWith('bentConnector') || g.startsWith('curvedConnector')
export const shapeName = (g: string) => SHAPES.find((s) => s.id === g)?.name ?? g

const n = (v: number) => Math.round(v * 100) / 100
const poly = (pts: [number, number][]) => `M${pts.map(([x, y]) => `${n(x)} ${n(y)}`).join(' L')} Z`

function ellipsePath(cx: number, cy: number, rx: number, ry: number) {
  return `M${n(cx - rx)} ${n(cy)} A${n(rx)} ${n(ry)} 0 1 0 ${n(cx + rx)} ${n(cy)} A${n(rx)} ${n(ry)} 0 1 0 ${n(cx - rx)} ${n(cy)} Z`
}

function roundRectPath(x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  return `M${n(x + r)} ${n(y)} H${n(x + w - r)} A${n(r)} ${n(r)} 0 0 1 ${n(x + w)} ${n(y + r)} V${n(y + h - r)} A${n(r)} ${n(r)} 0 0 1 ${n(x + w - r)} ${n(y + h)} H${n(x + r)} A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y + h - r)} V${n(y + r)} A${n(r)} ${n(r)} 0 0 1 ${n(x + r)} ${n(y)} Z`
}

function star(points: number, w: number, h: number, innerRatio: number) {
  const pts: [number, number][] = []
  const cx = w / 2
  const cy = h / 2
  for (let i = 0; i < points * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / points
    const r = i % 2 === 0 ? 1 : innerRatio
    pts.push([cx + Math.cos(a) * (w / 2) * r, cy + Math.sin(a) * (h / 2) * r])
  }
  return poly(pts)
}

function regular(sides: number, w: number, h: number, rotate = -Math.PI / 2) {
  const pts: [number, number][] = []
  for (let i = 0; i < sides; i++) {
    const a = rotate + (i * 2 * Math.PI) / sides
    pts.push([w / 2 + (Math.cos(a) * w) / 2, h / 2 + (Math.sin(a) * h) / 2])
  }
  return poly(pts)
}

/** Ajuste OOXML (0–100000) como fracción, con valor por defecto. */
const adjf = (adj: Record<string, number> | undefined, key: string, def: number) => (adj?.[key] ?? def) / 100000

/**
 * Trazado SVG de la geometría. Las líneas devuelven un trazado abierto (sin relleno).
 * Para el bocadillo, la punta se coloca como en PowerPoint por defecto (abajo a la izquierda).
 */
export function shapePath(geom: string, w: number, h: number, adj?: Record<string, number>): string {
  const ss = Math.min(w, h)
  switch (geom) {
    case 'line':
    case 'straightConnector1':
      return `M0 0 L${n(w)} ${n(h)}`
    case 'roundRect':
      return roundRectPath(0, 0, w, h, ss * adjf(adj, 'adj', 16667))
    case 'ellipse':
      return ellipsePath(w / 2, h / 2, w / 2, h / 2)
    case 'triangle': {
      const a = adjf(adj, 'adj', 50000)
      return poly([[w * a, 0], [w, h], [0, h]])
    }
    case 'rtTriangle':
      return poly([[0, 0], [w, h], [0, h]])
    case 'diamond':
      return poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]])
    case 'parallelogram': {
      const o = ss * adjf(adj, 'adj', 25000)
      return poly([[o, 0], [w, 0], [w - o, h], [0, h]])
    }
    case 'trapezoid': {
      const o = ss * adjf(adj, 'adj', 25000)
      return poly([[o, 0], [w - o, 0], [w, h], [0, h]])
    }
    case 'pentagon':
      return poly([[w / 2, 0], [w, h * 0.38], [w * 0.81, h], [w * 0.19, h], [0, h * 0.38]])
    case 'hexagon': {
      const o = ss * adjf(adj, 'adj', 25000)
      return poly([[o, 0], [w - o, 0], [w, h / 2], [w - o, h], [o, h], [0, h / 2]])
    }
    case 'octagon': {
      const o = ss * adjf(adj, 'adj', 29289)
      return poly([[o, 0], [w - o, 0], [w, o], [w, h - o], [w - o, h], [o, h], [0, h - o], [0, o]])
    }
    case 'rightArrow': {
      const t = h * adjf(adj, 'adj1', 50000)
      const head = ss * adjf(adj, 'adj2', 50000)
      const y1 = (h - t) / 2
      return poly([[0, y1], [w - head, y1], [w - head, 0], [w, h / 2], [w - head, h], [w - head, h - y1], [0, h - y1]])
    }
    case 'leftArrow': {
      const t = h * adjf(adj, 'adj1', 50000)
      const head = ss * adjf(adj, 'adj2', 50000)
      const y1 = (h - t) / 2
      return poly([[w, y1], [head, y1], [head, 0], [0, h / 2], [head, h], [head, h - y1], [w, h - y1]])
    }
    case 'upArrow': {
      const t = w * adjf(adj, 'adj1', 50000)
      const head = ss * adjf(adj, 'adj2', 50000)
      const x1 = (w - t) / 2
      return poly([[x1, h], [x1, head], [0, head], [w / 2, 0], [w, head], [w - x1, head], [w - x1, h]])
    }
    case 'downArrow': {
      const t = w * adjf(adj, 'adj1', 50000)
      const head = ss * adjf(adj, 'adj2', 50000)
      const x1 = (w - t) / 2
      return poly([[x1, 0], [x1, h - head], [0, h - head], [w / 2, h], [w, h - head], [w - x1, h - head], [w - x1, 0]])
    }
    case 'leftRightArrow': {
      const t = h * adjf(adj, 'adj1', 50000)
      const head = ss * adjf(adj, 'adj2', 50000)
      const y1 = (h - t) / 2
      return poly([[0, h / 2], [head, 0], [head, y1], [w - head, y1], [w - head, 0], [w, h / 2], [w - head, h], [w - head, h - y1], [head, h - y1], [head, h]])
    }
    case 'chevron': {
      const o = ss * adjf(adj, 'adj', 50000)
      return poly([[0, 0], [w - o, 0], [w, h / 2], [w - o, h], [0, h], [o, h / 2]])
    }
    case 'homePlate': {
      const o = ss * adjf(adj, 'adj', 50000)
      return poly([[0, 0], [w - o, 0], [w, h / 2], [w - o, h], [0, h]])
    }
    case 'star4':
      return star(4, w, h, 0.25)
    case 'star5':
      return star(5, w, h, 0.38)
    case 'star6':
      return star(6, w, h, 0.5)
    case 'heart':
      return `M${n(w / 2)} ${n(h * 0.25)} C${n(w * 0.5)} ${n(-h * 0.05)} ${n(-w * 0.05)} ${n(-h * 0.05)} ${n(0)} ${n(h * 0.32)} C${n(w * 0.02)} ${n(h * 0.62)} ${n(w * 0.35)} ${n(h * 0.8)} ${n(w / 2)} ${n(h)} C${n(w * 0.65)} ${n(h * 0.8)} ${n(w * 0.98)} ${n(h * 0.62)} ${n(w)} ${n(h * 0.32)} C${n(w * 1.05)} ${n(-h * 0.05)} ${n(w * 0.5)} ${n(-h * 0.05)} ${n(w / 2)} ${n(h * 0.25)} Z`
    case 'plus': {
      const o = ss * adjf(adj, 'adj', 25000)
      return poly([[o, 0], [w - o, 0], [w - o, o], [w, o], [w, h - o], [w - o, h - o], [w - o, h], [o, h], [o, h - o], [0, h - o], [0, o], [o, o]])
    }
    case 'donut': {
      const t = ss * adjf(adj, 'adj', 25000)
      return `${ellipsePath(w / 2, h / 2, w / 2, h / 2)} ${ellipsePath(w / 2, h / 2, Math.max(0, w / 2 - t), Math.max(0, h / 2 - t))}`
    }
    case 'wedgeRectCallout':
    case 'wedgeRoundRectCallout': {
      // Punta en (x = -20,833 %, y = 62,5 %) como en PowerPoint.
      const tx = w * (0.5 + adjf(adj, 'adj1', -20833))
      const ty = h * (0.5 + adjf(adj, 'adj2', 62500))
      const r = geom === 'wedgeRoundRectCallout' ? ss * 0.16667 : 0
      const b1 = w * 0.18
      const b2 = w * 0.36
      if (r === 0) return poly([[0, 0], [w, 0], [w, h], [b2, h], [tx, ty], [b1, h], [0, h]])
      return `M${n(r)} 0 H${n(w - r)} A${n(r)} ${n(r)} 0 0 1 ${n(w)} ${n(r)} V${n(h - r)} A${n(r)} ${n(r)} 0 0 1 ${n(w - r)} ${n(h)} H${n(b2)} L${n(tx)} ${n(ty)} L${n(b1)} ${n(h)} H${n(r)} A${n(r)} ${n(r)} 0 0 1 0 ${n(h - r)} V${n(r)} A${n(r)} ${n(r)} 0 0 1 ${n(r)} 0 Z`
    }
    case 'wedgeEllipseCallout': {
      const tx = w * (0.5 + adjf(adj, 'adj1', -20833))
      const ty = h * (0.5 + adjf(adj, 'adj2', 62500))
      // Arco de la elipse que deja un hueco hacia la punta.
      const a0 = Math.atan2((ty - h / 2) / h, (tx - w / 2) / w)
      const d = 0.22
      const p1: [number, number] = [w / 2 + (Math.cos(a0 - d) * w) / 2, h / 2 + (Math.sin(a0 - d) * h) / 2]
      const p2: [number, number] = [w / 2 + (Math.cos(a0 + d) * w) / 2, h / 2 + (Math.sin(a0 + d) * h) / 2]
      return `M${n(p2[0])} ${n(p2[1])} A${n(w / 2)} ${n(h / 2)} 0 1 1 ${n(p1[0])} ${n(p1[1])} L${n(tx)} ${n(ty)} Z`
    }
    case 'cloud': {
      const bumps: [number, number, number][] = [
        [0.25, 0.42, 0.22], [0.45, 0.28, 0.24], [0.68, 0.3, 0.22], [0.82, 0.5, 0.18], [0.66, 0.7, 0.2], [0.4, 0.72, 0.22], [0.18, 0.6, 0.17]
      ]
      return bumps.map(([cx, cy, r]) => ellipsePath(cx * w, cy * h, r * w, r * h * 1.1)).join(' ')
    }
    case 'rect':
    default:
      return `M0 0 H${n(w)} V${n(h)} H0 Z`
  }
}

/** Rectángulo interior donde va el texto de la forma (como el «rect» de OOXML). */
export function textRect(geom: string, w: number, h: number): { x: number; y: number; w: number; h: number } {
  switch (geom) {
    case 'ellipse':
    case 'wedgeEllipseCallout':
      return { x: w * 0.146, y: h * 0.146, w: w * 0.708, h: h * 0.708 }
    case 'triangle':
      return { x: w * 0.25, y: h * 0.5, w: w * 0.5, h: h * 0.5 }
    case 'diamond':
      return { x: w * 0.25, y: h * 0.25, w: w * 0.5, h: h * 0.5 }
    case 'star5':
    case 'star4':
    case 'star6':
      return { x: w * 0.3, y: h * 0.35, w: w * 0.4, h: h * 0.4 }
    case 'rightArrow':
    case 'leftArrow':
    case 'leftRightArrow':
      return { x: w * 0.12, y: h * 0.25, w: w * 0.76, h: h * 0.5 }
    case 'chevron':
    case 'homePlate':
      return { x: w * 0.12, y: 0, w: w * 0.7, h }
    default:
      return { x: 0, y: 0, w, h }
  }
}
