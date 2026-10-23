import JSZip from 'jszip'
import {
  EMU_PER_PT,
  isThemeColor,
  resolveColor,
  type Animation,
  type Background,
  type ChartElement,
  type Color,
  type Direction,
  type Fill,
  type IconElement,
  type ImageElement,
  type LayoutId,
  type Line,
  type Media,
  type Paragraph,
  type Presentation,
  type Run,
  type ShapeElement,
  type Slide,
  type SlideElement,
  type TableCell,
  type TableElement,
  type TextBody,
  type Theme,
  LAYOUT_IDS,
  BULLET_INDENT_PT,
  LEVEL_INDENT_PT,
  usedMedia
} from './model'
import { isLineGeom } from './geometry'
import { LAYOUT_NAMES, layoutPlaceholders } from './themes'
import { esc } from './xml'

/**
 * Escritor propio de PPTX (OOXML directo con jszip).
 *
 * Se escribe el XML a mano en lugar de usar pptxgenjs porque así se conservan los colores del tema
 * (schemeClr), los degradados, los grupos, las transiciones, las animaciones de entrada, los
 * marcadores de posición con su diseño y los gráficos con sus datos, y porque el resultado se lee
 * de nuevo con `pptx-read` sin pérdidas de lo que el modelo representa.
 *
 * Cada elemento se escribe con su posición y su formato explícitos (no depende de la herencia del
 * patrón), así PowerPoint y Astra Archives muestran lo mismo.
 */

export interface WriteOptions {
  /**
   * PNG de reserva para las imágenes SVG y los iconos (id del medio o del elemento → PNG).
   * PowerPoint antiguo y otros programas solo pintan la imagen de reserva. Sin ella se escribe un
   * PNG transparente de 1 × 1.
   */
  fallbackPng?: Record<string, Uint8Array>
  /** Fecha de modificación (para pruebas reproducibles). */
  now?: Date
}

const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const NS_C = 'http://schemas.openxmlformats.org/drawingml/2006/chart'
const NS_P14 = 'http://schemas.microsoft.com/office/powerpoint/2010/main'
const NS_MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006'
const NS_SVG = 'http://schemas.microsoft.com/office/drawing/2016/SVG/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const ROOT_NS = `xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"`

const CT = {
  presentation: 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml',
  master: 'application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml',
  layout: 'application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml',
  slide: 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml',
  theme: 'application/vnd.openxmlformats-officedocument.theme+xml',
  notesMaster: 'application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml',
  notesSlide: 'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml',
  presProps: 'application/vnd.openxmlformats-officedocument.presentationml.presProps+xml',
  viewProps: 'application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml',
  tableStyles: 'application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml',
  chart: 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',
  core: 'application/vnd.openxmlformats-package.core-properties+xml',
  app: 'application/vnd.openxmlformats-officedocument.extended-properties+xml'
}

const MEDIA_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/webp': 'webp',
  'image/svg+xml': 'svg'
}

/** PNG transparente de 1 × 1 (reserva cuando no se ha podido rasterizar un SVG). */
const EMPTY_PNG = Uint8Array.from(
  atobSafe('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0)
)

function atobSafe(b64: string): string {
  if (typeof atob === 'function') return atob(b64)
  // Node sin atob global (no debería ocurrir en Node 18+).
  const B = (globalThis as unknown as { Buffer: { from(s: string, e: string): { toString(e: string): string } } }).Buffer
  return B.from(b64, 'base64').toString('binary')
}

// ── Utilidades ─────────────────────────────────────────────────────────────

const emu = (pt: number) => Math.round(pt * EMU_PER_PT)
const attrs = (o: Record<string, string | number | boolean | undefined>) =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== false)
    .map(([k, v]) => ` ${k}="${v === true ? '1' : esc(String(v))}"`)
    .join('')

class Rels {
  private list: { id: string; type: string; target: string; external?: boolean }[] = []
  add(type: string, target: string, external = false): string {
    const found = this.list.find((r) => r.type === type && r.target === target && !!r.external === external)
    if (found) return found.id
    const id = `rId${this.list.length + 1}`
    this.list.push({ id, type, target, external })
    return id
  }
  xml(): string {
    return `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${this.list
      .map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${esc(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`)
      .join('')}</Relationships>`
  }
}

// ── Colores, rellenos y líneas ─────────────────────────────────────────────

/** Color del modelo → nodo de color DrawingML (los del tema se escriben como schemeClr). */
function colorXml(c: Color | undefined, theme: Theme, alpha?: number): string {
  const a = alpha !== undefined && alpha < 1 ? `<a:alpha val="${Math.round(Math.max(0, alpha) * 100000)}"/>` : ''
  if (c && isThemeColor(c)) return `<a:schemeClr val="${c}">${a}</a:schemeClr>`
  return `<a:srgbClr val="${resolveColor(c, theme)}">${a}</a:srgbClr>`
}

function gradientXml(angle: number, stops: { pos: number; color: Color }[], theme: Theme): string {
  const gs = stops.map((s) => `<a:gs pos="${Math.round(Math.max(0, Math.min(1, s.pos)) * 100000)}">${colorXml(s.color, theme)}</a:gs>`).join('')
  const ang = Math.round((((angle % 360) + 360) % 360) * 60000)
  return `<a:gradFill rotWithShape="1"><a:gsLst>${gs}</a:gsLst><a:lin ang="${ang}" scaled="0"/></a:gradFill>`
}

function fillXml(f: Fill | undefined, theme: Theme): string {
  if (!f || f.type === 'none') return '<a:noFill/>'
  if (f.type === 'solid') return `<a:solidFill>${colorXml(f.color, theme, f.alpha)}</a:solidFill>`
  return gradientXml(f.angle, f.stops, theme)
}

const DASH_OUT: Record<string, string> = { dash: 'dash', dot: 'sysDot', dashDot: 'dashDot', lgDash: 'lgDash' }

function lineXml(l: Line | undefined, theme: Theme, tag = 'a:ln'): string {
  if (!l || l.type === 'none') return `<${tag}><a:noFill/></${tag}>`
  const dash = l.dash && l.dash !== 'solid' ? `<a:prstDash val="${DASH_OUT[l.dash] ?? 'dash'}"/>` : '<a:prstDash val="solid"/>'
  const head = l.head && l.head !== 'none' ? `<a:headEnd type="${l.head}"/>` : ''
  const tail = l.tail && l.tail !== 'none' ? `<a:tailEnd type="${l.tail}"/>` : ''
  return `<${tag} w="${emu(Math.max(0, l.width))}"><a:solidFill>${colorXml(l.color, theme)}</a:solidFill>${dash}<a:round/>${head}${tail}</${tag}>`
}

// ── Texto ──────────────────────────────────────────────────────────────────


function rPrXml(r: Omit<Run, 'text'>, theme: Theme, rels: Rels | undefined, tag = 'a:rPr'): string {
  const a = attrs({
    lang: 'es-ES',
    sz: r.size !== undefined ? Math.round(r.size * 100) : undefined,
    b: r.bold === undefined ? undefined : r.bold ? '1' : '0',
    i: r.italic === undefined ? undefined : r.italic ? '1' : '0',
    u: r.underline === undefined ? undefined : r.underline ? 'sng' : 'none',
    strike: r.strike === undefined ? undefined : r.strike ? 'sngStrike' : 'noStrike',
    dirty: '0'
  })
  let inner = ''
  if (r.color) inner += `<a:solidFill>${colorXml(r.color, theme)}</a:solidFill>`
  if (r.font) inner += `<a:latin typeface="${esc(r.font)}"/><a:cs typeface="${esc(r.font)}"/>`
  if (r.link && rels && /^(https?:|mailto:)/i.test(r.link)) inner += `<a:hlinkClick r:id="${rels.add(`${REL}/hyperlink`, r.link, true)}"/>`
  return inner ? `<${tag}${a}>${inner}</${tag}>` : `<${tag}${a}/>`
}

function defRPrXml(d: Omit<Run, 'text'>, theme: Theme): string {
  const { link: _l, ...rest } = d
  return rPrXml(rest, theme, undefined, 'a:defRPr').replace(' lang="es-ES"', '').replace(' dirty="0"', '')
}

const ALIGN_OUT: Record<string, string> = { left: 'l', center: 'ctr', right: 'r', justify: 'just' }

function paragraphXml(p: Paragraph, theme: Theme, rels: Rels | undefined): string {
  const level = Math.max(0, Math.min(8, p.level ?? 0))
  const bullet = p.bullet ?? 'none'
  const marL = level * LEVEL_INDENT_PT + (bullet !== 'none' ? BULLET_INDENT_PT : 0)
  const pa = attrs({
    marL: emu(marL),
    lvl: level || undefined,
    indent: bullet !== 'none' ? emu(-BULLET_INDENT_PT) : 0,
    algn: ALIGN_OUT[p.align ?? 'left']
  })
  let inner = ''
  if (p.lineSpacing && Math.abs(p.lineSpacing - 1) > 0.001) inner += `<a:lnSpc><a:spcPct val="${Math.round(p.lineSpacing * 100000)}"/></a:lnSpc>`
  if (p.spaceBefore) inner += `<a:spcBef><a:spcPts val="${Math.round(p.spaceBefore * 100)}"/></a:spcBef>`
  if (p.spaceAfter) inner += `<a:spcAft><a:spcPts val="${Math.round(p.spaceAfter * 100)}"/></a:spcAft>`
  if (bullet === 'bullet') inner += '<a:buFont typeface="Arial"/><a:buChar char="•"/>'
  else if (bullet === 'number') inner += '<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"/>'
  else inner += '<a:buNone/>'
  let runs = ''
  for (const r of p.runs) {
    const { text, ...props } = r
    const parts = text.split('\n')
    parts.forEach((part, i) => {
      if (i > 0) runs += `<a:br>${rPrXml(props, theme, rels)}</a:br>`
      if (part) runs += `<a:r>${rPrXml(props, theme, rels)}<a:t>${esc(part)}</a:t></a:r>`
    })
  }
  const end = rPrXml(p.endRun ?? {}, theme, rels, 'a:endParaRPr')
  return `<a:p><a:pPr${pa}>${inner}</a:pPr>${runs}${end}</a:p>`
}

function lstStyleXml(defaults: Omit<Run, 'text'> | undefined, theme: Theme): string {
  if (!defaults || !Object.keys(defaults).length) return '<a:lstStyle/>'
  const d = defRPrXml(defaults, theme)
  let out = ''
  for (let l = 1; l <= 9; l++) out += `<a:lvl${l}pPr>${d}</a:lvl${l}pPr>`
  return `<a:lstStyle>${out}</a:lstStyle>`
}

function bodyPrXml(b: Pick<TextBody, 'anchor' | 'insets' | 'wrap' | 'autofit'>): string {
  const [l, t, r, btm] = b.insets
  const a = attrs({
    rot: 0,
    spcFirstLastPara: '0',
    vertOverflow: 'overflow',
    horzOverflow: 'overflow',
    vert: 'horz',
    wrap: b.wrap ? 'square' : 'none',
    lIns: emu(l),
    tIns: emu(t),
    rIns: emu(r),
    bIns: emu(btm),
    rtlCol: '0',
    anchor: b.anchor === 'top' ? 't' : b.anchor === 'bottom' ? 'b' : 'ctr',
    anchorCtr: '0'
  })
  const fit = b.autofit === 'grow' ? '<a:spAutoFit/>' : b.autofit === 'shrink' ? '<a:normAutofit/>' : '<a:noAutofit/>'
  return `<a:bodyPr${a}>${fit}</a:bodyPr>`
}

function txBodyXml(body: TextBody, theme: Theme, rels: Rels, tag = 'p:txBody'): string {
  const paras = body.paragraphs.length ? body.paragraphs : [{ runs: [] }]
  return `<${tag}>${bodyPrXml(body)}${lstStyleXml(body.defaults, theme)}${paras.map((p) => paragraphXml(p, theme, rels)).join('')}</${tag}>`
}

// ── Elementos ──────────────────────────────────────────────────────────────

interface SlideWriter {
  pres: Presentation
  theme: Theme
  rels: Rels
  nextId: number
  /** id del elemento → id de forma en el archivo (para las animaciones). */
  spIds: Map<string, number>
  mediaTarget(mediaId: string): string | undefined
  chartTarget(el: ChartElement): string
  svgTarget(name: string, svg: string, fallback: Uint8Array): { png: string; svg: string }
  fallbackPng: Record<string, Uint8Array>
  /** Rol de marcador → número de orden (idx) dentro del diseño. */
  phIndex: (role: string) => { type: string; idx?: number }
}

function xfrmXml(el: Pick<SlideElement, 'x' | 'y' | 'w' | 'h' | 'rot' | 'flipH' | 'flipV'>, tag = 'a:xfrm'): string {
  const rot = Math.round((((el.rot % 360) + 360) % 360) * 60000)
  return `<${tag}${attrs({ rot: rot || undefined, flipH: el.flipH || undefined, flipV: el.flipV || undefined })}><a:off x="${emu(el.x)}" y="${emu(el.y)}"/><a:ext cx="${emu(Math.max(0, el.w))}" cy="${emu(Math.max(0, el.h))}"/></${tag}>`
}

function cNvPr(w: SlideWriter, el: SlideElement, fallbackName: string, descr?: string): string {
  const id = w.nextId++
  w.spIds.set(el.id, id)
  return `<p:cNvPr id="${id}" name="${esc(el.name || `${fallbackName} ${id - 1}`)}"${descr ? ` descr="${esc(descr)}"` : ''}/>`
}

function phXml(w: SlideWriter, el: SlideElement): string {
  if (!el.placeholder || el.placeholder === 'other') return '<p:nvPr/>'
  const { type, idx } = w.phIndex(el.placeholder)
  return `<p:nvPr><p:ph${attrs({ type, idx })}/></p:nvPr>`
}

const PH_NAMES: Record<string, string> = { title: 'Título', subTitle: 'Subtítulo', body: 'Marcador de contenido', pic: 'Marcador de imagen', other: 'Forma' }

function shapeXml(w: SlideWriter, el: ShapeElement): string {
  const adj = el.adj ? Object.entries(el.adj).map(([k, v]) => `<a:gd name="${esc(k)}" fmla="val ${Math.round(v)}"/>`).join('') : ''
  const isLine = isLineGeom(el.geom)
  const spPr = `<p:spPr>${xfrmXml(el)}<a:prstGeom prst="${esc(el.geom)}"><a:avLst>${adj}</a:avLst></a:prstGeom>${isLine ? '<a:noFill/>' : fillXml(el.fill, w.theme)}${lineXml(el.line, w.theme)}</p:spPr>`
  // Los marcadores no son cuadros de texto para PowerPoint: su comportamiento lo da el diseño.
  const isPh = !!el.placeholder && el.placeholder !== 'other'
  const label = isPh ? PH_NAMES[el.placeholder!] : el.textBox ? 'CuadroTexto' : 'Forma'
  const nv = `<p:nvSpPr>${cNvPr(w, el, label)}<p:cNvSpPr${el.textBox && !isPh ? ' txBox="1"' : ''}>${isPh ? '<a:spLocks noGrp="1"/>' : ''}</p:cNvSpPr>${phXml(w, el)}</p:nvSpPr>`
  const tx = el.text && !isLine ? txBodyXml(el.text, w.theme, w.rels) : ''
  return `<p:sp>${nv}${spPr}${tx}</p:sp>`
}

function imageXml(w: SlideWriter, el: ImageElement): string | null {
  const media = w.pres.media[el.mediaId]
  const target = w.mediaTarget(el.mediaId)
  if (!media || !target) return null
  let blip: string
  if (media.mime === 'image/svg+xml') {
    const png = w.fallbackPng[el.mediaId] ?? EMPTY_PNG
    const t = w.svgTarget(`svg-${el.mediaId}`, new TextDecoder().decode(media.data), png)
    blip = `<a:blip r:embed="${w.rels.add(`${REL}/image`, t.png)}"><a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="${NS_SVG}" r:embed="${w.rels.add(`${REL}/image`, t.svg)}"/></a:ext></a:extLst></a:blip>`
  } else blip = `<a:blip r:embed="${w.rels.add(`${REL}/image`, target)}"/>`
  const c = el.crop
  const src = c && (c.l || c.t || c.r || c.b) ? `<a:srcRect${attrs({ l: Math.round(c.l * 100000) || undefined, t: Math.round(c.t * 100000) || undefined, r: Math.round(c.r * 100000) || undefined, b: Math.round(c.b * 100000) || undefined })}/>` : ''
  const nv = `<p:nvPicPr>${cNvPr(w, el, 'Imagen', el.alt)}<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>${phXml(w, el)}</p:nvPicPr>`
  return `<p:pic>${nv}<p:blipFill>${blip}${src}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrmXml(el)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${lineXml(el.line, w.theme)}</p:spPr></p:pic>`
}

/** SVG del icono tal como lo vuelve a leer `pptx-read` (atributos en la raíz y nodos hijos). */
export function iconSvg(el: Pick<IconElement, 'nodes' | 'color' | 'strokeWidth'>, theme: Theme): string {
  const color = resolveColor(el.color, theme)
  const kids = el.nodes
    .map(([tag, a]) => {
      if (!/^(path|circle|rect|line|polyline|polygon|ellipse)$/.test(tag)) return ''
      const at = Object.entries(a)
        .filter(([k]) => /^[a-z][a-zA-Z0-9-]*$/.test(k) && k !== 'key')
        .map(([k, v]) => ` ${k}="${esc(String(v))}"`)
        .join('')
      return `<${tag}${at}/>`
    })
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#${color}" stroke-width="${el.strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${kids}</svg>`
}

function iconXml(w: SlideWriter, el: IconElement): string {
  const svg = iconSvg(el, w.theme)
  const t = w.svgTarget(`icon-${el.id}`, svg, w.fallbackPng[el.id] ?? EMPTY_PNG)
  const named = { ...el, name: `Icono ${el.iconName}` }
  const nv = `<p:nvPicPr>${cNvPr(w, named, 'Icono')}<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>`
  const blip = `<a:blip r:embed="${w.rels.add(`${REL}/image`, t.png)}"><a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="${NS_SVG}" r:embed="${w.rels.add(`${REL}/image`, t.svg)}"/></a:ext></a:extLst></a:blip>`
  return `<p:pic>${nv}<p:blipFill>${blip}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrmXml(el)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr></p:pic>`
}

function cellXml(w: SlideWriter, cell: TableCell, merge: { h: boolean; v: boolean }): string {
  const a = attrs({
    gridSpan: cell.colSpan && cell.colSpan > 1 ? cell.colSpan : undefined,
    rowSpan: cell.rowSpan && cell.rowSpan > 1 ? cell.rowSpan : undefined,
    hMerge: merge.h || undefined,
    vMerge: merge.v || undefined
  })
  const paras = cell.paragraphs.length ? cell.paragraphs : [{ runs: [] }]
  const tx = `<a:txBody><a:bodyPr/><a:lstStyle/>${paras.map((p) => paragraphXml(p, w.theme, w.rels)).join('')}</a:txBody>`
  const b = cell.borders ?? {}
  const borders = (['l', 't', 'r', 'b'] as const)
    .map((k) => [k, b[k]] as const)
    .sort((x, y) => 'lrtb'.indexOf(x[0]) - 'lrtb'.indexOf(y[0]))
    .map(([k, ln]) => (ln ? lineXml(ln, w.theme, `a:ln${k.toUpperCase()}`) : ''))
    .join('')
  const anchor = cell.anchor ? ` anchor="${cell.anchor === 'top' ? 't' : cell.anchor === 'bottom' ? 'b' : 'ctr'}"` : ''
  const fill = cell.fill ? fillXml(cell.fill, w.theme) : ''
  return `<a:tc${a}>${tx}<a:tcPr marL="91440" marR="91440" marT="45720" marB="45720"${anchor}>${borders}${fill}</a:tcPr></a:tc>`
}

function tableXml(w: SlideWriter, el: TableElement): string {
  // Celdas cubiertas por una combinación: hMerge si están en la fila de origen, vMerge si debajo.
  const covered = new Map<string, { h: boolean; v: boolean }>()
  el.rows.forEach((row, ri) =>
    row.cells.forEach((c, ci) => {
      const cs = c.merged ? 1 : (c.colSpan ?? 1)
      const rs = c.merged ? 1 : (c.rowSpan ?? 1)
      for (let dr = 0; dr < rs; dr++)
        for (let dc = 0; dc < cs; dc++) if (dr || dc) covered.set(`${ri + dr}:${ci + dc}`, { h: dc > 0, v: dr > 0 })
    })
  )
  const grid = el.cols.map((c) => `<a:gridCol w="${emu(c)}"/>`).join('')
  const rows = el.rows
    .map((row, ri) => `<a:tr h="${emu(row.h)}">${row.cells.map((c, ci) => cellXml(w, c, covered.get(`${ri}:${ci}`) ?? { h: false, v: false })).join('')}</a:tr>`)
    .join('')
  const nv = `<p:nvGraphicFramePr>${cNvPr(w, el, 'Tabla')}<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>`
  // «Sin estilo, sin cuadrícula»: el formato de cada celda va explícito.
  const tbl = `<a:tbl><a:tblPr><a:tableStyleId>{2D5ABB26-0587-4C30-8999-92F81FD0307C}</a:tableStyleId></a:tblPr><a:tblGrid>${grid}</a:tblGrid>${rows}</a:tbl>`
  return `<p:graphicFrame>${nv}${xfrmXml({ ...el, rot: 0 }, 'p:xfrm')}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">${tbl}</a:graphicData></a:graphic></p:graphicFrame>`
}

function chartFrameXml(w: SlideWriter, el: ChartElement): string {
  const rid = w.rels.add(`${REL}/chart`, w.chartTarget(el))
  const nv = `<p:nvGraphicFramePr>${cNvPr(w, el, 'Gráfico')}<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>`
  return `<p:graphicFrame>${nv}${xfrmXml({ ...el, rot: 0 }, 'p:xfrm')}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="${NS_C}" r:id="${rid}"/></a:graphicData></a:graphic></p:graphicFrame>`
}

function elementXml(w: SlideWriter, el: SlideElement): string {
  switch (el.kind) {
    case 'shape':
      return shapeXml(w, el)
    case 'image':
      return imageXml(w, el) ?? ''
    case 'icon':
      return iconXml(w, el)
    case 'table':
      return tableXml(w, el)
    case 'chart':
      return chartFrameXml(w, el)
  }
}

/** Caja que envuelve elementos (sin tener en cuenta el giro: el grupo usa la transformación identidad). */
function bbox(els: SlideElement[]) {
  const x = Math.min(...els.map((e) => e.x))
  const y = Math.min(...els.map((e) => e.y))
  const x2 = Math.max(...els.map((e) => e.x + e.w))
  const y2 = Math.max(...els.map((e) => e.y + e.h))
  return { x, y, w: x2 - x, h: y2 - y }
}

function spTreeXml(w: SlideWriter, elements: SlideElement[]): string {
  let out = ''
  for (let i = 0; i < elements.length; ) {
    const el = elements[i]!
    if (!el.groupId) {
      out += elementXml(w, el)
      i++
      continue
    }
    const members: SlideElement[] = []
    while (i < elements.length && elements[i]!.groupId === el.groupId) members.push(elements[i++]!)
    if (members.length < 2) {
      out += elementXml(w, members[0]!)
      continue
    }
    const b = bbox(members)
    const id = w.nextId++
    const off = `<a:off x="${emu(b.x)}" y="${emu(b.y)}"/><a:ext cx="${emu(b.w)}" cy="${emu(b.h)}"/>`
    const ch = `<a:chOff x="${emu(b.x)}" y="${emu(b.y)}"/><a:chExt cx="${emu(b.w)}" cy="${emu(b.h)}"/>`
    out += `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${id}" name="Grupo ${id - 1}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm>${off}${ch}</a:xfrm></p:grpSpPr>${members.map((m) => elementXml(w, m)).join('')}</p:grpSp>`
  }
  return out
}

const GROUP_ROOT =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'

function backgroundXml(bg: Background | undefined, w: { theme: Theme; rels: Rels; mediaTarget(id: string): string | undefined }): string {
  if (!bg) return ''
  if (bg.type === 'solid') return `<p:bg><p:bgPr><a:solidFill>${colorXml(bg.color, w.theme)}</a:solidFill><a:effectLst/></p:bgPr></p:bg>`
  if (bg.type === 'gradient') return `<p:bg><p:bgPr>${gradientXml(bg.angle, bg.stops, w.theme)}<a:effectLst/></p:bgPr></p:bg>`
  const t = w.mediaTarget(bg.mediaId)
  if (!t) return ''
  return `<p:bg><p:bgPr><a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="${w.rels.add(`${REL}/image`, t)}"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>`
}

// ── Transiciones y animaciones ─────────────────────────────────────────────

const DIR_OUT: Record<Direction, string> = { right: 'l', left: 'r', bottom: 'u', top: 'd' }

function transitionXml(slide: Slide): string {
  const t = slide.transition
  if (!t || t.type === 'none') return ''
  const spd = t.duration <= 500 ? 'fast' : t.duration >= 1000 ? 'slow' : 'med'
  let kind: string
  switch (t.type) {
    case 'fade':
      kind = '<p:fade/>'
      break
    case 'push':
      kind = `<p:push dir="${DIR_OUT[t.dir ?? 'bottom']}"/>`
      break
    case 'wipe':
      kind = `<p:wipe dir="${DIR_OUT[t.dir ?? 'right']}"/>`
      break
    case 'zoom':
      kind = '<p:zoom/>'
      break
  }
  const dur = Math.max(1, Math.round(t.duration))
  return `<mc:AlternateContent xmlns:mc="${NS_MC}"><mc:Choice xmlns:p14="${NS_P14}" Requires="p14"><p:transition spd="${spd}" p14:dur="${dur}">${kind}</p:transition></mc:Choice><mc:Fallback><p:transition spd="${spd}">${kind}</p:transition></mc:Fallback></mc:AlternateContent>`
}

const FLY_OUT: Record<Direction, { sub: number; x: string; y: string }> = {
  left: { sub: 8, x: '0-#ppt_w/2', y: '#ppt_y' },
  right: { sub: 2, x: '1+#ppt_w/2', y: '#ppt_y' },
  top: { sub: 1, x: '#ppt_x', y: '0-#ppt_h/2' },
  bottom: { sub: 4, x: '#ppt_x', y: '1+#ppt_h/2' }
}

function timingXml(slide: Slide, spIds: Map<string, number>): string {
  const animated = slide.elements.filter((e) => e.anim && spIds.has(e.id))
  if (!animated.length) return ''
  let id = 3
  const tgt = (spid: number) => `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>`
  const set = (spid: number) =>
    `<p:set><p:cBhvr><p:cTn id="${id++}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>${tgt(spid)}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>`
  const anim = (spid: number, dur: number, name: string, from: string, to: string) =>
    `<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="${id++}" dur="${dur}" fill="hold"/>${tgt(spid)}<p:attrNameLst><p:attrName>${name}</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:strVal val="${from}"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="${to}"/></p:val></p:tav></p:tavLst></p:anim>`
  const fade = (spid: number, dur: number) =>
    `<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${id++}" dur="${dur}"/>${tgt(spid)}</p:cBhvr></p:animEffect>`
  const effect = (a: Animation, spid: number, first: boolean) => {
    const dur = Math.max(1, Math.round(a.duration || 500))
    let preset = 10
    let sub = 0
    let kids = ''
    const ctnId = id++
    switch (a.type) {
      case 'appear':
        preset = 1
        kids = set(spid)
        break
      case 'fade':
        kids = set(spid) + fade(spid, dur)
        break
      case 'fly': {
        const f = FLY_OUT[a.dir ?? 'bottom']
        preset = 2
        sub = f.sub
        kids = set(spid) + anim(spid, dur, 'ppt_x', f.x, '#ppt_x') + anim(spid, dur, 'ppt_y', f.y, '#ppt_y')
        break
      }
      case 'zoom':
        preset = 53
        sub = 16
        kids = set(spid) + anim(spid, dur, 'ppt_w', '0', '#ppt_w') + anim(spid, dur, 'ppt_h', '0', '#ppt_h') + fade(spid, dur)
        break
    }
    return `<p:par><p:cTn id="${ctnId}" presetID="${preset}" presetClass="entr" presetSubtype="${sub}" fill="hold" grpId="0" nodeType="${first ? 'clickEffect' : 'withEffect'}"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${kids}</p:childTnLst></p:cTn></p:par>`
  }
  const orders = [...new Set(animated.map((e) => e.anim!.order))].sort((a, b) => a - b)
  let clicks = ''
  for (const o of orders) {
    const outer = id++
    const inner = id++
    const effects = animated
      .filter((e) => e.anim!.order === o)
      .map((e, i) => effect(e.anim!, spIds.get(e.id)!, i === 0))
      .join('')
    clicks += `<p:par><p:cTn id="${outer}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="${inner}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${effects}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`
  }
  const bld = animated
    .filter((e) => e.kind === 'shape')
    .map((e) => `<p:bldP spid="${spIds.get(e.id)}" grpId="0"${(e as ShapeElement).text ? ' animBg="1"' : ''}/>`)
    .join('')
  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${clicks}</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst>${bld ? `<p:bldLst>${bld}</p:bldLst>` : ''}</p:timing>`
}

// ── Gráficos ───────────────────────────────────────────────────────────────

const colLetter = (i: number) => {
  let s = ''
  i++
  while (i > 0) {
    const m = (i - 1) % 26
    s = String.fromCharCode(65 + m) + s
    i = Math.floor((i - 1) / 26)
  }
  return s
}

const ACCENTS = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6']

export function chartXml(el: ChartElement, theme: Theme): string {
  const n = el.categories.length
  const strCache = (vals: string[]) => `<c:strCache><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v)}</c:v></c:pt>`).join('')}</c:strCache>`
  const numCache = (vals: number[]) =>
    `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${Number.isFinite(v) ? v : 0}</c:v></c:pt>`).join('')}</c:numCache>`
  const dLbls = el.showValues
    ? '<c:dLbls><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>'
    : ''
  const pie = el.chartType === 'pie'
  const line = el.chartType === 'line'
  const series = el.series
    .map((s, i) => {
      const col = colLetter(i + 1)
      const color = s.color ?? ACCENTS[i % ACCENTS.length]!
      const spPr = pie
        ? s.color
          ? `<c:spPr><a:solidFill>${colorXml(s.color, theme)}</a:solidFill></c:spPr>`
          : ''
        : line
          ? `<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill>${colorXml(color, theme)}</a:solidFill><a:round/></a:ln></c:spPr>`
          : `<c:spPr><a:solidFill>${colorXml(color, theme)}</a:solidFill></c:spPr>`
      const dPts = pie
        ? el.categories.map((_, pi) => `<c:dPt><c:idx val="${pi}"/><c:bubble3D val="0"/><c:spPr><a:solidFill>${colorXml(ACCENTS[pi % ACCENTS.length], theme)}</a:solidFill><a:ln w="12700"><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></a:ln></c:spPr></c:dPt>`).join('')
        : ''
      const tx = `<c:tx><c:strRef><c:f>Hoja1!$${col}$1</c:f>${strCache([s.name])}</c:strRef></c:tx>`
      const cat = `<c:cat><c:strRef><c:f>Hoja1!$A$2:$A$${n + 1}</c:f>${strCache(el.categories)}</c:strRef></c:cat>`
      const val = `<c:val><c:numRef><c:f>Hoja1!$${col}$2:$${col}$${n + 1}</c:f>${numCache(s.values.slice(0, n))}</c:numRef></c:val>`
      const head = `<c:idx val="${i}"/><c:order val="${i}"/>${tx}${spPr}`
      if (pie) return `<c:ser>${head}<c:explosion val="0"/>${dPts}${dLbls}${cat}${val}</c:ser>`
      if (line) return `<c:ser>${head}<c:marker><c:symbol val="circle"/><c:size val="5"/></c:marker>${dLbls}${cat}${val}<c:smooth val="0"/></c:ser>`
      return `<c:ser>${head}<c:invertIfNegative val="0"/>${dLbls}${cat}${val}</c:ser>`
    })
    .join('')
  const axIds = '<c:axId val="111111111"/><c:axId val="222222222"/>'
  let plot: string
  if (pie) plot = `<c:pieChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/></c:pieChart>`
  else if (line) plot = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/>${axIds}</c:lineChart>`
  else
    plot = `<c:barChart><c:barDir val="${el.chartType === 'bar' ? 'bar' : 'col'}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:gapWidth val="150"/><c:overlap val="-20"/>${axIds}</c:barChart>`
  const txPr = `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1200"><a:solidFill>${colorXml('tx1', theme)}</a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="es-ES"/></a:p></c:txPr>`
  const catPos = el.chartType === 'bar' ? 'l' : 'b'
  const valPos = el.chartType === 'bar' ? 'b' : 'l'
  const axes = pie
    ? ''
    : `<c:catAx><c:axId val="111111111"/><c:scaling><c:orientation val="${el.chartType === 'bar' ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${catPos}"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln w="9525"><a:solidFill><a:schemeClr val="tx1"><a:alpha val="40000"/></a:schemeClr></a:solidFill></a:ln></c:spPr>${txPr}<c:crossAx val="222222222"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx><c:valAx><c:axId val="222222222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${valPos}"/><c:majorGridlines><c:spPr><a:ln w="9525"><a:solidFill><a:schemeClr val="tx1"><a:alpha val="18000"/></a:schemeClr></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${txPr}<c:crossAx val="111111111"/><c:crosses val="${el.chartType === 'bar' ? 'max' : 'autoZero'}"/><c:crossBetween val="between"/></c:valAx>`
  const title = el.title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1600" b="1"><a:solidFill>${colorXml('tx1', theme)}</a:solidFill></a:defRPr></a:pPr><a:r><a:rPr lang="es-ES" sz="1600" b="1"/><a:t>${esc(el.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>`
    : '<c:autoTitleDeleted val="1"/>'
  const legend = el.showLegend ? `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${txPr}</c:legend>` : ''
  return `${XML_HEAD}<c:chartSpace xmlns:c="${NS_C}" xmlns:a="${NS_A}" xmlns:r="${NS_R}"><c:date1904 val="0"/><c:lang val="es-ES"/><c:roundedCorners val="0"/><c:chart>${title}<c:plotArea><c:layout/>${plot}${axes}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr><a:latin typeface="+mn-lt"/></a:defRPr></a:pPr><a:endParaRPr lang="es-ES"/></a:p></c:txPr><c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>`
}

/** Libro XLSX mínimo con los datos del gráfico (para «Editar datos» en PowerPoint). */
async function chartWorkbook(el: ChartElement): Promise<Uint8Array> {
  const z = new JSZip()
  const cell = (ref: string, v: string | number) =>
    typeof v === 'number' ? `<c r="${ref}"><v>${Number.isFinite(v) ? v : 0}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`
  const rows: string[] = []
  rows.push(`<row r="1">${cell('A1', '')}${el.series.map((s, i) => cell(`${colLetter(i + 1)}1`, s.name)).join('')}</row>`)
  el.categories.forEach((c, ri) => {
    const r = ri + 2
    rows.push(`<row r="${r}">${cell(`A${r}`, c)}${el.series.map((s, i) => cell(`${colLetter(i + 1)}${r}`, s.values[ri] ?? 0)).join('')}</row>`)
  })
  z.file(
    '[Content_Types].xml',
    `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`
  )
  z.file('_rels/.rels', `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`)
  z.file(
    'xl/workbook.xml',
    `${XML_HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${NS_R}"><sheets><sheet name="Hoja1" sheetId="1" r:id="rId1"/></sheets></workbook>`
  )
  z.file('xl/_rels/workbook.xml.rels', `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`)
  z.file('xl/worksheets/sheet1.xml', `${XML_HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.join('')}</sheetData></worksheet>`)
  return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}

// ── Tema, patrón y diseños ─────────────────────────────────────────────────

function themeXml(theme: Theme): string {
  const c = theme.colors
  const clr = (k: keyof typeof c) => `<a:${k}><a:srgbClr val="${c[k]}"/></a:${k}>`
  const scheme = `<a:clrScheme name="${esc(theme.name)}">${clr('dk1')}${clr('lt1')}${clr('dk2')}${clr('lt2')}${clr('accent1')}${clr('accent2')}${clr('accent3')}${clr('accent4')}${clr('accent5')}${clr('accent6')}${clr('hlink')}${clr('folHlink')}</a:clrScheme>`
  const font = (f: string) => `<a:latin typeface="${esc(f)}"/><a:ea typeface=""/><a:cs typeface=""/>`
  const fonts = `<a:fontScheme name="${esc(theme.name)}"><a:majorFont>${font(theme.fonts.heading)}</a:majorFont><a:minorFont>${font(theme.fonts.body)}</a:minorFont></a:fontScheme>`
  const ph = '<a:schemeClr val="phClr"/>'
  const fmt = `<a:fmtScheme name="${esc(theme.name)}"><a:fillStyleLst><a:solidFill>${ph}</a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:tint val="60000"/></a:schemeClr></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:shade val="80000"/></a:schemeClr></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="12700" cap="flat" cmpd="sng" algn="ctr"><a:solidFill>${ph}</a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln><a:ln w="19050" cap="flat" cmpd="sng" algn="ctr"><a:solidFill>${ph}</a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln><a:ln w="25400" cap="flat" cmpd="sng" algn="ctr"><a:solidFill>${ph}</a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill>${ph}</a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:tint val="95000"/></a:schemeClr></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:shade val="90000"/></a:schemeClr></a:solidFill></a:bgFillStyleLst></a:fmtScheme>`
  return `${XML_HEAD}<a:theme xmlns:a="${NS_A}" name="${esc(theme.name)}"><a:themeElements>${scheme}${fonts}${fmt}</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`
}

const CLR_MAP = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"'

function levelStyles(opts: { size: (l: number) => number; font: string; color: string; bullets: boolean; algn?: string }): string {
  let out = ''
  for (let l = 0; l < 9; l++) {
    const marL = opts.bullets ? emu(l * LEVEL_INDENT_PT + BULLET_INDENT_PT) : emu(l * LEVEL_INDENT_PT)
    const bu = opts.bullets ? '<a:buFont typeface="Arial"/><a:buChar char="•"/>' : '<a:buNone/>'
    out += `<a:lvl${l + 1}pPr marL="${marL}" indent="${opts.bullets ? emu(-BULLET_INDENT_PT) : 0}" algn="${opts.algn ?? 'l'}" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1">${bu}<a:defRPr sz="${Math.round(opts.size(l) * 100)}" kern="1200"><a:solidFill><a:schemeClr val="${opts.color}"/></a:solidFill><a:latin typeface="${opts.font}"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${l + 1}pPr>`
  }
  return out
}

function phSp(id: number, name: string, ph: string, x: number, y: number, w: number, h: number, body = true): string {
  const tx = body ? '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="es-ES"/></a:p></p:txBody>' : ''
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>${tx}</p:sp>`
}

function masterXml(pres: Presentation, layoutRids: string[]): string {
  const W = pres.size.cx / EMU_PER_PT
  const H = pres.size.cy / EMU_PER_PT
  const mx = W * 0.07
  const tree = `${GROUP_ROOT}${phSp(2, 'Marcador de título', '<p:ph type="title"/>', mx, H * 0.07, W - mx * 2, H * 0.16)}${phSp(3, 'Marcador de texto', '<p:ph type="body" idx="1"/>', mx, H * 0.27, W - mx * 2, H * 0.64)}`
  const ids = layoutRids.map((rid, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="${rid}"/>`).join('')
  const title = levelStyles({ size: () => 34, font: '+mj-lt', color: 'tx1', bullets: false })
  const body = levelStyles({ size: (l) => Math.max(12, 22 - l * 2), font: '+mn-lt', color: 'tx1', bullets: true })
  const other = levelStyles({ size: () => 18, font: '+mn-lt', color: 'tx1', bullets: false })
  return `${XML_HEAD}<p:sldMaster ${ROOT_NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${tree}</p:spTree></p:cSld><p:clrMap ${CLR_MAP}/><p:sldLayoutIdLst>${ids}</p:sldLayoutIdLst><p:txStyles><p:titleStyle>${title}</p:titleStyle><p:bodyStyle>${body}</p:bodyStyle><p:otherStyle>${other}</p:otherStyle></p:txStyles></p:sldMaster>`
}

const LAYOUT_TYPE: Record<LayoutId, string> = {
  title: 'title',
  'title-content': 'obj',
  'two-content': 'twoObj',
  'title-only': 'titleOnly',
  section: 'secHead',
  picture: 'picTx',
  blank: 'blank',
  custom: 'cust'
}

/**
 * Tipo e índice de marcador para cada rol, en el orden en que aparecen.
 * Lo usan igual los diseños y las diapositivas para que PowerPoint los empareje.
 */
function phAssigner(layout: LayoutId) {
  let next = 1
  return (role: string): { type: string; idx?: number } => {
    if (role === 'title') return { type: layout === 'title' ? 'ctrTitle' : 'title' }
    return { type: role === 'subTitle' ? 'subTitle' : role === 'pic' ? 'pic' : 'body', idx: next++ }
  }
}

function layoutXml(id: LayoutId, pres: Presentation): string {
  const assign = phAssigner(id)
  let sid = 2
  const sps = layoutPlaceholders(id, pres.size)
    .map((ph) => {
      const { type, idx } = assign(ph.placeholder ?? 'body')
      const name = type === 'title' || type === 'ctrTitle' ? 'Título' : type === 'subTitle' ? 'Subtítulo' : type === 'pic' ? 'Marcador de imagen' : 'Marcador de contenido'
      return phSp(sid++, `${name} ${sid - 2}`, `<p:ph${attrs({ type, idx })}/>`, ph.x, ph.y, ph.w, ph.h, type !== 'pic')
    })
    .join('')
  return `${XML_HEAD}<p:sldLayout ${ROOT_NS} type="${LAYOUT_TYPE[id]}" preserve="1"><p:cSld name="${esc(LAYOUT_NAMES[id])}"><p:spTree>${GROUP_ROOT}${sps}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`
}

function notesMasterXml(): string {
  const tree = `${GROUP_ROOT}${phSp(2, 'Imagen de diapositiva', '<p:ph type="sldImg" idx="2"/>', 90, 54, 360, 202.5, false)}${phSp(3, 'Notas', '<p:ph type="body" sz="quarter" idx="3"/>', 54, 290, 432, 360)}`
  const style = levelStyles({ size: () => 12, font: '+mn-lt', color: 'tx1', bullets: false })
  return `${XML_HEAD}<p:notesMaster ${ROOT_NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${tree}</p:spTree></p:cSld><p:clrMap ${CLR_MAP}/><p:notesStyle>${style}</p:notesStyle></p:notesMaster>`
}

function notesSlideXml(notes: string): string {
  const paras = notes
    .split('\n')
    .map((line) => `<a:p>${line ? `<a:r><a:rPr lang="es-ES" dirty="0"/><a:t>${esc(line)}</a:t></a:r>` : ''}<a:endParaRPr lang="es-ES"/></a:p>`)
    .join('')
  const img = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Imagen de diapositiva"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>`
  const body = `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notas"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody></p:sp>`
  return `${XML_HEAD}<p:notes ${ROOT_NS}><p:cSld><p:spTree>${GROUP_ROOT}${img}${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`
}

// ── Entrada principal ──────────────────────────────────────────────────────

/** Escribe la presentación como PPTX. */
export async function writePptx(pres: Presentation, options: WriteOptions = {}): Promise<Uint8Array> {
  const zip = new JSZip()
  const theme = pres.theme
  const overrides: [string, string][] = []
  const defaults = new Map<string, string>([
    ['rels', 'application/vnd.openxmlformats-package.relationships+xml'],
    ['xml', 'application/xml']
  ])
  const fallbackPng = options.fallbackPng ?? {}

  // Medios: solo los que se usan, una vez cada uno.
  const used = usedMedia(pres)
  const mediaPaths = new Map<string, string>()
  let mediaSeq = 1
  const addMedia = (data: Uint8Array, mime: string): string => {
    const ext = MEDIA_EXT[mime] ?? 'bin'
    defaults.set(ext, ext === 'svg' ? 'image/svg+xml' : mime)
    const name = `image${mediaSeq++}.${ext}`
    zip.file(`ppt/media/${name}`, data)
    return `../media/${name}`
  }
  const mediaTarget = (id: string): string | undefined => {
    if (!used.has(id)) return undefined
    const known = mediaPaths.get(id)
    if (known) return known
    const m: Media | undefined = pres.media[id]
    if (!m) return undefined
    const t = addMedia(m.data, m.mime)
    mediaPaths.set(id, t)
    return t
  }
  const svgCache = new Map<string, { png: string; svg: string }>()
  const svgTarget = (key: string, svg: string, png: Uint8Array) => {
    const known = svgCache.get(key)
    if (known) return known
    const t = { png: addMedia(png, 'image/png'), svg: addMedia(new TextEncoder().encode(svg), 'image/svg+xml') }
    svgCache.set(key, t)
    return t
  }

  // Diseños (todos, para que el usuario pueda cambiar de diseño en PowerPoint).
  const masterRels = new Rels()
  const layoutRids: string[] = []
  LAYOUT_IDS.forEach((id, i) => {
    const path = `ppt/slideLayouts/slideLayout${i + 1}.xml`
    zip.file(path, layoutXml(id, pres))
    const r = new Rels()
    r.add(`${REL}/slideMaster`, '../slideMasters/slideMaster1.xml')
    zip.file(`ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`, r.xml())
    overrides.push([`/${path}`, CT.layout])
    layoutRids.push(masterRels.add(`${REL}/slideLayout`, `../slideLayouts/slideLayout${i + 1}.xml`))
  })
  masterRels.add(`${REL}/theme`, '../theme/theme1.xml')
  zip.file('ppt/slideMasters/slideMaster1.xml', masterXml(pres, layoutRids))
  zip.file('ppt/slideMasters/_rels/slideMaster1.xml.rels', masterRels.xml())
  overrides.push(['/ppt/slideMasters/slideMaster1.xml', CT.master])
  zip.file('ppt/theme/theme1.xml', themeXml(theme))
  zip.file('ppt/theme/theme2.xml', themeXml(theme))
  overrides.push(['/ppt/theme/theme1.xml', CT.theme], ['/ppt/theme/theme2.xml', CT.theme])

  // Patrón de notas.
  zip.file('ppt/notesMasters/notesMaster1.xml', notesMasterXml())
  const nmRels = new Rels()
  nmRels.add(`${REL}/theme`, '../theme/theme2.xml')
  zip.file('ppt/notesMasters/_rels/notesMaster1.xml.rels', nmRels.xml())
  overrides.push(['/ppt/notesMasters/notesMaster1.xml', CT.notesMaster])

  // Diapositivas.
  const presRels = new Rels()
  presRels.add(`${REL}/slideMaster`, 'slideMasters/slideMaster1.xml')
  const notesMasterRid = presRels.add(`${REL}/notesMaster`, 'notesMasters/notesMaster1.xml')
  const sldIds: string[] = []
  let chartSeq = 1
  for (let si = 0; si < pres.slides.length; si++) {
    const slide = pres.slides[si]!
    const n = si + 1
    const rels = new Rels()
    const layoutIndex = Math.max(0, LAYOUT_IDS.indexOf(slide.layout))
    rels.add(`${REL}/slideLayout`, `../slideLayouts/slideLayout${layoutIndex + 1}.xml`)
    const pending: Promise<void>[] = []
    const w: SlideWriter = {
      pres,
      theme,
      rels,
      nextId: 2,
      spIds: new Map(),
      mediaTarget,
      svgTarget,
      fallbackPng,
      phIndex: phAssigner(slide.layout),
      chartTarget: (el) => {
        const k = chartSeq++
        zip.file(`ppt/charts/chart${k}.xml`, chartXml(el, theme))
        overrides.push([`/ppt/charts/chart${k}.xml`, CT.chart])
        const cr = new Rels()
        cr.add(`${REL}/package`, `../embeddings/Hoja_de_datos${k}.xlsx`)
        zip.file(`ppt/charts/_rels/chart${k}.xml.rels`, cr.xml())
        defaults.set('xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        pending.push(chartWorkbook(el).then((b) => void zip.file(`ppt/embeddings/Hoja_de_datos${k}.xlsx`, b)))
        return `../charts/chart${k}.xml`
      }
    }
    const tree = spTreeXml(w, slide.elements)
    const bg = backgroundXml(slide.background, { theme, rels, mediaTarget })
    const xml = `${XML_HEAD}<p:sld ${ROOT_NS}${slide.hidden ? ' show="0"' : ''}><p:cSld>${bg}<p:spTree>${GROUP_ROOT}${tree}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${transitionXml(slide)}${timingXml(slide, w.spIds)}</p:sld>`
    await Promise.all(pending)
    if (slide.notes.trim()) {
      zip.file(`ppt/notesSlides/notesSlide${n}.xml`, notesSlideXml(slide.notes))
      const nr = new Rels()
      nr.add(`${REL}/notesMaster`, '../notesMasters/notesMaster1.xml')
      nr.add(`${REL}/slide`, `../slides/slide${n}.xml`)
      zip.file(`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, nr.xml())
      overrides.push([`/ppt/notesSlides/notesSlide${n}.xml`, CT.notesSlide])
      rels.add(`${REL}/notesSlide`, `../notesSlides/notesSlide${n}.xml`)
    }
    zip.file(`ppt/slides/slide${n}.xml`, xml)
    zip.file(`ppt/slides/_rels/slide${n}.xml.rels`, rels.xml())
    overrides.push([`/ppt/slides/slide${n}.xml`, CT.slide])
    sldIds.push(`<p:sldId id="${255 + n}" r:id="${presRels.add(`${REL}/slide`, `slides/slide${n}.xml`)}"/>`)
  }

  presRels.add(`${REL}/presProps`, 'presProps.xml')
  presRels.add(`${REL}/viewProps`, 'viewProps.xml')
  presRels.add(`${REL}/theme`, 'theme/theme1.xml')
  presRels.add(`${REL}/tableStyles`, 'tableStyles.xml')
  const defaultText = levelStyles({ size: () => 18, font: '+mn-lt', color: 'tx1', bullets: false }).replace(/ marL="\d+" indent="-?\d+"/g, '')
  zip.file(
    'ppt/presentation.xml',
    `${XML_HEAD}<p:presentation ${ROOT_NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="${notesMasterRid}"/></p:notesMasterIdLst>${sldIds.length ? `<p:sldIdLst>${sldIds.join('')}</p:sldIdLst>` : ''}<p:sldSz cx="${pres.size.cx}" cy="${pres.size.cy}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle>${defaultText}</p:defaultTextStyle></p:presentation>`
  )
  zip.file('ppt/_rels/presentation.xml.rels', presRels.xml())
  overrides.push(['/ppt/presentation.xml', CT.presentation])
  zip.file('ppt/presProps.xml', `${XML_HEAD}<p:presentationPr ${ROOT_NS}/>`)
  zip.file(
    'ppt/viewProps.xml',
    `${XML_HEAD}<p:viewPr ${ROOT_NS}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:gridSpacing cx="72008" cy="72008"/></p:viewPr>`
  )
  zip.file('ppt/tableStyles.xml', `${XML_HEAD}<a:tblStyleLst xmlns:a="${NS_A}" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`)
  overrides.push(['/ppt/presProps.xml', CT.presProps], ['/ppt/viewProps.xml', CT.viewProps], ['/ppt/tableStyles.xml', CT.tableStyles])

  // Propiedades del paquete.
  const now = (options.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z')
  zip.file(
    'docProps/core.xml',
    `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${pres.title ? `<dc:title>${esc(pres.title)}</dc:title>` : ''}<dc:creator>Astra Archives</dc:creator><cp:lastModifiedBy>Astra Archives</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`
  )
  zip.file(
    'docProps/app.xml',
    `${XML_HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Astra Archives</Application><Slides>${pres.slides.length}</Slides><Notes>${pres.slides.filter((s) => s.notes.trim()).length}</Notes><HiddenSlides>${pres.slides.filter((s) => s.hidden).length}</HiddenSlides></Properties>`
  )
  overrides.push(['/docProps/core.xml', CT.core], ['/docProps/app.xml', CT.app])
  const pkg = new Rels()
  pkg.add(`${REL}/officeDocument`, 'ppt/presentation.xml')
  pkg.add('http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml')
  pkg.add(`${REL}/extended-properties`, 'docProps/app.xml')
  zip.file('_rels/.rels', pkg.xml())

  zip.file(
    '[Content_Types].xml',
    `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${[...defaults]
      .map(([ext, type]) => `<Default Extension="${ext}" ContentType="${type}"/>`)
      .join('')}${overrides.map(([p, t]) => `<Override PartName="${p}" ContentType="${t}"/>`).join('')}</Types>`
  )
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 }, mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' })
}
