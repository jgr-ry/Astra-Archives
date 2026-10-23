import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Lock, Maximize2, PanelLeft, RotateCw, ZoomIn, ZoomOut } from 'lucide-react'
import type { Tab } from '../../state/store'
import { useStore } from '../../state/store'
import { loadPdf, MAX_CANVAS_PIXELS, pdfjs, type PDFDocumentProxy, type PDFPageProxy } from './pdfjs'

type Zoom = { mode: 'fit-width' } | { mode: 'fixed'; scale: number }

const ZOOM_STEPS = [0.25, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4]
const PAGE_GAP = 20
const PADDING = 24

interface Size {
  width: number
  height: number
}

type LoadState =
  | { status: 'loading' }
  | { status: 'password'; retry: boolean; submit: (pw: string) => void }
  | { status: 'error'; message: string }
  | { status: 'ready'; doc: PDFDocumentProxy; sizes: Size[] }

/** Tamaño en puntos de cada página (con su rotación propia), para reservar el espacio antes de pintarla. */
async function pageSizes(doc: PDFDocumentProxy): Promise<Size[]> {
  const sizes: Size[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const vp = page.getViewport({ scale: 1 })
    sizes.push({ width: vp.width, height: vp.height })
  }
  return sizes
}

export function PdfViewer({ tab }: { tab: Tab }) {
  const { actions } = useStore()
  const [load, setLoad] = useState<LoadState>({ status: 'loading' })
  const [zoom, setZoom] = useState<Zoom>({ mode: 'fit-width' })
  const [rotation, setRotation] = useState(0)
  const [current, setCurrent] = useState(1)
  const [thumbs, setThumbs] = useState(true)
  const [viewportWidth, setViewportWidth] = useState(800)
  const scroller = useRef<HTMLDivElement>(null)

  // Carga (y recarga cuando el archivo cambia fuera).
  useEffect(() => {
    let cancelled = false
    let task: ReturnType<typeof loadPdf> | null = null
    setLoad({ status: 'loading' })
    void (async () => {
      const res = await window.astra.files.readBytes(tab.file.path)
      if (cancelled) return
      if (!res.ok) {
        setLoad({ status: 'error', message: res.error.message })
        return
      }
      task = loadPdf(res.value)
      task.onPassword = (update: (pw: string) => void, reason: number) => {
        if (cancelled) return
        setLoad({
          status: 'password',
          retry: reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD,
          submit: (pw) => {
            setLoad({ status: 'loading' })
            update(pw)
          }
        })
      }
      try {
        const doc = await task.promise
        const sizes = await pageSizes(doc)
        if (!cancelled) setLoad({ status: 'ready', doc, sizes })
      } catch (err) {
        if (cancelled) return
        const name = (err as { name?: string })?.name
        setLoad({
          status: 'error',
          message:
            name === 'InvalidPDFException'
              ? 'El PDF está dañado y no se puede mostrar.'
              : `No se ha podido mostrar el PDF. ${err instanceof Error ? err.message : ''}`
        })
      }
    })()
    return () => {
      cancelled = true
      void task?.destroy()
    }
  }, [tab.file.path, tab.revision])

  // Ancho disponible para «ajustar al ancho».
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setViewportWidth(el.clientWidth))
    ro.observe(el)
    setViewportWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [load.status, thumbs])

  const sizes = load.status === 'ready' ? load.sizes : []
  const numPages = sizes.length
  const rotated = (s: Size) => (rotation % 180 === 0 ? s : { width: s.height, height: s.width })
  const widest = sizes.reduce((m, s) => Math.max(m, rotated(s).width), 0) || 595
  const scale =
    zoom.mode === 'fixed' ? zoom.scale : Math.max(0.25, Math.min(4, (viewportWidth - PADDING * 2 - 16) / widest))

  const zoomBy = useCallback(
    (dir: 1 | -1) => {
      const next =
        dir > 0 ? ZOOM_STEPS.find((z) => z > scale + 0.001) : [...ZOOM_STEPS].reverse().find((z) => z < scale - 0.001)
      if (next) setZoom({ mode: 'fixed', scale: next })
    },
    [scale]
  )

  const goTo = useCallback((page: number) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-page="${page}"]`)
    if (el && scroller.current) scroller.current.scrollTo({ top: el.offsetTop - PADDING })
  }, [])

  // Página actual = la que ocupa el primer tercio de la vista.
  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    const probe = el.scrollTop + el.clientHeight / 3
    let top = PADDING
    for (let i = 0; i < numPages; i++) {
      const h = rotated(sizes[i]!).height * scale
      if (probe < top + h + PAGE_GAP) {
        if (current !== i + 1) setCurrent(i + 1)
        return
      }
      top += h + PAGE_GAP
    }
  }

  // Al cambiar el zoom se conserva la página que se estaba leyendo.
  const anchor = useRef(current)
  anchor.current = current
  useLayoutEffect(() => {
    if (load.status === 'ready') goTo(anchor.current)
  }, [scale, rotation, load.status, goTo])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return
    if (e.key === '+' || e.key === '=') {
      e.preventDefault()
      zoomBy(1)
    } else if (e.key === '-') {
      e.preventDefault()
      zoomBy(-1)
    } else if (e.key === '0') {
      e.preventDefault()
      setZoom({ mode: 'fit-width' })
    }
  }

  // Ctrl + rueda: zoom del documento. Necesita un listener no pasivo para poder cancelar el zoom de la ventana.
  const zoomByRef = useRef(zoomBy)
  zoomByRef.current = zoomBy
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      zoomByRef.current(e.deltaY < 0 ? 1 : -1)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [load.status])

  if (load.status === 'loading') {
    return <div className="pdf-message" aria-busy="true">Abriendo el PDF…</div>
  }
  if (load.status === 'error') {
    return (
      <div className="pdf-message">
        <div className="dialog" role="alert">
          <h2>No se puede mostrar este PDF</h2>
          <p>{load.message}</p>
          <div className="dialog-actions">
            <button className="btn" onClick={() => actions.closeTab(tab.id)}>
              Cerrar pestaña
            </button>
          </div>
        </div>
      </div>
    )
  }
  if (load.status === 'password') {
    return <PasswordPrompt name={tab.file.name} retry={load.retry} onSubmit={load.submit} onCancel={() => actions.closeTab(tab.id)} />
  }

  return (
    <div className="pdf" onKeyDown={onKeyDown}>
      <div className="pdf-toolbar" role="toolbar" aria-label="Herramientas del visor">
        <button
          className="icon-btn"
          aria-pressed={thumbs}
          onClick={() => setThumbs((v) => !v)}
          title="Miniaturas"
          aria-label="Mostrar miniaturas"
        >
          <PanelLeft size={16} />
        </button>
        <span className="sep" />
        <button className="icon-btn" onClick={() => goTo(Math.max(1, current - 1))} title="Página anterior" aria-label="Página anterior" disabled={current <= 1}>
          <ChevronUp size={16} />
        </button>
        <button
          className="icon-btn"
          onClick={() => goTo(Math.min(numPages, current + 1))}
          title="Página siguiente"
          aria-label="Página siguiente"
          disabled={current >= numPages}
        >
          <ChevronDown size={16} />
        </button>
        <PageInput current={current} total={numPages} onGo={goTo} />
        <span style={{ color: 'var(--text-2)' }}>de {numPages}</span>
        <span className="title" />
        <button className="icon-btn" onClick={() => zoomBy(-1)} title="Alejar (Ctrl −)" aria-label="Alejar">
          <ZoomOut size={16} />
        </button>
        <span className="zoom-label" aria-live="polite">
          {Math.round(scale * 100)} %
        </span>
        <button className="icon-btn" onClick={() => zoomBy(1)} title="Acercar (Ctrl +)" aria-label="Acercar">
          <ZoomIn size={16} />
        </button>
        <button
          className="icon-btn"
          aria-pressed={zoom.mode === 'fit-width'}
          onClick={() => setZoom({ mode: 'fit-width' })}
          title="Ajustar al ancho (Ctrl 0)"
          aria-label="Ajustar al ancho"
        >
          <Maximize2 size={15} />
        </button>
        <span className="sep" />
        <button
          className="icon-btn"
          onClick={() => setRotation((r) => (r + 90) % 360)}
          title="Girar la vista 90°"
          aria-label="Girar la vista"
        >
          <RotateCw size={15} />
        </button>
      </div>
      <div className={`pdf-body${thumbs ? '' : ' no-thumbs'}`}>
        {thumbs && (
          <Thumbnails doc={load.doc} sizes={sizes} rotation={rotation} current={current} onSelect={goTo} />
        )}
        <div className="pdf-pages" ref={scroller} onScroll={onScroll} tabIndex={0} aria-label="Páginas">
          {sizes.map((s, i) => (
            <PageView key={i} doc={load.doc} number={i + 1} size={rotated(s)} scale={scale} rotation={rotation} root={scroller} />
          ))}
        </div>
      </div>
    </div>
  )
}

function PageInput({ current, total, onGo }: { current: number; total: number; onGo: (n: number) => void }) {
  const [value, setValue] = useState(String(current))
  useEffect(() => setValue(String(current)), [current])
  return (
    <input
      className="page-input"
      aria-label="Ir a la página"
      value={value}
      inputMode="numeric"
      onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return
        const n = Math.min(total, Math.max(1, Number(value) || 1))
        onGo(n)
        setValue(String(n))
      }}
      onBlur={() => setValue(String(current))}
    />
  )
}

/** Pinta una página solo cuando se acerca a la zona visible; la libera al alejarse. */
function useNearViewport(ref: React.RefObject<HTMLElement | null>, root: React.RefObject<HTMLElement | null>, margin = '600px') {
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver((entries) => setNear(entries.some((e) => e.isIntersecting)), {
      root: root.current,
      rootMargin: margin
    })
    io.observe(el)
    return () => io.disconnect()
  }, [ref, root, margin])
  return near
}

async function renderInto(
  page: PDFPageProxy,
  canvas: HTMLCanvasElement,
  scale: number,
  rotation: number,
  signal: { cancelled: boolean; task?: { cancel(): void } }
) {
  const viewport = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 })
  let ratio = window.devicePixelRatio || 1
  if (viewport.width * viewport.height * ratio * ratio > MAX_CANVAS_PIXELS) {
    ratio = Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height))
  }
  canvas.width = Math.floor(viewport.width * ratio)
  canvas.height = Math.floor(viewport.height * ratio)
  canvas.style.width = `${Math.floor(viewport.width)}px`
  canvas.style.height = `${Math.floor(viewport.height)}px`
  const task = page.render({
    canvas,
    viewport,
    transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined
  })
  signal.task = task
  await task.promise
  return viewport
}

function PageView({
  doc,
  number,
  size,
  scale,
  rotation,
  root
}: {
  doc: PDFDocumentProxy
  number: number
  size: Size
  scale: number
  rotation: number
  root: React.RefObject<HTMLDivElement | null>
}) {
  const box = useRef<HTMLDivElement>(null)
  const near = useNearViewport(box, root)
  const [rendered, setRendered] = useState(false)

  useEffect(() => {
    const host = box.current
    if (!near || !host) return
    const signal: { cancelled: boolean; task?: { cancel(): void } } = { cancelled: false }
    const canvas = document.createElement('canvas')
    const text = document.createElement('div')
    text.className = 'textLayer'
    let textLayer: InstanceType<typeof pdfjs.TextLayer> | null = null
    void (async () => {
      try {
        const page = await doc.getPage(number)
        if (signal.cancelled) return
        const viewport = await renderInto(page, canvas, scale, rotation, signal)
        if (signal.cancelled) return
        host.querySelectorAll('canvas, .textLayer').forEach((n) => n.remove())
        host.append(canvas, text)
        setRendered(true)
        textLayer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport })
        await textLayer.render()
      } catch (err) {
        if ((err as { name?: string })?.name !== 'RenderingCancelledException') console.warn('[pdf] página', number, err)
      }
    })()
    return () => {
      signal.cancelled = true
      signal.task?.cancel()
      textLayer?.cancel()
    }
  }, [near, doc, number, scale, rotation])

  // Al salir de la zona cercana se libera la memoria del lienzo.
  useEffect(() => {
    if (near) return
    box.current?.querySelectorAll('canvas, .textLayer').forEach((n) => n.remove())
    setRendered(false)
  }, [near])

  return (
    <div
      ref={box}
      className="pdf-page"
      data-page={number}
      aria-label={`Página ${number}`}
      style={{
        width: Math.floor(size.width * scale),
        height: Math.floor(size.height * scale),
        ['--total-scale-factor' as string]: scale
      }}
    >
      {!rendered && <span className="pdf-page-placeholder">{number}</span>}
    </div>
  )
}

function Thumbnails({
  doc,
  sizes,
  rotation,
  current,
  onSelect
}: {
  doc: PDFDocumentProxy
  sizes: Size[]
  rotation: number
  current: number
  onSelect: (n: number) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    root.current?.querySelector(`[data-thumb="${current}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [current])
  return (
    <nav className="pdf-thumbs" ref={root} aria-label="Miniaturas de páginas">
      {sizes.map((s, i) => (
        <Thumb key={i} doc={doc} number={i + 1} size={s} rotation={rotation} active={current === i + 1} onSelect={onSelect} root={root} />
      ))}
    </nav>
  )
}

function Thumb({
  doc,
  number,
  size,
  rotation,
  active,
  onSelect,
  root
}: {
  doc: PDFDocumentProxy
  number: number
  size: Size
  rotation: number
  active: boolean
  onSelect: (n: number) => void
  root: React.RefObject<HTMLDivElement | null>
}) {
  const frame = useRef<HTMLSpanElement>(null)
  const near = useNearViewport(frame, root, '300px')
  const width = 130
  const r = rotation % 180 === 0 ? size : { width: size.height, height: size.width }
  const scale = width / r.width

  useEffect(() => {
    const host = frame.current
    if (!near || !host) return
    const signal: { cancelled: boolean; task?: { cancel(): void } } = { cancelled: false }
    const canvas = document.createElement('canvas')
    void (async () => {
      try {
        const page = await doc.getPage(number)
        if (signal.cancelled) return
        await renderInto(page, canvas, scale, rotation, signal)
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
  }, [near, doc, number, scale, rotation])

  return (
    <button className="thumb" data-thumb={number} aria-current={active} onClick={() => onSelect(number)} aria-label={`Ir a la página ${number}`}>
      <span className="thumb-frame" ref={frame} style={{ aspectRatio: `${r.width} / ${r.height}` }} />
      {number}
    </button>
  )
}

function PasswordPrompt({
  name,
  retry,
  onSubmit,
  onCancel
}: {
  name: string
  retry: boolean
  onSubmit: (pw: string) => void
  onCancel: () => void
}) {
  const [pw, setPw] = useState('')
  return (
    <div className="pdf-message">
      <form
        className="dialog"
        onSubmit={(e) => {
          e.preventDefault()
          if (pw) onSubmit(pw)
        }}
      >
        <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Lock size={16} /> «{name}» está protegido
        </h2>
        <p>Escribe la contraseña para abrirlo. No se guarda en ningún sitio.</p>
        <input
          className="field"
          type="password"
          autoFocus
          aria-label="Contraseña"
          value={pw}
          onChange={(e) => setPw(e.target.value)}
        />
        {retry && <div className="field-error">La contraseña no es correcta.</div>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onCancel}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary" disabled={!pw}>
            Abrir
          </button>
        </div>
      </form>
    </div>
  )
}
