import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

/** Buscar y reemplazar con resaltado de coincidencias. */

export interface SearchQuery {
  text: string
  caseSensitive: boolean
  wholeWord: boolean
}

export interface Match {
  from: number
  to: number
}

interface SearchState {
  query: SearchQuery
  matches: Match[]
  current: number
  deco: DecorationSet
}

export const searchKey = new PluginKey<SearchState>('astra-search')

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Coincidencias dentro de cada bloque de texto (no cruzan párrafos). El texto eliminado con el
 * control de cambios no cuenta: ya no forma parte del documento y reemplazarlo no tiene sentido.
 */
export function findMatches(doc: PMNode, q: SearchQuery): Match[] {
  if (!q.text) return []
  const flags = q.caseSensitive ? 'gu' : 'giu'
  const body = escapeRe(q.text)
  const re = new RegExp(q.wholeWord ? `(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])` : body, flags)
  const out: Match[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    // Texto del bloque con un mapa de desplazamientos a posiciones del documento.
    let text = ''
    const map: number[] = []
    node.forEach((child, offset) => {
      if (child.isText) {
        if (child.marks.some((m) => m.type.name === 'deletion')) return
        for (let i = 0; i < child.text!.length; i++) {
          text += child.text![i]
          map.push(pos + 1 + offset + i)
        }
      } else {
        text += '￼'
        map.push(pos + 1 + offset)
      }
    })
    for (const m of text.matchAll(re)) {
      if (!m[0]) continue
      const start = map[m.index!]!
      const end = map[m.index! + m[0].length - 1]! + 1
      out.push({ from: start, to: end })
    }
    return false
  })
  return out
}

function build(doc: PMNode, query: SearchQuery, current: number): SearchState {
  const matches = findMatches(doc, query)
  const cur = matches.length ? Math.min(Math.max(0, current), matches.length - 1) : -1
  const deco = DecorationSet.create(
    doc,
    matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === cur ? 'de-match de-match-current' : 'de-match' }))
  )
  return { query, matches, current: cur, deco }
}

const EMPTY_QUERY: SearchQuery = { text: '', caseSensitive: false, wholeWord: false }

/** Plugin de ProseMirror con el estado de la búsqueda (separado para poder probarlo sin editor). */
export function searchPlugin(): Plugin<SearchState> {
  return new Plugin<SearchState>({
    key: searchKey,
    state: {
      init: (_c, state) => build(state.doc, EMPTY_QUERY, 0),
      apply(tr, value, _old, state) {
        const meta = tr.getMeta(searchKey) as Partial<SearchState> | undefined
        if (meta) return build(state.doc, meta.query ?? value.query, meta.current ?? value.current)
        if (tr.docChanged && value.query.text) return build(state.doc, value.query, value.current)
        return value
      }
    },
    props: { decorations: (state) => searchKey.getState(state)?.deco }
  })
}

export const Search = Extension.create({
  name: 'search',
  addProseMirrorPlugins() {
    return [searchPlugin()]
  }
})

/** Índice de la primera coincidencia que empieza en `pos` o después (si no hay, la primera). */
function firstFrom(matches: Match[], pos: number): number {
  const i = matches.findIndex((m) => m.from >= pos)
  return i < 0 ? 0 : i
}

/**
 * Cambia la búsqueda. Si no se indica cuál, la coincidencia actual es la primera desde el cursor
 * (como en Word), no la primera del documento.
 */
export function setSearch(state: EditorState, query: SearchQuery, current?: number): Transaction {
  const at = current ?? firstFrom(findMatches(state.doc, query), state.selection.from)
  return state.tr.setMeta(searchKey, { query, current: at }).setMeta('addToHistory', false)
}

const isSelected = (state: EditorState, m: Match) => state.selection.from === m.from && state.selection.to === m.to

/**
 * Va a la coincidencia siguiente (dir 1) o anterior (dir -1) y la selecciona. Si la actual aún no
 * está seleccionada (se acaba de escribir la búsqueda), «siguiente» la selecciona sin saltarla.
 */
export function stepMatch(state: EditorState, dir: 1 | -1): Transaction | null {
  const s = searchKey.getState(state)
  if (!s || !s.matches.length) return null
  const n = s.matches.length
  const cur = s.current < 0 ? 0 : s.current
  const next = isSelected(state, s.matches[cur]!) ? (cur + dir + n) % n : dir > 0 ? cur : (cur - 1 + n) % n
  const m = s.matches[next]!
  return state.tr
    .setMeta(searchKey, { query: s.query, current: next })
    .setMeta('addToHistory', false)
    .setSelection(TextSelection.create(state.doc, m.from, m.to))
    .scrollIntoView()
}

/** Marcas del texto que se reemplaza (sin la de eliminado: el texto nuevo no está borrado). */
function replacementMarks(state: EditorState, m: Match) {
  return state.doc
    .resolve(m.from + 1)
    .marks()
    .filter((mark) => mark.type.name !== 'deletion')
}

/**
 * Reemplaza la coincidencia actual y selecciona la siguiente (la que queda después del texto nuevo;
 * antes se saltaba una porque la actual pasaba a ser la siguiente y además se avanzaba).
 */
export function replaceCurrent(state: EditorState, replacement: string): Transaction | null {
  const s = searchKey.getState(state)
  if (!s || s.current < 0) return null
  const m = s.matches[s.current]!
  const tr = state.tr
  if (replacement) tr.replaceWith(m.from, m.to, state.schema.text(replacement, replacementMarks(state, m)))
  else tr.delete(m.from, m.to)
  return selectNextAfter(tr, s.query, tr.mapping.map(m.to))
}

/** Tras un cambio, deja como actual (y seleccionada) la primera coincidencia desde `pos`. */
export function selectNextAfter(tr: Transaction, query: SearchQuery, pos: number): Transaction {
  const matches = findMatches(tr.doc, query)
  const next = firstFrom(matches, pos)
  tr.setMeta(searchKey, { query, current: next })
  const m = matches[next]
  if (m) tr.setSelection(TextSelection.create(tr.doc, m.from, m.to)).scrollIntoView()
  return tr
}

export function replaceAll(state: EditorState, replacement: string): { tr: Transaction; count: number } | null {
  const s = searchKey.getState(state)
  if (!s || !s.matches.length) return null
  const tr = state.tr
  for (const m of [...s.matches].reverse()) {
    if (replacement) tr.replaceWith(m.from, m.to, state.schema.text(replacement, replacementMarks(state, m)))
    else tr.delete(m.from, m.to)
  }
  return { tr: tr.setMeta(searchKey, { query: s.query, current: 0 }), count: s.matches.length }
}
