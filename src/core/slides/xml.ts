import { XMLParser } from 'fast-xml-parser'

/**
 * Árbol XML sencillo y ordenado sobre fast-xml-parser (preserveOrder), para leer OOXML
 * respetando el orden de los nodos (capas, runs, saltos de línea).
 */
export interface XNode {
  name: string
  attrs: Record<string, string>
  children: XNode[]
  /** Texto directo del nodo (concatenado). */
  text: string
}

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  processEntities: true,
  htmlEntities: false
})

type Raw = Record<string, unknown>

function convert(raw: Raw): XNode | null {
  const name = Object.keys(raw).find((k) => k !== ':@')
  if (!name || name === '#text' || name.startsWith('?')) return null
  const attrs = (raw[':@'] as Record<string, string> | undefined) ?? {}
  const kids = (raw[name] as Raw[] | undefined) ?? []
  const node: XNode = { name, attrs: { ...attrs }, children: [], text: '' }
  for (const k of kids) {
    if ('#text' in k) node.text += String(k['#text'])
    else {
      const c = convert(k)
      if (c) node.children.push(c)
    }
  }
  return node
}

/** Analiza un documento XML y devuelve su elemento raíz. Lanza si no es XML válido. */
export function parseXml(xml: string): XNode {
  const raw = parser.parse(xml) as Raw[]
  for (const r of raw) {
    const n = convert(r)
    if (n) return n
  }
  throw new Error('XML sin elemento raíz')
}

/** Nombre local (sin prefijo de espacio de nombres). */
export const local = (name: string) => {
  const i = name.indexOf(':')
  return i < 0 ? name : name.slice(i + 1)
}

/** Primer hijo con ese nombre local (o ruta «a/b/c»). */
export function child(n: XNode | undefined, path: string): XNode | undefined {
  let cur = n
  for (const part of path.split('/')) {
    if (!cur) return undefined
    cur = cur.children.find((c) => local(c.name) === part)
  }
  return cur
}

export function children(n: XNode | undefined, name: string): XNode[] {
  return n ? n.children.filter((c) => local(c.name) === name) : []
}

export function attr(n: XNode | undefined, name: string): string | undefined {
  return n?.attrs[name]
}

export function numAttr(n: XNode | undefined, name: string): number | undefined {
  const v = n?.attrs[name]
  if (v === undefined) return undefined
  const x = Number(v)
  return Number.isFinite(x) ? x : undefined
}

export const boolAttr = (n: XNode | undefined, name: string): boolean | undefined => {
  const v = n?.attrs[name]
  if (v === undefined) return undefined
  return v === '1' || v === 'true'
}

/** Busca en profundidad todos los nodos con ese nombre local. */
export function findAll(n: XNode, name: string, out: XNode[] = []): XNode[] {
  for (const c of n.children) {
    if (local(c.name) === name) out.push(c)
    findAll(c, name, out)
  }
  return out
}

/** Escapa texto para escribirlo en XML. */
/**
 * Escapa texto para XML (y HTML). Quita además los caracteres que XML 1.0 no admite (controles
 * como el tabulador vertical que pone PowerPoint al copiar texto, U+FFFE/U+FFFF y sustitutos
 * sueltos): con uno solo, PowerPoint da el archivo por dañado.
 */
export function esc(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
