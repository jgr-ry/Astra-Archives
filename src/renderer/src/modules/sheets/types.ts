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
  /**
   * Referencia que se está eligiendo con el ratón o con las flechas: tramo del texto que ocupa y,
   * si se eligió con las flechas, la celda fija y la que se mueve (para seguir moviéndola).
   */
  pick: { start: number; end: number; anchor?: { r: number; c: number }; cursor?: { r: number; c: number } } | null
}

export type Move = 'down' | 'up' | 'right' | 'left' | 'none'

export interface Popup {
  items: string[]
  index: number
  hint: { name: string; args: string[]; arg: number; desc: string } | null
}
