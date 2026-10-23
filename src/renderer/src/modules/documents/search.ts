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

/** Coincidencias dentro de cada bloque de texto (no cruzan párrafos). */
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

export const Search = Extension.create({
  name: 'search',
  addProseMirrorPlugins() {
    return [
      new Plugin<SearchState>({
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
    ]
  }
})

export function setSearch(state: EditorState, query: SearchQuery, current = 0): Transaction {
  return state.tr.setMeta(searchKey, { query, current }).setMeta('addToHistory', false)
}

/** Va a la coincidencia siguiente (dir 1) o anterior (dir -1) y la selecciona. */
export function stepMatch(state: EditorState, dir: 1 | -1): Transaction | null {
  const s = searchKey.getState(state)
  if (!s || !s.matches.length) return null
  const n = s.matches.length
  const next = s.current < 0 ? 0 : (s.current + dir + n) % n
  const m = s.matches[next]!
  return state.tr
    .setMeta(searchKey, { query: s.query, current: next })
    .setMeta('addToHistory', false)
    .setSelection(TextSelection.create(state.doc, m.from, m.to))
    .scrollIntoView()
}

export function replaceCurrent(state: EditorState, replacement: string): Transaction | null {
  const s = searchKey.getState(state)
  if (!s || s.current < 0) return null
  const m = s.matches[s.current]!
  const marks = state.doc.resolve(m.from + 1).marks()
  const tr = state.tr
  if (replacement) tr.replaceWith(m.from, m.to, state.schema.text(replacement, marks))
  else tr.delete(m.from, m.to)
  return tr.setMeta(searchKey, { query: s.query, current: s.current })
}

export function replaceAll(state: EditorState, replacement: string): { tr: Transaction; count: number } | null {
  const s = searchKey.getState(state)
  if (!s || !s.matches.length) return null
  const tr = state.tr
  for (const m of [...s.matches].reverse()) {
    const marks = state.doc.resolve(m.from + 1).marks()
    if (replacement) tr.replaceWith(m.from, m.to, state.schema.text(replacement, marks))
    else tr.delete(m.from, m.to)
  }
  return { tr: tr.setMeta(searchKey, { query: s.query, current: 0 }), count: s.matches.length }
}
