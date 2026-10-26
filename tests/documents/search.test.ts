import { describe, expect, it } from 'vitest'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { findMatches, replaceAll, replaceCurrent, searchKey, searchPlugin, setSearch, stepMatch } from '../../src/renderer/src/modules/documents/search'
import { docOf, para, paragraphs, stateOf } from './editor-helpers'

const q = (text: string) => ({ text, caseSensitive: false, wholeWord: false })
const run = (state: EditorState, tr: Transaction | null) => (tr ? state.apply(tr) : state)
const current = (state: EditorState) => searchKey.getState(state)!.current
const selected = (state: EditorState) => state.doc.textBetween(state.selection.from, state.selection.to)

describe('buscar y reemplazar', () => {
  it('«Reemplazar» cambia la actual y pasa a la siguiente sin saltarse ninguna', () => {
    let state = stateOf(docOf(para('gato uno'), para('gato dos'), para('gato tres')), [searchPlugin()])
    state = run(state, setSearch(state, q('gato')))
    state = run(state, stepMatch(state, 1))
    expect(current(state)).toBe(0)
    state = run(state, replaceCurrent(state, 'perro'))
    // La siguiente («gato dos») queda como actual y seleccionada.
    expect(paragraphs(state)).toEqual(['perro uno', 'gato dos', 'gato tres'])
    expect(searchKey.getState(state)!.matches[current(state)]!.from).toBe(state.selection.from)
    state = run(state, replaceCurrent(state, 'perro'))
    expect(paragraphs(state)).toEqual(['perro uno', 'perro dos', 'gato tres'])
    state = run(state, replaceCurrent(state, 'perro'))
    expect(paragraphs(state)).toEqual(['perro uno', 'perro dos', 'perro tres'])
  })

  it('un reemplazo que contiene el texto buscado no se vuelve a reemplazar', () => {
    let state = stateOf(docOf(para('gato y gato')), [searchPlugin()])
    state = run(state, setSearch(state, q('gato')))
    state = run(state, replaceCurrent(state, 'gatos'))
    expect(selected(state)).toBe('gato')
    expect(state.selection.from).toBeGreaterThan(8)
    state = run(state, replaceCurrent(state, 'gatos'))
    expect(paragraphs(state)).toEqual(['gatos y gatos'])
  })

  it('empieza por la coincidencia más cercana al cursor y «Siguiente» la selecciona primero', () => {
    const doc = docOf(para('gato uno'), para('gato dos'), para('gato tres'))
    let state = stateOf(doc, [searchPlugin()])
    const second = findMatches(state.doc, q('gato'))[1]!.from
    state = stateOf(doc, [searchPlugin()], second - 1)
    state = run(state, setSearch(state, q('gato')))
    expect(current(state)).toBe(1)
    state = run(state, stepMatch(state, 1))
    expect(state.selection.from).toBe(second)
    state = run(state, stepMatch(state, 1))
    expect(current(state)).toBe(2)
  })

  it('no encuentra el texto eliminado con el control de cambios', () => {
    const del = { type: 'deletion', attrs: { id: 'd1', author: 'Ana', date: '' } }
    const state = stateOf(docOf({ type: 'paragraph', content: [{ type: 'text', text: 'gato ', marks: [del] }, { type: 'text', text: 'perro gato' }] }), [searchPlugin()])
    const matches = findMatches(state.doc, q('gato'))
    expect(matches).toHaveLength(1)
    expect(state.doc.textBetween(matches[0]!.from, matches[0]!.to)).toBe('gato')
    expect(matches[0]!.from).toBeGreaterThan(6)
  })

  it('«Reemplazar todo» se deshace de una vez y conserva el formato', () => {
    let state = stateOf(docOf(para('gato', [{ type: 'bold' }]), para('otro gato')), [searchPlugin()])
    state = run(state, setSearch(state, q('gato')))
    const r = replaceAll(state, 'perro')!
    expect(r.count).toBe(2)
    state = state.apply(r.tr)
    expect(paragraphs(state)).toEqual(['perro', 'otro perro'])
    expect(state.doc.firstChild!.firstChild!.firstChild!.marks.map((m) => m.type.name)).toContain('bold')
  })
})
