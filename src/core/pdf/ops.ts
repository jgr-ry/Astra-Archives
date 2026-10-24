import { PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, decodePDFRawStream, extractPageContents } from '@cantoo/pdf-lib'
import { takeAstraItems } from './annotations'
import { buildDocument, embedImage, finish } from './build'
import { encryptionInfo, openPdf } from './lowlevel'
import { permissionsFromFlags } from './security'
import type { TextItem } from './text'
import { emptyState, initialPages, type Item, type Permissions, type Security, type SourceDoc, type Stamp, type Watermark } from './types'

/** Operaciones sobre archivos completos: unir, dividir, imágenes a PDF, comprimir, lotes. */

export interface NamedPdf {
  name: string
  bytes: Uint8Array
  password?: string
}

/** Une varios PDF en el orden dado. Los formularios de los originales no se conservan como campos. */
export async function mergePdfs(files: NamedPdf[]): Promise<Uint8Array> {
  if (files.length < 2) throw new Error('Elige al menos dos PDF para unir.')
  const out = await PDFDocument.create()
  for (const f of files) {
    let src: PDFDocument
    try {
      src = await openPdf(f.bytes, f.password)
    } catch (err) {
      throw new Error(`«${f.name}»: ${err instanceof Error ? err.message : String(err)}`)
    }
    const pages = await out.copyPages(src, src.getPageIndices())
    for (const p of pages) out.addPage(p)
  }
  return finish(out, null)
}

/** Un PDF nuevo por grupo de páginas (índices 0-based). */
export async function splitPdf(bytes: Uint8Array, groups: number[][], password?: string): Promise<Uint8Array[]> {
  const src = await openPdf(bytes, password)
  const total = src.getPageCount()
  const out: Uint8Array[] = []
  for (const g of groups) {
    if (!g.length) continue
    if (g.some((i) => i < 0 || i >= total)) throw new Error('Hay páginas fuera del documento.')
    const doc = await PDFDocument.create()
    const pages = await doc.copyPages(src, g)
    for (const p of pages) doc.addPage(p)
    out.push(await finish(doc, null))
  }
  return out
}

export interface ImageInput {
  name: string
  /** PNG o JPEG (la interfaz convierte antes los demás formatos). */
  bytes: Uint8Array
}

export type PaperSize = 'fit' | 'a4' | 'letter'

/** Una página por imagen. `fit`: la página mide lo que la imagen a 96 ppp. */
export async function imagesToPdf(images: ImageInput[], options: { paper: PaperSize; margin: number }): Promise<Uint8Array> {
  if (!images.length) throw new Error('Elige al menos una imagen.')
  const doc = await PDFDocument.create()
  for (const im of images) {
    let img
    try {
      img = await embedImage(doc, im.bytes)
    } catch (err) {
      throw new Error(`«${im.name}»: ${err instanceof Error ? err.message : String(err)}`)
    }
    const iw = (img.width * 72) / 96
    const ih = (img.height * 72) / 96
    let pw: number
    let ph: number
    if (options.paper === 'fit') {
      pw = iw + options.margin * 2
      ph = ih + options.margin * 2
    } else {
      const [a, b] = options.paper === 'a4' ? [595.28, 841.89] : [612, 792]
      // Orientación de la página según la imagen.
      ;[pw, ph] = iw > ih ? [b, a] : [a, b]
    }
    const page = doc.addPage([pw, ph])
    const scale = Math.min((pw - options.margin * 2) / iw, (ph - options.margin * 2) / ih, options.paper === 'fit' ? 1 : Infinity)
    const w = iw * scale
    const h = ih * scale
    page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h })
  }
  return finish(doc, null)
}

export interface ImageCandidate {
  /** 'jpeg' = bytes JPEG tal cual; 'raw' = píxeles RGB o grises de 8 bits sin comprimir. */
  kind: 'jpeg' | 'raw'
  bytes: Uint8Array
  width: number
  height: number
  channels: 1 | 3
}

export type Recompressor = (img: ImageCandidate) => Promise<{ jpeg: Uint8Array; width: number; height: number; channels: 1 | 3 } | null>

export interface CompressReport {
  before: number
  after: number
  imagesFound: number
  imagesReduced: number
}

/**
 * Reescribe el PDF con flujos de objetos y sin objetos sobrantes y, si se da `recompress`,
 * vuelve a codificar como JPEG las imágenes que lo admiten (JPEG y RGB/grises de 8 bits sin
 * máscara). Solo se sustituye una imagen si la nueva ocupa menos.
 */
export async function compressPdf(bytes: Uint8Array, recompress?: Recompressor, password?: string): Promise<{ bytes: Uint8Array; report: CompressReport }> {
  const doc = await openPdf(bytes, password)
  let found = 0
  let reduced = 0
  if (recompress) {
    const seen: [PDFRef, PDFRawStream][] = []
    const masks = new Set<string>()
    for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFRawStream) || obj.dict.get(PDFName.of('Subtype'))?.toString() !== '/Image') continue
      seen.push([ref, obj])
      const sm = obj.dict.get(PDFName.of('SMask'))
      if (sm instanceof PDFRef) masks.add(sm.tag)
    }
    for (const [ref, stream] of seen) {
      // Las máscaras de transparencia no cuentan como imágenes (se dejan tal cual).
      if (masks.has(ref.tag)) continue
      found++
      const cand = candidate(doc, stream)
      if (!cand) continue
      const res = await recompress(cand)
      if (!res || res.jpeg.length >= stream.contents.length) continue
      const dict = stream.dict.clone(doc.context) as PDFDict
      dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'))
      dict.delete(PDFName.of('DecodeParms'))
      dict.set(PDFName.of('Width'), PDFNumber.of(res.width))
      dict.set(PDFName.of('Height'), PDFNumber.of(res.height))
      dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8))
      dict.set(PDFName.of('ColorSpace'), PDFName.of(res.channels === 1 ? 'DeviceGray' : 'DeviceRGB'))
      dict.set(PDFName.of('Length'), PDFNumber.of(res.jpeg.length))
      doc.context.assign(ref, PDFRawStream.of(dict, res.jpeg))
      reduced++
    }
  }
  const out = await finish(doc, null)
  return { bytes: out, report: { before: bytes.length, after: out.length, imagesFound: found, imagesReduced: reduced } }
}

function colorChannels(doc: PDFDocument, cs: unknown): 1 | 3 | null {
  const v = doc.context.lookup(cs as never)
  const name = v?.toString()
  if (name === '/DeviceRGB') return 3
  if (name === '/DeviceGray') return 1
  // [/ICCBased ref] con N 1 o 3
  const arr = v as { asArray?: () => unknown[] }
  if (arr?.asArray) {
    const [kind, prof] = arr.asArray()
    if (kind?.toString() === '/ICCBased') {
      const p = doc.context.lookup(prof as never) as { dict?: PDFDict } | undefined
      const nn = p?.dict?.get(PDFName.of('N'))
      const num = nn instanceof PDFNumber ? nn.asNumber() : 0
      if (num === 3) return 3
      if (num === 1) return 1
    }
  }
  return null
}

function candidate(doc: PDFDocument, s: PDFRawStream): ImageCandidate | null {
  const d = s.dict
  if (d.get(PDFName.of('SMask')) || d.get(PDFName.of('Mask')) || d.get(PDFName.of('Decode')) || d.get(PDFName.of('ImageMask'))) return null
  const w = d.get(PDFName.of('Width'))
  const h = d.get(PDFName.of('Height'))
  const bpc = d.get(PDFName.of('BitsPerComponent'))
  if (!(w instanceof PDFNumber) || !(h instanceof PDFNumber)) return null
  const channels = colorChannels(doc, d.get(PDFName.of('ColorSpace')))
  if (!channels) return null
  const filter = doc.context.lookup(d.get(PDFName.of('Filter')))
  const filters = filter ? ((filter as { asArray?: () => unknown[] }).asArray?.() ?? [filter]).map((f) => String(f)) : []
  if (filters.length === 1 && filters[0] === '/DCTDecode') {
    return { kind: 'jpeg', bytes: s.contents, width: w.asNumber(), height: h.asNumber(), channels }
  }
  if (!(bpc instanceof PDFNumber) || bpc.asNumber() !== 8) return null
  if (!filters.every((f) => f === '/FlateDecode')) return null
  try {
    const raw = decodePDFRawStream(s).decode()
    if (raw.length < w.asNumber() * h.asNumber() * channels) return null
    return { kind: 'raw', bytes: raw, width: w.asNumber(), height: h.asNumber(), channels }
  } catch {
    return null
  }
}

/** Lo que se puede aplicar a muchos archivos a la vez. */
export interface BatchOptions {
  rotate: number
  watermark: Omit<Watermark, 'id' | 'from' | 'to'> | null
  stamp: Omit<Stamp, 'id' | 'from' | 'to' | 'startAt'> | null
  security: Security | null
  compress: boolean
}

export async function batchProcess(file: NamedPdf, opts: BatchOptions, recompress?: Recompressor): Promise<Uint8Array> {
  const doc = await openPdf(file.bytes, file.password)
  const count = doc.getPageCount()
  const state = emptyState(initialPages(count).map((p) => ({ ...p, rotate: opts.rotate })))
  if (opts.watermark) state.watermarks.push({ ...opts.watermark, id: 'w', from: 1, to: null })
  if (opts.stamp) state.stamps.push({ ...opts.stamp, id: 's', from: 1, to: null, startAt: 1 })
  // Las anotaciones propias se conservan tal cual (se vuelven a escribir).
  const items = takeAstraItems(doc)
  items.forEach((list, index) => (state.items[`p${index}`] = list))
  let bytes = await buildDocument({ sources: [{ bytes: file.bytes, password: file.password }], state, assets: {} })
  if (opts.compress) bytes = (await compressPdf(bytes, recompress)).bytes
  if (opts.security) {
    const d = await openPdf(bytes)
    bytes = await finish(d, opts.security)
  }
  return bytes
}

export interface Inspection {
  pages: number
  /** Los elementos editables guardados por Astra Archives, por índice de página. */
  items: Record<number, Item[]>
  /** El PDF sin esas anotaciones (para mostrarlo sin duplicarlas); null si no había ninguna. */
  display: Uint8Array | null
  encrypted: boolean
  permissions: Permissions
  hasForm: boolean
}

/** Lo necesario para abrir un PDF en el editor. */
export async function inspectPdf(source: SourceDoc): Promise<Inspection> {
  const info = await encryptionInfo(source.bytes).catch(() => ({ encrypted: false, permissionsFlags: null }))
  const doc = await openPdf(source.bytes, source.password)
  const pages = doc.getPageCount()
  const hasForm = !!doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)
  const found = takeAstraItems(doc)
  const items: Record<number, Item[]> = {}
  found.forEach((list, i) => (items[i] = list))
  const display = found.size ? await doc.save({ useObjectStreams: true, updateFieldAppearances: false, addDefaultPage: false }) : null
  return { pages, items, display, encrypted: info.encrypted, permissions: permissionsFromFlags(info.permissionsFlags), hasForm }
}

/** Página en blanco del tamaño dado, como PDF de una página (para insertar). */
export async function blankPdf(size: [number, number]): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.addPage(size)
  return doc.save()
}

/**
 * Fragmentos de texto tal como están en el contenido (un fragmento por operador de texto), con su
 * posición. pdf.js une los fragmentos de una misma línea; para reconocer columnas hace falta
 * separarlos. El ancho es una estimación (medio cuerpo por carácter).
 */
export async function textChunks(bytes: Uint8Array, password?: string): Promise<TextItem[][]> {
  const doc = await openPdf(bytes, password)
  return doc.getPages().map((page) => {
    try {
      return extractPageContents(page.node).flatMap((a) => {
        if (a.kind !== 'text') return []
        const str = a.getText().replace(/[\r\n]+$/g, '')
        if (!str.trim()) return []
        return [{ str, x: a.x, y: a.y, w: str.length * a.fontSize * 0.5, h: a.fontSize }]
      })
    } catch {
      return []
    }
  })
}
