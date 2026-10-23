import { memo, useEffect, useRef, useState } from 'react'
import { EyeOff, Plus } from 'lucide-react'
import { slideHeight, slideTitle, slideWidth, type Presentation, type Slide, type Theme } from '@core/slides/model'
import type { RenderOptions } from '@core/slides/render'
import { SlideView } from './SlideView'

/**
 * Panel de miniaturas: elegir, reordenar arrastrando, menú contextual y teclado
 * (flechas para moverse, Supr para eliminar, Ctrl D para duplicar).
 */

const THUMB_W = 168

const Thumb = memo(function Thumb({ slide, theme, size, mediaUrl, index }: { slide: Slide; theme: Theme; size: Presentation['size']; mediaUrl: RenderOptions['mediaUrl']; index: number }) {
  // Solo se vuelve a pintar si cambia esta diapositiva, el tema o el tamaño.
  const pres: Presentation = { size, theme, slides: [], media: {} }
  const W = slideWidth(pres)
  const H = slideHeight(pres)
  const k = THUMB_W / W
  return (
    <div className="sx-thumb-box" style={{ width: THUMB_W, height: H * k }}>
      <SlideView slide={slide} pres={pres} mediaUrl={mediaUrl} mode="show" prefix={`t${index}-`} scale={k} />
    </div>
  )
})

export interface ThumbnailsProps {
  pres: Presentation
  currentId: string | null
  mediaUrl: RenderOptions['mediaUrl']
  onSelect(id: string): void
  onMove(id: string, toIndex: number): void
  onContextMenu(at: { x: number; y: number }, id: string | null): void
  onNew(): void
  listRef: React.RefObject<HTMLDivElement | null>
}

export function Thumbnails(p: ThumbnailsProps) {
  const [drop, setDrop] = useState<number | null>(null)
  const dragId = useRef<string | null>(null)
  const itemRefs = useRef(new Map<string, HTMLDivElement>())

  // La diapositiva actual siempre visible en el panel.
  useEffect(() => {
    if (p.currentId) itemRefs.current.get(p.currentId)?.scrollIntoView({ block: 'nearest' })
  }, [p.currentId])

  const onKeyDown = (e: React.KeyboardEvent) => {
    const i = p.pres.slides.findIndex((s) => s.id === p.currentId)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      e.stopPropagation()
      const n = p.pres.slides[Math.max(0, Math.min(p.pres.slides.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]
      if (n) p.onSelect(n.id)
    }
  }

  return (
    <nav className="sx-thumbs" aria-label="Diapositivas">
      <div
        className="sx-thumbs-list"
        ref={p.listRef}
        role="listbox"
        aria-label="Lista de diapositivas"
        tabIndex={0}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => {
          if ((e.target as HTMLElement).closest('.sx-thumb')) return
          e.preventDefault()
          p.onContextMenu({ x: e.clientX, y: e.clientY }, null)
        }}
        onDragOver={(e) => {
          if (!dragId.current) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
        }}
        onDrop={(e) => {
          e.preventDefault()
          if (dragId.current && drop !== null) p.onMove(dragId.current, drop)
          dragId.current = null
          setDrop(null)
        }}
      >
        {p.pres.slides.map((s, i) => (
          <div
            key={s.id}
            ref={(el) => {
              if (el) itemRefs.current.set(s.id, el)
              else itemRefs.current.delete(s.id)
            }}
            className={`sx-thumb${s.id === p.currentId ? ' is-current' : ''}${s.hidden ? ' is-hidden' : ''}${drop === i ? ' drop-before' : ''}${drop === i + 1 && i === p.pres.slides.length - 1 ? ' drop-after' : ''}`}
            role="option"
            aria-selected={s.id === p.currentId}
            aria-label={`Diapositiva ${i + 1}${slideTitle(s) ? `: ${slideTitle(s)}` : ''}${s.hidden ? ' (oculta)' : ''}`}
            draggable
            onDragStart={(e) => {
              dragId.current = s.id
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', `Diapositiva ${i + 1}`)
            }}
            onDragEnd={() => {
              dragId.current = null
              setDrop(null)
            }}
            onDragOver={(e) => {
              if (!dragId.current) return
              const r = e.currentTarget.getBoundingClientRect()
              setDrop(e.clientY < r.top + r.height / 2 ? i : i + 1)
            }}
            onMouseDown={() => p.onSelect(s.id)}
            onContextMenu={(e) => {
              e.preventDefault()
              p.onSelect(s.id)
              p.onContextMenu({ x: e.clientX, y: e.clientY }, s.id)
            }}
          >
            <span className="sx-thumb-num">
              {i + 1}
              {s.hidden && <EyeOff size={11} aria-hidden="true" />}
            </span>
            <Thumb slide={s} theme={p.pres.theme} size={p.pres.size} mediaUrl={p.mediaUrl} index={i} />
          </div>
        ))}
        <button type="button" className="sx-thumb-add" onClick={p.onNew} title="Nueva diapositiva (Ctrl M)">
          <Plus size={16} /> Nueva diapositiva
        </button>
      </div>
    </nav>
  )
}
