import { createWorker, OEM, type Worker as TesseractWorker } from 'tesseract.js'
import type { OcrPage, PageInst } from '@core/pdf/types'
import { Cancelled } from './raster'
import type { PdfSession } from './session'

/**
 * Reconocimiento de texto local con tesseract.js. El motor (WASM), el worker y los idiomas
 * (español e inglés) se sirven desde la carpeta de la aplicación: no se usa Internet.
 */

const OCR_DPI = 220

const asset = (p: string) => new URL(p, document.baseURI).href

export interface OcrJob {
  /** Avance global 0–1 y texto de estado. */
  onProgress(p: number, label: string): void
}

export class OcrRunner {
  private worker: TesseractWorker | null = null
  private cancelled = false
  private page = 0
  private total = 1

  async start(langs: string[], job: OcrJob): Promise<void> {
    this.worker = await createWorker(langs, OEM.LSTM_ONLY, {
      workerPath: asset('ocr/worker.min.js'),
      corePath: asset('ocr/core'),
      langPath: asset('ocr/lang'),
      gzip: true,
      workerBlobURL: false,
      cacheMethod: 'none',
      logger: (m) => {
        if (m.status === 'recognizing text') job.onProgress((this.page + m.progress) / this.total, `Reconociendo la página ${this.page + 1} de ${this.total}…`)
      },
      errorHandler: () => undefined
    })
    if (this.cancelled) throw new Cancelled()
  }

  /** Reconoce las páginas y devuelve las palabras en espacio de usuario de cada una. */
  async run(session: PdfSession, pages: PageInst[], job: OcrJob): Promise<Record<string, OcrPage>> {
    const out: Record<string, OcrPage> = {}
    this.total = pages.length
    for (const [k, inst] of pages.entries()) {
      if (this.cancelled || !this.worker) throw new Cancelled()
      this.page = k
      job.onProgress(k / pages.length, `Preparando la página ${k + 1} de ${pages.length}…`)
      const { canvas, viewport } = await session.render(inst, OCR_DPI / 72, { print: true })
      const kx = viewport.width / canvas.width
      const ky = viewport.height / canvas.height
      let data
      try {
        ;({ data } = await this.worker.recognize(canvas, {}, { blocks: true, text: false }))
      } catch (err) {
        if (this.cancelled) throw new Cancelled()
        throw err
      } finally {
        canvas.width = canvas.height = 0
      }
      const words: OcrPage['words'] = []
      for (const block of data.blocks ?? [])
        for (const para of block.paragraphs)
          for (const line of para.lines)
            for (const w of line.words) {
              const text = w.text.trim()
              if (!text || w.confidence < 30) continue
              const { x0, y0, x1, y1 } = w.bbox
              words.push({ text, rect: viewport.rectToPdf([x0 * kx, y0 * ky, x1 * kx, y1 * ky]) })
            }
      out[inst.id] = { rot: session.rotation(inst), words }
    }
    job.onProgress(1, 'Terminado')
    return out
  }

  async cancel() {
    this.cancelled = true
    await this.worker?.terminate().catch(() => undefined)
    this.worker = null
  }

  async stop() {
    await this.worker?.terminate().catch(() => undefined)
    this.worker = null
  }
}
