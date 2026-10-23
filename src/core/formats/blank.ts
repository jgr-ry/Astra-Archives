import { Document, Packer, Paragraph } from 'docx'
import ExcelJS from 'exceljs'
import PptxGenJS from 'pptxgenjs'
import { PDFDocument, PageSizes } from '@cantoo/pdf-lib'
import type { DocKind } from '@shared/types'

const CREATOR = 'Astra Archives'

/** DOCX vacío en A4 con márgenes de 2,5 cm; Word lo abre sin avisos. */
async function blankDocx(title: string): Promise<Uint8Array> {
  const cm = (v: number) => Math.round((v / 2.54) * 1440) // twips
  const doc = new Document({
    creator: CREATOR,
    title,
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    sections: [
      {
        properties: {
          page: {
            size: { width: cm(21), height: cm(29.7) },
            margin: { top: cm(2.5), bottom: cm(2.5), left: cm(2.5), right: cm(2.5) }
          }
        },
        children: [new Paragraph({})]
      }
    ]
  })
  return new Uint8Array(await Packer.toBuffer(doc))
}

async function blankXlsx(title: string): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook()
  wb.creator = CREATOR
  wb.title = title
  wb.created = new Date()
  wb.addWorksheet('Hoja1')
  return new Uint8Array(await wb.xlsx.writeBuffer())
}

async function blankPptx(title: string): Promise<Uint8Array> {
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE' // 13,33 × 7,5 pulgadas (16:9)
  pptx.author = CREATOR
  pptx.title = title
  pptx.addSlide()
  const out = (await pptx.write({ outputType: 'uint8array' })) as Uint8Array
  return new Uint8Array(out)
}

async function blankPdf(title: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.setTitle(title)
  pdf.setCreator(CREATOR)
  pdf.setProducer(CREATOR)
  pdf.addPage(PageSizes.A4)
  return pdf.save()
}

/** Genera el contenido binario de un documento nuevo y vacío de cada familia. */
export function createBlank(kind: DocKind, title: string): Promise<Uint8Array> {
  switch (kind) {
    case 'document':
      return blankDocx(title)
    case 'spreadsheet':
      return blankXlsx(title)
    case 'presentation':
      return blankPptx(title)
    case 'pdf':
      return blankPdf(title)
  }
}
