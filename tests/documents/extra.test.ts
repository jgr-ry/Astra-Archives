import { describe, expect, it } from 'vitest'
import { readDocx } from '@core/documents/docx-read'
import { writeDocx } from '@core/documents/docx-write'
import { compareDocs } from '@core/documents/compare'
import { DOCUMENT_TEMPLATES } from '@core/documents/templates'
import { printableHtml, tocEntries } from '@core/documents/render'
import { PARAGRAPH_DEFAULTS, defaultDocAttrs, defaultPage, docAttrs, textOf, walk, type PMNode } from '@core/documents/model'

const para = (text: string, styleId = 'Normal'): PMNode => ({
  type: 'paragraph',
  attrs: { ...PARAGRAPH_DEFAULTS, styleId },
  content: text ? [{ type: 'text', text }] : undefined
})
const doc = (...blocks: PMNode[]): PMNode => ({
  type: 'doc',
  attrs: defaultDocAttrs() as unknown as Record<string, unknown>,
  content: [{ type: 'section', attrs: { page: defaultPage() }, content: blocks }]
})

describe('comparar documentos', () => {
  it('marca palabras insertadas y eliminadas y párrafos nuevos o quitados', () => {
    const a = doc(para('El precio es de cien euros.'), para('Párrafo que se quita.'), para('Final igual.'))
    const b = doc(para('El precio final es de ciento veinte euros.'), para('Final igual.'), para('Párrafo nuevo.'))
    const r = compareDocs(a, b)
    expect(r.insertions).toBeGreaterThan(0)
    expect(r.deletions).toBeGreaterThan(0)
    const ins: string[] = []
    const del: string[] = []
    walk(r.doc, (n) => {
      if (n.marks?.some((m) => m.type === 'insertion')) ins.push(n.text!)
      if (n.marks?.some((m) => m.type === 'deletion')) del.push(n.text!)
    })
    expect(ins.join('|')).toContain('final')
    expect(ins.join('|')).toContain('Párrafo nuevo.')
    expect(del.join('|')).toContain('Párrafo que se quita.')
    expect(docAttrs(r.doc).trackChanges).toBe(true)
  })

  it('el resultado se puede guardar como DOCX con los cambios', async () => {
    const r = compareDocs(doc(para('uno dos')), doc(para('uno tres')))
    const back = (await readDocx(await writeDocx(r.doc))).doc
    const marks = new Set<string>()
    walk(back, (n) => n.marks?.forEach((m) => marks.add(m.type)))
    expect(marks).toEqual(new Set(['insertion', 'deletion']))
  })
})

describe('plantillas de documento', () => {
  it.each(DOCUMENT_TEMPLATES.map((t) => [t.name, t] as const))('%s genera un DOCX válido con contenido', async (_n, t) => {
    const { doc: d, lost } = await readDocx(await t.build())
    expect(lost).toEqual([])
    expect(textOf(d).length).toBeGreaterThan(80)
  })
  it('hay al menos cinco', () => expect(DOCUMENT_TEMPLATES.length).toBeGreaterThanOrEqual(5))
})

describe('HTML imprimible', () => {
  it('define la página, el pie con números y la versión final sin lo eliminado', () => {
    const d = doc(para('Visible'), {
      type: 'paragraph',
      attrs: { ...PARAGRAPH_DEFAULTS },
      content: [{ type: 'text', text: 'borrado', marks: [{ type: 'deletion', attrs: { author: 'A' } }] }]
    })
    ;(d.attrs as Record<string, unknown>)['footer'] = [
      { type: 'paragraph', attrs: { ...PARAGRAPH_DEFAULTS, textAlign: 'center' }, content: [{ type: 'text', text: 'Pág. ' }, { type: 'field', attrs: { kind: 'page' } }] }
    ]
    const html = printableHtml(d)
    expect(html).toContain('@page s0{size:595.3pt 841.9pt')
    expect(html).toContain('@bottom-center{content:"Pág. " counter(page)')
    expect(html).toContain('Visible')
    expect(html).not.toContain('borrado')
    expect(html).not.toMatch(/<script/i)
  })

  it('escapa el texto del documento', () => {
    expect(printableHtml(doc(para('<img src=x onerror=alert(1)>')))).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  it('el índice recoge los títulos 1-3', () => {
    const d = doc(para('Intro', 'Heading1'), para('texto'), para('Sub', 'Heading2'), para('Otro', 'Heading3'))
    expect(tocEntries(d).map((e) => `${e.level}:${e.text}`)).toEqual(['1:Intro', '2:Sub', '3:Otro'])
  })
})
