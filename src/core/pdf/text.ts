import { diffWordsWithSpace } from 'diff'

/**
 * Texto de las páginas: reconstrucción de líneas, búsqueda, tablas aproximadas (CSV) y
 * comparación entre dos PDF. Recibe los fragmentos de texto ya extraídos (pdf.js en la interfaz).
 */

export interface TextItem {
  str: string
  /** Origen de la línea base en espacio de usuario. */
  x: number
  y: number
  /** Ancho y alto del fragmento en espacio de usuario. */
  w: number
  h: number
}

export interface Line {
  y: number
  h: number
  items: TextItem[]
}

/** Agrupa fragmentos en líneas (de arriba abajo) y cada línea de izquierda a derecha. */
export function toLines(items: TextItem[]): Line[] {
  const sorted = items.filter((i) => i.str.trim() !== '' || i.w > 0).sort((a, b) => b.y - a.y || a.x - b.x)
  const lines: Line[] = []
  for (const it of sorted) {
    const h = it.h || 10
    const line = lines.find((l) => Math.abs(l.y - it.y) < Math.min(l.h, h) * 0.5)
    if (line) {
      line.items.push(it)
      line.h = Math.max(line.h, h)
    } else lines.push({ y: it.y, h, items: [it] })
  }
  for (const l of lines) l.items.sort((a, b) => a.x - b.x)
  return lines.sort((a, b) => b.y - a.y)
}

/** Texto de una línea con espacios donde hay hueco entre fragmentos. */
export function lineText(line: Line): string {
  let out = ''
  let end = -Infinity
  for (const it of line.items) {
    const gap = it.x - end
    if (out && gap > line.h * 0.18 && !out.endsWith(' ') && !it.str.startsWith(' ')) out += ' '
    out += it.str
    end = Math.max(end, it.x + it.w)
  }
  return out.replace(/\s+$/, '')
}

export function pageText(items: TextItem[]): string {
  return toLines(items).map(lineText).join('\n')
}

export function documentText(pages: TextItem[][]): string {
  return pages.map((p, i) => `--- Página ${i + 1} ---\n${pageText(p)}`).join('\n\n') + '\n'
}

/** Normaliza para buscar sin distinguir mayúsculas ni tildes, conservando la longitud. */
export function foldForSearch(s: string): string {
  let out = ''
  for (const ch of s) {
    const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '')
    const c = (base || ch).toLowerCase()
    // Mantener una unidad UTF-16 por cada una del original para poder mapear posiciones.
    out += c.length === ch.length ? c : ch.toLowerCase().slice(0, ch.length).padEnd(ch.length, ' ')
  }
  return out
}

export interface Match {
  /** Índice del fragmento y desplazamientos dentro de él. */
  parts: { item: number; start: number; end: number }[]
}

/**
 * Busca `query` en los fragmentos de una página. Los fragmentos se unen como lo haría el
 * lector (con un espacio entre líneas) para encontrar también frases partidas.
 */
export function findInItems(items: TextItem[], query: string): Match[] {
  const q = foldForSearch(query.trim()).replace(/\s+/g, ' ')
  if (!q) return []
  let text = ''
  const owner: { item: number; offset: number }[] = []
  items.forEach((it, idx) => {
    if (text && !text.endsWith(' ') && !it.str.startsWith(' ')) {
      const prev = items[idx - 1]
      const sameLine = prev && Math.abs(prev.y - it.y) < Math.max(1, Math.min(prev.h, it.h) * 0.5)
      const gap = prev ? it.x - (prev.x + prev.w) : 0
      if (!sameLine || gap > Math.max(prev?.h ?? 0, it.h) * 0.18) {
        text += ' '
        owner.push({ item: -1, offset: 0 })
      }
    }
    const folded = foldForSearch(it.str)
    for (let k = 0; k < folded.length; k++) owner.push({ item: idx, offset: k })
    text += folded
  })
  const norm = text.replace(/\s/g, ' ')
  const out: Match[] = []
  let from = 0
  for (;;) {
    const at = norm.indexOf(q, from)
    if (at < 0) break
    const parts: Match['parts'] = []
    for (let k = at; k < at + q.length; k++) {
      const o = owner[k]
      if (!o || o.item < 0) continue
      const last = parts[parts.length - 1]
      if (last && last.item === o.item && last.end === o.offset) last.end++
      else parts.push({ item: o.item, start: o.offset, end: o.offset + 1 })
    }
    if (parts.length) out.push({ parts })
    from = at + Math.max(1, q.length)
  }
  return out
}

/* ── Tablas (aproximadas) ─────────────────────────────────────────────── */

interface Chunk {
  x: number
  end: number
  text: string
}

function chunksOf(line: Line): Chunk[] {
  const out: Chunk[] = []
  for (const it of line.items) {
    const last = out[out.length - 1]
    const gap = last ? it.x - last.end : Infinity
    if (last && gap < line.h * 0.9) {
      last.text += (gap > line.h * 0.18 && !last.text.endsWith(' ') ? ' ' : '') + it.str
      last.end = Math.max(last.end, it.x + it.w)
    } else out.push({ x: it.x, end: it.x + it.w, text: it.str })
  }
  return out.map((c) => ({ ...c, text: c.text.trim() })).filter((c) => c.text)
}

/**
 * Tabla aproximada de una página: filas = líneas; columnas = posiciones horizontales que se
 * repiten. Funciona con tablas sencillas alineadas; no entiende celdas combinadas ni texto
 * que salta de línea dentro de una celda.
 */
export function pageTable(items: TextItem[]): string[][] {
  const lines = toLines(items)
  const rows = lines.map(chunksOf).filter((r) => r.length)
  if (!rows.length) return []
  const tol = Math.max(4, (lines.reduce((s, l) => s + l.h, 0) / lines.length) * 0.8)
  const anchors: number[] = []
  for (const r of rows) for (const c of r) if (!anchors.some((a) => Math.abs(a - c.x) < tol)) anchors.push(c.x)
  anchors.sort((a, b) => a - b)
  return rows.map((r) => {
    const cells = new Array<string>(anchors.length).fill('')
    for (const c of r) {
      let col = 0
      for (let i = 0; i < anchors.length; i++) if (anchors[i]! <= c.x + tol) col = i
      cells[col] = cells[col] ? `${cells[col]} ${c.text}` : c.text
    }
    while (cells.length > 1 && cells[cells.length - 1] === '') cells.pop()
    return cells
  })
}

export function toCsv(rows: string[][], sep = ';'): string {
  const esc = (v: string) => (/[";\n\r,]/.test(v) || v !== v.trim() ? `"${v.replace(/"/g, '""')}"` : v)
  return rows.map((r) => r.map(esc).join(sep)).join('\r\n') + '\r\n'
}

/** CSV de todas las páginas, separadas por una fila «Página N». BOM para que Excel lea UTF-8. */
export function documentCsv(pages: TextItem[][]): string {
  const rows: string[][] = []
  pages.forEach((p, i) => {
    const t = pageTable(p)
    if (!t.length) return
    rows.push([`Página ${i + 1}`])
    rows.push(...t)
    rows.push([])
  })
  return '﻿' + toCsv(rows)
}

/* ── Comparación ──────────────────────────────────────────────────────── */

export interface DiffPart {
  type: 'same' | 'added' | 'removed'
  text: string
}

export interface PageDiff {
  page: number
  /** Solo en uno de los dos documentos. */
  only?: 'a' | 'b'
  changes: number
  parts: DiffPart[]
}

/** Compara el texto página a página (la página N de A con la página N de B). */
export function comparePages(a: string[], b: string[]): PageDiff[] {
  const out: PageDiff[] = []
  const total = Math.max(a.length, b.length)
  for (let i = 0; i < total; i++) {
    const ta = a[i]
    const tb = b[i]
    if (ta === undefined) {
      out.push({ page: i + 1, only: 'b', changes: 1, parts: [{ type: 'added', text: tb ?? '' }] })
      continue
    }
    if (tb === undefined) {
      out.push({ page: i + 1, only: 'a', changes: 1, parts: [{ type: 'removed', text: ta }] })
      continue
    }
    const na = ta.replace(/[ \t]+/g, ' ').trim()
    const nb = tb.replace(/[ \t]+/g, ' ').trim()
    const parts: DiffPart[] = diffWordsWithSpace(na, nb).map((d) => ({
      type: d.added ? 'added' : d.removed ? 'removed' : 'same',
      text: d.value
    }))
    const changes = parts.filter((p) => p.type !== 'same' && p.text.trim()).length
    out.push({ page: i + 1, changes, parts })
  }
  return out
}

export function diffReport(diffs: PageDiff[], nameA: string, nameB: string): string {
  const lines = [`Comparación de «${nameA}» (A) con «${nameB}» (B)`, '']
  for (const d of diffs) {
    if (d.only) {
      lines.push(`Página ${d.page}: solo existe en ${d.only === 'a' ? 'A' : 'B'}.`)
      continue
    }
    if (!d.changes) {
      lines.push(`Página ${d.page}: sin cambios.`)
      continue
    }
    lines.push(`Página ${d.page}: ${d.changes} ${d.changes === 1 ? 'cambio' : 'cambios'}`)
    for (const p of d.parts) {
      if (p.type === 'same' || !p.text.trim()) continue
      lines.push(`  ${p.type === 'added' ? '+ ' : '- '}${p.text.trim()}`)
    }
  }
  return lines.join('\n') + '\n'
}
