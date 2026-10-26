import { Schema } from '@tiptap/pm/model'
import { EditorState, TextSelection, type Plugin } from '@tiptap/pm/state'
import { PARAGRAPH_DEFAULTS, defaultDocAttrs, defaultPage, type PMMark, type PMNode } from '@core/documents/model'

/**
 * Esquema mínimo con los mismos nombres de nodos y marcas que el del editor (schema.ts), para probar
 * los plugins de ProseMirror del módulo sin DOM ni TipTap.
 */
const paragraphAttrs = Object.fromEntries(Object.entries(PARAGRAPH_DEFAULTS).map(([k, v]) => [k, { default: v }]))
const changeAttrs = { id: { default: null }, author: { default: 'Usuario' }, date: { default: '' } }

export const testSchema = new Schema({
  nodes: {
    doc: {
      content: 'section+',
      attrs: { styles: { default: {} }, header: { default: [] }, footer: { default: [] }, comments: { default: [] }, meta: { default: {} }, trackChanges: { default: false } }
    },
    section: { content: 'block+', attrs: { page: { default: defaultPage() } }, isolating: true, defining: true },
    paragraph: { group: 'block', content: 'inline*', attrs: paragraphAttrs },
    bulletList: { group: 'block', content: 'listItem+' },
    orderedList: { group: 'block', content: 'listItem+', attrs: { start: { default: 1 }, type: { default: null } } },
    listItem: { content: 'paragraph block*', defining: true },
    pageBreak: { group: 'block', atom: true },
    text: { group: 'inline' },
    hardBreak: { group: 'inline', inline: true },
    footnote: { group: 'inline', inline: true, atom: true, attrs: { text: { default: '' } } }
  },
  marks: {
    bold: {},
    italic: {},
    textStyle: { attrs: { color: { default: null }, fontFamily: { default: null }, fontSize: { default: null } } },
    comment: { attrs: { id: { default: null } }, inclusive: false, excludes: '' },
    insertion: { attrs: changeAttrs, inclusive: true },
    deletion: { attrs: changeAttrs, inclusive: false }
  }
})

export const para = (text: string, marks: PMMark[] = [], attrs: Record<string, unknown> = {}): PMNode => ({
  type: 'paragraph',
  attrs: { ...PARAGRAPH_DEFAULTS, ...attrs },
  content: text ? [{ type: 'text', text, ...(marks.length ? { marks } : {}) }] : undefined
})

export const docOf = (...blocks: PMNode[]): PMNode => ({
  type: 'doc',
  attrs: defaultDocAttrs() as unknown as Record<string, unknown>,
  content: [{ type: 'section', attrs: { page: defaultPage() }, content: blocks }]
})

export function stateOf(doc: PMNode, plugins: Plugin[] = [], cursor?: number): EditorState {
  const state = EditorState.create({ schema: testSchema, doc: testSchema.nodeFromJSON(doc), plugins })
  return cursor === undefined ? state : state.apply(state.tr.setSelection(TextSelection.create(state.doc, cursor)))
}

/** Texto de cada párrafo del documento. */
export const paragraphs = (state: EditorState) => {
  const out: string[] = []
  state.doc.descendants((n) => {
    if (n.type.name === 'paragraph') out.push(n.textContent)
    return true
  })
  return out
}

/** Texto de cada párrafo con las marcas de revisión: [+insertado+] y [-eliminado-]. */
export const marked = (state: EditorState) => {
  const out: string[] = []
  state.doc.descendants((n) => {
    if (n.type.name !== 'paragraph') return true
    let s = ''
    n.forEach((c) => {
      const t = c.isText ? c.text! : '¶'
      if (c.marks.some((m) => m.type.name === 'deletion')) s += `[-${t}-]`
      else if (c.marks.some((m) => m.type.name === 'insertion')) s += `[+${t}+]`
      else s += t
    })
    out.push(s.replace(/-\]\[-/g, '').replace(/\+\]\[\+/g, ''))
    return false
  })
  return out
}
