import { useCallback, useRef, useState } from 'react'
import type { PdfEditState } from '@core/pdf/types'

/**
 * Deshacer y rehacer sobre el estado de edición (inmutable). Los cambios seguidos con la misma
 * clave (escribir en un campo, mover con el teclado) se agrupan en un solo paso.
 */
export interface History {
  state: PdfEditState
  commit(fn: (s: PdfEditState) => PdfEditState, coalesce?: string): void
  undo(): void
  redo(): void
  canUndo: boolean
  canRedo: boolean
}

const LIMIT = 200

export function useHistory(initial: PdfEditState, onChange: () => void): History {
  const [h, setH] = useState({ past: [] as PdfEditState[], present: initial, future: [] as PdfEditState[] })
  const last = useRef<{ key: string; at: number } | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  const commit = useCallback((fn: (s: PdfEditState) => PdfEditState, coalesce?: string) => {
    setH((cur) => {
      const next = fn(cur.present)
      if (next === cur.present) return cur
      const now = Date.now()
      const merge = coalesce && last.current?.key === coalesce && now - last.current.at < 1500
      last.current = coalesce ? { key: coalesce, at: now } : null
      return {
        past: merge ? cur.past : [...cur.past, cur.present].slice(-LIMIT),
        present: next,
        future: []
      }
    })
    onChangeRef.current()
  }, [])

  const undo = useCallback(() => {
    last.current = null
    setH((cur) => {
      const prev = cur.past[cur.past.length - 1]
      if (!prev) return cur
      onChangeRef.current()
      return { past: cur.past.slice(0, -1), present: prev, future: [cur.present, ...cur.future] }
    })
  }, [])

  const redo = useCallback(() => {
    last.current = null
    setH((cur) => {
      const next = cur.future[0]
      if (!next) return cur
      onChangeRef.current()
      return { past: [...cur.past, cur.present], present: next, future: cur.future.slice(1) }
    })
  }, [])

  return { state: h.present, commit, undo, redo, canUndo: h.past.length > 0, canRedo: h.future.length > 0 }
}

export function uid(prefix = 'i'): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
}
