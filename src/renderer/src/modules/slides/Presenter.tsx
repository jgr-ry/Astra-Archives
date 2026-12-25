import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, RotateCcw, X } from 'lucide-react'
import { slideHeight, slideTitle, slideWidth, type Presentation, type Slide } from '@core/slides/model'
import type { RenderOptions } from '@core/slides/render'
import { SlideView } from './SlideView'

/**
 * Modo presentación a pantalla completa. Avanza con clic, flechas, espacio, Intro, Av Pág o la
 * rueda del ratón; retrocede con flecha izquierda, Re Pág, clic derecho o la rueda; Esc sale. Reproduce las animaciones de
 * entrada (por clics) y las transiciones del modelo. La vista del moderador muestra además la
 * siguiente diapositiva, las notas y un cronómetro.
 */

export interface PresenterProps {
  pres: Presentation
  /** Índice (en todas las diapositivas) desde el que se empieza. */
  start: number
  presenter: boolean
  mediaUrl: RenderOptions['mediaUrl']
  onExit: (lastSlideId: string | null) => void
}

interface Pos {
  index: number
  step: number
}

const clicksOf = (s: Slide | undefined) => (s ? Math.max(0, ...s.elements.map((e) => e.anim?.order ?? 0)) : 0)

function useFit(ref: React.RefObject<HTMLElement | null>, W: number, H: number) {
  const [k, setK] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setK(Math.min(el.clientWidth / W, el.clientHeight / H))
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref, W, H])
  return k
}

function fmtTime(ms: number) {
  const s = Math.floor(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`
}

export function Presenter({ pres, start, presenter, mediaUrl, onExit }: PresenterProps) {
  const slides = useMemo(() => pres.slides.filter((s) => !s.hidden), [pres.slides])
  const W = slideWidth(pres)
  const H = slideHeight(pres)
  const firstIndex = useMemo(() => {
    // Si se empieza en una diapositiva oculta, se empieza en la siguiente visible.
    const target = pres.slides.slice(start).find((s) => !s.hidden)
    return Math.max(0, target ? slides.indexOf(target) : 0)
  }, [pres.slides, slides, start])
  const [pos, setPos] = useState<Pos>({ index: firstIndex, step: 0 })
  const [entering, setEntering] = useState<number | null>(null)
  const [prev, setPrev] = useState<{ index: number; key: number } | null>(null)
  const [blank, setBlank] = useState<'black' | 'white' | null>(null)
  const [t0, setT0] = useState(() => Date.now())
  const [now, setNow] = useState(() => Date.now())
  const rootRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const k = useFit(stageRef, W, H)
  const ended = pos.index >= slides.length
  const slide = slides[pos.index]
  const posRef = useRef(pos)
  posRef.current = pos

  useEffect(() => {
    const el = rootRef.current
    el?.focus()
    // Pantalla completa del sistema (si no se puede, se queda en la ventana).
    if (el && !document.fullscreenElement) el.requestFullscreen?.().catch(() => undefined)
    // Esc en pantalla completa lo consume el sistema (sale de pantalla completa): se termina también la presentación.
    // Si la presentación anterior aún se estaba cerrando, su salida de pantalla completa puede llegar justo
    // después de entrar en esta: esa no la ha pedido nadie, y la presentación sigue en la ventana.
    let fullAt = 0
    const onFs = () => {
      if (document.fullscreenElement) fullAt = Date.now()
      else if (fullAt && Date.now() - fullAt > 400) exitRef.current()
      else fullAt = 0
    }
    document.addEventListener('fullscreenchange', onFs)
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => {
      document.removeEventListener('fullscreenchange', onFs)
      window.clearInterval(timer)
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    }
  }, [])

  const exit = useCallback(() => {
    const p = posRef.current
    onExit(slides[Math.min(p.index, slides.length - 1)]?.id ?? null)
  }, [onExit, slides])
  const exitRef = useRef(exit)
  exitRef.current = exit

  const go = useCallback(
    (index: number, step: number) => {
      const cur = posRef.current
      if (index !== cur.index) setPrev({ index: cur.index, key: Date.now() })
      setEntering(null)
      setPos({ index, step })
    },
    []
  )

  const next = useCallback(() => {
    setBlank(null)
    const { index, step } = posRef.current
    if (index >= slides.length) return exit()
    if (step < clicksOf(slides[index])) {
      setEntering(step + 1)
      setPos({ index, step: step + 1 })
      return
    }
    go(index + 1, 0)
  }, [slides, exit, go])

  const back = useCallback(() => {
    setBlank(null)
    const { index, step } = posRef.current
    if (index < slides.length && step > 0) {
      setEntering(null)
      setPos({ index, step: step - 1 })
      return
    }
    if (index <= 0) return
    const target = Math.min(index - 1, slides.length - 1)
    setPrev(null)
    setEntering(null)
    setPos({ index: target, step: clicksOf(slides[target]) })
  }, [slides])

  const onKey = (e: React.KeyboardEvent) => {
    const key = e.key
    if (['ArrowRight', 'ArrowDown', ' ', 'Enter', 'PageDown', 'n', 'N'].includes(key)) next()
    else if (['ArrowLeft', 'ArrowUp', 'Backspace', 'PageUp', 'p', 'P'].includes(key)) back()
    else if (key === 'Home') go(0, 0)
    else if (key === 'End') go(slides.length - 1, clicksOf(slides[slides.length - 1]))
    else if (key === 'Escape') exit()
    else if (key === 'b' || key === 'B' || key === '.') setBlank((b) => (b === 'black' ? null : 'black'))
    else if (key === 'w' || key === 'W' || key === ',') setBlank((b) => (b === 'white' ? null : 'white'))
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  // Rueda del ratón: abajo avanza y arriba retrocede, un paso por gesto (un panel táctil envía muchos eventos).
  const wheelAt = useRef(0)
  const onWheel = (e: React.WheelEvent) => {
    // Sobre las notas de la vista del moderador, la rueda las desplaza.
    if (Math.abs(e.deltaY) < 4 || (e.target as HTMLElement).closest('.sx-pv-side')) return
    const now = Date.now()
    if (now - wheelAt.current < 350) return
    wheelAt.current = now
    if (e.deltaY > 0) next()
    else back()
  }

  // Estado de animación de cada elemento según el clic actual.
  const animOf = (s: Slide | undefined, step: number, enter: number | null): Record<string, 'hidden' | 'enter'> => {
    const out: Record<string, 'hidden' | 'enter'> = {}
    for (const el of s?.elements ?? []) {
      if (!el.anim) continue
      if (el.anim.order > step) out[el.id] = 'hidden'
      else if (enter !== null && el.anim.order === enter) out[el.id] = 'enter'
    }
    return out
  }

  const tr = slide?.transition && slide.transition.type !== 'none' && prev ? slide.transition : null
  const prevSlide = prev && tr ? slides[prev.index] : undefined
  const trClass = tr ? `sx-tr sx-tr-${tr.type}${tr.dir ? ` sx-tr-${tr.dir}` : ''}` : ''
  const nextSlide = slides[pos.index + (pos.step < clicksOf(slide) ? 0 : 1)]

  const stage = (
    <div
      className="sx-show-stage"
      ref={stageRef}
      onClick={() => next()}
      onContextMenu={(e) => {
        e.preventDefault()
        back()
      }}
    >
      {ended ? (
        <div className="sx-show-end">Fin de la presentación. Haz clic para salir.</div>
      ) : (
        k > 0 && (
          <div className="sx-show-frame" style={{ width: W * k, height: H * k }}>
            {prevSlide && (
              <div className="sx-show-layer" key={`p${prev!.key}`}>
                <SlideView slide={prevSlide} pres={pres} mediaUrl={mediaUrl} mode="show" prefix="sp-" scale={k} />
              </div>
            )}
            <div
              className={`sx-show-layer ${trClass}`}
              key={`c${pos.index}-${prev?.key ?? 0}`}
              style={tr ? { animationDuration: `${Math.max(100, tr.duration)}ms` } : undefined}
              onAnimationEnd={(e) => e.target === e.currentTarget && setPrev(null)}
              data-testid="show-slide"
              data-index={pos.index}
            >
              {slide && <SlideView slide={slide} pres={pres} mediaUrl={mediaUrl} mode="show" prefix="ss-" scale={k} anim={animOf(slide, pos.step, entering)} />}
            </div>
          </div>
        )
      )}
      {blank && <div className={`sx-show-blank sx-show-${blank}`} />}
    </div>
  )

  return (
    <div
      ref={rootRef}
      className={`sx-show${presenter ? ' sx-show-presenter' : ''}`}
      tabIndex={-1}
      onKeyDown={onKey}
      onWheel={onWheel}
      role="dialog"
      aria-modal="true"
      aria-label={presenter ? 'Vista del moderador' : 'Presentación'}
      data-testid="slideshow"
    >
      {presenter ? (
        <div className="sx-pv">
          <div className="sx-pv-main">
            {stage}
            <div className="sx-pv-bar">
              <button type="button" className="sx-pv-btn" onClick={back} aria-label="Anterior">
                <ChevronLeft size={18} />
              </button>
              <span className="sx-pv-count">
                Diapositiva {Math.min(pos.index + 1, slides.length)} de {slides.length}
              </span>
              <button type="button" className="sx-pv-btn" onClick={next} aria-label="Siguiente">
                <ChevronRight size={18} />
              </button>
              <span className="sx-grow" />
              <span className="sx-pv-timer" aria-label="Tiempo transcurrido">
                {fmtTime(now - t0)}
              </span>
              <button type="button" className="sx-pv-btn" onClick={() => (setT0(Date.now()), setNow(Date.now()))} aria-label="Reiniciar el cronómetro" title="Reiniciar el cronómetro">
                <RotateCcw size={16} />
              </button>
              <span className="sx-pv-clock">{new Date(now).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</span>
              <button type="button" className="sx-pv-btn" onClick={exit} aria-label="Terminar la presentación" title="Terminar (Esc)">
                <X size={18} />
              </button>
            </div>
          </div>
          <aside className="sx-pv-side">
            <h3>Siguiente</h3>
            <div className="sx-pv-next">
              {nextSlide ? (
                <div style={{ width: 300, height: (300 * H) / W, overflow: 'hidden' }}>
                  <SlideView slide={nextSlide} pres={pres} mediaUrl={mediaUrl} mode="show" prefix="sn-" scale={300 / W} />
                </div>
              ) : (
                <div className="sx-pv-none">Fin de la presentación</div>
              )}
              {nextSlide && nextSlide === slide && <span className="sx-pv-note">Quedan animaciones en esta diapositiva</span>}
            </div>
            <h3>Notas{slide ? ` · ${slideTitle(slide) || `Diapositiva ${pos.index + 1}`}` : ''}</h3>
            <div className="sx-pv-notes" data-testid="presenter-notes">
              {slide?.notes ? slide.notes : <span className="sx-pv-none">Sin notas</span>}
            </div>
          </aside>
        </div>
      ) : (
        stage
      )}
    </div>
  )
}
