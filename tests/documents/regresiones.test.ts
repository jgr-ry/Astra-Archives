import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import * as D from 'docx'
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

describe('listas numeradas interrumpidas (antes volvían a empezar en 1 al abrir y al guardar)', () => {
  const item = (text: string): PMNode => ({ type: 'listItem', content: [para(text)] })
  const ol = (start: number, ...texts: string[]): PMNode => ({ type: 'orderedList', ...(start !== 1 ? { attrs: { start } } : {}), content: texts.map(item) })
  const starts = (d: PMNode) => (d.content![0]!.content ?? []).filter((b) => b.type === 'orderedList').map((b) => Number(b.attrs?.['start'] ?? 1))

  it('una lista de Word que sigue tras un párrafo continúa la numeración', async () => {
    const numbered = (text: string) => new D.Paragraph({ text, numbering: { reference: 'n', level: 0 } })
    const word = new D.Document({
      numbering: {
        config: [
          { reference: 'n', levels: [{ level: 0, format: D.LevelFormat.DECIMAL, text: '%1.', alignment: D.AlignmentType.LEFT }] },
          { reference: 'desde5', levels: [{ level: 0, format: D.LevelFormat.DECIMAL, text: '%1.', alignment: D.AlignmentType.LEFT, start: 5 }] }
        ]
      },
      sections: [
        {
          children: [
            numbered('uno'),
            numbered('dos'),
            new D.Paragraph('en medio'),
            numbered('tres'),
            new D.Paragraph('otra'),
            new D.Paragraph({ text: 'cinco', numbering: { reference: 'desde5', level: 0 } })
          ]
        }
      ]
    })
    const r = await readDocx(new Uint8Array(await D.Packer.toArrayBuffer(word)))
    expect(starts(r.doc)).toEqual([1, 3, 5])
    expect(printableHtml(r.doc)).toContain('<ol start="3">')
  })

  it('al guardar se conserva el número inicial y la continuación', async () => {
    const original = doc(ol(1, 'a', 'b'), para('en medio'), ol(3, 'c'), para('aparte'), ol(7, 'g', 'h'), ol(1, 'nueva'))
    const back = await readDocx(await writeDocx(original))
    expect(starts(back.doc)).toEqual([1, 3, 7, 1])
  })
})

describe('aviso de contenido no admitido (antes decía «aproximado» de cosas que se pierden)', () => {
  it('notas al final, saltos de columna y cuadros de texto se avisan como perdidos; bordes y versalitas, como aproximados', async () => {
    const word = new D.Document({
      sections: [
        {
          children: [
            new D.Paragraph({ children: [new D.TextRun('nota final'), new D.EndnoteReferenceRun(1)] }),
            new D.Paragraph({ children: [new D.TextRun('antes'), new D.ColumnBreak(), new D.TextRun('después')] }),
            new D.Textbox({ alignment: 'center', children: [new D.Paragraph('dentro de la caja')], style: { width: '200pt', height: 'auto' } }),
            new D.Paragraph({ text: 'con borde', border: { bottom: { style: D.BorderStyle.SINGLE, size: 6, color: '000000' } } }),
            new D.Paragraph({ children: [new D.TextRun({ text: 'versalitas', smallCaps: true })] })
          ]
        }
      ],
      endnotes: { 1: { children: [new D.Paragraph('texto de la nota final')] } }
    })
    const r = await readDocx(new Uint8Array(await D.Packer.toArrayBuffer(word)))
    expect(r.lost).toEqual(expect.arrayContaining(['notas al final', 'saltos de columna', 'cuadros de texto']))
    expect(r.approximated).toEqual(expect.arrayContaining(['bordes y sombreado de párrafo', 'mayúsculas y versalitas']))
    expect(r.approximated).not.toContain('notas al final')
  })

  it('un documento guardado por Astra no avisa de nada', async () => {
    const r = await readDocx(await writeDocx(doc(para('Hola', [{ type: 'bold' }]), para('Cita', [], { styleId: 'Quote', textAlign: 'left' }))))
    expect(r.lost).toEqual([])
    expect(r.approximated).toEqual([])
  })
})

describe('texto que no se sabe leer', () => {
  it('avisa en lugar de desaparecer sin más', async () => {
    const zip = await JSZip.loadAsync(await writeDocx(doc(para('Hola'))))
    const run = '<w:r><w:t>oculto</w:t></w:r>'
    for (const xml of [
      `<w:p><w:r><w:ruby><w:rt>${run}</w:rt><w:rubyBase>${run}</w:rubyBase></w:ruby></w:r></w:p>`,
      `<w:p><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Fallback>${run}</mc:Fallback></mc:AlternateContent></w:p>`
    ]) {
      const main = await documentXml(await zip.generateAsync({ type: 'uint8array' }))
      const copy = await JSZip.loadAsync(await zip.generateAsync({ type: 'uint8array' }))
      copy.file('word/document.xml', main.replace('<w:p>', `${xml}<w:p>`))
      const r = await readDocx(await copy.generateAsync({ type: 'uint8array' }))
      expect(JSON.stringify(r.doc)).not.toContain('oculto')
      expect(r.lost).toEqual(['texto dentro de elementos no admitidos'])
    }
  })
})

describe('fuentes del archivo al imprimir', () => {
  it('un nombre de fuente no puede cerrar la hoja de estilos ni meter HTML', () => {
    const d = doc(para('a'))
    ;(d.attrs as unknown as ReturnType<typeof defaultDocAttrs>).styles.Normal.font = 'x</style><img src="data:,">'
    expect(printableHtml(d)).not.toContain('<img')
  })
})
