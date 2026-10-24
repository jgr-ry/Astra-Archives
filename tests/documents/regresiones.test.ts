import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { readDocx } from '@core/documents/docx-read'
import { writeDocx } from '@core/documents/docx-write'
import { printableHtml } from '@core/documents/render'
import { cssColorToHex, cssFontName, cssSizeToPt } from '@core/documents/css'
import { PARAGRAPH_DEFAULTS, defaultDocAttrs, defaultPage, walk, type PMMark, type PMNode } from '@core/documents/model'

/** Pruebas de regresión de errores encontrados usando el editor de documentos. */

const para = (text: string, marks: PMMark[] = [], attrs: Record<string, unknown> = {}): PMNode => ({
  type: 'paragraph',
  attrs: { ...PARAGRAPH_DEFAULTS, ...attrs },
  content: text ? [{ type: 'text', text, ...(marks.length ? { marks } : {}) }] : undefined
})
const doc = (...blocks: PMNode[]): PMNode => ({
  type: 'doc',
  attrs: defaultDocAttrs() as unknown as Record<string, unknown>,
  content: [{ type: 'section', attrs: { page: defaultPage() }, content: blocks }]
})
const documentXml = async (bytes: Uint8Array) => (await JSZip.loadAsync(bytes)).file('word/document.xml')!.async('string')

describe('valores CSS pegados al guardar (antes «Invalid hex value» y no se podía guardar)', () => {
  it('convierte colores, tamaños y fuentes CSS', () => {
    expect(cssColorToHex('rgb(192, 0, 0)')).toBe('C00000')
    expect(cssColorToHex('rgba(0, 255, 0, 0.5)')).toBe('00FF00')
    expect(cssColorToHex('rgba(0, 0, 0, 0)')).toBeUndefined()
    expect(cssColorToHex('#abc')).toBe('AABBCC')
    expect(cssColorToHex('#1f6f43')).toBe('1F6F43')
    expect(cssColorToHex('red')).toBe('FF0000')
    expect(cssColorToHex('var(--x)')).toBeUndefined()
    expect(cssSizeToPt('16px')).toBe(12)
    expect(cssSizeToPt('10.5pt')).toBe(10.5)
    expect(cssSizeToPt('1.2em')).toBeUndefined()
    expect(cssFontName('"Times New Roman", serif')).toBe('Times New Roman')
    expect(cssFontName('sans-serif')).toBeUndefined()
  })

  it('guarda texto con color rgb(), tamaño en px, lista de fuentes y resaltado rgba()', async () => {
    const marks: PMMark[] = [
      { type: 'textStyle', attrs: { color: 'rgb(192, 0, 0)', fontSize: '16px', fontFamily: '"Times New Roman", serif' } },
      { type: 'highlight', attrs: { color: 'rgba(0, 255, 0, 0.5)' } }
    ]
    const cell = (bg: string): PMNode => ({ type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null, background: bg }, content: [para('celda')] })
    const table: PMNode = { type: 'table', content: [{ type: 'tableRow', content: [cell('rgb(255, 255, 0)'), cell('transparent')] }] }
    const bytes = await writeDocx(doc(para('rojo', marks), table))
    const xml = await documentXml(bytes)
    expect(xml).toContain('w:val="C00000"')
    expect(xml).toContain('w:sz w:val="24"')
    expect(xml).toContain('w:ascii="Times New Roman"')
    expect(xml).toContain('w:fill="00FF00"')
    expect(xml).toContain('w:fill="FFFF00"')
    // Y se vuelve a leer igual.
    const back = await readDocx(bytes)
    let style: Record<string, unknown> | undefined
    walk(back.doc, (n) => {
      if (n.text === 'rojo') style = n.marks?.find((m) => m.type === 'textStyle')?.attrs
    })
    expect(style).toMatchObject({ color: '#c00000', fontSize: '12pt', fontFamily: 'Times New Roman' })
  })

  it('el PDF respeta una lista de fuentes CSS sin romperla', () => {
    const html = printableHtml(doc(para('x', [{ type: 'textStyle', attrs: { fontFamily: '"Times New Roman", serif' } }])))
    expect(html).toContain('font-family:&quot;Times New Roman&quot;, serif')
  })
})
