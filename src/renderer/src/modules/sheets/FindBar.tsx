import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import type { Book, Tx } from '@core/sheets/book'
import { enToEs } from '@core/sheets/formula/parser'
import { findCells, replaceInCells, type FindHit, type FindOptions } from '@core/sheets/ops'

/** Buscar y reemplazar en la hoja o en todo el libro (Ctrl F / Ctrl H). */
export function FindBar({
  book,
  sid,
  replace: withReplace,
  onClose,
  onGo,
  run,
  toast
}: {
  book: Book
  sid: number
  replace: boolean
  onClose(): void
  onGo(hit: FindHit): void
  run<T>(label: string, fn: (tx: Tx) => T): T | undefined
  toast(tone: 'info' | 'error' | 'success', title: string, detail?: string): void
}) {
  const [text, setText] = useState('')
  const [replacement, setReplacement] = useState('')
  const [showReplace, setShowReplace] = useState(withReplace)
  const [matchCase, setMatchCase] = useState(false)
  const [wholeCell, setWholeCell] = useState(false)
  const [inFormulas, setInFormulas] = useState(false)
  const [scope, setScope] = useState<'sheet' | 'book'>('sheet')
  const [index, setIndex] = useState(-1)
  const [version, setVersion] = useState(book.version)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])
  useEffect(() => setShowReplace((v) => v || withReplace), [withReplace])
  useEffect(() => book.subscribe(() => setVersion(book.version)), [book])

  const opts: FindOptions = { text, matchCase, wholeCell, inFormulas, sid: scope === 'sheet' ? sid : undefined }
  const hits = useMemo(
    () => (text ? findCells(book.wb, opts, (f) => enToEs(f)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [text, matchCase, wholeCell, inFormulas, scope, sid, version]
  )
  useEffect(() => setIndex(-1), [text, matchCase, wholeCell, inFormulas, scope])

  const step = (dir: 1 | -1) => {
    if (!hits.length) return
    const i = (index + dir + hits.length) % hits.length
    setIndex(i)
    onGo(hits[i]!)
    requestAnimationFrame(() => input.current?.focus())
  }

  return (
    <div className="ss-find" role="search" aria-label="Buscar en el libro">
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
            } else if (e.key === 'Escape') onClose()
          }}
        />
        <span className="de-find-count" aria-live="polite">
          {text ? (hits.length ? `${index >= 0 ? index + 1 : 0} de ${hits.length}` : 'Sin resultados') : ''}
        </span>
        <button className="icon-btn" aria-label="Anterior" onClick={() => step(-1)} disabled={!hits.length}>
          <ChevronUp size={15} />
        </button>
        <button className="icon-btn" aria-label="Siguiente" onClick={() => step(1)} disabled={!hits.length}>
          <ChevronDown size={15} />
        </button>
        <button className="icon-btn" aria-label="Cerrar búsqueda" onClick={onClose}>
          <X size={15} />
        </button>
      </div>
      <div className="de-find-opts">
        <label>
          <input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> Mayúsculas
        </label>
        <label>
          <input type="checkbox" checked={wholeCell} onChange={(e) => setWholeCell(e.target.checked)} /> Celda completa
        </label>
        <label>
          <input type="checkbox" checked={inFormulas} onChange={(e) => setInFormulas(e.target.checked)} /> En fórmulas
        </label>
        <select className="tb-select" aria-label="Dónde buscar" value={scope} onChange={(e) => setScope(e.target.value as 'sheet' | 'book')}>
          <option value="sheet">En esta hoja</option>
          <option value="book">En todo el libro</option>
        </select>
        {!showReplace && (
          <button className="btn btn-ghost" onClick={() => setShowReplace(true)}>
            Reemplazar…
          </button>
        )}
      </div>
      {showReplace && (
        <div className="de-find-row">
          <input className="field" placeholder="Reemplazar por" aria-label="Reemplazar por" value={replacement} onChange={(e) => setReplacement(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && onClose()} />
          <button
            className="btn"
            disabled={index < 0 || !hits[index]}
            onClick={() => {
              const h = hits[index]
              if (!h) return
              const n = run('Reemplazar', (tx) => replaceInCells(tx, [h], opts, replacement)) ?? 0
              if (!n) toast('info', 'Esa celda no se puede reemplazar', 'Las fórmulas no se modifican al reemplazar.')
              step(1)
            }}
          >
            Reemplazar
          </button>
          <button
            className="btn"
            disabled={!hits.length}
            onClick={() => {
              const n = run('Reemplazar todo', (tx) => replaceInCells(tx, hits, opts, replacement)) ?? 0
              const skipped = hits.length - n
              toast(n ? 'success' : 'info', `${n} ${n === 1 ? 'reemplazo' : 'reemplazos'}`, skipped ? `${skipped} celdas con fórmulas no se han cambiado.` : undefined)
            }}
          >
            Reemplazar todo
          </button>
        </div>
      )}
    </div>
  )
}
