import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { PDFDocument, EncryptedPDFError } from '@cantoo/pdf-lib'
import type { FileSummary } from '@shared/types'
import { AstraError } from '../errors'
import { detectFormat, type Detection } from './detect'

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&')

async function readPart(zip: JSZip, name: string): Promise<string> {
  const part = zip.file(name)
  if (!part) throw new AstraError('corrupt', `Falta una parte obligatoria del documento (${name}).`)
  return part.async('string')
}

async function summarizeDocx(zip: JSZip): Promise<FileSummary> {
  const xml = await readPart(zip, 'word/document.xml')
  const paragraphs = xml.match(/<w:p[\s>/]/g)?.length ?? 0
  const texts: string[] = []
  for (const para of xml.split(/<\/w:p>/)) {
    const runs = [...para.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => decodeXml(m[1] ?? ''))
    if (runs.length) texts.push(runs.join(''))
  }
  const fullText = texts.join('\n')
  const words = fullText.split(/\s+/).filter(Boolean).length
  const size = xml.match(/<w:pgSz[^>]*w:w="(\d+)"[^>]*w:h="(\d+)"/)
  const twipsToMm = (t: string) => Math.round((Number(t) / 1440) * 25.4)
  return {
    kind: 'document',
    paragraphs,
    words,
    preview: fullText.slice(0, 600),
    pageSize: size ? { widthMm: twipsToMm(size[1]!), heightMm: twipsToMm(size[2]!) } : undefined
  }
}

async function summarizeXlsx(bytes: Uint8Array): Promise<FileSummary> {
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.load(bytes as unknown as ArrayBuffer)
  } catch (err) {
    throw new AstraError('corrupt', 'El libro de Excel está dañado y no se puede leer.', String(err))
  }
  return {
    kind: 'spreadsheet',
    sheets: wb.worksheets.map((ws) => ({ name: ws.name, rows: ws.actualRowCount, columns: ws.actualColumnCount }))
  }
}

async function summarizePptx(zip: JSZip): Promise<FileSummary> {
  const presentation = await readPart(zip, 'ppt/presentation.xml')
  const slides = presentation.match(/<p:sldId\s/g)?.length ?? 0
  const size = presentation.match(/<p:sldSz[^>]*cx="(\d+)"[^>]*cy="(\d+)"/)
  const emuToIn = (v: string) => Math.round((Number(v) / 914400) * 100) / 100
  return {
    kind: 'presentation',
    slides,
    widthIn: size ? emuToIn(size[1]!) : undefined,
    heightIn: size ? emuToIn(size[2]!) : undefined
  }
}

async function summarizePdf(bytes: Uint8Array): Promise<FileSummary> {
  try {
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
    return { kind: 'pdf', pages: pdf.getPageCount(), title: pdf.getTitle() || undefined, encrypted: false }
  } catch (err) {
    if (err instanceof EncryptedPDFError) {
      // Se puede visualizar si solo tiene contraseña de permisos; pdf.js decide al renderizar.
      const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }).catch(() => null)
      return { kind: 'pdf', pages: pdf?.getPageCount() ?? 0, encrypted: true }
    }
    throw new AstraError('corrupt', 'El PDF está dañado y no se puede leer.', String(err))
  }
}

function summarizeCsv(bytes: Uint8Array, fileName: string): FileSummary {
  let text = new TextDecoder('utf-8').decode(bytes)
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const lines = text.split(/\r?\n/).filter((l) => l.length > 0)
  const first = lines[0] ?? ''
  const delimiter = [';', ',', '\t'].reduce((best, d) => (first.split(d).length > first.split(best).length ? d : best), ',')
  const columns = lines.reduce((m, l) => Math.max(m, l.split(delimiter).length), 0)
  const name = fileName.replace(/\.csv$/i, '')
  return { kind: 'spreadsheet', sheets: [{ name, rows: lines.length, columns }] }
}

export interface Inspection extends Detection {
  summary: FileSummary
}

/** Detecta el formato y extrae un resumen real del contenido. Valida el archivo de paso. */
export async function inspectFile(bytes: Uint8Array, fileName: string): Promise<Inspection> {
  const detection = await detectFormat(bytes, fileName)
  const { format, zip } = detection
  if (format.support === 'unsupported') {
    throw new AstraError('unsupported', `${format.label}: este formato todavía no se puede abrir en Astra Archives.`)
  }
  let summary: FileSummary
  switch (format.id) {
    case 'docx':
      summary = await summarizeDocx(zip!)
      break
    case 'xlsx':
      summary = await summarizeXlsx(bytes)
      break
    case 'pptx':
      summary = await summarizePptx(zip!)
      break
    case 'pdf':
      summary = await summarizePdf(bytes)
      break
    case 'csv':
      summary = summarizeCsv(bytes, fileName)
      break
    default:
      throw new AstraError('unsupported', `${format.label}: este formato todavía no se puede abrir.`)
  }
  return { ...detection, summary }
}
