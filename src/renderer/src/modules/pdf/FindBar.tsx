import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { findInItems, type TextItem } from '@core/pdf/text'
import type { PdfEditState, Rect } from '@core/pdf/types'
import type { SearchHit } from './context'
import type { PdfSession } from './session'

/** Rectángulo (espacio de usuario) de una parte de un fragmento de texto. */
function partRect(it: TextItem, start: number, end: number): Rect {
  const len = Math.max(1, it.str.length)
  const x0 = it.x + (it.w * start) / len
  const x1 = it.x + (it.w * end) / len
  return [x0, it.y - it.h * 0.22, x1, it.y + it.h * 0.9]
}

/** Busca en todas las páginas (texto del PDF y texto reconocido por OCR). */
export async function searchDocument(session: PdfSession, state: PdfEditState, query: string): Promise<SearchHit[]> {
  const hits: SearchHit[] = []
  for (const inst of state.pages) {
    const items = [...(await session.textItems(inst))]
    for (const w of state.ocr[inst.id]?.words ?? []) items.push({ str: w.text, x: w.rect[0], y: w.rect[1] + (w.rect[3] - w.rect[1]) * 0.18, w: w.rect[2] - w.rect[0], h: w.rect[3] - w.rect[1] })
    for (const m of findInItems(items, query)) hits.push({ pageId: inst.id, rects: m.parts.map((p) => partRect(items[p.item]!, p.start, p.end)) })
  }
  return hits
}

export function FindBar({
  session,
  state,
  onHits,
  current,
  setCurrent,
  onClose
}: {
  session: PdfSession
  state: PdfEditState
  onHits: (hits: SearchHit[]) => void
  current: number
  setCurrent: (i: number) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [count, setCount] = useState<number | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const seq = useRef(0)
  useEffect(() => input.current?.focus(), [])

  useEffect(() => {
    const id = ++seq.current
    if (!query.trim()) {
      onHits([])
      setCount(null)
      return
    }
    const t = window.setTimeout(async () => {
      const hits = await searchDocument(session, state, query)
      if (id !== seq.current) return
      onHits(hits)
      setCount(hits.length)
      setCurrent(hits.length ? 0 : -1)
    }, 180)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, session, state.pages, state.ocr])

  const step = (d: 1 | -1) => {
    if (!count) return
    setCurrent((current + d + count) % count)
  }

  return (
    <div className="pe-findbar" role="search">
      <input
        ref={input}
        className="pe-find-input"
        aria-label="Buscar en el documento"
        placeholder="Buscar en el documento"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            step(e.shiftKey ? -1 : 1)
          }
          if (e.key === 'Escape') {
            e.preventDefault()
            onClose()
          }
        }}
      />
      <span className="pe-find-count" aria-live="polite">
        {count === null ? '' : count === 0 ? 'Sin resultados' : `${current + 1} de ${count}`}
      </span>
      <button type="button" className="tb-btn" onClick={() => step(-1)} disabled={!count} aria-label="Resultado anterior" title="Anterior (Mayús Intro)">
        <ChevronUp size={15} />
      </button>
      <button type="button" className="tb-btn" onClick={() => step(1)} disabled={!count} aria-label="Resultado siguiente" title="Siguiente (Intro)">
        <ChevronDown size={15} />
      </button>
      <button type="button" className="tb-btn" onClick={onClose} aria-label="Cerrar la búsqueda" title="Cerrar (Esc)">
        <X size={15} />
      </button>
    </div>
  )
}
