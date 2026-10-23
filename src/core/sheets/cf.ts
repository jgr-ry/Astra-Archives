/**
 * Evaluación del formato condicional y de la validación de datos para mostrar una hoja.
 * Las estadísticas de cada regla (mínimo, máximo, duplicados…) se calculan una vez por versión
 * del libro.
 */
import type { Book } from './book'
import type { Rect } from './address'
import type { Node } from './formula/ast'
import { parseEn } from './formula/parser'
import { shiftNode } from './formula/transform'
import { formatValue } from './format'
import { eachCellIn, getCell, sheetById, usedRect, type CfPoint, type CfStyle, type CondFormat, type Sheet, type Validation } from './model'
import { isError, type Scalar } from './values'

export interface CfResult {
  fill?: string
  font?: CfStyle['font']
  fmt?: string
  bar?: { ratio: number; color: string }
}

interface Stats {
  nums: number[]
  sorted: number[]
  min: number
  max: number
  avg: number
  counts: Map<string, number>
}

const keyOf = (v: Scalar) => (v === null ? '' : typeof v === 'string' ? `s:${v.toLowerCase()}` : isError(v) ? `e:${v.code}` : `${typeof v}:${String(v)}`)

function clip(rect: Rect, used: Rect | null): Rect | null {
  if (!used) return null
  const r = { r1: rect.r1, c1: rect.c1, r2: Math.min(rect.r2, used.r2), c2: Math.min(rect.c2, used.c2) }
  return r.r2 < r.r1 || r.c2 < r.c1 ? null : r
}

function truthy(v: Scalar): boolean {
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  if (typeof v === 'string') return v.toUpperCase() === 'VERDADERO' || v.toUpperCase() === 'TRUE'
  return false
}

function cmp(a: Scalar, b: Scalar): number | null {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'string' && typeof b === 'string') return a.localeCompare(b, 'es', { sensitivity: 'base' })
  if (a === null && typeof b === 'number') return 0 - b
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b)
  return null
}

function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => Number.parseInt(a.slice(i, i + 2), 16))
  const pb = [1, 3, 5].map((i) => Number.parseInt(b.slice(i, i + 2), 16))
  return `#${pa.map((x, i) => Math.round(x + (pb[i]! - x) * t).toString(16).padStart(2, '0')).join('')}`
}

export class SheetFormatter {
  private stats = new Map<string, Stats>()
  private parsed = new Map<string, Node | null>()
  private version = -1

  constructor(private book: Book) {}

  private reset() {
    if (this.version !== this.book.version) {
      this.stats.clear()
      this.version = this.book.version
    }
  }

  private statsOf(sh: Sheet, cf: CondFormat): Stats {
    let s = this.stats.get(cf.id)
    if (s) return s
    const used = usedRect(sh)
    const nums: number[] = []
    const counts = new Map<string, number>()
    for (const range of cf.ranges) {
      const r = clip(range, used)
      if (!r) continue
      eachCellIn(sh, r, (cell) => {
        if (typeof cell.v === 'number') nums.push(cell.v)
        if (cell.v !== null && cell.v !== '') {
          const k = keyOf(cell.v)
          counts.set(k, (counts.get(k) ?? 0) + 1)
        }
      })
    }
    const sorted = [...nums].sort((a, b) => a - b)
    s = {
      nums,
      sorted,
      min: sorted[0] ?? 0,
      max: sorted[sorted.length - 1] ?? 0,
      avg: nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0,
      counts
    }
    this.stats.set(cf.id, s)
    return s
  }

  private formula(f: string): Node | null {
    if (!this.parsed.has(f)) {
      try {
        this.parsed.set(f, parseEn(f))
      } catch {
        this.parsed.set(f, null)
      }
    }
    return this.parsed.get(f)!
  }

  /** Evalúa una fórmula de una regla en el contexto de (r, c): las referencias relativas se desplazan desde la esquina del rango. */
  private evalAt(f: string, sh: Sheet, anchor: Rect, r: number, c: number): Scalar {
    const node = this.formula(f)
    if (!node) return null
    const shifted = r === anchor.r1 && c === anchor.c1 ? node : shiftNode(node, r - anchor.r1, c - anchor.c1)
    return this.book.engine.evalFormula(shifted, sh.id, r, c)
  }

  private point(p: CfPoint, s: Stats, sh: Sheet, anchor: Rect): number {
    switch (p.type) {
      case 'min':
        return s.min
      case 'max':
        return s.max
      case 'num':
        return Number(p.value ?? 0)
      case 'percent':
        return s.min + ((s.max - s.min) * Number(p.value ?? 0)) / 100
      case 'percentile': {
        if (!s.sorted.length) return 0
        const k = ((s.sorted.length - 1) * Number(p.value ?? 50)) / 100
        const lo = Math.floor(k)
        const hi = Math.ceil(k)
        return s.sorted[lo]! + (s.sorted[hi]! - s.sorted[lo]!) * (k - lo)
      }
      case 'formula': {
        const v = this.evalAt(String(p.value ?? ''), sh, anchor, anchor.r1, anchor.c1)
        return typeof v === 'number' ? v : 0
      }
    }
  }

  /** Formato condicional que se aplica a una celda (o null). */
  at(sh: Sheet, r: number, c: number): CfResult | null {
    if (!sh.cf.length) return null
    this.reset()
    let out = null as CfResult | null
    const v = getCell(sh, r, c)?.v ?? null
    for (const cf of sh.cf) {
      const anchor = cf.ranges.find((x) => r >= x.r1 && r <= x.r2 && c >= x.c1 && c <= x.c2)
      if (!anchor) continue
      const first = cf.ranges[0]!
      const rule = cf.rule
      let style: CfStyle | null = null
      switch (rule.type) {
        case 'cellIs': {
          const a = this.evalAt(rule.f1, sh, first, r, c)
          const b = rule.f2 !== undefined ? this.evalAt(rule.f2, sh, first, r, c) : null
          const d1 = cmp(v, a)
          const d2 = cmp(v, b)
          let ok = false
          if (v === null && rule.op !== 'equal' && rule.op !== 'notEqual') ok = false
          else
            switch (rule.op) {
              case 'greaterThan':
                ok = d1 !== null && d1 > 0
                break
              case 'lessThan':
                ok = d1 !== null && d1 < 0
                break
              case 'greaterThanOrEqual':
                ok = d1 !== null && d1 >= 0
                break
              case 'lessThanOrEqual':
                ok = d1 !== null && d1 <= 0
                break
              case 'equal':
                ok = d1 === 0
                break
              case 'notEqual':
                ok = d1 !== 0
                break
              case 'between':
                ok = d1 !== null && d2 !== null && ((d1 >= 0 && d2 <= 0) || (d1 <= 0 && d2 >= 0))
                break
              case 'notBetween':
                ok = d1 !== null && d2 !== null && !((d1 >= 0 && d2 <= 0) || (d1 <= 0 && d2 >= 0))
                break
            }
          if (ok) style = rule.style
          break
        }
        case 'containsText': {
          const text = formatValue(v, getCell(sh, r, c)?.s?.fmt).text.toLowerCase()
          if (rule.text && text.includes(rule.text.toLowerCase())) style = rule.style
          break
        }
        case 'duplicateValues':
        case 'uniqueValues': {
          if (v === null || v === '') break
          const n = this.statsOf(sh, cf).counts.get(keyOf(v)) ?? 0
          if (rule.type === 'duplicateValues' ? n > 1 : n === 1) style = rule.style
          break
        }
        case 'expression':
          if (truthy(this.evalAt(rule.f, sh, first, r, c))) style = rule.style
          break
        case 'top10': {
          if (typeof v !== 'number') break
          const s = this.statsOf(sh, cf)
          const n = rule.percent ? Math.max(1, Math.floor((s.sorted.length * rule.rank) / 100)) : rule.rank
          const desc = [...s.sorted].reverse()
          const list = rule.bottom ? s.sorted : desc
          const cut = list[Math.min(n, list.length) - 1]
          if (cut !== undefined && (rule.bottom ? v <= cut : v >= cut)) style = rule.style
          break
        }
        case 'aboveAverage': {
          if (typeof v !== 'number') break
          const s = this.statsOf(sh, cf)
          if (rule.below ? v < s.avg : v > s.avg) style = rule.style
          break
        }
        case 'colorScale': {
          if (typeof v !== 'number') break
          const s = this.statsOf(sh, cf)
          const pts = rule.points.map((p) => this.point(p, s, sh, first))
          const colors = rule.colors
          let fill = colors[0]!
          if (v <= pts[0]!) fill = colors[0]!
          else if (v >= pts[pts.length - 1]!) fill = colors[colors.length - 1]!
          else
            for (let i = 0; i < pts.length - 1; i++) {
              if (v >= pts[i]! && v <= pts[i + 1]!) {
                const span = pts[i + 1]! - pts[i]!
                fill = mix(colors[i]!, colors[i + 1]!, span ? (v - pts[i]!) / span : 0)
                break
              }
            }
          out = { ...(out ?? {}), fill: out?.fill ?? fill }
          break
        }
        case 'dataBar': {
          if (typeof v !== 'number') break
          const s = this.statsOf(sh, cf)
          const lo = this.point(rule.min, s, sh, first)
          const hi = this.point(rule.max, s, sh, first)
          const ratio = hi > lo ? Math.max(0, Math.min(1, (v - lo) / (hi - lo))) : 1
          out = { ...(out ?? {}), bar: out?.bar ?? { ratio: Math.max(0.04, ratio), color: rule.color } }
          break
        }
      }
      if (style) {
        out = out ?? {}
        if (style.fill && !out.fill) out.fill = style.fill
        if (style.font) out.font = { ...style.font, ...(out.font ?? {}) }
        if (style.fmt && !out.fmt) out.fmt = style.fmt
        if (cf.stop) break
      }
    }
    return out
  }
}

/* ── Validación de datos ───────────────────────────────────────────────── */

export function validationAt(sh: Sheet, r: number, c: number): Validation | undefined {
  for (let i = sh.validations.length - 1; i >= 0; i--) {
    const v = sh.validations[i]!
    if (v.ranges.some((x) => r >= x.r1 && r <= x.r2 && c >= x.c1 && c <= x.c2)) return v
  }
  return undefined
}

/** Opciones de una validación de tipo lista (texto «"a,b,c"» o un rango / nombre). */
export function listOptions(book: Book, sh: Sheet, v: Validation, r: number, c: number): string[] {
  if (v.type !== 'list' || !v.f1) return []
  const lit = /^"(.*)"$/s.exec(v.f1.trim())
  if (lit) return lit[1]!.split(/[,;]/).map((s) => s.trim()).filter(Boolean)
  let node: Node
  try {
    node = parseEn(v.f1)
  } catch {
    return []
  }
  const resolved = resolveRefNode(book, sh, node)
  if (!resolved) {
    const val = book.engine.evalFormula(node, sh.id, r, c)
    return val === null ? [] : [String(val)]
  }
  const out: string[] = []
  const target = sheetById(book.wb, resolved.sid)
  if (!target) return out
  for (let rr = resolved.r1; rr <= Math.min(resolved.r2, resolved.r1 + 5000); rr++)
    for (let cc = resolved.c1; cc <= resolved.c2; cc++) {
      const cell = getCell(target, rr, cc)
      const t = formatValue(cell?.v ?? null, cell?.s?.fmt).text
      if (t !== '' && !out.includes(t)) out.push(t)
    }
  return out
}

function resolveRefNode(book: Book, sh: Sheet, node: Node): { sid: number; r1: number; c1: number; r2: number; c2: number } | null {
  const sheetId = (name?: string) => (name ? book.wb.sheets.find((s) => s.name.toLowerCase() === name.toLowerCase())?.id : sh.id)
  if (node.t === 'cell') {
    const sid = sheetId(node.sheet)
    return sid === undefined ? null : { sid, r1: node.r, c1: node.c, r2: node.r, c2: node.c }
  }
  if (node.t === 'range' && node.kind === 'cells') {
    const sid = sheetId(node.sheet)
    return sid === undefined ? null : { sid, r1: Math.min(node.r1, node.r2), c1: Math.min(node.c1, node.c2), r2: Math.max(node.r1, node.r2), c2: Math.max(node.c1, node.c2) }
  }
  if (node.t === 'name') {
    const def = book.wb.names.find((n) => n.name.toLowerCase() === node.name.toLowerCase() && (n.scope === sh.id || n.scope === undefined))
    if (!def) return null
    try {
      return resolveRefNode(book, sh, parseEn(def.ref))
    } catch {
      return null
    }
  }
  if (node.t === 'paren') return resolveRefNode(book, sh, node.x)
  return null
}

/** ¿El valor cumple la validación? (los vacíos se aceptan si allowBlank). */
export function passesValidation(book: Book, sh: Sheet, v: Validation, r: number, c: number, value: Scalar): boolean {
  if (value === null || value === '') return v.allowBlank !== false
  const evalF = (f: string | undefined): Scalar => {
    if (f === undefined) return null
    try {
      return book.engine.evalFormula(parseEn(f), sh.id, r, c)
    } catch {
      return null
    }
  }
  if (v.type === 'list') {
    const opts = listOptions(book, sh, v, r, c).map((o) => o.toLowerCase())
    const shown = formatValue(value, getCell(sh, r, c)?.s?.fmt).text.toLowerCase()
    return opts.includes(shown) || opts.includes(String(value).toLowerCase())
  }
  if (v.type === 'custom') {
    // La fórmula se evalúa con el valor ya escrito en la celda.
    const res = evalF(v.f1)
    return truthy(res)
  }
  let x: number
  if (v.type === 'textLength') x = String(value).length
  else if (typeof value === 'number') x = value
  else return false
  if (v.type === 'whole' && !Number.isInteger(x)) return false
  if (v.type === 'time') x = x - Math.floor(x)
  const a = evalF(v.f1)
  const b = evalF(v.f2)
  const na = typeof a === 'number' ? a : Number(a)
  const nb = typeof b === 'number' ? b : Number(b)
  switch (v.op ?? 'between') {
    case 'between':
      return x >= Math.min(na, nb) && x <= Math.max(na, nb)
    case 'notBetween':
      return x < Math.min(na, nb) || x > Math.max(na, nb)
    case 'equal':
      return x === na
    case 'notEqual':
      return x !== na
    case 'greaterThan':
      return x > na
    case 'lessThan':
      return x < na
    case 'greaterThanOrEqual':
      return x >= na
    case 'lessThanOrEqual':
      return x <= na
  }
}
