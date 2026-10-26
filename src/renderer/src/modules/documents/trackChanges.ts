import { Extension } from '@tiptap/core'
import { Fragment, Slice, type Mark, type Node as PMNode, type Schema } from '@tiptap/pm/model'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Mapping, ReplaceStep } from '@tiptap/pm/transform'

/**
 * Control de cambios.
 *
 * Con el control activado (atributo `trackChanges` del documento), cada transacción del usuario se
 * reescribe antes de aplicarse: el texto borrado no desaparece, se marca como eliminado; el texto
 * nuevo se marca como insertado. Si el autor borra algo que él mismo había insertado, se elimina
 * de verdad (como en Word). Partir y unir párrafos y los cambios de formato no se registran como
 * revisión: se aplican tal cual.
 */

export const TRACK_META = 'astraTrackChanges'

export function trackingEnabled(state: EditorState): boolean {
  return state.doc.attrs['trackChanges'] === true
}

function changeId() {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

function hasOwnInsertion(node: PMNode, author: string) {
  return node.marks.some((m) => m.type.name === 'insertion' && m.attrs['author'] === author)
}

/** Marca el texto como insertado sin tocar el resto de marcas. */
function markInserted(fragment: Fragment, mark: Mark): Fragment {
  const out: PMNode[] = []
  fragment.forEach((child) => {
    if (child.isText) out.push(child.mark(mark.addToSet(child.marks.filter((m) => m.type.name !== 'deletion'))))
    else if (child.isInline) out.push(child.mark(mark.addToSet(child.marks)))
    else out.push(child.copy(markInserted(child.content, mark)))
  })
  return Fragment.fromArray(out)
}

/** Texto de un fragmento sin separar bloques (para saber si un paso solo cambia la estructura). */
function flatText(fragment: Fragment): string {
  let text = ''
  fragment.forEach((child) => {
    if (child.isText) text += child.text
    else if (child.isLeaf) text += child.isInline ? '\ufffc' : ''
    else text += flatText(child.content)
  })
  return text
}

/**
 * Marca de revisión del mismo autor junto a `pos` (a la izquierda o a la derecha), para continuarla:
 * al escribir o borrar letra a letra se forma un solo cambio, no uno por pulsación.
 */
function adjacentMark(doc: PMNode, pos: number, type: string, author: string): Mark | null {
  const $pos = doc.resolve(pos)
  for (const node of [$pos.nodeBefore, $pos.nodeAfter]) {
    const m = node?.marks.find((x) => x.type.name === type && x.attrs['author'] === author)
    if (m) return m
  }
  return null
}

/**
 * Reescribe una transacción del usuario como revisión. Devuelve null si no se puede (pasos que no
 * son de reemplazo, p. ej. cambios de formato): entonces se aplica tal cual.
 */
export function trackTransaction(tr: Transaction, state: EditorState, author: string): Transaction | null {
  const schema: Schema = state.schema
  const insType = schema.marks['insertion']
  const delType = schema.marks['deletion']
  if (!insType || !delType) return null
  // Solo se reescriben transacciones formadas por pasos de reemplazo sencillos.
  if (!tr.steps.every((s) => s instanceof ReplaceStep)) return null

  const now = new Date().toISOString()
  const out = state.tr
  let cursor: number | null = null
  /** Todos los pasos se han aplicado tal cual: vale la selección de la transacción original. */
  let asIs = true
  const oldSel = state.selection

  ;(tr.steps as ReplaceStep[]).forEach((raw, index) => {
    const step = raw as unknown as { from: number; to: number; slice: Slice; structure: boolean }
    const slice = step.slice
    // Posiciones del paso llevadas al documento original (antes de la transacción). Ojo:
    // `tr.mapping.slice(0, index).invert()` invierte TODOS los pasos (también este), y el texto
    // marcado como eliminado era el doble del borrado; se invierten solo los pasos anteriores.
    const back = new Mapping(tr.mapping.maps.slice(0, index)).invert()
    const rf = back.map(step.from, -1)
    const rt = back.map(step.to, 1)
    const from = out.mapping.map(rf, -1)
    const to = out.mapping.map(rt, 1)
    const structural = slice.openStart > 0 || slice.openEnd > 0 || slice.content.firstChild?.isBlock === true

    // 0) El texto es el mismo antes y después: solo cambia la estructura (Intro, Retroceso al
    //    principio de un párrafo, Suprimir al final, salto de página) o el formato. Se aplica sin
    //    marcar nada. Antes se marcaba como eliminado y se volvía a insertar en otro sitio, y el
    //    texto aparecía duplicado o metido en el párrafo siguiente.
    if (flatText(out.doc.slice(from, to).content) === flatText(slice.content)) {
      out.replace(from, to, slice)
      cursor = out.mapping.map(rt, 1)
      return
    }
    asIs = false

    // 1) Borrado: marcar como eliminado (salvo lo insertado por el mismo autor, que se borra).
    //    Los límites de párrafo se conservan: el texto eliminado sigue en su sitio.
    if (to > from) {
      const own: [number, number][] = []
      out.doc.nodesBetween(from, to, (node, pos) => {
        if (node.isInline && hasOwnInsertion(node, author)) own.push([Math.max(pos, from), Math.min(pos + node.nodeSize, to)])
        return true
      })
      const mark = adjacentMark(out.doc, to, 'deletion', author) ?? adjacentMark(out.doc, from, 'deletion', author) ?? delType.create({ id: changeId(), author, date: now })
      out.addMark(from, to, mark)
      // Lo que ya estaba insertado por el autor no se marca, se quita.
      for (const [a, b] of own.reverse()) {
        out.removeMark(a, b, delType)
        out.delete(a, b)
      }
    }

    // 2) Inserción después del texto marcado como eliminado. Si el contenido nuevo no tiene texto
    //    (la estructura que une los párrafos al borrar entre varios), no se inserta nada.
    const hasText = slice.size > 0 && flatText(slice.content).length > 0
    if (hasText || (slice.size > 0 && to === from)) {
      const at = out.mapping.map(rt, 1)
      const mark = adjacentMark(out.doc, at, 'insertion', author) ?? insType.create({ id: changeId(), author, date: now })
      if (!structural) {
        out.insert(at, markInserted(slice.content, mark))
        cursor = at + slice.size
      } else {
        // Pegados con varios párrafos o divisiones: se aplican con marcas de inserción en el texto.
        const marked = new Slice(markInserted(slice.content, mark), slice.openStart, slice.openEnd)
        out.replace(at, at, marked)
        cursor = out.mapping.map(rt, 1)
      }
    } else if (to > from) {
      // Retroceso: el cursor queda al principio; Suprimir: al final.
      const backspace = oldSel.empty && oldSel.from === rt
      cursor = backspace ? out.mapping.map(rf, -1) : out.mapping.map(rt, 1)
    }
  })
  if (asIs && out.doc.eq(tr.doc)) {
    // La selección que dejó la orden (o el navegador, si unió los párrafos él) sigue valiendo.
    out.setSelection(tr.selection.map(out.doc, new Mapping()))
  } else if (cursor !== null) {
    const pos = Math.max(0, Math.min(cursor, out.doc.content.size))
    try {
      out.setSelection(TextSelection.near(out.doc.resolve(pos)))
    } catch {
      // Si no se puede colocar el cursor ahí, se deja donde esté.
    }
  }
  out.setMeta(TRACK_META, true)
  for (const key of ['uiEvent', 'paste', 'inputType']) {
    const v = tr.getMeta(key)
    if (v !== undefined) out.setMeta(key, v)
  }
  return out
}

export interface TrackChangesOptions {
  author: () => string
}

export const TrackChanges = Extension.create<TrackChangesOptions>({
  name: 'trackChanges',
  addOptions() {
    return { author: () => 'Usuario' }
  },
  dispatchTransaction({ transaction, next }) {
    const state = this.editor.state
    if (
      !trackingEnabled(state) ||
      !transaction.docChanged ||
      transaction.getMeta(TRACK_META) ||
      transaction.getMeta('addToHistory') === false ||
      transaction.getMeta('history$') ||
      transaction.getMeta('astraInternal')
    ) {
      next(transaction)
      return
    }
    const rewritten = trackTransaction(transaction, state, this.options.author())
    next(rewritten ?? transaction)
  }
})

/* ── Aceptar y rechazar ────────────────────────────────────────────────── */

export interface Change {
  kind: 'insertion' | 'deletion'
  from: number
  to: number
  author: string
  date: string
  text: string
}

/** Lista de cambios del documento (rangos contiguos con la misma marca). */
export function listChanges(doc: PMNode): Change[] {
  const out: Change[] = []
  doc.descendants((node, pos) => {
    if (!node.isInline) return true
    for (const m of node.marks) {
      if (m.type.name !== 'insertion' && m.type.name !== 'deletion') continue
      const kind = m.type.name
      const last = out[out.length - 1]
      const text = node.isText ? (node.text ?? '') : ' '
      if (last && last.kind === kind && last.to === pos && last.author === m.attrs['author']) {
        last.to = pos + node.nodeSize
        last.text += text
      } else {
        out.push({ kind, from: pos, to: pos + node.nodeSize, author: String(m.attrs['author'] ?? ''), date: String(m.attrs['date'] ?? ''), text })
      }
    }
    return false
  })
  return out
}

/** Acepta o rechaza un cambio. Aceptar una inserción = quitar la marca; aceptar un borrado = borrar. */
export function resolveChange(state: EditorState, change: Change, accept: boolean): Transaction {
  const tr = state.tr.setMeta(TRACK_META, true)
  const type = state.schema.marks[change.kind]!
  const remove = (change.kind === 'insertion') !== accept
  if (remove) tr.delete(change.from, change.to)
  else tr.removeMark(change.from, change.to, type)
  return tr
}

export function resolveAll(state: EditorState, accept: boolean): Transaction {
  const tr = state.tr.setMeta(TRACK_META, true)
  const changes = listChanges(state.doc)
  for (const c of [...changes].reverse()) {
    const remove = (c.kind === 'insertion') !== accept
    if (remove) tr.delete(c.from, c.to)
    else tr.removeMark(c.from, c.to, state.schema.marks[c.kind]!)
  }
  return tr
}
