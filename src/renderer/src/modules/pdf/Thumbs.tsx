import { useEffect, useRef, useState } from 'react'
import { Copy, FilePlus, FileOutput, FileUp, RotateCcw, RotateCw, Trash2 } from 'lucide-react'
import type { PageInst } from '@core/pdf/types'
import { useEditor } from './context'
import { useNearViewport } from './Pages'

export interface PageActions {
  rotate(ids: string[], by: number): void
  remove(ids: string[]): void
  duplicate(ids: string[]): void
  insertBlank(afterId: string | null): void
  insertFile(afterId: string | null): void
  extract(ids: string[]): void
  move(ids: string[], toIndex: number): void
}

/**
 * Miniaturas de las páginas, en la barra lateral o en la vista «Organizar». Clic = ir a la página
 * y seleccionarla; Ctrl/Mayús + clic = selección múltiple; arrastrar = reordenar.
 */
export function PageGrid({
  variant,
  current,
  selection,
  setSelection,
  onOpen,
  actions
}: {
  variant: 'sidebar' | 'grid'
  current: number
  selection: string[]
  setSelection: (ids: string[]) => void
  onOpen: (n: number) => void
  actions: PageActions
}) {
  const { state, readOnly } = useEditor()
  const root = useRef<HTMLDivElement>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)
  const anchor = useRef<string | null>(null)
  const pages = state.pages
  const sel = new Set(selection)

  useEffect(() => {
    if (variant !== 'sidebar') return
    root.current?.querySelector(`[data-thumb="${current}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [current, variant])

  const click = (e: React.MouseEvent, inst: PageInst, i: number) => {
    if (e.shiftKey && anchor.current) {
      const a = pages.findIndex((p) => p.id === anchor.current)
      const [x, y] = a < i ? [a, i] : [i, a]
      setSelection(pages.slice(x, y + 1).map((p) => p.id))
    } else if (e.ctrlKey || e.metaKey) {
      setSelection(sel.has(inst.id) ? selection.filter((s) => s !== inst.id) : [...selection, inst.id])
      anchor.current = inst.id
    } else {
      setSelection([inst.id])
      anchor.current = inst.id
      // En la barra lateral un clic va a la página; en «Organizar» hace falta doble clic.
      if (variant === 'sidebar') onOpen(i + 1)
    }
  }

  const ids = selection.length ? selection : []
  const has = ids.length > 0
  const lastSel = pages.filter((p) => sel.has(p.id)).pop()?.id ?? null

  return (
    <div className={variant === 'sidebar' ? 'pdf-thumbs' : 'pe-organizer'} ref={root}>
      {!readOnly && (
        <div className="pe-pagebar" role="toolbar" aria-label="Organizar páginas">
          {variant === 'grid' && <span className="pe-pagebar-label">{has ? `${ids.length} ${ids.length === 1 ? 'página seleccionada' : 'páginas seleccionadas'}` : 'Clic para seleccionar (Ctrl o Mayús para varias), arrastrar para reordenar, doble clic para ir a la página'}</span>}
          <button type="button" className="tb-btn" disabled={!has} onClick={() => actions.rotate(ids, -90)} title="Girar a la izquierda" aria-label="Girar a la izquierda">
            <RotateCcw size={15} />
          </button>
          <button type="button" className="tb-btn" disabled={!has} onClick={() => actions.rotate(ids, 90)} title="Girar a la derecha" aria-label="Girar a la derecha">
            <RotateCw size={15} />
          </button>
          <button type="button" className="tb-btn" disabled={!has} onClick={() => actions.duplicate(ids)} title="Duplicar" aria-label="Duplicar páginas">
            <Copy size={15} />
          </button>
          <button type="button" className="tb-btn" onClick={() => actions.insertBlank(lastSel)} title="Insertar página en blanco" aria-label="Insertar página en blanco">
            <FilePlus size={15} />
          </button>
          <button type="button" className="tb-btn" onClick={() => actions.insertFile(lastSel)} title="Insertar páginas de otro PDF" aria-label="Insertar páginas de otro PDF">
            <FileUp size={15} />
          </button>
          <button type="button" className="tb-btn" disabled={!has} onClick={() => actions.extract(ids)} title="Extraer a un PDF nuevo" aria-label="Extraer a un PDF nuevo">
            <FileOutput size={15} />
          </button>
          <button
            type="button"
            className="tb-btn"
            disabled={!has || ids.length >= pages.length}
            onClick={() => actions.remove(ids)}
            title={ids.length >= pages.length && has ? 'No se pueden eliminar todas las páginas' : 'Eliminar'}
            aria-label="Eliminar páginas"
          >
            <Trash2 size={15} />
          </button>
        </div>
      )}
      <div
        className="pe-thumb-list"
        onKeyDown={(e) => {
          if ((e.key === 'Delete' || e.key === 'Backspace') && has && ids.length < pages.length && !readOnly) {
            e.preventDefault()
            e.stopPropagation()
            actions.remove(ids)
          }
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
            e.preventDefault()
            e.stopPropagation()
            setSelection(pages.map((p) => p.id))
          }
        }}
      >
        {pages.map((inst, i) => (
          <Thumb
            key={inst.id}
            inst={inst}
            number={i + 1}
            variant={variant}
            active={current === i + 1}
            selected={sel.has(inst.id)}
            root={root}
            dropBefore={dropAt === i}
            dropAfter={dropAt === pages.length && i === pages.length - 1}
            onClick={(e) => click(e, inst, i)}
            onDoubleClick={() => onOpen(i + 1)}
            onDragStart={(e) => {
              if (readOnly) return e.preventDefault()
              const moving = sel.has(inst.id) ? selection : [inst.id]
              if (!sel.has(inst.id)) setSelection([inst.id])
              e.dataTransfer.setData('application/x-astra-pages', JSON.stringify(moving))
              e.dataTransfer.effectAllowed = 'move'
            }}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes('application/x-astra-pages')) return
              e.preventDefault()
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
              const after = variant === 'grid' ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2
              setDropAt(after ? i + 1 : i)
            }}
            onDragEnd={() => setDropAt(null)}
            onDrop={(e) => {
              e.preventDefault()
              const raw = e.dataTransfer.getData('application/x-astra-pages')
              const at = dropAt
              setDropAt(null)
              if (!raw || at === null) return
              actions.move(JSON.parse(raw) as string[], at)
            }}
          />
        ))}
      </div>
    </div>
  )
}

function Thumb({
  inst,
  number,
  variant,
  active,
  selected,
  root,
  dropBefore,
  dropAfter,
  onClick,
  onDoubleClick,
  onDragStart,
  onDragOver,
  onDragEnd,
  onDrop
}: {
  inst: PageInst
  number: number
  variant: 'sidebar' | 'grid'
  active: boolean
  selected: boolean
  root: React.RefObject<HTMLDivElement | null>
  dropBefore: boolean
  dropAfter: boolean
  onClick: (e: React.MouseEvent) => void
  onDoubleClick: () => void
  onDragStart: (e: React.DragEvent) => void
  onDragOver: (e: React.DragEvent) => void
  onDragEnd: () => void
  onDrop: (e: React.DragEvent) => void
}) {
  const { session } = useEditor()
  const frame = useRef<HTMLSpanElement>(null)
  const near = useNearViewport(frame, root, '300px')
  const width = variant === 'grid' ? 150 : 130
  const rot = session.rotation(inst)
  const vp1 = session.viewport(inst, 1)
  const scale = width / vp1.width

  useEffect(() => {
    const host = frame.current
    if (!near || !host) return
    const signal: { cancelled: boolean; task?: { cancel(): void } } = { cancelled: false }
    void (async () => {
      try {
        const { canvas } = await session.render(inst, scale * Math.min(2, window.devicePixelRatio || 1), { signal })
        if (signal.cancelled) return
        canvas.style.width = '100%'
        canvas.style.height = 'auto'
        host.replaceChildren(canvas)
      } catch {
        // Cancelado o error puntual de una miniatura: se queda el hueco.
      }
    })()
    return () => {
      signal.cancelled = true
      signal.task?.cancel()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [near, session, inst.src, inst.index, inst.raster, rot, scale])

  return (
    <button
      type="button"
      className={`thumb${selected ? ' is-selected' : ''}${dropBefore ? ' drop-before' : ''}${dropAfter ? ' drop-after' : ''}`}
      data-thumb={number}
      data-page-id={inst.id}
      aria-current={active}
      aria-pressed={selected}
      aria-label={`Página ${number}`}
      draggable
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDrop={onDrop}
    >
      <span className="thumb-frame" ref={frame} style={{ aspectRatio: `${vp1.width} / ${vp1.height}` }} />
      {number}
    </button>
  )
}
