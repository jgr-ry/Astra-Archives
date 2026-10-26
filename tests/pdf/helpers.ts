import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib'
import type { TextItem } from '../../src/core/pdf/text'

/** PDF de prueba con texto real; cada página dice su número. */
export async function makePdf(pages: number, opts: { size?: [number, number]; rotate?: number; secret?: string } = {}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  for (let i = 1; i <= pages; i++) {
    const page = pdf.addPage(opts.size ?? [595, 842])
    page.drawText(`Pagina ${i} de prueba`, { x: 56, y: 770, size: 22, font })
    page.drawText(opts.secret ?? 'Texto normal de la pagina.', { x: 56, y: 700, size: 12, font, color: rgb(0.2, 0.2, 0.2) })
    if (opts.rotate) page.setRotation({ type: 'degrees', angle: opts.rotate } as never)
  }
  return pdf.save()
}

let pdfjs: typeof import('pdfjs-dist/legacy/build/pdf.mjs') | null = null
async function lib() {
  if (!pdfjs) pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  return pdfjs
}

/** Texto de cada página extraído con pdf.js (como lo vería cualquier lector). */
export async function textOf(bytes: Uint8Array, password?: string): Promise<string[]> {
  const items = await itemsOf(bytes, password)
  return items.map((p) => p.map((i) => i.str).join(' ').replace(/\s+/g, ' ').trim())
}

export async function itemsOf(bytes: Uint8Array, password?: string): Promise<TextItem[][]> {
  const { getDocument } = await lib()
  const task = getDocument({ data: bytes.slice(), password, verbosity: 0, useSystemFonts: false, disableFontFace: true })
  const doc = await task.promise
  const out: TextItem[][] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const tc = await page.getTextContent()
    out.push(
      tc.items
        .filter((it): it is Extract<typeof it, { str: string }> => 'str' in it)
        .map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height }))
    )
  }
  await task.destroy()
  return out
}

export async function annotationsOf(bytes: Uint8Array): Promise<{ subtype: string; rect: number[]; contents?: string }[][]> {
  const { getDocument } = await lib()
  const task = getDocument({ data: bytes.slice(), verbosity: 0 })
  const doc = await task.promise
  const out = []
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const annots = (await page.getAnnotations()) as { subtype: string; rect: number[]; contentsObj?: { str: string } }[]
    out.push(annots.map((a) => ({ subtype: a.subtype, rect: a.rect, contents: a.contentsObj?.str })))
  }
  await task.destroy()
  return out
}

/** PNG mínimo válido (rojo, 2×2). */
export const RED_PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==',
    'base64'
  )
)

/** ¿Aparece el texto en algún flujo, ya sea literal o codificado en hexadecimal (como lo escribe pdf-lib)? */
export function streamsWith(streams: string[], text: string): string[] {
  const hex = Buffer.from(text, 'latin1').toString('hex').toUpperCase()
  return streams.filter((s) => s.includes(text) || s.toUpperCase().includes(hex))
}
