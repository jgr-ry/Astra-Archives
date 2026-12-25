import { docAttrs, textOf, type PMMark, type PMNode, type PageSetup, type ParagraphAttrs, type StyleDef, type StyleSheet } from './model'

/**
 * CSS y HTML del documento compartidos por el editor (pantalla) y la exportación a PDF / impresión,
 * para que el PDF coincida con lo que se ve: mismas fuentes, tamaños, interlineados y márgenes.
 */

export const twipsToPt = (tw: number) => tw / 20
export const twipsToPx = (tw: number) => (tw / 1440) * 96

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const cssFont = (f: string | undefined) => (f ? `"${f.replace(/["<>\\]/g, '')}", "Segoe UI", sans-serif` : undefined)

function lineHeightCss(lh: string | undefined | null): string | undefined {
  if (!lh) return undefined
  if (lh.endsWith('pt')) return lh
  const m = Number.parseFloat(lh)
  // Word aplica el múltiplo sobre ~1,15 veces el tamaño de la fuente (altura de línea «sencilla»).
  return Number.isFinite(m) ? String(Math.round(m * 1.15 * 1000) / 1000) : undefined
}

function styleRules(d: StyleDef): string {
  const r: string[] = []
  if (d.font) r.push(`font-family:${cssFont(d.font)}`)
  if (d.size) r.push(`font-size:${d.size}pt`)
  if (d.color) r.push(`color:#${d.color}`)
  r.push(`font-weight:${d.bold ? 700 : 400}`)
  r.push(`font-style:${d.italic ? 'italic' : 'normal'}`)
  if (d.underline) r.push('text-decoration:underline')
  if (d.align) r.push(`text-align:${d.align}`)
  r.push(`margin-top:${d.spaceBefore ?? 0}pt`)
  r.push(`margin-bottom:${d.spaceAfter ?? 0}pt`)
  const lh = lineHeightCss(d.lineHeight)
  if (lh) r.push(`line-height:${lh}`)
  if (d.indentLeft) r.push(`margin-left:${d.indentLeft}pt`)
  if (d.indentRight) r.push(`margin-right:${d.indentRight}pt`)
  if (d.firstLine) r.push(`text-indent:${d.firstLine}pt`)
  if (d.keepNext) r.push('break-after:avoid')
  return r.join(';')
}

/** CSS de los estilos del documento, limitado a `scope` (p. ej. «.de-doc»). */
export function documentCss(styles: StyleSheet, scope: string): string {
  const out: string[] = []
  out.push(`${scope}{${styleRules(styles.Normal)};overflow-wrap:break-word;tab-size:36pt;text-rendering:geometricPrecision;font-kerning:normal;font-variant-ligatures:none}`)
  for (const [id, d] of Object.entries(styles)) {
    out.push(`${scope} p[data-style="${id}"]{${styleRules(d)}}`)
  }
  out.push(`${scope} p{white-space:pre-wrap;orphans:1;widows:1}`)
  out.push(`${scope} p:empty::before,${scope} p > br.ProseMirror-trailingBreak:only-child{content:""}`)
  out.push(`${scope} ul,${scope} ol{margin:0;padding-left:24pt}`)
  out.push(`${scope} li > p{margin-top:0;margin-bottom:0}`)
  out.push(`${scope} ol{list-style-type:decimal}${scope} ol ol{list-style-type:lower-alpha}${scope} ol ol ol{list-style-type:lower-roman}`)
  out.push(`${scope} ul{list-style-type:disc}${scope} ul ul{list-style-type:circle}${scope} ul ul ul{list-style-type:square}`)
  out.push(`${scope} table{border-collapse:collapse;table-layout:fixed;margin:4pt 0}`)
  out.push(`${scope} td,${scope} th{border:0.75pt solid #a6a6a6;padding:3pt 5pt;vertical-align:top;position:relative}`)
  out.push(`${scope} th{font-weight:inherit;text-align:inherit;background:#f2f2f2}`)
  out.push(`${scope} td > p,${scope} th > p{margin-top:0;margin-bottom:0}`)
  out.push(`${scope} img{max-width:100%;height:auto;vertical-align:bottom}`)
  out.push(`${scope} a{color:#0563c1;text-decoration:underline}`)
  out.push(`${scope} sup.de-fn{font-size:0.7em;line-height:0;color:#0563c1}`)
  out.push(`${scope} .de-ins{color:#1a7f37;text-decoration:underline;text-decoration-color:#1a7f37}`)
  out.push(`${scope} .de-del{color:#cf222e;text-decoration:line-through}`)
  out.push(`${scope} .de-comment{background:rgba(255,200,0,.28);border-bottom:1.5px solid rgba(220,160,0,.9)}`)
  out.push(`${scope} .de-toc{margin:6pt 0 12pt}`)
  out.push(`${scope} .de-toc-title{font-weight:700;font-size:1.15em;margin-bottom:4pt}`)
  out.push(`${scope} .de-toc a{display:flex;gap:4pt;color:inherit;text-decoration:none}`)
  out.push(`${scope} .de-toc a .de-toc-leader{flex:1;border-bottom:1px dotted #8c8c8c;margin-bottom:0.3em}`)
  out.push(`${scope} .de-notes{margin-top:18pt;padding-top:6pt;border-top:0.75pt solid #a6a6a6;font-size:0.85em}`)
  out.push(`${scope} .de-notes ol{padding-left:16pt}`)
  return out.join('\n')
}

/** Estilo en línea de un párrafo con formato directo (lo que difiere de su estilo). */
export function paragraphInlineStyle(a: Partial<ParagraphAttrs>): string {
  const r: string[] = []
  if (a.textAlign) r.push(`text-align:${a.textAlign}`)
  if (a.indentLeft != null) r.push(`margin-left:${a.indentLeft}pt`)
  if (a.indentRight != null) r.push(`margin-right:${a.indentRight}pt`)
  if (a.firstLine != null) r.push(`text-indent:${a.firstLine}pt`)
  if (a.spaceBefore != null) r.push(`margin-top:${a.spaceBefore}pt`)
  if (a.spaceAfter != null) r.push(`margin-bottom:${a.spaceAfter}pt`)
  const lh = lineHeightCss(a.lineHeight)
  if (lh) r.push(`line-height:${lh}`)
  return r.join(';')
}

/* ── HTML a partir del modelo ──────────────────────────────────────────── */

interface RenderCtx {
  footnotes: string[]
  forPrint: boolean
}

function wrapMark(html: string, m: PMMark, ctx: RenderCtx): string {
  const a = (m.attrs ?? {}) as Record<string, string | null>
  switch (m.type) {
    case 'bold':
      return `<strong>${html}</strong>`
    case 'italic':
      return `<em>${html}</em>`
    case 'underline':
      return `<u>${html}</u>`
    case 'strike':
      return `<s>${html}</s>`
    case 'superscript':
      return `<sup>${html}</sup>`
    case 'subscript':
      return `<sub>${html}</sub>`
    case 'textStyle': {
      const st = [
        a['color'] ? `color:${a['color']}` : '',
        // Una lista de fuentes CSS (de documentos de versiones anteriores) se respeta tal cual, como en pantalla.
        a['fontFamily'] ? `font-family:${/[,"']/.test(a['fontFamily']) ? a['fontFamily'] : cssFont(a['fontFamily'])}` : '',
        a['fontSize'] ? `font-size:${a['fontSize']}` : ''
      ]
        .filter(Boolean)
        .join(';')
      return st ? `<span style="${esc(st)}">${html}</span>` : html
    }
    case 'highlight':
      return `<mark style="background-color:${esc(a['color'] ?? '#ffff00')};color:inherit">${html}</mark>`
    case 'link': {
      const href = a['href'] ?? ''
      const safe = /^(https?:|mailto:)/i.test(href) || href.startsWith('#') ? href : ''
      return safe ? `<a href="${esc(safe)}">${html}</a>` : html
    }
    case 'comment':
      return ctx.forPrint ? html : `<span class="de-comment" data-comment="${esc(a['id'] ?? '')}">${html}</span>`
    case 'insertion':
      return ctx.forPrint ? html : `<ins class="de-ins">${html}</ins>`
    case 'deletion':
      // En el PDF se exporta la versión final (sin el texto eliminado).
      return ctx.forPrint ? '' : `<del class="de-del">${html}</del>`
    default:
      return html
  }
}

const MARK_ORDER = ['link', 'comment', 'insertion', 'deletion', 'highlight', 'textStyle', 'bold', 'italic', 'underline', 'strike', 'superscript', 'subscript']

function inlineHtml(n: PMNode, ctx: RenderCtx): string {
  let html: string
  switch (n.type) {
    case 'text':
      html = esc(n.text ?? '')
      break
    case 'hardBreak':
      html = '<br>'
      break
    case 'image': {
      const a = n.attrs ?? {}
      const src = String(a['src'] ?? '')
      if (!src.startsWith('data:image/')) return ''
      html = `<img src="${esc(src)}" alt="${esc(String(a['alt'] ?? ''))}"${a['width'] ? ` width="${Number(a['width'])}"` : ''}${a['height'] ? ` height="${Number(a['height'])}"` : ''}>`
      break
    }
    case 'footnote': {
      ctx.footnotes.push(String(n.attrs?.['text'] ?? ''))
      html = `<sup class="de-fn">${ctx.footnotes.length}</sup>`
      break
    }
    case 'field':
      html = n.attrs?.['kind'] === 'pages' ? '<span class="de-field-pages"></span>' : '<span class="de-field-page"></span>'
      break
    default:
      return ''
  }
  const marks = [...(n.marks ?? [])].sort((x, y) => MARK_ORDER.indexOf(y.type) - MARK_ORDER.indexOf(x.type))
  for (const m of marks) html = wrapMark(html, m, ctx)
  return html
}

function paragraphHtml(n: PMNode, ctx: RenderCtx): string {
  const a = (n.attrs ?? {}) as Partial<ParagraphAttrs>
  const style = paragraphInlineStyle(a)
  const inner = (n.content ?? []).map((c) => inlineHtml(c, ctx)).join('')
  return `<p data-style="${esc(a.styleId ?? 'Normal')}"${a.bid ? ` id="${esc(a.bid)}"` : ''}${style ? ` style="${esc(style)}"` : ''}>${inner || '<br>'}</p>`
}

function blockHtml(n: PMNode, ctx: RenderCtx): string {
  switch (n.type) {
    case 'paragraph':
      return paragraphHtml(n, ctx)
    case 'bulletList':
      return `<ul>${(n.content ?? []).map((c) => blockHtml(c, ctx)).join('')}</ul>`
    case 'orderedList': {
      const start = Number(n.attrs?.['start'] ?? 1)
      return `<ol${Number.isFinite(start) && start !== 1 ? ` start="${start}"` : ''}>${(n.content ?? []).map((c) => blockHtml(c, ctx)).join('')}</ol>`
    }
    case 'listItem':
      return `<li>${(n.content ?? []).map((c) => blockHtml(c, ctx)).join('')}</li>`
    case 'table': {
      const rows = n.content ?? []
      const first = rows[0]?.content ?? []
      const cols: number[] = []
      for (const c of first) {
        const cw = (c.attrs?.['colwidth'] as number[] | null) ?? []
        const span = Number(c.attrs?.['colspan'] ?? 1)
        for (let i = 0; i < span; i++) cols.push(cw[i] ?? 0)
      }
      const colgroup = cols.some((w) => w > 0) ? `<colgroup>${cols.map((w) => `<col${w ? ` style="width:${w}px"` : ''}>`).join('')}</colgroup>` : ''
      const body = rows
        .map(
          (r) =>
            `<tr>${(r.content ?? [])
              .map((c) => {
                const tag = c.type === 'tableHeader' ? 'th' : 'td'
                const cs = Number(c.attrs?.['colspan'] ?? 1)
                const rs = Number(c.attrs?.['rowspan'] ?? 1)
                const bg = c.attrs?.['background'] as string | null | undefined
                return `<${tag}${cs > 1 ? ` colspan="${cs}"` : ''}${rs > 1 ? ` rowspan="${rs}"` : ''}${bg ? ` style="background:${esc(bg)}"` : ''}>${(c.content ?? []).map((b) => blockHtml(b, ctx)).join('')}</${tag}>`
              })
              .join('')}</tr>`
        )
        .join('')
      const width = cols.length && cols.every((w) => w > 0) ? `${cols.reduce((a, b) => a + b, 0)}px` : '100%'
      return `<table style="width:${width}">${colgroup}<tbody>${body}</tbody></table>`
    }
    case 'pageBreak':
      return '<div class="de-pagebreak-print"></div>'
    case 'toc': {
      const entries = (n.attrs?.['entries'] as { text: string; level: number; bid: string; page?: number }[] | undefined) ?? []
      return `<div class="de-toc"><div class="de-toc-title">Índice</div>${entries
        .map(
          (e) =>
            `<a href="#${esc(e.bid)}" style="padding-left:${(e.level - 1) * 14}pt"><span>${esc(e.text)}</span><span class="de-toc-leader"></span><span>${e.page ?? ''}</span></a>`
        )
        .join('')}</div>`
    }
    default:
      return (n.content ?? []).map((c) => blockHtml(c, ctx)).join('')
  }
}

/** HTML de una lista de bloques (encabezados y pies en pantalla, vistas de comparación…). */
export function blocksHtml(nodes: PMNode[], forPrint = false): string {
  const ctx: RenderCtx = { footnotes: [], forPrint }
  return nodes.map((n) => blockHtml(n, ctx)).join('')
}

/* ── Encabezado y pie en cajas de margen de @page ──────────────────────── */

function marginBoxContent(p: PMNode): string {
  const parts: string[] = []
  let text = ''
  const flush = () => {
    if (text) parts.push(`"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\A ')}"`)
    text = ''
  }
  for (const n of p.content ?? []) {
    if (n.type === 'text') text += n.text ?? ''
    else if (n.type === 'hardBreak') text += '\n'
    else if (n.type === 'field') {
      flush()
      parts.push(n.attrs?.['kind'] === 'pages' ? 'counter(pages)' : 'counter(page)')
    }
  }
  flush()
  return parts.join(' ')
}

function marginBoxes(paras: PMNode[], where: 'top' | 'bottom', normal: StyleDef): string {
  const byAlign: Record<'left' | 'center' | 'right', string[]> = { left: [], center: [], right: [] }
  for (const p of paras) {
    const align = (p.attrs?.['textAlign'] as string | null) ?? 'left'
    const slot = align === 'center' ? 'center' : align === 'right' ? 'right' : 'left'
    const c = marginBoxContent(p)
    if (c) byAlign[slot].push(c)
  }
  const font = `font-family:${cssFont(normal.font)};font-size:${Math.max(7, (normal.size ?? 11) - 1)}pt;color:#404040;white-space:pre`
  return (['left', 'center', 'right'] as const)
    .filter((k) => byAlign[k].length)
    .map((k) => `@${where}-${k}{content:${byAlign[k].join(' "\\A " ')};${font};vertical-align:${where === 'top' ? 'bottom' : 'top'}}`)
    .join('')
}

function pageRule(name: string, page: PageSetup, header: string, footer: string): string {
  const pt = twipsToPt
  const w = page.orientation === 'landscape' ? Math.max(page.width, page.height) : Math.min(page.width, page.height)
  const h = page.orientation === 'landscape' ? Math.min(page.width, page.height) : Math.max(page.width, page.height)
  const m = page.margins
  return `@page ${name}{size:${pt(w)}pt ${pt(h)}pt;margin:${pt(m.top)}pt ${pt(m.right)}pt ${pt(m.bottom)}pt ${pt(m.left)}pt;${header}${footer}}`
}

/** Entradas del índice a partir de los títulos (Título 1-3) del documento. */
export function tocEntries(doc: PMNode): { text: string; level: number; bid: string | null }[] {
  const out: { text: string; level: number; bid: string | null }[] = []
  const visit = (n: PMNode) => {
    if (n.type === 'paragraph') {
      const id = String(n.attrs?.['styleId'] ?? '')
      const m = id.match(/^Heading([1-3])$/)
      const text = textOf(n).trim()
      if (m && text) out.push({ text, level: Number(m[1]), bid: (n.attrs?.['bid'] as string | null) ?? null })
      return
    }
    if (n.type === 'table') return
    for (const c of n.content ?? []) visit(c)
  }
  visit(doc)
  return out
}

/**
 * Documento HTML autocontenido para imprimir o exportar a PDF. Cada sección usa su propia página
 * con nombre (@page sN) y empieza en una hoja nueva.
 */
export function printableHtml(doc: PMNode): string {
  const attrs = docAttrs(doc)
  const ctx: RenderCtx = { footnotes: [], forPrint: true }
  const header = marginBoxes(attrs.header, 'top', attrs.styles.Normal)
  const footer = marginBoxes(attrs.footer, 'bottom', attrs.styles.Normal)
  const sections = (doc.content ?? []).filter((s) => s.type === 'section')
  const pageRules = sections.map((s, i) => pageRule(`s${i}`, s.attrs?.['page'] as PageSetup, header, footer)).join('\n')
  const body = sections
    .map((s, i) => {
      const page = s.attrs?.['page'] as PageSetup
      const cols = page.columns > 1 ? `column-count:${page.columns};column-gap:${twipsToPt(page.columnSpace)}pt;` : ''
      const isLast = i === sections.length - 1
      const html = (s.content ?? []).map((b) => blockHtml(b, ctx)).join('')
      const notes =
        isLast && ctx.footnotes.length
          ? `<div class="de-notes"><ol>${ctx.footnotes.map((t) => `<li>${esc(t)}</li>`).join('')}</ol></div>`
          : ''
      return `<section class="de-section" style="page:s${i};${cols}${i > 0 ? 'break-before:page;' : ''}">${html}${notes}</section>`
    })
    .join('')
  const title = esc(attrs.meta.title ?? 'Documento')
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${title}</title><style>
${pageRules}
html,body{margin:0;padding:0;background:#fff;color:#000;-webkit-print-color-adjust:exact;print-color-adjust:exact}
${documentCss(attrs.styles, '.de-doc')}
.de-doc .de-pagebreak-print{break-after:page;height:0}
.de-doc tr{break-inside:avoid}
.de-doc img{break-inside:avoid}
</style></head><body><div class="de-doc">${body}</div></body></html>`
}
