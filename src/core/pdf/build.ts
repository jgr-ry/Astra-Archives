import {
  degrees,
  PDFArray,
  PDFCheckBox,
  PDFDict,
  PDFDropdown,
  PDFName,
  PDFNumber,
  PDFOptionList,
  PDFPageTree,
  PDFPage,
  PDFRadioGroup,
  PDFRef,
  PDFTextField,
  StandardFonts,
  type PDFDocument,
  type PDFFont,
  type PDFImage
} from '@cantoo/pdf-lib'
import { annotationContext, imageContent, takeAstraItems, writeAnnotation } from './annotations'
import { apply, normRot, uprightFrame, type Matrix } from './geometry'
import { appendContent, collectGarbage, encodeTj, n, openPdf, pageResource, pageView, rgbOp, safeText } from './lowlevel'
import { applySecurity } from './security'
import type { Assets, OcrPage, PageInst, PdfEditState, SourceDoc, Stamp, Watermark } from './types'

/**
 * Construye el PDF final a partir del archivo abierto y de las ediciones acumuladas.
 * Parte siempre del archivo original: guardar varias veces da el mismo resultado.
 */

export interface BuildInput {
  /** [0] = archivo abierto; el resto, PDF de los que se han insertado páginas. */
  sources: SourceDoc[]
  state: PdfEditState
  assets: Assets
}

type PageCacheHack = { pageCache: { invalidate(): void }; pageCount?: number }

const INHERITABLE = ['Resources', 'MediaBox', 'CropBox', 'Rotate'] as const

/** Copia en cada página los atributos que hereda del árbol, para poder reordenarla. */
function materialize(page: PDFPage) {
  for (const key of INHERITABLE) {
    const name = PDFName.of(key)
    if (page.node.get(name) !== undefined) continue
    const inherited = page.node.getInheritableAttribute(name)
    if (inherited !== undefined) page.node.set(name, inherited)
  }
}

/** Sustituye el árbol de páginas por uno plano con este orden. */
export function setPageTree(doc: PDFDocument, pages: PDFPage[]) {
  const ctx = doc.context
  const tree = PDFPageTree.withContext(ctx)
  tree.set(PDFName.of('Kids'), ctx.obj(pages.map((p) => p.ref)))
  tree.set(PDFName.of('Count'), PDFNumber.of(pages.length))
  const treeRef = ctx.register(tree)
  for (const p of pages) p.node.set(PDFName.Parent, treeRef)
  doc.catalog.set(PDFName.of('Pages'), treeRef)
  const hack = doc as unknown as PageCacheHack
  hack.pageCache.invalidate()
  hack.pageCount = undefined
}

function widgetRefs(doc: PDFDocument, page: PDFPage): Set<string> {
  const out = new Set<string>()
  const annots = page.node.Annots()
  if (!annots) return out
  for (const entry of annots.asArray()) {
    if (!(entry instanceof PDFRef)) continue
    const d = doc.context.lookup(entry)
    if (d instanceof PDFDict && d.get(PDFName.of('Subtype'))?.toString() === '/Widget') out.add(entry.tag)
  }
  return out
}

/** Quita del formulario los campos cuyos widgets estaban en páginas eliminadas o redactadas. */
export function pruneFields(doc: PDFDocument, refs: Set<string>) {
  if (!refs.size) return
  const acro = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)
  const fields = acro?.lookupMaybe(PDFName.of('Fields'), PDFArray)
  if (!fields) return
  const prune = (arr: PDFArray) => {
    for (let i = arr.size() - 1; i >= 0; i--) {
      const entry = arr.get(i)
      if (entry instanceof PDFRef && refs.has(entry.tag)) {
        arr.remove(i)
        continue
      }
      const dict = doc.context.lookup(entry)
      const kids = dict instanceof PDFDict ? dict.lookupMaybe(PDFName.of('Kids'), PDFArray) : undefined
      if (kids) {
        prune(kids)
        if (kids.size() === 0) arr.remove(i)
      }
    }
  }
  prune(fields)
}

/** Deja una página sin contenido: lo que pudiera seguir apuntándola (marcadores, etiquetas) ya no lleva nada. */
function scrub(doc: PDFDocument, page: PDFPage) {
  const node = page.node
  for (const key of ['Annots', 'Thumb', 'PieceInfo', 'Metadata', 'AA', 'StructParents', 'Group', 'B', 'SeparationInfo'])
    node.delete(PDFName.of(key))
  node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream('')))
  node.set(PDFName.of('Resources'), doc.context.obj({}))
}

function isPng(b: Uint8Array) {
  return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
}

export async function embedImage(doc: PDFDocument, bytes: Uint8Array): Promise<PDFImage> {
  if (isPng(bytes)) return doc.embedPng(bytes)
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return doc.embedJpg(bytes)
  throw new Error('La imagen debe ser PNG o JPEG.')
}

/** Sustituye todo el contenido de la página por una imagen que la cubre (redacción). */
async function rasterizePage(doc: PDFDocument, page: PDFPage, png: Uint8Array) {
  const image = await embedImage(doc, png)
  const view = pageView(page)
  scrub(doc, page)
  const name = pageResource(page, 'XObject', 'Im', image.ref)
  page.node.set(
    PDFName.of('Contents'),
    doc.context.register(doc.context.flateStream(`q ${n(view[2] - view[0])} 0 0 ${n(view[3] - view[1])} ${n(view[0])} ${n(view[1])} cm /${name} Do Q`))
  )
}

function inRange(i: number, from: number, to: number | null) {
  return i + 1 >= from && (to === null || i + 1 <= to)
}

export function stampText(s: Stamp, pageIndex: number, total: number): string {
  const num = s.startAt + (pageIndex + 1 - s.from)
  return s.text.replaceAll('{n}', String(num)).replaceAll('{total}', String(total))
}

function drawStamp(page: PDFPage, font: PDFFont, s: Stamp, text: string, rot: number) {
  const { matrix, width, height } = uprightFrame(pageView(page), rot)
  const t = safeText(font, text)
  const tw = font.widthOfTextAtSize(t, s.size)
  const [h, v] = s.position.split('-') as ['top' | 'bottom', 'left' | 'center' | 'right']
  const x = v === 'left' ? s.margin : v === 'right' ? width - s.margin - tw : (width - tw) / 2
  const y = h === 'top' ? height - s.margin - s.size * 0.75 : s.margin
  const f = pageResource(page, 'Font', 'AstraF', font.ref)
  appendContent(page, `q ${matrix.map(n).join(' ')} cm BT /${f} ${n(s.size)} Tf ${rgbOp(s.color, false)} 1 0 0 1 ${n(x)} ${n(y)} Tm ${encodeTj(font, t)} Tj ET Q`)
}

function drawWatermark(doc: PDFDocument, page: PDFPage, font: PDFFont, w: Watermark, rot: number) {
  const { matrix, width, height } = uprightFrame(pageView(page), rot)
  const t = safeText(font, w.text)
  const tw = font.widthOfTextAtSize(t, w.size)
  const ang = w.diagonal ? Math.atan2(height, width) : 0
  const cos = Math.cos(ang)
  const sin = Math.sin(ang)
  const cx = width / 2
  const cy = height / 2
  const x = cx - (cos * tw) / 2 + sin * w.size * 0.35
  const y = cy - (sin * tw) / 2 - cos * w.size * 0.35
  const gsRef = doc.context.register(doc.context.obj({ Type: 'ExtGState', ca: w.opacity, CA: w.opacity }))
  const gs = pageResource(page, 'ExtGState', 'AstraGS', gsRef)
  const f = pageResource(page, 'Font', 'AstraF', font.ref)
  appendContent(
    page,
    `q ${matrix.map(n).join(' ')} cm /${gs} gs BT /${f} ${n(w.size)} Tf ${rgbOp(w.color, false)} ${n(cos)} ${n(sin)} ${n(-sin)} ${n(cos)} ${n(x)} ${n(y)} Tm ${encodeTj(font, t)} Tj ET Q`
  )
}

/** Capa de texto invisible (modo de render 3) con las palabras reconocidas por OCR. */
export function ocrContent(font: PDFFont, fontName: string, ocr: OcrPage): string {
  let body = ''
  for (const w of ocr.words) {
    const text = safeText(font, w.text.trim())
    if (!text) continue
    const { matrix, width, height } = uprightFrame(w.rect, ocr.rot)
    if (width <= 0 || height <= 0) continue
    const size = Math.max(1, height * 0.88)
    const tw = font.widthOfTextAtSize(text, size)
    const tz = tw > 0 ? Math.max(1, Math.min(1000, (100 * width) / tw)) : 100
    const origin = apply(matrix, [0, height * 0.18])
    const m: Matrix = [matrix[0], matrix[1], matrix[2], matrix[3], origin[0], origin[1]]
    body += ` /${fontName} ${n(size)} Tf ${n(tz)} Tz ${m.map(n).join(' ')} Tm ${encodeTj(font, text + ' ')} Tj`
  }
  return body ? `q BT 3 Tr${body} ET Q` : ''
}

export async function buildDocument({ sources, state, assets }: BuildInput): Promise<Uint8Array> {
  const main = sources[0]
  if (!main) throw new Error('Falta el documento de origen.')
  if (!state.pages.length) throw new Error('El documento debe tener al menos una página.')
  const doc = await openPdf(main.bytes, main.password)
  // Las anotaciones propias anteriores ya están en `state.items`: se reescriben.
  takeAstraItems(doc)
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = state.watermarks.length ? await doc.embedFont(StandardFonts.HelveticaBold) : font

  const originals = doc.getPages()
  originals.forEach(materialize)
  const baseRotation = originals.map((p) => p.getRotation().angle)
  const others = new Map<number, PDFDocument>()
  const other = async (src: number) => {
    let d = others.get(src)
    if (!d) {
      const s = sources[src]
      if (!s) throw new Error(`Falta el PDF de origen ${src}.`)
      d = await openPdf(s.bytes, s.password)
      others.set(src, d)
    }
    return d
  }

  // 1. Objeto de página para cada página final (copias antes de tocar nada).
  const used = new Set<number>()
  const pages: PDFPage[] = []
  for (const inst of state.pages) {
    let page: PDFPage
    let base = 0
    if (inst.src === -1) {
      page = PDFPage.create(doc)
      const [w, h] = inst.size ?? [595.28, 841.89]
      page.setSize(w, h)
    } else if (inst.src === 0) {
      const orig = originals[inst.index]
      if (!orig) throw new Error(`La página ${inst.index + 1} no existe en el original.`)
      base = baseRotation[inst.index] ?? 0
      if (!used.has(inst.index)) {
        used.add(inst.index)
        page = orig
      } else {
        ;[page] = (await doc.copyPages(doc, [inst.index])) as [PDFPage]
        // Los widgets duplicados no pertenecerían a ningún campo del formulario.
        const annots = page.node.Annots()
        if (annots) {
          const keep = annots.asArray().filter((e) => {
            const d = doc.context.lookup(e)
            return !(d instanceof PDFDict && d.get(PDFName.of('Subtype'))?.toString() === '/Widget')
          })
          page.node.set(PDFName.Annots, doc.context.obj(keep))
        }
      }
    } else {
      const src = await other(inst.src)
      ;[page] = (await doc.copyPages(src, [inst.index])) as [PDFPage]
      base = page.getRotation().angle
    }
    page.setRotation(degrees(normRot(base + inst.rotate)))
    pages.push(page)
  }

  // 2. Páginas eliminadas y redactadas: su contenido desaparece del archivo.
  const gone = new Set<string>()
  originals.forEach((p, i) => {
    if (used.has(i)) return
    for (const r of widgetRefs(doc, p)) gone.add(r)
    scrub(doc, p)
  })
  let rasterized = false
  for (let i = 0; i < pages.length; i++) {
    const inst = state.pages[i]!
    if (!inst.raster) continue
    const png = assets[inst.raster]
    if (!png) throw new Error(`Falta la imagen de la página redactada ${i + 1}.`)
    for (const r of widgetRefs(doc, pages[i]!)) gone.add(r)
    await rasterizePage(doc, pages[i]!, png)
    rasterized = true
  }
  pruneFields(doc, gone)
  if (rasterized) {
    // Las etiquetas de accesibilidad pueden repetir el texto (ActualText, Alt) de lo redactado.
    doc.catalog.delete(PDFName.of('StructTreeRoot'))
    doc.catalog.delete(PDFName.of('MarkInfo'))
  }

  setPageTree(doc, pages)

  // 3. Formulario.
  const hasForm = !!doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)
  if (hasForm && (Object.keys(state.forms.values).length || state.forms.flatten)) {
    const form = doc.getForm()
    for (const [name, value] of Object.entries(state.forms.values)) {
      const field = form.getFieldMaybe(name)
      if (!field) continue
      try {
        if (field instanceof PDFTextField) field.setText(safeText(font, String(value)) || undefined)
        else if (field instanceof PDFCheckBox) {
          if (value === true) field.check()
          else field.uncheck()
        } else if (field instanceof PDFRadioGroup) {
          if (typeof value === 'string' && value && field.getOptions().includes(value)) field.select(value)
          else field.clear()
        } else if (field instanceof PDFDropdown) {
          const v = Array.isArray(value) ? value : [String(value)]
          if (v.length && v[0]) field.select(v[0], field.isEditable())
          else field.clear()
        } else if (field instanceof PDFOptionList) {
          const opts = field.getOptions()
          const v = (Array.isArray(value) ? value : [String(value)]).filter((x) => opts.includes(x))
          if (v.length) field.select(v)
          else field.clear()
        }
      } catch (err) {
        throw new Error(`No se ha podido rellenar el campo «${name}»: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    form.updateFieldAppearances(font)
    if (state.forms.flatten) form.flatten({ updateFieldAppearances: false })
  }

  // 4. Contenido nuevo de cada página.
  const annots = annotationContext(doc, font)
  const images = new Map<string, PDFImage>()
  const total = pages.length
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i]!
    const inst: PageInst = state.pages[i]!
    const rot = page.getRotation().angle
    for (const item of state.items[inst.id] ?? []) {
      if (item.kind === 'image') {
        const bytes = assets[item.asset]
        if (!bytes) throw new Error('Falta una imagen o firma del documento.')
        let img = images.get(item.asset)
        if (!img) images.set(item.asset, (img = await embedImage(doc, bytes)))
        const name = pageResource(page, 'XObject', 'AstraIm', img.ref)
        appendContent(page, imageContent(name, item.rect, item.rot))
      } else {
        writeAnnotation(annots, page, item)
      }
    }
    const ocr = state.ocr[inst.id]
    if (ocr?.words.length) {
      const name = pageResource(page, 'Font', 'AstraOcr', font.ref)
      const content = ocrContent(font, name, ocr)
      if (content) appendContent(page, content)
    }
    for (const w of state.watermarks) if (inRange(i, w.from, w.to)) drawWatermark(doc, page, bold, w, rot)
    for (const s of state.stamps) if (inRange(i, s.from, s.to)) drawStamp(page, font, s, stampText(s, i, total), rot)
  }

  // 5. Metadatos.
  const m = state.meta
  if (m.strip) {
    doc.context.trailerInfo.Info = undefined as never
    doc.catalog.delete(PDFName.of('Metadata'))
  }
  if (m.title !== undefined) doc.setTitle(m.title)
  if (m.author !== undefined) doc.setAuthor(m.author)
  if (m.subject !== undefined) doc.setSubject(m.subject)
  if (m.keywords !== undefined) doc.setKeywords(m.keywords.split(',').map((k) => k.trim()).filter(Boolean))

  return finish(doc, state.security)
}

/** Limpia lo inalcanzable, cifra si procede y guarda con flujos de objetos (más compacto). */
export async function finish(doc: PDFDocument, security: PdfEditState['security']): Promise<Uint8Array> {
  collectGarbage(doc)
  if (security) applySecurity(doc, security)
  return doc.save({ useObjectStreams: true, updateFieldAppearances: false, addDefaultPage: false })
}

