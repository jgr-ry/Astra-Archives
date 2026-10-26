import { makeViewport, normRot, type Viewport } from '@core/pdf/geometry'
import type { PageInst, Rect } from '@core/pdf/types'
import type { TextItem } from '@core/pdf/text'
import { loadPdf, MAX_CANVAS_PIXELS, pdfjs, type PDFDocumentProxy, type PDFPageProxy } from './pdfjs'

/**
 * Documentos abiertos en pdf.js (el archivo y los PDF de los que se insertan páginas), imágenes
 * de la sesión y utilidades para pintar cualquier página del estado: de un PDF, en blanco o
 * redactada (imagen).
 */

export interface SourceInfo {
  bytes: Uint8Array
  password?: string
  doc: PDFDocumentProxy
  /** Caja visible y rotación propia de cada página. */
  views: Rect[]
  rotations: number[]
}

export async function openSource(bytes: Uint8Array, password?: string, display?: Uint8Array | null): Promise<SourceInfo> {
  const task = loadPdf(display ? display.slice() : bytes.slice(), display ? undefined : password)
  const doc = await task.promise
  const views: Rect[] = []
  const rotations: number[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    views.push(page.view as Rect)
    rotations.push(page.rotate)
  }
  return { bytes, password, doc, views, rotations }
}

const A4: [number, number] = [595.28, 841.89]

export class PdfSession {
  sources: SourceInfo[] = []
  assets = new Map<string, Uint8Array>()
  private urls = new Map<string, string>()
  private bitmaps = new Map<string, Promise<ImageBitmap>>()
  private text = new Map<string, Promise<TextItem[]>>()

  constructor(main: SourceInfo) {
    this.sources.push(main)
  }

  addSource(s: SourceInfo): number {
    this.sources.push(s)
    return this.sources.length - 1
  }

  addAsset(bytes: Uint8Array): string {
    const id = `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
    this.assets.set(id, bytes)
    return id
  }

  assetUrl(id: string): string {
    let url = this.urls.get(id)
    if (!url) {
      const bytes = this.assets.get(id)
      if (!bytes) return ''
      const type = bytes[0] === 0x89 ? 'image/png' : 'image/jpeg'
      url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
      this.urls.set(id, url)
    }
    return url
  }

  /** Caja visible de la página en espacio de usuario. */
  view(inst: PageInst): Rect {
    if (inst.src === -1) {
      const [w, h] = inst.size ?? A4
      return [0, 0, w, h]
    }
    return this.sources[inst.src]?.views[inst.index] ?? [0, 0, ...A4]
  }

  /** Rotación con la que se ve la página (la suya más la añadida). */
  rotation(inst: PageInst): number {
    const base = inst.src === -1 ? 0 : (this.sources[inst.src]?.rotations[inst.index] ?? 0)
    return normRot(base + inst.rotate)
  }

  viewport(inst: PageInst, scale: number, rotation = this.rotation(inst)): Viewport {
    return makeViewport(this.view(inst), rotation, scale)
  }

  async page(inst: PageInst): Promise<PDFPageProxy | null> {
    if (inst.src < 0) return null
    const s = this.sources[inst.src]
    return s ? s.doc.getPage(inst.index + 1) : null
  }

  /**
   * Pinta la página en un lienzo. `rotation` 'visual' = como se ve; 'none' = sin girar
   * (espacio de usuario, para redactar). `print` incluye los campos de formulario con intención
   * de impresión; `widgets` los pinta también en pantalla (páginas sin capa de formulario propia).
   */
  async render(
    inst: PageInst,
    scale: number,
    opts: {
      rotation?: 'visual' | 'none'
      print?: boolean
      widgets?: boolean
      canvas?: HTMLCanvasElement
      signal?: { cancelled: boolean; task?: { cancel(): void } }
    } = {}
  ): Promise<{ canvas: HTMLCanvasElement; viewport: Viewport }> {
    const rotation = opts.rotation === 'none' ? 0 : this.rotation(inst)
    const vp = this.viewport(inst, scale, rotation)
    let ratio = 1
    if (vp.width * vp.height > MAX_CANVAS_PIXELS) ratio = Math.sqrt(MAX_CANVAS_PIXELS / (vp.width * vp.height))
    const canvas = opts.canvas ?? document.createElement('canvas')
    canvas.width = Math.max(1, Math.floor(vp.width * ratio))
    canvas.height = Math.max(1, Math.floor(vp.height * ratio))
    const ctx = canvas.getContext('2d')!
    if (inst.raster) {
      const bmp = await this.bitmap(inst.raster)
      ctx.save()
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      // La imagen está en el sentido de la página sin girar: se gira como la vista.
      ctx.translate(canvas.width / 2, canvas.height / 2)
      ctx.rotate((rotation * Math.PI) / 180)
      const swap = rotation % 180 !== 0
      const w = swap ? canvas.height : canvas.width
      const h = swap ? canvas.width : canvas.height
      ctx.drawImage(bmp, -w / 2, -h / 2, w, h)
      ctx.restore()
      return { canvas, viewport: vp }
    }
    const page = await this.page(inst)
    if (!page) {
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      return { canvas, viewport: vp }
    }
    const pv = page.getViewport({ scale, rotation })
    const task = page.render({
      canvas,
      viewport: pv,
      transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
      annotationMode: opts.print || opts.widgets ? pdfjs.AnnotationMode.ENABLE : pdfjs.AnnotationMode.ENABLE_FORMS,
      intent: opts.print ? 'print' : 'display'
    })
    if (opts.signal) opts.signal.task = task
    await task.promise
    return { canvas, viewport: vp }
  }

  private bitmap(id: string): Promise<ImageBitmap> {
    let p = this.bitmaps.get(id)
    if (!p) {
      const bytes = this.assets.get(id)
      p = bytes ? createImageBitmap(new Blob([bytes as BlobPart])) : Promise.reject(new Error('Falta la imagen'))
      this.bitmaps.set(id, p)
    }
    return p
  }

  /** Fragmentos de texto de la página (vacío en páginas en blanco o redactadas). */
  textItems(inst: PageInst): Promise<TextItem[]> {
    if (inst.src < 0 || inst.raster) return Promise.resolve([])
    const key = `${inst.src}:${inst.index}`
    let p = this.text.get(key)
    if (!p) {
      p = (async () => {
        const page = await this.page(inst)
        if (!page) return []
        const tc = await page.getTextContent()
        const out: TextItem[] = []
        for (const it of tc.items) {
          if (!('str' in it) || !it.str) continue
          const t = it.transform as number[]
          out.push({ str: it.str, x: t[4]!, y: t[5]!, w: it.width, h: it.height || Math.hypot(t[2]!, t[3]!) || 10 })
        }
        return out
      })().catch(() => [])
      this.text.set(key, p)
    }
    return p
  }

  async destroy() {
    for (const url of this.urls.values()) URL.revokeObjectURL(url)
    for (const s of this.sources) await s.doc.loadingTask.destroy().catch(() => undefined)
  }
}

/** PNG de un lienzo. */
export function canvasPng(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject) : reject(new Error('No se pudo crear la imagen'))), 'image/png')
  )
}

/** Cede el hilo a la interfaz entre páginas en tareas largas. */
export const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0))
