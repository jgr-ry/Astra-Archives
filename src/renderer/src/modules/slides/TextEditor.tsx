import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { EditorContent, Extension, Mark, Node, useEditor, type Editor as TiptapEditor } from '@tiptap/react'
import Document from '@tiptap/extension-document'
import Text from '@tiptap/extension-text'
import HardBreak from '@tiptap/extension-hard-break'
import Bold from '@tiptap/extension-bold'
import Italic from '@tiptap/extension-italic'
import Underline from '@tiptap/extension-underline'
import Strike from '@tiptap/extension-strike'
import Link from '@tiptap/extension-link'
import { UndoRedo } from '@tiptap/extensions'
import { Plugin } from '@tiptap/pm/state'
import { cssColor, type Paragraph, type Run, type Theme } from '@core/slides/model'
import { paragraphAttrs, runCss } from '@core/slides/render'
import { docToParagraphs, paragraphsToDoc, type PMJson } from '@core/slides/richtext'

/**
 * Editor de texto enriquecido que se superpone exactamente al texto de un cuadro o de una celda
 * mientras se edita. Pinta los párrafos con los mismos atributos y estilos que el renderizador de
 * diapositivas, así el texto no «salta» al entrar o salir de la edición.
 */

type RunProps = Omit<Run, 'text'>

function paraFromAttrs(a: Record<string, unknown>): Paragraph {
  return {
    runs: [],
    align: (a['align'] as Paragraph['align']) ?? undefined,
    bullet: (a['bullet'] as Paragraph['bullet']) ?? undefined,
    level: Number(a['level'] ?? 0) || undefined,
    lineSpacing: (a['lineSpacing'] as number | null) ?? undefined,
    spaceBefore: (a['spaceBefore'] as number | null) ?? undefined,
    spaceAfter: (a['spaceAfter'] as number | null) ?? undefined
  }
}

function slideExtensions(theme: Theme, keys: { onExit: () => void; onTab?: (back: boolean) => boolean; onUndoOut?: () => void }, flags: () => RunProps) {
  const SlideParagraph = Node.create({
    name: 'paragraph',
    priority: 1000,
    group: 'block',
    content: 'inline*',
    addAttributes() {
      const plain = (def: unknown) => ({ default: def, rendered: false, keepOnSplit: true })
      return {
        align: plain(null),
        bullet: plain(null),
        level: plain(0),
        lineSpacing: plain(null),
        spaceBefore: plain(null),
        spaceAfter: plain(null),
        endRun: plain(null)
      }
    },
    parseHTML() {
      return [{ tag: 'p' }]
    },
    renderHTML({ node }) {
      const { attrs, style } = paragraphAttrs(paraFromAttrs(node.attrs))
      const end = node.attrs['endRun'] ? runCss(node.attrs['endRun'] as RunProps, theme) : ''
      // Como el renderizador: el tamaño del párrafo y el color de la viñeta son los del primer run.
      const rs = node.firstChild?.marks.find((m) => m.type.name === 'runStyle')?.attrs as { size?: number | null; color?: string | null } | undefined
      const first = [rs?.size ? `font-size:${rs.size}px` : '', attrs['data-b'] && rs?.color ? `--bc:${cssColor(rs.color, theme)}` : ''].filter(Boolean).join(';')
      return ['p', { ...attrs, style: [style, end, first].filter(Boolean).join(';') }, 0]
    }
  })
  const RunStyle = Mark.create({
    name: 'runStyle',
    addAttributes() {
      return { color: { default: null, rendered: false }, size: { default: null, rendered: false }, font: { default: null, rendered: false } }
    },
    parseHTML() {
      return [{ tag: 'span[data-rs]' }]
    },
    renderHTML({ mark }) {
      const a = mark.attrs as { color: string | null; size: number | null; font: string | null }
      return ['span', { 'data-rs': '', style: runCss({ color: a.color ?? undefined, size: a.size ?? undefined, font: a.font ?? undefined }, theme) }, 0]
    }
  })
  /**
   * En un párrafo vacío, lo que se escribe toma el formato del final del párrafo (endRun) y las
   * marcas por defecto del cuadro (negrita, cursiva…), como en PowerPoint.
   */
  const EmptyFormat = Extension.create({
    name: 'slideEmptyFormat',
    addProseMirrorPlugins() {
      return [
        new Plugin({
          appendTransaction(_trs, _old, state) {
            const sel = state.selection
            if (!sel.empty || state.storedMarks !== null) return null
            const parent = sel.$from.parent
            if (parent.type.name !== 'paragraph' || parent.content.size > 0) return null
            const end = (parent.attrs['endRun'] as RunProps | null) ?? {}
            const def = flags()
            const m = state.schema.marks
            const marks = []
            if (end.bold ?? def.bold) marks.push(m['bold']!.create())
            if (end.italic ?? def.italic) marks.push(m['italic']!.create())
            if (end.underline ?? def.underline) marks.push(m['underline']!.create())
            if (end.strike ?? def.strike) marks.push(m['strike']!.create())
            if (end.color !== undefined || end.size !== undefined || end.font !== undefined)
              marks.push(m['runStyle']!.create({ color: end.color ?? null, size: end.size ?? null, font: end.font ?? null }))
            return marks.length ? state.tr.setStoredMarks(marks) : null
          }
        })
      ]
    }
  })
  const Keys = Extension.create({
    name: 'slideKeys',
    // Antes que el historial del editor (Ctrl Z sin nada que deshacer en el texto).
    priority: 1000,
    addKeyboardShortcuts() {
      const level = (d: number) =>
        this.editor.commands.command(({ tr, state }) => {
          const { from, to } = state.selection
          state.doc.nodesBetween(from, to, (n, pos) => {
            if (n.type.name !== 'paragraph') return true
            tr.setNodeAttribute(pos, 'level', Math.max(0, Math.min(4, Number(n.attrs['level'] ?? 0) + d)))
            return false
          })
          return true
        })
      return {
        Escape: () => {
          keys.onExit()
          return true
        },
        // Sin nada que deshacer en el texto, Ctrl Z sale de la edición y deshace en la presentación.
        'Mod-z': () => {
          if (!keys.onUndoOut || this.editor.can().undo()) return false
          keys.onUndoOut()
          return true
        },
        // Seleccionar todo el texto sin seleccionar los párrafos en sí: al escribir encima se
        // conserva el formato del primer párrafo (alineación, viñetas…), como en PowerPoint.
        'Mod-a': () => selectAllText(this.editor),
        Tab: () => (keys.onTab ? keys.onTab(false) : level(1)),
        'Shift-Tab': () => (keys.onTab ? keys.onTab(true) : level(-1))
      }
    }
  })
  return [
    Document,
    SlideParagraph,
    Text,
    HardBreak,
    Bold,
    Italic,
    Underline,
    Strike,
    Link.configure({ openOnClick: false, autolink: false, linkOnPaste: false, HTMLAttributes: { rel: null, target: null, class: null } }),
    RunStyle,
    UndoRedo,
    EmptyFormat,
    Keys
  ]
}

/** Selecciona todo el texto como TextSelection (no AllSelection). */
function selectAllText(editor: TiptapEditor): boolean {
  const size = editor.state.doc.content.size
  return editor.commands.setTextSelection({ from: 1, to: Math.max(1, size - 1) })
}

export interface TextEditorProps {
  theme: Theme
  paragraphs: Paragraph[]
  defaults: RunProps
  /** Clase y estilo del contenedor (los mismos que usa el renderizador). */
  containerClass: string
  containerStyle: string
  /** Posición y giro del elemento (o de la celda) en la diapositiva. */
  outerStyle: React.CSSProperties
  onChange: (paragraphs: Paragraph[]) => void
  onExit: () => void
  onEditor: (e: TiptapEditor | null) => void
  /** Altura que necesita el texto (para los cuadros que crecen con el texto). */
  onMeasure?: (contentHeight: number) => void
  onTab?: (back: boolean) => boolean
  /** Ctrl Z cuando el texto ya no tiene nada que deshacer. */
  onUndoOut?: () => void
  /** Punto donde se hizo clic para colocar el cursor. */
  caretAt?: { x: number; y: number }
  /** Texto que se escribió para empezar a editar. */
  insert?: string
  selectAll?: boolean
  label: string
}

/** Convierte «font-size:20px;color:#fff» en un objeto de estilo de React. */
export function cssToStyle(css: string): React.CSSProperties {
  const out: Record<string, string> = {}
  for (const decl of css.split(';')) {
    const i = decl.indexOf(':')
    if (i < 0) continue
    const k = decl.slice(0, i).trim()
    const v = decl.slice(i + 1).trim()
    if (!k) continue
    out[k.startsWith('--') ? k : k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = v
  }
  return out as React.CSSProperties
}

export function TextEditor(p: TextEditorProps) {
  const cb = useRef(p)
  cb.current = p
  const extensions = useMemo(
    () =>
      slideExtensions(p.theme, {
        onExit: () => cb.current.onExit(),
        onTab: p.onTab ? (back) => cb.current.onTab?.(back) ?? false : undefined,
        onUndoOut: () => cb.current.onUndoOut?.()
      }, () => cb.current.defaults),
    // El editor se crea una vez por sesión de edición.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  const editor = useEditor({
    extensions,
    content: paragraphsToDoc(p.paragraphs, p.defaults) as unknown as Record<string, unknown>,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: { spellcheck: 'true', lang: 'es', 'aria-label': p.label, role: 'textbox', 'aria-multiline': 'true' },
      // Pegar desde fuera: solo el texto (con sus párrafos); el formato lo da el cuadro.
      transformPastedHTML: (html) => html.replace(/<(?!\/?(p|br|span|strong|b|em|i|u|s)\b)[^>]*>/gi, '').replace(/ style="[^"]*"/gi, '')
    },
    onUpdate: ({ editor: e }) => {
      cb.current.onChange(docToParagraphs(e.getJSON() as PMJson, cb.current.defaults))
      measure()
    }
  })

  const box = useRef<HTMLDivElement>(null)
  const measure = () => {
    const pm = box.current?.querySelector<HTMLElement>('.ProseMirror')
    if (pm && cb.current.onMeasure) cb.current.onMeasure(pm.offsetHeight)
  }

  useEffect(() => {
    p.onEditor(editor)
    return () => p.onEditor(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor])

  useLayoutEffect(() => {
    const c = cb.current
    const view = editor.view
    // Foco inmediato (el comando focus de TipTap espera a un fotograma y se perderían las
    // teclas pulsadas justo después, p. ej. al pasar de celda con Tab).
    view.focus()
    const end = Math.max(1, editor.state.doc.content.size - 1)
    if (c.caretAt) {
      const pos = view.posAtCoords({ left: c.caretAt.x, top: c.caretAt.y })
      editor.commands.setTextSelection(pos ? pos.pos : end)
    } else if (c.selectAll && editor.state.doc.textContent.length > 0) selectAllText(editor)
    else editor.commands.setTextSelection(end)
    if (c.insert) {
      selectAllText(editor)
      editor.chain().insertContent(c.insert).run()
    }
    measure()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor])

  return (
    <div className="se sx-editing" style={p.outerStyle} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <div ref={box} className={p.containerClass} style={cssToStyle(p.containerStyle)}>
        <EditorContent editor={editor} />
      </div>
    </div>
  )
}
