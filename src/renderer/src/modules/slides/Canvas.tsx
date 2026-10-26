import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Editor as TiptapEditor } from '@tiptap/react'
import {
  slideHeight,
  slideWidth,
  type Paragraph,
  type Presentation,
  type ShapeElement,
  type Slide,
  type SlideElement,
  type TableElement
} from '@core/slides/model'
import { boundsOf, expandGroups, resizeBox, rotationFrom, snapBox, unionBox, type Box, type Guide, type Handle } from '@core/slides/ops'
import { isLineGeom } from '@core/slides/geometry'
import { textBox, textContainer } from '@core/slides/render'
import { hasText, scaleTable } from '@core/slides/edit'
import { SlideView } from './SlideView'
import { TextEditor } from './TextEditor'
import type { RenderOptions } from '@core/slides/render'

/** Qué se está editando como texto: un cuadro o una celda de tabla. */
export interface EditTarget {
  id: string
  cell?: { r: number; c: number }
  caretAt?: { x: number; y: number }
  insert?: string
  selectAll?: boolean
}

export interface CanvasProps {
  pres: Presentation
  slide: Slide
  sel: string[]
  scale: number
  mediaUrl: RenderOptions['mediaUrl']
  editing: EditTarget | null
  onSelect(ids: string[]): void
  onCommit(fn: (s: Slide) => Slide, opts?: { key?: string; sel?: string[] }): void
  /** Elementos redimensionados (los cuadros que crecen con el texto ajustan su alto). */
  onResized?(ids: string[]): void
  onEdit(t: EditTarget | null): void
  /** Ctrl Z en el texto que se edita cuando este ya no tiene nada que deshacer. */
  onUndoOut(): void
  onEditor(e: TiptapEditor | null): void
  onPickImageFor(placeholderId: string): void
  onEditChart(id: string): void
  /** `inText`: clic derecho dentro del texto que se está editando (menú de texto, no de elemento). */
  onContextMenu(at: { x: number; y: number }, hitId: string | null, inText?: boolean): void
  /** Avisa del tamaño disponible para calcular el zoom «ajustar». */
  onStageSize(w: number, h: number): void
  /** Muestra el número de clic de cada animación (pestaña «Animaciones»). */
  showAnimations?: boolean
}

type Drag =
  | { mode: 'move'; x0: number; y0: number; start: SlideElement[]; moved: boolean; editOnClick: string | null; client: { x: number; y: number } }
  | { mode: 'resize'; x0: number; y0: number; start: SlideElement[]; handle: Handle; box: Box & { rot: number } }
  | { mode: 'rotate'; start: SlideElement }
  | { mode: 'line'; start: ShapeElement; end: 'a' | 'b' }
  | { mode: 'marquee'; x0: number; y0: number; additive: boolean; base: string[] }

const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
const CURSORS: Record<Handle, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' }

/** Extremos de una línea según su caja y sus volteos. */
export function lineEnds(el: SlideElement): { a: { x: number; y: number }; b: { x: number; y: number } } {
  const x1 = el.flipH ? el.x + el.w : el.x
  const x2 = el.flipH ? el.x : el.x + el.w
  const y1 = el.flipV ? el.y + el.h : el.y
  const y2 = el.flipV ? el.y : el.y + el.h
  return { a: { x: x1, y: y1 }, b: { x: x2, y: y2 } }
}

/** ¿El punto (pt) toca el elemento? Tiene en cuenta el giro y da un margen a las líneas. */
function hits(el: SlideElement, x: number, y: number, tol: number): boolean {
  if (el.kind === 'shape' && isLineGeom(el.geom) && !el.rot) {
    const { a, b } = lineEnds(el)
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len2 = dx * dx + dy * dy || 1
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2))
    const px = a.x + t * dx
    const py = a.y + t * dy
    const w = el.line.type === 'solid' ? el.line.width / 2 : 0
    return Math.hypot(x - px, y - py) <= tol + w
  }
  const cx = el.x + el.w / 2
  const cy = el.y + el.h / 2
  const r = (-el.rot * Math.PI) / 180
  const lx = (x - cx) * Math.cos(r) - (y - cy) * Math.sin(r)
  const ly = (x - cx) * Math.sin(r) + (y - cy) * Math.cos(r)
  return Math.abs(lx) <= el.w / 2 + tol && Math.abs(ly) <= el.h / 2 + tol
}

export function Canvas(p: CanvasProps) {
  const W = slideWidth(p.pres)
  const H = slideHeight(p.pres)
  const s = p.scale
  const stageRef = useRef<HTMLDivElement>(null)
  const boardRef = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [preview, setPreview] = useState<Map<string, SlideElement> | null>(null)
  const [guides, setGuides] = useState<Guide[]>([])
  const [marquee, setMarquee] = useState<Box | null>(null)
  const propsRef = useRef(p)
  propsRef.current = p

  // Tamaño disponible del escenario (para el zoom «ajustar a la ventana»).
  useLayoutEffect(() => {
    const el = stageRef.current
    if (!el) return
    const update = () => propsRef.current.onStageSize(el.clientWidth, el.clientHeight)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const toSlide = useCallback(
    (clientX: number, clientY: number) => {
      const r = boardRef.current!.getBoundingClientRect()
      return { x: (clientX - r.left) / s, y: (clientY - r.top) / s }
    },
    [s]
  )

  const elements = p.slide.elements
  const current = (id: string) => preview?.get(id) ?? elements.find((e) => e.id === id)
  const selectedEls = p.sel.map(current).filter((e): e is SlideElement => !!e)

  const hitAt = (x: number, y: number): SlideElement | undefined => {
    const tol = 4 / s
    for (let i = elements.length - 1; i >= 0; i--) if (hits(elements[i]!, x, y, tol)) return elements[i]
    return undefined
  }

  /** Celda de tabla bajo el puntero (por el DOM pintado). */
  const cellAt = (clientX: number, clientY: number, tableId: string): { r: number; c: number } | null => {
    const hit = document.elementsFromPoint(clientX, clientY)
    for (const node of hit) {
      const td = (node as HTMLElement).closest?.('td[data-cell]')
      if (td && td.closest(`[data-id="${CSS.escape(tableId)}"]`)) {
        const [r, c] = (td.getAttribute('data-cell') ?? '0:0').split(':').map(Number)
        return { r: r!, c: c! }
      }
    }
    return null
  }

  const startEdit = (el: SlideElement, e: { clientX: number; clientY: number }, how: 'caret' | 'all' = 'caret') => {
    if (el.kind === 'table') {
      const cell = cellAt(e.clientX, e.clientY, el.id) ?? { r: 0, c: 0 }
      p.onEdit({ id: el.id, cell, caretAt: { x: e.clientX, y: e.clientY } })
    } else if (hasText(el)) p.onEdit(how === 'all' ? { id: el.id, selectAll: true } : { id: el.id, caretAt: { x: e.clientX, y: e.clientY } })
  }

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    const handle = target.closest<HTMLElement>('[data-handle]')?.dataset['handle']
    const pt = toSlide(e.clientX, e.clientY)
    stageRef.current?.focus({ preventScroll: true })
    if (handle) {
      e.preventDefault()
      ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
      if (handle === 'rot' && selectedEls.length === 1) setDrag({ mode: 'rotate', start: selectedEls[0]! })
      else if ((handle === 'a' || handle === 'b') && selectedEls[0]?.kind === 'shape') setDrag({ mode: 'line', start: selectedEls[0] as ShapeElement, end: handle })
      else {
        const single = selectedEls.length === 1 ? selectedEls[0]! : null
        const box = single ? { x: single.x, y: single.y, w: single.w, h: single.h, rot: single.rot } : { ...unionBox(selectedEls.map((x) => ({ x: x.x, y: x.y, w: x.w, h: x.h })))!, rot: 0 }
        setDrag({ mode: 'resize', x0: pt.x, y0: pt.y, start: selectedEls, handle: handle as Handle, box })
      }
      return
    }
    const hit = hitAt(pt.x, pt.y)
    if (p.editing && (!hit || hit.id !== p.editing.id)) p.onEdit(null)
    if (p.editing && hit && hit.id === p.editing.id && hit.kind === 'table') {
      // Clic en otra celda de la tabla que se está editando.
      const cell = cellAt(e.clientX, e.clientY, hit.id)
      if (cell) p.onEdit({ id: hit.id, cell, caretAt: { x: e.clientX, y: e.clientY } })
      return
    }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    if (!hit) {
      const base = e.shiftKey || e.ctrlKey ? p.sel : []
      if (!e.shiftKey && !e.ctrlKey) p.onSelect([])
      setDrag({ mode: 'marquee', x0: pt.x, y0: pt.y, additive: e.shiftKey || e.ctrlKey, base })
      return
    }
    const group = expandGroups(p.slide, [hit.id])
    let sel = p.sel
    const was = p.sel.includes(hit.id)
    if (e.shiftKey || e.ctrlKey) {
      sel = was ? p.sel.filter((id) => !group.includes(id)) : [...p.sel, ...group]
      p.onSelect(sel)
      if (was) return
    } else if (!was) {
      sel = group
      p.onSelect(sel)
    }
    const start = elements.filter((x) => sel.includes(x.id))
    const editOnClick = was && !e.shiftKey && !e.ctrlKey && p.sel.length === 1 && hasText(hit) ? hit.id : null
    setDrag({ mode: 'move', x0: pt.x, y0: pt.y, start, moved: false, editOnClick, client: { x: e.clientX, y: e.clientY } })
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) {
      // Cursor de mover sobre los elementos (no sobre los tiradores ni el texto en edición).
      const stage = stageRef.current
      if (!stage || (e.target as HTMLElement).closest('[data-handle], .sx-editing')) return
      const q = toSlide(e.clientX, e.clientY)
      const cursor = hitAt(q.x, q.y) ? 'move' : ''
      if (stage.style.cursor !== cursor) stage.style.cursor = cursor
      return
    }
    const pt = toSlide(e.clientX, e.clientY)
    if (drag.mode === 'marquee') {
      const box = { x: Math.min(drag.x0, pt.x), y: Math.min(drag.y0, pt.y), w: Math.abs(pt.x - drag.x0), h: Math.abs(pt.y - drag.y0) }
      setMarquee(box)
      const inside = elements.filter((el) => {
        const b = boundsOf(el)
        return b.x >= box.x && b.y >= box.y && b.x + b.w <= box.x + box.w && b.y + b.h <= box.y + box.h
      })
      const ids = expandGroups(p.slide, inside.map((x) => x.id))
      p.onSelect(drag.additive ? [...new Set([...drag.base, ...ids])] : ids)
      return
    }
    if (drag.mode === 'move') {
      let dx = pt.x - drag.x0
      let dy = pt.y - drag.y0
      if (!drag.moved && Math.hypot(dx * s, dy * s) < 3) return
      if (!drag.moved) setDrag({ ...drag, moved: true })
      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0
        else dx = 0
      }
      const moved = drag.start.map((el) => ({ ...el, x: el.x + dx, y: el.y + dy }))
      let g: Guide[] = []
      if (!e.altKey) {
        const ids = new Set(drag.start.map((x) => x.id))
        const others = elements.filter((x) => !ids.has(x.id)).map(boundsOf)
        const snap = snapBox(unionBox(moved.map(boundsOf))!, others, { w: W, h: H }, 6 / s)
        g = snap.guides
        for (const m of moved) {
          if (!e.shiftKey || dx) m.x += snap.dx
          if (!e.shiftKey || dy) m.y += snap.dy
        }
      }
      setGuides(g)
      setPreview(new Map(moved.map((m) => [m.id, m])))
      return
    }
    if (drag.mode === 'resize') {
      const dx = pt.x - drag.x0
      const dy = pt.y - drag.y0
      const single = drag.start.length === 1 ? drag.start[0]! : null
      const ratioDefault = !!single && (single.kind === 'image' || single.kind === 'icon') && drag.handle.length === 2
      const keep = e.shiftKey ? !ratioDefault : ratioDefault
      const nb = resizeBox(drag.box, drag.handle, dx, dy, keep, 4)
      if (single) {
        const el = single.kind === 'table' ? scaleTable(single, nb.w, nb.h) : { ...single }
        setPreview(new Map([[single.id, { ...el, x: nb.x, y: nb.y, w: nb.w, h: nb.h } as SlideElement]]))
      } else {
        const b = drag.box
        const kx = nb.w / (b.w || 1)
        const ky = nb.h / (b.h || 1)
        setPreview(
          new Map(
            drag.start.map((el) => {
              const x = nb.x + (el.x - b.x) * kx
              const y = nb.y + (el.y - b.y) * ky
              const w = el.w * kx
              const h = el.h * ky
              const base = el.kind === 'table' ? scaleTable(el, w, h) : el
              return [el.id, { ...base, x, y, w, h } as SlideElement]
            })
          )
        )
      }
      return
    }
    if (drag.mode === 'rotate') {
      const el = drag.start
      const rot = rotationFrom({ x: el.x + el.w / 2, y: el.y + el.h / 2 }, pt, e.shiftKey ? 15 : 0)
      // Se «pega» a los ángulos rectos.
      const snapped = [0, 90, 180, 270, 360].find((a) => Math.abs(a - rot) < 3)
      setPreview(new Map([[el.id, { ...el, rot: snapped !== undefined ? snapped % 360 : rot }]]))
      return
    }
    if (drag.mode === 'line') {
      const el = drag.start
      const ends = lineEnds(el)
      let q = pt
      const fixed = drag.end === 'a' ? ends.b : ends.a
      if (e.shiftKey) {
        // Ángulos de 45°.
        const ang = Math.round(Math.atan2(q.y - fixed.y, q.x - fixed.x) / (Math.PI / 4)) * (Math.PI / 4)
        const len = Math.hypot(q.x - fixed.x, q.y - fixed.y)
        q = { x: fixed.x + Math.cos(ang) * len, y: fixed.y + Math.sin(ang) * len }
      }
      const a = drag.end === 'a' ? q : fixed
      const b = drag.end === 'a' ? fixed : q
      setPreview(
        new Map([
          [el.id, { ...el, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y), flipH: a.x > b.x || undefined, flipV: a.y > b.y || undefined }]
        ])
      )
    }
  }

  const onPointerUp = (e: React.PointerEvent) => {
    if (!drag) return
    const d = drag
    setDrag(null)
    setGuides([])
    setMarquee(null)
    if (d.mode === 'move' && !d.moved) {
      setPreview(null)
      const el = d.editOnClick ? elements.find((x) => x.id === d.editOnClick) : undefined
      if (el) startEdit(el, e)
      return
    }
    if (preview && preview.size) {
      const map = preview
      p.onCommit((sl) => ({ ...sl, elements: sl.elements.map((x) => map.get(x.id) ?? x) }))
      if (d.mode === 'resize') p.onResized?.([...map.keys()])
    }
    setPreview(null)
  }

  const onDoubleClick = (e: React.MouseEvent) => {
    const pt = toSlide(e.clientX, e.clientY)
    const hit = hitAt(pt.x, pt.y)
    if (!hit) return
    if (hit.placeholder === 'pic' && hit.kind === 'shape') return p.onPickImageFor(hit.id)
    if (hit.kind === 'chart') return p.onEditChart(hit.id)
    p.onSelect([hit.id])
    startEdit(hit, e)
  }

  const onContext = (e: React.MouseEvent) => {
    e.preventDefault()
    if (p.editing && (e.target as HTMLElement).closest('.sx-editing')) {
      p.onContextMenu({ x: e.clientX, y: e.clientY }, p.editing.id, true)
      return
    }
    const pt = toSlide(e.clientX, e.clientY)
    const hit = hitAt(pt.x, pt.y)
    if (hit && !p.sel.includes(hit.id)) p.onSelect(expandGroups(p.slide, [hit.id]))
    if (!hit) p.onSelect([])
    p.onContextMenu({ x: e.clientX, y: e.clientY }, hit?.id ?? null)
  }

  /* Edición de texto */
  const editing = p.editing
  const editEl = editing ? elements.find((x) => x.id === editing.id) : undefined
  const [cellRect, setCellRect] = useState<Box | null>(null)
  useLayoutEffect(() => {
    if (!editing?.cell || editEl?.kind !== 'table') {
      setCellRect(null)
      return
    }
    const slideEl = boardRef.current?.querySelector<HTMLElement>('.sl')
    const td = slideEl?.querySelector<HTMLElement>(`[data-id="${CSS.escape(editing.id)}"] td[data-cell="${editing.cell.r}:${editing.cell.c}"]`)
    if (!slideEl || !td) return setCellRect(null)
    const a = slideEl.getBoundingClientRect()
    const b = td.getBoundingClientRect()
    setCellRect({ x: (b.left - a.left) / s, y: (b.top - a.top) / s, w: b.width / s, h: b.height / s })
  }, [editing?.id, editing?.cell?.r, editing?.cell?.c, editEl, s])

  const commitText = (paragraphs: Paragraph[]) => {
    if (!editing || !editEl) return
    const id = editing.id
    if (editEl.kind === 'shape' && editEl.text) {
      p.onCommit((sl) => ({ ...sl, elements: sl.elements.map((x) => (x.id === id && x.kind === 'shape' && x.text ? { ...x, text: { ...x.text, paragraphs } } : x)) }), { key: `text:${id}` })
    } else if (editEl.kind === 'table' && editing.cell) {
      const { r, c } = editing.cell
      p.onCommit(
        (sl) => ({
          ...sl,
          elements: sl.elements.map((x) =>
            x.id === id && x.kind === 'table' ? { ...x, rows: x.rows.map((row, ri) => (ri !== r ? row : { ...row, cells: row.cells.map((cell, ci) => (ci === c ? { ...cell, paragraphs } : cell)) })) } : x
          )
        }),
        { key: `cell:${id}:${r}:${c}` }
      )
    }
  }

  const onMeasure = (contentH: number) => {
    if (!editEl || editEl.kind !== 'shape' || !editEl.text || editEl.text.autofit !== 'grow' || editEl.rot) return
    const [, t, , b] = editEl.text.insets
    const need = Math.ceil(contentH + t + b)
    if (Math.abs(need - editEl.h) < 1) return
    const id = editEl.id
    p.onCommit((sl) => ({ ...sl, elements: sl.elements.map((x) => (x.id === id ? { ...x, h: need } : x)) }), { key: `text:${id}` })
  }

  const nextCell = (back: boolean): boolean => {
    if (!editing?.cell || editEl?.kind !== 'table') return false
    const t = editEl as TableElement
    const cells: { r: number; c: number }[] = []
    t.rows.forEach((row, r) => row.cells.forEach((cell, c) => !cell.merged && cells.push({ r, c })))
    const i = cells.findIndex((x) => x.r === editing.cell!.r && x.c === editing.cell!.c)
    const n = cells[(i + (back ? -1 : 1) + cells.length) % cells.length]
    if (n) p.onEdit({ id: t.id, cell: n, selectAll: true })
    return true
  }

  let textOverlay = null
  if (editing && editEl) {
    if (editEl.kind === 'shape' && editEl.text) {
      // Negrita, cursiva… van como marcas en el editor (no en el estilo del contenedor).
      const { bold: _b, italic: _i, underline: _u, strike: _s, ...plain } = editEl.text.defaults ?? {}
      const { cls, style } = textContainer({ ...editEl, text: { ...editEl.text, defaults: plain } }, p.pres.theme)
      textOverlay = (
        <TextEditor
          key={`${editing.id}`}
          theme={p.pres.theme}
          paragraphs={editEl.text.paragraphs}
          defaults={{ size: 18, color: 'tx1', ...editEl.text.defaults }}
          containerClass={cls}
          containerStyle={style}
          outerStyle={{ left: editEl.x, top: editEl.y, width: editEl.w, height: editEl.h, transform: editEl.rot ? `rotate(${editEl.rot}deg)` : undefined }}
          onChange={commitText}
          onExit={() => p.onEdit(null)}
          onUndoOut={p.onUndoOut}
          onEditor={p.onEditor}
          onMeasure={onMeasure}
          caretAt={editing.caretAt}
          insert={editing.insert}
          selectAll={editing.selectAll}
          label="Texto del cuadro"
        />
      )
    } else if (editEl.kind === 'table' && editing.cell && cellRect) {
      const cell = editEl.rows[editing.cell.r]?.cells[editing.cell.c]
      if (cell) {
        const theme = p.pres.theme
        textOverlay = (
          <TextEditor
            key={`${editing.id}:${editing.cell.r}:${editing.cell.c}`}
            theme={theme}
            paragraphs={cell.paragraphs}
            defaults={{ size: 18, color: 'tx1' }}
            containerClass={`st wrap a-${cell.anchor ?? 'top'}`}
            containerStyle={`left:0;top:0;width:100%;min-height:100%;height:auto;padding:3.6px 7.2px;font-size:18px;color:inherit;font-family:'${theme.fonts.body}', 'Segoe UI', Arial, sans-serif`}
            outerStyle={{ left: cellRect.x, top: cellRect.y, width: cellRect.w, minHeight: cellRect.h }}
            onChange={commitText}
            onExit={() => p.onEdit(null)}
            onUndoOut={p.onUndoOut}
            onEditor={p.onEditor}
            onTab={nextCell}
            caretAt={editing.caretAt}
            selectAll={editing.selectAll}
            label={`Celda ${editing.cell.r + 1}, ${editing.cell.c + 1}`}
          />
        )
      }
    }
  }

  /* Selección: contornos y tiradores (en píxeles de pantalla). */
  const single = selectedEls.length === 1 ? selectedEls[0]! : null
  const isLine = single?.kind === 'shape' && isLineGeom(single.geom) && !single.rot
  const union = selectedEls.length > 1 ? unionBox(selectedEls.map((x) => ({ x: x.x, y: x.y, w: x.w, h: x.h }))) : null
  const handleBox = single && !isLine ? { x: single.x, y: single.y, w: single.w, h: single.h, rot: single.rot } : union ? { ...union, rot: 0 } : null

  return (
    <div
      ref={stageRef}
      className="sx-stage"
      tabIndex={-1}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContext}
      aria-label="Diapositiva"
    >
      <div className="sx-board" ref={boardRef} style={{ width: W * s, height: H * s }} data-testid="slide-canvas">
        <SlideView
          slide={p.slide}
          pres={p.pres}
          mediaUrl={p.mediaUrl}
          mode="edit"
          prefix="c-"
          scale={s}
          overrides={preview ?? undefined}
          hideTextOf={editing && !editing.cell ? editing.id : undefined}
          hideCell={editing?.cell ? { id: editing.id, r: editing.cell.r, c: editing.cell.c } : undefined}
        >
          {textOverlay}
        </SlideView>
        <div className="sx-overlay">
          {selectedEls.map((el) => (
            <div
              key={el.id}
              className={`sx-outline${editing?.id === el.id ? ' is-editing' : ''}`}
              style={{ left: el.x * s, top: el.y * s, width: el.w * s, height: el.h * s, transform: el.rot ? `rotate(${el.rot}deg)` : undefined }}
            />
          ))}
          {handleBox && !(editing && editing.cell) && (
            <div className="sx-handles" style={{ left: handleBox.x * s, top: handleBox.y * s, width: handleBox.w * s, height: handleBox.h * s, transform: handleBox.rot ? `rotate(${handleBox.rot}deg)` : undefined }}>
              {HANDLES.map((h) => (
                <span key={h} className={`sx-h sx-h-${h}`} data-handle={h} style={{ cursor: CURSORS[h] }} />
              ))}
              {single && single.kind !== 'table' && single.kind !== 'chart' && <span className="sx-h sx-rot" data-handle="rot" title="Girar (Mayús: de 15 en 15°)" />}
            </div>
          )}
          {isLine &&
            single &&
            (() => {
              const { a, b } = lineEnds(single)
              return (
                <>
                  <span className="sx-h sx-end" data-handle="a" style={{ left: a.x * s, top: a.y * s }} />
                  <span className="sx-h sx-end" data-handle="b" style={{ left: b.x * s, top: b.y * s }} />
                </>
              )
            })()}
          {guides.map((g, i) =>
            g.axis === 'x' ? (
              <div key={i} className="sx-guide sx-guide-x" style={{ left: g.pos * s }} />
            ) : (
              <div key={i} className="sx-guide sx-guide-y" style={{ top: g.pos * s }} />
            )
          )}
          {p.showAnimations &&
            elements
              .filter((el) => el.anim)
              .map((el) => {
                const cur = current(el.id) ?? el
                return (
                  <span key={`a${el.id}`} className="sx-anim-badge" style={{ left: cur.x * s, top: cur.y * s }} title={`Animación: clic ${el.anim!.order}`}>
                    {el.anim!.order}
                  </span>
                )
              })}
          {marquee && <div className="sx-marquee" style={{ left: marquee.x * s, top: marquee.y * s, width: marquee.w * s, height: marquee.h * s }} />}
        </div>
      </div>
    </div>
  )
}

/** Caja del texto de un cuadro en coordenadas de la diapositiva (para pruebas y accesibilidad). */
export function textBoxOnSlide(el: ShapeElement): Box {
  const b = textBox(el)
  return { x: el.x + b.x, y: el.y + b.y, w: b.w, h: b.h }
}
