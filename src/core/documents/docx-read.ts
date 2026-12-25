import JSZip from 'jszip'
import {
  DocxError,
  PARAGRAPH_DEFAULTS,
  STYLE_IDS,
  defaultDocAttrs,
  defaultPage,
  defaultStyles,
  emptyParagraph,
  type DocAttrs,
  type DocComment,
  type ImportResult,
  type PMMark,
  type PMNode,
  type PageSetup,
  type ParagraphAttrs,
  type StyleDef,
  type StyleId,
  type StyleSheet,
  type TextAlign
} from './model'
import { attr, child, children, find, findAll, innerText, num, onOff, parseXml, path, type XNode } from './xml'

/**
 * Lector de DOCX propio: convierte WordprocessingML en el modelo del editor.
 *
 * Cubre párrafos y runs con formato, estilos (con herencia y nombres localizados), numeración,
 * tablas con celdas combinadas, imágenes, enlaces, saltos, secciones, encabezado y pie, notas al pie,
 * comentarios (con respuestas y estado resuelto) y control de cambios. Lo que no se puede representar
 * se anota en `lost` para avisar al usuario.
 */

/* ── Propiedades de run ────────────────────────────────────────────────── */

interface RunProps {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  sup?: boolean
  sub?: boolean
  color?: string
  /** puntos */
  size?: number
  font?: string
  highlight?: string
}

const HIGHLIGHT_COLORS: Record<string, string> = {
  yellow: 'ffff00',
  green: '00ff00',
  cyan: '00ffff',
  magenta: 'ff00ff',
  blue: '0000ff',
  red: 'ff0000',
  darkBlue: '000080',
  darkCyan: '008080',
  darkGreen: '008000',
  darkMagenta: '800080',
  darkRed: '800000',
  darkYellow: '808000',
  darkGray: '808080',
  lightGray: 'c0c0c0',
  black: '000000',
  white: 'ffffff'
}

function readRPr(rPr: XNode | undefined): RunProps {
  const p: RunProps = {}
  if (!rPr) return p
  const b = onOff(child(rPr, 'w:b'))
  if (b !== undefined) p.bold = b
  const i = onOff(child(rPr, 'w:i'))
  if (i !== undefined) p.italic = i
  const u = child(rPr, 'w:u')
  if (u) p.underline = attr(u, 'w:val') !== 'none'
  const s = onOff(child(rPr, 'w:strike')) ?? onOff(child(rPr, 'w:dstrike'))
  if (s !== undefined) p.strike = s
  const va = attr(child(rPr, 'w:vertAlign'), 'w:val')
  if (va === 'superscript') p.sup = true
  if (va === 'subscript') p.sub = true
  const color = attr(child(rPr, 'w:color'), 'w:val')
  if (color && /^[0-9a-f]{6}$/i.test(color)) p.color = color.toLowerCase()
  const sz = num(attr(child(rPr, 'w:sz'), 'w:val'))
  if (sz) p.size = sz / 2
  const fonts = child(rPr, 'w:rFonts')
  const font = attr(fonts, 'w:ascii') ?? attr(fonts, 'w:hAnsi') ?? attr(fonts, 'w:cs')
  if (font) p.font = font
  const hl = attr(child(rPr, 'w:highlight'), 'w:val')
  if (hl && hl !== 'none' && HIGHLIGHT_COLORS[hl]) p.highlight = HIGHLIGHT_COLORS[hl]
  const shd = attr(child(rPr, 'w:shd'), 'w:fill')
  if (!p.highlight && shd && /^[0-9a-f]{6}$/i.test(shd) && shd.toLowerCase() !== 'ffffff') p.highlight = shd.toLowerCase()
  return p
}

function marksFor(p: RunProps, base: StyleDef = {}): PMMark[] {
  const marks: PMMark[] = []
  if (p.bold && !base.bold) marks.push({ type: 'bold' })
  if (p.italic && !base.italic) marks.push({ type: 'italic' })
  if (p.underline && !base.underline) marks.push({ type: 'underline' })
  if (p.strike) marks.push({ type: 'strike' })
  if (p.sup) marks.push({ type: 'superscript' })
  if (p.sub) marks.push({ type: 'subscript' })
  const style: Record<string, string | null> = { color: null, fontFamily: null, fontSize: null }
  let any = false
  if (p.color && p.color !== (base.color ?? '000000').toLowerCase()) {
    style.color = `#${p.color}`
    any = true
  }
  if (p.font && p.font !== base.font) {
    style.fontFamily = p.font
    any = true
  }
  if (p.size && p.size !== base.size) {
    style.fontSize = `${p.size}pt`
    any = true
  }
  if (any) marks.push({ type: 'textStyle', attrs: style })
  if (p.highlight) marks.push({ type: 'highlight', attrs: { color: `#${p.highlight}` } })
  return marks
}

/* ── Propiedades de párrafo ────────────────────────────────────────────── */

interface ParaProps {
  align?: TextAlign
  indentLeft?: number
  indentRight?: number
  firstLine?: number
  spaceBefore?: number
  spaceAfter?: number
  lineHeight?: string
  keepNext?: boolean
  numId?: string
  ilvl?: number
  pageBreakBefore?: boolean
}

const twipsToPt = (v: number) => Math.round((v / 20) * 10) / 10

function readPPr(pPr: XNode | undefined): ParaProps {
  const p: ParaProps = {}
  if (!pPr) return p
  const jc = attr(child(pPr, 'w:jc'), 'w:val')
  if (jc === 'center') p.align = 'center'
  else if (jc === 'right' || jc === 'end') p.align = 'right'
  else if (jc === 'both' || jc === 'distribute') p.align = 'justify'
  else if (jc === 'left' || jc === 'start') p.align = 'left'
  const ind = child(pPr, 'w:ind')
  if (ind) {
    const left = num(attr(ind, 'w:left') ?? attr(ind, 'w:start'))
    const right = num(attr(ind, 'w:right') ?? attr(ind, 'w:end'))
    const first = num(attr(ind, 'w:firstLine'))
    const hanging = num(attr(ind, 'w:hanging'))
    if (left !== undefined) p.indentLeft = twipsToPt(left)
    if (right !== undefined) p.indentRight = twipsToPt(right)
    if (first !== undefined) p.firstLine = twipsToPt(first)
    if (hanging !== undefined) p.firstLine = -twipsToPt(hanging)
  }
  const sp = child(pPr, 'w:spacing')
  if (sp) {
    const before = num(attr(sp, 'w:before'))
    const after = num(attr(sp, 'w:after'))
    if (before !== undefined && attr(sp, 'w:beforeAutospacing') !== '1') p.spaceBefore = twipsToPt(before)
    if (after !== undefined && attr(sp, 'w:afterAutospacing') !== '1') p.spaceAfter = twipsToPt(after)
    const line = num(attr(sp, 'w:line'))
    const rule = attr(sp, 'w:lineRule') ?? 'auto'
    if (line) p.lineHeight = rule === 'auto' ? String(Math.round((line / 240) * 100) / 100) : `${twipsToPt(line)}pt`
  }
  const kn = onOff(child(pPr, 'w:keepNext'))
  if (kn !== undefined) p.keepNext = kn
  const numPr = child(pPr, 'w:numPr')
  if (numPr) {
    p.numId = attr(child(numPr, 'w:numId'), 'w:val')
    p.ilvl = num(attr(child(numPr, 'w:ilvl'), 'w:val')) ?? 0
  }
  const pbb = onOff(child(pPr, 'w:pageBreakBefore'))
  if (pbb) p.pageBreakBefore = true
  return p
}

/* ── Estilos ───────────────────────────────────────────────────────────── */

interface RawStyle {
  id: string
  name: string
  type: string
  basedOn?: string
  ppr: ParaProps
  rpr: RunProps
}

interface StyleInfo {
  raw: Map<string, RawStyle>
  defaultsR: RunProps
  defaultsP: ParaProps
  /** id del estilo de párrafo por defecto (normalmente «Normal»). */
  defaultParagraph: string
  /** styleId del documento → estilo propio */
  mapping: Map<string, StyleId>
  sheet: StyleSheet
}

const NAME_TO_STYLE: Record<string, StyleId> = {
  normal: 'Normal',
  title: 'Title',
  subtitle: 'Subtitle',
  'heading 1': 'Heading1',
  'heading 2': 'Heading2',
  'heading 3': 'Heading3',
  quote: 'Quote',
  'intense quote': 'Quote',
  // nombres localizados frecuentes (Word en español)
  título: 'Title',
  subtítulo: 'Subtitle',
  'título 1': 'Heading1',
  'título 2': 'Heading2',
  'título 3': 'Heading3',
  cita: 'Quote',
  'cita destacada': 'Quote'
}

function resolveStyle(info: Pick<StyleInfo, 'raw'>, id: string | undefined, seen = new Set<string>()): { p: ParaProps; r: RunProps } {
  if (!id || seen.has(id)) return { p: {}, r: {} }
  seen.add(id)
  const s = info.raw.get(id)
  if (!s) return { p: {}, r: {} }
  const parent = resolveStyle(info, s.basedOn, seen)
  return { p: { ...parent.p, ...s.ppr }, r: { ...parent.r, ...s.rpr } }
}

function toStyleDef(p: ParaProps, r: RunProps): StyleDef {
  const d: StyleDef = {}
  if (r.font) d.font = r.font
  if (r.size) d.size = r.size
  if (r.color) d.color = r.color
  if (r.bold !== undefined) d.bold = r.bold
  if (r.italic !== undefined) d.italic = r.italic
  if (r.underline !== undefined) d.underline = r.underline
  if (p.align) d.align = p.align
  if (p.spaceBefore !== undefined) d.spaceBefore = p.spaceBefore
  if (p.spaceAfter !== undefined) d.spaceAfter = p.spaceAfter
  if (p.lineHeight) d.lineHeight = p.lineHeight
  if (p.indentLeft !== undefined) d.indentLeft = p.indentLeft
  if (p.indentRight !== undefined) d.indentRight = p.indentRight
  if (p.firstLine !== undefined) d.firstLine = p.firstLine
  if (p.keepNext !== undefined) d.keepNext = p.keepNext
  return d
}

function readStyles(xml: XNode | undefined): StyleInfo {
  const raw = new Map<string, RawStyle>()
  let defaultParagraph = 'Normal'
  const docDefaults = child(xml, 'w:docDefaults')
  const defaultsR = readRPr(path(docDefaults, 'w:rPrDefault', 'w:rPr'))
  const defaultsP = readPPr(path(docDefaults, 'w:pPrDefault', 'w:pPr'))
  for (const s of children(xml, 'w:style')) {
    const id = attr(s, 'w:styleId')
    if (!id) continue
    const type = attr(s, 'w:type') ?? 'paragraph'
    if (type === 'paragraph' && attr(s, 'w:default') === '1') defaultParagraph = id
    raw.set(id, {
      id,
      type,
      name: (attr(child(s, 'w:name'), 'w:val') ?? id).toLowerCase(),
      basedOn: attr(child(s, 'w:basedOn'), 'w:val'),
      ppr: readPPr(child(s, 'w:pPr')),
      rpr: readRPr(child(s, 'w:rPr'))
    })
  }

  const mapping = new Map<string, StyleId>()
  for (const s of raw.values()) {
    if (s.type !== 'paragraph') continue
    const mapped = NAME_TO_STYLE[s.name] ?? (STYLE_IDS as readonly string[]).find((x) => x.toLowerCase() === s.id.toLowerCase())
    if (mapped) mapping.set(s.id, mapped as StyleId)
  }
  mapping.set(defaultParagraph, 'Normal')

  const info: StyleInfo = { raw, defaultsR, defaultsP, defaultParagraph, mapping, sheet: defaultStyles() }
  const normalResolved = resolveStyle(info, defaultParagraph)
  const normal = toStyleDef({ ...defaultsP, ...normalResolved.p }, { ...defaultsR, ...normalResolved.r })
  const sheet = defaultStyles({ font: normal.font ?? 'Calibri', size: normal.size ?? 11 })
  sheet.Normal = { ...sheet.Normal, ...normal }
  for (const [docId, ours] of mapping) {
    if (ours === 'Normal') continue
    const r = resolveStyle(info, docId)
    sheet[ours] = { ...sheet.Normal, ...toStyleDef({ ...defaultsP, ...r.p }, { ...defaultsR, ...r.r }) }
  }
  info.sheet = sheet
  return info
}

/* ── Numeración ────────────────────────────────────────────────────────── */

interface Numbering {
  /** numId → formato por nivel ('bullet' | 'decimal' | …) */
  levels: Map<string, string[]>
  /** numId → definición abstracta (las listas que la comparten siguen la misma numeración). */
  abstractOf: Map<string, string>
  /** numId → número inicial por nivel (con los «startOverride» de la instancia ya aplicados). */
  starts: Map<string, number[]>
  /** numId → niveles que la instancia reinicia («startOverride»). */
  restarts: Map<string, Set<number>>
  /** Contador por definición abstracta y nivel («abs:nivel») del último número usado. */
  counters: Map<string, number>
  /** Instancias que ya han empezado (su reinicio solo cuenta la primera vez). */
  used: Set<string>
}

function readNumbering(xml: XNode | undefined): Numbering {
  const abstract = new Map<string, { fmts: string[]; starts: number[] }>()
  for (const a of children(xml, 'w:abstractNum')) {
    const id = attr(a, 'w:abstractNumId')
    if (!id) continue
    const fmts: string[] = []
    const starts: number[] = []
    for (const lvl of children(a, 'w:lvl')) {
      const i = num(attr(lvl, 'w:ilvl')) ?? 0
      fmts[i] = attr(child(lvl, 'w:numFmt'), 'w:val') ?? 'decimal'
      starts[i] = num(attr(child(lvl, 'w:start'), 'w:val')) ?? 1
    }
    abstract.set(id, { fmts, starts })
  }
  const numbering: Numbering = { levels: new Map(), abstractOf: new Map(), starts: new Map(), restarts: new Map(), counters: new Map(), used: new Set() }
  for (const n of children(xml, 'w:num')) {
    const id = attr(n, 'w:numId')
    const abs = attr(child(n, 'w:abstractNumId'), 'w:val')
    if (!id || !abs || !abstract.has(abs)) continue
    const def = abstract.get(abs)!
    const starts = [...def.starts]
    const restarts = new Set<number>()
    for (const o of children(n, 'w:lvlOverride')) {
      const i = num(attr(o, 'w:ilvl')) ?? 0
      const start = num(attr(child(o, 'w:startOverride'), 'w:val'))
      if (start !== undefined) {
        starts[i] = start
        restarts.add(i)
      }
    }
    numbering.levels.set(id, def.fmts)
    numbering.abstractOf.set(id, abs)
    numbering.starts.set(id, starts)
    numbering.restarts.set(id, restarts)
  }
  return numbering
}

/**
 * Número con el que empieza una lista que usa `numId` en el nivel `ilvl`, y avanza el contador
 * `count` elementos. En Word, una lista numerada interrumpida por otros párrafos continúa la
 * numeración (1, 2, párrafo, 3) salvo que se reinicie.
 */
function takeNumbers(numbering: Numbering, numId: string, ilvl: number, count: number): number {
  const key = `${numbering.abstractOf.get(numId) ?? numId}:${ilvl}`
  const levelStart = numbering.starts.get(numId)?.[ilvl] ?? 1
  const restart = !numbering.used.has(`${numId}:${ilvl}`) && !!numbering.restarts.get(numId)?.has(ilvl)
  numbering.used.add(`${numId}:${ilvl}`)
  const prev = numbering.counters.get(key)
  const start = prev === undefined || restart ? levelStart : prev + 1
  numbering.counters.set(key, start + count - 1)
  return start
}

/* ── Contexto de lectura ───────────────────────────────────────────────── */

interface Rel {
  target: string
  type: string
  external: boolean
}

interface Ctx {
  zip: JSZip
  rels: Map<string, Rel>
  styles: StyleInfo
  numbering: Numbering
  footnotes: Map<string, string>
  lost: Set<string>
  approximated: Set<string>
  /** Comentarios abiertos en el párrafo actual (commentRangeStart sin End). */
  openComments: Set<string>
  /** Marcadores de posición pendientes (bookmarkStart) para el siguiente párrafo. */
  pendingBookmark: string | null
  media: Map<string, string>
  /** Estado de campos complejos (fldChar). */
  field: { instr: string; stage: 'none' | 'instr' | 'result'; hyperlink?: string } | null
  inHeaderFooter: boolean
}

function relsPathFor(partPath: string) {
  const i = partPath.lastIndexOf('/')
  return `${partPath.slice(0, i)}/_rels/${partPath.slice(i + 1)}.rels`
}

function resolveTarget(base: string, target: string) {
  if (target.startsWith('/')) return target.slice(1)
  const parts = base.split('/').slice(0, -1)
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg !== '.') parts.push(seg)
  }
  return parts.join('/')
}

async function readRels(zip: JSZip, partPath: string): Promise<Map<string, Rel>> {
  const map = new Map<string, Rel>()
  const file = zip.file(relsPathFor(partPath))
  if (!file) return map
  const xml = parseXml(await file.async('string'))
  for (const r of children(xml, 'Relationship')) {
    const id = attr(r, 'Id')
    const target = attr(r, 'Target')
    if (!id || !target) continue
    const external = attr(r, 'TargetMode') === 'External'
    map.set(id, { target: external ? target : resolveTarget(partPath, target), type: attr(r, 'Type') ?? '', external })
  }
  return map
}

async function readPart(zip: JSZip, p: string): Promise<XNode | undefined> {
  const f = zip.file(p)
  if (!f) return undefined
  return parseXml(await f.async('string'))
}

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  webp: 'image/webp',
  svg: 'image/svg+xml'
}

function base64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

async function imageDataUri(ctx: Ctx, relId: string | undefined): Promise<string | null> {
  if (!relId) return null
  const rel = ctx.rels.get(relId)
  if (!rel || rel.external) return null
  const cached = ctx.media.get(rel.target)
  if (cached) return cached
  const ext = rel.target.split('.').pop()?.toLowerCase() ?? ''
  const mime = MIME[ext]
  if (!mime) {
    ctx.lost.add(`imágenes en formato ${ext.toUpperCase()}`)
    return null
  }
  const f = ctx.zip.file(rel.target)
  if (!f) return null
  const uri = `data:${mime};base64,${base64(await f.async('uint8array'))}`
  ctx.media.set(rel.target, uri)
  return uri
}

/* ── Contenido de párrafo (inline) ─────────────────────────────────────── */

interface InlineState {
  insertion?: { id: string; author: string; date: string }
  deletion?: { id: string; author: string; date: string }
  link?: string
}

function changeAttrs(n: XNode) {
  return {
    id: attr(n, 'w:id') ?? String(Math.random()).slice(2, 10),
    author: attr(n, 'w:author') ?? 'Desconocido',
    date: attr(n, 'w:date') ?? ''
  }
}

function pushText(out: PMNode[], text: string, marks: PMMark[]) {
  if (!text) return
  const last = out[out.length - 1]
  if (last && last.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(marks)) {
    last.text += text
    return
  }
  out.push(marks.length ? { type: 'text', text, marks } : { type: 'text', text })
}

async function readRun(ctx: Ctx, r: XNode, state: InlineState, base: StyleDef, out: PMNode[], extraRun: RunProps = {}) {
  const charStyle = attr(path(r, 'w:rPr', 'w:rStyle'), 'w:val')
  const fromCharStyle = charStyle ? resolveStyle(ctx.styles, charStyle).r : {}
  const props = { ...extraRun, ...fromCharStyle, ...readRPr(child(r, 'w:rPr')) }
  const rPr = child(r, 'w:rPr')
  if (onOff(child(rPr, 'w:caps')) || onOff(child(rPr, 'w:smallCaps'))) ctx.approximated.add('mayúsculas y versalitas')
  const marks = marksFor(props, base)
  if (state.link) marks.push({ type: 'link', attrs: { href: state.link, target: state.link.startsWith('#') ? null : '_blank' } })
  for (const id of ctx.openComments) marks.push({ type: 'comment', attrs: { id } })
  if (state.insertion) marks.push({ type: 'insertion', attrs: state.insertion })
  if (state.deletion) marks.push({ type: 'deletion', attrs: state.deletion })

  for (const c of r.children) {
    switch (c.name) {
      case 'w:t':
      case 'w:delText':
        if (ctx.field?.stage === 'instr') break
        pushText(out, innerText(c), marks)
        break
      case 'w:tab':
        pushText(out, '\t', marks)
        break
      case 'w:noBreakHyphen':
        pushText(out, '‑', marks)
        break
      case 'w:sym': {
        const code = attr(c, 'w:char')
        if (code) pushText(out, String.fromCharCode(parseInt(code, 16) & 0xffff), marks)
        break
      }
      case 'w:br':
      case 'w:cr':
        if (attr(c, 'w:type') === 'page') out.push({ type: 'pageBreakInline' })
        // El salto de columna no se representa: se pierde al guardar.
        else if (attr(c, 'w:type') === 'column') ctx.lost.add('saltos de columna')
        else out.push({ type: 'hardBreak', marks: marks.length ? marks : undefined })
        break
      case 'w:footnoteReference': {
        const id = attr(c, 'w:id') ?? ''
        out.push({ type: 'footnote', attrs: { text: ctx.footnotes.get(id) ?? '' } })
        break
      }
      case 'w:endnoteReference':
        // Ni la llamada ni el texto de la nota final se muestran ni se guardan.
        ctx.lost.add('notas al final')
        break
      case 'w:fldChar': {
        const t = attr(c, 'w:fldCharType')
        if (t === 'begin') ctx.field = { instr: '', stage: 'instr' }
        else if (t === 'separate' && ctx.field) {
          ctx.field.stage = 'result'
          handleFieldStart(ctx, out, marks, state)
        } else if (t === 'end') {
          if (ctx.field?.hyperlink && state.link === ctx.field.hyperlink) state.link = undefined
          ctx.field = null
        }
        break
      }
      case 'w:instrText':
        if (ctx.field) ctx.field.instr += innerText(c)
        break
      case 'w:drawing':
        await readDrawing(ctx, c, out, marks)
        break
      case 'w:pict':
      case 'w:object':
        // VML: puede ser un cuadro de texto, una imagen antigua o una forma.
        if (find(c, 'v:textbox') || find(c, 'w:txbxContent')) ctx.lost.add('cuadros de texto')
        else if (c.name === 'w:object') ctx.lost.add('objetos incrustados')
        else if (find(c, 'v:imagedata')) ctx.lost.add('imágenes antiguas (VML)')
        else ctx.lost.add('formas')
        break
      case 'mc:AlternateContent': {
        const choice = child(c, 'mc:Choice')
        const drawing = choice ? find(choice, 'w:drawing') : undefined
        if (drawing) await readDrawing(ctx, drawing, out, marks)
        else ctx.lost.add('formas')
        break
      }
      default:
        noteUnread(ctx, c)
        break
    }
  }
}

/** Un elemento que no se sabe leer: si llevaba texto, se avisa de que falta. */
function noteUnread(ctx: Ctx, n: XNode) {
  if (find(n, 'w:t')) ctx.lost.add('texto dentro de elementos no admitidos')
}

/** Interpreta la instrucción de un campo complejo cuando empieza su resultado. */
function handleFieldStart(ctx: Ctx, out: PMNode[], marks: PMMark[], state: InlineState) {
  const instr = (ctx.field?.instr ?? '').trim()
  const kind = instr.split(/\s+/)[0]?.toUpperCase()
  if (kind === 'PAGE' || kind === 'NUMPAGES' || kind === 'SECTIONPAGES') {
    out.push({ type: 'field', attrs: { kind: kind === 'PAGE' ? 'page' : 'pages' }, marks: marks.length ? marks : undefined })
    // El resultado (número calculado por Word) se descarta: el campo se pinta solo.
    ctx.field!.stage = 'instr'
  } else if (kind === 'HYPERLINK') {
    const m = instr.match(/HYPERLINK\s+(?:\\l\s+)?"([^"]+)"/i)
    const anchor = /\\l/.test(instr)
    if (m) {
      state.link = anchor ? `#${m[1]}` : m[1]
      ctx.field!.hyperlink = state.link
    }
  }
}

async function readDrawing(ctx: Ctx, drawing: XNode, out: PMNode[], marks: PMMark[]) {
  const holder = child(drawing, 'wp:inline') ?? child(drawing, 'wp:anchor')
  if (!holder) return
  if (holder.name === 'wp:anchor') ctx.approximated.add('imágenes flotantes (se muestran en línea con el texto)')
  const graphicData = path(holder, 'a:graphic', 'a:graphicData')
  const uri = attr(graphicData, 'uri') ?? ''
  if (uri.includes('/chart')) {
    ctx.lost.add('gráficos')
    return
  }
  if (uri.includes('wordprocessingShape') || uri.includes('wordprocessingGroup')) {
    ctx.lost.add('formas y cuadros de texto')
    return
  }
  if (uri.includes('diagram')) {
    ctx.lost.add('SmartArt')
    return
  }
  const blip = find(graphicData, 'a:blip')
  const src = await imageDataUri(ctx, attr(blip, 'r:embed'))
  if (!src) return
  const extent = child(holder, 'wp:extent')
  const cx = num(attr(extent, 'cx'))
  const cy = num(attr(extent, 'cy'))
  const docPr = child(holder, 'wp:docPr')
  out.push({
    type: 'image',
    attrs: {
      src,
      alt: attr(docPr, 'descr') ?? attr(docPr, 'title') ?? null,
      title: null,
      width: cx ? Math.round(cx / 9525) : null,
      height: cy ? Math.round(cy / 9525) : null
    },
    marks: marks.filter((m) => m.type === 'link' || m.type === 'insertion' || m.type === 'deletion').length
      ? marks.filter((m) => m.type === 'link' || m.type === 'insertion' || m.type === 'deletion')
      : undefined
  })
}

async function readInline(ctx: Ctx, nodes: XNode[], state: InlineState, base: StyleDef, out: PMNode[], bookmarks: string[]) {
  for (const n of nodes) {
    switch (n.name) {
      case 'w:r':
        await readRun(ctx, n, state, base, out)
        break
      case 'w:hyperlink': {
        const rid = attr(n, 'r:id')
        const anchor = attr(n, 'w:anchor')
        const href = rid ? ctx.rels.get(rid)?.target : anchor ? `#${anchor}` : undefined
        const safe = href && (/^(https?:|mailto:)/i.test(href) || href.startsWith('#')) ? href : undefined
        await readInline(ctx, n.children, { ...state, link: safe ?? state.link }, base, out, bookmarks)
        break
      }
      case 'w:ins':
        await readInline(ctx, n.children, { ...state, insertion: changeAttrs(n) }, base, out, bookmarks)
        break
      case 'w:del':
        await readInline(ctx, n.children, { ...state, deletion: changeAttrs(n) }, base, out, bookmarks)
        break
      case 'w:moveFrom':
        await readInline(ctx, n.children, { ...state, deletion: changeAttrs(n) }, base, out, bookmarks)
        break
      case 'w:moveTo':
        await readInline(ctx, n.children, { ...state, insertion: changeAttrs(n) }, base, out, bookmarks)
        break
      case 'w:commentRangeStart': {
        const id = attr(n, 'w:id')
        if (id) ctx.openComments.add(id)
        break
      }
      case 'w:commentRangeEnd': {
        const id = attr(n, 'w:id')
        if (id) ctx.openComments.delete(id)
        break
      }
      case 'w:bookmarkStart': {
        const name = attr(n, 'w:name')
        if (name && name !== '_GoBack') bookmarks.push(name)
        break
      }
      case 'w:smartTag':
      case 'w:customXml':
      case 'w:sdt':
        await readInline(ctx, n.name === 'w:sdt' ? (child(n, 'w:sdtContent')?.children ?? []) : n.children, state, base, out, bookmarks)
        break
      case 'w:fldSimple': {
        const instr = (attr(n, 'w:instr') ?? '').trim().toUpperCase()
        if (instr.startsWith('PAGE')) out.push({ type: 'field', attrs: { kind: 'page' } })
        else if (instr.startsWith('NUMPAGES') || instr.startsWith('SECTIONPAGES')) out.push({ type: 'field', attrs: { kind: 'pages' } })
        else await readInline(ctx, n.children, state, base, out, bookmarks)
        break
      }
      case 'm:oMath':
      case 'm:oMathPara':
        ctx.lost.add('ecuaciones')
        pushText(out, innerText(n), [])
        break
      default:
        noteUnread(ctx, n)
        break
    }
  }
}

/* ── Párrafos ──────────────────────────────────────────────────────────── */

interface ParaResult {
  node: PMNode
  /** El párrafo solo contenía saltos de página: ya están en `pieces`. */
  skipNode: boolean
  numId?: string
  ilvl: number
  /** El párrafo contenía un salto de página: se parte en varios. */
  pieces: PMNode[]
  sectPr?: XNode
  pageBreakBefore: boolean
}

async function readParagraph(ctx: Ctx, p: XNode): Promise<ParaResult> {
  const pPr = child(p, 'w:pPr')
  const docStyleId = attr(child(pPr, 'w:pStyle'), 'w:val') ?? ctx.styles.defaultParagraph
  const mapped = ctx.styles.mapping.get(docStyleId)
  const styleId: StyleId = mapped ?? 'Normal'
  const base = ctx.styles.sheet[styleId]
  const direct = readPPr(pPr)
  const styleResolved = resolveStyle(ctx.styles, docStyleId)

  // Estilos que no son de los nuestros: su formato se aplica directamente al párrafo y a los runs.
  // «Párrafo de lista» solo aporta la sangría, que ya da la numeración: no es una aproximación.
  const listParagraph = /^(ListParagraph|Prrafodelista|P[aá]rrafodelista)$/i.test(docStyleId)
  const fromUnmapped: ParaProps = mapped || listParagraph ? {} : styleResolved.p
  const runFromUnmapped: RunProps = mapped || listParagraph ? {} : styleResolved.r
  if (!mapped && !listParagraph && docStyleId !== ctx.styles.defaultParagraph) ctx.approximated.add('estilos de párrafo personalizados')

  // Formato de párrafo que el editor no tiene: se avisa de que se ve (y se guardará) sin él.
  const shading = (attr(child(pPr, 'w:shd'), 'w:fill') ?? 'auto').toLowerCase()
  if (child(pPr, 'w:pBdr') || (shading !== 'auto' && shading !== 'ffffff')) ctx.approximated.add('bordes y sombreado de párrafo')
  const pp: ParaProps = { ...fromUnmapped, ...direct }
  const numId = direct.numId ?? styleResolved.p.numId
  const ilvl = direct.ilvl ?? styleResolved.p.ilvl ?? 0

  const attrs: ParagraphAttrs = {
    ...PARAGRAPH_DEFAULTS,
    styleId,
    textAlign: pp.align && pp.align !== (base.align ?? 'left') ? pp.align : null,
    indentLeft: numId && numId !== '0' ? null : (pp.indentLeft ?? null),
    indentRight: pp.indentRight ?? null,
    firstLine: numId && numId !== '0' ? null : (pp.firstLine ?? null),
    lineHeight: pp.lineHeight && pp.lineHeight !== base.lineHeight ? pp.lineHeight : null,
    spaceBefore: pp.spaceBefore !== undefined && pp.spaceBefore !== base.spaceBefore ? pp.spaceBefore : null,
    spaceAfter: pp.spaceAfter !== undefined && pp.spaceAfter !== base.spaceAfter ? pp.spaceAfter : null
  }

  const inline: PMNode[] = []
  const bookmarks: string[] = []
  const runBase = { ...base }
  // Runs: se aplica primero el formato del estilo no mapeado.
  const nodes = p.children.filter((c) => c.name !== 'w:pPr')
  if (Object.keys(runFromUnmapped).length) {
    for (const n of nodes) {
      if (n.name === 'w:r') await readRun(ctx, n, {}, runBase, inline, runFromUnmapped)
      else await readInline(ctx, [n], {}, runBase, inline, bookmarks)
    }
  } else {
    await readInline(ctx, nodes, {}, runBase, inline, bookmarks)
  }
  if (bookmarks.length) attrs.bid = bookmarks[0]!

  // Si el propio párrafo está marcado como insertado/eliminado (marca de párrafo), no se representa.
  // Los saltos de página dentro del párrafo lo parten en trozos.
  const pieces: PMNode[] = []
  let current: PMNode[] = []
  for (const n of inline) {
    if (n.type === 'pageBreakInline') {
      // Los trozos vacíos alrededor de un salto (p. ej. un párrafo que solo contiene el salto) no se conservan.
      if (current.length) pieces.push({ type: 'paragraph', attrs: { ...attrs }, content: current })
      pieces.push({ type: 'pageBreak' })
      current = []
    } else current.push(n)
  }
  const node: PMNode = { type: 'paragraph', attrs, content: current.length ? current : undefined }
  return {
    node,
    skipNode: pieces.length > 0 && current.length === 0,
    numId: numId && numId !== '0' ? numId : undefined,
    ilvl,
    pieces,
    sectPr: child(pPr, 'w:sectPr'),
    pageBreakBefore: !!pp.pageBreakBefore
  }
}

/* ── Tablas ────────────────────────────────────────────────────────────── */

async function readTable(ctx: Ctx, tbl: XNode): Promise<PMNode> {
  const grid = children(child(tbl, 'w:tblGrid'), 'w:gridCol').map((g) => num(attr(g, 'w:w')) ?? 0)
  const twipsToPx = (tw: number) => Math.max(20, Math.round(tw / 15))
  type Cell = { node: PMNode; col: number; span: number; vMerge?: 'restart' | 'continue' }
  const rows: { cells: Cell[]; header: boolean }[] = []

  for (const tr of children(tbl, 'w:tr')) {
    const header = onOff(path(tr, 'w:trPr', 'w:tblHeader')) === true
    const cells: Cell[] = []
    let col = 0
    const gridBefore = num(attr(path(tr, 'w:trPr', 'w:gridBefore'), 'w:val')) ?? 0
    col += gridBefore
    for (const tc of children(tr, 'w:tc')) {
      const tcPr = child(tc, 'w:tcPr')
      const span = num(attr(child(tcPr, 'w:gridSpan'), 'w:val')) ?? 1
      const vm = child(tcPr, 'w:vMerge')
      const vMerge = vm ? (attr(vm, 'w:val') === 'restart' ? 'restart' : 'continue') : undefined
      const blocks = await readBlocks(ctx, tc.children.filter((c) => c.name !== 'w:tcPr'))
      const width = grid.slice(col, col + span).reduce((a, b) => a + b, 0)
      const shade = attr(child(tcPr, 'w:shd'), 'w:fill')
      cells.push({
        node: {
          type: header ? 'tableHeader' : 'tableCell',
          attrs: {
            colspan: span,
            rowspan: 1,
            colwidth: grid.length ? grid.slice(col, col + span).map(twipsToPx) : width ? [twipsToPx(width)] : null,
            background: shade && /^[0-9a-f]{6}$/i.test(shade) ? `#${shade.toLowerCase()}` : null
          },
          content: blocks.length ? blocks : [emptyParagraph()]
        },
        col,
        span,
        vMerge
      })
      col += span
    }
    rows.push({ cells, header })
  }

  // Combinación vertical: la celda «continue» suma una fila a la «restart» de su misma columna.
  const out: PMNode[] = []
  for (let r = 0; r < rows.length; r++) {
    const kept: PMNode[] = []
    for (const cell of rows[r]!.cells) {
      if (cell.vMerge === 'continue') {
        for (let up = r - 1; up >= 0; up--) {
          const above = rows[up]!.cells.find((c) => c.col === cell.col)
          if (above && above.vMerge !== 'continue') {
            above.node.attrs!['rowspan'] = (above.node.attrs!['rowspan'] as number) + 1
            break
          }
        }
        continue
      }
      kept.push(cell.node)
    }
    out.push({ type: 'tableRow', content: kept.length ? kept : [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null }, content: [emptyParagraph()] }] })
  }
  return { type: 'table', content: out }
}

/* ── Bloques y listas ──────────────────────────────────────────────────── */

const ORDERED = new Set(['decimal', 'decimalZero', 'lowerLetter', 'upperLetter', 'lowerRoman', 'upperRoman', 'ordinal', 'cardinalText', 'ordinalText'])

interface PendingItem {
  para: PMNode
  numId: string
  ilvl: number
  ordered: boolean
}

/** Convierte una secuencia de párrafos numerados en listas anidadas. */
function buildList(items: PendingItem[], numbering?: Numbering): PMNode {
  const first = items[0]!
  const root: PMNode = { type: first.ordered ? 'orderedList' : 'bulletList', content: [] }
  if (first.ordered && numbering) {
    const count = items.filter((it) => it.ilvl === first.ilvl && it.numId === first.numId).length
    const start = takeNumbers(numbering, first.numId, first.ilvl, count)
    if (start !== 1) root.attrs = { start }
  }
  const stack: { list: PMNode; level: number }[] = [{ list: root, level: items[0]!.ilvl }]
  for (const it of items) {
    while (stack.length > 1 && it.ilvl < stack[stack.length - 1]!.level) stack.pop()
    let top = stack[stack.length - 1]!
    if (it.ilvl > top.level) {
      const lastItem = top.list.content![top.list.content!.length - 1]
      const nested: PMNode = { type: it.ordered ? 'orderedList' : 'bulletList', content: [] }
      if (lastItem) {
        lastItem.content!.push(nested)
      } else {
        top.list.content!.push({ type: 'listItem', content: [emptyParagraph(), nested] })
      }
      stack.push({ list: nested, level: it.ilvl })
      top = stack[stack.length - 1]!
    }
    top.list.content!.push({ type: 'listItem', content: [it.para] })
  }
  return root
}

interface BlockOut {
  blocks: PMNode[]
  /** Secciones terminadas dentro de esta secuencia (solo en el cuerpo). */
  sections?: { blocks: PMNode[]; sectPr?: XNode }[]
}

async function readBlocksInto(ctx: Ctx, nodes: XNode[], trackSections: boolean): Promise<BlockOut> {
  const sections: { blocks: PMNode[]; sectPr?: XNode }[] = []
  let blocks: PMNode[] = []
  let pending: PendingItem[] = []
  const flush = () => {
    if (!pending.length) return
    // Listas consecutivas del mismo numId forman una sola lista.
    let group: PendingItem[] = []
    for (const it of pending) {
      if (group.length && group[0]!.numId !== it.numId && it.ilvl === group[0]!.ilvl) {
        blocks.push(buildList(group, ctx.numbering))
        group = []
      }
      group.push(it)
    }
    if (group.length) blocks.push(buildList(group, ctx.numbering))
    pending = []
  }

  for (const n of nodes) {
    if (n.name === 'w:p') {
      const r = await readParagraph(ctx, n)
      if (r.pageBreakBefore) {
        flush()
        if (blocks.length) blocks.push({ type: 'pageBreak' })
      }
      if (r.pieces.length) {
        flush()
        blocks.push(...r.pieces)
      }
      if (r.skipNode) {
        // nada más que añadir
      } else if (r.numId) {
        const fmts = ctx.numbering.levels.get(r.numId)
        const fmt = fmts?.[r.ilvl] ?? 'bullet'
        if (fmt === 'none') {
          flush()
          blocks.push(r.node)
        } else pending.push({ para: r.node, numId: r.numId, ilvl: r.ilvl, ordered: ORDERED.has(fmt) })
      } else {
        flush()
        // Un párrafo vacío que solo lleva el salto de sección no se muestra.
        if (!(r.sectPr && !r.node.content && trackSections)) blocks.push(r.node)
      }
      if (r.sectPr && trackSections) {
        flush()
        sections.push({ blocks, sectPr: r.sectPr })
        blocks = []
      }
    } else if (n.name === 'w:tbl') {
      flush()
      blocks.push(await readTable(ctx, n))
    } else if (n.name === 'w:sdt') {
      flush()
      const inner = await readBlocksInto(ctx, child(n, 'w:sdtContent')?.children ?? [], false)
      const isToc = !!find(child(n, 'w:sdtPr'), 'w:docPartGallery') && /Table of Contents/i.test(attr(find(child(n, 'w:sdtPr'), 'w:docPartGallery'), 'w:val') ?? '')
      if (isToc) blocks.push({ type: 'toc', attrs: { entries: [] } })
      else blocks.push(...inner.blocks)
    } else if (n.name === 'w:customXml' || n.name === 'w:smartTag') {
      flush()
      blocks.push(...(await readBlocksInto(ctx, n.children, false)).blocks)
    } else if (n.name === 'w:altChunk') {
      ctx.lost.add('contenido incrustado de otros formatos')
    }
  }
  flush()
  return { blocks, sections: trackSections ? [...sections, { blocks }] : undefined }
}

async function readBlocks(ctx: Ctx, nodes: XNode[]): Promise<PMNode[]> {
  return (await readBlocksInto(ctx, nodes, false)).blocks
}

/* ── Secciones y página ────────────────────────────────────────────────── */

function readSectPr(sectPr: XNode | undefined): PageSetup {
  const page = defaultPage()
  if (!sectPr) return page
  const sz = child(sectPr, 'w:pgSz')
  const w = num(attr(sz, 'w:w'))
  const h = num(attr(sz, 'w:h'))
  if (w && h) {
    page.width = w
    page.height = h
  }
  page.orientation = attr(sz, 'w:orient') === 'landscape' || page.width > page.height ? 'landscape' : 'portrait'
  const mar = child(sectPr, 'w:pgMar')
  if (mar) {
    for (const k of ['top', 'right', 'bottom', 'left', 'header', 'footer'] as const) {
      const v = num(attr(mar, `w:${k}`))
      if (v !== undefined) page.margins[k] = Math.abs(v)
    }
  }
  const cols = child(sectPr, 'w:cols')
  if (cols) {
    page.columns = Math.max(1, Math.min(3, num(attr(cols, 'w:num')) ?? 1))
    page.columnSpace = num(attr(cols, 'w:space')) ?? page.columnSpace
  }
  const type = attr(child(sectPr, 'w:type'), 'w:val')
  if (type === 'continuous' || type === 'evenPage' || type === 'oddPage' || type === 'nextPage') page.breakType = type
  return page
}

async function readHeaderFooter(ctx: Ctx, sectPr: XNode | undefined, kind: 'header' | 'footer'): Promise<PMNode[]> {
  const refs = children(sectPr, `w:${kind}Reference`)
  const ref = refs.find((r) => attr(r, 'w:type') === 'default') ?? refs[0]
  const rel = ref ? ctx.rels.get(attr(ref, 'r:id') ?? '') : undefined
  if (!rel) return []
  if (refs.some((r) => attr(r, 'w:type') === 'first' || attr(r, 'w:type') === 'even')) {
    ctx.approximated.add('encabezados y pies distintos en la primera página o en las pares')
  }
  const xml = await readPart(ctx.zip, rel.target)
  if (!xml) return []
  const sub: Ctx = { ...ctx, rels: await readRels(ctx.zip, rel.target), inHeaderFooter: true, openComments: new Set() }
  const blocks = await readBlocks(sub, xml.children)
  // Encabezado y pie: solo párrafos (las tablas se aplanan a sus párrafos).
  const paras: PMNode[] = []
  const flatten = (n: PMNode) => {
    if (n.type === 'paragraph') paras.push(n)
    else for (const c of n.content ?? []) flatten(c)
  }
  blocks.forEach(flatten)
  if (blocks.some((b) => b.type === 'table')) ctx.approximated.add('tablas en encabezados y pies')
  const hasContent = paras.some((p) => (p.content ?? []).length > 0)
  return hasContent ? paras : []
}

/* ── Notas, comentarios y propiedades ──────────────────────────────────── */

async function readFootnotes(zip: JSZip, rels: Map<string, Rel>): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  const rel = [...rels.values()].find((r) => r.type.endsWith('/footnotes'))
  const xml = rel ? await readPart(zip, rel.target) : undefined
  for (const fn of children(xml, 'w:footnote')) {
    const type = attr(fn, 'w:type')
    if (type === 'separator' || type === 'continuationSeparator' || type === 'continuationNotice') continue
    const text = children(fn, 'w:p')
      .map((p) => findAll(p, 'w:t').map(innerText).join(''))
      .join('\n')
      .trim()
    map.set(attr(fn, 'w:id') ?? '', text)
  }
  return map
}

async function readComments(zip: JSZip, rels: Map<string, Rel>): Promise<DocComment[]> {
  const rel = [...rels.values()].find((r) => r.type.endsWith('/comments'))
  const xml = rel ? await readPart(zip, rel.target) : undefined
  if (!xml) return []
  const ext = [...rels.values()].find((r) => r.type.endsWith('/commentsExtended'))
  const extXml = ext ? await readPart(zip, ext.target) : undefined
  const exInfo = new Map<string, { parent?: string; done: boolean }>()
  for (const ce of children(extXml, 'w15:commentEx')) {
    const pid = attr(ce, 'w15:paraId')
    if (pid) exInfo.set(pid, { parent: attr(ce, 'w15:paraIdParent'), done: attr(ce, 'w15:done') === '1' })
  }
  const byPara = new Map<string, string>()
  const all: (DocComment & { paraId?: string })[] = []
  for (const c of children(xml, 'w:comment')) {
    const id = attr(c, 'w:id') ?? ''
    const paras = children(c, 'w:p')
    const paraId = attr(paras[paras.length - 1], 'w14:paraId')
    if (paraId) byPara.set(paraId, id)
    all.push({
      id,
      author: attr(c, 'w:author') ?? 'Desconocido',
      date: attr(c, 'w:date') ?? '',
      text: paras.map((p) => findAll(p, 'w:t').map(innerText).join('')).join('\n'),
      resolved: false,
      replies: [],
      paraId
    })
  }
  const top: DocComment[] = []
  const byId = new Map(all.map((c) => [c.id, c]))
  for (const c of all) {
    const info = c.paraId ? exInfo.get(c.paraId) : undefined
    const parentId = info?.parent ? byPara.get(info.parent) : undefined
    const parent = parentId ? byId.get(parentId) : undefined
    const { paraId: _p, ...clean } = c
    if (parent) parent.replies.push({ id: clean.id, author: clean.author, date: clean.date, text: clean.text })
    else top.push({ ...clean, resolved: !!info?.done })
  }
  return top
}

async function readCore(zip: JSZip) {
  const xml = await readPart(zip, 'docProps/core.xml')
  return {
    title: innerText(child(xml, 'dc:title')) || undefined,
    creator: innerText(child(xml, 'dc:creator')) || undefined
  }
}

/* ── Entrada ───────────────────────────────────────────────────────────── */

/** Importa un DOCX. Lanza DocxError si el paquete está dañado o no es un documento de Word. */
export async function readDocx(bytes: Uint8Array): Promise<ImportResult> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch {
    throw new DocxError('El archivo está dañado: no se puede descomprimir.')
  }
  // Las relaciones raíz (_rels/.rels) indican dónde está el documento principal.
  const relsFile = zip.file('_rels/.rels')
  let mainPath = 'word/document.xml'
  if (relsFile) {
    const xml = parseXml(await relsFile.async('string'))
    const main = children(xml, 'Relationship').find((r) => (attr(r, 'Type') ?? '').endsWith('/officeDocument'))
    const t = attr(main, 'Target')
    if (t) mainPath = t.replace(/^\//, '')
  }
  const docXml = await readPart(zip, mainPath).catch(() => {
    throw new DocxError('El documento está dañado: su contenido no es XML válido.')
  })
  const body = child(docXml, 'w:body')
  if (!docXml || !body) throw new DocxError('El paquete no contiene el cuerpo del documento (word/document.xml).')

  const rels = await readRels(zip, mainPath)
  const relOf = (suffix: string) => [...rels.values()].find((r) => r.type.endsWith(suffix))
  const stylesRel = relOf('/styles')
  const numberingRel = relOf('/numbering')
  const settingsRel = relOf('/settings')

  const styles = readStyles(stylesRel ? await readPart(zip, stylesRel.target) : undefined)
  const numbering = readNumbering(numberingRel ? await readPart(zip, numberingRel.target) : undefined)
  const settings = settingsRel ? await readPart(zip, settingsRel.target) : undefined

  const ctx: Ctx = {
    zip,
    rels,
    styles,
    numbering,
    footnotes: await readFootnotes(zip, rels),
    lost: new Set(),
    approximated: new Set(),
    openComments: new Set(),
    pendingBookmark: null,
    media: new Map(),
    field: null,
    inHeaderFooter: false
  }

  const bodyNodes = body.children.filter((c) => c.name !== 'w:sectPr')
  const finalSectPr = child(body, 'w:sectPr')
  const { sections = [] } = await readBlocksInto(ctx, bodyNodes, true)
  // La última sección se define con el sectPr del cuerpo.
  const sectionNodes: PMNode[] = sections
    .map((s, i) => ({
      type: 'section',
      attrs: { page: readSectPr(i === sections.length - 1 ? finalSectPr : s.sectPr) },
      content: s.blocks.length ? s.blocks : [emptyParagraph()]
    }))
    .filter((s, i, arr) => i === arr.length - 1 || s.content.some((b) => b.type !== 'paragraph' || (b.content ?? []).length))

  const firstSect = sections.length > 1 ? (sections[0]!.sectPr ?? finalSectPr) : finalSectPr
  const attrs: DocAttrs = {
    ...defaultDocAttrs(),
    styles: styles.sheet,
    header: await readHeaderFooter(ctx, firstSect ?? finalSectPr, 'header'),
    footer: await readHeaderFooter(ctx, firstSect ?? finalSectPr, 'footer'),
    comments: await readComments(zip, rels),
    meta: await readCore(zip),
    trackChanges: onOff(child(settings, 'w:trackRevisions')) === true
  }
  if (sections.length > 1 && new Set(sectionNodes.map((s) => JSON.stringify(s.attrs!.page))).size > 1) {
    // Varias secciones con distinta página se conservan; los encabezados distintos por sección no.
    if (children(finalSectPr, 'w:headerReference').length && sections.some((s) => children(s.sectPr, 'w:headerReference').length)) {
      ctx.approximated.add('encabezados distintos en cada sección')
    }
  }

  return {
    doc: { type: 'doc', attrs: attrs as unknown as Record<string, unknown>, content: sectionNodes },
    lost: [...ctx.lost],
    approximated: [...ctx.approximated]
  }
}
