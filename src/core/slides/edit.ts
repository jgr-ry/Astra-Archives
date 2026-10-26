import {
  cloneElement,
  newId,
  para,
  slideHeight,
  slideWidth,
  textBody,
  type Align,
  type BulletKind,
  type ChartElement,
  type Fill,
  type LayoutId,
  type Line,
  type Paragraph,
  type Presentation,
  type Run,
  type ShapeElement,
  type Slide,
  type SlideElement,
  type TableCell,
  type TableElement
} from './model'
import { isLineGeom } from './geometry'
import { layoutPlaceholders } from './themes'

/**
 * Operaciones de edición puras que usa la interfaz: crear elementos, dar formato a todo el texto
 * de los elementos seleccionados, tablas y cambio de diseño. No mutan: devuelven objetos nuevos.
 */

export type RunProps = Omit<Run, 'text'>
export type ParaProps = Pick<Paragraph, 'align' | 'bullet' | 'level' | 'lineSpacing'>

// ── Elementos nuevos ───────────────────────────────────────────────────────

export function newTextBox(x: number, y: number, w: number, text = '', size = 20): ShapeElement {
  return {
    id: newId(),
    kind: 'shape',
    geom: 'rect',
    x,
    y,
    w,
    h: Math.round(size * 1.2 + 7.2 + 4),
    rot: 0,
    fill: { type: 'none' },
    line: { type: 'none' },
    textBox: true,
    text: textBody([para(text)], { autofit: 'grow', defaults: { size, color: 'tx1', font: '+mn-lt' } })
  }
}

export function newShape(geom: string, x: number, y: number, w: number, h: number): ShapeElement {
  const line = isLineGeom(geom)
  return {
    id: newId(),
    kind: 'shape',
    geom,
    x,
    y,
    w,
    h: line ? 0 : h,
    rot: 0,
    fill: line ? { type: 'none' } : { type: 'solid', color: 'accent1' },
    line: line ? { type: 'solid', color: 'accent1', width: 2 } : { type: 'none' },
    ...(line
      ? {}
      : { text: textBody([para('', { align: 'center' })], { anchor: 'middle', autofit: 'none', defaults: { size: 18, color: 'bg1', font: '+mn-lt' } }) })
  }
}

export function newTable(rows: number, cols: number, x: number, y: number, w: number): TableElement {
  const rowH = 36
  const border: Line = { type: 'solid', color: 'bg1', width: 1 }
  return {
    id: newId(),
    kind: 'table',
    x,
    y,
    w,
    h: rowH * rows,
    rot: 0,
    cols: Array.from({ length: cols }, () => w / cols),
    rows: Array.from({ length: rows }, (_, r) => ({
      h: rowH,
      cells: Array.from({ length: cols }, () => ({
        paragraphs: [{ runs: [], endRun: r === 0 ? { bold: true, color: 'bg1', size: 16 } : { size: 16, color: 'tx1' } }],
        fill: { type: 'solid', color: r === 0 ? 'accent1' : r % 2 === 1 ? 'bg2' : 'bg1' } as Fill,
        borders: { l: border, r: border, t: border, b: border }
      }))
    }))
  }
}

export function newChart(x: number, y: number, w: number, h: number): ChartElement {
  return {
    id: newId(),
    kind: 'chart',
    x,
    y,
    w,
    h,
    rot: 0,
    chartType: 'column',
    categories: ['Categoría 1', 'Categoría 2', 'Categoría 3', 'Categoría 4'],
    series: [
      { name: 'Serie 1', values: [4.3, 2.5, 3.5, 4.5] },
      { name: 'Serie 2', values: [2.4, 4.4, 1.8, 2.8] }
    ],
    showLegend: true,
    showValues: false
  }
}

/**
 * Número escrito en el editor de datos de un gráfico, en formato español o con punto decimal:
 * «1.234,5», «1234,5», «1.500» (mil quinientos: el punto agrupa miles si separa grupos de tres
 * cifras) o «2.5». Vacío es 0; si no es un número, NaN.
 */
export function parseChartNumber(v: string): number {
  const t = v.trim().replace(/[\s\u00a0\u202f]/g, '')
  if (!t) return 0
  if (t.includes(',')) return Number(t.replace(/\./g, '').replace(',', '.'))
  if (/^[-+]?\d{1,3}(\.\d{3})+$/.test(t)) return Number(t.replace(/\./g, ''))
  return Number(t)
}

/** Coloca una caja centrada en la diapositiva. */
export function centered(pres: Presentation, w: number, h: number): { x: number; y: number } {
  return { x: Math.round((slideWidth(pres) - w) / 2), y: Math.round((slideHeight(pres) - h) / 2) }
}

/** Tamaño de una imagen ajustado para caber en `maxW × maxH` sin deformarse. */
export function fitSize(w: number, h: number, maxW: number, maxH: number): { w: number; h: number } {
  const k = Math.min(1, maxW / Math.max(1, w), maxH / Math.max(1, h))
  return { w: Math.round(w * k), h: Math.round(h * k) }
}

/** Copia elementos con id nuevos (y grupos nuevos), desplazados. */
export function copyElements(els: SlideElement[], dx: number, dy: number): SlideElement[] {
  const groups = new Map<string, string>()
  return els.map((e) => {
    const g = e.groupId ? (groups.get(e.groupId) ?? groups.set(e.groupId, newId('g')).get(e.groupId)!) : undefined
    const c = cloneElement(e, { x: e.x + dx, y: e.y + dy })
    if (g) c.groupId = g
    else delete c.groupId
    return c
  })
}

// ── Formato de texto de elementos completos ────────────────────────────────

const mapParas = (ps: Paragraph[], fn: (p: Paragraph) => Paragraph) => ps.map(fn)

function withRunProps(p: Paragraph, props: RunProps): Paragraph {
  const clean = (r: RunProps) => {
    const out = { ...r, ...props }
    for (const k of Object.keys(props) as (keyof RunProps)[]) if (props[k] === undefined) delete out[k]
    return out
  }
  return { ...p, runs: p.runs.map((r) => ({ ...clean(r), text: r.text })), endRun: clean(p.endRun ?? {}) }
}

/** Aplica formato de carácter a todo el texto de un elemento (forma o tabla). */
export function formatElementText(el: SlideElement, props: RunProps): SlideElement {
  if (el.kind === 'shape' && el.text) {
    const defaults = { ...el.text.defaults, ...props }
    for (const k of Object.keys(props) as (keyof RunProps)[]) if (props[k] === undefined) delete defaults[k]
    return { ...el, text: { ...el.text, defaults, paragraphs: mapParas(el.text.paragraphs, (p) => withRunProps(p, props)) } }
  }
  if (el.kind === 'table') return { ...el, rows: el.rows.map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c, paragraphs: mapParas(c.paragraphs, (p) => withRunProps(p, props)) })) })) }
  return el
}

/** Aplica formato de párrafo a todos los párrafos de un elemento. */
export function formatElementParagraphs(el: SlideElement, props: Partial<ParaProps>): SlideElement {
  const apply = (p: Paragraph): Paragraph => {
    const out: Paragraph = { ...p, ...props }
    for (const k of Object.keys(props) as (keyof ParaProps)[]) if (props[k] === undefined) delete out[k]
    return out
  }
  if (el.kind === 'shape' && el.text) return { ...el, text: { ...el.text, paragraphs: mapParas(el.text.paragraphs, apply) } }
  if (el.kind === 'table') return { ...el, rows: el.rows.map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c, paragraphs: mapParas(c.paragraphs, apply) })) })) }
  return el
}

/** Formato efectivo del primer run de un elemento (para mostrarlo en la barra). */
export function elementTextFormat(el: SlideElement): RunProps & { align?: Align; bullet?: BulletKind } {
  if (el.kind === 'shape' && el.text) {
    const p = el.text.paragraphs[0]
    return { ...el.text.defaults, ...p?.endRun, ...p?.runs[0], align: p?.align ?? 'left', bullet: p?.bullet ?? 'none' }
  }
  if (el.kind === 'table') {
    const p = el.rows[0]?.cells[0]?.paragraphs[0]
    return { size: 18, color: 'tx1', ...p?.runs[0], align: p?.align ?? 'left', bullet: p?.bullet ?? 'none' }
  }
  return {}
}

export const hasText = (el: SlideElement) => (el.kind === 'shape' && !!el.text && !isLineGeom(el.geom)) || el.kind === 'table'

// ── Tablas ─────────────────────────────────────────────────────────────────

const emptyCellLike = (c: TableCell | undefined): TableCell => {
  const run = c?.paragraphs[0]?.runs[0]
  const fmt: RunProps = run ? { ...run } : { ...c?.paragraphs[0]?.endRun }
  delete (fmt as { text?: string }).text
  return {
    paragraphs: [{ runs: [], endRun: fmt }],
    ...(c?.fill ? { fill: c.fill } : {}),
    ...(c?.borders ? { borders: c.borders } : {}),
    ...(c?.anchor ? { anchor: c.anchor } : {})
  }
}

/** Deshace las combinaciones (las operaciones de filas y columnas trabajan sobre una rejilla simple). */
export function unmergeAll(t: TableElement): TableElement {
  if (!t.rows.some((r) => r.cells.some((c) => c.merged || (c.colSpan ?? 1) > 1 || (c.rowSpan ?? 1) > 1))) return t
  return {
    ...t,
    rows: t.rows.map((r) => ({
      ...r,
      cells: r.cells.map((c) => {
        const { colSpan: _c, rowSpan: _r, merged, ...rest } = c
        return merged ? { ...rest, paragraphs: [{ runs: [] }] } : rest
      })
    }))
  }
}

export const hasMerges = (t: TableElement) => t.rows.some((r) => r.cells.some((c) => c.merged || (c.colSpan ?? 1) > 1 || (c.rowSpan ?? 1) > 1))

export function insertRow(t0: TableElement, at: number): TableElement {
  const t = unmergeAll(t0)
  const src = t.rows[Math.min(Math.max(0, at === 0 ? 0 : at - 1), t.rows.length - 1)]
  // La fila nueva copia el formato de la vecina (sin el formato de encabezado si se inserta debajo).
  const model = at > 0 && at - 1 === 0 && t.rows.length > 1 ? t.rows[1] : src
  const row = { h: src?.h ?? 36, cells: t.cols.map((_, ci) => emptyCellLike(model?.cells[ci])) }
  const rows = [...t.rows.slice(0, at), row, ...t.rows.slice(at)]
  return { ...t, rows, h: t.h + row.h }
}

export function deleteRow(t0: TableElement, at: number): TableElement | null {
  const t = unmergeAll(t0)
  if (t.rows.length <= 1) return null
  const h = t.rows[at]?.h ?? 0
  return { ...t, rows: t.rows.filter((_, i) => i !== at), h: Math.max(10, t.h - h) }
}

export function insertCol(t0: TableElement, at: number): TableElement {
  const t = unmergeAll(t0)
  const ref = Math.min(Math.max(0, at === 0 ? 0 : at - 1), t.cols.length - 1)
  // Se reparte el ancho: la tabla mantiene su ancho total.
  const total = t.cols.reduce((a, b) => a + b, 0)
  const n = t.cols.length + 1
  const cols = [...t.cols.slice(0, at), total / n, ...t.cols.slice(at)].map((w, i) => (i === at ? w : (w * (total - total / n)) / total))
  return { ...t, cols, rows: t.rows.map((r) => ({ ...r, cells: [...r.cells.slice(0, at), emptyCellLike(r.cells[ref]), ...r.cells.slice(at)] })) }
}

export function deleteCol(t0: TableElement, at: number): TableElement | null {
  const t = unmergeAll(t0)
  if (t.cols.length <= 1) return null
  const total = t.cols.reduce((a, b) => a + b, 0)
  const rest = t.cols.filter((_, i) => i !== at)
  const sum = rest.reduce((a, b) => a + b, 0)
  return { ...t, cols: rest.map((w) => (w * total) / sum), rows: t.rows.map((r) => ({ ...r, cells: r.cells.filter((_, i) => i !== at) })) }
}

export function setCell(t: TableElement, r: number, c: number, cell: Partial<TableCell>): TableElement {
  return { ...t, rows: t.rows.map((row, ri) => (ri !== r ? row : { ...row, cells: row.cells.map((x, ci) => (ci === c ? { ...x, ...cell } : x)) })) }
}

/** Escala la tabla a una caja nueva (columnas y filas en proporción). */
export function scaleTable(t: TableElement, w: number, h: number): TableElement {
  const tw = t.cols.reduce((a, b) => a + b, 0) || 1
  const th = t.rows.reduce((a, r) => a + r.h, 0) || 1
  return { ...t, w, h, cols: t.cols.map((c) => (c * w) / tw), rows: t.rows.map((r) => ({ ...r, h: Math.max(8, (r.h * h) / th) })) }
}

/**
 * Reescala los elementos de una diapositiva hecha para el tamaño `from` al tamaño `to`: escala
 * uniforme (sin deformar) y centrada, como «Asegurar ajuste» de PowerPoint. El tamaño de letra no
 * cambia. Se usa al cambiar el tamaño de la presentación y al pegar diapositivas de otra de distinto
 * tamaño.
 */
export function rescaleSlide(slide: Slide, from: Presentation['size'], to: Presentation['size']): Slide {
  if (from.cx === to.cx && from.cy === to.cy) return slide
  const w0 = slideWidth({ size: from })
  const h0 = slideHeight({ size: from })
  const w1 = slideWidth({ size: to })
  const h1 = slideHeight({ size: to })
  const k = Math.min(w1 / w0, h1 / h0)
  const ox = (w1 - w0 * k) / 2
  const oy = (h1 - h0 * k) / 2
  const scaleEl = (e: SlideElement): SlideElement => {
    const base = { ...e, x: e.x * k + ox, y: e.y * k + oy, w: e.w * k, h: e.h * k }
    return e.kind === 'table' ? scaleTable(base as TableElement, base.w, base.h) : base
  }
  return { ...slide, elements: slide.elements.map(scaleEl) }
}

// ── Diseños ────────────────────────────────────────────────────────────────

/**
 * Cambia el diseño de una diapositiva: el contenido de los marcadores pasa a los marcadores
 * equivalentes del diseño nuevo (título → título, cuerpos en orden); lo que no tiene dónde ir se
 * conserva como cuadro de texto normal. Los marcadores vacíos que sobran se quitan.
 */
export function applyLayout(slide: Slide, layout: LayoutId, size: Presentation['size']): Slide {
  const fresh = layoutPlaceholders(layout, size)
  const old = slide.elements
  const used = new Set<string>()
  const textPh = (e: SlideElement): e is ShapeElement => e.kind === 'shape' && !!e.text
  const title = old.find((e) => e.placeholder === 'title' && textPh(e)) as ShapeElement | undefined
  const bodies = old.filter((e) => (e.placeholder === 'body' || e.placeholder === 'subTitle') && textPh(e)) as ShapeElement[]
  const pic = old.find((e) => e.placeholder === 'pic' && e.kind === 'image')
  const placed: SlideElement[] = fresh.map((ph) => {
    let prev: ShapeElement | undefined
    if (ph.placeholder === 'title') prev = title
    else if (ph.placeholder === 'body' || ph.placeholder === 'subTitle') prev = bodies.find((b) => !used.has(b.id))
    else if (ph.placeholder === 'pic' && pic && !used.has(pic.id)) {
      used.add(pic.id)
      return { ...pic, x: ph.x, y: ph.y, w: ph.w, h: ph.h }
    }
    if (!prev || !ph.text || used.has(prev.id)) return ph
    used.add(prev.id)
    // Se conserva el texto (y su formato de carácter); posición y estilo los da el diseño nuevo.
    const bulletOf = ph.text.paragraphs[0]?.bullet
    const paragraphs = prev.text!.paragraphs.map((p) => ({ ...p, bullet: p.bullet && p.bullet !== 'none' ? p.bullet : bulletOf, align: ph.text!.paragraphs[0]?.align }))
    return { ...ph, id: prev.id, text: { ...ph.text, paragraphs } }
  })
  const kept: SlideElement[] = []
  for (const e of old) {
    if (used.has(e.id)) continue
    const isPh = !!e.placeholder && e.placeholder !== 'other'
    if (isPh && e.kind === 'shape' && isEmptyPh(e)) continue
    // Los marcadores con contenido que ya no tienen sitio quedan como elementos normales.
    if (isPh) {
      const { placeholder: _p, ...rest } = e
      kept.push(rest as SlideElement)
    } else kept.push(e)
  }
  return { ...slide, layout, elements: [...kept, ...placed] }
}

function isEmptyPh(e: ShapeElement): boolean {
  return !e.text || e.text.paragraphs.every((p) => p.runs.every((r) => !r.text.trim()))
}

/** Reemplaza un elemento por id. */
export function replaceElement(slide: Slide, el: SlideElement): Slide {
  return { ...slide, elements: slide.elements.map((e) => (e.id === el.id ? el : e)) }
}

export function updateElements(slide: Slide, ids: Iterable<string>, fn: (e: SlideElement) => SlideElement): Slide {
  const set = new Set(ids)
  return { ...slide, elements: slide.elements.map((e) => (set.has(e.id) ? fn(e) : e)) }
}

export function updateSlide(p: Presentation, id: string, fn: (s: Slide) => Slide): Presentation {
  return { ...p, slides: p.slides.map((s) => (s.id === id ? fn(s) : s)) }
}
