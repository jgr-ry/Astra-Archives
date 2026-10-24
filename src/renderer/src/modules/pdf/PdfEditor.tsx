import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Eraser, FileText } from 'lucide-react'
import { Modal } from '../../components/Dialogs'
import type { Inspection } from '@core/pdf/ops'
import { normRot } from '@core/pdf/geometry'
import { documentCsv, documentText, type TextItem } from '@core/pdf/text'
import { emptyState, initialPages, type Item, type PageInst, type PdfEditState } from '@core/pdf/types'
import type { EditorProps } from '../types'
import { Ctx, type EditorCtx, type FieldInfo, type Placing, type SearchHit, type Tool, type ToolStyle } from './context'
import { OcrDialog, PropertiesDialog, RedactDialog, SecurityDialog, StampDialog, WatermarkDialog } from './dialogs'
import { BatchDialog, ComparePanel, CompareDialog, CompressDialog, ExportPngDialog, ImagesDialog, MergeDialog, SplitDialog, type CompareResult } from './fileDialogs'
import { FindBar } from './FindBar'
import { readFields } from './FormLayer'
import { uid, useHistory } from './history'
import { IMAGE_EXTENSIONS, imageToPngOrJpeg } from './images'
import { PasswordNeeded, pdfOps } from './opsClient'
import { PADDING, PagesView, type PagesHandle } from './Pages'
import { applyRedactions, printableHtml } from './raster'
import { openSource, type PdfSession } from './session'
import { SignatureDialog } from './SignatureDialog'
import { PageGrid, type PageActions } from './Thumbs'
import { Toolbar, type Action } from './Toolbar'

type Zoom = { mode: 'fit-width' } | { mode: 'fixed'; scale: number }
const ZOOM_STEPS = [0.25, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4]

type Dialog = 'merge' | 'split' | 'extract' | 'stamp' | 'watermark' | 'ocr' | 'security' | 'compress' | 'png' | 'images' | 'compare' | 'batch' | 'props' | 'signature' | 'redact'

const DEFAULT_STYLES: Record<Tool, ToolStyle> = {
  select: { color: [0, 0, 0], width: 2, opacity: 1, size: 12, fill: null },
  highlight: { color: [1, 0.92, 0.23], width: 1, opacity: 0.45, size: 12, fill: null },
  underline: { color: [0.12, 0.42, 0.9], width: 1, opacity: 1, size: 12, fill: null },
  strikeout: { color: [0.86, 0.16, 0.16], width: 1, opacity: 1, size: 12, fill: null },
  ink: { color: [0.12, 0.23, 0.58], width: 2, opacity: 1, size: 12, fill: null },
  text: { color: [0.1, 0.1, 0.12], width: 1, opacity: 1, size: 12, fill: null },
  note: { color: [1, 0.82, 0.25], width: 1, opacity: 1, size: 12, fill: null },
  rect: { color: [0.86, 0.16, 0.16], width: 2, opacity: 1, size: 12, fill: null },
  ellipse: { color: [0.86, 0.16, 0.16], width: 2, opacity: 1, size: 12, fill: null },
  line: { color: [0.86, 0.16, 0.16], width: 2, opacity: 1, size: 12, fill: null },
  arrow: { color: [0.86, 0.16, 0.16], width: 2, opacity: 1, size: 12, fill: null },
  redact: { color: [0, 0, 0], width: 1, opacity: 1, size: 12, fill: null },
  place: { color: [0, 0, 0], width: 1, opacity: 1, size: 12, fill: null }
}

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
}

export function PdfEditor({
  tab,
  bytes,
  setDirty,
  register,
  services,
  session,
  inspection,
  password,
  editError
}: EditorProps & { session: PdfSession; inspection: Inspection | null; password?: string; editError?: string }) {
  const readOnly = !inspection
  const main = session.sources[0]!
  const numOriginal = main.doc.numPages
  const baseName = tab.file.name.replace(/\.[^.]+$/, '')

  const initial = useMemo<PdfEditState>(() => {
    const s = emptyState(initialPages(numOriginal))
    if (inspection) for (const [i, items] of Object.entries(inspection.items)) s.items[`p${i}`] = items
    if (inspection?.encrypted) s.security = { userPassword: password ?? '', ownerPassword: password ?? '', permissions: inspection.permissions }
    return s
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const history = useHistory(initial, () => setDirty(true))
  const { state, commit } = history
  const stateRef = useRef(state)
  stateRef.current = state

  /* Guardado: siempre desde el original + las ediciones. Sin ediciones, el archivo tal cual. */
  const buildBytes = useCallback(async (s: PdfEditState = stateRef.current): Promise<Uint8Array> => {
    if (readOnly || s === initial) return bytes
    let st = s
    if (Object.values(st.redactions).some((l) => l.length)) st = await applyRedactions(session, st)
    return pdfOps.build({
      sources: session.sources.map((x) => ({ bytes: x.bytes, password: x.password })),
      state: st,
      assets: Object.fromEntries(session.assets)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    register({
      serialize: () => buildBytes(),
      exportPdf: () => buildBytes(),
      toPrintableHtml: async () => ({ html: await printableHtml(await buildBytes()), options: { preferCSSPageSize: true } })
    })
    return () => register(null)
  }, [register, buildBytes])

  /* Vista */
  const [zoom, setZoom] = useState<Zoom>({ mode: 'fit-width' })
  const [width, setWidth] = useState(800)
  const [current, setCurrent] = useState(1)
  const [thumbs, setThumbs] = useState(true)
  const [organize, setOrganize] = useState(false)
  const [pageSel, setPageSel] = useState<string[]>([])
  const pagesRef = useRef<PagesHandle>(null)
  const widest = state.pages.reduce((m, p) => Math.max(m, session.viewport(p, 1).width), 0) || 595
  const scale = zoom.mode === 'fixed' ? zoom.scale : Math.max(0.25, Math.min(4, (width - PADDING * 2 - 16) / widest))
  const zoomBy = useCallback(
    (dir: 1 | -1) => {
      const next = dir > 0 ? ZOOM_STEPS.find((z) => z > scale + 0.001) : [...ZOOM_STEPS].reverse().find((z) => z < scale - 0.001)
      if (next) setZoom({ mode: 'fixed', scale: next })
    },
    [scale]
  )
  const goTo = useCallback((n: number) => {
    setOrganize(false)
    setCurrent(n)
    requestAnimationFrame(() => pagesRef.current?.goTo(n))
  }, [])

  /* Herramientas */
  const [tool, setToolState] = useState<Tool>('select')
  const [styles, setStyles] = useState(DEFAULT_STYLES)
  const [placing, setPlacing] = useState<Placing | null>(null)
  const [selected, setSelected] = useState<{ pageId: string; itemId: string } | null>(null)
  const setTool = useCallback((t: Tool) => {
    setToolState(t)
    if (t !== 'place') setPlacing(null)
    if (t !== 'select') setSelected(null)
    window.getSelection()?.removeAllRanges()
  }, [])
  const selectedItem = selected ? state.items[selected.pageId]?.find((i) => i.id === selected.itemId) : undefined
  const styleKey: Tool = selectedItem ? (selectedItem.kind === 'image' ? 'select' : (selectedItem.kind as Tool)) : tool
  const style = styles[styleKey]
  const setStyle = (patch: Partial<ToolStyle>) => {
    setStyles((s) => ({ ...s, [styleKey]: { ...s[styleKey], ...patch } }))
    if (selectedItem && selected) {
      const it = { ...selectedItem } as Item & Record<string, unknown>
      if (patch.color && 'color' in it) it.color = patch.color
      if (patch.width !== undefined && 'width' in it) it.width = patch.width
      if (patch.fill !== undefined && 'fill' in it) it.fill = patch.fill
      if (patch.size !== undefined && it.kind === 'text') it.size = patch.size
      commit((s) => ({ ...s, items: { ...s.items, [selected.pageId]: (s.items[selected.pageId] ?? []).map((i) => (i.id === it.id ? (it as Item) : i)) } }))
    }
  }

  /* Formularios */
  const fieldCache = useRef(new Map<string, Promise<FieldInfo[]>>())
  const fields = useCallback(
    (key: string) => {
      let p = fieldCache.current.get(key)
      if (!p) {
        const [src, index] = key.split(':').map(Number)
        p = (async () => {
          const page = await session.page({ id: 'x', src: src!, index: index!, rotate: 0 })
          return page ? readFields(page) : []
        })().catch(() => [])
        fieldCache.current.set(key, p)
      }
      return p
    },
    [session]
  )
  const [fieldCount, setFieldCount] = useState(0)
  useEffect(() => {
    if (!inspection?.hasForm) return
    let alive = true
    void Promise.all(Array.from({ length: numOriginal }, (_, i) => fields(`0:${i}`))).then((all) => alive && setFieldCount(new Set(all.flat().map((f) => f.name)).size))
    return () => {
      alive = false
    }
  }, [inspection, numOriginal, fields])

  /* Búsqueda */
  const [finding, setFinding] = useState(false)
  const [hits, setHits] = useState<SearchHit[]>([])
  const [currentHit, setCurrentHit] = useState(-1)
  useEffect(() => {
    const h = hits[currentHit]
    if (!h) return
    setOrganize(false)
    requestAnimationFrame(() => pagesRef.current?.reveal(h.pageId, h.rects[0]!))
  }, [hits, currentHit])

  /* Diálogos */
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [ask, setAsk] = useState<{ name: string; retry: boolean; resolve: (pw: string | null) => void } | null>(null)
  const askPassword = (name: string, retry: boolean) => new Promise<string | null>((resolve) => setAsk({ name, retry, resolve }))
  const [docMeta, setDocMeta] = useState<{ title?: string; author?: string; subject?: string; keywords?: string }>({})
  useEffect(() => {
    const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
    main.doc
      .getMetadata()
      .then((m) => {
        const i = (m.info ?? {}) as Record<string, unknown>
        setDocMeta({ title: str(i['Title']), author: str(i['Author']), subject: str(i['Subject']), keywords: str(i['Keywords']) })
      })
      .catch(() => undefined)
  }, [main])
  const [compare, setCompare] = useState<CompareResult | null>(null)
  const close = useCallback(() => setDialog(null), [])

  const ctx: EditorCtx = {
    session,
    history,
    state,
    commit,
    services,
    tool,
    setTool,
    style,
    styles,
    placing,
    setPlacing,
    selected,
    select: setSelected,
    hits,
    currentHit,
    fields,
    readOnly
  }

  /* Páginas */
  const pageActions: PageActions = {
    rotate: (ids, by) => commit((s) => ({ ...s, pages: s.pages.map((p) => (ids.includes(p.id) ? { ...p, rotate: normRot(p.rotate + by) } : p)) })),
    remove: (ids) => {
      if (ids.length >= state.pages.length) return
      commit((s) => ({ ...s, pages: s.pages.filter((p) => !ids.includes(p.id)) }))
      setPageSel([])
      services.toast('info', ids.length === 1 ? 'Página eliminada' : `${ids.length} páginas eliminadas`, 'Puedes deshacerlo con Ctrl Z. Al guardar, su contenido desaparece del archivo.')
    },
    duplicate: (ids) =>
      commit((s) => {
        const pages: PageInst[] = []
        for (const p of s.pages) {
          pages.push(p)
          if (ids.includes(p.id)) pages.push({ ...p, id: uid('p') })
        }
        return { ...s, pages }
      }),
    insertBlank: (afterId) =>
      commit((s) => {
        const i = afterId ? s.pages.findIndex((p) => p.id === afterId) + 1 : s.pages.length
        const ref = s.pages[Math.max(0, i - 1)]
        const v = ref ? session.viewport(ref, 1, 0) : null
        const size: [number, number] = v ? [v.width, v.height] : [595.28, 841.89]
        const pages = [...s.pages]
        pages.splice(i, 0, { id: uid('b'), src: -1, index: 0, rotate: 0, size })
        return { ...s, pages }
      }),
    insertFile: async (afterId) => {
      const [f] = await services.pickFiles({ title: 'Insertar páginas de otro PDF', filters: [{ name: 'Documento PDF', extensions: ['pdf'] }] })
      if (!f) return
      let pw: string | undefined
      for (;;) {
        try {
          await pdfOps.inspect({ bytes: f.bytes, password: pw })
          break
        } catch (err) {
          if (err instanceof PasswordNeeded) {
            const answer = await askPassword(f.name, err.retry)
            if (!answer) return
            pw = answer
            continue
          }
          services.toast('error', `No se puede insertar «${f.name}»`, err instanceof Error ? err.message : String(err))
          return
        }
      }
      try {
        const src = await openSource(f.bytes, pw)
        const idx = session.addSource(src)
        commit((s) => {
          const i = afterId ? s.pages.findIndex((p) => p.id === afterId) + 1 : s.pages.length
          const pages = [...s.pages]
          pages.splice(i, 0, ...Array.from({ length: src.doc.numPages }, (_, k) => ({ id: uid('x'), src: idx, index: k, rotate: 0 })))
          return { ...s, pages }
        })
        services.toast('success', `Insertadas ${src.doc.numPages} ${src.doc.numPages === 1 ? 'página' : 'páginas'} de «${f.name}»`)
      } catch (err) {
        services.toast('error', `No se puede insertar «${f.name}»`, err instanceof Error ? err.message : String(err))
      }
    },
    extract: async (ids) => {
      try {
        const order = state.pages.map((p, i) => (ids.includes(p.id) ? i : -1)).filter((i) => i >= 0)
        const [part] = await pdfOps.split(await buildBytes(), [order])
        const saved = await services.saveFile(
          { title: 'Guardar las páginas extraídas', defaultName: `${baseName} (extracto).pdf`, filters: [{ name: 'Documento PDF', extensions: ['pdf'] }] },
          part!
        )
        if (saved) void services.openPaths([saved.path])
      } catch (err) {
        services.toast('error', 'No se han podido extraer las páginas', err instanceof Error ? err.message : String(err))
      }
    },
    move: (ids, to) =>
      commit((s) => {
        const moving = s.pages.filter((p) => ids.includes(p.id))
        const before = s.pages.slice(0, to).filter((p) => !ids.includes(p.id)).length
        const rest = s.pages.filter((p) => !ids.includes(p.id))
        rest.splice(before, 0, ...moving)
        return rest.every((p, i) => p === s.pages[i]) ? s : { ...s, pages: rest }
      })
  }

  /* Acciones del menú */
  const pageTexts = async (): Promise<TextItem[][]> =>
    Promise.all(
      state.pages.map(async (inst) => {
        const items = [...(await session.textItems(inst))]
        for (const w of state.ocr[inst.id]?.words ?? []) items.push({ str: w.text, x: w.rect[0], y: w.rect[1] + (w.rect[3] - w.rect[1]) * 0.18, w: w.rect[2] - w.rect[0], h: w.rect[3] - w.rect[1] })
        return items
      })
    )
  const onAction = async (a: Action) => {
    if (a === 'organize') return setOrganize((v) => !v)
    if (a === 'flatten') return commit((s) => ({ ...s, forms: { ...s.forms, flatten: !s.forms.flatten } }))
    if (a === 'text') {
      const txt = documentText(await pageTexts())
      if (!txt.replace(/--- Página \d+ ---/g, '').trim())
        services.toast('info', 'Este PDF no tiene texto que extraer', 'Si es un escaneo, usa antes «Reconocer texto (OCR)».')
      await services.saveFile({ title: 'Guardar el texto', defaultName: `${baseName}.txt`, filters: [{ name: 'Texto', extensions: ['txt'] }] }, new TextEncoder().encode(txt))
      return
    }
    if (a === 'tables') {
      try {
        const csv = documentCsv(await pdfOps.chunks(await buildBytes()))
        if (csv.length <= 3) {
          services.toast('info', 'No se han encontrado tablas ni texto', 'Si es un escaneo, usa antes «Reconocer texto (OCR)».')
          return
        }
        const saved = await services.saveFile({ title: 'Guardar las tablas', defaultName: `${baseName} (tablas).csv`, filters: [{ name: 'CSV', extensions: ['csv'] }] }, new TextEncoder().encode(csv))
        if (saved) services.toast('info', 'Extracción aproximada', 'Las columnas se deducen de la posición del texto: revisa el resultado, sobre todo en tablas con celdas combinadas.')
      } catch (err) {
        services.toast('error', 'No se han podido extraer las tablas', err instanceof Error ? err.message : String(err))
      }
      return
    }
    setDialog(a)
  }

  const insertImage = async () => {
    const [f] = await services.pickFiles({ title: 'Insertar imagen', filters: [{ name: 'Imágenes', extensions: IMAGE_EXTENSIONS }] })
    if (!f) return
    try {
      const img = await imageToPngOrJpeg(f.name, f.bytes)
      setPlacing({ asset: session.addAsset(img.bytes), aspect: img.width / img.height, signature: false })
      setToolState('place')
      services.toast('info', 'Haz clic en la página donde quieras la imagen', 'Después podrás moverla y cambiar su tamaño.')
    } catch (err) {
      services.toast('error', 'No se puede insertar la imagen', err instanceof Error ? err.message : String(err))
    }
  }

  /* Teclado */
  const onKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey
    const typing = isTyping(e.target)
    if (mod && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      setFinding(true)
      return
    }
    if (mod && (e.key === '+' || e.key === '=')) {
      e.preventDefault()
      zoomBy(1)
      return
    }
    if (mod && e.key === '-') {
      e.preventDefault()
      zoomBy(-1)
      return
    }
    if (mod && e.key === '0') {
      e.preventDefault()
      setZoom({ mode: 'fit-width' })
      return
    }
    if (typing || readOnly) return
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault()
      history.undo()
    } else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
      e.preventDefault()
      history.redo()
    } else if (e.key === 'Escape') {
      setTool('select')
      setSelected(null)
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
      e.preventDefault()
      commit((s) => ({ ...s, items: { ...s.items, [selected.pageId]: (s.items[selected.pageId] ?? []).filter((i) => i.id !== selected.itemId) } }))
      setSelected(null)
    }
  }

  // Ctrl + rueda: zoom del documento.
  const root = useRef<HTMLDivElement>(null)
  const zoomRef = useRef(zoomBy)
  zoomRef.current = zoomBy
  useEffect(() => {
    const el = root.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || !(e.target as HTMLElement).closest('.pdf-pages')) return
      e.preventDefault()
      zoomRef.current(e.deltaY < 0 ? 1 : -1)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const pendingRedactions = Object.entries(state.redactions).filter(([, l]) => l.length)
  const redactCount = pendingRedactions.reduce((n, [, l]) => n + l.length, 0)

  return (
    <Ctx.Provider value={ctx}>
      <div className="pdf pe" ref={root} onKeyDown={onKeyDown}>
        <Toolbar
          tool={tool}
          setTool={setTool}
          style={style}
          setStyle={setStyle}
          readOnly={readOnly}
          canUndo={history.canUndo}
          canRedo={history.canRedo}
          onUndo={history.undo}
          onRedo={history.redo}
          thumbs={thumbs}
          setThumbs={setThumbs}
          organize={organize}
          current={current}
          total={state.pages.length}
          onGo={goTo}
          scale={scale}
          fit={zoom.mode === 'fit-width'}
          onZoom={zoomBy}
          onFit={() => setZoom({ mode: 'fit-width' })}
          onFind={() => setFinding(true)}
          onSignature={() => setDialog('signature')}
          onImage={() => void insertImage()}
          onAction={(a) => void onAction(a)}
          protectedDoc={!!state.security}
          hasForm={fieldCount > 0}
          flatten={state.forms.flatten}
        />
        <div className="pe-notices">
          {finding && (
            <FindBar
              session={session}
              state={state}
              onHits={setHits}
              current={currentHit}
              setCurrent={setCurrentHit}
              onClose={() => {
                setFinding(false)
                setHits([])
              }}
            />
          )}
          {readOnly && (
            <div className="notice pe-notice" role="status">
              <AlertTriangle size={15} />
              <p>Este PDF solo se puede ver: no se ha podido preparar para editarlo{editError ? ` (${editError})` : ''}. Guardar conserva el archivo tal cual.</p>
            </div>
          )}
          {tool === 'redact' && !redactCount && (
            <div className="notice pe-notice is-redact" role="status">
              <Eraser size={15} />
              <p>Arrastra sobre la página para marcar lo que quieres eliminar. Después pulsa «Aplicar redacción».</p>
            </div>
          )}
          {redactCount > 0 && (
            <div className="notice pe-notice is-redact" role="status">
              <Eraser size={15} />
              <p>
                {redactCount} {redactCount === 1 ? 'zona marcada' : 'zonas marcadas'} para redactar. Al aplicarla, esas páginas se convierten en imagen y lo marcado se elimina del
                archivo (también si guardas sin aplicarla antes).
              </p>
              <button className="btn" onClick={() => commit((s) => ({ ...s, redactions: {} }))}>
                Quitar marcas
              </button>
              <button className="btn btn-danger" onClick={() => setDialog('redact')}>
                Aplicar redacción
              </button>
            </div>
          )}
          {tool === 'place' && placing && (
            <div className="notice pe-notice" role="status">
              <p>Haz clic en la página para colocar {placing.signature ? 'la firma' : 'la imagen'}. Esc para cancelar.</p>
            </div>
          )}
          {fieldCount > 0 && !readOnly && (
            <div className="notice pe-notice is-form" role="status">
              <FileText size={15} />
              <p>
                Este PDF tiene un formulario con {fieldCount} {fieldCount === 1 ? 'campo' : 'campos'}: rellénalos directamente en la página.
              </p>
              <label className="settings-check">
                <input type="checkbox" checked={state.forms.flatten} onChange={() => void onAction('flatten')} /> Aplanar al guardar
              </label>
            </div>
          )}
        </div>
        <div className={`pdf-body pe-body${thumbs && !organize ? '' : ' no-thumbs'}${compare ? ' has-panel' : ''}`}>
          {thumbs && !organize && <PageGrid variant="sidebar" current={current} selection={pageSel} setSelection={setPageSel} onOpen={goTo} actions={pageActions} />}
          {organize ? (
            <PageGrid variant="grid" current={current} selection={pageSel} setSelection={setPageSel} onOpen={goTo} actions={pageActions} />
          ) : (
            <PagesView ref={pagesRef} scale={scale} onCurrent={setCurrent} onWidth={setWidth} />
          )}
          {compare && <ComparePanel result={compare} services={services} onClose={() => setCompare(null)} />}
        </div>

        {dialog === 'stamp' && <StampDialog history={history} total={state.pages.length} onClose={close} />}
        {dialog === 'watermark' && <WatermarkDialog history={history} total={state.pages.length} onClose={close} />}
        {dialog === 'security' && <SecurityDialog history={history} wasEncrypted={!!inspection?.encrypted} onClose={close} />}
        {dialog === 'props' && <PropertiesDialog history={history} current={docMeta} onClose={close} />}
        {dialog === 'ocr' && <OcrDialog session={session} state={state} current={current} commit={commit} services={services} onClose={close} />}
        {dialog === 'redact' && (
          <RedactDialog
            count={redactCount}
            pages={pendingRedactions.length}
            onClose={close}
            onApply={async (progress) => {
              try {
                const next = await applyRedactions(session, stateRef.current, (d, t) => progress(d / t))
                commit(() => next)
                setTool('select')
                services.toast('success', 'Redacción aplicada', 'Guarda el documento para que el cambio quede en el archivo.')
              } catch (err) {
                services.toast('error', 'No se ha podido aplicar la redacción', err instanceof Error ? err.message : String(err))
              }
            }}
          />
        )}
        {dialog === 'signature' && (
          <SignatureDialog
            services={services}
            onClose={close}
            onPick={({ bytes: png, aspect }) => {
              setPlacing({ asset: session.addAsset(png), aspect, signature: true })
              setToolState('place')
              setSelected(null)
              close()
            }}
          />
        )}
        {dialog === 'merge' && <MergeDialog services={services} build={buildBytes} baseName={baseName} onClose={close} currentPages={state.pages.length} />}
        {dialog === 'split' && <SplitDialog services={services} build={buildBytes} baseName={baseName} onClose={close} total={state.pages.length} />}
        {dialog === 'compress' && <CompressDialog services={services} build={buildBytes} baseName={baseName} onClose={close} />}
        {dialog === 'png' && <ExportPngDialog services={services} build={buildBytes} baseName={baseName} onClose={close} total={state.pages.length} current={current} />}
        {dialog === 'images' && <ImagesDialog services={services} onClose={close} />}
        {dialog === 'batch' && <BatchDialog services={services} onClose={close} />}
        {dialog === 'compare' && (
          <CompareDialog
            services={services}
            session={session}
            state={state}
            baseName={baseName}
            onClose={close}
            onResult={(r) => {
              setCompare(r)
              close()
            }}
          />
        )}
        {ask && <PasswordAsk name={ask.name} retry={ask.retry} onDone={(pw) => (ask.resolve(pw), setAsk(null))} />}
      </div>
    </Ctx.Provider>
  )
}

function PasswordAsk({ name, retry, onDone }: { name: string; retry: boolean; onDone: (pw: string | null) => void }) {
  const [pw, setPw] = useState('')
  return (
    <Modal onClose={() => onDone(null)} label="Contraseña">
      <form
        className="dialog"
        onSubmit={(e) => {
          e.preventDefault()
          if (pw) onDone(pw)
        }}
      >
        <h2>«{name}» está protegido</h2>
        <p>Escribe la contraseña para usar sus páginas.</p>
        <input className="field" type="password" autoFocus aria-label="Contraseña" value={pw} onChange={(e) => setPw(e.target.value)} />
        {retry && <div className="field-error">La contraseña no es correcta.</div>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => onDone(null)}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary" disabled={!pw}>
            Aceptar
          </button>
        </div>
      </form>
    </Modal>
  )
}
