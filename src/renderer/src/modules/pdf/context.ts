import { createContext, useContext } from 'react'
import type { Color, Item, PdfEditState } from '@core/pdf/types'
import type { EditorServices } from '../types'
import type { History } from './history'
import type { PdfSession } from './session'

/** Herramientas de la barra. «select» = seleccionar texto y elementos. */
export type Tool =
  | 'select'
  | 'highlight'
  | 'underline'
  | 'strikeout'
  | 'ink'
  | 'text'
  | 'note'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'redact'
  | 'place'

export const MARKUP_TOOLS: Tool[] = ['highlight', 'underline', 'strikeout']
export const DRAW_TOOLS: Tool[] = ['ink', 'text', 'note', 'rect', 'ellipse', 'line', 'arrow', 'redact', 'place']

export interface ToolStyle {
  color: Color
  width: number
  opacity: number
  size: number
  fill: Color | null
}

/** Imagen o firma pendiente de colocar con la herramienta «place». */
export interface Placing {
  asset: string
  /** ancho / alto */
  aspect: number
  signature: boolean
}

export interface FieldInfo {
  id: string
  name: string
  type: 'text' | 'checkbox' | 'radio' | 'select' | 'list'
  rect: [number, number, number, number]
  value: string | boolean | string[]
  /** Valor de exportación (casillas y botones de opción). */
  exportValue?: string
  options?: { value: string; label: string }[]
  multiline?: boolean
  readOnly?: boolean
  multiSelect?: boolean
  maxLen?: number
}

export interface SearchHit {
  pageId: string
  rects: [number, number, number, number][]
}

export interface EditorCtx {
  session: PdfSession
  history: History
  state: PdfEditState
  commit: History['commit']
  services: EditorServices
  tool: Tool
  setTool(t: Tool): void
  style: ToolStyle
  styles: Record<Tool, ToolStyle>
  placing: Placing | null
  setPlacing(p: Placing | null): void
  selected: { pageId: string; itemId: string } | null
  select(sel: { pageId: string; itemId: string } | null): void
  /** Resaltados de búsqueda y el actual. */
  hits: SearchHit[]
  currentHit: number
  /** Campos de formulario por página (clave: src:index). */
  fields(pageKey: string): Promise<FieldInfo[]>
  readOnly: boolean
}

export const Ctx = createContext<EditorCtx | null>(null)

export function useEditor(): EditorCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('Fuera del editor PDF')
  return c
}

export function pageKey(p: { src: number; index: number }) {
  return `${p.src}:${p.index}`
}

/** Actualiza la lista de elementos de una página. */
export function withItems(s: PdfEditState, pageId: string, fn: (items: Item[]) => Item[]): PdfEditState {
  return { ...s, items: { ...s.items, [pageId]: fn(s.items[pageId] ?? []) } }
}
