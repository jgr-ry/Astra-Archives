import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useEditorState, type Editor as TiptapEditor } from '@tiptap/react'
import { AlertTriangle, Minus, Plus, StickyNote, X } from 'lucide-react'
import type { EditorProps } from '../types'
import {
  SIZE_16_9,
  SIZE_4_3,
  slideTitle,
  elementText,
  emptyPresentation,
  isEmptyBody,
  newId,
  resolveFont,
  slideHeight,
  slideWidth,
  type Animation,
  type Background,
  type ChartElement,
  type Color,
  type ImageElement,
  type LayoutId,
  type Media,
  type Presentation,
  type Slide,
  type SlideElement,
  type Theme
} from '@core/slides/model'
import { DEFAULT_THEME, newSlide } from '@core/slides/themes'
import { alignElements, distributeElements, duplicateSlides, expandGroups, groupElements, moveSlides, reorderElements, ungroupElements } from '@core/slides/ops'
import {
  applyLayout,
  centered,
  copyElements,
  deleteCol,
  deleteRow,
  elementTextFormat,
  fitSize,
  formatElementParagraphs,
  formatElementText,
  hasMerges,
  hasText,
  insertCol,
  insertRow,
  newChart,
  newShape,
  newTable,
  newTextBox,
  rescaleSlide,
  setCell,
  type RunProps
} from '@core/slides/edit'
import { SLIDE_CSS, printableHtml, slideHtml } from '@core/slides/render'
import { isLineGeom } from '@core/slides/geometry'
import type { ReadResult } from '@core/slides/pptx-read'
import { Menu, type MenuEntry } from '../../components/Menu'
import { pptxClient } from './pptxClient'
import { useDeck } from './state'
import { Canvas, type EditTarget } from './Canvas'
import { Thumbnails } from './Thumbnails'
import { Ribbon, type CurrentFormat, type RibbonOps, type RibbonTab } from './Ribbon'
import { Presenter } from './Presenter'
import { ChartDialog } from './dialogs'
import { IMAGE_EXTENSIONS, dataUrl, fallbackPngs, htmlToPng, prepareImage, useMediaUrls } from './media'
import './slides.css'

/** Punto de entrada del editor del módulo «slides». */
export default function Editor(props: EditorProps) {
  const [loaded, setLoaded] = useState<ReadResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { bytes, register } = props

  useEffect(() => {
    let alive = true
    setLoaded(null)
    setError(null)
    if (bytes.length === 0) {
      const pres = emptyPresentation(DEFAULT_THEME, SIZE_16_9)
      pres.slides.push(newSlide('title', pres.size))
      setLoaded({ pres, warnings: [] })
      return
    }
    pptxClient.read(bytes).then(
      (r) => alive && setLoaded(r),
      (e: unknown) => alive && setError(e instanceof Error ? e.message : String(e))
    )
    return () => {
      alive = false
    }
  }, [bytes])

  // Si no se pudo leer, guardar devuelve el archivo tal cual (nunca una presentación vacía).
  useEffect(() => {
    if (!error) return
    register({ serialize: async () => bytes })
    return () => register(null)
  }, [error, bytes, register])

  if (error)
    return (
      <div className="overview">
        <div className="notice notice-error">
          <AlertTriangle size={16} style={{ flex: 'none', marginTop: 2 }} />
          <div>
            <p>
              <strong>No se puede abrir esta presentación.</strong>
            </p>
            <p>{error}</p>
          </div>
        </div>
      </div>
    )
  if (!loaded)
    return (
      <div className="pdf-message" aria-busy="true">
        Abriendo presentación…
      </div>
    )
  return <SlidesEditor {...props} initial={loaded} />
}

/* ── Utilidades ────────────────────────────────────────────────────────── */

/** Zoom: 1 = tamaño real (1 pt = 4/3 px). */
const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3]
const PX_PER_PT = 96 / 72

interface Clip {
  kind: 'elements' | 'slides'
  elements?: SlideElement[]
  slides?: Slide[]
  media: Record<string, Media>
  text: string
  fromSlide?: string
  /** Tamaño de la presentación de origen (las diapositivas se ajustan al pegarlas en otra). */
  size: Presentation['size']
  pastes: number
}
/** Portapapeles interno (compartido entre presentaciones abiertas). */
let clip: Clip | null = null

function mediaOf(pres: Presentation, els: SlideElement[], slides: Slide[] = []): Record<string, Media> {
  const out: Record<string, Media> = {}
  for (const e of [...els, ...slides.flatMap((s) => s.elements)]) if (e.kind === 'image' && pres.media[e.mediaId]) out[e.mediaId] = pres.media[e.mediaId]!
  for (const s of slides) if (s.background?.type === 'image' && pres.media[s.background.mediaId]) out[s.background.mediaId] = pres.media[s.background.mediaId]!
  return out
}

const typingTarget = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  return !!el?.closest?.('input, textarea, select, [contenteditable="true"], .ProseMirror')
}

/* ── Editor ────────────────────────────────────────────────────────────── */

function SlidesEditor({ tab, setDirty, register, services, initial }: EditorProps & { initial: ReadResult }) {
  const deck = useDeck(initial.pres)
  const { st, actions, slide, selected, updateSlide } = deck
  const pres = st.pres
  const live = useRef({ st, slide, selected })
  live.current = { st, slide, selected }
  const mediaUrl = useMediaUrls(pres.media)
  const [editing, setEditingState] = useState<EditTarget | null>(null)
  const editingRef = useRef(editing)
  editingRef.current = editing
  const [textEditor, setTextEditor] = useState<TiptapEditor | null>(null)
  const [ribbonTab, setRibbonTab] = useState<RibbonTab>('inicio')
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [stage, setStage] = useState({ w: 0, h: 0 })
  const [show, setShow] = useState<{ start: number; presenter: boolean } | null>(null)
  const [notesOpen, setNotesOpen] = useState(true)
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; items: MenuEntry[]; label: string } | null>(null)
  const [chartEdit, setChartEdit] = useState<string | null>(null)
  const [notice, setNotice] = useState(initial.warnings.length > 0)
  const thumbsRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  /**
   * Lleva el foco al lienzo si estaba en las miniaturas: con elementos recién insertados o pegados,
   * Supr y las flechas deben actuar sobre ellos y no sobre la diapositiva.
   */
  const focusCanvas = () => {
    if (thumbsRef.current?.contains(document.activeElement)) rootRef.current?.querySelector<HTMLElement>('.sx-stage')?.focus({ preventScroll: true })
  }
  const servicesRef = useRef(services)
  servicesRef.current = services
  const W = slideWidth(pres)
  const H = slideHeight(pres)

  /* Cambios sin guardar */
  useEffect(() => {
    if (st.version > 0) setDirty(true)
  }, [st.version, setDirty])

  /* Guardar, imprimir y exportar a PDF */
  const presRef = useRef(pres)
  presRef.current = pres
  useEffect(() => {
    register({
      serialize: async () => {
        const p = presRef.current
        return pptxClient.write(p, await fallbackPngs(p))
      },
      toPrintableHtml: async () => {
        const p = presRef.current
        const urls = new Map<string, string>()
        const html = printableHtml(p, (id) => {
          const m = p.media[id]
          if (!m) return undefined
          if (!urls.has(id)) urls.set(id, dataUrl(m))
          return urls.get(id)
        })
        return { html, options: { preferCSSPageSize: true } }
      }
    })
    return () => register(null)
  }, [register])

  /* Edición de texto */
  const setEditing = useCallback(
    (t: EditTarget | null) => {
      const prev = editingRef.current
      if (prev && (!t || t.id !== prev.id)) {
        // Un cuadro de texto que se deja vacío se elimina (como en PowerPoint).
        const s = live.current.slide
        const el = s?.elements.find((e) => e.id === prev.id)
        if (el && el.kind === 'shape' && el.textBox && !el.placeholder && isEmptyBody(el.text)) {
          updateSlide((sl) => ({ ...sl, elements: sl.elements.filter((e) => e.id !== prev.id) }), { sel: [] })
        }
        actions.breakKey()
      }
      editingRef.current = t
      setEditingState(t)
    },
    [actions, updateSlide]
  )
  // Cambiar de diapositiva termina la edición.
  useEffect(() => {
    if (editingRef.current) setEditing(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.slideId])
  useEffect(() => {
    if (editing && !slide?.elements.some((e) => e.id === editing.id)) setEditing(null)
  }, [slide, editing, setEditing])

  const editEl = editing ? slide?.elements.find((e) => e.id === editing.id) : undefined
  const editDefaults: RunProps = editEl?.kind === 'shape' && editEl.text ? { size: 18, color: 'tx1', ...editEl.text.defaults } : { size: 18, color: 'tx1' }
  const editorFmt = useEditorState({
    editor: textEditor,
    selector: ({ editor: e }) => {
      if (!e) return null
      const rs = e.getAttributes('runStyle') as { color?: string | null; size?: number | null; font?: string | null }
      const pa = e.getAttributes('paragraph')
      return {
        bold: e.isActive('bold'),
        italic: e.isActive('italic'),
        underline: e.isActive('underline'),
        strike: e.isActive('strike'),
        size: rs.size ?? null,
        font: rs.font ?? null,
        color: rs.color ?? null,
        align: (pa['align'] as string | null) ?? 'left',
        bullet: (pa['bullet'] as string | null) ?? 'none',
        canUndo: e.can().undo(),
        canRedo: e.can().redo()
      }
    }
  })
  const fmt: CurrentFormat | null = useMemo(() => {
    if (textEditor && editorFmt) {
      return {
        bold: editorFmt.bold,
        italic: editorFmt.italic,
        underline: editorFmt.underline,
        strike: editorFmt.strike,
        size: String(editorFmt.size ?? editDefaults.size ?? 18),
        font: resolveFont(editorFmt.font ?? editDefaults.font, pres.theme, editEl?.placeholder === 'title' ? 'heading' : 'body'),
        color: editorFmt.color ?? editDefaults.color ?? null,
        align: editorFmt.align,
        bullet: editorFmt.bullet
      }
    }
    const first = selected.find(hasText)
    if (!first) return null
    const f = elementTextFormat(first)
    return {
      bold: !!f.bold,
      italic: !!f.italic,
      underline: !!f.underline,
      strike: !!f.strike,
      size: f.size !== undefined ? String(f.size) : '18',
      font: resolveFont(f.font, pres.theme, first.placeholder === 'title' ? 'heading' : 'body'),
      color: f.color ?? 'tx1',
      align: f.align ?? 'left',
      bullet: f.bullet ?? 'none'
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textEditor, editorFmt, selected, pres.theme, editEl])

  /** Marcador de contenido vacío de la diapositiva (ahí se colocan tablas, gráficos e imágenes). */
  const emptyBody = (): SlideElement | undefined =>
    live.current.slide?.elements.find((e) => e.kind === 'shape' && e.placeholder === 'body' && isEmptyBody(e.text) && e.w > W * 0.3 && e.h > H * 0.3)

  /* Elementos nuevos */
  const addElements = useCallback(
    (els: SlideElement[], media: Record<string, Media> = {}, opts: { edit?: boolean; replace?: string } = {}) => {
      const s = live.current.slide
      if (!s) return
      const id = s.id
      // Con `replace`, el primer elemento ocupa el lugar (y la capa) de un marcador vacío.
      const place = (list: SlideElement[]) =>
        opts.replace && list.some((e) => e.id === opts.replace) ? [...list.flatMap((e) => (e.id === opts.replace ? [els[0]!] : [e])), ...els.slice(1)] : [...list, ...els]
      actions.commit(
        (p) => ({ ...p, media: Object.keys(media).length ? { ...p.media, ...media } : p.media, slides: p.slides.map((x) => (x.id === id ? { ...x, elements: place(x.elements) } : x)) }),
        { sel: els.map((e) => e.id) }
      )
      focusCanvas()
      if (opts.edit && els[0]) window.setTimeout(() => setEditing({ id: els[0]!.id, selectAll: true }), 0)
    },
    [actions, setEditing]
  )

  const insertImages = useCallback(
    async (items: { name: string; bytes: Uint8Array; type: string | null }[], placeholderId?: string) => {
      const p = presRef.current
      const s = live.current.slide
      if (!s) return
      const added: SlideElement[] = []
      const media: Record<string, Media> = {}
      let replaceId: string | undefined
      for (const [i, it] of items.entries()) {
        try {
          const img = await prepareImage(it.name, it.bytes, it.type)
          const mediaId = newId('m')
          media[mediaId] = img.media
          const ph = placeholderId && i === 0 ? s.elements.find((e) => e.id === placeholderId) : undefined
          const pxToPt = 72 / 96
          if (ph) {
            // Se ajusta al marcador sin deformarse y se centra en él.
            const k = Math.min(ph.w / Math.max(1, img.width), ph.h / Math.max(1, img.height))
            const fw = img.width * k
            const fh = img.height * k
            added.push({ id: ph.id, kind: 'image', mediaId, x: ph.x + (ph.w - fw) / 2, y: ph.y + (ph.h - fh) / 2, w: fw, h: fh, rot: 0, line: { type: 'none' }, placeholder: 'pic', alt: it.name.replace(/\.[^.]+$/, '') } satisfies ImageElement)
          } else {
            const body = i === 0 && !placeholderId ? emptyBody() : undefined
            const box = body ?? { x: W * 0.2, y: H * 0.2, w: W * 0.6, h: H * 0.6 }
            const { w, h } = fitSize(img.width * pxToPt, img.height * pxToPt, box.w, box.h)
            const x = body ? body.x + (body.w - w) / 2 : centered(p, w, h).x + i * 12
            const y = body ? body.y + (body.h - h) / 2 : centered(p, w, h).y + i * 12
            if (body) replaceId = body.id
            added.push({ id: newId(), kind: 'image', mediaId, x, y, w, h, rot: 0, line: { type: 'none' }, alt: it.name.replace(/\.[^.]+$/, '') } satisfies ImageElement)
          }
        } catch (e) {
          servicesRef.current.toast('error', `No se pudo insertar «${it.name}»`, e instanceof Error ? e.message : String(e))
        }
      }
      if (!added.length) return
      if (placeholderId && added[0]!.id === placeholderId) {
        const [first, ...rest] = added
        const sid = s.id
        actions.commit(
          (pp) => ({
            ...pp,
            media: { ...pp.media, ...media },
            slides: pp.slides.map((x) => (x.id === sid ? { ...x, elements: [...x.elements.map((e) => (e.id === placeholderId ? first! : e)), ...rest] } : x))
          }),
          { sel: [first!.id] }
        )
        focusCanvas()
      } else addElements(added, media, { replace: replaceId })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [W, H, actions, addElements]
  )

  const pickImages = async (placeholderId?: string) => {
    const files = await services.pickFiles({ title: 'Insertar imagen', filters: [{ name: 'Imágenes', extensions: IMAGE_EXTENSIONS }], multiple: !placeholderId })
    if (files.length) await insertImages(files.map((f) => ({ name: f.name, bytes: f.bytes, type: null })), placeholderId)
  }

  /* Diapositivas */
  const currentIndex = pres.slides.findIndex((s) => s.id === st.slideId)
  const newSlideAt = (layout: LayoutId) => {
    const s = newSlide(layout, pres.size)
    const at = currentIndex + 1
    actions.commit((p) => ({ ...p, slides: [...p.slides.slice(0, at), s, ...p.slides.slice(at)] }), { slideId: s.id, sel: [] })
  }
  const duplicateSlide = () => {
    if (!slide) return
    const { pres: next, newIds } = duplicateSlides(pres, [slide.id])
    actions.commit(() => next, { slideId: newIds[0], sel: [] })
  }
  const deleteSlide = () => {
    if (!slide) return
    const id = slide.id
    actions.commit((p) => ({ ...p, slides: p.slides.filter((s) => s.id !== id) }), { sel: [] })
  }
  const moveSlide = (id: string, to: number) => actions.commit((p) => moveSlides(p, [id], to))

  /* Selección y portapapeles */
  const sel = st.sel
  const removeSelection = () => {
    if (!sel.length) return
    const ids = new Set(sel)
    updateSlide((s) => ({ ...s, elements: s.elements.filter((e) => !ids.has(e.id)) }), { sel: [] })
  }
  const duplicateSelection = () => {
    if (!slide || !selected.length) return
    const copies = copyElements(slide.elements.filter((e) => sel.includes(e.id)), 12, 12)
    updateSlide((s) => ({ ...s, elements: [...s.elements, ...copies] }), { sel: copies.map((c) => c.id) })
  }
  const copySelection = (cut: boolean) => {
    const { slide: s, st: cur } = live.current
    if (!s) return false
    const els = s.elements.filter((e) => cur.sel.includes(e.id))
    if (!els.length) return false
    const text = els.map(elementText).filter(Boolean).join('\n') || 'Elementos de Astra Archives'
    clip = { kind: 'elements', elements: structuredClone(els), media: mediaOf(presRef.current, els), text, fromSlide: s.id, size: presRef.current.size, pastes: cut ? -1 : 0 }
    void navigator.clipboard?.writeText(text).catch(() => undefined)
    if (cut) removeSelection()
    return true
  }
  const copySlide = (cut: boolean) => {
    const s = live.current.slide
    if (!s) return false
    clip = { kind: 'slides', slides: [structuredClone(s)], media: mediaOf(presRef.current, [], [s]), text: slideTitle(s) || 'Diapositiva de Astra Archives', size: presRef.current.size, pastes: 0 }
    void navigator.clipboard?.writeText(clip.text).catch(() => undefined)
    if (cut) deleteSlide()
    return true
  }
  const pasteInternal = (): boolean => {
    if (!clip) return false
    if (clip.kind === 'slides' && clip.slides) {
      const p = presRef.current
      const tmp: Presentation = { ...p, slides: clip.slides }
      const { pres: dup } = duplicateSlides(tmp, clip.slides.map((s) => s.id))
      const from = clip.size
      const fresh = dup.slides.filter((s) => !clip!.slides!.some((o) => o.id === s.id)).map((s) => rescaleSlide(s, from, p.size))
      const at = live.current.st.pres.slides.findIndex((s) => s.id === live.current.st.slideId) + 1
      const media = clip.media
      actions.commit((pp) => ({ ...pp, media: { ...pp.media, ...media }, slides: [...pp.slides.slice(0, at), ...fresh, ...pp.slides.slice(at)] }), { slideId: fresh[0]?.id, sel: [] })
      return true
    }
    if (clip.kind === 'elements' && clip.elements) {
      const same = clip.fromSlide === live.current.slide?.id
      clip.pastes++
      const off = same ? 12 * Math.max(0, clip.pastes) : 0
      addElements(copyElements(clip.elements, off, off), clip.media)
      return true
    }
    return false
  }

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (!rootRef.current?.offsetParent) return
      if (show || document.querySelector('.scrim') || typingTarget(e.target) || editingRef.current) return
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
      const text = e.clipboardData?.getData('text/plain') ?? ''
      if (files.length) {
        e.preventDefault()
        void Promise.all(files.map(async (f) => ({ name: f.name || 'imagen.png', type: f.type || null, bytes: new Uint8Array(await f.arrayBuffer()) }))).then((items) => insertImages(items))
        return
      }
      if (clip && (!text || text === clip.text)) {
        e.preventDefault()
        pasteInternal()
        return
      }
      if (text.trim() && live.current.slide) {
        e.preventDefault()
        const box = newTextBox(W * 0.1, H * 0.4, W * 0.8, text.replace(/\r\n?/g, '\n').split('\n')[0] ?? '', 20)
        const lines = text.replace(/\r\n?/g, '\n').split('\n')
        box.text!.paragraphs = lines.map((l) => ({ runs: l ? [{ text: l }] : [] }))
        box.h = Math.round(lines.length * 24 + 12)
        addElements([box])
      }
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  })

  /* Formato */
  const applyToSelection = (fn: (e: SlideElement) => SlideElement, key?: string) => {
    if (!sel.length) return
    const ids = new Set(sel)
    updateSlide((s) => ({ ...s, elements: s.elements.map((e) => (ids.has(e.id) ? fn(e) : e)) }), key ? { key } : {})
    fitTextHeights([...ids])
  }

  /**
   * Los cuadros que crecen con el texto («grow») ajustan su alto también cuando cambia el texto
   * sin editarlo: al estrecharlos o al cambiar el tamaño de letra o las viñetas desde la cinta.
   * Se mide el texto ya pintado y el ajuste se suma al mismo paso de deshacer.
   */
  const fitTextHeights = (ids: string[]) => {
    window.requestAnimationFrame(() => {
      const s = live.current.slide
      const board = rootRef.current?.querySelector('.sx-board')
      if (!s || !board) return
      const heights = new Map<string, number>()
      for (const e of s.elements) {
        if (!ids.includes(e.id) || e.kind !== 'shape' || !e.text || e.text.autofit !== 'grow' || e.rot || editingRef.current?.id === e.id) continue
        const content = board.querySelector<HTMLElement>(`.sl [data-id="${CSS.escape(e.id)}"] .st > div`)
        if (!content) continue
        // scrollHeight: si el texto ya no cabe, el bloque se encoge al alto del cuadro y el resto desborda.
        const need = Math.ceil(content.scrollHeight + e.text.insets[1] + e.text.insets[3])
        if (Math.abs(need - e.h) >= 1) heights.set(e.id, need)
      }
      if (!heights.size) return
      const sid = s.id
      actions.commit((p) => ({ ...p, slides: p.slides.map((x) => (x.id !== sid ? x : { ...x, elements: x.elements.map((e) => (heights.has(e.id) ? { ...e, h: heights.get(e.id)! } : e)) })) }), { amend: true })
    })
  }
  const te = () => (textEditor && !textEditor.isDestroyed ? textEditor : null)

  /**
   * Deshacer mientras se escribe, cuando el editor de texto ya no tiene nada que deshacer: termina
   * la edición y deshace en la presentación. Si en esta edición se había escrito (y el editor ya lo
   * ha deshecho todo), el último paso guardado equivale al estado actual y se salta, para que la
   * pulsación deshaga de verdad la acción anterior (p. ej. quitar el cuadro de texto recién
   * insertado), como en PowerPoint.
   */
  const undoFromText = () => {
    const cur = editingRef.current
    const key = live.current.st.lastKey
    const typed = !!cur && !!key && (key === `text:${cur.id}` || key.startsWith(`cell:${cur.id}:`))
    // Sin el borrado automático del cuadro vacío: lo resuelve el propio deshacer.
    editingRef.current = null
    setEditingState(null)
    actions.undo()
    if (typed) actions.undo()
  }

  const ops: RibbonOps = {
    undo: () => (te() && editorFmt?.canUndo ? te()!.chain().focus().undo().run() : editingRef.current ? undoFromText() : actions.undo()),
    redo: () => (te() && editorFmt?.canRedo ? te()!.chain().focus().redo().run() : (setEditing(null), actions.redo())),
    newSlide: (l) => newSlideAt(l),
    duplicateSlide,
    deleteSlide,
    toggleHidden: () => slide && updateSlide((s) => ({ ...s, hidden: !s.hidden || undefined })),
    setLayout: (l) => updateSlide((s) => applyLayout(s, l, pres.size), { sel: [] }),
    insertTextBox: () => {
      const box = newTextBox(W * 0.25, H * 0.42, W * 0.5, '', 20)
      addElements([box], {}, { edit: true })
    },
    insertShape: (geom) => {
      const w = isLineGeom(geom) ? 200 : 160
      const h = isLineGeom(geom) ? 0 : geom === 'rightArrow' || geom === 'leftArrow' || geom === 'leftRightArrow' ? 80 : 120
      const c = centered(pres, w, h)
      addElements([newShape(geom, c.x, c.y, w, h)])
    },
    insertImage: () => void pickImages(),
    insertTable: (r, c) => {
      const body = emptyBody()
      if (body) return addElements([newTable(r, c, body.x, body.y, body.w)], {}, { replace: body.id })
      const w = Math.min(W * 0.8, c * 160)
      const t = newTable(r, c, 0, 0, w)
      const pos = centered(pres, t.w, t.h)
      addElements([{ ...t, x: pos.x, y: pos.y }])
    },
    insertChart: () => {
      const body = emptyBody()
      const c = body ? newChart(body.x, body.y, body.w, body.h) : newChart(0, 0, W * 0.6, H * 0.6)
      const pos = body ? body : centered(pres, c.w, c.h)
      const el = { ...c, x: pos.x, y: pos.y }
      addElements([el], {}, { replace: body?.id })
      setChartEdit(el.id)
    },
    toggle: (mark) => {
      const ed = te()
      if (ed) {
        const ch = ed.chain().focus()
        if (mark === 'bold') ch.toggleBold().run()
        else if (mark === 'italic') ch.toggleItalic().run()
        else if (mark === 'underline') ch.toggleUnderline().run()
        else ch.toggleStrike().run()
        return
      }
      const on = !fmt?.[mark]
      applyToSelection((e) => formatElementText(e, { [mark]: on }))
    },
    run: (props) => {
      const ed = te()
      if (ed) {
        const attrs: Record<string, unknown> = {}
        if ('size' in props) attrs['size'] = props.size ?? null
        if ('font' in props) attrs['font'] = props.font ?? null
        if ('color' in props) attrs['color'] = props.color ?? null
        const sel0 = ed.state.selection
        if (sel0.empty) {
          // Con el cursor dentro de una palabra, el formato se aplica a toda la palabra (como en PowerPoint).
          const $p = sel0.$from
          const text = $p.parent.textBetween(0, $p.parent.content.size, undefined, '\n')
          const off = $p.parentOffset
          let a = off
          let b = off
          while (a > 0 && /[\p{L}\p{N}]/u.test(text[a - 1]!)) a--
          while (b < text.length && /[\p{L}\p{N}]/u.test(text[b]!)) b++
          if (a < off && off < b) {
            ed.chain().focus().setTextSelection({ from: $p.start() + a, to: $p.start() + b }).setMark('runStyle', attrs).setTextSelection(sel0.from).run()
            return
          }
        }
        ed.chain().focus().setMark('runStyle', attrs).run()
        return
      }
      applyToSelection((e) => formatElementText(e, props))
    },
    growFont: (dir) => {
      const cur = Number(fmt?.size ?? 18)
      const steps = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96]
      const next = dir > 0 ? (steps.find((x) => x > cur) ?? cur + 8) : ([...steps].reverse().find((x) => x < cur) ?? Math.max(1, cur - 1))
      ops.run({ size: next })
    },
    align: (a) => {
      const ed = te()
      if (ed) ed.chain().focus().updateAttributes('paragraph', { align: a === 'left' ? null : a }).run()
      else applyToSelection((e) => formatElementParagraphs(e, { align: a === 'left' ? undefined : a }))
    },
    bullet: (kind) => {
      const on = fmt?.bullet !== kind
      const ed = te()
      if (ed) ed.chain().focus().updateAttributes('paragraph', { bullet: on ? kind : null }).run()
      else applyToSelection((e) => formatElementParagraphs(e, { bullet: on ? kind : undefined }))
    },
    level: (d) => {
      const ed = te()
      if (ed) {
        ed.chain()
          .focus()
          .command(({ tr, state }) => {
            const { from, to } = state.selection
            state.doc.nodesBetween(from, to, (n, pos) => {
              if (n.type.name !== 'paragraph') return true
              tr.setNodeAttribute(pos, 'level', Math.max(0, Math.min(4, Number(n.attrs['level'] ?? 0) + d)))
              return false
            })
            return true
          })
          .run()
        return
      }
      applyToSelection((e) => {
        if (e.kind !== 'shape' || !e.text) return e
        return { ...e, text: { ...e.text, paragraphs: e.text.paragraphs.map((p) => ({ ...p, level: Math.max(0, Math.min(4, (p.level ?? 0) + d)) || undefined })) } }
      })
    },
    fill: (c) => applyToSelection((e) => (e.kind === 'shape' && !isLineGeom(e.geom) ? { ...e, fill: c ? { type: 'solid', color: c } : { type: 'none' } } : e)),
    line: (props) =>
      applyToSelection((e) => {
        if (e.kind !== 'shape' && e.kind !== 'image') return e
        const cur = e.line.type === 'solid' ? e.line : { type: 'solid' as const, color: 'tx1' as Color, width: 1 }
        if (props.color === null) return isLineGeom(e.kind === 'shape' ? e.geom : '') ? e : { ...e, line: { type: 'none' } }
        const next = { ...cur, ...(props.color ? { color: props.color } : {}), ...(props.width ? { width: props.width } : {}), ...(props.dash ? { dash: props.dash } : {}), ...(props.tail ? { tail: props.tail } : {}) }
        if (next.tail === 'none') delete (next as { tail?: string }).tail
        return { ...e, line: next }
      }),
    zorder: (z) => updateSlide((s) => reorderElements(s, sel, z)),
    alignEls: (m) => updateSlide((s) => alignElements(s, sel, m, { w: W, h: H }, false)),
    distribute: (axis) => updateSlide((s) => distributeElements(s, sel, axis)),
    group: () => updateSlide((s) => groupElements(s, sel).slide),
    ungroup: () => updateSlide((s) => ungroupElements(s, sel)),
    rotate: () => applyToSelection((e) => (e.kind === 'table' || e.kind === 'chart' ? e : { ...e, rot: (e.rot + 90) % 360 })),
    flip: (axis) => applyToSelection((e) => (e.kind === 'table' || e.kind === 'chart' ? e : axis === 'h' ? { ...e, flipH: !e.flipH || undefined } : { ...e, flipV: !e.flipV || undefined })),
    remove: removeSelection,
    duplicate: duplicateSelection,
    setTheme: (t: Theme) => actions.commit((p) => ({ ...p, theme: t })),
    setBackground: (bg: Background | undefined, all: boolean) => {
      if (all) actions.commit((p) => ({ ...p, slides: p.slides.map((s) => ({ ...s, background: bg })) }))
      else updateSlide((s) => ({ ...s, background: bg }))
    },
    pickBackgroundImage: async () => {
      const [f] = await services.pickFiles({ title: 'Imagen de fondo', filters: [{ name: 'Imágenes', extensions: IMAGE_EXTENSIONS }] })
      if (!f) return
      try {
        const img = await prepareImage(f.name, f.bytes, null)
        const id = newId('m')
        const sid = live.current.st.slideId
        actions.commit((p) => ({ ...p, media: { ...p.media, [id]: img.media }, slides: p.slides.map((s) => (s.id === sid ? { ...s, background: { type: 'image', mediaId: id } } : s)) }))
      } catch (e) {
        services.toast('error', `No se pudo usar «${f.name}»`, e instanceof Error ? e.message : String(e))
      }
    },
    setSize: (kind) => {
      const size = kind === '4:3' ? SIZE_4_3 : SIZE_16_9
      actions.commit((p) => {
        if (p.size.cx === size.cx && p.size.cy === size.cy) return p
        return { ...p, size: { ...size }, slides: p.slides.map((s) => rescaleSlide(s, p.size, size)) }
      })
    },
    setTransition: (type, dir) =>
      updateSlide((s) => ({
        ...s,
        transition: type === 'none' ? undefined : { type, duration: s.transition?.duration ?? 700, ...(type === 'push' || type === 'wipe' ? { dir: dir ?? s.transition?.dir ?? 'right' } : {}) }
      })),
    setTransitionDuration: (ms) => updateSlide((s) => (s.transition ? { ...s, transition: { ...s.transition, duration: ms } } : s)),
    transitionToAll: () => {
      const t = slide?.transition
      actions.commit((p) => ({ ...p, slides: p.slides.map((s) => ({ ...s, transition: t ? { ...t } : undefined })) }))
      services.toast('success', t ? 'Transición aplicada a todas las diapositivas' : 'Transiciones quitadas de todas las diapositivas')
    },
    setAnimation: (a: Omit<Animation, 'order'> | null) => {
      if (!slide || !sel.length) return
      const others = slide.elements.filter((e) => !sel.includes(e.id) && e.anim).map((e) => e.anim!.order)
      const existing = selected.find((e) => e.anim)?.anim?.order
      const order = existing ?? Math.max(0, ...others) + 1
      updateSlide((s) => {
        const next = { ...s, elements: s.elements.map((e) => (sel.includes(e.id) ? (a ? { ...e, anim: { ...a, order } } : (({ anim: _a, ...rest }) => rest as SlideElement)(e)) : e)) }
        // Renumera los clics sin huecos.
        const orders = [...new Set(next.elements.filter((e) => e.anim).map((e) => e.anim!.order))].sort((x, y) => x - y)
        return { ...next, elements: next.elements.map((e) => (e.anim ? { ...e, anim: { ...e.anim, order: orders.indexOf(e.anim.order) + 1 } } : e)) }
      })
    },
    present: (fromCurrent, presenter) => {
      if (!pres.slides.some((s) => !s.hidden)) {
        services.toast('info', 'No hay diapositivas visibles que presentar')
        return
      }
      setEditing(null)
      setMenu(null)
      setShow({ start: fromCurrent ? Math.max(0, currentIndex) : 0, presenter })
    },
    exportPng: () => void exportPng(),
    tableRow: (where) => {
      const t = editEl?.kind === 'table' ? editEl : null
      const cell = editing?.cell
      if (!t || !cell) return
      if (hasMerges(t)) services.toast('info', 'Las celdas combinadas de esta tabla se han separado para poder cambiar sus filas')
      const next = where === 'delete' ? deleteRow(t, cell.r) : insertRow(t, where === 'above' ? cell.r : cell.r + 1)
      setEditing(null)
      if (!next) return updateSlide((s) => ({ ...s, elements: s.elements.filter((e) => e.id !== t.id) }), { sel: [] })
      updateSlide((s) => ({ ...s, elements: s.elements.map((e) => (e.id === t.id ? next : e)) }), { sel: [t.id] })
    },
    tableCol: (where) => {
      const t = editEl?.kind === 'table' ? editEl : null
      const cell = editing?.cell
      if (!t || !cell) return
      if (hasMerges(t)) services.toast('info', 'Las celdas combinadas de esta tabla se han separado para poder cambiar sus columnas')
      const next = where === 'delete' ? deleteCol(t, cell.c) : insertCol(t, where === 'left' ? cell.c : cell.c + 1)
      setEditing(null)
      if (!next) return updateSlide((s) => ({ ...s, elements: s.elements.filter((e) => e.id !== t.id) }), { sel: [] })
      updateSlide((s) => ({ ...s, elements: s.elements.map((e) => (e.id === t.id ? next : e)) }), { sel: [t.id] })
    },
    cellFill: (c) => {
      const t = editEl?.kind === 'table' ? editEl : null
      const cell = editing?.cell
      if (!t || !cell) return
      updateSlide((s) => ({ ...s, elements: s.elements.map((e) => (e.id === t.id ? setCell(t, cell.r, cell.c, { fill: c ? { type: 'solid', color: c } : { type: 'none' } }) : e)) }))
    },
    editChart: () => {
      const c = selected.find((e) => e.kind === 'chart')
      if (c) setChartEdit(c.id)
    }
  }

  async function exportPng() {
    const p = presRef.current
    if (!p.slides.length) return
    const urls = new Map<string, string>()
    const url = (id: string) => {
      const m = p.media[id]
      if (!m) return undefined
      if (!urls.has(id)) urls.set(id, dataUrl(m))
      return urls.get(id)
    }
    const stem = tab.file.name.replace(/\.[^.]+$/, '')
    const files: { name: string; data: Uint8Array }[] = []
    try {
      for (const [i, s] of p.slides.entries()) {
        const html = slideHtml(s, p, { mediaUrl: url, mode: 'show', idPrefix: `x${i}-` })
        files.push({ name: `${stem} - Diapositiva ${i + 1}.png`, data: await htmlToPng(html, SLIDE_CSS, slideWidth(p), slideHeight(p), 1920 / slideWidth(p)) })
      }
    } catch (e) {
      services.toast('error', 'No se pudieron crear las imágenes', e instanceof Error ? e.message : String(e))
      return
    }
    await services.saveMany({ title: 'Elegir carpeta para las imágenes' }, files)
  }

  /* Atajos de teclado */
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keyRef.current = (e: KeyboardEvent) => {
    // Con varias pestañas abiertas, solo responde la presentación visible.
    if (!rootRef.current?.offsetParent) return
    if (show || document.querySelector('.scrim, .menu')) return
    const ctrl = e.ctrlKey || e.metaKey
    const k = e.key
    // Presentación: funciona también mientras se escribe.
    if (k === 'F5') {
      e.preventDefault()
      ops.present(e.shiftKey || e.altKey, e.altKey)
      return
    }
    const inThumbs = !!thumbsRef.current?.contains(document.activeElement)
    const { sel: s } = live.current.st
    // Tamaño de letra: con elementos elegidos o mientras se escribe en ellos.
    const growKey = ctrl && !e.altKey && (k === '>' || k === '<' || (e.shiftKey && (k === '.' || k === ',' || k === ':' || k === ';')))
    if (growKey && (s.length || editingRef.current)) {
      e.preventDefault()
      ops.growFont(k === '>' || k === '.' || k === ':' ? 1 : -1)
      return
    }
    if (editingRef.current || typingTarget(e.target)) return
    if (ctrl && !e.altKey) {
      const key = k.toLowerCase()
      if (key === 'z' && !e.shiftKey) return e.preventDefault(), actions.undo()
      if (key === 'y' || (key === 'z' && e.shiftKey)) return e.preventDefault(), actions.redo()
      if (key === 'm') return e.preventDefault(), newSlideAt('title-content')
      if (key === 'd') return e.preventDefault(), inThumbs || !s.length ? duplicateSlide() : duplicateSelection()
      if (key === 'a') {
        e.preventDefault()
        focusCanvas()
        if (slide) actions.select(slide.elements.map((x) => x.id))
        return
      }
      if (key === 'c' || key === 'x') {
        const done = inThumbs || !s.length ? copySlide(key === 'x') : copySelection(key === 'x')
        if (done) e.preventDefault()
        return
      }
      if (key === 'g') return e.preventDefault(), e.shiftKey ? ops.ungroup() : ops.group()
      if (s.length && (key === 'b' || key === 'i' || key === 'u')) return e.preventDefault(), ops.toggle(key === 'b' ? 'bold' : key === 'i' ? 'italic' : 'underline')
      return
    }
    if (k === 'Delete' || k === 'Backspace') {
      if (inThumbs) return e.preventDefault(), deleteSlide()
      if (s.length) return e.preventDefault(), removeSelection()
      return
    }
    if (k === 'Escape') {
      if (s.length) actions.select([])
      return
    }
    if (k.startsWith('Arrow')) {
      if (inThumbs) return
      if (s.length) {
        e.preventDefault()
        const step = e.shiftKey ? 10 : 1
        const dx = k === 'ArrowLeft' ? -step : k === 'ArrowRight' ? step : 0
        const dy = k === 'ArrowUp' ? -step : k === 'ArrowDown' ? step : 0
        applyToSelection((el) => ({ ...el, x: el.x + dx, y: el.y + dy }), 'nudge')
        return
      }
      const d = k === 'ArrowRight' || k === 'ArrowDown' ? 1 : -1
      const n = pres.slides[currentIndex + d]
      if (n) actions.goTo(n.id)
      return
    }
    if (k === 'PageDown' || k === 'PageUp') {
      const n = pres.slides[currentIndex + (k === 'PageDown' ? 1 : -1)]
      if (n) actions.goTo(n.id)
      e.preventDefault()
      return
    }
    if (k === 'Home' || k === 'End') {
      const n = k === 'Home' ? pres.slides[0] : pres.slides[pres.slides.length - 1]
      if (n) actions.goTo(n.id)
      e.preventDefault()
      return
    }
    // Intro / F2 editan; una tecla imprimible empieza a escribir en el elemento elegido.
    const one = s.length === 1 ? slide?.elements.find((x) => x.id === s[0]) : undefined
    if (one && hasText(one) && one.kind !== 'table') {
      if (k === 'Enter' || k === 'F2') return e.preventDefault(), setEditing({ id: one.id, selectAll: true })
      if (k.length === 1 && !e.altKey) return e.preventDefault(), setEditing({ id: one.id, insert: k })
    }
  }
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e)
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  /* Menús contextuales */
  // Las opciones del menú se ejecutan con las funciones del último render: el clic derecho cambia
  // antes la diapositiva o la selección, y las de este render aún verían las anteriores.
  const latest = useRef({ ops, copySelection, copySlide, pasteInternal, duplicateSelection, removeSelection, duplicateSlide, deleteSlide, newSlideAt, moveSlide })
  latest.current = { ops, copySelection, copySlide, pasteInternal, duplicateSelection, removeSelection, duplicateSlide, deleteSlide, newSlideAt, moveSlide }
  const openCanvasMenu = (at: { x: number; y: number }, hitId: string | null, inText = false) => {
    const cur = live.current
    const L = () => latest.current
    const ed = te()
    if (inText && ed) {
      // Dentro del texto que se edita, el menú es el del texto (no corta ni borra el cuadro entero).
      const clipboard = (cmd: 'cut' | 'copy') => {
        ed.commands.focus()
        document.execCommand(cmd)
      }
      const hasSel = !ed.state.selection.empty
      setMenu({
        at,
        label: 'Texto',
        items: [
          ...(hasSel
            ? [
                { label: 'Cortar', onSelect: () => clipboard('cut') },
                { label: 'Copiar', onSelect: () => clipboard('copy') }
              ]
            : []),
          {
            label: 'Pegar',
            // Pegado normal en el texto (como Ctrl V); la interfaz no lee el portapapeles.
            onSelect: () => {
              ed.commands.focus()
              window.setTimeout(() => servicesRef.current.paste(), 30)
            }
          },
          { label: 'Seleccionar todo el texto', onSelect: () => ed.chain().focus().setTextSelection({ from: 1, to: Math.max(1, ed.state.doc.content.size - 1) }).run() }
        ]
      })
      return
    }
    const hit = hitId ? cur.slide?.elements.find((e) => e.id === hitId) : undefined
    // Selección que quedará tras el clic derecho (el lienzo la cambia si el elemento no estaba elegido).
    const after = hit && cur.slide ? (cur.st.sel.includes(hit.id) ? cur.st.sel : expandGroups(cur.slide, [hit.id])) : []
    const units = new Set(cur.slide?.elements.filter((e) => after.includes(e.id)).map((e) => e.groupId ?? e.id)).size
    const items: MenuEntry[] = hit
      ? [
          ...(hasText(hit) && hit.kind !== 'table' ? [{ label: 'Editar texto', onSelect: () => setEditing({ id: hit.id, selectAll: true }) }] : []),
          ...(hit.kind === 'chart' ? [{ label: 'Editar datos del gráfico', onSelect: () => setChartEdit(hit.id) }] : []),
          { label: 'Cortar', onSelect: () => L().copySelection(true) },
          { label: 'Copiar', onSelect: () => L().copySelection(false) },
          ...(clip ? [{ label: 'Pegar', onSelect: () => L().pasteInternal() }] : []),
          { label: 'Duplicar', onSelect: () => L().duplicateSelection() },
          'separator',
          { label: 'Traer al frente', onSelect: () => L().ops.zorder('front') },
          { label: 'Enviar al fondo', onSelect: () => L().ops.zorder('back') },
          ...(units > 1 ? [{ label: 'Agrupar', onSelect: () => L().ops.group() }] : []),
          ...(hit.groupId ? [{ label: 'Desagrupar', onSelect: () => L().ops.ungroup() }] : []),
          'separator',
          { label: 'Eliminar', onSelect: () => L().removeSelection(), danger: true }
        ]
      : [
          ...(clip ? [{ label: 'Pegar', onSelect: () => L().pasteInternal() }] : []),
          { label: 'Seleccionar todo', onSelect: () => live.current.slide && actions.select(live.current.slide.elements.map((x) => x.id)) },
          { label: 'Nueva diapositiva', onSelect: () => L().newSlideAt('title-content') },
          { label: 'Notas del orador', onSelect: () => setNotesOpen(true) }
        ]
    setMenu({ at, items, label: hit ? 'Elemento' : 'Diapositiva' })
  }
  const openSlideMenu = (at: { x: number; y: number }, id: string | null) => {
    const L = () => latest.current
    const s = id ? pres.slides.find((x) => x.id === id) : undefined
    const i = s ? pres.slides.indexOf(s) : -1
    const items: MenuEntry[] = s
      ? [
          { label: 'Nueva diapositiva', onSelect: () => L().newSlideAt('title-content') },
          { label: 'Duplicar diapositiva', onSelect: () => L().duplicateSlide() },
          { label: 'Copiar diapositiva', onSelect: () => L().copySlide(false) },
          ...(clip?.kind === 'slides' ? [{ label: 'Pegar diapositiva', onSelect: () => L().pasteInternal() }] : []),
          { label: s.hidden ? 'Mostrar diapositiva' : 'Ocultar diapositiva', onSelect: () => L().ops.toggleHidden() },
          ...(i > 0 ? [{ label: 'Subir', onSelect: () => L().moveSlide(s.id, i - 1) }] : []),
          ...(i < pres.slides.length - 1 ? [{ label: 'Bajar', onSelect: () => L().moveSlide(s.id, i + 2) }] : []),
          'separator',
          { label: 'Eliminar diapositiva', onSelect: () => L().deleteSlide(), danger: true }
        ]
      : [
          { label: 'Nueva diapositiva', onSelect: () => L().newSlideAt('title-content') },
          ...(clip?.kind === 'slides' ? [{ label: 'Pegar diapositiva', onSelect: () => L().pasteInternal() }] : [])
        ]
    setMenu({ at, items, label: 'Diapositiva' })
  }

  /* Zoom */
  const fit = Math.max(0.05, Math.min((stage.w - 64) / W, (stage.h - 56) / H))
  const scale = zoom === 'fit' ? fit : zoom * PX_PER_PT
  const zoomPct = Math.round((scale / PX_PER_PT) * 100)
  const stepZoom = (d: 1 | -1) => {
    const cur = scale / PX_PER_PT
    // Un nivel a menos de un 5 % del actual (p. ej. 67 % desde «ajustar» en 66 %) no se nota: se salta.
    const next = d > 0 ? (ZOOMS.find((z) => z > cur * 1.05) ?? ZOOMS[ZOOMS.length - 1]!) : ([...ZOOMS].reverse().find((z) => z < cur / 1.05) ?? ZOOMS[0]!)
    setZoom(next)
  }
  const centerRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = centerRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      stepZoom(e.deltaY < 0 ? 1 : -1)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })

  const chartEl = chartEdit ? (slide?.elements.find((e) => e.id === chartEdit) as ChartElement | undefined) : undefined
  const canUndo = (textEditor ? !!editorFmt?.canUndo : false) || st.past.length > 0
  const canRedo = (textEditor ? !!editorFmt?.canRedo : false) || st.future.length > 0

  return (
    <div className="sx-root" ref={rootRef}>
      <style>{SLIDE_CSS}</style>
      <Ribbon
        tab={ribbonTab}
        setTab={setRibbonTab}
        pres={pres}
        slide={slide}
        selected={selected}
        canUndo={canUndo}
        canRedo={canRedo}
        fmt={fmt}
        textActive={!!textEditor}
        tableCellActive={!!editing?.cell && editEl?.kind === 'table'}
        ops={ops}
      />
      {notice && (
        <div className="notice notice-warning sx-notice" role="status">
          <AlertTriangle size={16} style={{ flex: 'none', marginTop: 2 }} />
          <div>
            {initial.warnings.map((w) => (
              <p key={w}>{w}</p>
            ))}
            <p>Usa «Guardar como» (Ctrl Mayús S) si quieres conservar el archivo original intacto.</p>
          </div>
          <button className="icon-btn" aria-label="Cerrar aviso" onClick={() => setNotice(false)}>
            <X size={15} />
          </button>
        </div>
      )}
      <div className="sx-main">
        <Thumbnails
          pres={pres}
          currentId={st.slideId}
          mediaUrl={mediaUrl}
          listRef={thumbsRef}
          onSelect={(id) => {
            setEditing(null)
            actions.goTo(id)
          }}
          onMove={moveSlide}
          onContextMenu={openSlideMenu}
          onNew={() => newSlideAt(pres.slides.length ? 'title-content' : 'title')}
        />
        <div className="sx-center" ref={centerRef}>
          {slide ? (
            <Canvas
              pres={pres}
              slide={slide}
              sel={st.sel}
              scale={scale}
              mediaUrl={mediaUrl}
              editing={editing}
              onSelect={(ids) => actions.select(ids)}
              onCommit={(fn, opts) => updateSlide(fn, opts)}
              onResized={fitTextHeights}
              onEdit={setEditing}
              onUndoOut={() => undoFromText()}
              onEditor={setTextEditor}
              onPickImageFor={(id) => void pickImages(id)}
              onEditChart={(id) => setChartEdit(id)}
              onContextMenu={openCanvasMenu}
              onStageSize={(w, h) => setStage((s) => (s.w === w && s.h === h ? s : { w, h }))}
              showAnimations={ribbonTab === 'animaciones'}
            />
          ) : (
            <div className="sx-empty">
              <p>Esta presentación no tiene diapositivas.</p>
              <button className="btn btn-primary" onClick={() => newSlideAt('title')}>
                <Plus size={15} /> Añadir una diapositiva
              </button>
            </div>
          )}
          {notesOpen && slide && (
            <div className="sx-notes">
              <textarea
                className="sx-notes-text"
                aria-label="Notas del orador"
                placeholder="Haz clic para añadir notas del orador"
                value={slide.notes}
                onChange={(e) => {
                  const v = e.target.value
                  updateSlide((s) => ({ ...s, notes: v }), { key: `notes:${slide.id}` })
                }}
                onBlur={() => actions.breakKey()}
              />
            </div>
          )}
        </div>
      </div>
      <div className="sb" role="status" aria-label="Estado de la presentación">
        <span data-testid="slide-count">
          {pres.slides.length ? `Diapositiva ${currentIndex + 1} de ${pres.slides.length}` : 'Sin diapositivas'}
        </span>
        <span>Tema: {pres.theme.name}</span>
        {slide?.hidden && <span className="sb-badge">Oculta en la presentación</span>}
        <span className="sb-grow" />
        <button className={`tb-btn${notesOpen ? ' is-active' : ''}`} aria-pressed={notesOpen} onClick={() => setNotesOpen((v) => !v)} title="Notas del orador">
          <StickyNote size={14} /> Notas
        </button>
        <button className="tb-btn" aria-label="Alejar" onClick={() => stepZoom(-1)}>
          <Minus size={14} />
        </button>
        <button className="tb-btn sb-zoom" aria-label="Ajustar a la ventana" title="Ajustar a la ventana" onClick={() => setZoom('fit')}>
          {zoomPct} %
        </button>
        <button className="tb-btn" aria-label="Acercar" onClick={() => stepZoom(1)}>
          <Plus size={14} />
        </button>
      </div>

      {menu && <Menu at={menu.at} items={menu.items} label={menu.label} onClose={() => setMenu(null)} />}
      {chartEl && (
        <ChartDialog
          chart={chartEl}
          theme={pres.theme}
          onClose={() => setChartEdit(null)}
          onApply={(c) => {
            updateSlide((s) => ({ ...s, elements: s.elements.map((e) => (e.id === c.id ? c : e)) }))
            setChartEdit(null)
          }}
        />
      )}
      {show && (
        <Presenter
          pres={pres}
          start={show.start}
          presenter={show.presenter}
          mediaUrl={mediaUrl}
          onExit={(id) => {
            setShow(null)
            if (id) actions.goTo(id)
          }}
        />
      )}
    </div>
  )
}

