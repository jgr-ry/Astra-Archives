import {
  decodePDFRawStream,
  EncryptedPDFError,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  type PDFFont,
  type PDFPage
} from '@cantoo/pdf-lib'
import type { Color, Rect } from './types'

/** Utilidades de bajo nivel sobre pdf-lib compartidas por las operaciones del módulo. */

export class PdfPasswordError extends Error {
  constructor(readonly retry: boolean) {
    super(retry ? 'La contraseña no es correcta.' : 'El PDF está protegido con contraseña.')
    this.name = 'PdfPasswordError'
  }
}

/**
 * Abre un PDF con pdf-lib. Los archivos cifrados se descifran con la contraseña (o con la
 * contraseña vacía si solo tienen restricciones). Lanza `PdfPasswordError` si hace falta otra.
 */
export async function openPdf(bytes: Uint8Array, password?: string): Promise<PDFDocument> {
  const options = { updateMetadata: false, ignoreEncryption: false }
  try {
    return await PDFDocument.load(bytes, options)
  } catch (err) {
    if (!(err instanceof EncryptedPDFError)) throw err
  }
  for (const pw of password === undefined ? [''] : [password, '']) {
    try {
      const doc = await PDFDocument.load(bytes, { ...options, password: pw })
      if (!doc.isEncrypted) return doc
    } catch {
      // Se prueba la siguiente.
    }
  }
  throw new PdfPasswordError(password !== undefined)
}

/** Información de cifrado sin descifrar: si hay contraseña y qué permisos declara. */
export async function encryptionInfo(bytes: Uint8Array): Promise<{ encrypted: boolean; permissionsFlags: number | null }> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })
  const enc = doc.context.lookup(doc.context.trailerInfo.Encrypt)
  if (!(enc instanceof PDFDict)) return { encrypted: false, permissionsFlags: null }
  const p = enc.lookup(PDFName.of('P'))
  return { encrypted: true, permissionsFlags: p instanceof PDFNumber ? p.asNumber() : null }
}

/**
 * Borra los objetos que ya no son alcanzables desde el catálogo ni desde Info: páginas
 * eliminadas, contenido sustituido al redactar, el diccionario de cifrado tras descifrar…
 * pdf-lib escribe todos los objetos del contexto, así que sin esto «borrar» no borraría.
 */
export function collectGarbage(doc: PDFDocument): number {
  const ctx = doc.context
  const seen = new Set<string>()
  const stack: unknown[] = [ctx.trailerInfo.Root, ctx.trailerInfo.Info]
  while (stack.length) {
    const o = stack.pop()
    if (o instanceof PDFRef) {
      if (seen.has(o.tag)) continue
      seen.add(o.tag)
      stack.push(ctx.lookup(o))
    } else if (o instanceof PDFDict) {
      for (const [, v] of o.entries()) stack.push(v)
    } else if (o instanceof PDFArray) {
      for (const v of o.asArray()) stack.push(v)
    } else if (o instanceof PDFStream) {
      stack.push(o.dict)
    }
  }
  let removed = 0
  for (const [ref] of ctx.enumerateIndirectObjects()) {
    if (!seen.has(ref.tag)) {
      ctx.delete(ref)
      removed++
    }
  }
  return removed
}

/** Número compacto para operadores de contenido. */
export function n(v: number): string {
  if (!Number.isFinite(v)) return '0'
  const r = Math.round(v * 1000) / 1000
  return Object.is(r, -0) ? '0' : String(r)
}

export function rgbOp(c: Color, stroke: boolean): string {
  return `${n(c[0])} ${n(c[1])} ${n(c[2])} ${stroke ? 'RG' : 'rg'}`
}

/** Cadena de texto para diccionarios (UTF-16 si hace falta). */
export function textString(s: string): PDFHexString {
  return PDFHexString.fromText(s)
}

const charsets = new WeakMap<PDFFont, Set<number>>()

/**
 * Las fuentes estándar solo cubren WinAnsi (todo el español, sí; emojis o caracteres asiáticos,
 * no). Lo que no se puede codificar se sustituye por «?» en lugar de dibujar otra cosa.
 */
export function safeText(font: PDFFont, text: string): string {
  let set = charsets.get(font)
  if (!set) charsets.set(font, (set = new Set(font.getCharacterSet())))
  let out = ''
  for (const ch of text.normalize('NFC')) {
    if (ch === '\n' || ch === '\r') out += ch
    else if (ch === '\t') out += ' '
    else out += set.has(ch.codePointAt(0)!) ? ch : '?'
  }
  return out
}

/** Texto codificado para el operador Tj (hex). */
export function encodeTj(font: PDFFont, text: string): string {
  return font.encodeText(safeText(font, text)).toString()
}

/** Divide un texto en líneas que caben en `width` puntos. */
export function wrapText(font: PDFFont, text: string, size: number, width: number): string[] {
  const lines: string[] = []
  for (const para of safeText(font, text).split(/\r?\n/)) {
    const words = para.split(/(\s+)/)
    let line = ''
    for (const w of words) {
      const candidate = line + w
      if (!line || font.widthOfTextAtSize(candidate.trimEnd(), size) <= width) {
        line = candidate
        continue
      }
      lines.push(line.trimEnd())
      line = w.trimStart()
      // Palabra más larga que la línea: se corta por caracteres.
      while (line && font.widthOfTextAtSize(line, size) > width && line.length > 1) {
        let cut = line.length - 1
        while (cut > 1 && font.widthOfTextAtSize(line.slice(0, cut), size) > width) cut--
        lines.push(line.slice(0, cut))
        line = line.slice(cut)
      }
    }
    lines.push(line.trimEnd())
  }
  return lines
}

/** Caja visible (CropBox recortada a MediaBox) de una página, en espacio de usuario. */
export function pageView(page: PDFPage): Rect {
  const m = page.getMediaBox()
  const media: Rect = [m.x, m.y, m.x + m.width, m.y + m.height]
  const c = page.getCropBox()
  const crop: Rect = [c.x, c.y, c.x + c.width, c.y + c.height]
  const r: Rect = [Math.max(media[0], crop[0]), Math.max(media[1], crop[1]), Math.min(media[2], crop[2]), Math.min(media[3], crop[3])]
  return r[2] > r[0] && r[3] > r[1] ? r : media
}

/** Añade contenido al final de la página (el original queda envuelto en q … Q por pdf-lib). */
export function appendContent(page: PDFPage, content: string) {
  const ctx = page.doc.context
  page.node.normalize()
  const ref = ctx.register(ctx.flateStream(content))
  page.node.addContentStream(ref)
}

/** Nombre de recurso de página para un objeto (fuente, imagen o estado gráfico). */
export function pageResource(page: PDFPage, kind: 'Font' | 'XObject' | 'ExtGState', tag: string, ref: PDFRef): string {
  const node = page.node
  if (kind === 'Font') return node.newFontDictionary(tag, ref).decodeText()
  if (kind === 'XObject') return node.newXObject(tag, ref).decodeText()
  return node.newExtGState(tag, ref).decodeText()
}

/** Todos los flujos del documento decodificados como texto latin1 (para pruebas y auditoría). */
export function decodedStreams(doc: PDFDocument): string[] {
  const out: string[] = []
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      try {
        const data = decodePDFRawStream(obj).decode()
        out.push(latin1(data))
      } catch {
        out.push(latin1(obj.contents))
      }
    }
  }
  return out
}

export function latin1(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return s
}
