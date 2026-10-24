import { useEffect, useReducer, useRef, useState } from 'react'
import { MessageSquare, Trash2 } from 'lucide-react'
import type { Viewport } from '@core/pdf/geometry'
import { normRect, normRot } from '@core/pdf/geometry'
import { arrowHead, hexOf, itemBounds, noteRect } from '@core/pdf/annotations'
import { stampText } from '@core/pdf/build'
import { isMovable, isResizable, resizeRect, translateItem, withRect } from '@core/pdf/items'
import type { Color, Item, PageInst, Point, Rect } from '@core/pdf/types'
import { useEditor, withItems, type Tool } from './context'
import { uid } from './history'

const css = (c: Color) => hexOf(c)

type Drag =
  | { mode: 'move'; start: Point; item: Item }
  | { mode: 'resize'; fixed: Point; item: Item; aspect?: number }
  | { mode: 'end'; which: 'from' | 'to'; item: Item & { kind: 'line' | 'arrow' } }
  | { mode: 'draw'; tool: Tool; start: Point; cur: Point; points: Point[] }

/** Capa de elementos de una página: los dibuja, permite crearlos con las herramientas y editarlos. */
export function Overlay({ inst, vp, index, total }: { inst: PageInst; vp: Viewport; index: number; total: number }) {
  const ed = useEditor()
  const { state, commit, tool, style, selected, select, session } = ed
  const host = useRef<HTMLDivElement>(null)
  const dragRef = useRef<Drag | null>(null)
  const [, force] = useReducer((x: number) => x + 1, 0)
  const [draft, setDraft] = useState<Item | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const items = state.items[inst.id] ?? []
  const rot = session.rotation(inst)
  const redactions = state.redactions[inst.id] ?? []
  const drawing = tool !== 'select' && tool !== 'highlight' && tool !== 'underline' && tool !== 'strikeout' && !ed.readOnly

  const toView = (p: Point) => vp.toView(p)
  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = host.current!.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }
  const toPdf = (e: { clientX: number; clientY: number }) => vp.toPdf(local(e))

  const update = (item: Item, coalesce?: string) =>
    commit((s) => withItems(s, inst.id, (list) => list.map((i) => (i.id === item.id ? item : i))), coalesce)
  const remove = (id: string) => {
    commit((s) => withItems(s, inst.id, (list) => list.filter((i) => i.id !== id)))
    if (selected?.itemId === id) select(null)
  }
  const add = (item: Item) => {
    commit((s) => withItems(s, inst.id, (list) => [...list, item]))
    select({ pageId: inst.id, itemId: item.id })
  }

  const next = (d: Exclude<Drag, { mode: 'draw' }>, p: Point): Item => {
    if (d.mode === 'move') return translateItem(d.item, p[0] - d.start[0], p[1] - d.start[1])
    if (d.mode === 'resize') return withRect(d.item, resizeRect(d.fixed, p, d.aspect))
    return { ...d.item, [d.which]: p }
  }

  /** Arrastre: los movimientos se siguen en la ventana para no perder el puntero. */
  const begin = (d: Drag, e: React.PointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    dragRef.current = d
    const origin = local(e)
    let moved = false
    force()
    const move = (ev: PointerEvent) => {
      const cur = dragRef.current
      if (!cur) return
      const lp = local(ev)
      if (Math.abs(lp[0] - origin[0]) + Math.abs(lp[1] - origin[1]) > 2) moved = true
      const p = vp.toPdf(lp)
      if (cur.mode === 'draw') {
        cur.cur = p
        if (cur.tool === 'ink') cur.points.push(p)
        force()
      } else if (moved) setDraft(next(cur, p))
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      const cur = dragRef.current
      dragRef.current = null
      setDraft(null)
      force()
      if (!cur) return
      const p = toPdf(ev)
      if (cur.mode === 'draw') finishDraw(cur, p)
      else if (moved) update(next(cur, p))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  function finishDraw(d: Extract<Drag, { mode: 'draw' }>, end: Point) {
    const a = toView(d.start)
    const b = toView(end)
    const tiny = Math.abs(a[0] - b[0]) < 4 && Math.abs(a[1] - b[1]) < 4
    const rect = normRect([d.start[0], d.start[1], end[0], end[1]])
    const base = { id: uid(), rot }
    switch (d.tool) {
      case 'ink':
        if (d.points.length > 1) add({ ...base, kind: 'ink', paths: [d.points], color: style.color, width: style.width, opacity: style.opacity })
        break
      case 'rect':
      case 'ellipse':
        if (!tiny) add({ ...base, kind: d.tool, rect, color: style.color, width: style.width, fill: style.fill })
        break
      case 'line':
      case 'arrow':
        if (!tiny) add({ ...base, kind: d.tool, from: d.start, to: end, color: style.color, width: style.width })
        break
      case 'redact':
        if (!tiny) {
          commit((s) => ({ ...s, redactions: { ...s.redactions, [inst.id]: [...(s.redactions[inst.id] ?? []), rect] } }))
        }
        break
    }
  }

  const onCapture = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const p = toPdf(e)
    const at = local(e)
    if (tool === 'text') {
      const w = 200 * vp.scale
      const h = style.size * 2.6 * vp.scale
      const rect = vp.rectToPdf([at[0], at[1] - h / 2, at[0] + w, at[1] + h / 2])
      const item: Item = { id: uid(), rot, kind: 'text', rect, text: '', size: style.size, color: style.color }
      add(item)
      setEditing(item.id)
      ed.setTool('select')
      return
    }
    if (tool === 'note') {
      add({ id: uid(), rot, kind: 'note', at: p, text: '', color: style.color })
      ed.setTool('select')
      return
    }
    if (tool === 'place' && ed.placing) {
      const w = (ed.placing.signature ? 170 : 220) * vp.scale
      const h = w / ed.placing.aspect
      const rect = vp.rectToPdf([at[0] - w / 2, at[1] - h / 2, at[0] + w / 2, at[1] + h / 2])
      add({ id: uid(), rot, kind: 'image', rect, asset: ed.placing.asset, signature: ed.placing.signature })
      ed.setPlacing(null)
      ed.setTool('select')
      return
    }
    begin({ mode: 'draw', tool, start: p, cur: p, points: [p] }, e)
  }

  const startMove = (e: React.PointerEvent, item: Item) => {
    if (tool !== 'select' || e.button !== 0) return
    e.stopPropagation()
    select({ pageId: inst.id, itemId: item.id })
    if (ed.readOnly || !isMovable(item) || editing === item.id) return
    begin({ mode: 'move', start: toPdf(e), item }, e)
  }

  const shown = items.map((i) => (draft && draft.id === i.id ? draft : i))
  const sel = selected?.pageId === inst.id ? shown.find((i) => i.id === selected.itemId) : undefined
  const hits = ed.hits.map((h, k) => ({ h, k })).filter(({ h }) => h.pageId === inst.id)

  return (
    <div ref={host} className={`pe-overlay${drawing ? ' is-drawing' : ''}`} data-tool={tool}>
      <svg className="pe-svg" width={vp.width} height={vp.height} aria-hidden="true">
        {hits.map(({ h, k }) =>
          h.rects.map((r, j) => {
            const v = vp.rectToView(r)
            return <rect key={`${k}-${j}`} className={`pe-hit${k === ed.currentHit ? ' is-current' : ''}`} x={v[0]} y={v[1]} width={v[2] - v[0]} height={v[3] - v[1]} />
          })
        )}
        {shown.map((it) => (
          <SvgItem key={it.id} item={it} vp={vp} onPointerDown={(e) => startMove(e, it)} selectable={tool === 'select'} />
        ))}
        {redactions.map((r, k) => {
          const v = vp.rectToView(r)
          return (
            <g key={`r${k}`} className="pe-redact">
              <rect x={v[0]} y={v[1]} width={v[2] - v[0]} height={v[3] - v[1]} />
            </g>
          )
        })}
        <Stamps inst={inst} vp={vp} index={index} total={total} />
        {dragRef.current?.mode === 'draw' && <DrawPreview drag={dragRef.current} vp={vp} style={style} />}
      </svg>
      {shown.map((it) => {
        if (it.kind === 'text')
          return (
            <TextBox
              key={it.id}
              item={it}
              vp={vp}
              pageRot={rot}
              editing={editing === it.id}
              onEdit={() => !ed.readOnly && setEditing(it.id)}
              onDone={(text) => {
                setEditing(null)
                if (!text.trim()) remove(it.id)
                else if (text !== it.text) update({ ...it, text })
              }}
              onPointerDown={(e) => startMove(e, it)}
            />
          )
        if (it.kind === 'image')
          return (
            <Rotated key={it.id} rect={it.rect} vp={vp} delta={normRot(rot - it.rot)} className="pe-image" onPointerDown={(e) => startMove(e, it)}>
              <img src={session.assetUrl(it.asset)} alt={it.signature ? 'Firma' : 'Imagen'} draggable={false} />
            </Rotated>
          )
        if (it.kind === 'note') {
          const v = vp.rectToView(noteRect(it.at))
          return (
            <button
              key={it.id}
              type="button"
              className="pe-note"
              aria-label={`Nota: ${it.text || 'vacía'}`}
              title={it.text}
              style={{ left: v[0], top: v[1], width: v[2] - v[0], height: v[3] - v[1], background: css(it.color) }}
              onPointerDown={(e) => startMove(e, it)}
            >
              <MessageSquare size={Math.max(10, (v[2] - v[0]) * 0.6)} />
            </button>
          )
        }
        return null
      })}
      {sel && !ed.readOnly && (
        <Selection
          item={sel}
          vp={vp}
          onResize={(e, fixed) =>
            begin({ mode: 'resize', fixed, item: sel, aspect: sel.kind === 'image' ? (sel.rect[2] - sel.rect[0]) / (sel.rect[3] - sel.rect[1]) : undefined }, e)
          }
          onEnd={(e, which) => {
            if (sel.kind === 'line' || sel.kind === 'arrow') begin({ mode: 'end', which, item: sel }, e)
          }}
        />
      )}
      {sel && (sel.kind === 'note' || sel.kind === 'highlight' || sel.kind === 'underline' || sel.kind === 'strikeout') && (
        <CommentPopover
          item={sel}
          vp={vp}
          readOnly={ed.readOnly}
          onChange={(text) => update(sel.kind === 'note' ? { ...sel, text } : { ...sel, comment: text }, `c:${sel.id}`)}
          onDelete={() => remove(sel.id)}
        />
      )}
      {drawing && <div className="pe-capture" data-tool={tool} onPointerDown={onCapture} />}
    </div>
  )
}

function SvgItem({ item, vp, onPointerDown, selectable }: { item: Item; vp: Viewport; onPointerDown: (e: React.PointerEvent) => void; selectable: boolean }) {
  const s = vp.scale
  const common = { onPointerDown, className: `pe-item${selectable ? ' is-selectable' : ''}`, 'data-item': item.id, 'data-kind': item.kind }
  const pts = (ps: Point[]) => ps.map((p) => vp.toView(p).map((v) => v.toFixed(1)).join(',')).join(' ')
  switch (item.kind) {
    case 'highlight':
      return (
        <g {...common} style={{ mixBlendMode: 'multiply' }}>
          {item.quads.map((q, i) => (
            <polygon key={i} points={pts([[q[0], q[1]], [q[2], q[3]], [q[6], q[7]], [q[4], q[5]]])} fill={css(item.color)} fillOpacity={item.opacity} />
          ))}
        </g>
      )
    case 'underline':
    case 'strikeout':
      return (
        <g {...common}>
          {item.quads.map((q, i) => {
            const t = item.kind === 'underline' ? 0.12 : 0.5
            const a: Point = [q[4] + (q[0] - q[4]) * t, q[5] + (q[1] - q[5]) * t]
            const b: Point = [q[6] + (q[2] - q[6]) * t, q[7] + (q[3] - q[7]) * t]
            const h = Math.hypot(q[0] - q[4], q[1] - q[5])
            const [va, vb] = [vp.toView(a), vp.toView(b)]
            const box = [vp.toView([q[0], q[1]]), vp.toView([q[2], q[3]]), vp.toView([q[6], q[7]]), vp.toView([q[4], q[5]])]
            return (
              <g key={i}>
                <polygon points={box.map((p) => p.join(',')).join(' ')} fill="transparent" />
                <line x1={va[0]} y1={va[1]} x2={vb[0]} y2={vb[1]} stroke={css(item.color)} strokeOpacity={item.opacity} strokeWidth={Math.max(1, h * 0.07 * s)} />
              </g>
            )
          })}
        </g>
      )
    case 'ink':
      return (
        <g {...common}>
          {item.paths.map((p, i) => (
            <polyline key={i} points={pts(p)} fill="none" stroke={css(item.color)} strokeOpacity={item.opacity} strokeWidth={item.width * s} strokeLinecap="round" strokeLinejoin="round" />
          ))}
          {item.paths.map((p, i) => (
            <polyline key={`h${i}`} points={pts(p)} fill="none" stroke="transparent" strokeWidth={Math.max(10, item.width * s + 6)} />
          ))}
        </g>
      )
    case 'rect':
    case 'ellipse': {
      const v = vp.rectToView(item.rect)
      const w = item.width * s
      const props = { fill: item.fill ? css(item.fill) : 'transparent', stroke: css(item.color), strokeWidth: w }
      return (
        <g {...common}>
          {item.kind === 'rect' ? (
            <rect x={v[0] + w / 2} y={v[1] + w / 2} width={Math.max(0, v[2] - v[0] - w)} height={Math.max(0, v[3] - v[1] - w)} {...props} />
          ) : (
            <ellipse cx={(v[0] + v[2]) / 2} cy={(v[1] + v[3]) / 2} rx={Math.max(0, (v[2] - v[0] - w) / 2)} ry={Math.max(0, (v[3] - v[1] - w) / 2)} {...props} />
          )}
        </g>
      )
    }
    case 'line':
    case 'arrow': {
      const a = vp.toView(item.from)
      const b = vp.toView(item.to)
      const head = item.kind === 'arrow' ? arrowHead(item.from, item.to, item.width) : null
      return (
        <g {...common} stroke={css(item.color)} strokeWidth={item.width * s} strokeLinecap="round" strokeLinejoin="round" fill="none">
          <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />
          {head && <polyline points={pts(head)} />}
          <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="transparent" strokeWidth={Math.max(10, item.width * s + 6)} />
        </g>
      )
    }
    default:
      return null
  }
}

/** Caja HTML girada respecto a la vista cuando la página se giró después de crear el elemento. */
function Rotated({
  rect,
  vp,
  delta,
  className,
  children,
  onPointerDown,
  onDoubleClick,
  style
}: {
  rect: Rect
  vp: Viewport
  delta: number
  className: string
  children: React.ReactNode
  onPointerDown?: (e: React.PointerEvent) => void
  onDoubleClick?: () => void
  style?: React.CSSProperties
}) {
  const v = vp.rectToView(rect)
  const swap = delta % 180 !== 0
  const w = v[2] - v[0]
  const h = v[3] - v[1]
  const bw = swap ? h : w
  const bh = swap ? w : h
  return (
    <div
      className={className}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      style={{ ...style, left: (v[0] + v[2]) / 2 - bw / 2, top: (v[1] + v[3]) / 2 - bh / 2, width: bw, height: bh, transform: delta ? `rotate(${delta}deg)` : undefined }}
    >
      {children}
    </div>
  )
}

function TextBox({
  item,
  vp,
  pageRot,
  editing,
  onEdit,
  onDone,
  onPointerDown
}: {
  item: Item & { kind: 'text' }
  vp: Viewport
  pageRot: number
  editing: boolean
  onEdit: () => void
  onDone: (text: string) => void
  onPointerDown: (e: React.PointerEvent) => void
}) {
  const [text, setText] = useState(item.text)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => setText(item.text), [item.text])
  useEffect(() => {
    if (editing) ref.current?.focus()
  }, [editing])
  const font = { fontSize: item.size * vp.scale, color: hexOf(item.color), lineHeight: 1.2 }
  return (
    <Rotated rect={item.rect} vp={vp} delta={normRot(pageRot - item.rot)} className={`pe-text${editing ? ' is-editing' : ''}`} onPointerDown={editing ? undefined : onPointerDown} onDoubleClick={onEdit}>
      {editing ? (
        <textarea
          ref={ref}
          aria-label="Texto"
          value={text}
          style={font}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => onDone(text)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Escape') ref.current?.blur()
          }}
        />
      ) : (
        <div className="pe-text-body" style={font}>
          {item.text}
        </div>
      )}
    </Rotated>
  )
}

function Selection({
  item,
  vp,
  onResize,
  onEnd
}: {
  item: Item
  vp: Viewport
  onResize: (e: React.PointerEvent, fixed: Point) => void
  onEnd: (e: React.PointerEvent, which: 'from' | 'to') => void
}) {
  const b = vp.rectToView(itemBounds(item))
  const handles: React.ReactNode[] = []
  if (isResizable(item) && 'rect' in item) {
    const r = normRect(item.rect)
    const corners: [Point, Point][] = [
      [[r[0], r[1]], [r[2], r[3]]],
      [[r[2], r[1]], [r[0], r[3]]],
      [[r[0], r[3]], [r[2], r[1]]],
      [[r[2], r[3]], [r[0], r[1]]]
    ]
    corners.forEach(([corner, fixed], i) => {
      const v = vp.toView(corner)
      handles.push(
        <span
          key={i}
          className="pe-handle"
          style={{ left: v[0], top: v[1] }}
          onPointerDown={(e) => onResize(e, fixed)}
        />
      )
    })
  }
  if (item.kind === 'line' || item.kind === 'arrow') {
    ;(['from', 'to'] as const).forEach((which) => {
      const v = vp.toView(item[which])
      handles.push(<span key={which} className="pe-handle is-round" style={{ left: v[0], top: v[1] }} onPointerDown={(e) => onEnd(e, which)} />)
    })
  }
  return (
    <>
      <div className="pe-selection" style={{ left: b[0], top: b[1], width: b[2] - b[0], height: b[3] - b[1] }} />
      {handles}
    </>
  )
}

function CommentPopover({ item, vp, readOnly, onChange, onDelete }: { item: Item; vp: Viewport; readOnly: boolean; onChange: (t: string) => void; onDelete: () => void }) {
  const b = vp.rectToView(itemBounds(item))
  const value = item.kind === 'note' ? item.text : 'comment' in item ? (item.comment ?? '') : ''
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [item.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const left = Math.min(Math.max(0, b[0]), vp.width - 240)
  const top = b[3] + 6 + 120 > vp.height ? Math.max(0, b[1] - 128) : b[3] + 6
  return (
    <div className="pe-popover" style={{ left, top }} onPointerDown={(e) => e.stopPropagation()}>
      <textarea
        aria-label={item.kind === 'note' ? 'Texto de la nota' : 'Comentario'}
        placeholder={item.kind === 'note' ? 'Escribe la nota…' : 'Añade un comentario…'}
        value={text}
        readOnly={readOnly}
        autoFocus={item.kind === 'note' && !value}
        onChange={(e) => {
          setText(e.target.value)
          onChange(e.target.value)
        }}
        onKeyDown={(e) => e.stopPropagation()}
      />
      {!readOnly && (
        <button type="button" className="tb-btn" onClick={onDelete} aria-label="Eliminar" title="Eliminar">
          <Trash2 size={14} />
        </button>
      )}
    </div>
  )
}

function DrawPreview({ drag, vp, style }: { drag: Extract<Drag, { mode: 'draw' }>; vp: Viewport; style: { color: Color; width: number; opacity: number; fill: Color | null } }) {
  const s = vp.scale
  const a = vp.toView(drag.start)
  const b = vp.toView(drag.cur)
  const r = normRect([a[0], a[1], b[0], b[1]])
  const stroke = css(style.color)
  switch (drag.tool) {
    case 'ink':
      return <polyline points={drag.points.map((p) => vp.toView(p).join(',')).join(' ')} fill="none" stroke={stroke} strokeOpacity={style.opacity} strokeWidth={style.width * s} strokeLinecap="round" strokeLinejoin="round" />
    case 'rect':
      return <rect x={r[0]} y={r[1]} width={r[2] - r[0]} height={r[3] - r[1]} fill={style.fill ? css(style.fill) : 'none'} stroke={stroke} strokeWidth={style.width * s} />
    case 'ellipse':
      return <ellipse cx={(r[0] + r[2]) / 2} cy={(r[1] + r[3]) / 2} rx={(r[2] - r[0]) / 2} ry={(r[3] - r[1]) / 2} fill={style.fill ? css(style.fill) : 'none'} stroke={stroke} strokeWidth={style.width * s} />
    case 'line':
    case 'arrow': {
      const head = drag.tool === 'arrow' ? arrowHead(drag.start, drag.cur, style.width).map((p) => vp.toView(p).join(',')).join(' ') : null
      return (
        <g stroke={stroke} strokeWidth={style.width * s} strokeLinecap="round" fill="none">
          <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />
          {head && <polyline points={head} />}
        </g>
      )
    }
    case 'redact':
      return <rect className="pe-redact-draft" x={r[0]} y={r[1]} width={r[2] - r[0]} height={r[3] - r[1]} />
    default:
      return null
  }
}

/** Vista previa de la numeración y las marcas de agua (se dibujan de verdad al guardar). */
function Stamps({ inst, vp, index, total }: { inst: PageInst; vp: Viewport; index: number; total: number }) {
  const { state } = useEditor()
  const s = vp.scale
  const W = vp.width / s
  const H = vp.height / s
  const measure = useMeasure()
  const out: React.ReactNode[] = []
  const inRange = (from: number, to: number | null) => index + 1 >= from && (to === null || index + 1 <= to)
  for (const w of state.watermarks) {
    if (!inRange(w.from, w.to)) continue
    const ang = w.diagonal ? (Math.atan2(H, W) * 180) / Math.PI : 0
    out.push(
      <text
        key={w.id}
        className="pe-stamp"
        x={(W / 2) * s}
        y={(H / 2) * s}
        fontSize={w.size * s}
        fontWeight={700}
        fill={css(w.color)}
        fillOpacity={w.opacity}
        textAnchor="middle"
        dominantBaseline="central"
        transform={`rotate(${-ang} ${(W / 2) * s} ${(H / 2) * s})`}
      >
        {w.text}
      </text>
    )
  }
  for (const st of state.stamps) {
    if (!inRange(st.from, st.to)) continue
    const text = stampText(st, index, total)
    const tw = measure(text, st.size)
    const [h, v] = st.position.split('-')
    const x = v === 'left' ? st.margin : v === 'right' ? W - st.margin - tw : (W - tw) / 2
    const y = h === 'top' ? st.margin + st.size * 0.75 : H - st.margin
    out.push(
      <text key={st.id} className="pe-stamp" x={x * s} y={y * s} fontSize={st.size * s} fill={css(st.color)}>
        {text}
      </text>
    )
  }
  void inst
  return <>{out}</>
}

let measureCtx: CanvasRenderingContext2D | null = null
function useMeasure() {
  return (text: string, size: number) => {
    measureCtx ??= document.createElement('canvas').getContext('2d')
    if (!measureCtx) return text.length * size * 0.5
    measureCtx.font = `${size}px Helvetica, Arial, sans-serif`
    return measureCtx.measureText(text).width
  }
}
