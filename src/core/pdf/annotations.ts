import { PDFArray, PDFDict, PDFHexString, PDFName, PDFString, type PDFDocument, type PDFFont, type PDFPage, type PDFRef } from '@cantoo/pdf-lib'
import { boundsOf, inflate, normRect, quadToRect, uprightFrame, type Matrix } from './geometry'
import { encodeTj, n, rgbOp, safeText, textString, wrapText } from './lowlevel'
import type { Color, Item, Point, Quad, Rect } from './types'

/**
 * Anotaciones PDF reales (Highlight, Underline, StrikeOut, Ink, FreeText, Square, Circle, Line,
 * Text) con su flujo de apariencia, para que se vean igual en cualquier lector. Cada una guarda
 * además su descripción en /AstraItem: al reabrir el archivo en Astra Archives sigue siendo editable.
 */

export const ASTRA_KEY = 'AstraItem'

function pdfDate(d = new Date()): PDFString {
  const p = (v: number) => String(v).padStart(2, '0')
  return PDFString.of(`D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`)
}

function cm(m: Matrix): string {
  return `${m.map(n).join(' ')} cm`
}

interface Ctx {
  doc: PDFDocument
  font: PDFFont
  /** Estados gráficos de opacidad reutilizados. */
  gs: Map<string, PDFRef>
}

export function annotationContext(doc: PDFDocument, font: PDFFont): Ctx {
  return { doc, font, gs: new Map() }
}

function extGState(c: Ctx, opacity: number, multiply: boolean): PDFRef {
  const key = `${opacity.toFixed(2)}:${multiply}`
  let ref = c.gs.get(key)
  if (!ref) {
    const dict: Record<string, unknown> = { Type: 'ExtGState', CA: opacity, ca: opacity }
    if (multiply) dict['BM'] = 'Multiply'
    ref = c.doc.context.register(c.doc.context.obj(dict as never))
    c.gs.set(key, ref)
  }
  return ref
}

function appearance(c: Ctx, bbox: Rect, content: string, resources: Record<string, unknown> = {}): PDFRef {
  const ctx = c.doc.context
  const stream = ctx.flateStream(content, {
    Type: 'XObject',
    Subtype: 'Form',
    FormType: 1,
    BBox: ctx.obj(bbox.map((v) => Number(n(v)))),
    Resources: ctx.obj(resources as never)
  })
  return ctx.register(stream)
}

/** Trazo suavizado (cuadráticas por puntos medios convertidas a cúbicas). */
export function smoothPath(points: Point[]): string {
  if (points.length === 0) return ''
  const [p0] = points
  if (points.length === 1) return `${n(p0![0])} ${n(p0![1])} m ${n(p0![0] + 0.01)} ${n(p0![1])} l`
  if (points.length === 2) return `${n(p0![0])} ${n(p0![1])} m ${n(points[1]![0])} ${n(points[1]![1])} l`
  let out = `${n(p0![0])} ${n(p0![1])} m`
  let cur = p0!
  for (let i = 1; i < points.length - 1; i++) {
    const q = points[i]!
    const nx = points[i + 1]!
    const end: Point = [(q[0] + nx[0]) / 2, (q[1] + nx[1]) / 2]
    const c1: Point = [cur[0] + (2 / 3) * (q[0] - cur[0]), cur[1] + (2 / 3) * (q[1] - cur[1])]
    const c2: Point = [end[0] + (2 / 3) * (q[0] - end[0]), end[1] + (2 / 3) * (q[1] - end[1])]
    out += ` ${n(c1[0])} ${n(c1[1])} ${n(c2[0])} ${n(c2[1])} ${n(end[0])} ${n(end[1])} c`
    cur = end
  }
  const last = points[points.length - 1]!
  out += ` ${n(last[0])} ${n(last[1])} l`
  return out
}

function ellipsePath(r: Rect): string {
  const [x0, y0, x1, y1] = r
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const rx = (x1 - x0) / 2
  const ry = (y1 - y0) / 2
  const k = 0.5523
  return [
    `${n(cx + rx)} ${n(cy)} m`,
    `${n(cx + rx)} ${n(cy + ry * k)} ${n(cx + rx * k)} ${n(cy + ry)} ${n(cx)} ${n(cy + ry)} c`,
    `${n(cx - rx * k)} ${n(cy + ry)} ${n(cx - rx)} ${n(cy + ry * k)} ${n(cx - rx)} ${n(cy)} c`,
    `${n(cx - rx)} ${n(cy - ry * k)} ${n(cx - rx * k)} ${n(cy - ry)} ${n(cx)} ${n(cy - ry)} c`,
    `${n(cx + rx * k)} ${n(cy - ry)} ${n(cx + rx)} ${n(cy - ry * k)} ${n(cx + rx)} ${n(cy)} c`
  ].join(' ')
}

/** Puntas de flecha abiertas al final de una línea. */
export function arrowHead(from: Point, to: Point, width: number): [Point, Point, Point] {
  const len = Math.max(8, width * 4.5)
  const ang = Math.atan2(to[1] - from[1], to[0] - from[0])
  const a1 = ang + Math.PI - Math.PI / 7
  const a2 = ang + Math.PI + Math.PI / 7
  return [[to[0] + len * Math.cos(a1), to[1] + len * Math.sin(a1)], to, [to[0] + len * Math.cos(a2), to[1] + len * Math.sin(a2)]]
}

function quadPath(q: Quad): string {
  // tl, tr, br, bl
  return `${n(q[0])} ${n(q[1])} m ${n(q[2])} ${n(q[3])} l ${n(q[6])} ${n(q[7])} l ${n(q[4])} ${n(q[5])} l h`
}

function markupLine(q: Quad, kind: 'underline' | 'strikeout'): { path: string; width: number } {
  // Altura visual = distancia entre el borde superior y el inferior.
  const h = Math.hypot(q[0] - q[4], q[1] - q[5])
  const width = Math.max(0.6, h * 0.07)
  const t = kind === 'underline' ? 0.12 : 0.5
  const a: Point = [q[4] + (q[0] - q[4]) * t, q[5] + (q[1] - q[5]) * t]
  const b: Point = [q[6] + (q[2] - q[6]) * t, q[7] + (q[3] - q[7]) * t]
  return { path: `${n(a[0])} ${n(a[1])} m ${n(b[0])} ${n(b[1])} l S`, width }
}

/** Rectángulo de la anotación de nota: un icono de 22 pt centrado en el punto. */
export function noteRect(at: Point): Rect {
  return [at[0] - 11, at[1] - 11, at[0] + 11, at[1] + 11]
}

export function itemBounds(item: Item): Rect {
  switch (item.kind) {
    case 'highlight':
    case 'underline':
    case 'strikeout': {
      const rs = item.quads.map(quadToRect)
      return inflate(boundsOf(rs.flatMap((r) => [[r[0], r[1]] as Point, [r[2], r[3]] as Point])), 1)
    }
    case 'ink':
      return inflate(boundsOf(item.paths.flat()), item.width / 2 + 1)
    case 'line':
    case 'arrow':
      return inflate(boundsOf([item.from, item.to]), Math.max(item.width * 4.5, 8) + 1)
    case 'note':
      return noteRect(item.at)
    default:
      return normRect(item.rect)
  }
}

/** Escribe un elemento como anotación en la página. Las imágenes no son anotaciones (ver build). */
export function writeAnnotation(c: Ctx, page: PDFPage, item: Item): PDFRef | null {
  if (item.kind === 'image') return null
  const ctx = c.doc.context
  const rect = itemBounds(item)
  const base: Record<string, unknown> = {
    Type: 'Annot',
    Rect: rect.map((v) => Number(n(v))),
    F: 4,
    P: page.ref
  }
  const extra: [string, unknown][] = [
    ['NM', textString(`astra-${item.id}`)],
    ['M', pdfDate()],
    [ASTRA_KEY, textString(JSON.stringify(item))]
  ]
  let content = ''
  let resources: Record<string, unknown> = {}

  switch (item.kind) {
    case 'highlight':
    case 'underline':
    case 'strikeout': {
      base['Subtype'] = item.kind === 'highlight' ? 'Highlight' : item.kind === 'underline' ? 'Underline' : 'StrikeOut'
      base['QuadPoints'] = item.quads.flat().map((v) => Number(n(v)))
      base['C'] = item.color
      base['CA'] = item.opacity
      if (item.comment) extra.push(['Contents', textString(item.comment)])
      const gs = extGState(c, item.opacity, item.kind === 'highlight')
      resources = { ExtGState: { GS0: gs } }
      if (item.kind === 'highlight') {
        content = `/GS0 gs ${rgbOp(item.color, false)} ${item.quads.map(quadPath).join(' ')} f`
      } else {
        content = `/GS0 gs ${rgbOp(item.color, true)} ` + item.quads.map((q) => {
          const l = markupLine(q, item.kind as 'underline' | 'strikeout')
          return `${n(l.width)} w ${l.path}`
        }).join(' ')
      }
      break
    }
    case 'ink': {
      base['Subtype'] = 'Ink'
      base['InkList'] = item.paths.map((p) => p.flat().map((v) => Number(n(v))))
      base['C'] = item.color
      base['CA'] = item.opacity
      base['BS'] = { W: item.width, S: 'S' }
      const gs = extGState(c, item.opacity, false)
      resources = { ExtGState: { GS0: gs } }
      content = `/GS0 gs ${rgbOp(item.color, true)} ${n(item.width)} w 1 J 1 j ${item.paths.map((p) => `${smoothPath(p)} S`).join(' ')}`
      break
    }
    case 'rect':
    case 'ellipse': {
      base['Subtype'] = item.kind === 'rect' ? 'Square' : 'Circle'
      base['C'] = item.color
      base['BS'] = { W: item.width, S: 'S' }
      if (item.fill) base['IC'] = item.fill
      const inner = inflate(normRect(item.rect), -item.width / 2)
      const path =
        item.kind === 'rect'
          ? `${n(inner[0])} ${n(inner[1])} ${n(inner[2] - inner[0])} ${n(inner[3] - inner[1])} re`
          : ellipsePath(inner)
      content = `${rgbOp(item.color, true)} ${item.fill ? rgbOp(item.fill, false) + ' ' : ''}${n(item.width)} w ${path} ${item.fill ? 'B' : 'S'}`
      break
    }
    case 'line':
    case 'arrow': {
      base['Subtype'] = 'Line'
      base['L'] = [...item.from, ...item.to].map((v) => Number(n(v)))
      base['C'] = item.color
      base['BS'] = { W: item.width, S: 'S' }
      base['LE'] = ['None', item.kind === 'arrow' ? 'OpenArrow' : 'None']
      content = `${rgbOp(item.color, true)} ${n(item.width)} w 1 J 1 j ${n(item.from[0])} ${n(item.from[1])} m ${n(item.to[0])} ${n(item.to[1])} l S`
      if (item.kind === 'arrow') {
        const [a, b, d] = arrowHead(item.from, item.to, item.width)
        content += ` ${n(a[0])} ${n(a[1])} m ${n(b[0])} ${n(b[1])} l ${n(d[0])} ${n(d[1])} l S`
      }
      break
    }
    case 'text': {
      base['Subtype'] = 'FreeText'
      base['DA'] = PDFString.of(`/Helv ${n(item.size)} Tf ${n(item.color[0])} ${n(item.color[1])} ${n(item.color[2])} rg`)
      base['BS'] = { W: 0 }
      extra.push(['Contents', textString(item.text)])
      resources = { Font: { Helv: c.font.ref } }
      const { matrix, width, height } = uprightFrame(rect, item.rot)
      const lines = wrapText(c.font, item.text, item.size, Math.max(1, width - 4))
      const lh = item.size * 1.2
      let body = ''
      lines.forEach((line, i) => {
        const y = height - 2 - item.size * 0.93 - i * lh
        if (y < -item.size) return
        body += ` 1 0 0 1 ${n(2)} ${n(y)} Tm ${encodeTj(c.font, line)} Tj`
      })
      content = `q ${cm(matrix)} 0 0 ${n(width)} ${n(height)} re W n BT /Helv ${n(item.size)} Tf ${rgbOp(item.color, false)}${body} ET Q`
      break
    }
    case 'note': {
      base['Subtype'] = 'Text'
      base['Name'] = 'Comment'
      base['Open'] = false
      base['C'] = item.color
      base['F'] = 4 | 8 | 16
      extra.push(['Contents', textString(item.text)])
      const { matrix } = uprightFrame(rect, item.rot)
      const fillOp = rgbOp(item.color, false)
      // Bocadillo: rectángulo redondeado con tres líneas.
      content =
        `q ${cm(matrix)} ${fillOp} 0.25 0.25 0.3 RG 0.8 w ` +
        `2 6 m 2 19 l 3 20 l 19 20 l 20 19 l 20 6 l 19 5 l 9 5 l 5 2 l 6 5 l 3 5 l h B ` +
        `0.25 0.25 0.3 RG 1 w 5 15.5 m 17 15.5 l S 5 12.5 m 17 12.5 l S 5 9.5 m 13 9.5 l S Q`
      break
    }
  }

  const dict = ctx.obj(base as never) as unknown as PDFDict
  for (const [k, v] of extra) dict.set(PDFName.of(k), v as never)
  dict.set(PDFName.of('AP'), ctx.obj({ N: appearance(c, rect, content, resources) }))
  const ref = ctx.register(dict)
  page.node.addAnnot(ref)
  return ref
}

/** Contenido de página para una imagen colocada (firma o imagen), derecha respecto a la vista. */
export function imageContent(name: string, rect: Rect, rot: number): string {
  const { matrix, width, height } = uprightFrame(rect, rot)
  return `q ${cm(matrix)} ${n(width)} 0 0 ${n(height)} 0 0 cm /${name} Do Q`
}

/**
 * Recupera los elementos creados por Astra Archives (anotaciones con /AstraItem) y los quita de
 * la página para que vuelvan a ser editables. Devuelve, por índice de página, los elementos.
 */
export function takeAstraItems(doc: PDFDocument): Map<number, Item[]> {
  const out = new Map<number, Item[]>()
  doc.getPages().forEach((page, index) => {
    const annots = page.node.Annots()
    if (!annots) return
    const keep: unknown[] = []
    const items: Item[] = []
    for (const entry of annots.asArray()) {
      const dict = doc.context.lookup(entry)
      const raw = dict instanceof PDFDict ? dict.get(PDFName.of(ASTRA_KEY)) : undefined
      if (raw instanceof PDFHexString || raw instanceof PDFString) {
        try {
          const item = JSON.parse(raw.decodeText()) as Item
          if (item && typeof item === 'object' && typeof item.kind === 'string' && typeof item.id === 'string') {
            items.push(item)
            continue
          }
        } catch {
          // Si no se entiende, se deja la anotación tal cual.
        }
      }
      keep.push(entry)
    }
    if (items.length) {
      page.node.set(PDFName.Annots, doc.context.obj(keep as never) as unknown as PDFArray)
      out.set(index, items)
    }
  })
  return out
}

export function colorOf(hex: string): Color {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return [0, 0, 0]
  const v = parseInt(m[1]!, 16)
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]
}

export function hexOf(c: Color): string {
  return '#' + c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('')
}

