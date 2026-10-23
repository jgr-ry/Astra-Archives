import { useEffect, useRef, useState } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { replaceAll, replaceCurrent, searchKey, setSearch, stepMatch } from './search'

export function FindBar({
  editor,
  withReplace,
  onClose,
  onMessage
}: {
  editor: Editor
  withReplace: boolean
  onClose: () => void
  onMessage: (m: string) => void
}) {
  const [text, setText] = useState(() => {
    const { from, to, empty } = editor.state.selection
    return empty ? '' : editor.state.doc.textBetween(from, to, ' ').slice(0, 100)
  })
  const [replace, setReplace] = useState('')
  const [caseSensitive, setCase] = useState(false)
  const [wholeWord, setWhole] = useState(false)
  const [showReplace, setShowReplace] = useState(withReplace)
  const input = useRef<HTMLInputElement>(null)
  const info = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const s = searchKey.getState(e.state)
      return { count: s?.matches.length ?? 0, current: s?.current ?? -1 }
    }
  })

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  useEffect(() => setShowReplace((v) => v || withReplace), [withReplace])

  useEffect(() => {
    editor.view.dispatch(setSearch(editor.state, { text, caseSensitive, wholeWord }))
  }, [text, caseSensitive, wholeWord, editor])

  // Al cerrar, se quitan los resaltados.
  useEffect(
    () => () => {
      if (!editor.isDestroyed) editor.view.dispatch(setSearch(editor.state, { text: '', caseSensitive: false, wholeWord: false }))
    },
    [editor]
  )

  const step = (dir: 1 | -1) => {
    const tr = stepMatch(editor.state, dir)
    if (tr) editor.view.dispatch(tr)
  }

  return (
    <div className="de-find" role="search" aria-label="Buscar en el documento">
      <div className="de-find-row">
        <input
          ref={input}
          className="field"
          placeholder="Buscar"
          aria-label="Buscar"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              step(e.shiftKey ? -1 : 1)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              onClose()
              editor.commands.focus()
            }
          }}
        />
        <span className="de-find-count" aria-live="polite">
          {text ? (info.count ? `${info.current + 1} de ${info.count}` : 'Sin resultados') : ''}
        </span>
        <button className="icon-btn" aria-label="Anterior" title="Anterior (Mayús Intro)" onClick={() => step(-1)} disabled={!info.count}>
          <ChevronUp size={15} />
        </button>
        <button className="icon-btn" aria-label="Siguiente" title="Siguiente (Intro)" onClick={() => step(1)} disabled={!info.count}>
          <ChevronDown size={15} />
        </button>
        <button className="icon-btn" aria-label="Cerrar búsqueda" onClick={onClose}>
          <X size={15} />
        </button>
      </div>
      <div className="de-find-opts">
        <label>
          <input type="checkbox" checked={caseSensitive} onChange={(e) => setCase(e.target.checked)} /> Mayúsculas y minúsculas
        </label>
        <label>
          <input type="checkbox" checked={wholeWord} onChange={(e) => setWhole(e.target.checked)} /> Palabra completa
        </label>
        {!showReplace && (
          <button className="btn btn-ghost" onClick={() => setShowReplace(true)}>
            Reemplazar…
          </button>
        )}
      </div>
      {showReplace && (
        <div className="de-find-row">
          <input
            className="field"
            placeholder="Reemplazar por"
            aria-label="Reemplazar por"
            value={replace}
            onChange={(e) => setReplace(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose()
            }}
          />
          <button
            className="btn"
            disabled={!info.count || info.current < 0}
            onClick={() => {
              const tr = replaceCurrent(editor.state, replace)
              if (tr) editor.view.dispatch(tr)
              step(1)
            }}
          >
            Reemplazar
          </button>
          <button
            className="btn"
            disabled={!info.count}
            onClick={() => {
              const r = replaceAll(editor.state, replace)
              if (!r) return
              editor.view.dispatch(r.tr)
              onMessage(`${r.count} ${r.count === 1 ? 'reemplazo' : 'reemplazos'}`)
            }}
          >
            Reemplazar todo
          </button>
        </div>
      )}
    </div>
  )
}
