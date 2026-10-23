import { newId, type Presentation, type Slide, type SlideElement } from './model'

/**
 * Operaciones puras sobre diapositivas: alinear, distribuir, agrupar, orden de capas,
 * guías inteligentes y ajuste a la cuadrícula. Devuelven objetos nuevos (no mutan).
 */

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** Caja que ocupa un elemento ya girado (para alinear y ajustar como hace PowerPoint). */
export function boundsOf(el: Box & { rot?: number }): Box {
  const rot = ((el.rot ?? 0) % 360 + 360) % 360
  if (!rot) return { x: el.x, y: el.y, w: el.w, h: el.h }
  const r = (rot * Math.PI) / 180
  const c = Math.abs(Math.cos(r))
  const s = Math.abs(Math.sin(r))
  const w = el.w * c + el.h * s
  const h = el.w * s + el.h * c
  const cx = el.x + el.w / 2
  const cy = el.y + el.h / 2
  return { x: cx - w / 2, y: cy - h / 2, w, h }
}

export function unionBox(boxes: Box[]): Box | null {
  if (!boxes.length) return null
  let x1 = Infinity
  let y1 = Infinity
  let x2 = -Infinity
  let y2 = -Infinity
  for (const b of boxes) {
    x1 = Math.min(x1, b.x)
    y1 = Math.min(y1, b.y)
    x2 = Math.max(x2, b.x + b.w)
    y2 = Math.max(y2, b.y + b.h)
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

/** Amplía la selección con los demás miembros de los grupos seleccionados. */
export function expandGroups(slide: Slide, ids: Iterable<string>): string[] {
  const set = new Set(ids)
  const groups = new Set<string>()
  for (const e of slide.elements) if (set.has(e.id) && e.groupId) groups.add(e.groupId)
  for (const e of slide.elements) if (e.groupId && groups.has(e.groupId)) set.add(e.id)
  return slide.elements.filter((e) => set.has(e.id)).map((e) => e.id)
}

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'

/**
 * Alinea los elementos. Con un solo elemento (o un solo grupo) o con `toSlide`, respecto a
 * la diapositiva; si no, respecto a la caja que envuelve la selección. Los grupos se mueven juntos.
 */
export function alignElements(slide: Slide, ids: string[], mode: AlignMode, slideSize: { w: number; h: number }, toSlide: boolean): Slide {
  const sel = slide.elements.filter((e) => ids.includes(e.id))
  if (!sel.length) return slide
  // Unidades que se mueven juntas: cada grupo, o cada elemento suelto.
  const units = new Map<string, SlideElement[]>()
  for (const e of sel) {
    const key = e.groupId ?? e.id
    units.set(key, [...(units.get(key) ?? []), e])
  }
  const unitBoxes = [...units.entries()].map(([key, els]) => ({ key, box: unionBox(els.map(boundsOf))! }))
  const ref: Box = toSlide || unitBoxes.length === 1 ? { x: 0, y: 0, w: slideSize.w, h: slideSize.h } : unionBox(unitBoxes.map((u) => u.box))!
  const delta = new Map<string, { dx: number; dy: number }>()
  for (const { key, box } of unitBoxes) {
    let dx = 0
    let dy = 0
    switch (mode) {
      case 'left':
        dx = ref.x - box.x
        break
      case 'center':
        dx = ref.x + ref.w / 2 - (box.x + box.w / 2)
        break
      case 'right':
        dx = ref.x + ref.w - (box.x + box.w)
        break
      case 'top':
        dy = ref.y - box.y
        break
      case 'middle':
        dy = ref.y + ref.h / 2 - (box.y + box.h / 2)
        break
      case 'bottom':
        dy = ref.y + ref.h - (box.y + box.h)
        break
    }
    delta.set(key, { dx, dy })
  }
  return {
    ...slide,
    elements: slide.elements.map((e) => {
      if (!ids.includes(e.id)) return e
      const d = delta.get(e.groupId ?? e.id)!
      return d.dx || d.dy ? { ...e, x: e.x + d.dx, y: e.y + d.dy } : e
    })
  }
}

/** Reparte el espacio libre por igual entre los elementos (necesita 3 o más unidades). */
export function distributeElements(slide: Slide, ids: string[], axis: 'h' | 'v'): Slide {
  const sel = slide.elements.filter((e) => ids.includes(e.id))
  const units = new Map<string, SlideElement[]>()
  for (const e of sel) units.set(e.groupId ?? e.id, [...(units.get(e.groupId ?? e.id) ?? []), e])
  const list = [...units.entries()].map(([key, els]) => ({ key, box: unionBox(els.map(boundsOf))! }))
  if (list.length < 3) return slide
  list.sort((a, b) => (axis === 'h' ? a.box.x - b.box.x : a.box.y - b.box.y))
  const first = list[0]!.box
  const last = list[list.length - 1]!.box
  const start = axis === 'h' ? first.x : first.y
  const end = axis === 'h' ? last.x + last.w : last.y + last.h
  const total = list.reduce((s, u) => s + (axis === 'h' ? u.box.w : u.box.h), 0)
  const gap = (end - start - total) / (list.length - 1)
  const delta = new Map<string, number>()
  let pos = start
  for (const u of list) {
    const cur = axis === 'h' ? u.box.x : u.box.y
    delta.set(u.key, pos - cur)
    pos += (axis === 'h' ? u.box.w : u.box.h) + gap
  }
  return {
    ...slide,
    elements: slide.elements.map((e) => {
      const d = delta.get(e.groupId ?? e.id)
      if (!ids.includes(e.id) || !d) return e
      return axis === 'h' ? { ...e, x: e.x + d } : { ...e, y: e.y + d }
    })
  }
}

/** Agrupa los elementos (dos o más). El grupo queda contiguo en la capa del más alto. */
export function groupElements(slide: Slide, ids: string[]): { slide: Slide; groupId: string | null } {
  const all = expandGroups(slide, ids)
  if (all.length < 2) return { slide, groupId: null }
  const groupId = newId('g')
  const members = slide.elements.filter((e) => all.includes(e.id)).map((e) => ({ ...e, groupId }))
  const lastIndex = Math.max(...all.map((id) => slide.elements.findIndex((e) => e.id === id)))
  const rest: SlideElement[] = []
  slide.elements.forEach((e, i) => {
    if (!all.includes(e.id)) rest.push(e)
    if (i === lastIndex) rest.push(...members)
  })
  return { slide: { ...slide, elements: rest }, groupId }
}

export function ungroupElements(slide: Slide, ids: string[]): Slide {
  const groups = new Set(slide.elements.filter((e) => ids.includes(e.id) && e.groupId).map((e) => e.groupId))
  if (!groups.size) return slide
  return {
    ...slide,
    elements: slide.elements.map((e) => {
      if (!e.groupId || !groups.has(e.groupId)) return e
      const { groupId: _g, ...rest } = e
      return rest as SlideElement
    })
  }
}

export type ZOrder = 'front' | 'back' | 'forward' | 'backward'

/** Cambia el orden de capas. Los grupos se mueven como un bloque. */
export function reorderElements(slide: Slide, ids: string[], how: ZOrder): Slide {
  const all = new Set(expandGroups(slide, ids))
  if (!all.size) return slide
  const els = slide.elements
  if (how === 'front') return { ...slide, elements: [...els.filter((e) => !all.has(e.id)), ...els.filter((e) => all.has(e.id))] }
  if (how === 'back') return { ...slide, elements: [...els.filter((e) => all.has(e.id)), ...els.filter((e) => !all.has(e.id))] }
  // Adelante/atrás: intercambia el bloque seleccionado con el bloque vecino (elemento o grupo).
  const blocks: SlideElement[][] = []
  for (const e of els) {
    const prev = blocks[blocks.length - 1]
    const sameBlock = prev && ((e.groupId && prev[0]!.groupId === e.groupId) || (all.has(e.id) && all.has(prev[0]!.id) && !e.groupId && !prev[0]!.groupId))
    if (sameBlock) prev.push(e)
    else blocks.push([e])
  }
  const isSel = (b: SlideElement[]) => all.has(b[0]!.id)
  if (how === 'forward') {
    for (let i = blocks.length - 2; i >= 0; i--) {
      if (isSel(blocks[i]!) && !isSel(blocks[i + 1]!)) [blocks[i], blocks[i + 1]] = [blocks[i + 1]!, blocks[i]!]
    }
  } else {
    for (let i = 1; i < blocks.length; i++) {
      if (isSel(blocks[i]!) && !isSel(blocks[i - 1]!)) [blocks[i], blocks[i - 1]] = [blocks[i - 1]!, blocks[i]!]
    }
  }
  return { ...slide, elements: blocks.flat() }
}

// ── Guías inteligentes ─────────────────────────────────────────────────────

export interface Guide {
  axis: 'x' | 'y'
  /** Posición de la guía en pt. */
  pos: number
}

export interface SnapResult {
  dx: number
  dy: number
  guides: Guide[]
}

/**
 * Ajusta una caja que se arrastra a los bordes y centros de la diapositiva y de los demás
 * elementos, si están a menos de `tolerance` pt. Devuelve el desplazamiento corrector y las
 * guías que hay que dibujar. Con `grid` (> 0) ajusta además a la cuadrícula.
 */
export function snapBox(box: Box, others: Box[], slide: { w: number; h: number }, tolerance: number, grid = 0): SnapResult {
  const xTargets: number[] = [0, slide.w / 2, slide.w]
  const yTargets: number[] = [0, slide.h / 2, slide.h]
  for (const o of others) {
    xTargets.push(o.x, o.x + o.w / 2, o.x + o.w)
    yTargets.push(o.y, o.y + o.h / 2, o.y + o.h)
  }
  const xs = [box.x, box.x + box.w / 2, box.x + box.w]
  const ys = [box.y, box.y + box.h / 2, box.y + box.h]
  const best = (vals: number[], targets: number[]) => {
    let d = Infinity
    for (const v of vals) for (const t of targets) if (Math.abs(t - v) < Math.abs(d)) d = t - v
    return Math.abs(d) <= tolerance ? d : null
  }
  let dx = best(xs, xTargets)
  let dy = best(ys, yTargets)
  if (dx === null && grid > 0) dx = Math.round(box.x / grid) * grid - box.x
  if (dy === null && grid > 0) dy = Math.round(box.y / grid) * grid - box.y
  const fx = dx ?? 0
  const fy = dy ?? 0
  const guides: Guide[] = []
  const eps = 0.5
  const moved = { x: box.x + fx, y: box.y + fy }
  for (const t of xTargets) {
    if ([moved.x, moved.x + box.w / 2, moved.x + box.w].some((v) => Math.abs(v - t) < eps) && !guides.some((g) => g.axis === 'x' && Math.abs(g.pos - t) < eps))
      guides.push({ axis: 'x', pos: t })
  }
  for (const t of yTargets) {
    if ([moved.y, moved.y + box.h / 2, moved.y + box.h].some((v) => Math.abs(v - t) < eps) && !guides.some((g) => g.axis === 'y' && Math.abs(g.pos - t) < eps))
      guides.push({ axis: 'y', pos: t })
  }
  return { dx: fx, dy: fy, guides }
}

// ── Redimensionar ──────────────────────────────────────────────────────────

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

/**
 * Nueva caja al arrastrar un tirador `dx, dy` (en el sistema girado del elemento).
 * Con `keepRatio` conserva la proporción. Nunca baja de `min` pt.
 */
export function resizeBox(start: Box & { rot: number }, handle: Handle, dx: number, dy: number, keepRatio: boolean, min = 4): Box {
  const r = (start.rot * Math.PI) / 180
  const cos = Math.cos(r)
  const sin = Math.sin(r)
  // Desplazamiento en coordenadas locales del elemento.
  const lx = dx * cos + dy * sin
  const ly = -dx * sin + dy * cos
  let left = 0
  let top = 0
  let right = start.w
  let bottom = start.h
  if (handle.includes('w')) left += lx
  if (handle.includes('e')) right += lx
  if (handle.includes('n')) top += ly
  if (handle.includes('s')) bottom += ly
  let w = right - left
  let h = bottom - top
  if (keepRatio && start.w > 0 && start.h > 0) {
    const ratio = start.w / start.h
    const corner = handle.length === 2
    if (corner) {
      if (Math.abs(w / start.w) > Math.abs(h / start.h)) h = w / ratio
      else w = h * ratio
    } else if (handle === 'e' || handle === 'w') h = w / ratio
    else w = h * ratio
    if (handle.includes('w')) left = right - w
    else right = left + w
    if (handle.includes('n')) top = bottom - h
    else if (handle === 'e' || handle === 'w') {
      const c = start.h / 2
      top = c - h / 2
      bottom = c + h / 2
    } else bottom = top + h
    if (handle === 'n' || handle === 's') {
      const c = start.w / 2
      left = c - w / 2
      right = c + w / 2
    }
  }
  // Tamaño mínimo (sin invertir el elemento).
  if (right - left < min) {
    if (handle.includes('w')) left = right - min
    else right = left + min
  }
  if (bottom - top < min) {
    if (handle.includes('n')) top = bottom - min
    else bottom = top + min
  }
  w = right - left
  h = bottom - top
  // El centro local cambia: se pasa de nuevo al sistema de la diapositiva.
  const lcx = (left + right) / 2 - start.w / 2
  const lcy = (top + bottom) / 2 - start.h / 2
  const cx = start.x + start.w / 2 + lcx * cos - lcy * sin
  const cy = start.y + start.h / 2 + lcx * sin + lcy * cos
  return { x: cx - w / 2, y: cy - h / 2, w, h }
}

/** Ángulo (grados, 0–359) al arrastrar el tirador de giro; con `step` ajusta a múltiplos. */
export function rotationFrom(center: { x: number; y: number }, pointer: { x: number; y: number }, step = 0): number {
  let deg = (Math.atan2(pointer.y - center.y, pointer.x - center.x) * 180) / Math.PI + 90
  if (step > 0) deg = Math.round(deg / step) * step
  return Math.round(((deg % 360) + 360) % 360)
}

// ── Diapositivas ───────────────────────────────────────────────────────────

/** Mueve las diapositivas indicadas para que queden antes del índice `to` (orden original). */
export function moveSlides(p: Presentation, ids: string[], to: number): Presentation {
  const set = new Set(ids)
  const moving = p.slides.filter((s) => set.has(s.id))
  if (!moving.length) return p
  const before = p.slides.slice(0, to).filter((s) => !set.has(s.id))
  const after = p.slides.slice(to).filter((s) => !set.has(s.id))
  return { ...p, slides: [...before, ...moving, ...after] }
}

export function duplicateSlides(p: Presentation, ids: string[]): { pres: Presentation; newIds: string[] } {
  const newIds: string[] = []
  const slides: Slide[] = []
  for (const s of p.slides) {
    slides.push(s)
    if (ids.includes(s.id)) {
      const copy = structuredClone(s)
      copy.id = newId('s')
      const groupMap = new Map<string, string>()
      copy.elements = copy.elements.map((e) => {
        const g = e.groupId ? (groupMap.get(e.groupId) ?? groupMap.set(e.groupId, newId('g')).get(e.groupId)) : undefined
        return { ...e, id: newId(), ...(g ? { groupId: g } : {}) }
      })
      newIds.push(copy.id)
      slides.push(copy)
    }
  }
  return { pres: { ...p, slides }, newIds }
}
