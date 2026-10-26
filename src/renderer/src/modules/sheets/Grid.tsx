import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { MAX_COLS, MAX_ROWS, normRect, type Rect } from '@core/sheets/address'
import type { Book } from '@core/sheets/book'
import { SheetFormatter, validationAt } from '@core/sheets/cf'
import { getCell, usedRect, type Chart, type Sheet } from '@core/sheets/model'
import { expandToMerges } from '@core/sheets/ops'
import { Axis, COL_HEADER_H, colAxis, rowAxis, rowHeaderWidth } from './layout'
import { autoRowHeights } from './autoheight'
import { FONT_STACK, cellX, cellY, filterButtons, paint, rectBox, theme, type PaintInput } from './paint'
import { chartSvg } from './chartSvg'
import type { EditState, Move, Popup, Selection } from './types'

export interface GridHandle {
  focus(): void
  scrollTo(r: number, c: number): void
  /** Posición en pantalla (relativa a la ventana) de una celda, para anclar menús. */
  cellRect(r: number, c: number): DOMRect | null
}

export interface GridProps {
  book: Book
  sh: Sheet
  version: number
  zoom: number
  dark: boolean
  accent: string
  sel: Selection
  onSelect(sel: Selection): void
  editing: EditState | null
  copyRect: Rect | null
  refs: { rect: Rect; color: string }[]
  popup: Popup | null
  onPopupPick(i: number): void
  onStartEdit(mode: 'enter' | 'edit', text?: string): void
  onEditChange(text: string, caret: number): void
  onCommit(move: Move, opts: { ctrl: boolean; alt?: boolean; key?: 'enter' | 'tab' }): void
  onCancel(): void
  /** Teclas fuera de la edición; devuelve true si se atendió. */
  onKey(e: React.KeyboardEvent<HTMLTextAreaElement>): boolean
  /** Teclas durante la edición que el controlador quiera atender (F4, autocompletar). */
  onEditKey(e: React.KeyboardEvent<HTMLTextAreaElement>): boolean
  onCopy(e: React.ClipboardEvent, cut: boolean): void
  onPaste(e: React.ClipboardEvent): void
  onFill(src: Rect, target: Rect): void
  onResize(axis: 'row' | 'col', indices: number[], px: number | null): void
  onAutofit(axis: 'row' | 'col', indices: number[]): void
  onContextMenu(x: number, y: number, kind: 'cell' | 'row' | 'col'): void
  onFilterButton(r: number, c: number, x: number, y: number): void
  onValidationList(r: number, c: number, x: number, y: number): void
  onPickRef(rect: Rect, sheetName: string): void
  canPick(): boolean
  onChartChange(id: string, patch: Partial<Chart>): void
  onChartEdit(id: string): void
  onChartDelete(id: string): void
  onZoom(z: number): void
  onOpenLink(url: string): void
}

const EDGE = 4

function hasValue(sh: Sheet, r: number, c: number) {
  const cell = getCell(sh, r, c)
  return !!cell && (cell.v !== null || cell.f !== undefined)
}

export const Grid = forwardRef<GridHandle, GridProps>(function Grid(p, ref) {
  const { book, sh, zoom, sel } = p
  const wrap = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const [size, setSize] = useState({ w: 800, h: 500 })
  const [scroll, setScroll] = useState({ x: 0, y: 0 })
  const [extent, setExtent] = useState({ r: 200, c: 30 })
  const [fillPreview, setFillPreview] = useState<Rect | null>(null)
  const [dash, setDash] = useState(0)
  const [hoverNote, setHoverNote] = useState<{ x: number; y: number; text: string } | null>(null)
  const [cursor, setCursor] = useState('cell')
  const [chartSel, setChartSel] = useState<string | null>(null)
  const fmtRef = useRef<SheetFormatter | null>(null)
  if (!fmtRef.current || (fmtRef.current as unknown as { book: Book }).book !== book) fmtRef.current = new SheetFormatter(book)

  // Ejes (se rehacen al cambiar la hoja o la versión del libro).
  const axes = useMemo(() => {
    const cols = colAxis(sh)
    return { rows: rowAxis(sh, autoRowHeights(sh, cols)), cols }
  }, [sh, p.version]) // eslint-disable-line react-hooks/exhaustive-deps
  const { rows, cols } = axes
  const used = useMemo(() => usedRect(sh), [sh, p.version]) // eslint-disable-line react-hooks/exhaustive-deps
  const hdrW = Math.round(rowHeaderWidth(Math.max(extent.r, (used?.r2 ?? 0) + 1)) * Math.max(0.85, Math.min(zoom, 1.4)))

  // La zona desplazable crece con los datos y al acercarse al final.
  useEffect(() => {
    setExtent((e) => ({ r: Math.max(e.r, (used?.r2 ?? 0) + 60, sel.active.r + 30), c: Math.max(e.c, (used?.c2 ?? 0) + 12, sel.active.c + 8) }))
  }, [used, sel.active.r, sel.active.c])

  const scrollX = scroll.x / zoom
  const scrollY = scroll.y / zoom
  const input0: PaintInput = {
    book,
    sh,
    rows,
    cols,
    zoom,
    scrollX,
    scrollY,
    width: size.w,
    height: size.h,
    hdrW,
    sel,
    copyRect: p.copyRect,
    refs: p.refs,
    editing: p.editing ? { r: p.editing.r, c: p.editing.c } : null,
    fmt: fmtRef.current!,
    dark: p.dark,
    dash,
    fillPreview
  }
  const pin = useRef(input0)
  pin.current = input0

  // Tamaño
  useLayoutEffect(() => {
    const el = scroller.current!
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Dibujo
  useLayoutEffect(() => {
    const cv = canvas.current
    if (!cv) return
    const dpr = window.devicePixelRatio || 1
    if (cv.width !== Math.round(size.w * dpr) || cv.height !== Math.round(size.h * dpr)) {
      cv.width = Math.round(size.w * dpr)
      cv.height = Math.round(size.h * dpr)
      cv.style.width = `${size.w}px`
      cv.style.height = `${size.h}px`
    }
    const ctx = cv.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    paint(ctx, input0, theme(p.dark, p.accent))
  })

  // Hormigas de «copiar».
  useEffect(() => {
    if (!p.copyRect) return
    const t = window.setInterval(() => setDash((d) => (d + 1) % 16), 90)
    return () => window.clearInterval(t)
  }, [p.copyRect])

  const contentW = cols.pos(extent.c)
  const contentH = rows.pos(extent.r)

  const onScroll = () => {
    const el = scroller.current!
    setScroll({ x: el.scrollLeft, y: el.scrollTop })
    if (el.scrollTop + el.clientHeight > el.scrollHeight - el.clientHeight) setExtent((e) => ({ ...e, r: Math.min(MAX_ROWS, e.r + 200) }))
    if (el.scrollLeft + el.clientWidth > el.scrollWidth - el.clientWidth) setExtent((e) => ({ ...e, c: Math.min(MAX_COLS, e.c + 20) }))
  }

  const scrollToCell = useCallback(
    (r: number, c: number) => {
      const el = scroller.current
      if (!el) return
      const fr = sh.freeze.rows
      const fc = sh.freeze.cols
      const viewW = (el.clientWidth - hdrW) / zoom
      const viewH = (el.clientHeight - COL_HEADER_H) / zoom
      if (c >= fc) {
        const x1 = cols.pos(c) - cols.pos(fc)
        const x2 = x1 + cols.size(c)
        const visW = viewW - cols.pos(fc)
        let sx = el.scrollLeft / zoom
        if (x1 < sx) sx = x1
        else if (x2 > sx + visW) sx = x2 - visW
        el.scrollLeft = Math.max(0, sx * zoom)
      }
      if (r >= fr) {
        const y1 = rows.pos(r) - rows.pos(fr)
        const y2 = y1 + rows.size(r)
        const visH = viewH - rows.pos(fr)
        let sy = el.scrollTop / zoom
        if (y1 < sy) sy = y1
        else if (y2 > sy + visH) sy = y2 - visH
        el.scrollTop = Math.max(0, sy * zoom)
      }
    },
    [cols, rows, sh, hdrW, zoom]
  )

  useImperativeHandle(
    ref,
    () => ({
      focus: () => input.current?.focus({ preventScroll: true }),
      scrollTo: (r, c) => {
        setExtent((e) => ({ r: Math.max(e.r, r + 30), c: Math.max(e.c, c + 8) }))
        requestAnimationFrame(() => scrollToCell(r, c))
      },
      cellRect: (r, c) => {
        const box = wrap.current?.getBoundingClientRect()
        if (!box) return null
        const b = rectBox(pin.current, { r1: r, c1: c, r2: r, c2: c })
        return new DOMRect(box.left + b.x, box.top + b.y, b.w, b.h)
      }
    }),
    [scrollToCell]
  )

  // Mantener visible la celda activa cuando se mueve con el teclado.
  const lastActive = useRef(sel.active)
  useEffect(() => {
    if (lastActive.current.r !== sel.active.r || lastActive.current.c !== sel.active.c) {
      lastActive.current = sel.active
      scrollToCell(sel.active.r, sel.active.c)
    }
  }, [sel.active, scrollToCell])

  /* ── Coordenadas ─────────────────────────────────────────────────────── */

  const toLocal = (e: { clientX: number; clientY: number }) => {
    const box = wrap.current!.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top }
  }
  const colAt = (x: number) => {
    const fc = sh.freeze.cols
    const fw = cols.pos(fc) * zoom
    const cx = x - hdrW < fw ? (x - hdrW) / zoom : (x - hdrW) / zoom + scrollX
    return cols.visible(cols.index(Math.max(0, cx)), 1)
  }
  const rowAt = (y: number) => {
    const fr = sh.freeze.rows
    const fh = rows.pos(fr) * zoom
    const cy = y - COL_HEADER_H < fh ? (y - COL_HEADER_H) / zoom : (y - COL_HEADER_H) / zoom + scrollY
    return rows.visible(rows.index(Math.max(0, cy)), 1)
  }
  /** Borde de columna/fila cerca del puntero en la cabecera. */
  const colEdge = (x: number): number | null => {
    const c = colAt(x)
    const right = cellX(pin.current, c) + cols.size(c) * zoom
    if (Math.abs(x - right) <= EDGE) return c
    const left = cellX(pin.current, c)
    if (Math.abs(x - left) <= EDGE && c > 0) {
      let prev = c - 1
      while (prev > 0 && cols.size(prev) === 0) prev--
      return prev
    }
    return null
  }
  const rowEdge = (y: number): number | null => {
    const r = rowAt(y)
    const bottom = cellY(pin.current, r) + rows.size(r) * zoom
    if (Math.abs(y - bottom) <= EDGE) return r
    const top = cellY(pin.current, r)
    if (Math.abs(y - top) <= EDGE && r > 0) {
      let prev = r - 1
      while (prev > 0 && rows.size(prev) === 0) prev--
      return prev
    }
    return null
  }

  const lastRange = sel.ranges[sel.ranges.length - 1]!
  const fillHandleHit = (x: number, y: number) => {
    if (p.editing) return false
    const b = rectBox(pin.current, lastRange)
    return Math.abs(x - (b.x + b.w)) <= 5 && Math.abs(y - (b.y + b.h)) <= 5
  }

  const validationButton = useMemo(() => {
    if (p.editing) return null
    const v = validationAt(sh, sel.active.r, sel.active.c)
    if (!v || v.type !== 'list' || v.showDropdown === false) return null
    return v
  }, [sh, sel.active, p.editing, p.version]) // eslint-disable-line react-hooks/exhaustive-deps
  const vbBox = () => {
    const m = expandToMerges(sh, { r1: sel.active.r, c1: sel.active.c, r2: sel.active.r, c2: sel.active.c })
    const b = rectBox(pin.current, m)
    const s = Math.min(18, b.h)
    return { x: b.x + b.w + 1, y: b.y + b.h - s, w: 16, h: s }
  }

  /* ── Ratón ───────────────────────────────────────────────────────────── */

  const drag = useRef<null | { kind: string; [k: string]: unknown }>(null)

  const withSelection = (r: number, c: number, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }, base = sel): Selection => {
    if (e.shiftKey) {
      const anchor = base.active
      const rect = expandToMerges(sh, normRect({ r1: anchor.r, c1: anchor.c, r2: r, c2: c }))
      return { active: anchor, ranges: [...base.ranges.slice(0, -1), rect] }
    }
    const rect = expandToMerges(sh, { r1: r, c1: c, r2: r, c2: c })
    if (e.ctrlKey || e.metaKey) return { active: { r, c }, ranges: [...base.ranges, rect] }
    return { active: { r, c }, ranges: [rect] }
  }

  const autoScroll = useRef(0)
  const edgeScroll = (x: number, y: number) => {
    const el = scroller.current!
    const dx = x > size.w - 10 ? 20 : x < hdrW + 4 && el.scrollLeft > 0 ? -20 : 0
    const dy = y > size.h - 10 ? 20 : y < COL_HEADER_H + 4 && el.scrollTop > 0 ? -20 : 0
    if (dx) el.scrollLeft += dx
    if (dy) el.scrollTop += dy
  }

  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button === 2) return
    const { x, y } = toLocal(e)
    // Barras de desplazamiento
    const el = scroller.current!
    if (x >= el.clientWidth || y >= el.clientHeight) return
    setChartSel(null)

    // Esquina: seleccionar todo
    if (x < hdrW && y < COL_HEADER_H) {
      e.preventDefault()
      p.onSelect({ active: { r: 0, c: 0 }, ranges: [{ r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 }] })
      input.current?.focus({ preventScroll: true })
      return
    }

    // Cabecera de columnas
    if (y < COL_HEADER_H) {
      e.preventDefault()
      const edge = colEdge(x)
      if (edge !== null) {
        drag.current = { kind: 'colsize', index: edge, start: x, size: cols.size(edge) }
      } else {
        const c = colAt(x)
        if (p.editing && p.canPick()) {
          p.onPickRef({ r1: 0, c1: c, r2: MAX_ROWS - 1, c2: c }, sh.name)
          drag.current = { kind: 'pickcol', from: c }
        } else {
          if (p.editing) p.onCommit('none', { ctrl: false })
          const full = (c1: number, c2: number): Rect => ({ r1: 0, c1: Math.min(c1, c2), r2: MAX_ROWS - 1, c2: Math.max(c1, c2) })
          const anchor = e.shiftKey ? sel.active.c : c
          const top = sh.freeze.rows ? 0 : rows.visible(rows.index(scrollY), 1)
          const next: Selection = e.ctrlKey || e.metaKey ? { active: { r: top, c }, ranges: [...sel.ranges, full(c, c)] } : { active: e.shiftKey ? sel.active : { r: top, c }, ranges: [full(anchor, c)] }
          p.onSelect(next)
          drag.current = { kind: 'cols', anchor, base: next }
        }
      }
      input.current?.focus({ preventScroll: true })
      return
    }

    // Cabecera de filas
    if (x < hdrW) {
      e.preventDefault()
      const edge = rowEdge(y)
      if (edge !== null) {
        drag.current = { kind: 'rowsize', index: edge, start: y, size: rows.size(edge) }
      } else {
        const r = rowAt(y)
        if (p.editing && p.canPick()) {
          p.onPickRef({ r1: r, c1: 0, r2: r, c2: MAX_COLS - 1 }, sh.name)
          drag.current = { kind: 'pickrow', from: r }
        } else {
          if (p.editing) p.onCommit('none', { ctrl: false })
          const full = (r1: number, r2: number): Rect => ({ r1: Math.min(r1, r2), c1: 0, r2: Math.max(r1, r2), c2: MAX_COLS - 1 })
          const anchor = e.shiftKey ? sel.active.r : r
          const left = sh.freeze.cols ? 0 : cols.visible(cols.index(scrollX), 1)
          const next: Selection = e.ctrlKey || e.metaKey ? { active: { r, c: left }, ranges: [...sel.ranges, full(r, r)] } : { active: e.shiftKey ? sel.active : { r, c: left }, ranges: [full(anchor, r)] }
          p.onSelect(next)
          drag.current = { kind: 'rows', anchor, base: next }
        }
      }
      input.current?.focus({ preventScroll: true })
      return
    }

    const r = rowAt(y)
    const c = colAt(x)

    // Elegir una referencia mientras se escribe una fórmula
    if (p.editing && p.canPick()) {
      e.preventDefault()
      p.onPickRef(expandToMerges(sh, { r1: r, c1: c, r2: r, c2: c }), sh.name)
      drag.current = { kind: 'pick', anchor: { r, c } }
      return
    }

    // Botón de la lista de validación
    if (validationButton) {
      const b = vbBox()
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        e.preventDefault()
        const box = wrap.current!.getBoundingClientRect()
        p.onValidationList(sel.active.r, sel.active.c, box.left + b.x + b.w, box.top + b.y + b.h)
        return
      }
    }

    // Botones de filtro
    for (const b of filterButtons(pin.current)) {
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        e.preventDefault()
        const box = wrap.current!.getBoundingClientRect()
        p.onFilterButton(b.r, b.c, box.left + b.x, box.top + b.y + b.h + 2)
        return
      }
    }

    if (fillHandleHit(x, y)) {
      e.preventDefault()
      drag.current = { kind: 'fill', src: lastRange }
      return
    }

    if (p.editing) p.onCommit('none', { ctrl: false })

    // Ctrl + clic en un hipervínculo
    const cell = getCell(sh, r, c)
    if ((e.ctrlKey || e.metaKey) && cell?.link) {
      e.preventDefault()
      p.onOpenLink(cell.link)
      return
    }

    e.preventDefault()
    const next = withSelection(r, c, e)
    p.onSelect(next)
    drag.current = { kind: 'cells', anchor: e.shiftKey ? sel.active : { r, c }, base: next }
    input.current?.focus({ preventScroll: true })
  }

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const d = drag.current
      if (!d || !wrap.current) return
      const { x, y } = toLocal(e)
      window.clearInterval(autoScroll.current)
      if (d.kind === 'cells' || d.kind === 'pick' || d.kind === 'fill') {
        edgeScroll(x, y)
        autoScroll.current = window.setInterval(() => edgeScroll(x, y), 60)
      }
      switch (d.kind) {
        case 'colsize': {
          const px = Math.max(0, (d.size as number) + (x - (d.start as number)) / zoom)
          setCursor('col-resize')
          setFillPreview(null)
          drag.current = { ...d, px }
          // Vista previa: se aplica al soltar.
          setGuide({ axis: 'col', pos: x })
          break
        }
        case 'rowsize': {
          const px = Math.max(0, (d.size as number) + (y - (d.start as number)) / zoom)
          drag.current = { ...d, px }
          setGuide({ axis: 'row', pos: y })
          break
        }
        case 'cols': {
          const c = colAt(Math.max(hdrW + 1, x))
          const anchor = d.anchor as number
          const base = d.base as Selection
          p.onSelect({ active: base.active, ranges: [...base.ranges.slice(0, -1), { r1: 0, c1: Math.min(anchor, c), r2: MAX_ROWS - 1, c2: Math.max(anchor, c) }] })
          break
        }
        case 'rows': {
          const r = rowAt(Math.max(COL_HEADER_H + 1, y))
          const anchor = d.anchor as number
          const base = d.base as Selection
          p.onSelect({ active: base.active, ranges: [...base.ranges.slice(0, -1), { r1: Math.min(anchor, r), c1: 0, r2: Math.max(anchor, r), c2: MAX_COLS - 1 }] })
          break
        }
        case 'cells': {
          const r = rowAt(Math.max(COL_HEADER_H + 1, y))
          const c = colAt(Math.max(hdrW + 1, x))
          const a = d.anchor as { r: number; c: number }
          const base = d.base as Selection
          const rect = expandToMerges(sh, normRect({ r1: a.r, c1: a.c, r2: r, c2: c }))
          p.onSelect({ active: base.active, ranges: [...base.ranges.slice(0, -1), rect] })
          break
        }
        case 'pick': {
          const r = rowAt(Math.max(COL_HEADER_H + 1, y))
          const c = colAt(Math.max(hdrW + 1, x))
          const a = d.anchor as { r: number; c: number }
          p.onPickRef(expandToMerges(sh, normRect({ r1: a.r, c1: a.c, r2: r, c2: c })), sh.name)
          break
        }
        case 'pickcol': {
          const c = colAt(Math.max(hdrW + 1, x))
          const from = d.from as number
          p.onPickRef({ r1: 0, c1: Math.min(from, c), r2: MAX_ROWS - 1, c2: Math.max(from, c) }, sh.name)
          break
        }
        case 'pickrow': {
          const r = rowAt(Math.max(COL_HEADER_H + 1, y))
          const from = d.from as number
          p.onPickRef({ r1: Math.min(from, r), c1: 0, r2: Math.max(from, r), c2: MAX_COLS - 1 }, sh.name)
          break
        }
        case 'fill': {
          const src = d.src as Rect
          const r = rowAt(Math.max(COL_HEADER_H + 1, y))
          const c = colAt(Math.max(hdrW + 1, x))
          const dr = r > src.r2 ? r - src.r2 : r < src.r1 ? r - src.r1 : 0
          const dc = c > src.c2 ? c - src.c2 : c < src.c1 ? c - src.c1 : 0
          let target: Rect = src
          if (Math.abs(dr) >= Math.abs(dc) && dr !== 0) target = dr > 0 ? { ...src, r2: r } : { ...src, r1: r }
          else if (dc !== 0) target = dc > 0 ? { ...src, c2: c } : { ...src, c1: c }
          setFillPreview(target === src ? null : target)
          drag.current = { ...d, target }
          break
        }
        case 'chart': {
          const dx = (e.clientX - (d.sx as number)) / zoom
          const dy = (e.clientY - (d.sy as number)) / zoom
          setChartDrag({ id: d.id as string, dx, dy, mode: d.mode as 'move' | 'size' })
          break
        }
      }
    }
    const onUp = (e: MouseEvent) => {
      window.clearInterval(autoScroll.current)
      const d = drag.current
      drag.current = null
      setGuide(null)
      if (!d) return
      if (d.kind === 'colsize' && d.px !== undefined) {
        const idx = d.index as number
        const targets = sel.ranges.some((r) => r.r1 === 0 && r.r2 >= MAX_ROWS - 1 && idx >= r.c1 && idx <= r.c2)
          ? sel.ranges.filter((r) => r.r1 === 0 && r.r2 >= MAX_ROWS - 1).flatMap((r) => Array.from({ length: Math.min(r.c2, r.c1 + 500) - r.c1 + 1 }, (_, i) => r.c1 + i))
          : [idx]
        p.onResize('col', targets, Math.round(d.px as number))
      } else if (d.kind === 'rowsize' && d.px !== undefined) {
        const idx = d.index as number
        const targets = sel.ranges.some((r) => r.c1 === 0 && r.c2 >= MAX_COLS - 1 && idx >= r.r1 && idx <= r.r2)
          ? sel.ranges.filter((r) => r.c1 === 0 && r.c2 >= MAX_COLS - 1).flatMap((r) => Array.from({ length: Math.min(r.r2, r.r1 + 5000) - r.r1 + 1 }, (_, i) => r.r1 + i))
          : [idx]
        p.onResize('row', targets, Math.round(d.px as number))
      } else if (d.kind === 'fill') {
        setFillPreview(null)
        const target = d.target as Rect | undefined
        if (target) p.onFill(d.src as Rect, target)
      } else if (d.kind === 'chart') {
        const cd = chartDragRef.current
        setChartDrag(null)
        const ch = sh.charts.find((x) => x.id === d.id)
        if (ch && cd && (Math.abs(cd.dx) > 1 || Math.abs(cd.dy) > 1)) {
          if (cd.mode === 'size') p.onChartChange(ch.id, { anchor: { ...ch.anchor, w: Math.max(120, ch.anchor.w + cd.dx), h: Math.max(90, ch.anchor.h + cd.dy) } })
          else {
            const x = cols.pos(ch.anchor.c) + ch.anchor.dx + cd.dx
            const y = rows.pos(ch.anchor.r) + ch.anchor.dy + cd.dy
            const c = cols.index(Math.max(0, x))
            const r = rows.index(Math.max(0, y))
            p.onChartChange(ch.id, { anchor: { ...ch.anchor, c, r, dx: Math.round(Math.max(0, x) - cols.pos(c)), dy: Math.round(Math.max(0, y) - rows.pos(r)) } })
          }
        }
      }
      void e
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  })

  const [guide, setGuide] = useState<{ axis: 'row' | 'col'; pos: number } | null>(null)
  const [chartDrag, setChartDrag] = useState<{ id: string; dx: number; dy: number; mode: 'move' | 'size' } | null>(null)
  const chartDragRef = useRef(chartDrag)
  chartDragRef.current = chartDrag

  const onHover = (e: React.MouseEvent) => {
    if (drag.current) return
    const { x, y } = toLocal(e)
    let cur = 'cell'
    let note: typeof hoverNote = null
    if (y < COL_HEADER_H && x >= hdrW) cur = colEdge(x) !== null ? 'col-resize' : 's-resize'
    else if (x < hdrW && y >= COL_HEADER_H) cur = rowEdge(y) !== null ? 'row-resize' : 'e-resize'
    else if (x >= hdrW && y >= COL_HEADER_H) {
      if (fillHandleHit(x, y)) cur = 'crosshair'
      else if (filterButtons(pin.current).some((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)) cur = 'pointer'
      else {
        const r = rowAt(y)
        const c = colAt(x)
        const cell = getCell(sh, r, c)
        if (cell?.note) {
          const b = rectBox(pin.current, { r1: r, c1: c, r2: r, c2: c })
          note = { x: b.x + b.w + 4, y: b.y, text: cell.note }
        }
        if (cell?.link && (e.ctrlKey || e.metaKey)) cur = 'pointer'
      }
    }
    setCursor(cur)
    if (note?.text !== hoverNote?.text || note?.x !== hoverNote?.x) setHoverNote(note)
  }

  const onDoubleClick = (e: React.MouseEvent) => {
    const { x, y } = toLocal(e)
    if (y < COL_HEADER_H && x >= hdrW) {
      const edge = colEdge(x)
      if (edge !== null) {
        const fullSel = sel.ranges.filter((r) => r.r1 === 0 && r.r2 >= MAX_ROWS - 1 && edge >= r.c1 && edge <= r.c2)
        p.onAutofit('col', fullSel.length ? fullSel.flatMap((r) => Array.from({ length: Math.min(r.c2, r.c1 + 200) - r.c1 + 1 }, (_, i) => r.c1 + i)) : [edge])
      }
      return
    }
    if (x < hdrW && y >= COL_HEADER_H) {
      const edge = rowEdge(y)
      if (edge !== null) p.onAutofit('row', [edge])
      return
    }
    if (x >= hdrW && y >= COL_HEADER_H && !p.editing) {
      const r = rowAt(y)
      const c = colAt(x)
      if (r === sel.active.r && c === sel.active.c) p.onStartEdit('edit')
    }
  }

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    const { x, y } = toLocal(e)
    if (p.editing) return
    let kind: 'cell' | 'row' | 'col' = 'cell'
    if (y < COL_HEADER_H && x >= hdrW) {
      kind = 'col'
      const c = colAt(x)
      if (!sel.ranges.some((r) => r.r1 === 0 && r.r2 >= MAX_ROWS - 1 && c >= r.c1 && c <= r.c2)) p.onSelect({ active: { r: 0, c }, ranges: [{ r1: 0, c1: c, r2: MAX_ROWS - 1, c2: c }] })
    } else if (x < hdrW && y >= COL_HEADER_H) {
      kind = 'row'
      const r = rowAt(y)
      if (!sel.ranges.some((s) => s.c1 === 0 && s.c2 >= MAX_COLS - 1 && r >= s.r1 && r <= s.r2)) p.onSelect({ active: { r, c: 0 }, ranges: [{ r1: r, c1: 0, r2: r, c2: MAX_COLS - 1 }] })
    } else if (x >= hdrW && y >= COL_HEADER_H) {
      const r = rowAt(y)
      const c = colAt(x)
      if (!sel.ranges.some((s) => r >= s.r1 && r <= s.r2 && c >= s.c1 && c <= s.c2)) p.onSelect(withSelection(r, c, { shiftKey: false, ctrlKey: false, metaKey: false }))
    }
    input.current?.focus({ preventScroll: true })
    p.onContextMenu(e.clientX, e.clientY, kind)
  }

  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey) {
      e.preventDefault()
      p.onZoom(Math.max(0.25, Math.min(4, Math.round((zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)) * 100) / 100)))
    }
  }
  useEffect(() => {
    const el = scroller.current!
    const block = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault()
    }
    el.addEventListener('wheel', block, { passive: false })
    return () => el.removeEventListener('wheel', block)
  }, [])

  /* ── Editor de celda ─────────────────────────────────────────────────── */

  const ed = p.editing
  const editBox = useMemo(() => {
    const target = ed ? { r: ed.r, c: ed.c } : sel.active
    const m = expandToMerges(sh, { r1: target.r, c1: target.c, r2: target.r, c2: target.c })
    return rectBox(input0, m)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ed?.r, ed?.c, sel.active, scroll, zoom, axes, size, hdrW])
  const editCell = ed ? getCell(sh, ed.r, ed.c) : undefined
  const editStyle = editCell?.s ?? (ed ? sh.colStyles.get(ed.c) : undefined)

  // Colocar el cursor donde pida el controlador.
  useLayoutEffect(() => {
    const el = input.current
    if (!el || !ed) return
    if (document.activeElement !== el && ed.source === 'cell') el.focus({ preventScroll: true })
    if (ed.source === 'cell') el.setSelectionRange(ed.caret, ed.caret)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ed?.caretSeq])

  // Ancho del editor: crece hacia la derecha con el texto (sin ajustar).
  const [editW, setEditW] = useState(0)
  useLayoutEffect(() => {
    if (!ed) return
    const cv = document.createElement('canvas').getContext('2d')!
    const px = ((editStyle?.font?.size ?? 11) * 4) / 3 * zoom
    cv.font = `${editStyle?.font?.b ? '700 ' : ''}${px}px ${FONT_STACK(editStyle?.font?.name)}`
    const longest = Math.max(...ed.text.split('\n').map((l) => cv.measureText(l).width))
    setEditW(Math.min(size.w - editBox.x - 4, Math.max(editBox.w, longest + 14)))
  }, [ed?.text, editBox, zoom, editStyle, size.w]) // eslint-disable-line react-hooks/exhaustive-deps

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (chartSel && !ed && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault()
      p.onChartDelete(chartSel)
      setChartSel(null)
      return
    }
    if (!ed) {
      if (p.onKey(e)) return
      return
    }
    if (p.onEditKey(e)) return
    if (e.key === 'Enter' && !e.altKey) {
      e.preventDefault()
      p.onCommit(e.shiftKey ? 'up' : 'down', { ctrl: e.ctrlKey || e.metaKey, key: 'enter' })
    } else if (e.key === 'Enter' && e.altKey) {
      e.preventDefault()
      const el = e.currentTarget
      const s = el.selectionStart
      const text = ed.text.slice(0, s) + '\n' + ed.text.slice(el.selectionEnd)
      p.onEditChange(text, s + 1)
      requestAnimationFrame(() => el.setSelectionRange(s + 1, s + 1))
    } else if (e.key === 'Tab') {
      e.preventDefault()
      p.onCommit(e.shiftKey ? 'left' : 'right', { ctrl: false, key: 'tab' })
    } else if (e.key === 'Escape') {
      e.preventDefault()
      p.onCancel()
    } else if (ed.mode === 'enter' && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && !p.canPick()) {
      e.preventDefault()
      p.onCommit(e.key === 'ArrowUp' ? 'up' : e.key === 'ArrowDown' ? 'down' : e.key === 'ArrowLeft' ? 'left' : 'right', { ctrl: false })
    }
  }

  const composing = useRef(false)
  const onInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget
    if (!ed) {
      if (composing.current) return
      const text = el.value
      if (text) p.onStartEdit('enter', text)
      return
    }
    p.onEditChange(el.value, el.selectionStart)
  }

  /* ── Gráficos ────────────────────────────────────────────────────────── */

  const charts = useMemo(
    () => sh.charts.map((ch) => ({ ch, svg: chartSvg(book.wb, sh, ch, Math.round(ch.anchor.w), Math.round(ch.anchor.h)) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sh, p.version]
  )

  const validationBox = validationButton ? vbBox() : null
  const promptText = useMemo(() => {
    if (p.editing) return null
    const v = validationAt(sh, sel.active.r, sel.active.c)
    return v?.prompt ? { title: v.promptTitle, text: v.prompt } : null
  }, [sh, sel.active, p.editing, p.version]) // eslint-disable-line react-hooks/exhaustive-deps
  const promptBox = promptText ? rectBox(input0, expandToMerges(sh, { r1: sel.active.r, c1: sel.active.c, r2: sel.active.r, c2: sel.active.c })) : null
  const fw = cols.pos(sh.freeze.cols) * zoom
  const fh = rows.pos(sh.freeze.rows) * zoom

  return (
    <div className="sg" ref={wrap} style={{ cursor }}>
      <canvas ref={canvas} className="sg-canvas" aria-hidden="true" />
      <div
        ref={scroller}
        className="sg-scroll"
        onScroll={onScroll}
        onMouseDown={onMouseDown}
        onMouseMove={onHover}
        onMouseLeave={() => setHoverNote(null)}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
        onWheel={onWheel}
      >
        <div style={{ width: hdrW + contentW * zoom, height: COL_HEADER_H + contentH * zoom }} />
      </div>

      {/* Gráficos */}
      <div className="sg-charts" style={{ left: hdrW, top: COL_HEADER_H, width: Math.max(0, size.w - hdrW), height: Math.max(0, size.h - COL_HEADER_H) }}>
        {charts.map(({ ch, svg }) => {
          const drag0 = chartDrag?.id === ch.id ? chartDrag : null
          const x = (cols.pos(ch.anchor.c) + ch.anchor.dx + (drag0?.mode === 'move' ? drag0.dx : 0)) * zoom - (ch.anchor.c >= sh.freeze.cols ? scroll.x : 0)
          const y = (rows.pos(ch.anchor.r) + ch.anchor.dy + (drag0?.mode === 'move' ? drag0.dy : 0)) * zoom - (ch.anchor.r >= sh.freeze.rows ? scroll.y : 0)
          const w = (ch.anchor.w + (drag0?.mode === 'size' ? drag0.dx : 0)) * zoom
          const h = (ch.anchor.h + (drag0?.mode === 'size' ? drag0.dy : 0)) * zoom
          if (x + w < fw - 4 && ch.anchor.c >= sh.freeze.cols && y + h < fh - 4) return null
          return (
            <div
              key={ch.id}
              className={`sg-chart${chartSel === ch.id ? ' is-selected' : ''}`}
              style={{ left: x, top: y, width: w, height: h }}
              role="img"
              aria-label={`Gráfico${ch.title ? `: ${ch.title}` : ''}`}
              data-chart={ch.id}
              onMouseDown={(e) => {
                e.stopPropagation()
                e.preventDefault()
                if (p.editing) p.onCommit('none', { ctrl: false })
                setChartSel(ch.id)
                input.current?.focus({ preventScroll: true })
                drag.current = { kind: 'chart', id: ch.id, sx: e.clientX, sy: e.clientY, mode: (e.target as HTMLElement).classList.contains('sg-chart-size') ? 'size' : 'move' }
              }}
              onDoubleClick={(e) => {
                e.stopPropagation()
                p.onChartEdit(ch.id)
              }}
            >
              <div className="sg-chart-svg" style={{ transform: `scale(${w / ch.anchor.w}, ${h / ch.anchor.h})` }} dangerouslySetInnerHTML={{ __html: svg }} />
              {chartSel === ch.id && <span className="sg-chart-size" />}
            </div>
          )
        })}
      </div>

      {guide && <div className={`sg-guide sg-guide-${guide.axis}`} style={guide.axis === 'col' ? { left: guide.pos } : { top: guide.pos }} />}

      {validationBox && (
        <div className="sg-dv-btn" style={{ left: validationBox.x, top: validationBox.y, height: validationBox.h }} aria-hidden="true">
          ▾
        </div>
      )}

      {promptText && promptBox && !hoverNote && (
        <div className="sg-note sg-prompt" role="note" style={{ left: Math.min(promptBox.x + 8, size.w - 240), top: promptBox.y + promptBox.h + 4 }}>
          {promptText.title && <strong>{promptText.title}</strong>}
          {promptText.text}
        </div>
      )}

      {hoverNote && !p.editing && (
        <div className="sg-note" style={{ left: Math.min(hoverNote.x, size.w - 240), top: hoverNote.y }}>
          {hoverNote.text}
        </div>
      )}

      <textarea
        ref={input}
        className={`sg-input${ed && ed.source === 'cell' ? ' is-editing' : ''}`}
        aria-label={ed ? 'Contenido de la celda' : 'Hoja de cálculo'}
        spellCheck={!!ed && !ed.text.startsWith('=')}
        value={ed && ed.source === 'cell' ? ed.text : ''}
        style={
          ed && ed.source === 'cell'
            ? {
                left: editBox.x,
                top: editBox.y,
                width: editW || editBox.w,
                minHeight: editBox.h,
                font: `${editStyle?.font?.i ? 'italic ' : ''}${editStyle?.font?.b ? '700 ' : ''}${(((editStyle?.font?.size ?? 11) * 4) / 3) * zoom}px ${FONT_STACK(editStyle?.font?.name)}`,
                textAlign: editStyle?.h === 'center' ? 'center' : editStyle?.h === 'right' ? 'right' : 'left',
                background: editStyle?.fill ?? '#ffffff',
                color: editStyle?.font?.color ?? '#000000'
              }
            : { left: Math.max(hdrW, editBox.x), top: Math.max(COL_HEADER_H, editBox.y) }
        }
        onChange={onInputChange}
        onKeyDown={onInputKeyDown}
        onSelect={(e) => ed && p.onEditChange(ed.text, e.currentTarget.selectionStart)}
        onCompositionStart={() => (composing.current = true)}
        onCompositionEnd={(e) => {
          composing.current = false
          if (!ed && e.currentTarget.value) p.onStartEdit('enter', e.currentTarget.value)
        }}
        onCopy={(e) => !ed && p.onCopy(e, false)}
        onCut={(e) => !ed && p.onCopy(e, true)}
        onPaste={(e) => !ed && p.onPaste(e)}
      />

      {p.popup && ed && ed.source === 'cell' && (p.popup.items.length > 0 || p.popup.hint) && (
        <div className="sg-popup" style={{ left: editBox.x, top: editBox.y + Math.max(editBox.h, 20) + 2 }}>
          {p.popup.hint && (
            <div className="sg-hint">
              <strong>{p.popup.hint.name}</strong>(
              {p.popup.hint.args.map((a, i) => (
                <span key={i} className={i === p.popup!.hint!.arg ? 'is-current' : ''}>
                  {i ? '; ' : ''}
                  {a}
                </span>
              ))}
              )<div className="sg-hint-desc">{p.popup.hint.desc}</div>
            </div>
          )}
          {p.popup.items.length > 0 && (
            <ul role="listbox" aria-label="Funciones">
              {p.popup.items.map((it, i) => (
                <li
                  key={it}
                  role="option"
                  aria-selected={i === p.popup!.index}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    p.onPopupPick(i)
                  }}
                >
                  {it}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
})

export { hasValue }
export type { Axis }
