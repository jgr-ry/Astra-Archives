import { XMLParser } from 'fast-xml-parser'

/**
 * Árbol XML sencillo y ordenado (OOXML depende del orden de los elementos: runs, párrafos…).
 * Se construye con fast-xml-parser en modo `preserveOrder`.
 */
export interface XNode {
  name: string
  attrs: Record<string, string>
  children: XNode[]
  /** Solo en nodos de texto (name === '#text'). */
  text?: string
}

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '',
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: true,
  htmlEntities: true
})

type Raw = Record<string, unknown>

function convert(raw: Raw[]): XNode[] {
  const out: XNode[] = []
  for (const item of raw) {
    const attrs = (item[':@'] as Record<string, string> | undefined) ?? {}
    for (const key of Object.keys(item)) {
      if (key === ':@') continue
      if (key === '#text') {
        out.push({ name: '#text', attrs: {}, children: [], text: String(item[key]) })
      } else if (!key.startsWith('?')) {
        const kids = item[key]
        out.push({ name: key, attrs, children: Array.isArray(kids) ? convert(kids as Raw[]) : [] })
      }
    }
  }
  return out
}

/** Analiza XML y devuelve el elemento raíz. */
export function parseXml(xml: string): XNode {
  const nodes = convert(parser.parse(xml) as Raw[])
  const root = nodes.find((n) => n.name !== '#text')
  if (!root) throw new Error('XML sin elemento raíz')
  return root
}

/** Hijo directo con ese nombre. */
export function child(node: XNode | undefined, name: string): XNode | undefined {
  return node?.children.find((c) => c.name === name)
}

export function children(node: XNode | undefined, name: string): XNode[] {
  return node ? node.children.filter((c) => c.name === name) : []
}

/** Descendiente siguiendo una ruta de nombres: path(n, 'w:pPr', 'w:jc'). */
export function path(node: XNode | undefined, ...names: string[]): XNode | undefined {
  let cur = node
  for (const n of names) cur = child(cur, n)
  return cur
}

/** Primer descendiente (en profundidad) con ese nombre. */
export function find(node: XNode | undefined, name: string): XNode | undefined {
  if (!node) return undefined
  for (const c of node.children) {
    if (c.name === name) return c
    const deep = find(c, name)
    if (deep) return deep
  }
  return undefined
}

export function findAll(node: XNode | undefined, name: string, out: XNode[] = []): XNode[] {
  if (!node) return out
  for (const c of node.children) {
    if (c.name === name) out.push(c)
    findAll(c, name, out)
  }
  return out
}

export function attr(node: XNode | undefined, name: string): string | undefined {
  return node?.attrs[name]
}

/** Texto concatenado de todos los nodos de texto descendientes. */
export function innerText(node: XNode | undefined): string {
  if (!node) return ''
  if (node.name === '#text') return node.text ?? ''
  return node.children.map(innerText).join('')
}

/**
 * Propiedad booleana de OOXML (`<w:b/>`, `<w:b w:val="0"/>`, `<w:b w:val="false"/>`).
 * Devuelve undefined si el elemento no está.
 */
export function onOff(node: XNode | undefined): boolean | undefined {
  if (!node) return undefined
  const v = node.attrs['w:val']
  return !(v === '0' || v === 'false' || v === 'off' || v === 'none')
}

export function num(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

export function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
