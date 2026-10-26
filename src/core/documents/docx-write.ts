import {
  AlignmentType,
  Bookmark,
  CommentRangeEnd,
  CommentRangeStart,
  CommentReference,
  DeletedTextRun,
  Document,
  ExternalHyperlink,
  Footer,
  FootnoteReferenceRun,
  Header,
  ImageRun,
  InsertedTextRun,
  InternalHyperlink,
  LevelFormat,
  LineRuleType,
  Packer,
  PageBreak,
  PageNumber,
  PageOrientation,
  Paragraph,
  SectionType,
  ShadingType,
  Tab,
  Table,
  TableCell,
  TableRow,
  TabStopType,
  TextRun,
  WidthType,
  type IParagraphOptions,
  type IRunOptions,
  type ISectionOptions,
  type ParagraphChild
} from 'docx'
import {
  docAttrs,
  type DocAttrs,
  type PMMark,
  type PMNode,
  type PageSetup,
  type ParagraphAttrs,
  type StyleDef,
  type StyleId
} from './model'
import { cssColorToHex, cssFontName, cssSizeToPt } from './css'

/**
 * Escritor de DOCX: convierte el modelo del editor en un documento de Word con la biblioteca `docx`.
 * Todo lo que el lector importa se vuelve a escribir: estilos, numeración, tablas combinadas,
 * imágenes, enlaces, marcadores, notas al pie, comentarios con respuestas, control de cambios,
 * encabezado y pie con número de página, secciones y configuración de página.
 */

type FileChild = Paragraph | Table

const ptToTwips = (pt: number) => Math.round(pt * 20)
const halfPoints = (pt: number) => Math.round(pt * 2)
/** Color en el formato de Word (6 cifras hexadecimales); los colores CSS pegados (`rgb(…)`) se convierten. */
const hex = (c: string | undefined | null) => cssColorToHex(c)

function lineSpacing(lh: string | undefined | null): { line: number; lineRule: (typeof LineRuleType)[keyof typeof LineRuleType] } | undefined {
  if (!lh) return undefined
  if (lh.endsWith('pt')) return { line: ptToTwips(Number.parseFloat(lh)), lineRule: LineRuleType.EXACT }
  const m = Number.parseFloat(lh)
  return Number.isFinite(m) ? { line: Math.round(m * 240), lineRule: LineRuleType.AUTO } : undefined
}

const ALIGN = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
  justify: AlignmentType.JUSTIFIED
} as const

function styleRun(d: StyleDef) {
  return {
    font: d.font,
    size: d.size ? halfPoints(d.size) : undefined,
    color: hex(d.color),
    bold: d.bold,
    italics: d.italic,
    underline: d.underline ? {} : undefined
  }
}

function styleParagraph(d: StyleDef) {
  const spacing = lineSpacing(d.lineHeight)
  return {
    alignment: d.align ? ALIGN[d.align] : undefined,
    spacing: {
      before: d.spaceBefore !== undefined ? ptToTwips(d.spaceBefore) : undefined,
      after: d.spaceAfter !== undefined ? ptToTwips(d.spaceAfter) : undefined,
      ...(spacing ?? {})
    },
    indent: {
      left: d.indentLeft !== undefined ? ptToTwips(d.indentLeft) : undefined,
      right: d.indentRight !== undefined ? ptToTwips(d.indentRight) : undefined,
      firstLine: d.firstLine !== undefined && d.firstLine > 0 ? ptToTwips(d.firstLine) : undefined,
      hanging: d.firstLine !== undefined && d.firstLine < 0 ? ptToTwips(-d.firstLine) : undefined
    },
    keepNext: d.keepNext
  }
}

/* ── Estado de escritura ───────────────────────────────────────────────── */

interface WriteCtx {
  attrs: DocAttrs
  footnotes: Record<string, { children: Paragraph[] }>
  nextFootnote: number
  /** Comentarios abiertos (id del modelo) en el punto actual del documento. */
  openComments: Set<string>
  commentIds: Map<string, number>
  nextChangeId: number
  nextListInstance: number
  /** Última lista numerada de primer nivel escrita: su instancia y el último número usado. */
  lastNumbered: { instance: number; reference: string; last: number } | null
  /** Listas que empiezan en un número distinto de 1 y no continúan la anterior. */
  numberStarts: Set<number>
  inHeaderFooter: boolean
  /** Ancho útil de la página actual en twips (para tabulaciones del índice). */
  contentWidth: number
}

function commentNumber(ctx: WriteCtx, id: string): number {
  let n = ctx.commentIds.get(id)
  if (n === undefined) {
    n = ctx.commentIds.size
    ctx.commentIds.set(id, n)
  }
  return n
}

/** Ids numéricos del comentario y de sus respuestas (todas comparten el mismo rango). */
function commentRangeIds(ctx: WriteCtx, id: string): number[] {
  const c = ctx.attrs.comments.find((x) => x.id === id)
  return [commentNumber(ctx, id), ...(c?.replies ?? []).map((r) => commentNumber(ctx, `${id}::${r.id}`))]
}

/* ── Runs ──────────────────────────────────────────────────────────────── */

function markAttrs(marks: PMMark[] | undefined, type: string): Record<string, unknown> | undefined {
  return marks?.find((m) => m.type === type)?.attrs ?? (marks?.some((m) => m.type === type) ? {} : undefined)
}

function runOptions(marks: PMMark[] | undefined): Omit<IRunOptions, 'children' | 'text'> {
  const ts = markAttrs(marks, 'textStyle') as { color?: string; fontFamily?: string; fontSize?: string } | undefined
  const hl = markAttrs(marks, 'highlight') as { color?: string } | undefined
  const size = cssSizeToPt(ts?.fontSize)
  const fill = hl ? (hl.color ? hex(hl.color) : 'FFFF00') : undefined
  return {
    bold: markAttrs(marks, 'bold') ? true : undefined,
    italics: markAttrs(marks, 'italic') ? true : undefined,
    underline: markAttrs(marks, 'underline') ? {} : undefined,
    strike: markAttrs(marks, 'strike') ? true : undefined,
    superScript: markAttrs(marks, 'superscript') ? true : undefined,
    subScript: markAttrs(marks, 'subscript') ? true : undefined,
    color: hex(ts?.color),
    font: cssFontName(ts?.fontFamily),
    size: size ? halfPoints(size) : undefined,
    shading: fill ? { type: ShadingType.CLEAR, fill, color: 'auto' } : undefined
  }
}

/** Texto con tabuladores como hijos de un run. */
function textChildren(text: string): (string | Tab)[] {
  const parts = text.split('\t')
  const out: (string | Tab)[] = []
  parts.forEach((p, i) => {
    if (i > 0) out.push(new Tab())
    if (p) out.push(p)
  })
  return out
}

function dataUriBytes(src: string): { type: 'png' | 'jpg' | 'gif' | 'bmp'; data: Uint8Array } | null {
  const m = src.match(/^data:image\/(png|jpe?g|gif|bmp);base64,(.+)$/)
  if (!m) return null
  const bin = atob(m[2]!)
  const data = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i)
  const t = m[1] === 'jpeg' || m[1] === 'jpg' ? 'jpg' : (m[1] as 'png' | 'gif' | 'bmp')
  return { type: t, data }
}

/** Un nodo inline → elementos de párrafo (sin tener en cuenta enlaces ni comentarios). */
function inlineToRuns(ctx: WriteCtx, n: PMNode): ParagraphChild[] {
  const ins = markAttrs(n.marks, 'insertion') as { author?: string; date?: string } | undefined
  const del = markAttrs(n.marks, 'deletion') as { author?: string; date?: string } | undefined
  const change = (a: { author?: string; date?: string }) => ({
    id: ctx.nextChangeId++,
    author: a.author || 'Usuario',
    date: a.date || new Date().toISOString()
  })
  const base = runOptions(n.marks)
  switch (n.type) {
    case 'text': {
      const text = n.text ?? ''
      if (del) return [new DeletedTextRun({ ...base, text, ...change(del) })]
      if (ins) return [new InsertedTextRun({ ...base, text, ...change(ins) })]
      return [new TextRun({ ...base, children: textChildren(text) })]
    }
    case 'hardBreak':
      return [new TextRun({ ...base, break: 1 })]
    case 'image': {
      const img = dataUriBytes(String(n.attrs?.['src'] ?? ''))
      if (!img) return []
      const w = Number(n.attrs?.['width']) || 300
      const h = Number(n.attrs?.['height']) || Math.round(w * 0.66)
      return [new ImageRun({ type: img.type, data: img.data, transformation: { width: w, height: h }, altText: n.attrs?.['alt'] ? { name: String(n.attrs['alt']), description: String(n.attrs['alt']), title: String(n.attrs['alt']) } : undefined })]
    }
    case 'footnote': {
      if (ctx.inHeaderFooter) return []
      const id = ctx.nextFootnote++
      ctx.footnotes[String(id)] = {
        children: String(n.attrs?.['text'] ?? '')
          .split('\n')
          .map((line) => new Paragraph({ children: [new TextRun(line)] }))
      }
      return [new FootnoteReferenceRun(id)]
    }
    case 'field':
      return [new TextRun({ ...base, children: [n.attrs?.['kind'] === 'pages' ? PageNumber.TOTAL_PAGES : PageNumber.CURRENT] })]
    default:
      return []
  }
}

/** Contenido inline de un párrafo, con enlaces y rangos de comentario. */
function paragraphChildren(ctx: WriteCtx, nodes: PMNode[]): ParagraphChild[] {
  const out: ParagraphChild[] = []
  let linkBuf: { href: string; runs: ParagraphChild[] } | null = null
  const flushLink = () => {
    if (!linkBuf) return
    const { href, runs } = linkBuf
    if (href.startsWith('#')) out.push(new InternalHyperlink({ anchor: href.slice(1), children: runs as TextRun[] }))
    else out.push(new ExternalHyperlink({ link: href, children: runs as TextRun[] }))
    linkBuf = null
  }

  for (const n of nodes) {
    // Rangos de comentario: se abren y cierran al cambiar el conjunto de comentarios del texto.
    if (!ctx.inHeaderFooter) {
      const ids = new Set((n.marks ?? []).filter((m) => m.type === 'comment').map((m) => String(m.attrs?.['id'])))
      for (const open of [...ctx.openComments]) {
        if (!ids.has(open)) {
          flushLink()
          for (const nid of commentRangeIds(ctx, open)) {
            out.push(new CommentRangeEnd(nid))
            out.push(new TextRun({ children: [new CommentReference(nid)] }))
          }
          ctx.openComments.delete(open)
        }
      }
      for (const id of ids) {
        if (!ctx.openComments.has(id) && ctx.attrs.comments.some((c) => c.id === id)) {
          flushLink()
          for (const nid of commentRangeIds(ctx, id)) out.push(new CommentRangeStart(nid))
          ctx.openComments.add(id)
        }
      }
    }
    const link = markAttrs(n.marks, 'link') as { href?: string } | undefined
    const href = link?.href && (/^(https?:|mailto:)/i.test(link.href) || link.href.startsWith('#')) ? link.href : undefined
    const runs = inlineToRuns(ctx, n)
    if (href) {
      if (linkBuf && linkBuf.href !== href) flushLink()
      if (!linkBuf) linkBuf = { href, runs: [] }
      linkBuf.runs.push(...runs)
    } else {
      flushLink()
      out.push(...runs)
    }
  }
  flushLink()
  return out
}

/** Cierra los comentarios que sigan abiertos (al final del documento). */
function closeComments(ctx: WriteCtx): ParagraphChild[] {
  const out: ParagraphChild[] = []
  for (const open of ctx.openComments) {
    for (const nid of commentRangeIds(ctx, open)) {
      out.push(new CommentRangeEnd(nid))
      out.push(new TextRun({ children: [new CommentReference(nid)] }))
    }
  }
  ctx.openComments.clear()
  return out
}

/* ── Bloques ───────────────────────────────────────────────────────────── */

interface ListInfo {
  /** astra-bullets, astra-numbers o astra-numbers-N (numerada que empieza en N). */
  reference: string
  level: number
  instance: number
}

function paragraphOptions(attrs: Partial<ParagraphAttrs>): Omit<IParagraphOptions, 'children'> {
  const spacing = lineSpacing(attrs.lineHeight)
  const style = attrs.styleId && attrs.styleId !== 'Normal' ? attrs.styleId : undefined
  return {
    style,
    alignment: attrs.textAlign ? ALIGN[attrs.textAlign] : undefined,
    indent:
      attrs.indentLeft != null || attrs.indentRight != null || attrs.firstLine != null
        ? {
            left: attrs.indentLeft != null ? ptToTwips(attrs.indentLeft) : undefined,
            right: attrs.indentRight != null ? ptToTwips(attrs.indentRight) : undefined,
            firstLine: attrs.firstLine != null && attrs.firstLine > 0 ? ptToTwips(attrs.firstLine) : undefined,
            hanging: attrs.firstLine != null && attrs.firstLine < 0 ? ptToTwips(-attrs.firstLine) : undefined
          }
        : undefined,
    spacing:
      attrs.spaceBefore != null || attrs.spaceAfter != null || spacing
        ? {
            before: attrs.spaceBefore != null ? ptToTwips(attrs.spaceBefore) : undefined,
            after: attrs.spaceAfter != null ? ptToTwips(attrs.spaceAfter) : undefined,
            ...(spacing ?? {})
          }
        : undefined
  }
}

function writeParagraph(ctx: WriteCtx, node: PMNode, list?: ListInfo, continuation = false): Paragraph {
  const attrs = (node.attrs ?? {}) as Partial<ParagraphAttrs>
  let kids = paragraphChildren(ctx, node.content ?? [])
  if (attrs.bid) kids = [new Bookmark({ id: attrs.bid, children: kids as TextRun[] })]
  const opts = paragraphOptions(attrs)
  return new Paragraph({
    ...opts,
    ...(list && !continuation ? { numbering: { reference: list.reference, level: list.level, instance: list.instance } } : {}),
    ...(list && continuation ? { indent: { left: 720 * (list.level + 1) } } : {}),
    children: kids
  })
}

/**
 * Instancia de numeración de una lista numerada de primer nivel. Si empieza justo donde acabó la
 * anterior (en Word, una lista interrumpida por otros párrafos sigue contando), comparte instancia
 * con ella; si empieza en otro número, usa una definición que empieza en ese número.
 */
function numberedInstance(ctx: WriteCtx, node: PMNode): { reference: string; instance: number } {
  const start = Math.max(1, Math.round(Number(node.attrs?.['start'] ?? 1)) || 1)
  const prev = ctx.lastNumbered
  let target: { reference: string; instance: number }
  if (start > 1 && prev && prev.last + 1 === start) target = { reference: prev.reference, instance: prev.instance }
  else if (start > 1) {
    ctx.numberStarts.add(start)
    target = { reference: `astra-numbers-${start}`, instance: ctx.nextListInstance++ }
  } else target = { reference: 'astra-numbers', instance: ctx.nextListInstance++ }
  ctx.lastNumbered = { ...target, last: start - 1 + (node.content ?? []).length }
  return target
}

function writeList(ctx: WriteCtx, node: PMNode, level: number, out: FileChild[], instance?: number, reference?: string) {
  const ordered = node.type === 'orderedList'
  const numbered = ordered && level === 0 && instance === undefined ? numberedInstance(ctx, node) : null
  const info: ListInfo = {
    reference: numbered?.reference ?? reference ?? (ordered ? 'astra-numbers' : 'astra-bullets'),
    level: Math.min(level, 8),
    instance: numbered?.instance ?? instance ?? (ordered ? ctx.nextListInstance++ : 0)
  }
  for (const item of node.content ?? []) {
    let first = true
    for (const block of item.content ?? []) {
      if (block.type === 'paragraph') {
        out.push(writeParagraph(ctx, block, info, !first))
        first = false
      } else if (block.type === 'bulletList' || block.type === 'orderedList') {
        const same = block.type === node.type && ordered
        writeList(ctx, block, level + 1, out, same ? info.instance : undefined, same ? info.reference : undefined)
      } else {
        out.push(...writeBlock(ctx, block))
      }
    }
  }
}

function writeTable(ctx: WriteCtx, node: PMNode): Table {
  const rows = node.content ?? []
  const firstRow = rows[0]?.content ?? []
  const widths: number[] = []
  for (const cell of firstRow) {
    const cw = (cell.attrs?.['colwidth'] as number[] | null) ?? null
    const span = Number(cell.attrs?.['colspan'] ?? 1)
    for (let i = 0; i < span; i++) widths.push(cw?.[i] ? cw[i]! * 15 : 0)
  }
  const known = widths.filter((w) => w > 0)
  const fallback = known.length ? Math.round(known.reduce((a, b) => a + b, 0) / known.length) : Math.round(ctx.contentWidth / Math.max(1, widths.length))
  const columnWidths = widths.map((w) => w || fallback)
  return new Table({
    width: { size: columnWidths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
    columnWidths,
    rows: rows.map(
      (row) =>
        new TableRow({
          tableHeader: (row.content ?? []).every((c) => c.type === 'tableHeader') || undefined,
          children: (row.content ?? []).map((cell) => {
            const blocks = (cell.content ?? []).flatMap((b) => writeBlock(ctx, b))
            const bg = hex(cell.attrs?.['background'] as string | null | undefined)
            const cw = (cell.attrs?.['colwidth'] as number[] | null) ?? null
            return new TableCell({
              children: blocks.length ? blocks : [new Paragraph({})],
              columnSpan: Number(cell.attrs?.['colspan'] ?? 1) > 1 ? Number(cell.attrs?.['colspan']) : undefined,
              rowSpan: Number(cell.attrs?.['rowspan'] ?? 1) > 1 ? Number(cell.attrs?.['rowspan']) : undefined,
              width: cw ? { size: cw.reduce((a, b) => a + b, 0) * 15, type: WidthType.DXA } : undefined,
              shading: bg ? { type: ShadingType.CLEAR, fill: bg, color: 'auto' } : undefined
            })
          })
        })
    )
  })
}

function writeToc(ctx: WriteCtx, node: PMNode): Paragraph[] {
  const entries = (node.attrs?.['entries'] as { text: string; level: number; bid: string; page?: number }[] | undefined) ?? []
  if (!entries.length) return [new Paragraph({ children: [new TextRun({ text: 'Tabla de contenido (actualízala en Astra Archives)', italics: true })] })]
  return entries.map(
    (e) =>
      new Paragraph({
        indent: { left: 360 * Math.max(0, e.level - 1) },
        tabStops: [{ type: TabStopType.RIGHT, position: ctx.contentWidth, leader: 'dot' }],
        spacing: { after: 60 },
        children: [
          new InternalHyperlink({
            anchor: e.bid,
            children: [new TextRun({ children: [e.text, ...(e.page ? [new Tab(), String(e.page)] : [])] })]
          })
        ]
      })
  )
}

function writeBlock(ctx: WriteCtx, node: PMNode): FileChild[] {
  switch (node.type) {
    case 'paragraph':
      return [writeParagraph(ctx, node)]
    case 'bulletList':
    case 'orderedList': {
      const out: FileChild[] = []
      writeList(ctx, node, 0, out)
      return out
    }
    case 'table':
      return [writeTable(ctx, node)]
    case 'pageBreak':
      return [new Paragraph({ children: [new PageBreak()] })]
    case 'toc':
      return writeToc(ctx, node)
    case 'footnotesList':
      return []
    default:
      // Contenedores desconocidos: se escriben sus bloques.
      return (node.content ?? []).flatMap((c) => writeBlock(ctx, c))
  }
}

function headerFooter(ctx: WriteCtx, paras: PMNode[]): Paragraph[] {
  ctx.inHeaderFooter = true
  const out = paras.map((p) => writeParagraph(ctx, p))
  ctx.inHeaderFooter = false
  return out
}

function sectionProperties(page: PageSetup): ISectionOptions['properties'] {
  return {
    type:
      page.breakType === 'continuous'
        ? SectionType.CONTINUOUS
        : page.breakType === 'evenPage'
          ? SectionType.EVEN_PAGE
          : page.breakType === 'oddPage'
            ? SectionType.ODD_PAGE
            : SectionType.NEXT_PAGE,
    page: {
      // La biblioteca gira el tamaño si se indica apaisado: se le dan las medidas en vertical.
      size: {
        width: Math.min(page.width, page.height),
        height: Math.max(page.width, page.height),
        orientation: page.orientation === 'landscape' ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT
      },
      margin: { ...page.margins }
    },
    column: page.columns > 1 ? { count: page.columns, space: page.columnSpace, equalWidth: true } : undefined
  }
}

const BULLETS = ['•', '◦', '▪', '•', '◦', '▪', '•', '◦', '▪']
const NUMBER_FORMATS = [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN]

/** Escribe el modelo como DOCX. */
export async function writeDocx(doc: PMNode): Promise<Uint8Array> {
  const attrs = docAttrs(doc)
  const ctx: WriteCtx = {
    attrs,
    footnotes: {},
    nextFootnote: 1,
    openComments: new Set(),
    commentIds: new Map(),
    nextChangeId: 1,
    nextListInstance: 1,
    lastNumbered: null,
    numberStarts: new Set(),
    inHeaderFooter: false,
    contentWidth: 9026
  }
  const sectionsIn = (doc.content ?? []).filter((s) => s.type === 'section')
  const sections: ISectionOptions[] = []
  sectionsIn.forEach((section, si) => {
    const page = section.attrs?.['page'] as PageSetup
    ctx.contentWidth = Math.max(2000, page.width - page.margins.left - page.margins.right)
    const children = (section.content ?? []).flatMap((b) => writeBlock(ctx, b))
    if (si === sectionsIn.length - 1) {
      const tail = closeComments(ctx)
      if (tail.length) children.push(new Paragraph({ children: tail }))
    }
    sections.push({
      properties: sectionProperties(page),
      headers: attrs.header.length ? { default: new Header({ children: headerFooter(ctx, attrs.header) }) } : undefined,
      footers: attrs.footer.length ? { default: new Footer({ children: headerFooter(ctx, attrs.footer) }) } : undefined,
      children: children.length ? children : [new Paragraph({})]
    })
  })
  if (!sections.length) sections.push({ children: [new Paragraph({})] })

  const st = attrs.styles
  const paragraphStyle = (id: StyleId, name: string) => ({
    id,
    name,
    basedOn: 'Normal',
    next: 'Normal',
    quickFormat: true,
    run: styleRun(st[id]),
    paragraph: styleParagraph(st[id])
  })

  const comments = attrs.comments.flatMap((c) => [
    {
      id: commentNumber(ctx, c.id),
      author: c.author || 'Usuario',
      initials: initials(c.author),
      date: c.date ? new Date(c.date) : new Date(),
      resolved: c.resolved,
      children: c.text.split('\n').map((t) => new Paragraph({ children: [new TextRun(t)] }))
    },
    ...c.replies.map((r) => ({
      id: commentNumber(ctx, `${c.id}::${r.id}`),
      parentId: commentNumber(ctx, c.id),
      author: r.author || 'Usuario',
      initials: initials(r.author),
      date: r.date ? new Date(r.date) : new Date(),
      resolved: c.resolved,
      children: r.text.split('\n').map((t) => new Paragraph({ children: [new TextRun(t)] }))
    }))
  ])

  const document = new Document({
    creator: attrs.meta.creator || 'Astra Archives',
    title: attrs.meta.title,
    features: { trackRevisions: attrs.trackChanges || undefined },
    styles: {
      default: {
        document: { run: styleRun(st.Normal), paragraph: styleParagraph(st.Normal) },
        title: { run: styleRun(st.Title), paragraph: styleParagraph(st.Title) },
        heading1: { run: styleRun(st.Heading1), paragraph: styleParagraph(st.Heading1) },
        heading2: { run: styleRun(st.Heading2), paragraph: styleParagraph(st.Heading2) },
        heading3: { run: styleRun(st.Heading3), paragraph: styleParagraph(st.Heading3) }
      },
      paragraphStyles: [paragraphStyle('Subtitle', 'Subtitle'), paragraphStyle('Quote', 'Quote')]
    },
    numbering: {
      config: [
        {
          reference: 'astra-bullets',
          levels: BULLETS.map((text, level) => ({
            level,
            format: LevelFormat.BULLET,
            text,
            alignment: AlignmentType.LEFT,
            style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } }
          }))
        },
        ...[1, ...ctx.numberStarts].map((start) => ({
          reference: start === 1 ? 'astra-numbers' : `astra-numbers-${start}`,
          levels: BULLETS.map((_, level) => ({
            level,
            format: NUMBER_FORMATS[level % 3]!,
            text: `%${level + 1}.`,
            alignment: AlignmentType.LEFT,
            ...(level === 0 && start !== 1 ? { start } : {}),
            style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } }
          }))
        }))
      ]
    },
    footnotes: ctx.footnotes,
    comments: comments.length ? { children: comments } : undefined,
    sections
  })
  return new Uint8Array(await Packer.toArrayBuffer(document))
}

function initials(name: string | undefined): string {
  return (name || 'Usuario')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
}
