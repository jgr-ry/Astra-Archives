import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { PDFDocument } from '@cantoo/pdf-lib'
import { Document, Packer, Paragraph, TextRun } from 'docx'
import { createBlank } from '@core/formats/blank'
import { detectFormat } from '@core/formats/detect'
import { inspectFile } from '@core/formats/inspect'
import { AstraError } from '@core/errors'
import type { DocKind } from '@shared/types'

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toBeInstanceOf(AstraError)
  await expect(p).rejects.toMatchObject({ code })
}

describe('documentos en blanco', () => {
  const cases: [DocKind, string, string][] = [
    ['document', 'docx', 'nuevo.docx'],
    ['spreadsheet', 'xlsx', 'nuevo.xlsx'],
    ['presentation', 'pptx', 'nuevo.pptx'],
    ['pdf', 'pdf', 'nuevo.pdf']
  ]

  it.each(cases)('%s se crea como %s válido y se vuelve a reconocer', async (kind, id, name) => {
    const bytes = await createBlank(kind, 'Prueba')
    expect(bytes.length).toBeGreaterThan(100)
    const { format, summary } = await inspectFile(bytes, name)
    expect(format.id).toBe(id)
    expect(summary.kind).toBe(kind)
  })

  it('el DOCX vacío es A4 y tiene un párrafo', async () => {
    const { summary } = await inspectFile(await createBlank('document', 'x'), 'x.docx')
    expect(summary).toMatchObject({ kind: 'document', paragraphs: 1, words: 0, pageSize: { widthMm: 210, heightMm: 297 } })
  })

  it('el XLSX vacío lo abre otra biblioteca (ExcelJS) con una hoja «Hoja1»', async () => {
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load((await createBlank('spreadsheet', 'x')) as unknown as ArrayBuffer)
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Hoja1'])
  })

  it('el PPTX vacío tiene una diapositiva 16:9', async () => {
    const { summary } = await inspectFile(await createBlank('presentation', 'x'), 'x.pptx')
    expect(summary).toMatchObject({ kind: 'presentation', slides: 1, widthIn: 13.33, heightIn: 7.5 })
  })

  it('el PDF vacío tiene una página A4 y el título indicado', async () => {
    const pdf = await PDFDocument.load(await createBlank('pdf', 'Mi título'))
    expect(pdf.getPageCount()).toBe(1)
    expect(pdf.getTitle()).toBe('Mi título')
    const { width, height } = pdf.getPage(0).getSize()
    expect([Math.round(width), Math.round(height)]).toEqual([595, 842])
  })
})

describe('resumen de contenido real', () => {
  it('extrae texto y palabras de un DOCX con contenido y entidades XML', async () => {
    const doc = new Document({
      sections: [
        {
          children: [
            new Paragraph({ children: [new TextRun('Hola '), new TextRun({ text: 'mundo', bold: true })] }),
            new Paragraph('Precio < 5 € & "oferta"')
          ]
        }
      ]
    })
    const bytes = new Uint8Array(await Packer.toBuffer(doc))
    const { summary } = await inspectFile(bytes, 'contenido.docx')
    expect(summary.kind).toBe('document')
    if (summary.kind !== 'document') return
    expect(summary.preview).toBe('Hola mundo\nPrecio < 5 € & "oferta"')
    // Como Word, cuenta cada grupo separado por espacios: Hola, mundo, Precio, <, 5, €, &, "oferta"
    expect(summary.words).toBe(8)
  })

  it('cuenta hojas, filas y columnas de un XLSX', async () => {
    const wb = new ExcelJS.Workbook()
    const a = wb.addWorksheet('Ventas')
    a.addRow(['Mes', 'Total'])
    a.addRow(['Enero', 10])
    a.getCell('C3').value = { formula: 'B2*2' }
    wb.addWorksheet('Vacía')
    const bytes = new Uint8Array(await wb.xlsx.writeBuffer())
    const { summary } = await inspectFile(bytes, 'libro.xlsx')
    expect(summary).toEqual({
      kind: 'spreadsheet',
      sheets: [
        { name: 'Ventas', rows: 3, columns: 3 },
        { name: 'Vacía', rows: 0, columns: 0 }
      ]
    })
  })

  it('cuenta páginas de un PDF de varias páginas', async () => {
    const pdf = await PDFDocument.create()
    for (let i = 0; i < 3; i++) pdf.addPage()
    const { summary } = await inspectFile(await pdf.save(), 'tres.pdf')
    expect(summary).toMatchObject({ kind: 'pdf', pages: 3, encrypted: false })
  })
})

describe('detección por contenido y archivos problemáticos', () => {
  it('reconoce el formato aunque la extensión mienta, y avisa', async () => {
    const det = await detectFormat(await createBlank('spreadsheet', 'x'), 'engaño.docx')
    expect(det.format.id).toBe('xlsx')
    expect(det.warnings[0]).toMatch(/no coincide/)
  })

  it('archivo vacío', async () => {
    await expectCode(detectFormat(new Uint8Array(), 'a.docx'), 'empty')
  })

  it('DOCX truncado se considera dañado', async () => {
    const bytes = await createBlank('document', 'x')
    await expectCode(inspectFile(bytes.subarray(0, bytes.length / 2), 'roto.docx'), 'corrupt')
  })

  it('ZIP que no es Office', async () => {
    const zip = new JSZip()
    zip.file('hola.txt', 'hola')
    const bytes = await zip.generateAsync({ type: 'uint8array' })
    await expectCode(detectFormat(bytes, 'cosa.docx'), 'unsupported')
  })

  it('DOCX sin document.xml se considera dañado', async () => {
    const zip = await JSZip.loadAsync(await createBlank('document', 'x'))
    zip.remove('word/document.xml')
    await expectCode(inspectFile(await zip.generateAsync({ type: 'uint8array' }), 'x.docx'), 'corrupt')
  })

  it('documento con macros se rechaza', async () => {
    const zip = new JSZip()
    zip.file(
      '[Content_Types].xml',
      '<Types><Override ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/></Types>'
    )
    await expectCode(detectFormat(await zip.generateAsync({ type: 'uint8array' }), 'm.docm'), 'unsupported')
  })

  it('Office antiguo (CFB) se identifica y se explica', async () => {
    const cfb = new Uint8Array(1024)
    cfb.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
    await expect(detectFormat(cfb, 'viejo.xls')).rejects.toThrow(/\.xlsx/)
  })

  it('Office cifrado con contraseña se identifica como cifrado', async () => {
    const cfb = new Uint8Array(2048)
    cfb.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
    const name = 'EncryptedPackage'
    for (let i = 0; i < name.length; i++) cfb[600 + i * 2] = name.charCodeAt(i)
    await expectCode(detectFormat(cfb, 'secreto.docx'), 'encrypted')
  })

  it('texto plano con extensión .pdf se considera dañado', async () => {
    await expectCode(detectFormat(new TextEncoder().encode('no soy un pdf'), 'x.pdf'), 'corrupt')
  })

  it('PDF dañado tras la cabecera', async () => {
    await expectCode(inspectFile(new TextEncoder().encode('%PDF-1.7\nbasura'), 'x.pdf'), 'corrupt')
  })

  it('OpenDocument se reconoce pero aún no se abre', async () => {
    const zip = new JSZip()
    zip.file('mimetype', 'application/vnd.oasis.opendocument.text')
    const bytes = await zip.generateAsync({ type: 'uint8array' })
    expect((await detectFormat(bytes, 'a.odt')).format.id).toBe('odt')
    await expectCode(inspectFile(bytes, 'a.odt'), 'unsupported')
  })
})
