import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import {
  AlignmentType,
  CommentRangeEnd,
  CommentRangeStart,
  CommentReference,
  DeletedTextRun,
  Document,
  ExternalHyperlink,
  Footer,
  FootnoteReferenceRun,
  Header,
  HeadingLevel,
  ImageRun,
  InsertedTextRun,
  LevelFormat,
  Packer,
  PageBreak,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalMergeType
} from 'docx'
import { readDocx } from '@core/documents/docx-read'
import { writeDocx } from '@core/documents/docx-write'
import { createBlank } from '@core/formats/blank'
import { DocxError, docAttrs, emptyDoc, textOf, walk, type PMNode } from '@core/documents/model'

// PNG 1×1 rojo
const PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0)
)

async function sample(): Promise<Uint8Array> {
  const doc = new Document({
    creator: 'Prueba',
    title: 'Documento de prueba',
    features: { trackRevisions: true },
    numbering: {
      config: [
        { reference: 'b', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•' }, { level: 1, format: LevelFormat.BULLET, text: '◦' }] },
        { reference: 'n', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.' }] }
      ]
    },
    footnotes: { 1: { children: [new Paragraph('Texto de la nota')] } },
    comments: {
      children: [
        { id: 0, author: 'Ana', date: new Date('2026-01-01'), children: [new Paragraph('Revisar cifra')] },
        { id: 1, parentId: 0, author: 'Luis', date: new Date('2026-01-02'), children: [new Paragraph('Hecho')] }
      ]
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838, orientation: PageOrientation.LANDSCAPE },
            margin: { top: 1000, right: 1100, bottom: 1200, left: 1300, header: 500, footer: 600 }
          }
        },
        headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun('Cabecera')] })] }) },
        footers: {
          default: new Footer({
            children: [new Paragraph({ children: [new TextRun({ children: ['Página ', PageNumber.CURRENT, ' de ', PageNumber.TOTAL_PAGES] })] })]
          })
        },
        children: [
          new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun('Informe anual')] }),
          new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun('Resumen')] }),
          new Paragraph({
            alignment: AlignmentType.JUSTIFIED,
            spacing: { before: 120, after: 240, line: 360 },
            indent: { left: 720, firstLine: 360 },
            children: [
              new TextRun('Texto '),
              new TextRun({ text: 'negrita', bold: true }),
              new TextRun({ text: ' cursiva', italics: true }),
              new TextRun({ text: ' roja', color: 'FF0000', size: 28, font: 'Georgia' }),
              new TextRun({ text: ' resaltada', shading: { type: ShadingType.CLEAR, fill: 'FFFF00', color: 'auto' } }),
              new TextRun({ text: 'x', superScript: true }),
              new TextRun({ text: ' tachada', strike: true }),
              new TextRun({ text: ' subrayada', underline: {} }),
              new FootnoteReferenceRun(1)
            ]
          }),
          new Paragraph({
            children: [
              new ExternalHyperlink({ link: 'https://example.com', children: [new TextRun('enlace')] }),
              new TextRun(' y '),
              new CommentRangeStart(0),
              new CommentRangeStart(1),
              new TextRun('comentado'),
              new CommentRangeEnd(0),
              new CommentRangeEnd(1),
              new TextRun({ children: [new CommentReference(0)] }),
              new TextRun({ children: [new CommentReference(1)] }),
              new InsertedTextRun({ text: ' nuevo', id: 1, author: 'Ana', date: '2026-01-01T00:00:00Z' }),
              new DeletedTextRun({ text: ' viejo', id: 2, author: 'Ana', date: '2026-01-01T00:00:00Z' })
            ]
          }),
          new Paragraph({ numbering: { reference: 'b', level: 0 }, children: [new TextRun('Uno')] }),
          new Paragraph({ numbering: { reference: 'b', level: 1 }, children: [new TextRun('Uno punto uno')] }),
          new Paragraph({ numbering: { reference: 'b', level: 0 }, children: [new TextRun('Dos')] }),
          new Paragraph({ numbering: { reference: 'n', level: 0 }, children: [new TextRun('Primero')] }),
          new Paragraph({ numbering: { reference: 'n', level: 0 }, children: [new TextRun('Segundo')] }),
          new Table({
            rows: [
              new TableRow({
                tableHeader: true,
                children: [
                  new TableCell({ columnSpan: 2, children: [new Paragraph('Cabecera combinada')] }),
                  new TableCell({ children: [new Paragraph('C')] })
                ]
              }),
              new TableRow({
                children: [
                  new TableCell({ verticalMerge: VerticalMergeType.RESTART, children: [new Paragraph('Alta')] }),
                  new TableCell({ children: [new Paragraph('b1')] }),
                  new TableCell({ children: [new Paragraph('c1')] })
                ]
              }),
              new TableRow({
                children: [
                  new TableCell({ verticalMerge: VerticalMergeType.CONTINUE, children: [new Paragraph('')] }),
                  new TableCell({ children: [new Paragraph('b2')] }),
                  new TableCell({ children: [new Paragraph('c2')] })
                ]
              })
            ]
          }),
          new Paragraph({ children: [new ImageRun({ type: 'png', data: PNG, transformation: { width: 120, height: 80 } })] }),
          new Paragraph({ children: [new TextRun('Antes del salto'), new PageBreak(), new TextRun('Después del salto')] })
        ]
      }
    ]
  })
  return new Uint8Array(await Packer.toBuffer(doc))
}

function find(doc: PMNode, pred: (n: PMNode) => boolean): PMNode | undefined {
  let hit: PMNode | undefined
  walk(doc, (n) => {
    if (!hit && pred(n)) hit = n
  })
  return hit
}

function allText(doc: PMNode, pred: (n: PMNode) => boolean): PMNode[] {
  const out: PMNode[] = []
  walk(doc, (n) => {
    if (n.type === 'text' && pred(n)) out.push(n)
  })
  return out
}

const markOf = (n: PMNode | undefined, t: string) => n?.marks?.find((m) => m.type === t)

/** Resumen comparable de un modelo: lo esencial que debe sobrevivir a una ida y vuelta. */
function digest(doc: PMNode) {
  const a = docAttrs(doc)
  const blocks: string[] = []
  walk(doc, (n, parent) => {
    if (n.type === 'paragraph') blocks.push(`${parent?.type}:${String(n.attrs?.['styleId'])}:${textOf(n)}`)
    if (['table', 'bulletList', 'orderedList', 'image', 'pageBreak', 'footnote', 'field'].includes(n.type)) blocks.push(n.type)
  })
  const marks = new Set<string>()
  walk(doc, (n) => n.marks?.forEach((m) => marks.add(m.type)))
  return {
    blocks,
    marks: [...marks].sort(),
    header: a.header.map(textOf),
    footer: a.footer.map(textOf),
    comments: a.comments.map((c) => ({ author: c.author, text: c.text, replies: c.replies.map((r) => r.text) })),
    track: a.trackChanges,
    page: (doc.content?.[0]?.attrs?.['page'] as Record<string, unknown>) ?? null
  }
}

describe('lector de DOCX', () => {
  it('importa contenido, formato, estilos y estructura', async () => {
    const { doc, lost } = await readDocx(await sample())
    expect(lost).toEqual([])
    const a = docAttrs(doc)
    expect(a.meta.title).toBe('Documento de prueba')
    expect(a.trackChanges).toBe(true)

    expect(find(doc, (n) => n.type === 'paragraph' && n.attrs?.['styleId'] === 'Title' && textOf(n) === 'Informe anual')).toBeTruthy()
    expect(find(doc, (n) => n.type === 'paragraph' && n.attrs?.['styleId'] === 'Heading1')).toBeTruthy()

    const justified = find(doc, (n) => n.type === 'paragraph' && n.attrs?.['textAlign'] === 'justify')!
    expect(justified.attrs).toMatchObject({ spaceBefore: 6, spaceAfter: 12, lineHeight: '1.5', indentLeft: 36, firstLine: 18 })
    const t = (s: string) => allText(doc, (n) => n.text === s)[0]
    expect(markOf(t('negrita'), 'bold')).toBeTruthy()
    expect(markOf(t(' cursiva'), 'italic')).toBeTruthy()
    expect(markOf(t(' roja'), 'textStyle')?.attrs).toMatchObject({ color: '#ff0000', fontFamily: 'Georgia', fontSize: '14pt' })
    expect(markOf(t(' resaltada'), 'highlight')?.attrs).toMatchObject({ color: '#ffff00' })
    expect(markOf(t('x'), 'superscript')).toBeTruthy()
    expect(markOf(t(' tachada'), 'strike')).toBeTruthy()
    expect(markOf(t(' subrayada'), 'underline')).toBeTruthy()
    expect(find(doc, (n) => n.type === 'footnote')?.attrs?.['text']).toBe('Texto de la nota')

    expect(markOf(t('enlace'), 'link')?.attrs?.['href']).toBe('https://example.com')
    expect(markOf(t('comentado'), 'comment')).toBeTruthy()
    expect(markOf(t(' nuevo'), 'insertion')?.attrs?.['author']).toBe('Ana')
    expect(markOf(t(' viejo'), 'deletion')).toBeTruthy()
    expect(a.comments).toHaveLength(1)
    expect(a.comments[0]).toMatchObject({ author: 'Ana', text: 'Revisar cifra' })
    expect(a.comments[0]!.replies.map((r) => r.text)).toEqual(['Hecho'])

    const bullets = find(doc, (n) => n.type === 'bulletList')!
    expect(bullets.content).toHaveLength(2)
    expect(find(bullets, (n) => n.type === 'bulletList' && n !== bullets)).toBeTruthy()
    expect(find(doc, (n) => n.type === 'orderedList')?.content).toHaveLength(2)

    const table = find(doc, (n) => n.type === 'table')!
    expect(table.content).toHaveLength(3)
    expect(table.content![0]!.content![0]).toMatchObject({ type: 'tableHeader', attrs: { colspan: 2 } })
    expect(table.content![1]!.content![0]!.attrs?.['rowspan']).toBe(2)
    expect(table.content![2]!.content).toHaveLength(2)

    const img = find(doc, (n) => n.type === 'image')!
    expect(String(img.attrs?.['src'])).toMatch(/^data:image\/png;base64,/)
    expect(img.attrs).toMatchObject({ width: 120, height: 80 })

    expect(find(doc, (n) => n.type === 'pageBreak')).toBeTruthy()
    expect(a.header.map(textOf)).toEqual(['Cabecera'])
    expect(find({ type: 'x', content: a.footer }, (n) => n.type === 'field' && n.attrs?.['kind'] === 'pages')).toBeTruthy()

    const page = doc.content![0]!.attrs!['page'] as Record<string, unknown>
    expect(page).toMatchObject({ orientation: 'landscape', margins: { top: 1000, right: 1100, bottom: 1200, left: 1300, header: 500, footer: 600 } })
  })

  it('abre el DOCX en blanco que crea la aplicación', async () => {
    const { doc, lost } = await readDocx(await createBlank('document', 'x'))
    expect(lost).toEqual([])
    expect(doc.content).toHaveLength(1)
    expect((doc.content![0]!.attrs!['page'] as { width: number }).width).toBe(11906)
  })

  it('rechaza archivos dañados con un error claro', async () => {
    await expect(readDocx(new TextEncoder().encode('no es zip'))).rejects.toBeInstanceOf(DocxError)
    const zip = new JSZip()
    zip.file('word/otra.xml', '<x/>')
    await expect(readDocx(await zip.generateAsync({ type: 'uint8array' }))).rejects.toThrow(/cuerpo del documento/)
  })

  it('avisa de lo que no puede representar', async () => {
    const zip = await JSZip.loadAsync(await createBlank('document', 'x'))
    const xml = await zip.file('word/document.xml')!.async('string')
    const withShape = xml.replace(
      '<w:body>',
      '<w:body><w:p><w:r><w:drawing><wp:inline><wp:extent cx="100" cy="100"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"/></a:graphic></wp:inline></w:drawing></w:r></w:p><w:p><m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>x=1</m:t></m:r></m:oMath></w:p>'
    )
    zip.file('word/document.xml', withShape)
    const { lost } = await readDocx(await zip.generateAsync({ type: 'uint8array' }))
    expect(lost).toEqual(expect.arrayContaining(['formas y cuadros de texto', 'ecuaciones']))
  })
})

describe('escritor de DOCX (ida y vuelta)', () => {
  it('importar → exportar → importar conserva lo esencial', async () => {
    const first = (await readDocx(await sample())).doc
    const bytes = await writeDocx(first)
    const second = (await readDocx(bytes)).doc
    expect(digest(second)).toEqual(digest(first))
  })

  it('una segunda vuelta es estable (el escritor no degrada el documento)', async () => {
    const once = (await readDocx(await writeDocx((await readDocx(await sample())).doc))).doc
    const twice = (await readDocx(await writeDocx(once))).doc
    expect(JSON.stringify(twice)).toBe(JSON.stringify(once))
  })

  it('el paquete generado es un DOCX válido con sus partes', async () => {
    const zip = await JSZip.loadAsync(await writeDocx((await readDocx(await sample())).doc))
    for (const part of ['[Content_Types].xml', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/footnotes.xml', 'word/comments.xml', 'word/commentsExtended.xml', 'word/settings.xml']) {
      expect(zip.file(part), part).toBeTruthy()
    }
    const settings = await zip.file('word/settings.xml')!.async('string')
    expect(settings).toContain('w:trackRevisions')
  })

  it('escribe un documento vacío del modelo', async () => {
    const { doc } = await readDocx(await writeDocx(emptyDoc()))
    expect(doc.content).toHaveLength(1)
  })
})
