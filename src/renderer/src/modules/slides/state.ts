import { useCallback, useMemo, useReducer } from 'react'
import type { Presentation, Slide, SlideElement } from '@core/slides/model'

/**
 * Estado del editor de presentaciones: la presentación (inmutable), el historial para deshacer y
 * rehacer, la diapositiva actual y la selección de elementos.
 *
 * Cada cambio confirma una presentación nueva. Los cambios con la misma `key` seguidos (escribir
 * en un cuadro, mover con flechas) se agrupan en un solo paso de deshacer.
 */

interface Snapshot {
  pres: Presentation
  slideId: string | null
  sel: string[]
}

export interface DeckState {
  pres: Presentation
  past: Snapshot[]
  future: Snapshot[]
  slideId: string | null
  sel: string[]
  lastKey: string | null
  /** Número de cambios (para saber si hay algo sin guardar). */
  version: number
}

type Action =
  | { type: 'commit'; fn: (p: Presentation) => Presentation; key?: string; sel?: string[]; slideId?: string; amend?: boolean }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'select'; ids: string[] }
  | { type: 'slide'; id: string; sel?: string[] }
  | { type: 'breakKey' }

const LIMIT = 150

function fixSlide(p: Presentation, id: string | null, fallbackIndex = 0): string | null {
  if (id && p.slides.some((s) => s.id === id)) return id
  return p.slides[Math.min(Math.max(0, fallbackIndex), p.slides.length - 1)]?.id ?? null
}

function fixSel(p: Presentation, slideId: string | null, sel: string[]): string[] {
  const s = p.slides.find((x) => x.id === slideId)
  if (!s) return []
  const ids = new Set(s.elements.map((e) => e.id))
  return sel.filter((id) => ids.has(id))
}

function reducer(st: DeckState, a: Action): DeckState {
  switch (a.type) {
    case 'commit': {
      const next = a.fn(st.pres)
      if (next === st.pres && !a.sel && !a.slideId) return st
      const index = st.pres.slides.findIndex((s) => s.id === st.slideId)
      const slideId = fixSlide(next, a.slideId ?? st.slideId, index)
      // `amend`: completa el último cambio (p. ej. el alto de un cuadro que crece con el texto) sin crear otro paso.
      if (a.amend) {
        if (next === st.pres) return st
        return { ...st, pres: next, slideId: fixSlide(next, st.slideId, index), sel: fixSel(next, st.slideId, st.sel), version: st.version + 1 }
      }
      const coalesce = !!a.key && a.key === st.lastKey
      const past = next === st.pres || coalesce ? st.past : [...st.past, { pres: st.pres, slideId: st.slideId, sel: st.sel }].slice(-LIMIT)
      return {
        pres: next,
        past,
        future: next === st.pres ? st.future : [],
        slideId,
        sel: fixSel(next, slideId, a.sel ?? st.sel),
        lastKey: a.key ?? null,
        version: next === st.pres ? st.version : st.version + 1
      }
    }
    case 'undo': {
      const prev = st.past[st.past.length - 1]
      if (!prev) return st
      const slideId = fixSlide(prev.pres, prev.slideId)
      return {
        pres: prev.pres,
        past: st.past.slice(0, -1),
        future: [{ pres: st.pres, slideId: st.slideId, sel: st.sel }, ...st.future],
        slideId,
        sel: fixSel(prev.pres, slideId, prev.sel),
        lastKey: null,
        version: st.version + 1
      }
    }
    case 'redo': {
      const next = st.future[0]
      if (!next) return st
      const slideId = fixSlide(next.pres, next.slideId)
      return {
        pres: next.pres,
        past: [...st.past, { pres: st.pres, slideId: st.slideId, sel: st.sel }],
        future: st.future.slice(1),
        slideId,
        sel: fixSel(next.pres, slideId, next.sel),
        lastKey: null,
        version: st.version + 1
      }
    }
    case 'select':
      return { ...st, sel: fixSel(st.pres, st.slideId, a.ids), lastKey: null }
    case 'slide':
      return st.slideId === a.id && !a.sel ? st : { ...st, slideId: fixSlide(st.pres, a.id), sel: a.sel ?? [], lastKey: null }
    case 'breakKey':
      return st.lastKey ? { ...st, lastKey: null } : st
  }
}

export function useDeck(initial: Presentation) {
  const [st, dispatch] = useReducer(reducer, initial, (p): DeckState => ({
    pres: p,
    past: [],
    future: [],
    slideId: p.slides[0]?.id ?? null,
    sel: [],
    lastKey: null,
    version: 0
  }))
  const actions = useMemo(
    () => ({
      commit: (fn: (p: Presentation) => Presentation, opts: { key?: string; sel?: string[]; slideId?: string; amend?: boolean } = {}) => dispatch({ type: 'commit', fn, ...opts }),
      undo: () => dispatch({ type: 'undo' }),
      redo: () => dispatch({ type: 'redo' }),
      select: (ids: string[]) => dispatch({ type: 'select', ids }),
      goTo: (id: string, sel?: string[]) => dispatch({ type: 'slide', id, sel }),
      breakKey: () => dispatch({ type: 'breakKey' })
    }),
    []
  )
  const slide: Slide | undefined = st.pres.slides.find((s) => s.id === st.slideId)
  const selected: SlideElement[] = useMemo(() => (slide ? slide.elements.filter((e) => st.sel.includes(e.id)) : []), [slide, st.sel])
  /** Cambia la diapositiva actual con una función. */
  const updateSlide = useCallback(
    (fn: (s: Slide) => Slide, opts: { key?: string; sel?: string[] } = {}) => {
      const id = st.slideId
      if (!id) return
      actions.commit((p) => ({ ...p, slides: p.slides.map((s) => (s.id === id ? fn(s) : s)) }), opts)
    },
    [actions, st.slideId]
  )
  return { st, actions, slide, selected, updateSlide }
}

export type Deck = ReturnType<typeof useDeck>
