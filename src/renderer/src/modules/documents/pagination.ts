import { Extension } from '@tiptap/core'
import type { Node as PMNodeType } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { docAttrs, type PMNode, type PageSetup, type StyleSheet } from '@core/documents/model'
import { blocksHtml, twipsToPx } from '@core/documents/render'

/**
 * Paginación real en pantalla.
 *
 * Se mide el contenido ya maquetado por el navegador y se insertan decoraciones que crean el hueco
 * entre hojas (resto de la hoja, margen inferior con el pie, separación, margen superior con el
 * encabezado). Los párrafos se parten por líneas, igual que hace el motor de impresión con
 * `orphans: 1; widows: 1`, así el PDF exportado tiene las mismas páginas que la vista.
 *
 * Las medidas se hacen en «coordenadas de flujo»: posiciones sin contar las decoraciones ya
 * insertadas, para que el resultado no dependa de sí mismo.
 */

export const GAP_PX = 24
/** Alto y ancho útiles mínimos de una hoja (1 cm). */
const MIN_CONTENT_PX = 38

interface Break {
  /** Posición del documento antes de la cual empieza la página nueva. */
  pos: number
  inline: boolean
  /** Hueco blanco hasta el final de la página anterior (px sin zoom). */
  fill: number
  section: number
  /** Número de la página que empieza (global). */
  page: number
  /** Distancia horizontal del elemento al borde izquierdo del área de texto. */
  indent: number
  /** Posición del bloque al que hay que quitar el margen superior (empieza página). */
  blockPos: number | null
  /** Salto entre dos filas de una tabla: número de columnas de la tabla (la fila hueco las ocupa todas). */
  cols?: number
}

interface SectionEnd {
  pos: number
  fill: number
  section: number
  firstPage: number
  lastPage: number
  start: number
}

export interface PaginationResult {
  breaks: Break[]
  ends: SectionEnd[]
  pages: number
  /** Posición donde empieza cada página (índice 0 = página 1). */
  pageStarts: number[]
}

const EMPTY: PaginationResult = { breaks: [], ends: [], pages: 1, pageStarts: [0] }

export const paginationKey = new PluginKey<{ result: PaginationResult; deco: DecorationSet }>('astra-pagination')

interface Geometry {
  contentH: number
  contentW: number
  mt: number
  mb: number
  ml: number
  mr: number
  headerDist: number
  footerDist: number
}

function geometry(page: PageSetup): Geometry {
  const portrait = page.orientation !== 'landscape'
  const w = portrait ? Math.min(page.width, page.height) : Math.max(page.width, page.height)
  const h = portrait ? Math.max(page.width, page.height) : Math.min(page.width, page.height)
  const m = page.margins
  return {
    // Con márgenes mayores que el papel (archivos raros) el alto útil sería 0 o negativo y la
    // paginación no terminaría nunca (la aplicación se quedaba colgada): mínimo de 1 cm.
    contentH: Math.max(MIN_CONTENT_PX, twipsToPx(h - m.top - m.bottom)),
    contentW: Math.max(MIN_CONTENT_PX, twipsToPx(w - m.left - m.right)),
    mt: twipsToPx(m.top),
    mb: twipsToPx(m.bottom),
    ml: twipsToPx(m.left),
    mr: twipsToPx(m.right),
    headerDist: twipsToPx(m.header),
    footerDist: twipsToPx(m.footer)
  }
}

/* ── Encabezado y pie en pantalla ──────────────────────────────────────── */

function headerFooterBox(paras: PMNode[], page: number, total: number, cls: string): HTMLElement {
  const box = document.createElement('div')
  box.className = `de-hf ${cls}`
  box.contentEditable = 'false'
  box.innerHTML = blocksHtml(paras, true)
  box.querySelectorAll('.de-field-page').forEach((e) => (e.textContent = String(page)))
  box.querySelectorAll('.de-field-pages').forEach((e) => (e.textContent = String(total)))
  return box
}

interface Chrome {
  header: PMNode[]
  footer: PMNode[]
  total: number
}

function breakWidget(b: Break, g: Geometry, chrome: Chrome) {
  return () => {
    const height = b.fill + g.mb + GAP_PX + g.mt
    let el: HTMLElement
    let row: HTMLElement | null = null
    if (b.cols) {
      // Salto dentro de una tabla: una fila sin bordes que ocupa todas las columnas hace de hueco.
      row = document.createElement('tr')
      row.className = 'de-pb-row'
      const cell = document.createElement('td')
      cell.colSpan = b.cols
      cell.style.height = `${height}px`
      row.appendChild(cell)
      el = cell.appendChild(document.createElement('div'))
      el.className = 'de-pb-row-box'
    } else {
      el = document.createElement(b.inline ? 'span' : 'div')
      el.className = b.inline ? 'de-pb de-pb-inline' : 'de-pb'
    }
    const outer = row ?? el
    outer.contentEditable = 'false'
    outer.setAttribute('aria-hidden', 'true')
    el.style.height = `${height}px`
    outer.dataset['h'] = String(height)
    const band = document.createElement('span')
    band.className = 'de-pb-gap'
    band.style.top = `${b.fill + g.mb}px`
    band.style.height = `${GAP_PX}px`
    el.appendChild(band)
    if (chrome.footer.length) {
      const f = headerFooterBox(chrome.footer, b.page - 1, chrome.total, 'de-hf-footer')
      f.style.top = `${b.fill + g.mb - g.footerDist}px`
      f.style.left = `${-b.indent}px`
      f.style.width = `${g.contentW}px`
      el.appendChild(f)
    }
    if (chrome.header.length) {
      const h = headerFooterBox(chrome.header, b.page, chrome.total, 'de-hf-header')
      h.style.top = `${b.fill + g.mb + GAP_PX + g.headerDist}px`
      h.style.left = `${-b.indent}px`
      h.style.width = `${g.contentW}px`
      el.appendChild(h)
    }
    const label = document.createElement('span')
    label.className = 'de-pb-num'
    label.textContent = `${b.page}`
    label.style.top = `${b.fill + g.mb + GAP_PX / 2}px`
    el.appendChild(label)
    return outer
  }
}

function startWidget(g: Geometry, page: number, chrome: Chrome) {
  return () => {
    const el = document.createElement('div')
    el.className = 'de-pb-start'
    el.contentEditable = 'false'
    el.setAttribute('aria-hidden', 'true')
    if (chrome.header.length) {
      const h = headerFooterBox(chrome.header, page, chrome.total, 'de-hf-header')
      h.style.top = `${-g.mt + g.headerDist}px`
      h.style.width = `${g.contentW}px`
      el.appendChild(h)
    }
    return el
  }
}

function endWidget(e: SectionEnd, g: Geometry, chrome: Chrome) {
  return () => {
    const el = document.createElement('div')
    el.className = 'de-pb-end'
    el.contentEditable = 'false'
    el.setAttribute('aria-hidden', 'true')
    el.style.height = `${Math.max(0, e.fill)}px`
    el.dataset['h'] = String(Math.max(0, e.fill))
    if (chrome.footer.length) {
      const f = headerFooterBox(chrome.footer, e.lastPage, chrome.total, 'de-hf-footer')
      f.style.top = `${Math.max(0, e.fill) + g.mb - g.footerDist}px`
      f.style.width = `${g.contentW}px`
      el.appendChild(f)
    }
    return el
  }
}

function buildDecorations(doc: PMNodeType, result: PaginationResult): DecorationSet {
  const attrs = docAttrs({ type: 'doc', attrs: doc.attrs } as PMNode)
  const chrome: Chrome = { header: attrs.header, footer: attrs.footer, total: result.pages }
  const decos: Decoration[] = []
  const chromeKey = JSON.stringify([attrs.header, attrs.footer, result.pages])
  doc.forEach((section, offset, index) => {
    const g = geometry(section.attrs['page'] as PageSetup)
    const end = result.ends.find((e) => e.section === index)
    const first = end?.firstPage ?? 1
    decos.push(
      Decoration.widget(offset + 1, startWidget(g, first, chrome), {
        side: -1,
        key: `s${index}:${first}:${chromeKey}`,
        ignoreSelection: true
      })
    )
    for (const b of result.breaks.filter((x) => x.section === index)) {
      decos.push(
        Decoration.widget(b.pos, breakWidget(b, g, chrome), {
          side: -1,
          key: `b${b.pos}:${Math.round(b.fill)}:${b.page}:${b.inline}:${Math.round(b.indent)}:${b.cols ?? 0}:${chromeKey}`,
          ignoreSelection: true,
          marks: []
        })
      )
      if (b.blockPos !== null) {
        const node = doc.nodeAt(b.blockPos)
        if (node) decos.push(Decoration.node(b.blockPos, b.blockPos + node.nodeSize, { class: 'de-pagetop' }))
      }
    }
    if (end) {
      decos.push(
        Decoration.widget(offset + section.nodeSize - 1, endWidget(end, g, chrome), {
          side: 1,
          key: `e${index}:${Math.round(end.fill)}:${end.lastPage}:${chromeKey}`,
          ignoreSelection: true
        })
      )
    }
  })
  return DecorationSet.create(doc, decos)
}

/* ── Medición ──────────────────────────────────────────────────────────── */

interface Item {
  node: PMNodeType
  pos: number
  el: HTMLElement
  top: number
  bottom: number
  left: number
}

function scaleOf(view: EditorView): number {
  const dom = view.dom as HTMLElement
  const r = dom.getBoundingClientRect()
  return dom.offsetWidth ? r.width / dom.offsetWidth : 1
}

/** Bloques medibles en orden: entra en listas para poder cortar entre elementos. */
function collect(node: PMNodeType, pos: number, out: { node: PMNodeType; pos: number }[]) {
  node.forEach((child, offset) => {
    const p = pos + offset
    if (child.type.name === 'bulletList' || child.type.name === 'orderedList') {
      child.forEach((item, io) => collect(item, p + 1 + io, out))
    } else {
      out.push({ node: child, pos: p })
    }
  })
}

function measure(view: EditorView): PaginationResult {
  const doc = view.state.doc
  const scale = scaleOf(view) || 1
  const breaks: Break[] = []
  const ends: SectionEnd[] = []
  const pageStarts: number[] = []
  let page = 1

  doc.forEach((section, offset, index) => {
    const sectionEl = view.nodeDOM(offset) as HTMLElement | null
    if (!sectionEl) return
    const g = geometry(section.attrs['page'] as PageSetup)
    const sRect = sectionEl.getBoundingClientRect()
    const contentTop = sRect.top + g.mt * scale
    const contentLeft = sRect.left + g.ml * scale
    // Decoraciones actuales de esta sección (para descontarlas).
    const widgets = [...sectionEl.querySelectorAll<HTMLElement>('.de-pb, .de-pb-row')].map((w) => ({
      top: w.getBoundingClientRect().top,
      h: Number(w.dataset['h'] ?? 0)
    }))
    const flow = (y: number) => {
      let sub = 0
      for (const w of widgets) if (w.top < y - 0.5) sub += w.h
      return (y - contentTop) / scale - sub
    }

    const blocks: { node: PMNodeType; pos: number }[] = []
    collect(section, offset + 1, blocks)
    const items: Item[] = []
    for (const b of blocks) {
      const el = view.nodeDOM(b.pos) as HTMLElement | null
      if (!el || !(el instanceof HTMLElement)) continue
      const r = el.getBoundingClientRect()
      items.push({ node: b.node, pos: b.pos, el, top: flow(r.top), bottom: flow(r.bottom), left: (r.left - contentLeft) / scale })
    }

    const firstPage = page
    pageStarts.push(offset + 1)
    let pageEnd = g.contentH
    let lastBottom = 0
    const addBreak = (pos: number, inline: boolean, y: number, indent: number, blockPos: number | null) => {
      page += 1
      breaks.push({ pos, inline, fill: Math.max(0, pageEnd - y), section: index, page, indent, blockPos })
      pageStarts.push(pos)
      pageEnd = y + g.contentH
    }
    const addRowBreak = (row: RowBox, cols: number, indent: number) => {
      page += 1
      breaks.push({ pos: row.pos, inline: false, fill: Math.max(0, pageEnd - row.top), section: index, page, indent, blockPos: null, cols })
      pageStarts.push(row.pos)
      pageEnd = row.top + g.contentH
    }

    for (let i = 0; i < items.length; i++) {
      const it = items[i]!
      lastBottom = Math.max(lastBottom, it.bottom)
      if (it.node.type.name === 'pageBreak') {
        const next = items[i + 1]
        if (next) addBreak(next.pos, false, next.top, next.left, next.pos)
        continue
      }
      // Mantener con el siguiente (títulos): si el siguiente no empieza en esta página, se pasa entero.
      const style = String(it.node.attrs['styleId'] ?? '')
      const keepNext = /^(Heading[1-3]|Title)$/.test(style)
      if (keepNext && it.bottom <= pageEnd && i + 1 < items.length) {
        const next = items[i + 1]!
        const nextFirstLine = Math.min(next.bottom, next.top + 24)
        if (nextFirstLine > pageEnd && it.top > pageEnd - g.contentH + 1) {
          addBreak(it.pos, false, it.top, it.left, it.pos)
          continue
        }
      }
      if (it.bottom <= pageEnd + 0.5) continue

      if (it.node.type.name === 'paragraph' && it.top < pageEnd) {
        const lines = paragraphLines(view, it, flow, scale)
        let splitAny = false
        for (let li = 0; li < lines.length; li++) {
          const line = lines[li]!
          if (line.bottom <= pageEnd + 0.5) continue
          if (li === 0 || line.pos === null) {
            if (!splitAny && it.top > pageEnd - g.contentH + 1) addBreak(it.pos, false, it.top, it.left, it.pos)
            else if (line.pos !== null) addBreak(line.pos, true, line.top, line.left, null)
          } else {
            addBreak(line.pos, true, line.top, line.left, null)
          }
          splitAny = true
        }
        continue
      }
      // Tablas: se parten entre filas, como al imprimir y como en Word.
      if (it.node.type.name === 'table') {
        const rows = tableRows(it, flow)
        const cols = tableColumns(it.node)
        const allowed = rowBreaks(it.node)
        let first = 0
        let moved = false
        if (it.top >= pageEnd - 0.5 && it.top > pageEnd - g.contentH + 1) {
          addBreak(it.pos, false, it.top, it.left, it.pos)
          moved = true
        }
        for (let r = 0; r < rows.length; r++) {
          const row = rows[r]!
          if (row.bottom <= pageEnd + 0.5) continue
          // La fila no cabe: salto antes de ella (o antes de la fila más cercana que no esté
          // dentro de una celda combinada verticalmente).
          let k = r
          while (k > first && !allowed[k]) k--
          if (k > first) {
            addRowBreak(rows[k]!, cols, it.left)
            first = k
            r = k - 1
            continue
          }
          // Ni la primera fila de la tabla cabe en lo que queda de hoja: la tabla empieza en la siguiente.
          if (first === 0 && !moved && it.top > pageEnd - g.contentH + 1) {
            addBreak(it.pos, false, it.top, it.left, it.pos)
            moved = true
            r = -1
            continue
          }
          // Una fila (o un grupo de celdas combinadas) más alta que una hoja: ocupa las que necesite.
          while (row.bottom > pageEnd + 0.5) {
            page += 1
            pageStarts.push(row.pos)
            pageEnd += g.contentH
          }
        }
        continue
      }
      // Bloques que no se parten (índice, imágenes en párrafo de una línea…).
      if (it.top > pageEnd - g.contentH + 1) addBreak(it.pos, false, it.top, it.left, it.pos)
      // Si aun así no cabe (más alto que una página), ocupa las páginas que necesite.
      while (it.bottom > pageEnd + 0.5) {
        page += 1
        pageStarts.push(it.pos)
        pageEnd += g.contentH
      }
    }
    ends.push({
      pos: offset + section.nodeSize - 1,
      fill: Math.max(0, pageEnd - lastBottom),
      section: index,
      firstPage,
      lastPage: page,
      start: offset + 1
    })
    page += 1
  })
  return { breaks, ends, pages: Math.max(1, page - 1), pageStarts }
}

interface RowBox {
  pos: number
  top: number
  bottom: number
}

/** Filas de una tabla (sin las filas hueco de la paginación) en coordenadas de flujo. */
function tableRows(it: Item, flow: (y: number) => number): RowBox[] {
  const trs = [...it.el.querySelectorAll<HTMLElement>('tr')].filter((tr) => !tr.classList.contains('de-pb-row') && tr.closest('table') === it.el.querySelector('table'))
  const out: RowBox[] = []
  let pos = it.pos + 1
  it.node.forEach((row, _offset, i) => {
    const el = trs[i]
    if (el) {
      const r = el.getBoundingClientRect()
      out.push({ pos, top: flow(r.top), bottom: flow(r.bottom) })
    }
    pos += row.nodeSize
  })
  return out
}

/** Número de columnas de una tabla (la primera fila, contando las celdas combinadas). */
function tableColumns(table: PMNodeType): number {
  let n = 0
  table.firstChild?.forEach((cell) => (n += Number(cell.attrs['colspan'] ?? 1) || 1))
  return Math.max(1, n)
}

/**
 * Filas antes de las que se puede partir la tabla: no se parte por dentro de una celda combinada
 * verticalmente (la fila hueco rompería la combinación).
 */
export function rowBreaks(table: PMNodeType): boolean[] {
  const allowed: boolean[] = []
  let coveredUntil = 0
  table.forEach((row, _o, r) => {
    allowed[r] = r > 0 && r >= coveredUntil
    row.forEach((cell) => {
      coveredUntil = Math.max(coveredUntil, r + (Number(cell.attrs['rowspan'] ?? 1) || 1))
    })
  })
  return allowed
}

interface Line {
  top: number
  bottom: number
  left: number
  pos: number | null
}

function paragraphLines(view: EditorView, it: Item, flow: (y: number) => number, scale: number): Line[] {
  const range = document.createRange()
  range.selectNodeContents(it.el)
  const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
  // Agrupar los fragmentos por línea (misma altura vertical).
  const groups: { top: number; bottom: number; left: number }[] = []
  for (const r of rects.sort((a, b) => a.top - b.top || a.left - b.left)) {
    const g = groups.find((x) => Math.abs(x.top - r.top) < 3 || (r.top < x.bottom - 2 && r.bottom > x.top + 2))
    if (g) {
      g.top = Math.min(g.top, r.top)
      g.bottom = Math.max(g.bottom, r.bottom)
      g.left = Math.min(g.left, r.left)
    } else groups.push({ top: r.top, bottom: r.bottom, left: r.left })
  }
  const end = it.pos + it.node.nodeSize - 1
  const elLeft = it.el.getBoundingClientRect().left
  return groups.map((g) => {
    const hit = view.posAtCoords({ left: g.left + 1, top: (g.top + g.bottom) / 2 })
    const pos = hit && hit.pos > it.pos && hit.pos < end ? hit.pos : null
    return { top: flow(g.top), bottom: flow(g.bottom), left: (g.left - elLeft) / scale + it.left, pos }
  })
}

function sameResult(a: PaginationResult, b: PaginationResult) {
  if (a.pages !== b.pages || a.breaks.length !== b.breaks.length || a.ends.length !== b.ends.length) return false
  for (let i = 0; i < a.breaks.length; i++) {
    const x = a.breaks[i]!
    const y = b.breaks[i]!
    if (x.pos !== y.pos || x.inline !== y.inline || Math.abs(x.fill - y.fill) > 1 || Math.abs(x.indent - y.indent) > 1) return false
  }
  for (let i = 0; i < a.ends.length; i++) if (Math.abs(a.ends[i]!.fill - b.ends[i]!.fill) > 1) return false
  return true
}

export interface PaginationOptions {
  onChange?: (result: PaginationResult) => void
}

export const Pagination = Extension.create<PaginationOptions>({
  name: 'pagination',
  addOptions() {
    return { onChange: undefined }
  },
  addStorage() {
    return { result: EMPTY as PaginationResult }
  },
  addProseMirrorPlugins() {
    const ext = this
    let frame = 0
    let stable = 0
    let timer = 0
    /** Lo que tardó la última medición: en documentos largos se espera a una pausa al escribir. */
    let cost = 0
    let pendingSince = 0
    const schedule = (view: EditorView) => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      const go = () => {
        pendingSince = 0
        frame = requestAnimationFrame(() => {
          if ((view as unknown as { isDestroyed?: boolean }).isDestroyed) return
          // Pestaña oculta: no hay nada que medir (se mide al volver a mostrarse).
          if (!(view.dom as HTMLElement).offsetParent) return
          const t0 = performance.now()
          const result = measure(view)
          cost = performance.now() - t0
          const prev = paginationKey.getState(view.state)?.result ?? EMPTY
          if (sameResult(result, prev)) {
            stable = 0
            return
          }
          // Protección contra oscilaciones de medida.
          if (++stable > 6) {
            stable = 0
            return
          }
          view.dispatch(view.state.tr.setMeta(paginationKey, result).setMeta('addToHistory', false))
          // Se avisa con el cambio ya aplicado, no desde `apply`: aplicar un estado no debe tener efectos.
          ext.options.onChange?.(result)
        })
      }
      if (cost < 12) return go()
      const now = performance.now()
      if (!pendingSince) pendingSince = now
      // Como mucho 2 s sin actualizar las páginas aunque no se deje de escribir.
      if (now - pendingSince > 2000) return go()
      timer = window.setTimeout(go, Math.min(600, 150 + cost * 2))
    }
    return [
      new Plugin({
        key: paginationKey,
        state: {
          init: (_c, state) => ({ result: EMPTY, deco: buildDecorations(state.doc, EMPTY) }),
          apply: (tr, value, _old, state) => {
            const next = tr.getMeta(paginationKey) as PaginationResult | undefined
            if (next) {
              ext.storage.result = next
              return { result: next, deco: buildDecorations(state.doc, next) }
            }
            if (!tr.docChanged) return value
            // Mientras se recalcula, las decoraciones se desplazan con el texto (sin rehacerlas,
            // salvo si cambian el encabezado, el pie o la configuración de páginas).
            if (tr.before.attrs === state.doc.attrs) {
              const mapPos = (p: number, assoc: -1 | 1) => tr.mapping.map(p, assoc)
              return {
                result: {
                  ...value.result,
                  breaks: value.result.breaks.map((b) => ({ ...b, pos: mapPos(b.pos, -1), blockPos: b.blockPos === null ? null : mapPos(b.blockPos, 1) })),
                  pageStarts: value.result.pageStarts.map((p) => mapPos(p, 1))
                },
                deco: value.deco.map(tr.mapping, state.doc)
              }
            }
            const mapped = {
              ...value.result,
              breaks: value.result.breaks
                .map((b) => ({ ...b, pos: tr.mapping.map(b.pos, -1), blockPos: b.blockPos === null ? null : tr.mapping.map(b.blockPos, 1) }))
                .filter((b) => b.pos > 0 && b.pos < state.doc.content.size),
              ends: value.result.ends,
              pageStarts: value.result.pageStarts.map((p) => tr.mapping.map(p))
            }
            const sizes: number[] = []
            state.doc.forEach((s, o) => sizes.push(o + s.nodeSize - 1))
            mapped.ends = mapped.ends.filter((e) => e.section < sizes.length).map((e) => ({ ...e, pos: sizes[e.section]! }))
            return { result: mapped, deco: buildDecorations(state.doc, mapped) }
          }
        },
        props: {
          decorations: (state) => paginationKey.getState(state)?.deco
        },
        view: (view) => {
          schedule(view)
          const onResize = () => schedule(view)
          window.addEventListener('resize', onResize)
          void document.fonts?.ready.then(() => schedule(view))
          const ro = new ResizeObserver(onResize)
          ro.observe(view.dom)
          return {
            update: (v, prev) => {
              if (v.state.doc !== prev.doc) schedule(v)
            },
            destroy: () => {
              cancelAnimationFrame(frame)
              window.clearTimeout(timer)
              window.removeEventListener('resize', onResize)
              ro.disconnect()
            }
          }
        }
      })
    ]
  }
})

/** Página (1-based) en la que está una posición del documento. */
export function pageOf(result: PaginationResult, pos: number): number {
  let n = 1
  for (let i = 0; i < result.pageStarts.length; i++) if (result.pageStarts[i]! <= pos) n = i + 1
  return n
}

export type { StyleSheet }
