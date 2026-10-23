import type { Rect } from '@core/sheets/address'

export interface Selection {
  ranges: Rect[]
  active: { r: number; c: number }
}

export interface EditState {
  r: number
  c: number
  text: string
  /** enter: al escribir sobre la celda (las flechas confirman); edit: F2 o doble clic (las flechas mueven el cursor). */
  mode: 'enter' | 'edit'
  /** Dónde se está escribiendo. */
  source: 'cell' | 'bar'
  caret: number
  /** Cambia cuando el controlador quiere colocar el cursor (tras insertar una referencia). */
  caretSeq: number
  /** Tramo del texto que ocupa la referencia que se está eligiendo con el ratón. */
  pick: { start: number; end: number } | null
}

export type Move = 'down' | 'up' | 'right' | 'left' | 'none'

export interface Popup {
  items: string[]
  index: number
  hint: { name: string; args: string[]; arg: number; desc: string } | null
}
