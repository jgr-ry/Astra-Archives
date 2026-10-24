import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { Copy, Highlighter, Strikethrough, Underline } from 'lucide-react'
import { mergeLineRects, rectToQuad } from '@core/pdf/geometry'
import { originalPageIds, type Item, type MarkupKind, type PageInst, type Rect } from '@core/pdf/types'
import { MARKUP_TOOLS, useEditor, withItems } from './context'
import { FormLayer } from './FormLayer'
import { uid } from './history'
import { Overlay } from './Overlay'
import { pdfjs } from './pdfjs'

export const PAGE_GAP = 20
export const PADDING = 24

export interface PagesHandle {
  goTo(n: number): void
  /** Desplaza para que se vea el rectángulo (espacio de usuario) de la página. */
  reveal(pageId: string, rect: Rect): void
}

/** Pinta una página solo cuando se acerca a la zona visible; la libera al alejarse. */
export function useNearViewport(ref: React.RefObject<HTMLElement | null>, root: React.RefObject<HTMLElement | null>, margin = '600px') {
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver((entries) => setNear(entries.some((e) => e.isIntersecting)), { root: root.current, rootMargin: margin })
    io.observe(el)
    return () => io.disconnect()
  }, [ref, root, margin])
  return near
}

export const PagesView = forwardRef<PagesHandle, { scale: number; onCurrent: (n: number) => void; onWidth: (w: number) => void }>(function PagesView(
  { scale, onCurrent, onWidth },
  ref
) {
  const ed = useEditor()
  const { state, session, tool } = ed
  const scroller = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const pages = state.pages
  const originals = originalPageIds(pages)

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    // Con la pestaña oculta (display: none) el ancho es 0: se conserva el último válido.
    const report = () => el.clientWidth > 0 && onWidth(el.clientWidth)
    const ro = new ResizeObserver(report)
    ro.observe(el)
    report()
    return () => ro.disconnect()
  }, [onWidth])

  const heights = pages.map((p) => session.viewport(p, scale).height)

  const goTo = useCallback((n: number) => {
    const el = scroller.current?.querySelector<HTMLElement>(`.pdf-page[data-page="${n}"]`)
    if (el && scroller.current) scroller.current.scrollTo({ top: el.offsetTop - PADDING })
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      goTo,
      reveal(pageId, rect) {
        const el = scroller.current?.querySelector<HTMLElement>(`.pdf-page[data-page-id="${pageId}"]`)
        const inst = pages.find((p) => p.id === pageId)
        if (!el || !inst || !scroller.current) return
        const v = session.viewport(inst, scale).rectToView(rect)
        const top = el.offsetTop + v[1] - scroller.current.clientHeight / 3
        scroller.current.scrollTo({ top: Math.max(0, top) })
      }
    }),
    [goTo, pages, session, scale]
  )

  // Página actual = la que ocupa el primer tercio de la vista.
  const currentRef = useRef(1)
  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    const probe = el.scrollTop + el.clientHeight / 3
    let top = PADDING
    for (let i = 0; i < heights.length; i++) {
      const h = heights[i]!
      if (probe < top + h + PAGE_GAP) {
        if (currentRef.current !== i + 1) {
          currentRef.current = i + 1
          onCurrent(i + 1)
        }
        return
      }
      top += h + PAGE_GAP
    }
  }
  // Al cambiar el zoom se conserva la página que se estaba leyendo.
  useLayoutEffect(() => {
    goTo(currentRef.current)
  }, [scale, goTo])

  /* Marcas sobre el texto seleccionado */
  const markSelection = (kind: MarkupKind): boolean => {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || !scroller.current) return false
    const byPage = new Map<string, Rect[]>()
    const boxes = [...scroller.current.querySelectorAll<HTMLElement>('.pdf-page')]
    for (let r = 0; r < sel.rangeCount; r++) {
      for (const cr of sel.getRangeAt(r).getClientRects()) {
        if (cr.width < 1 || cr.height < 1) continue
        const cx = cr.left + cr.width / 2
        const cy = cr.top + cr.height / 2
        const box = boxes.find((b) => {
          const br = b.getBoundingClientRect()
          return cx >= br.left && cx <= br.right && cy >= br.top && cy <= br.bottom
        })
        if (!box) continue
        const br = box.getBoundingClientRect()
        const id = box.dataset['pageId']!
        const list = byPage.get(id) ?? []
        list.push([cr.left - br.left, cr.top - br.top, cr.right - br.left, cr.bottom - br.top])
        byPage.set(id, list)
      }
    }
    if (!byPage.size) return false
    const st = ed.styles[kind]
    ed.commit((s) => {
      let out = s
      for (const [pageId, rects] of byPage) {
        const inst = s.pages.find((p) => p.id === pageId)
        if (!inst) continue
        const vp = session.viewport(inst, scale)
        const rot = session.rotation(inst)
        const quads = mergeLineRects(rects).map((r) => rectToQuad(vp.rectToPdf(r), rot))
        const item: Item = { id: uid(), rot, kind, quads, color: st.color, opacity: st.opacity }
        out = withItems(out, pageId, (l) => [...l, item])
      }
      return out
    })
    sel.removeAllRanges()
    setMenu(null)
    return true
  }

  const onMouseUp = (e: React.MouseEvent) => {
    if (ed.readOnly) return
    if (MARKUP_TOOLS.includes(tool)) {
      markSelection(tool as MarkupKind)
      return
    }
    if (tool !== 'select') return
    // Menú rápido junto al texto seleccionado.
    window.setTimeout(() => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || !scroller.current?.contains(sel.anchorNode)) return setMenu(null)
      const host = scroller.current.getBoundingClientRect()
      setMenu({ x: e.clientX - host.left + scroller.current.scrollLeft, y: e.clientY - host.top + scroller.current.scrollTop + 12 })
    }, 0)
  }

  useEffect(() => {
    if (!menu) return
    const onSel = () => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed) setMenu(null)
    }
    document.addEventListener('selectionchange', onSel)
    return () => document.removeEventListener('selectionchange', onSel)
  }, [menu])

  return (
    <div
      className={`pdf-pages${MARKUP_TOOLS.includes(tool) ? ' is-marking' : ''}`}
      ref={scroller}
      onScroll={onScroll}
      onMouseUp={onMouseUp}
      onPointerDown={(e) => {
        // Clic en una zona vacía: se quita la selección de elementos.
        if ((e.target as HTMLElement).closest('.pe-item, .pe-text, .pe-image, .pe-note, .pe-handle, .pe-popover, .pe-capture, .pe-forms')) return
        ed.select(null)
      }}
      tabIndex={0}
      aria-label="Páginas"
    >
      {pages.map((inst, i) => (
        <PageView key={inst.id} inst={inst} number={i + 1} total={pages.length} scale={scale} root={scroller} forms={originals.has(inst.id) && inst.src === 0 && !inst.raster} />
      ))}
      {menu && (
        <div className="pe-selmenu" style={{ left: menu.x, top: menu.y }} role="toolbar" aria-label="Acciones con el texto seleccionado" onMouseDown={(e) => e.preventDefault()}>
          <button type="button" className="tb-btn" title="Resaltar" aria-label="Resaltar selección" onClick={() => markSelection('highlight')}>
            <Highlighter size={15} />
          </button>
          <button type="button" className="tb-btn" title="Subrayar" aria-label="Subrayar selección" onClick={() => markSelection('underline')}>
            <Underline size={15} />
          </button>
          <button type="button" className="tb-btn" title="Tachar" aria-label="Tachar selección" onClick={() => markSelection('strikeout')}>
            <Strikethrough size={15} />
          </button>
          <button
            type="button"
            className="tb-btn"
            title="Copiar"
            aria-label="Copiar selección"
            onClick={() => {
              void navigator.clipboard.writeText(window.getSelection()?.toString() ?? '')
              setMenu(null)
            }}
          >
            <Copy size={15} />
          </button>
        </div>
      )}
    </div>
  )
})

function PageView({
  inst,
  number,
  total,
  scale,
  root,
  forms
}: {
  inst: PageInst
  number: number
  total: number
  scale: number
  root: React.RefObject<HTMLDivElement | null>
  forms: boolean
}) {
  const { session } = useEditor()
  const box = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const near = useNearViewport(box, root)
  const [rendered, setRendered] = useState(false)
  const rot = session.rotation(inst)
  const vp = session.viewport(inst, scale)

  useEffect(() => {
    const host = layer.current
    if (!near || !host) return
    const signal: { cancelled: boolean; task?: { cancel(): void } } = { cancelled: false }
    const canvas = document.createElement('canvas')
    let textLayer: InstanceType<typeof pdfjs.TextLayer> | null = null
    const ratio = window.devicePixelRatio || 1
    void (async () => {
      try {
        const { canvas: c, viewport } = await session.render(inst, scale * ratio, { canvas, signal, widgets: !forms })
        if (signal.cancelled) return
        c.style.width = `${Math.floor(viewport.width / ratio)}px`
        c.style.height = `${Math.floor(viewport.height / ratio)}px`
        host.replaceChildren(c)
        setRendered(true)
        const page = inst.raster ? null : await session.page(inst)
        if (!page || signal.cancelled) return
        const text = document.createElement('div')
        text.className = 'textLayer'
        host.append(text)
        textLayer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport: page.getViewport({ scale, rotation: rot }) })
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [near, session, inst.src, inst.index, inst.raster, rot, scale, forms])

  useEffect(() => {
    if (near) return
    layer.current?.replaceChildren()
    setRendered(false)
  }, [near])

  return (
    <div
      ref={box}
      className="pdf-page"
      data-page={number}
      data-page-id={inst.id}
      aria-label={`Página ${number}`}
      style={{ width: Math.floor(vp.width), height: Math.floor(vp.height), ['--total-scale-factor' as string]: scale }}
    >
      <div className="pe-render" ref={layer} />
      {!rendered && <span className="pdf-page-placeholder">{number}</span>}
      {near && <Overlay inst={inst} vp={vp} index={number - 1} total={total} />}
      {near && forms && <FormLayer inst={inst} vp={vp} />}
    </div>
  )
}
