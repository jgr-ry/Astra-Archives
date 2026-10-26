import { rectsIntersect } from '@core/pdf/geometry'
import type { PdfEditState } from '@core/pdf/types'
import { canvasPng, openSource, PdfSession, yieldToUi } from './session'

/** Resolución de las páginas redactadas (convertidas en imagen). */
export const REDACT_DPI = 200

export interface Progress {
  (done: number, total: number): void
}

export class Cancelled extends Error {
  constructor() {
    super('Cancelado')
    this.name = 'Cancelled'
  }
}

/**
 * Aplica las zonas marcadas: cada página afectada se pinta (sin girar) con las zonas en negro y
 * pasa a ser una imagen. Lo que había debajo deja de existir en el archivo al guardar.
 */
export async function applyRedactions(
  session: PdfSession,
  state: PdfEditState,
  progress?: Progress,
  cancel?: { cancelled: boolean }
): Promise<PdfEditState> {
  const targets = state.pages.filter((p) => (state.redactions[p.id] ?? []).length > 0)
  if (!targets.length) return state
  const pages = [...state.pages]
  const redactions = { ...state.redactions }
  const ocr = { ...state.ocr }
  let done = 0
  for (const inst of targets) {
    if (cancel?.cancelled) throw new Cancelled()
    progress?.(done, targets.length)
    const boxes = state.redactions[inst.id]!
    const scale = REDACT_DPI / 72
    const { canvas, viewport } = await session.render(inst, scale, { rotation: 'none', print: true })
    const ctx = canvas.getContext('2d')!
    const kx = canvas.width / viewport.width
    const ky = canvas.height / viewport.height
    ctx.fillStyle = '#000'
    for (const b of boxes) {
      const r = viewport.rectToView(b)
      ctx.fillRect(Math.floor(r[0] * kx), Math.floor(r[1] * ky), Math.ceil((r[2] - r[0]) * kx) + 1, Math.ceil((r[3] - r[1]) * ky) + 1)
    }
    const png = await canvasPng(canvas)
    canvas.width = canvas.height = 0
    const asset = session.addAsset(png)
    const i = pages.findIndex((p) => p.id === inst.id)
    pages[i] = { ...inst, raster: asset }
    delete redactions[inst.id]
    const words = ocr[inst.id]
    if (words) ocr[inst.id] = { ...words, words: words.words.filter((w) => !boxes.some((b) => rectsIntersect(b, w.rect))) }
    done++
    await yieldToUi()
  }
  progress?.(done, targets.length)
  return { ...state, pages, redactions, ocr }
}

/** Abre un PDF ya construido para pintarlo (exportar imágenes, imprimir). */
export async function withBuilt<T>(bytes: Uint8Array, fn: (s: PdfSession) => Promise<T>): Promise<T> {
  const src = await openSource(bytes)
  const s = new PdfSession(src)
  try {
    return await fn(s)
  } finally {
    await s.destroy()
  }
}

/** PNG de las páginas indicadas (0-based) del PDF construido. */
export async function exportPngs(
  bytes: Uint8Array,
  pages: number[],
  dpi: number,
  progress?: Progress,
  cancel?: { cancelled: boolean }
): Promise<Uint8Array[]> {
  return withBuilt(bytes, async (s) => {
    const out: Uint8Array[] = []
    for (const [k, i] of pages.entries()) {
      if (cancel?.cancelled) throw new Cancelled()
      progress?.(k, pages.length)
      const { canvas } = await s.render({ id: 'x', src: 0, index: i, rotate: 0 }, dpi / 72, { print: true })
      out.push(await canvasPng(canvas))
      canvas.width = canvas.height = 0
      await yieldToUi()
    }
    progress?.(pages.length, pages.length)
    return out
  })
}

/** HTML para imprimir: cada página como imagen a 150 ppp, con su tamaño de papel. */
export async function printableHtml(bytes: Uint8Array): Promise<string> {
  return withBuilt(bytes, async (s) => {
    const src = s.sources[0]!
    const sizes = new Map<string, string>()
    const pages: string[] = []
    for (let i = 0; i < src.doc.numPages; i++) {
      const inst = { id: 'x', src: 0, index: i, rotate: 0 }
      const vp = s.viewport(inst, 1)
      const key = `p${Math.round(vp.width)}x${Math.round(vp.height)}`
      sizes.set(key, `${(vp.width / 72).toFixed(3)}in ${(vp.height / 72).toFixed(3)}in`)
      const { canvas } = await s.render(inst, 150 / 72, { print: true })
      const url = canvas.toDataURL('image/png')
      canvas.width = canvas.height = 0
      pages.push(`<div class="pg" style="page:${key}"><img src="${url}" alt=""></div>`)
      await yieldToUi()
    }
    const css = [...sizes].map(([k, v]) => `@page ${k}{size:${v};margin:0}`).join('')
    return `<!doctype html><html><head><meta charset="utf-8"><style>${css}html,body{margin:0;padding:0}.pg{break-after:page;width:100%;height:100vh;display:flex;align-items:center;justify-content:center;overflow:hidden}.pg:last-child{break-after:auto}.pg img{width:100%;height:100%;object-fit:contain}</style></head><body>${pages.join('')}</body></html>`
  })
}
