import { describe, expect, it } from 'vitest'
import { deleteSelection, joinBackward, joinForward, splitBlock } from '@tiptap/pm/commands'
import { TextSelection, type Command, type EditorState, type Transaction } from '@tiptap/pm/state'
import { listChanges, resolveAll, trackTransaction } from '../../src/renderer/src/modules/documents/trackChanges'
import { docOf, marked, para, paragraphs, stateOf } from './editor-helpers'

/** Documento con el control de cambios activado y el cursor (o la selección) donde se indique. */
function tracked(texts: string[], from: number, to = from): EditorState {
  const doc = docOf(...texts.map((t) => para(t)))
  doc.attrs = { ...doc.attrs, trackChanges: true }
  const s = stateOf(doc)
  return s.apply(s.tr.setSelection(TextSelection.create(s.doc, from, to)))
}

/** Aplica una orden como lo haría el editor con el control de cambios activado. */
function exec(state: EditorState, cmd: Command | ((s: EditorState) => Transaction), author = 'Ana'): EditorState {
  let tr: Transaction | null = null
  if (cmd.length >= 2) (cmd as Command)(state, (t) => (tr = t))
  else tr = (cmd as (s: EditorState) => Transaction)(state)
  if (!tr) throw new Error('la orden no hizo nada')
  return state.apply(trackTransaction(tr, state, author) ?? tr)
}
const type = (text: string) => (s: EditorState) => s.tr.insertText(text)

// Posiciones: el párrafo 1 empieza en 2; «Primero.» ocupa 2..10; el párrafo 2 empieza en 12.
describe('control de cambios', () => {
  it('Retroceso al principio de un párrafo une los párrafos sin duplicar ni marcar texto', () => {
    const s = exec(tracked(['Primero.', 'Segundo.', 'Tercero.'], 12), joinBackward)
    expect(paragraphs(s)).toEqual(['Primero.Segundo.', 'Tercero.'])
    expect(listChanges(s.doc)).toHaveLength(0)
    expect(s.selection.from).toBe(10)
  })

  it('Suprimir al final de un párrafo y Intro tampoco crean revisiones', () => {
    let s = exec(tracked(['Primero.', 'Segundo.'], 10), joinForward)
    expect(paragraphs(s)).toEqual(['Primero.Segundo.'])
    s = exec(s, splitBlock)
    expect(paragraphs(s)).toEqual(['Primero.', 'Segundo.'])
    expect(listChanges(s.doc)).toHaveLength(0)
  })

  it('borrar una selección de varios párrafos marca el texto y no parte ni mezcla párrafos', () => {
    // Desde «Pri|mero.» hasta «Segun|do.»
    const s = exec(tracked(['Primero.', 'Segundo.', 'Tercero.'], 5, 17), deleteSelection)
    expect(marked(s)).toEqual(['Pri[-mero.-]', '[-Segun-]do.', 'Tercero.'])
    // Rechazar todo deja el documento como estaba.
    const back = s.apply(resolveAll(s, false))
    expect(paragraphs(back)).toEqual(['Primero.', 'Segundo.', 'Tercero.'])
    const accepted = s.apply(resolveAll(s, true))
    expect(paragraphs(accepted)).toEqual(['Pri', 'do.', 'Tercero.'])
  })

  it('escribir encima de una selección de varios párrafos marca lo borrado y lo nuevo', () => {
    const s = exec(tracked(['Primero.', 'Segundo.'], 5, 17), type('X'))
    expect(marked(s)).toEqual(['Pri[-mero.-]', '[-Segun-][+X+]do.'])
  })

  it('lo escrito letra a letra forma un solo cambio, y también lo borrado', () => {
    // «Hola.» ocupa 2..7.
    let s = tracked(['Hola.'], 7)
    for (const ch of ' mundo') s = exec(s, type(ch))
    const ins = listChanges(s.doc)
    expect(ins).toHaveLength(1)
    expect(ins[0]!.text).toBe(' mundo')
    const ids = new Set<unknown>()
    s.doc.descendants((n) => {
      n.marks.forEach((m) => m.type.name === 'insertion' && ids.add(m.attrs['id']))
      return true
    })
    expect(ids.size).toBe(1)
    // Borrar dos letras del texto original con Retroceso: un solo cambio de eliminación, y solo
    // de esas dos letras.
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, 7)))
    s = exec(s, (st: EditorState) => st.tr.delete(6, 7))
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, 6)))
    s = exec(s, (st: EditorState) => st.tr.delete(5, 6))
    const del = listChanges(s.doc).filter((c) => c.kind === 'deletion')
    expect(del).toHaveLength(1)
    expect(del[0]!.text).toBe('a.')
  })

  it('borrar lo que uno mismo insertó lo quita de verdad', () => {
    let s = tracked(['Hola.'], 7)
    s = exec(s, type('XY'))
    s = exec(s, (st: EditorState) => st.tr.delete(7, 9))
    expect(paragraphs(s)).toEqual(['Hola.'])
    expect(listChanges(s.doc)).toHaveLength(0)
  })
})
