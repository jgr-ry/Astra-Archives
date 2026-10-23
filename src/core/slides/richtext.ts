import type { Paragraph, Run } from './model'

/**
 * Conversión entre los párrafos del modelo y el JSON del editor de texto enriquecido
 * (ProseMirror / TipTap) que se usa al editar un cuadro de texto o una celda.
 *
 * Esquema del editor: doc > paragraph (atributos de párrafo) > text | hardBreak, con las marcas
 * bold, italic, underline, strike, link y runStyle (color, size, font con los valores del modelo).
 */

export interface PMMark {
  type: string
  attrs?: Record<string, unknown>
}
export interface PMJson {
  type: string
  attrs?: Record<string, unknown>
  content?: PMJson[]
  text?: string
  marks?: PMMark[]
}

type RunProps = Omit<Run, 'text'>

const sameProps = (a: RunProps, b: RunProps) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof RunProps>
  for (const k of keys) if (a[k] !== b[k]) return false
  return true
}

function marksOf(r: RunProps, defaults: RunProps): PMMark[] {
  const marks: PMMark[] = []
  if (r.bold ?? defaults.bold) marks.push({ type: 'bold' })
  if (r.italic ?? defaults.italic) marks.push({ type: 'italic' })
  if (r.underline ?? defaults.underline) marks.push({ type: 'underline' })
  if (r.strike ?? defaults.strike) marks.push({ type: 'strike' })
  if (r.color !== undefined || r.size !== undefined || r.font !== undefined)
    marks.push({ type: 'runStyle', attrs: { color: r.color ?? null, size: r.size ?? null, font: r.font ?? null } })
  if (r.link) marks.push({ type: 'link', attrs: { href: r.link } })
  return marks
}

/** Párrafos del modelo → documento del editor. */
export function paragraphsToDoc(paras: Paragraph[], defaults: RunProps = {}): PMJson {
  const list = paras.length ? paras : [{ runs: [] }]
  return {
    type: 'doc',
    content: list.map((p) => {
      const content: PMJson[] = []
      for (const r of p.runs) {
        const { text, ...props } = r
        const marks = marksOf(props, defaults)
        text.split('\n').forEach((part, i) => {
          if (i > 0) content.push({ type: 'hardBreak' })
          if (part) content.push({ type: 'text', text: part, ...(marks.length ? { marks } : {}) })
        })
      }
      return {
        type: 'paragraph',
        attrs: {
          align: p.align ?? null,
          bullet: p.bullet && p.bullet !== 'none' ? p.bullet : null,
          level: p.level ?? 0,
          lineSpacing: p.lineSpacing ?? null,
          spaceBefore: p.spaceBefore ?? null,
          spaceAfter: p.spaceAfter ?? null,
          endRun: p.endRun ?? null
        },
        ...(content.length ? { content } : {})
      }
    })
  }
}

function propsOf(marks: PMMark[] | undefined, defaults: RunProps): RunProps {
  const has = (t: string) => !!marks?.some((m) => m.type === t)
  const out: RunProps = {}
  const flag = (k: 'bold' | 'italic' | 'underline' | 'strike', on: boolean) => {
    if (on) out[k] = true
    else if (defaults[k]) out[k] = false
  }
  flag('bold', has('bold'))
  flag('italic', has('italic'))
  flag('underline', has('underline'))
  flag('strike', has('strike'))
  const st = marks?.find((m) => m.type === 'runStyle')?.attrs
  if (st?.['color'] != null) out.color = String(st['color'])
  if (st?.['size'] != null) out.size = Number(st['size'])
  if (st?.['font'] != null) out.font = String(st['font'])
  const link = marks?.find((m) => m.type === 'link')?.attrs?.['href']
  if (typeof link === 'string' && /^(https?:|mailto:)/i.test(link)) out.link = link
  return out
}

/** Documento del editor → párrafos del modelo (une los fragmentos con el mismo formato). */
export function docToParagraphs(doc: PMJson, defaults: RunProps = {}): Paragraph[] {
  const out: Paragraph[] = []
  for (const node of doc.content ?? []) {
    if (node.type !== 'paragraph') continue
    const a = node.attrs ?? {}
    const runs: Run[] = []
    let last: RunProps | null = null
    for (const c of node.content ?? []) {
      if (c.type === 'text' && c.text) {
        const props = propsOf(c.marks, defaults)
        const prev = runs[runs.length - 1]
        if (prev && last && sameProps(last, props)) prev.text += c.text
        else runs.push({ text: c.text, ...props })
        last = props
      } else if (c.type === 'hardBreak') {
        const prev = runs[runs.length - 1]
        if (prev) prev.text += '\n'
        else {
          runs.push({ text: '\n' })
          last = {}
        }
      }
    }
    const p: Paragraph = { runs }
    if (a['align'] && a['align'] !== 'left') p.align = a['align'] as Paragraph['align']
    if (a['bullet']) p.bullet = a['bullet'] as Paragraph['bullet']
    if (Number(a['level'])) p.level = Number(a['level'])
    if (a['lineSpacing'] != null && Number(a['lineSpacing']) !== 1) p.lineSpacing = Number(a['lineSpacing'])
    if (a['spaceBefore'] != null && Number(a['spaceBefore'])) p.spaceBefore = Number(a['spaceBefore'])
    if (a['spaceAfter'] != null && Number(a['spaceAfter'])) p.spaceAfter = Number(a['spaceAfter'])
    // El formato del final del párrafo sigue al último run (lo que se escriba después lo hereda).
    const lastRun = runs[runs.length - 1]
    const endRun = (a['endRun'] as RunProps | null) ?? undefined
    if (lastRun) {
      const { text: _t, link: _l, ...fmt } = lastRun
      if (Object.keys(fmt).length) p.endRun = fmt
    } else if (endRun && Object.keys(endRun).length) p.endRun = endRun
    out.push(p)
  }
  return out.length ? out : [{ runs: [] }]
}
