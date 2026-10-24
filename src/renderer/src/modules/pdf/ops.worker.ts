import { buildDocument, type BuildInput } from '@core/pdf/build'
import { PdfPasswordError } from '@core/pdf/lowlevel'
import {
  batchProcess,
  compressPdf,
  imagesToPdf,
  inspectPdf,
  mergePdfs,
  splitPdf,
  textChunks,
  type BatchOptions,
  type ImageCandidate,
  type ImageInput,
  type NamedPdf,
  type PaperSize,
  type Recompressor
} from '@core/pdf/ops'
import type { SourceDoc } from '@core/pdf/types'

/**
 * Operaciones pesadas con pdf-lib fuera del hilo de la interfaz: abrir, construir al guardar,
 * unir, dividir, comprimir (con OffscreenCanvas para las imágenes) y lotes.
 */
export type Request =
  | { op: 'inspect'; source: SourceDoc }
  | { op: 'build'; input: BuildInput }
  | { op: 'merge'; files: NamedPdf[] }
  | { op: 'split'; bytes: Uint8Array; groups: number[][] }
  | { op: 'images'; images: ImageInput[]; paper: PaperSize; margin: number }
  | { op: 'compress'; bytes: Uint8Array; images: ImageOptions | null }
  | { op: 'batch'; file: NamedPdf; options: BatchOptions; images: ImageOptions | null }
  | { op: 'chunks'; bytes: Uint8Array }

export interface ImageOptions {
  /** Lado mayor máximo en píxeles. */
  maxSide: number
  /** Calidad JPEG 0–1. */
  quality: number
}

const scope = self as unknown as {
  postMessage(message: unknown, transfer?: Transferable[]): void
  onmessage: ((e: MessageEvent<Request & { id: number }>) => void) | null
}

function recompressor(opts: ImageOptions): Recompressor {
  return async (img: ImageCandidate) => {
    let bitmap: ImageBitmap
    if (img.kind === 'jpeg') {
      bitmap = await createImageBitmap(new Blob([img.bytes as BlobPart], { type: 'image/jpeg' }))
    } else {
      const px = img.width * img.height
      const rgba = new Uint8ClampedArray(px * 4)
      for (let i = 0, j = 0; i < px; i++) {
        if (img.channels === 3) {
          rgba[i * 4] = img.bytes[j++]!
          rgba[i * 4 + 1] = img.bytes[j++]!
          rgba[i * 4 + 2] = img.bytes[j++]!
        } else {
          const g = img.bytes[j++]!
          rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = g
        }
        rgba[i * 4 + 3] = 255
      }
      bitmap = await createImageBitmap(new ImageData(rgba, img.width, img.height))
    }
    const side = Math.max(bitmap.width, bitmap.height)
    // Solo se tocan las imágenes más grandes de lo pedido: reducir, no recodificar por recodificar.
    if (side <= opts.maxSide) {
      bitmap.close()
      return null
    }
    const k = opts.maxSide / side
    const w = Math.max(1, Math.round(bitmap.width * k))
    const h = Math.max(1, Math.round(bitmap.height * k))
    const canvas = new OffscreenCanvas(w, h)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, w, h)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, w, h)
    bitmap.close()
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: opts.quality })
    return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: w, height: h, channels: 3 }
  }
}

async function handle(req: Request): Promise<{ result: unknown; transfer: Transferable[] }> {
  switch (req.op) {
    case 'inspect': {
      const r = await inspectPdf(req.source)
      return { result: r, transfer: r.display ? [r.display.buffer] : [] }
    }
    case 'build': {
      const b = await buildDocument(req.input)
      return { result: b, transfer: [b.buffer] }
    }
    case 'merge': {
      const b = await mergePdfs(req.files)
      return { result: b, transfer: [b.buffer] }
    }
    case 'split': {
      const parts = await splitPdf(req.bytes, req.groups)
      return { result: parts, transfer: parts.map((p) => p.buffer) }
    }
    case 'images': {
      const b = await imagesToPdf(req.images, { paper: req.paper, margin: req.margin })
      return { result: b, transfer: [b.buffer] }
    }
    case 'compress': {
      const r = await compressPdf(req.bytes, req.images ? recompressor(req.images) : undefined)
      return { result: r, transfer: [r.bytes.buffer] }
    }
    case 'batch': {
      const b = await batchProcess(req.file, req.options, req.images ? recompressor(req.images) : undefined)
      return { result: b, transfer: [b.buffer] }
    }
    case 'chunks':
      return { result: await textChunks(req.bytes), transfer: [] }
  }
}

scope.onmessage = async (e) => {
  const { id, ...req } = e.data
  try {
    const { result, transfer } = await handle(req as Request)
    scope.postMessage({ id, ok: true, result }, transfer as Transferable[])
  } catch (err) {
    scope.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      password: err instanceof PdfPasswordError ? { retry: err.retry } : undefined
    })
  }
}
