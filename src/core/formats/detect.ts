import JSZip from 'jszip'
import type { FormatInfo } from '@shared/types'
import { AstraError } from '../errors'
import { FORMATS, extensionOf, formatFromExtension } from './registry'

export interface Detection {
  format: FormatInfo
  /** Paquete ZIP ya abierto (OOXML/ODF) para no descomprimir dos veces. */
  zip?: JSZip
  warnings: string[]
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] // %PDF-
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04] // PK..
const ZIP_EMPTY_MAGIC = [0x50, 0x4b, 0x05, 0x06]
const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]

/** Tamaño máximo que se intenta abrir de una vez (los archivos grandes llegarán con apertura progresiva). */
export const MAX_OPEN_BYTES = 512 * 1024 * 1024

function startsWith(bytes: Uint8Array, magic: number[], offset = 0): boolean {
  if (bytes.length < offset + magic.length) return false
  return magic.every((b, i) => bytes[offset + i] === b)
}

/** La especificación PDF permite basura antes de %PDF- dentro del primer KB. */
function findPdfHeader(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length - PDF_MAGIC.length, 1024)
  for (let i = 0; i <= limit; i++) if (startsWith(bytes, PDF_MAGIC, i)) return true
  return false
}

/** Busca un texto codificado en UTF-16LE (nombres de flujo dentro de un contenedor CFB). */
function containsUtf16(bytes: Uint8Array, text: string): boolean {
  const needle = new Uint8Array(text.length * 2)
  for (let i = 0; i < text.length; i++) needle[i * 2] = text.charCodeAt(i)
  outer: for (let i = 0; i <= bytes.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer
    return true
  }
  return false
}

function looksLikeText(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, Math.min(bytes.length, 4096))
  for (const b of sample) if (b === 0) return false
  return true
}

async function detectZip(bytes: Uint8Array, fileName: string): Promise<Detection> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch (err) {
    throw new AstraError(
      'corrupt',
      'El archivo está dañado: su estructura comprimida no se puede leer.',
      err instanceof Error ? err.message : String(err)
    )
  }

  // OpenDocument: el primer archivo se llama "mimetype" y declara el tipo.
  const mimetype = zip.file('mimetype')
  if (mimetype) {
    const mime = (await mimetype.async('string')).trim()
    if (mime === 'application/vnd.oasis.opendocument.text') return { format: FORMATS.odt, zip, warnings: [] }
    if (mime === 'application/vnd.oasis.opendocument.spreadsheet') return { format: FORMATS.ods, zip, warnings: [] }
    if (mime === 'application/vnd.oasis.opendocument.presentation') return { format: FORMATS.odp, zip, warnings: [] }
  }

  const contentTypes = zip.file('[Content_Types].xml')
  if (!contentTypes) {
    throw new AstraError('unsupported', 'Es un archivo comprimido, pero no es un documento de Office ni OpenDocument.')
  }
  const types = await contentTypes.async('string')
  let format: FormatInfo | null = null
  if (types.includes('wordprocessingml.document.main') || types.includes('wordprocessingml.template.main')) {
    format = FORMATS.docx
  } else if (types.includes('spreadsheetml.sheet.main') || types.includes('spreadsheetml.template.main')) {
    format = FORMATS.xlsx
  } else if (types.includes('presentationml.presentation.main') || types.includes('presentationml.template.main')) {
    format = FORMATS.pptx
  } else if (types.includes('macroEnabled')) {
    throw new AstraError(
      'unsupported',
      'Este archivo contiene macros. Astra Archives no abre archivos con macros para proteger tu equipo.'
    )
  }
  if (!format) throw new AstraError('unsupported', 'El paquete de Office no contiene un tipo de documento reconocido.')

  const warnings: string[] = []
  const ext = extensionOf(fileName)
  if (ext && ext !== format.extension) {
    warnings.push(`La extensión .${ext} no coincide con el contenido real (${format.label}).`)
  }
  return { format, zip, warnings }
}

/**
 * Identifica el formato por su contenido, no por su extensión.
 * Lanza AstraError con un código claro si el archivo está vacío, dañado, cifrado o no es compatible.
 */
export async function detectFormat(bytes: Uint8Array, fileName: string): Promise<Detection> {
  if (bytes.length === 0) throw new AstraError('empty', 'El archivo está vacío.')
  if (bytes.length > MAX_OPEN_BYTES) {
    throw new AstraError('too-large', 'El archivo supera el tamaño máximo que se puede abrir de una vez (512 MB).')
  }

  if (findPdfHeader(bytes)) {
    const warnings: string[] = []
    const ext = extensionOf(fileName)
    if (ext && ext !== 'pdf') warnings.push(`La extensión .${ext} no coincide con el contenido real (PDF).`)
    return { format: FORMATS.pdf, warnings }
  }

  if (startsWith(bytes, ZIP_MAGIC)) return detectZip(bytes, fileName)
  if (startsWith(bytes, ZIP_EMPTY_MAGIC)) throw new AstraError('corrupt', 'El archivo comprimido está vacío.')

  if (startsWith(bytes, CFB_MAGIC)) {
    if (containsUtf16(bytes, 'EncryptedPackage')) {
      throw new AstraError(
        'encrypted',
        'El documento de Office está protegido con contraseña. Esta versión todavía no puede descifrarlo.'
      )
    }
    const ext = extensionOf(fileName)
    const modern = ext === 'xls' ? '.xlsx' : ext === 'ppt' ? '.pptx' : '.docx'
    throw new AstraError(
      'unsupported',
      `Es un archivo de Office 97-2003 (.${ext || 'doc'}). Guárdalo como ${modern} para abrirlo aquí.`
    )
  }

  if (extensionOf(fileName) === 'csv' && looksLikeText(bytes)) {
    return { format: FORMATS.csv, warnings: [] }
  }

  // El contenido no se parece a nada conocido: si la extensión promete un formato, está dañado.
  if (formatFromExtension(fileName)) {
    throw new AstraError('corrupt', 'El contenido del archivo no corresponde a su extensión; parece dañado.')
  }
  throw new AstraError('unsupported', 'Astra Archives no reconoce este tipo de archivo.')
}
