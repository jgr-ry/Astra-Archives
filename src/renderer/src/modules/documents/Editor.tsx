import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { EditorContent, Extension, useEditor, useEditorState, type Editor as TiptapEditor } from '@tiptap/react'
import type { EditorView } from '@tiptap/pm/view'
import type { Node as PMNodeType } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { AlertTriangle, FileText, Minus, Plus, X } from 'lucide-react'
import type { EditorProps } from '../types'
import { countText, docAttrs, emptyDoc, type DocComment, type ImportResult, type PMNode, type PageSetup } from '@core/documents/model'
import { documentCss, printableHtml, twipsToPx } from '@core/documents/render'
import { documentExtensions } from './schema'
import { Pagination, pageOf, type PaginationResult } from './pagination'
import { TrackChanges } from './trackChanges'
import { Search } from './search'
import { Toolbar, type DocDialog } from './Toolbar'
import { FindBar } from './FindBar'
import { ReviewPanel } from './ReviewPanel'
import { CommentDialog, CompareDialog, HeaderFooterDialog, LinkDialog, PageSetupDialog } from './dialogs'
import { docxClient } from './docxClient'
import { IMAGE_EXTENSIONS, prepareImage, sanitizePastedHtml } from './images'
import type { CompareResult } from '@core/documents/compare'
import './documents.css'

/** Punto de entrada del editor del módulo «documents». */
export default function Editor(props: EditorProps) {
  const [loaded, setLoaded] = useState<ImportResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { bytes, register } = props

  useEffect(() => {
    let alive = true
    setLoaded(null)
    setError(null)
    if (bytes.length === 0) {
      setLoaded({ doc: emptyDoc(), lost: [], approximated: [] })
      return
    }
    docxClient.read(bytes).then(
      (r) => alive && setLoaded(r),
      (e: unknown) => alive && setError(e instanceof Error ? e.message : String(e))
    )
    return () => {
      alive = false
    }
  }, [bytes])

  // Si no se pudo leer, guardar devuelve el archivo tal cual (nunca un documento vacío).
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
              <strong>No se puede abrir este documento.</strong>
            </p>
            <p>{error}</p>
          </div>
        </div>
      </div>
    )
  if (!loaded)
    return (
      <div className="pdf-message" aria-busy="true">
        Abriendo documento…
      </div>
    )
  return <DocumentEditor {...props} initial={loaded} />
}

/* ── Utilidades ────────────────────────────────────────────────────────── */

const AUTHOR_KEY = 'astra.documents.author'
function loadAuthor(): string {
  try {
    return localStorage.getItem(AUTHOR_KEY) ?? ''
  } catch {
    return ''
  }
}
function saveAuthor(name: string) {
  try {
    localStorage.setItem(AUTHOR_KEY, name)
  } catch {
    /* sin almacenamiento: solo dura esta sesión */
  }
}

const ZOOMS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]

/** Valor derivado del documento, recalculado solo cuando cambia el documento. */
function useDocValue<T>(editor: TiptapEditor, fn: (doc: PMNodeType) => T, equal: (a: T, b: T) => boolean = Object.is): T {
  const cache = useRef<{ doc: PMNodeType; value: T } | null>(null)
  return useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const doc = e!.state.doc
      if (!cache.current || cache.current.doc !== doc) cache.current = { doc, value: fn(doc) }
      return cache.current.value
    },
    equalityFn: (a, b) => b !== null && equal(a, b as T)
  })
}

function headingEntries(doc: PMNodeType, result: PaginationResult | null) {
  const out: { text: string; level: number; bid: string; page?: number }[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'table') return false
    if (node.type.name !== 'paragraph') return true
    const m = String(node.attrs['styleId'] ?? '').match(/^Heading([1-3])$/)
    const text = node.textContent.trim()
    if (m && text && node.attrs['bid']) out.push({ text, level: Number(m[1]), bid: String(node.attrs['bid']), page: result ? pageOf(result, pos) : undefined })
    return false
  })
  return out
}

/**
 * Asigna marcadores a los títulos y rellena (o inserta) el índice con los números de página actuales.
 * Devuelve si ya había un índice (entonces solo se actualiza).
 */
function refreshToc(editor: TiptapEditor, result: PaginationResult | null, insert: boolean): boolean {
  const { state } = editor
  const tr = state.tr
  state.doc.descendants((node, pos) => {
    if (node.type.name === 'table') return false
    if (node.type.name !== 'paragraph') return true
    if (/^Heading[1-3]$/.test(String(node.attrs['styleId'])) && !node.attrs['bid'] && node.textContent.trim()) {
      tr.setNodeAttribute(pos, 'bid', `_Toc${Math.random().toString(36).slice(2, 10)}`)
    }
    return false
  })
  const entries = headingEntries(tr.doc, result)
  let found = false
  tr.doc.descendants((node, pos) => {
    if (node.type.name === 'toc') {
      found = true
      tr.setNodeAttribute(pos, 'entries', entries)
    }
    return node.isBlock
  })
  if (!found && insert) {
    const toc = state.schema.nodes['toc']!.create({ entries })
    tr.replaceSelectionWith(toc)
  }
  if (tr.docChanged) editor.view.dispatch(tr.setMeta('astraInternal', true))
  return found
}

/** Copia del JSON con los números de página del índice al día (para imprimir / exportar a PDF). */
function jsonWithToc(editor: TiptapEditor, result: PaginationResult | null): PMNode {
  const json = editor.getJSON() as PMNode
  const entries = headingEntries(editor.state.doc, result)
  const visit = (n: PMNode) => {
    if (n.type === 'toc') n.attrs = { ...n.attrs, entries }
    n.content?.forEach(visit)
  }
  visit(json)
  return json
}

function sectionContentWidth(page: PageSetup): number {
  const w = page.orientation === 'landscape' ? Math.max(page.width, page.height) : Math.min(page.width, page.height)
  return Math.max(38, twipsToPx(w - page.margins.left - page.margins.right))
}

/** Cada sección termina en párrafo (ver TrailingParagraph), también al abrir. */
function withTrailingParagraphs(doc: PMNode): PMNode {
  return {
    ...doc,
    content: (doc.content ?? []).map((s) => {
      const blocks = s.content ?? []
      const last = blocks[blocks.length - 1]
      return last && last.type !== 'paragraph' && !/List$/.test(last.type) ? { ...s, content: [...blocks, { type: 'paragraph' }] } : s
    })
  }
}

/** Teclas propias: tabulación, salto de página. Prioridad baja: listas y tablas usan Tab antes. */
const DocumentKeys = Extension.create({
  name: 'astraDocumentKeys',
  priority: 50,
  addKeyboardShortcuts() {
    return {
      Tab: () =>
        this.editor.commands.command(({ tr }) => {
          tr.insertText('\t')
          return true
        }),
      'Shift-Tab': () => true,
      'Mod-Enter': () => this.editor.commands.insertContent({ type: 'pageBreak' })
    }
  }
})

/* ── Editor ────────────────────────────────────────────────────────────── */

function DocumentEditor({ tab, setDirty, register, services, initial }: EditorProps & { initial: ImportResult }) {
  const [author, setAuthorState] = useState(loadAuthor)
  const authorRef = useRef(author)
  authorRef.current = author
  const setAuthor = (name: string) => {
    setAuthorState(name)
    saveAuthor(name)
  }
  const [pagination, setPagination] = useState<PaginationResult | null>(null)
  const paginationRef = useRef<PaginationResult | null>(null)
  const [zoom, setZoom] = useState(1)
  const [dialog, setDialog] = useState<DocDialog | null>(null)
  const [find, setFind] = useState<{ replace: boolean } | null>(null)
  const [panel, setPanel] = useState(() => initial.doc.attrs?.['trackChanges'] === true || ((initial.doc.attrs?.['comments'] as unknown[]) ?? []).length > 0)
  const [notice, setNotice] = useState(initial.lost.length > 0 || initial.approximated.length > 0)
  const [compare, setCompare] = useState<{ result: CompareResult; name: string } | null>(null)
  const setDirtyRef = useRef(setDirty)
  setDirtyRef.current = setDirty
  const servicesRef = useRef(services)
  servicesRef.current = services
  const insertFilesRef = useRef<(files: File[], at?: number) => void>(() => undefined)

  const editor = useEditor({
    extensions: documentExtensions([
      Pagination.configure({
        onChange: (r) => {
          paginationRef.current = r
          setPagination(r)
        }
      }),
      TrackChanges.configure({ author: () => authorRef.current.trim() || 'Usuario' }),
      Search,
      DocumentKeys
    ]),
    content: withTrailingParagraphs(initial.doc) as unknown as Record<string, unknown>,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: { class: 'de-pm', spellcheck: 'true', lang: 'es', 'aria-label': `Documento ${tab.file.name}` },
      transformPastedHTML: sanitizePastedHtml,
      handlePaste: (_view, event) => {
        const files = [...(event.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
        if (!files.length) return false
        insertFilesRef.current(files)
        return true
      },
      handleDrop: (view, event) => {
        const files = [...(event.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'))
        if (!files.length) return false
        event.preventDefault()
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
        insertFilesRef.current(files, at)
        return true
      },
      handleDOMEvents: {
        click: (view, event) => onDocClick(view, event)
      }
    },
    onUpdate: () => setDirtyRef.current(true)
  })

  /** Actualización pendiente de las páginas del índice recién insertado; el guardado la espera. */
  const tocRefresh = useRef<(() => Promise<void>) | null>(null)

  /* Registro de guardado y exportación */
  useEffect(() => {
    register({
      settle: async () => tocRefresh.current?.(),
      serialize: () => docxClient.write(editor.getJSON() as PMNode),
      toPrintableHtml: async () => ({ html: printableHtml(jsonWithToc(editor, paginationRef.current)) })
    })
    return () => register(null)
  }, [editor, register])

  const trackOn = useDocValue(editor, (d) => d.attrs['trackChanges'] === true)
  const rawStyles = useDocValue(editor, (d) => d.attrs['styles'] as unknown)
  const styles = useMemo(() => docAttrs({ type: 'doc', attrs: { styles: rawStyles } } as PMNode).styles, [rawStyles])
  const css = useMemo(() => documentCss(styles, '.de-doc'), [styles])

  /* Insertar imágenes */
  const contentWidth = () => {
    const { $from } = editor.state.selection
    const section = $from.depth >= 1 ? $from.node(1) : editor.state.doc.firstChild
    return section ? sectionContentWidth(section.attrs['page'] as PageSetup) : 600
  }
  const insertImages = useCallback(
    async (items: { name: string; bytes: Uint8Array; type: string | null }[], at?: number) => {
      const max = contentWidth()
      for (const it of items) {
        try {
          const img = await prepareImage(it.name, it.bytes, it.type, max)
          const chain = editor.chain().focus()
          if (at !== undefined) chain.setTextSelection(at)
          chain.insertContent({ type: 'image', attrs: { src: img.src, width: img.width, height: img.height, alt: it.name.replace(/\.[^.]+$/, '') } }).run()
        } catch (e) {
          servicesRef.current.toast('error', `No se pudo insertar «${it.name}»`, e instanceof Error ? e.message : String(e))
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor]
  )
  insertFilesRef.current = (files, at) => {
    void Promise.all(files.map(async (f) => ({ name: f.name || 'imagen.png', type: f.type || null, bytes: new Uint8Array(await f.arrayBuffer()) }))).then((items) => insertImages(items, at))
  }
  const pickImage = async () => {
    const files = await services.pickFiles({ title: 'Insertar imagen', filters: [{ name: 'Imágenes', extensions: IMAGE_EXTENSIONS }], multiple: true })
    if (files.length) await insertImages(files.map((f) => ({ name: f.name, bytes: f.bytes, type: null })))
  }

  /* Índice */
  const insertToc = () => {
    const had = refreshToc(editor, paginationRef.current, true)
    // Tras insertarlo, la paginación cambia: se actualizan los números cuando se estabiliza.
    const done = new Promise<void>((resolve) =>
      window.setTimeout(() => {
        if (!editor.isDestroyed) refreshToc(editor, paginationRef.current, false)
        if (tocRefresh.current === wait) tocRefresh.current = null
        resolve()
      }, 400)
    )
    const wait = () => done
    tocRefresh.current = wait
    if (had) services.toast('success', 'Índice actualizado')
  }

  /* Notas al pie */
  const footnotes = useDocValue(
    editor,
    (doc) => {
      const out: string[] = []
      doc.descendants((n) => {
        if (n.type.name === 'footnote') out.push(String(n.attrs['text'] ?? ''))
        return true
      })
      return out
    },
    (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
  )
  const [focusNote, setFocusNote] = useState<number | null>(null)
  const insertFootnote = () => {
    const { from } = editor.state.selection
    let index = 0
    editor.state.doc.nodesBetween(0, from, (n) => {
      if (n.type.name === 'footnote') index++
      return true
    })
    editor.chain().focus().insertContent({ type: 'footnote', attrs: { text: '' } }).run()
    setFocusNote(index)
  }
  const setFootnote = (index: number, text: string) => {
    let i = 0
    let target = -1
    editor.state.doc.descendants((n, pos) => {
      if (target >= 0) return false
      if (n.type.name === 'footnote') {
        if (i === index) target = pos
        i++
      }
      return true
    })
    if (target >= 0) editor.view.dispatch(editor.state.tr.setNodeAttribute(target, 'text', text))
  }
  const goToFootnote = (index: number) => {
    let i = 0
    editor.state.doc.descendants((n, pos) => {
      if (n.type.name === 'footnote') {
        if (i === index) {
          editor.chain().focus().setTextSelection(pos + 1).scrollIntoView().run()
          return false
        }
        i++
      }
      return true
    })
  }

  /* Comentarios */
  const setComments = (comments: DocComment[]) => editor.view.dispatch(editor.state.tr.setDocAttribute('comments', comments))
  const addComment = (text: string) => {
    const { state } = editor
    const { from, to } = state.selection
    const comments = (state.doc.attrs['comments'] as DocComment[]) ?? []
    const id = String(Math.max(-1, ...comments.map((c) => Number(c.id)).filter(Number.isFinite)) + 1)
    const tr = state.tr
      .addMark(from, to, state.schema.marks['comment']!.create({ id }))
      .setDocAttribute('comments', [
        ...comments,
        { id, author: author.trim() || 'Usuario', date: new Date().toISOString(), text, resolved: false, replies: [] }
      ])
    editor.view.dispatch(tr)
    setDialog(null)
    setPanel(true)
  }

  /* Comparar */
  const startCompare = async () => {
    setDialog(null)
    const [file] = await services.pickFiles({ title: 'Comparar con otro documento', filters: [{ name: 'Documentos de Word', extensions: ['docx'] }] })
    if (!file) return
    try {
      const result = await docxClient.compare(editor.getJSON() as PMNode, file.bytes, author.trim() || 'Usuario')
      setCompare({ result, name: file.name })
    } catch (e) {
      services.toast('error', 'No se pudo comparar', e instanceof Error ? e.message : String(e))
    }
  }
  const saveComparison = async () => {
    if (!compare) return
    try {
      const data = await docxClient.write(compare.result.doc)
      const base = tab.file.name.replace(/\.[^.]+$/, '')
      const saved = await services.saveFile(
        { title: 'Guardar comparación', defaultName: `${base} (comparado).docx`, filters: [{ name: 'Documento de Word', extensions: ['docx'] }] },
        data
      )
      if (saved) {
        setCompare(null)
        await services.openPaths([saved.path])
      }
    } catch (e) {
      services.toast('error', 'No se pudo crear el documento comparado', e instanceof Error ? e.message : String(e))
    }
  }

  /* Clics dentro del documento: índice y enlaces */
  function onDocClick(view: EditorView, event: MouseEvent): boolean {
    const target = event.target as HTMLElement | null
    const tocLink = target?.closest<HTMLAnchorElement>('.de-toc a')
    if (tocLink) {
      event.preventDefault()
      const bid = decodeURIComponent((tocLink.getAttribute('href') ?? '').slice(1))
      let found = -1
      view.state.doc.descendants((n, pos) => {
        if (found >= 0) return false
        if (n.type.name === 'paragraph' && n.attrs['bid'] === bid) found = pos
        return n.isBlock
      })
      if (found >= 0) {
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, found + 1)).scrollIntoView())
        view.focus()
      }
      return true
    }
    const link = target?.closest<HTMLAnchorElement>('a[href]')
    if (link && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      const href = link.getAttribute('href') ?? ''
      if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) window.open(href, '_blank', 'noopener')
      return true
    }
    if (target?.closest('.de-hf')) {
      if (event.detail >= 2) setDialog('headerFooter')
      return true
    }
    return false
  }

  /* Atajos del módulo fuera del texto (Ctrl F / Ctrl H) */
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    const k = e.key.toLowerCase()
    if (k === 'f' || k === 'h') {
      e.preventDefault()
      setFind({ replace: k === 'h' })
    }
  }

  /* Zoom con Ctrl + rueda */
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      setZoom((z) => {
        const i = ZOOMS.findIndex((x) => x >= z - 0.001)
        return ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + (e.deltaY < 0 ? 1 : -1)))]!
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // Con zoom, el lienzo se escala con transform y el contenedor toma el tamaño escalado.
  const canvasRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const update = () => setSize({ w: el.offsetWidth, h: el.offsetHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const [sectionPage, setSectionPage] = useState<{ pos: number; page: PageSetup } | null>(null)
  const openDialog = (d: DocDialog) => {
    if (d === 'compare') return void startCompare()
    if (d === 'pageSetup') {
      const { $from } = editor.state.selection
      const pos = $from.depth >= 1 ? $from.before(1) : 0
      const node = editor.state.doc.nodeAt(pos)
      if (!node) return
      setSectionPage({ pos, page: node.attrs['page'] as PageSetup })
    }
    setDialog(d)
  }

  const attrsNow = () => docAttrs({ type: 'doc', attrs: editor.state.doc.attrs } as PMNode)

  return (
    <div className="de-root" onKeyDown={onKeyDown}>
      <Toolbar
        editor={editor}
        onDialog={openDialog}
        onInsertImage={() => void pickImage()}
        onInsertToc={insertToc}
        onInsertFootnote={insertFootnote}
        onFind={(replace) => setFind({ replace })}
        panelOpen={panel}
        onTogglePanel={() => setPanel((v) => !v)}
        trackChanges={trackOn}
        // Activar o desactivar el control de cambios no se deshace con Ctrl Z (como en Word): antes,
        // deshacer lo escrito acababa desactivándolo sin avisar.
        onToggleTrack={() => editor.chain().focus().command(({ tr }) => (tr.setDocAttribute('trackChanges', !trackOn).setMeta('addToHistory', false), true)).run()}
      />
      {notice && (
        <div className="notice notice-warning de-notice" role="status">
          <AlertTriangle size={16} style={{ flex: 'none', marginTop: 2 }} />
          <div>
            {initial.lost.length > 0 && (
              <p>
                <strong>Este documento tiene elementos que Astra todavía no puede editar:</strong> {initial.lost.join(', ')}. No se muestran y{' '}
                <strong>se perderán si guardas encima del archivo</strong>. Usa «Guardar como» (Ctrl Mayús S) para conservar el original.
              </p>
            )}
            {initial.approximated.length > 0 && <p>Se muestran de forma aproximada (y así se guardarán): {initial.approximated.join(', ')}.</p>}
          </div>
          <button className="icon-btn" aria-label="Cerrar aviso" onClick={() => setNotice(false)}>
            <X size={15} />
          </button>
        </div>
      )}
      <div className="de-main">
        <div className="de-scroll" ref={scrollRef}>
          {find && (
            <FindBar
              editor={editor}
              withReplace={find.replace}
              onClose={() => setFind(null)}
              onMessage={(m) => services.toast('success', m)}
            />
          )}
          <div className="de-zoom" style={{ width: size.w * zoom || undefined, height: size.h * zoom || undefined }}>
            <div className="de-canvas" ref={canvasRef} style={{ transform: zoom === 1 ? undefined : `scale(${zoom})` }}>
              <style>{css}</style>
              <div className="de-doc">
                <EditorContent editor={editor} />
              </div>
              {footnotes.length > 0 && (
                <FootnoteList
                  notes={footnotes}
                  focus={focusNote}
                  onFocused={() => setFocusNote(null)}
                  onChange={setFootnote}
                  onGo={goToFootnote}
                  width={sectionContentWidth((editor.state.doc.lastChild?.attrs['page'] as PageSetup | undefined) ?? (initial.doc.content?.[0]?.attrs?.['page'] as PageSetup))}
                />
              )}
            </div>
          </div>
        </div>
        {panel && (
          <ReviewPanel
            editor={editor}
            author={author}
            onAuthor={setAuthor}
            setComments={setComments}
            onCompare={() => void startCompare()}
            onClose={() => setPanel(false)}
          />
        )}
      </div>
      <StatusBar editor={editor} pagination={pagination} zoom={zoom} setZoom={setZoom} trackOn={trackOn} />

      {dialog === 'pageSetup' && sectionPage && (
        <PageSetupDialog
          page={sectionPage.page}
          onClose={() => setDialog(null)}
          onApply={(p) => {
            editor.view.dispatch(editor.state.tr.setNodeAttribute(sectionPage.pos, 'page', p))
            setDialog(null)
            editor.commands.focus()
          }}
        />
      )}
      {dialog === 'headerFooter' && (
        <HeaderFooterDialog
          header={attrsNow().header}
          footer={attrsNow().footer}
          onClose={() => setDialog(null)}
          onApply={(h, f) => {
            editor.view.dispatch(editor.state.tr.setDocAttribute('header', h).setDocAttribute('footer', f))
            setDialog(null)
          }}
        />
      )}
      {dialog === 'link' && (
        <LinkDialog
          initial={String(editor.getAttributes('link')['href'] ?? '')}
          hasSelection={!editor.state.selection.empty || editor.isActive('link')}
          onClose={() => setDialog(null)}
          onRemove={() => {
            editor.chain().focus().extendMarkRange('link').unsetLink().run()
            setDialog(null)
          }}
          onApply={(href, text) => {
            if (text === null) editor.chain().focus().extendMarkRange('link').setLink({ href }).run()
            else editor.chain().focus().insertContent({ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] }).run()
            setDialog(null)
          }}
        />
      )}
      {dialog === 'comment' && (
        <CommentDialog
          quote={editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, ' ')}
          onClose={() => setDialog(null)}
          onAdd={addComment}
        />
      )}
      {compare && <CompareDialog result={compare.result} otherName={compare.name} onClose={() => setCompare(null)} onCreate={() => void saveComparison()} />}
    </div>
  )
}

/* ── Lista de notas al pie ─────────────────────────────────────────────── */

function FootnoteList({
  notes,
  focus,
  onFocused,
  onChange,
  onGo,
  width
}: {
  notes: string[]
  focus: number | null
  onFocused: () => void
  onChange: (i: number, text: string) => void
  onGo: (i: number) => void
  width: number
}) {
  const refs = useRef<(HTMLTextAreaElement | null)[]>([])
  useEffect(() => {
    if (focus === null) return
    const el = refs.current[focus]
    if (el) {
      el.focus()
      el.scrollIntoView({ block: 'nearest' })
      onFocused()
    }
  }, [focus, notes.length, onFocused])
  return (
    <section className="de-footnotes" style={{ width }} aria-label="Notas al pie">
      <header>
        <FileText size={14} /> Notas al pie
        <span>En Word aparecen al pie de cada página; aquí y en el PDF, al final del documento.</span>
      </header>
      <ol>
        {notes.map((text, i) => (
          <li key={i}>
            <button className="de-fn-go" onClick={() => onGo(i)} title="Ir a la llamada de la nota">
              {i + 1}
            </button>
            <textarea
              ref={(el) => {
                refs.current[i] = el
              }}
              className="field"
              rows={Math.min(6, Math.max(1, text.split('\n').length))}
              aria-label={`Nota ${i + 1}`}
              placeholder="Escribe el texto de la nota"
              value={text}
              onChange={(e) => onChange(i, e.target.value)}
            />
          </li>
        ))}
      </ol>
    </section>
  )
}

/* ── Barra de estado ───────────────────────────────────────────────────── */

function StatusBar({
  editor,
  pagination,
  zoom,
  setZoom,
  trackOn
}: {
  editor: TiptapEditor
  pagination: PaginationResult | null
  zoom: number
  setZoom: (z: number) => void
  trackOn: boolean
}) {
  // El recuento de palabras de todo el documento se hace tras una pausa (en documentos largos
  // contar en cada pulsación haría lenta la escritura).
  const [counts, setCounts] = useState({ words: 0, chars: 0 })
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const { from, to, empty } = e.state.selection
      const sel = empty ? null : countText(e.state.doc.textBetween(from, to, '\n', ' ')).words
      return { from, sel, doc: e.state.doc }
    },
    equalityFn: (a, b) => !!b && a.from === b.from && a.sel === b.sel && a.doc === b.doc
  })
  useEffect(() => {
    const big = s.doc.content.size > 60000
    const run = () => setCounts(countText(s.doc.textBetween(0, s.doc.content.size, '\n', ' ')))
    if (!big) {
      run()
      return
    }
    const t = window.setTimeout(run, 400)
    return () => window.clearTimeout(t)
  }, [s.doc])
  const pages = pagination?.pages ?? 1
  const page = pagination ? pageOf(pagination, s.from) : 1
  const idx = ZOOMS.findIndex((x) => Math.abs(x - zoom) < 0.001)
  return (
    <div className="sb" role="status" aria-label="Estado del documento">
      <span data-testid="doc-pages">
        Página {Math.min(page, pages)} de {pages}
      </span>
      <span data-testid="doc-words">
        {s.sel !== null ? `${s.sel.toLocaleString('es-ES')} de ` : ''}
        {counts.words.toLocaleString('es-ES')} {counts.words === 1 ? 'palabra' : 'palabras'}
      </span>
      <span>{counts.chars.toLocaleString('es-ES')} caracteres</span>
      {trackOn && <span className="sb-badge">Control de cambios activado</span>}
      <span className="sb-grow" />
      <button className="tb-btn" aria-label="Alejar" disabled={idx === 0} onClick={() => setZoom(ZOOMS[Math.max(0, idx - 1)]!)}>
        <Minus size={14} />
      </button>
      <button className="tb-btn sb-zoom" aria-label="Restablecer zoom" title="Restablecer al 100 %" onClick={() => setZoom(1)}>
        {Math.round(zoom * 100)} %
      </button>
      <button className="tb-btn" aria-label="Acercar" disabled={idx === ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, idx + 1)]!)}>
        <Plus size={14} />
      </button>
    </div>
  )
}
