import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, X } from 'lucide-react'
import type { EditState, Move, Popup } from './types'

/** Cuadro de nombres (ir a una celda, un nombre o una tabla) y barra de fórmulas. */
export function FormulaBar(p: {
  nameBox: string
  onNavigate(text: string): boolean
  names: string[]
  content: string
  editing: EditState | null
  isFormula: boolean
  valueHint: string | null
  onStart(text: string, caret: number): void
  onChange(text: string, caret: number): void
  onCommit(move: Move, ctrl: boolean, key?: 'enter' | 'tab'): void
  onCancel(): void
  onKey(e: React.KeyboardEvent<HTMLTextAreaElement>): boolean
  popup: Popup | null
  onPopupPick(i: number): void
  onInsertFunction(): void
}) {
  const [name, setName] = useState(p.nameBox)
  const [nameError, setNameError] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const bar = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (document.activeElement !== nameRef.current) setName(p.nameBox)
  }, [p.nameBox])

  const ed = p.editing
  const barEditing = ed?.source === 'bar'

  useLayoutEffect(() => {
    if (!ed || ed.source !== 'bar' || !bar.current) return
    bar.current.setSelectionRange(ed.caret, ed.caret)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ed?.caretSeq])

  const multiline = (ed ? ed.text : p.content).includes('\n')

  return (
    <div className="ss-fbar">
      <form
        className="ss-namebox"
        onSubmit={(e) => {
          e.preventDefault()
          const ok = p.onNavigate(name)
          setNameError(!ok)
          if (!ok) nameRef.current?.select()
          else if (/^[a-z]{1,3}\d+(:[a-z]{1,3}\d+)?$/i.test(name.trim())) setName(name.trim().toUpperCase())
        }}
      >
        <input
          ref={nameRef}
          className={`field${nameError ? ' is-invalid' : ''}`}
          aria-label="Cuadro de nombres"
          title="Escribe una celda (B12), un rango (A1:C5), un nombre o una tabla y pulsa Intro"
          list="ss-names"
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setNameError(false)
          }}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => setName(p.nameBox)}
          onKeyDown={(e) => e.key === 'Escape' && (setName(p.nameBox), (e.currentTarget as HTMLInputElement).blur())}
        />
        <datalist id="ss-names">
          {p.names.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
      </form>
      <div className="ss-fbar-actions">
        {ed && (
          <>
            <button className="icon-btn" aria-label="Cancelar" title="Cancelar (Esc)" onMouseDown={(e) => e.preventDefault()} onClick={p.onCancel}>
              <X size={15} />
            </button>
            <button className="icon-btn" aria-label="Introducir" title="Introducir (Intro)" onMouseDown={(e) => e.preventDefault()} onClick={() => p.onCommit('none', false)}>
              <Check size={15} />
            </button>
          </>
        )}
        <button className="ss-fx" aria-label="Insertar función" title="Insertar función" onMouseDown={(e) => e.preventDefault()} onClick={p.onInsertFunction}>
          <i>fx</i>
        </button>
      </div>
      <div className="ss-fbar-input">
        <textarea
          ref={bar}
          className={`ss-formula${multiline ? ' is-multi' : ''}`}
          aria-label="Barra de fórmulas"
          spellCheck={false}
          rows={1}
          value={ed ? ed.text : p.content}
          onFocus={(e) => {
            if (!ed) p.onStart(p.content, e.currentTarget.selectionStart || p.content.length)
            else if (ed.source === 'cell') p.onStart(ed.text, ed.caret)
          }}
          onChange={(e) => {
            if (!ed) p.onStart(e.target.value, e.target.selectionStart)
            else p.onChange(e.target.value, e.target.selectionStart)
          }}
          onSelect={(e) => barEditing && p.onChange(ed!.text, e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            if (!ed) return
            if (p.onKey(e)) return
            if (e.key === 'Enter' && !e.altKey) {
              e.preventDefault()
              p.onCommit(e.shiftKey ? 'up' : 'down', e.ctrlKey, 'enter')
            } else if (e.key === 'Enter' && e.altKey) {
              e.preventDefault()
              const el = e.currentTarget
              const s = el.selectionStart
              p.onChange(ed.text.slice(0, s) + '\n' + ed.text.slice(el.selectionEnd), s + 1)
              requestAnimationFrame(() => el.setSelectionRange(s + 1, s + 1))
            } else if (e.key === 'Tab') {
              e.preventDefault()
              p.onCommit(e.shiftKey ? 'left' : 'right', false, 'tab')
            } else if (e.key === 'Escape') {
              e.preventDefault()
              p.onCancel()
            }
          }}
        />
        {p.popup && barEditing && (p.popup.items.length > 0 || p.popup.hint) && (
          <div className="sg-popup ss-fbar-popup">
            {p.popup.hint && (
              <div className="sg-hint">
                <strong>{p.popup.hint.name}</strong>(
                {p.popup.hint.args.map((a, i) => (
                  <span key={i} className={i === p.popup!.hint!.arg ? 'is-current' : ''}>
                    {i ? '; ' : ''}
                    {a}
                  </span>
                ))}
                )<div className="sg-hint-desc">{p.popup.hint.desc}</div>
              </div>
            )}
            {p.popup.items.length > 0 && (
              <ul role="listbox" aria-label="Funciones">
                {p.popup.items.map((it, i) => (
                  <li
                    key={it}
                    role="option"
                    aria-selected={i === p.popup!.index}
                    onMouseDown={(e) => {
                      e.preventDefault()
                      p.onPopupPick(i)
                    }}
                  >
                    {it}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
