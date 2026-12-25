import {
  BULLET_INDENT_PT,
  LEVEL_INDENT_PT,
  cssColor,
  isEmptyBody,
  resolveColor,
  resolveFont,
  slideHeight,
  slideWidth,
  type Background,
  type ChartElement,
  type Fill,
  type IconElement,
  type ImageElement,
  type Line,
  type Paragraph,
  type Presentation,
  type Run,
  type ShapeElement,
  type Slide,
  type SlideElement,
  type TableElement,
  type TextBody,
  type Theme
} from './model'
import { isLineGeom, shapePath, textRect } from './geometry'
import { placeholderPrompt } from './themes'
import { esc } from './xml'

/**
 * Renderizador único de diapositivas a HTML + SVG.
 *
 * Lo usan el lienzo de edición, las miniaturas, el modo presentación, la impresión / PDF y la
 * exportación a PNG, así todos muestran exactamente lo mismo. Trabaja a escala 1 (1 pt = 1 px CSS):
 * quien lo muestra escala el contenedor con `transform`.
 *
 * Es texto puro (sin DOM), así se prueba en Node y se incrusta en el HTML de impresión.
 */

export interface RenderOptions {
  /** URL de cada medio (blob: en el editor, data: al imprimir). */
  mediaUrl: (mediaId: string) => string | undefined
  /** «edit» muestra los textos de ayuda de los marcadores vacíos; «show» los oculta. */
  mode: 'edit' | 'show'
  /** Prefijo único para los id de SVG (degradados, puntas de flecha). */
  idPrefix: string
  /** Elemento cuyo texto se está editando (se pinta la forma sin el texto). */
  hideTextOf?: string
  /** Celda de tabla que se está editando. */
  hideCell?: { id: string; r: number; c: number }
  /** Estado de animación de cada elemento en el modo presentación. */
  anim?: Record<string, 'hidden' | 'enter'>
}

const r2 = (v: number) => Math.round(v * 100) / 100
const px = (v: number) => `${r2(v)}px`

// ── Estilos comunes ────────────────────────────────────────────────────────

/** CSS de las diapositivas (se incrusta en el editor y en el HTML de impresión). */
export const SLIDE_CSS = `
.sl{position:relative;overflow:hidden;background:#fff;color:#000;text-align:left;-webkit-font-smoothing:antialiased;font-kerning:normal;contain:layout paint}
.sl *{box-sizing:border-box}
.sl .se{position:absolute;transform-origin:50% 50%}
.sl .se>svg{position:absolute;left:0;top:0;overflow:visible}
.sl .st{position:absolute;display:flex;flex-direction:column;overflow:visible;counter-reset:n0 n1 n2 n3 n4 n5 n6 n7 n8}
.sl .st.wrap{white-space:pre-wrap;overflow-wrap:break-word}
.sl .st.nowrap{white-space:pre}
.sl .st.a-top{justify-content:flex-start}
.sl .st.a-middle{justify-content:center}
.sl .st.a-bottom{justify-content:flex-end}
.sl .st>div,.sl .st .ProseMirror{outline:none;min-height:1em}
.sl p.sp{position:relative;margin:0;padding:0;line-height:calc(1.2 * var(--ls,1));min-height:1em}
.sl p.sp[data-b]{padding-left:var(--ind)}
.sl p.sp[data-b]::before{position:absolute;left:calc(var(--ind) - ${BULLET_INDENT_PT}px);white-space:nowrap;color:var(--bc)}
.sl p.sp[data-b="bullet"]::before{content:"\\2022"}
${Array.from({ length: 9 }, (_, l) => `.sl p.sp[data-l="${l}"]:not([data-b="number"]){counter-reset:n${l}}.sl p.sp[data-b="number"][data-l="${l}"]{counter-increment:n${l}}.sl p.sp[data-b="number"][data-l="${l}"]::before{content:counter(n${l}) "."}`).join('\n')}
.sl p.sp.prompt{color:#8a8f98}
.sl .sph{position:absolute;inset:0;border:1px dashed #a9aeb8}
.sl .sph-pic{display:flex;align-items:center;justify-content:center;color:#8a8f98;font:14px/1.3 'Segoe UI',sans-serif;text-align:center;padding:8px;background:rgba(127,127,127,.06)}
.sl .si{position:absolute;inset:0;overflow:hidden}
.sl .si img{position:absolute;max-width:none;user-select:none;-webkit-user-drag:none}
.sl table.stb{position:absolute;left:0;top:0;table-layout:fixed;border-collapse:collapse;border-spacing:0}
.sl table.stb td{vertical-align:top;padding:3.6px 7.2px;overflow:hidden;white-space:pre-wrap;overflow-wrap:break-word}
.sl table.stb td.a-middle{vertical-align:middle}
.sl table.stb td.a-bottom{vertical-align:bottom}
.sl a{color:inherit;text-decoration:inherit}
.sl .anim-hidden{visibility:hidden}
.sl .anim-enter{animation-fill-mode:both;animation-timing-function:cubic-bezier(.2,.7,.3,1)}
@keyframes sl-fade{from{opacity:0}to{opacity:1}}
@keyframes sl-zoom{from{opacity:0;scale:.3}to{opacity:1;scale:1}}
@keyframes sl-fly-left{from{translate:-120vw 0}to{translate:0 0}}
@keyframes sl-fly-right{from{translate:120vw 0}to{translate:0 0}}
@keyframes sl-fly-top{from{translate:0 -120vh}to{translate:0 0}}
@keyframes sl-fly-bottom{from{translate:0 120vh}to{translate:0 0}}
`

const fontStack = (f: string) => `'${f.replace(/['"<>\\]/g, '')}', 'Segoe UI', Arial, sans-serif`

/** Estilo CSS de un run (o de los valores por defecto del cuadro). */
export function runCss(r: Omit<Run, 'text'>, theme: Theme, role: 'heading' | 'body' = 'body'): string {
  const out: string[] = []
  if (r.size !== undefined) out.push(`font-size:${px(r.size)}`)
  if (r.color) out.push(`color:${cssColor(r.color, theme)}`)
  if (r.font) out.push(`font-family:${fontStack(resolveFont(r.font, theme, role))}`)
  if (r.bold !== undefined) out.push(`font-weight:${r.bold ? 700 : 400}`)
  if (r.italic !== undefined) out.push(`font-style:${r.italic ? 'italic' : 'normal'}`)
  const deco = [r.underline ? 'underline' : '', r.strike ? 'line-through' : ''].filter(Boolean).join(' ')
  if (deco) out.push(`text-decoration:${deco}`)
  else if (r.underline === false || r.strike === false) out.push('text-decoration:none')
  return out.join(';')
}

/** Atributos del párrafo (los mismos que pinta el editor de texto). */
export function paragraphAttrs(p: Paragraph): { attrs: Record<string, string>; style: string } {
  const level = Math.max(0, Math.min(8, p.level ?? 0))
  const bullet = p.bullet && p.bullet !== 'none' ? p.bullet : undefined
  const ind = level * LEVEL_INDENT_PT + (bullet ? BULLET_INDENT_PT : 0)
  const style: string[] = [`text-align:${p.align ?? 'left'}`]
  if (bullet) style.push(`--ind:${ind}px`)
  else if (level) style.push(`padding-left:${ind}px`)
  if (p.lineSpacing && p.lineSpacing !== 1) style.push(`--ls:${p.lineSpacing}`)
  if (p.spaceBefore) style.push(`margin-top:${px(p.spaceBefore)}`)
  if (p.spaceAfter) style.push(`margin-bottom:${px(p.spaceAfter)}`)
  const attrs: Record<string, string> = { class: 'sp', 'data-l': String(level) }
  if (bullet) attrs['data-b'] = bullet
  return { attrs, style: style.join(';') }
}

function paragraphHtml(p: Paragraph, theme: Theme, role: 'heading' | 'body', prompt?: string): string {
  const { attrs, style } = paragraphAttrs(p)
  const endCss = p.endRun ? runCss(p.endRun, theme, role) : ''
  // El tamaño del párrafo es el de su primer run (o el del final), como en PowerPoint.
  const first = p.runs[0]
  // La viñeta toma el tamaño y el color del primer run, como en PowerPoint (--bc solo lo usa la viñeta).
  const pCss = [
    style,
    first?.size !== undefined ? `font-size:${px(first.size)}` : p.endRun?.size !== undefined ? `font-size:${px(p.endRun.size)}` : '',
    attrs['data-b'] && first?.color ? `--bc:${cssColor(first.color, theme)}` : ''
  ]
    .filter(Boolean)
    .join(';')
  const a = Object.entries(attrs)
    .map(([k, v]) => ` ${k}="${esc(prompt && k === 'class' ? `${v} prompt` : v)}"`)
    .join('')
  if (prompt) return `<p${a} style="${pCss}${endCss ? `;${endCss}` : ''}">${esc(prompt)}</p>`
  if (!p.runs.length || p.runs.every((r) => r.text === '')) return `<p${a} style="${pCss}${endCss ? `;${endCss}` : ''}"><br></p>`
  const runs = p.runs
    .map((r) => {
      const css = runCss(r, theme, role)
      // Un salto de línea al final necesita un <br> extra para ocupar la línea vacía.
      const text = esc(r.text).replace(/\n/g, '<br>')
      const inner = css ? `<span style="${css}">${text}</span>` : text
      return r.link ? `<a href="${esc(r.link)}">${inner}</a>` : inner
    })
    .join('')
  const trailing = p.runs[p.runs.length - 1]!.text.endsWith('\n') ? '<br>' : ''
  return `<p${a} style="${pCss}">${runs}${trailing}</p>`
}

/** Párrafos de un cuadro de texto como HTML (también los usa el editor de texto). */
export function paragraphsHtml(paras: Paragraph[], theme: Theme, role: 'heading' | 'body' = 'body'): string {
  return (paras.length ? paras : [{ runs: [] }]).map((p) => paragraphHtml(p, theme, role)).join('')
}

/** Caja interior del texto de una forma (en coordenadas del elemento). */
export function textBox(el: ShapeElement): { x: number; y: number; w: number; h: number } {
  const r = textRect(el.geom, el.w, el.h)
  const [l, t, rr, b] = el.text?.insets ?? [7.2, 3.6, 7.2, 3.6]
  return { x: r.x + l, y: r.y + t, w: Math.max(0, r.w - l - rr), h: Math.max(0, r.h - t - b) }
}

/** Estilo del contenedor de texto (posición, anclaje, formato por defecto). */
export function textContainer(el: ShapeElement, theme: Theme): { cls: string; style: string } {
  const body = el.text!
  const box = textBox(el)
  const role = el.placeholder === 'title' ? 'heading' : 'body'
  const defaults = runCss({ size: 18, color: 'tx1', ...body.defaults }, theme, role)
  const font = body.defaults?.font ? '' : `;font-family:${fontStack(role === 'heading' ? theme.fonts.heading : theme.fonts.body)}`
  return {
    cls: `st ${body.wrap ? 'wrap' : 'nowrap'} a-${body.anchor}`,
    style: `left:${px(box.x)};top:${px(box.y)};width:${px(box.w)};height:${px(box.h)};${defaults}${font}`
  }
}

// ── Rellenos y líneas en SVG ───────────────────────────────────────────────

function svgFill(f: Fill, theme: Theme, id: string, defs: string[]): string {
  if (f.type === 'none') return 'fill="none"'
  if (f.type === 'solid') return `fill="${cssColor(f.color, theme)}"${f.alpha !== undefined && f.alpha < 1 ? ` fill-opacity="${r2(f.alpha)}"` : ''}`
  defs.push(gradientDef(f.angle, f.stops, theme, id))
  return `fill="url(#${id})"`
}

function gradientDef(angle: number, stops: { pos: number; color: string }[], theme: Theme, id: string): string {
  // Ángulo OOXML: 0 = de izquierda a derecha, 90 = de arriba abajo.
  const a = (angle * Math.PI) / 180
  const x = Math.cos(a) / 2
  const y = Math.sin(a) / 2
  return `<linearGradient id="${id}" x1="${r2(0.5 - x)}" y1="${r2(0.5 - y)}" x2="${r2(0.5 + x)}" y2="${r2(0.5 + y)}">${stops
    .map((s) => `<stop offset="${r2(s.pos)}" stop-color="${cssColor(s.color, theme)}"/>`)
    .join('')}</linearGradient>`
}

function dashArray(l: Extract<Line, { type: 'solid' }>): string {
  const w = Math.max(0.75, l.width)
  switch (l.dash) {
    case 'dash':
      return `${r2(4 * w)} ${r2(3 * w)}`
    case 'dot':
      return `${r2(w)} ${r2(w)}`
    case 'dashDot':
      return `${r2(4 * w)} ${r2(3 * w)} ${r2(w)} ${r2(3 * w)}`
    case 'lgDash':
      return `${r2(8 * w)} ${r2(3 * w)}`
    default:
      return ''
  }
}

function arrowMarker(kind: string, color: string, id: string, start: boolean): string {
  const shape =
    kind === 'oval'
      ? '<circle cx="5" cy="5" r="4"/>'
      : kind === 'diamond'
        ? '<path d="M5 0 L10 5 L5 10 L0 5 Z"/>'
        : kind === 'arrow'
          ? '<path d="M0 0 L10 5 L0 10" fill="none" stroke-width="1.6"/>'
          : kind === 'stealth'
            ? '<path d="M0 0 L10 5 L0 10 L3 5 Z"/>'
            : '<path d="M0 0 L10 5 L0 10 Z"/>'
  return `<marker id="${id}" viewBox="0 0 10 10" refX="${kind === 'oval' || kind === 'diamond' ? 5 : 8}" refY="5" markerWidth="3.5" markerHeight="3.5" orient="${start ? 'auto-start-reverse' : 'auto'}" markerUnits="strokeWidth"><g fill="${color}" stroke="${color}">${shape}</g></marker>`
}

function svgStroke(l: Line, theme: Theme, id: string, defs: string[]): string {
  if (l.type === 'none') return 'stroke="none"'
  const color = cssColor(l.color, theme)
  let s = `stroke="${color}" stroke-width="${r2(Math.max(0.25, l.width))}"`
  const d = dashArray(l)
  if (d) s += ` stroke-dasharray="${d}"`
  if (l.head && l.head !== 'none') {
    defs.push(arrowMarker(l.head, color, `${id}h`, true))
    s += ` marker-start="url(#${id}h)"`
  }
  if (l.tail && l.tail !== 'none') {
    defs.push(arrowMarker(l.tail, color, `${id}t`, false))
    s += ` marker-end="url(#${id}t)"`
  }
  return s
}

// ── Elementos ──────────────────────────────────────────────────────────────

function outerStyle(el: SlideElement): string {
  const t = el.rot ? `;transform:rotate(${r2(el.rot)}deg)` : ''
  return `left:${px(el.x)};top:${px(el.y)};width:${px(el.w)};height:${px(el.h)}${t}`
}

function animAttrs(el: SlideElement, o: RenderOptions): { cls: string; style: string } {
  const st = o.anim?.[el.id]
  if (st === 'hidden') return { cls: ' anim-hidden', style: '' }
  if (st === 'enter' && el.anim) {
    const a = el.anim
    if (a.type === 'appear') return { cls: '', style: '' }
    const name = a.type === 'fly' ? `sl-fly-${a.dir ?? 'bottom'}` : a.type === 'zoom' ? 'sl-zoom' : 'sl-fade'
    return { cls: ' anim-enter', style: `;animation-name:${name};animation-duration:${Math.max(50, a.duration)}ms` }
  }
  return { cls: '', style: '' }
}

function shapeHtml(el: ShapeElement, theme: Theme, o: RenderOptions): string {
  const id = `${o.idPrefix}${el.id}`
  const defs: string[] = []
  const line = isLineGeom(el.geom)
  const fill = line ? 'fill="none"' : svgFill(el.fill, theme, `${id}g`, defs)
  const stroke = svgStroke(el.line, theme, `${id}m`, defs)
  const flip = el.flipH || el.flipV ? ` transform="translate(${el.flipH ? r2(el.w) : 0} ${el.flipV ? r2(el.h) : 0}) scale(${el.flipH ? -1 : 1} ${el.flipV ? -1 : 1})"` : ''
  const path = shapePath(el.geom, el.w, el.h, el.adj)
  const visible = !(el.fill.type === 'none' && el.line.type === 'none')
  const svg = visible
    ? `<svg width="${r2(el.w)}" height="${r2(el.h)}" viewBox="0 0 ${r2(Math.max(el.w, 0.01))} ${r2(Math.max(el.h, 0.01))}">${defs.length ? `<defs>${defs.join('')}</defs>` : ''}<path d="${path}" ${fill} ${stroke} fill-rule="evenodd" stroke-linejoin="round"${flip}/></svg>`
    : ''
  let text = ''
  const isPh = !!el.placeholder && el.placeholder !== 'other'
  const empty = isEmptyBody(el.text)
  if (el.text && !line && o.hideTextOf !== el.id) {
    const { cls, style } = textContainer(el, theme)
    const role = el.placeholder === 'title' ? 'heading' : 'body'
    if (empty && isPh && o.mode === 'edit') {
      const first = el.text.paragraphs[0] ?? { runs: [] }
      text = `<div class="${cls}" style="${style}">${paragraphHtml({ ...first, bullet: undefined }, theme, role, placeholderPrompt(el.placeholder))}</div>`
    } else if (!empty) text = `<div class="${cls}" style="${style}"><div>${paragraphsHtml(el.text.paragraphs, theme, role)}</div></div>`
  }
  // Marcador vacío: borde discontinuo al editar (en la presentación no se ve).
  let ph = ''
  if (isPh && o.mode === 'edit' && empty && !visible && o.hideTextOf !== el.id) {
    ph = el.placeholder === 'pic' ? `<div class="sph sph-pic">${esc(placeholderPrompt('pic'))}</div>` : '<div class="sph"></div>'
  }
  const an = animAttrs(el, o)
  return `<div class="se${an.cls}" data-id="${esc(el.id)}" style="${outerStyle(el)}${an.style}">${svg}${ph}${text}</div>`
}

function imageHtml(el: ImageElement, theme: Theme, o: RenderOptions): string {
  const url = o.mediaUrl(el.mediaId)
  const c = el.crop ?? { l: 0, t: 0, r: 0, b: 0 }
  const fw = Math.max(0.01, 1 - c.l - c.r)
  const fh = Math.max(0.01, 1 - c.t - c.b)
  const iw = el.w / fw
  const ih = el.h / fh
  const flip = el.flipH || el.flipV ? `;transform:scale(${el.flipH ? -1 : 1},${el.flipV ? -1 : 1})` : ''
  const img = url
    ? `<img src="${esc(url)}" alt="${esc(el.alt ?? '')}" draggable="false" style="left:${px(-c.l * iw)};top:${px(-c.t * ih)};width:${px(iw)};height:${px(ih)}">`
    : ''
  const border = el.line.type === 'solid' ? `;outline:${px(el.line.width)} ${el.line.dash && el.line.dash !== 'solid' ? 'dashed' : 'solid'} ${cssColor(el.line.color, theme)};outline-offset:${px(-el.line.width / 2)}` : ''
  const an = animAttrs(el, o)
  return `<div class="se${an.cls}" data-id="${esc(el.id)}" style="${outerStyle(el)}${an.style}"><div class="si" style="${flip.slice(1)}${border}">${img}</div></div>`
}

function cellBorder(l: Line | undefined, theme: Theme): string {
  if (!l || l.type === 'none') return 'none'
  return `${px(Math.max(0.5, l.width))} ${l.dash && l.dash !== 'solid' ? 'dashed' : 'solid'} ${cssColor(l.color, theme)}`
}

function cellBg(f: Fill | undefined, theme: Theme): string {
  if (!f || f.type === 'none') return ''
  if (f.type === 'solid') {
    const hex = resolveColor(f.color, theme)
    if (f.alpha !== undefined && f.alpha < 1) {
      const n = parseInt(hex, 16)
      return `background:rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${r2(f.alpha)})`
    }
    return `background:#${hex}`
  }
  return `background:${cssGradient(f.angle, f.stops, theme)}`
}

export function cssGradient(angle: number, stops: { pos: number; color: string }[], theme: Theme): string {
  return `linear-gradient(${r2(angle + 90)}deg, ${stops.map((s) => `${cssColor(s.color, theme)} ${r2(s.pos * 100)}%`).join(', ')})`
}

function tableHtml(el: TableElement, theme: Theme, o: RenderOptions): string {
  const cols = el.cols.map((w) => `<col style="width:${px(w)}">`).join('')
  const width = el.cols.reduce((a, b) => a + b, 0)
  const rows = el.rows
    .map((row, ri) => {
      const cells = row.cells
        .map((cell, ci) => {
          if (cell.merged) return ''
          const span = `${cell.colSpan && cell.colSpan > 1 ? ` colspan="${cell.colSpan}"` : ''}${cell.rowSpan && cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : ''}`
          const b = cell.borders ?? {}
          const style = [cellBg(cell.fill, theme), `border-left:${cellBorder(b.l, theme)}`, `border-right:${cellBorder(b.r, theme)}`, `border-top:${cellBorder(b.t, theme)}`, `border-bottom:${cellBorder(b.b, theme)}`]
            .filter(Boolean)
            .join(';')
          const hidden = o.hideCell && o.hideCell.id === el.id && o.hideCell.r === ri && o.hideCell.c === ci
          const body = hidden ? '' : paragraphsHtml(cell.paragraphs, theme)
          return `<td${span} data-cell="${ri}:${ci}" class="a-${cell.anchor ?? 'top'}" style="${style}">${body}</td>`
        })
        .join('')
      return `<tr style="height:${px(row.h)}">${cells}</tr>`
    })
    .join('')
  const font = `font-family:${fontStack(theme.fonts.body)};font-size:18px;color:${cssColor('tx1', theme)}`
  const an = animAttrs(el, o)
  return `<div class="se${an.cls}" data-id="${esc(el.id)}" style="${outerStyle({ ...el, rot: 0 })}${an.style}"><table class="stb" style="width:${px(width)};${font}"><colgroup>${cols}</colgroup><tbody>${rows}</tbody></table></div>`
}

function iconHtml(el: IconElement, theme: Theme, o: RenderOptions): string {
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
  const flip = el.flipH || el.flipV ? ` style="transform:scale(${el.flipH ? -1 : 1},${el.flipV ? -1 : 1})"` : ''
  const an = animAttrs(el, o)
  return `<div class="se${an.cls}" data-id="${esc(el.id)}" style="${outerStyle(el)}${an.style}"><svg width="${r2(el.w)}" height="${r2(el.h)}" viewBox="0 0 24 24" fill="none" stroke="${cssColor(el.color, theme)}" stroke-width="${el.strokeWidth}" stroke-linecap="round" stroke-linejoin="round" preserveAspectRatio="none"${flip}>${kids}</svg></div>`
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

// ── Gráficos ───────────────────────────────────────────────────────────────

const ACCENTS = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'] as const

function niceStep(range: number): number {
  if (range <= 0) return 1
  const raw = range / 5
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const m = raw / p
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p
}

// «always»: en español Intl no agrupa los números de cuatro cifras (2500), y Office sí (2.500).
const numFmt = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2, useGrouping: 'always' })
const fmtNum = (v: number) => numFmt.format(v)

/** Gráfico como SVG (barras, columnas, líneas o circular). */
export function chartSvg(el: ChartElement, theme: Theme): string {
  const W = Math.max(40, el.w)
  const H = Math.max(40, el.h)
  const text = cssColor('tx1', theme)
  const font = `font-family="${esc(fontStack(theme.fonts.body))}" font-size="11"`
  const color = (i: number, explicit?: string) => cssColor(explicit ?? ACCENTS[i % ACCENTS.length], theme)
  let out = ''
  let top = 6
  if (el.title) {
    out += `<text x="${r2(W / 2)}" y="22" text-anchor="middle" font-size="15" font-weight="700" fill="${text}">${esc(el.title)}</text>`
    top = 34
  }
  const pie = el.chartType === 'pie'
  const legendItems = pie ? el.categories.map((c, i) => ({ name: c, color: color(i) })) : el.series.map((s, i) => ({ name: s.name, color: color(i, s.color) }))
  let bottom = H - 6
  if (el.showLegend && legendItems.length) {
    const y = H - 10
    const widths = legendItems.map((l) => 18 + l.name.length * 6.2 + 12)
    const total = widths.reduce((a, b) => a + b, 0)
    let x = Math.max(4, (W - total) / 2)
    legendItems.forEach((l, i) => {
      out += `<rect x="${r2(x)}" y="${r2(y - 8)}" width="9" height="9" rx="1.5" fill="${l.color}"/><text x="${r2(x + 13)}" y="${r2(y)}" fill="${text}">${esc(l.name)}</text>`
      x += widths[i]!
    })
    bottom = H - 26
  }
  if (pie) {
    const vals = (el.series[0]?.values ?? []).map((v) => Math.max(0, v))
    const sum = vals.reduce((a, b) => a + b, 0) || 1
    const cx = W / 2
    const cy = (top + bottom) / 2
    const r = Math.max(4, Math.min(W / 2 - 10, (bottom - top) / 2 - 4))
    let a0 = -Math.PI / 2
    vals.forEach((v, i) => {
      const a1 = a0 + (v / sum) * Math.PI * 2
      const large = a1 - a0 > Math.PI ? 1 : 0
      const p0 = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)]
      const p1 = [cx + r * Math.cos(a1), cy + r * Math.sin(a1)]
      const d = vals.filter((x) => x > 0).length === 1 && v > 0 ? `M${r2(cx - r)} ${r2(cy)} A${r2(r)} ${r2(r)} 0 1 0 ${r2(cx + r)} ${r2(cy)} A${r2(r)} ${r2(r)} 0 1 0 ${r2(cx - r)} ${r2(cy)} Z` : `M${r2(cx)} ${r2(cy)} L${r2(p0[0]!)} ${r2(p0[1]!)} A${r2(r)} ${r2(r)} 0 ${large} 1 ${r2(p1[0]!)} ${r2(p1[1]!)} Z`
      out += `<path d="${d}" fill="${color(i)}" stroke="${cssColor('bg1', theme)}" stroke-width="1"/>`
      if (el.showValues && v > 0) {
        const am = (a0 + a1) / 2
        out += `<text x="${r2(cx + r * 0.65 * Math.cos(am))}" y="${r2(cy + r * 0.65 * Math.sin(am) + 4)}" text-anchor="middle" fill="#fff" font-weight="600">${fmtNum(v)}</text>`
      }
      a0 = a1
    })
    return `<svg width="${r2(W)}" height="${r2(H)}" viewBox="0 0 ${r2(W)} ${r2(H)}" ${font} fill="${text}">${out}</svg>`
  }
  const all = el.series.flatMap((s) => s.values)
  const maxV = Math.max(0, ...all)
  const minV = Math.min(0, ...all)
  const step = niceStep(maxV - minV || 1)
  const vMax = Math.ceil(maxV / step) * step || step
  const vMin = Math.floor(minV / step) * step
  const ticks: number[] = []
  for (let v = vMin; v <= vMax + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6)
  const horizontal = el.chartType === 'bar'
  const labelW = horizontal ? Math.min(W * 0.3, 8 + Math.max(...el.categories.map((c) => c.length), 1) * 6.2) : 8 + Math.max(...ticks.map((t) => fmtNum(t).length)) * 6.2
  const x0 = labelW + 4
  const x1 = W - 10
  const y0 = top + 4
  const y1 = bottom - (horizontal ? 18 : 20)
  const n = Math.max(1, el.categories.length)
  const scale = (v: number) => (v - vMin) / (vMax - vMin || 1)
  // Rejilla y etiquetas de valores.
  for (const t of ticks) {
    if (horizontal) {
      const x = x0 + scale(t) * (x1 - x0)
      out += `<line x1="${r2(x)}" y1="${r2(y0)}" x2="${r2(x)}" y2="${r2(y1)}" stroke="${text}" stroke-opacity="0.16" stroke-width="0.75"/><text x="${r2(x)}" y="${r2(y1 + 14)}" text-anchor="middle" fill="${text}" fill-opacity="0.75">${fmtNum(t)}</text>`
    } else {
      const y = y1 - scale(t) * (y1 - y0)
      out += `<line x1="${r2(x0)}" y1="${r2(y)}" x2="${r2(x1)}" y2="${r2(y)}" stroke="${text}" stroke-opacity="0.16" stroke-width="0.75"/><text x="${r2(x0 - 6)}" y="${r2(y + 4)}" text-anchor="end" fill="${text}" fill-opacity="0.75">${fmtNum(t)}</text>`
    }
  }
  const band = (horizontal ? y1 - y0 : x1 - x0) / n
  el.categories.forEach((c, i) => {
    const mid = (horizontal ? y0 : x0) + band * (i + 0.5)
    out += horizontal
      ? `<text x="${r2(x0 - 6)}" y="${r2(mid + 4)}" text-anchor="end" fill="${text}">${esc(c)}</text>`
      : `<text x="${r2(mid)}" y="${r2(y1 + 15)}" text-anchor="middle" fill="${text}">${esc(c)}</text>`
  })
  const zero = horizontal ? x0 + scale(0) * (x1 - x0) : y1 - scale(0) * (y1 - y0)
  if (el.chartType === 'line') {
    el.series.forEach((s, si) => {
      const pts = s.values.slice(0, n).map((v, i) => [x0 + band * (i + 0.5), y1 - scale(v) * (y1 - y0)] as const)
      const col = color(si, s.color)
      out += `<polyline points="${pts.map(([x, y]) => `${r2(x)},${r2(y)}`).join(' ')}" fill="none" stroke="${col}" stroke-width="2.25" stroke-linejoin="round" stroke-linecap="round"/>`
      pts.forEach(([x, y], i) => {
        out += `<circle cx="${r2(x)}" cy="${r2(y)}" r="3" fill="${col}"/>`
        if (el.showValues) out += `<text x="${r2(x)}" y="${r2(y - 7)}" text-anchor="middle" fill="${text}">${fmtNum(s.values[i] ?? 0)}</text>`
      })
    })
  } else {
    const ns = Math.max(1, el.series.length)
    const inner = band * 0.7
    const bw = inner / ns
    el.series.forEach((s, si) => {
      const col = color(si, s.color)
      s.values.slice(0, n).forEach((v, i) => {
        const start = (horizontal ? y0 : x0) + band * i + (band - inner) / 2 + bw * si
        const end = horizontal ? x0 + scale(v) * (x1 - x0) : y1 - scale(v) * (y1 - y0)
        if (horizontal) {
          const x = Math.min(zero, end)
          out += `<rect x="${r2(x)}" y="${r2(start + bw * 0.06)}" width="${r2(Math.abs(end - zero))}" height="${r2(bw * 0.88)}" fill="${col}"/>`
          if (el.showValues) out += `<text x="${r2(Math.max(zero, end) + 4)}" y="${r2(start + bw / 2 + 4)}" fill="${text}">${fmtNum(v)}</text>`
        } else {
          const y = Math.min(zero, end)
          out += `<rect x="${r2(start + bw * 0.06)}" y="${r2(y)}" width="${r2(bw * 0.88)}" height="${r2(Math.abs(end - zero))}" fill="${col}"/>`
          if (el.showValues) out += `<text x="${r2(start + bw / 2)}" y="${r2(Math.min(zero, end) - 4)}" text-anchor="middle" fill="${text}">${fmtNum(v)}</text>`
        }
      })
    })
  }
  out += horizontal
    ? `<line x1="${r2(zero)}" y1="${r2(y0)}" x2="${r2(zero)}" y2="${r2(y1)}" stroke="${text}" stroke-opacity="0.45" stroke-width="1"/>`
    : `<line x1="${r2(x0)}" y1="${r2(zero)}" x2="${r2(x1)}" y2="${r2(zero)}" stroke="${text}" stroke-opacity="0.45" stroke-width="1"/>`
  return `<svg width="${r2(W)}" height="${r2(H)}" viewBox="0 0 ${r2(W)} ${r2(H)}" ${font} fill="${text}">${out}</svg>`
}

function chartHtml(el: ChartElement, theme: Theme, o: RenderOptions): string {
  const an = animAttrs(el, o)
  return `<div class="se${an.cls}" data-id="${esc(el.id)}" style="${outerStyle({ ...el, rot: 0 })}${an.style}">${chartSvg(el, theme)}</div>`
}

/** HTML de un elemento (posicionado de forma absoluta dentro de la diapositiva). */
export function elementHtml(el: SlideElement, theme: Theme, o: RenderOptions): string {
  switch (el.kind) {
    case 'shape':
      return shapeHtml(el, theme, o)
    case 'image':
      return imageHtml(el, theme, o)
    case 'table':
      return tableHtml(el, theme, o)
    case 'chart':
      return chartHtml(el, theme, o)
    case 'icon':
      return iconHtml(el, theme, o)
  }
}

// ── Diapositiva ────────────────────────────────────────────────────────────

/** Fondo CSS de la diapositiva. */
export function backgroundCss(bg: Background | undefined, theme: Theme, mediaUrl: RenderOptions['mediaUrl']): string {
  if (!bg) return `background:${cssColor('bg1', theme)}`
  if (bg.type === 'solid') return `background:${cssColor(bg.color, theme)}`
  if (bg.type === 'gradient') return `background:${cssGradient(bg.angle, bg.stops, theme)}`
  const url = mediaUrl(bg.mediaId)
  return url ? `background:${cssColor('bg1', theme)} url("${url.replace(/"/g, '%22')}") center / 100% 100% no-repeat` : `background:${cssColor('bg1', theme)}`
}

/** Estilo del contenedor de la diapositiva a escala 1. */
export function slideStyle(slide: Slide, pres: Presentation, mediaUrl: RenderOptions['mediaUrl']): string {
  return `width:${px(slideWidth(pres))};height:${px(slideHeight(pres))};${backgroundCss(slide.background, pres.theme, mediaUrl)};color:${cssColor('tx1', pres.theme)};font-family:${fontStack(pres.theme.fonts.body)}`
}

/** Diapositiva completa como HTML (contenedor `.sl` a escala 1). */
export function slideHtml(slide: Slide, pres: Presentation, o: RenderOptions): string {
  return `<div class="sl" style="${slideStyle(slide, pres, o.mediaUrl)}">${slide.elements.map((e) => elementHtml(e, pres.theme, o)).join('')}</div>`
}

/**
 * Documento HTML autocontenido para imprimir o exportar a PDF: una diapositiva por página,
 * con el tamaño exacto de la diapositiva. Las imágenes van incrustadas (data:).
 */
export function printableHtml(pres: Presentation, mediaUrl: RenderOptions['mediaUrl'], opts: { includeHidden?: boolean } = {}): string {
  const W = slideWidth(pres)
  const H = slideHeight(pres)
  const slides = pres.slides.filter((s) => opts.includeHidden || !s.hidden)
  // 1 pt de la diapositiva = 1 px del renderizador: al imprimir se escala 96/72 para llenar la página en pt.
  const pages = slides
    .map((s, i) => `<section class="page"><div class="fit">${slideHtml(s, pres, { mediaUrl, mode: 'show', idPrefix: `p${i}-` })}</div></section>`)
    .join('')
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(pres.title ?? 'Presentación')}</title><style>
@page{size:${r2(W)}pt ${r2(H)}pt;margin:0}
html,body{margin:0;padding:0;background:#fff}
.page{width:${r2(W)}pt;height:${r2(H)}pt;overflow:hidden;break-after:page;page-break-after:always;position:relative}
.page:last-child{break-after:auto;page-break-after:auto}
.fit{transform:scale(${96 / 72});transform-origin:0 0;width:${r2(W)}px;height:${r2(H)}px}
*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
${SLIDE_CSS}
</style></head><body>${pages}</body></html>`
}
