import { useMemo, useState } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import { TextSelection } from '@tiptap/pm/state'
import { Check, CheckCheck, FileDiff, MessageSquare, RotateCcw, Trash2, X } from 'lucide-react'
import type { DocComment } from '@core/documents/model'
import { listChanges, resolveAll, resolveChange } from './trackChanges'

function when(iso: string) {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/** Texto del documento marcado por cada comentario. */
function commentQuotes(editor: Editor): Map<string, { text: string; from: number }> {
  const out = new Map<string, { text: string; from: number }>()
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText) return true
    for (const m of node.marks) {
      if (m.type.name !== 'comment') continue
      const id = String(m.attrs['id'])
      const prev = out.get(id)
      out.set(id, { text: (prev?.text ?? '') + node.text, from: prev?.from ?? pos })
    }
    return false
  })
  return out
}

export function ReviewPanel({
  editor,
  author,
  onAuthor,
  setComments,
  onCompare,
  onClose
}: {
  editor: Editor
  author: string
  onAuthor: (name: string) => void
  setComments: (c: DocComment[]) => void
  onCompare: () => void
  onClose: () => void
}) {
  const [tab, setTab] = useState<'comments' | 'changes'>('comments')
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [reply, setReply] = useState('')
  const [showResolved, setShowResolved] = useState(false)
  const snapshot = useEditorState({
    editor,
    selector: ({ editor: e }) => ({ doc: e.state.doc, comments: (e.state.doc.attrs['comments'] as DocComment[]) ?? [] }),
    equalityFn: (a, b) => !!b && a.doc === b.doc
  })
  const quotes = useMemo(() => commentQuotes(editor), [snapshot.doc, editor])
  const changes = useMemo(() => listChanges(snapshot.doc), [snapshot.doc])
  const comments = snapshot.comments

  const goTo = (pos: number, to?: number) => {
    const { state, view } = editor
    const sel = TextSelection.create(state.doc, Math.min(pos, state.doc.content.size), Math.min(to ?? pos, state.doc.content.size))
    view.dispatch(state.tr.setSelection(sel).scrollIntoView())
    view.focus()
  }

  const update = (id: string, patch: Partial<DocComment>) => setComments(comments.map((c) => (c.id === id ? { ...c, ...patch } : c)))

  const removeComment = (id: string) => {
    const { state } = editor
    const type = state.schema.marks['comment']!
    const tr = state.tr
    state.doc.descendants((node, pos) => {
      if (node.isText && node.marks.some((m) => m.type === type && String(m.attrs['id']) === id)) {
        tr.removeMark(pos, pos + node.nodeSize, type.create({ id }))
      }
      return true
    })
    tr.setDocAttribute('comments', comments.filter((c) => c.id !== id))
    editor.view.dispatch(tr)
  }

  const visible = comments.filter((c) => showResolved || !c.resolved)

  return (
    <aside className="de-panel" aria-label="Revisión">
      <div className="de-panel-head">
        <div className="segmented" role="tablist">
          <button role="tab" aria-pressed={tab === 'comments'} onClick={() => setTab('comments')}>
            Comentarios {comments.length ? `(${comments.filter((c) => !c.resolved).length})` : ''}
          </button>
          <button role="tab" aria-pressed={tab === 'changes'} onClick={() => setTab('changes')}>
            Cambios {changes.length ? `(${changes.length})` : ''}
          </button>
        </div>
        <button className="icon-btn" aria-label="Cerrar panel" onClick={onClose}>
          <X size={15} />
        </button>
      </div>

      <label className="de-author">
        <span>Tu nombre en revisiones</span>
        <input className="field" value={author} onChange={(e) => onAuthor(e.target.value)} placeholder="Usuario" />
      </label>

      {tab === 'comments' ? (
        <div className="de-panel-body">
          {comments.some((c) => c.resolved) && (
            <label className="settings-check" style={{ margin: '0 0 8px' }}>
              <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} />
              Mostrar resueltos
            </label>
          )}
          {visible.length === 0 && (
            <div className="de-empty">
              <MessageSquare size={20} />
              <p>Selecciona un texto y elige «Comentario» en el menú «Más elementos» para añadir uno.</p>
            </div>
          )}
          {visible.map((c) => {
            const q = quotes.get(c.id)
            return (
              <article key={c.id} className={`de-card${c.resolved ? ' is-resolved' : ''}`}>
                {q && (
                  <button className="de-card-quote" onClick={() => goTo(q.from, q.from + q.text.length)} title="Ir al texto comentado">
                    «{q.text.length > 80 ? `${q.text.slice(0, 80)}…` : q.text}»
                  </button>
                )}
                <header>
                  <strong>{c.author}</strong>
                  <span>{when(c.date)}</span>
                </header>
                <p>{c.text}</p>
                {c.replies.map((r) => (
                  <div key={r.id} className="de-reply">
                    <header>
                      <strong>{r.author}</strong>
                      <span>{when(r.date)}</span>
                    </header>
                    <p>{r.text}</p>
                  </div>
                ))}
                {replyTo === c.id ? (
                  <form
                    className="de-reply-form"
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (!reply.trim()) return
                      update(c.id, {
                        replies: [...c.replies, { id: `${c.id}-r${Date.now().toString(36)}`, author: author || 'Usuario', date: new Date().toISOString(), text: reply.trim() }]
                      })
                      setReply('')
                      setReplyTo(null)
                    }}
                  >
                    <textarea className="field" rows={2} autoFocus aria-label="Respuesta" value={reply} onChange={(e) => setReply(e.target.value)} />
                    <div>
                      <button type="button" className="btn btn-ghost" onClick={() => setReplyTo(null)}>
                        Cancelar
                      </button>
                      <button type="submit" className="btn btn-primary" disabled={!reply.trim()}>
                        Responder
                      </button>
                    </div>
                  </form>
                ) : (
                  <footer>
                    <button className="btn btn-ghost" onClick={() => setReplyTo(c.id)}>
                      Responder
                    </button>
                    <button className="btn btn-ghost" onClick={() => update(c.id, { resolved: !c.resolved })}>
                      {c.resolved ? 'Reabrir' : 'Resolver'}
                    </button>
                    <button className="icon-btn" aria-label="Eliminar comentario" title="Eliminar comentario" onClick={() => removeComment(c.id)}>
                      <Trash2 size={14} />
                    </button>
                  </footer>
                )}
              </article>
            )
          })}
        </div>
      ) : (
        <div className="de-panel-body">
          <div className="de-changes-actions">
            <button className="btn" disabled={!changes.length} onClick={() => editor.view.dispatch(resolveAll(editor.state, true))}>
              <CheckCheck size={14} /> Aceptar todo
            </button>
            <button className="btn" disabled={!changes.length} onClick={() => editor.view.dispatch(resolveAll(editor.state, false))}>
              <RotateCcw size={14} /> Rechazar todo
            </button>
          </div>
          {changes.length === 0 && (
            <div className="de-empty">
              <p>No hay cambios pendientes. Activa «Control de cambios» para que se marque lo que escribas o borres.</p>
            </div>
          )}
          {changes.map((ch, i) => (
            <article key={`${ch.from}-${i}`} className={`de-card de-change de-change-${ch.kind}`}>
              <button className="de-card-quote" onClick={() => goTo(ch.from, ch.to)}>
                {ch.kind === 'insertion' ? 'Insertado' : 'Eliminado'}: «{ch.text.length > 80 ? `${ch.text.slice(0, 80)}…` : ch.text}»
              </button>
              <header>
                <strong>{ch.author}</strong>
                <span>{when(ch.date)}</span>
              </header>
              <footer>
                <button className="btn btn-ghost" onClick={() => editor.view.dispatch(resolveChange(editor.state, ch, true))}>
                  <Check size={14} /> Aceptar
                </button>
                <button className="btn btn-ghost" onClick={() => editor.view.dispatch(resolveChange(editor.state, ch, false))}>
                  <X size={14} /> Rechazar
                </button>
              </footer>
            </article>
          ))}
          <hr className="de-hr" />
          <button className="btn" onClick={onCompare}>
            <FileDiff size={14} /> Comparar con otro documento…
          </button>
        </div>
      )}
    </aside>
  )
}
