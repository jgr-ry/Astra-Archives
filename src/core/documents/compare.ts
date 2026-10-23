import { diffArrays, diffWordsWithSpace } from 'diff'
import { PARAGRAPH_DEFAULTS, defaultPage, docAttrs, textOf, type PMNode } from './model'

/**
 * Comparación de documentos a nivel de párrafo y de palabra.
 *
 * El resultado es un documento nuevo con los cambios marcados como control de cambios (inserciones
 * y eliminaciones) respecto al original. Conserva el estilo de párrafo de la versión revisada; el
 * formato de los caracteres no se compara (se documenta como limitación).
 */

interface Para {
  text: string
  styleId: string
  node: PMNode
}

function paragraphs(doc: PMNode): Para[] {
  const out: Para[] = []
  const visit = (n: PMNode) => {
    if (n.type === 'paragraph') {
      out.push({ text: textOf(n), styleId: String(n.attrs?.['styleId'] ?? 'Normal'), node: n })
      return
    }
    for (const c of n.content ?? []) visit(c)
  }
  visit(doc)
  return out
}

export interface CompareResult {
  doc: PMNode
  insertions: number
  deletions: number
  unchanged: number
}

export function compareDocs(original: PMNode, revised: PMNode, author = 'Comparación'): CompareResult {
  const a = paragraphs(original)
  const b = paragraphs(revised)
  const date = new Date().toISOString()
  let n = 0
  const ins = () => ({ type: 'insertion', attrs: { id: `cmp${++n}`, author, date } })
  const del = () => ({ type: 'deletion', attrs: { id: `cmp${++n}`, author, date } })
  const para = (styleId: string, content: PMNode[]): PMNode => ({
    type: 'paragraph',
    attrs: { ...PARAGRAPH_DEFAULTS, styleId },
    content: content.length ? content : undefined
  })
  const text = (t: string, mark?: Record<string, unknown>): PMNode => ({ type: 'text', text: t, ...(mark ? { marks: [mark as never] } : {}) })

  const out: PMNode[] = []
  let insertions = 0
  let deletions = 0
  let unchanged = 0
  const parts = diffArrays(a, b, { comparator: (x, y) => x.text === y.text })
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!
    const next = parts[i + 1]
    if (!p.added && !p.removed) {
      unchanged += p.value.length
      out.push(...p.value.map((x) => b.find((y) => y === x)?.node ?? x.node))
      continue
    }
    // Un bloque eliminado seguido de uno añadido: se emparejan párrafo a párrafo y se compara por palabras.
    if (p.removed && next?.added) {
      const max = Math.max(p.value.length, next.value.length)
      for (let k = 0; k < max; k++) {
        const oldP = p.value[k]
        const newP = next.value[k]
        if (oldP && newP) {
          const content: PMNode[] = []
          for (const w of diffWordsWithSpace(oldP.text, newP.text)) {
            if (w.added) {
              content.push(text(w.value, ins()))
              insertions++
            } else if (w.removed) {
              content.push(text(w.value, del()))
              deletions++
            } else content.push(text(w.value))
          }
          out.push(para(newP.styleId, content.filter((c) => c.text)))
        } else if (oldP) {
          out.push(para(oldP.styleId, oldP.text ? [text(oldP.text, del())] : []))
          deletions++
        } else if (newP) {
          out.push(para(newP.styleId, newP.text ? [text(newP.text, ins())] : []))
          insertions++
        }
      }
      i++
      continue
    }
    for (const x of p.value) {
      out.push(para(x.styleId, x.text ? [text(x.text, p.added ? ins() : del())] : []))
      if (p.added) insertions++
      else deletions++
    }
  }

  const attrs = docAttrs(revised)
  const page = (revised.content?.[0]?.attrs?.['page'] as Record<string, unknown> | undefined) ?? defaultPage()
  return {
    doc: {
      type: 'doc',
      attrs: { ...attrs, comments: [], trackChanges: true } as unknown as Record<string, unknown>,
      content: [{ type: 'section', attrs: { page }, content: out.length ? out : [para('Normal', [])] }]
    },
    insertions,
    deletions,
    unchanged
  }
}
