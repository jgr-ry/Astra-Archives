/**
 * Operaciones de edición del libro. Todas reciben una transacción (`Tx`) de `book.ts`, de modo
 * que se pueden deshacer, y no dependen de la interfaz (se prueban en Node).
 */
import { MAX_COLS, MAX_ROWS, colToName, normRect, rectIntersection, rectToA1, rectsIntersect, type Rect } from './address'
import type { Tx } from './book'
import { MONTHS_ES, DAYS_ES } from './dates'
import { formatValue, isDateFormat, isTextFormat, parseInput } from './format'
import { FormulaSyntaxError } from './formula/tokenizer'
import { esToEn, parseEn } from './formula/parser'
import type { Node } from './formula/ast'
import {
  adjustFormula,
  dropSheetNode,
  moveRefsNode,
  renameSheetNode,
  renameTableNode,
  shiftFormula,
  transformFormula,
  type StructuralChange
} from './formula/transform'
import {
  cloneCell,
  getCell,
  intern,
  mergeAt,
  newSheet,
  nextSheetName,
  patchStyle,
  sheetById,
  sheetByName,
  validateDefinedName,
  validateSheetName,
  type BorderSide,
  type Cell,
  type Chart,
  type CondFormat,
  type DefinedName,
  type FilterColumn,
  type Sheet,
  type Style,
  type StylePatch,
  type Table,
  type Validation,
  type Workbook
} from './model'
import { isError, typeRank, type Scalar } from './values'

/** Error con mensaje para el usuario. */
export class EditError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EditError'
  }
}

const FULL_ROWS = MAX_ROWS - 1
const FULL_COLS = MAX_COLS - 1

/** Partes de un área que tienen celdas: no recorrer columnas enteras de un millón de filas. */
function cellsIn(sh: Sheet, rect: Rect): { r: number; c: number; cell: Cell }[] {
  const out: { r: number; c: number; cell: Cell }[] = []
  for (const [r, row] of sh.rows) {
    if (r < rect.r1 || r > rect.r2) continue
    for (const [c, cell] of row) if (c >= rect.c1 && c <= rect.c2) out.push({ r, c, cell })
  }
  return out
}

/** Área ocupada por hoja: límite útil para operaciones sobre filas o columnas enteras. */
function used(sh: Sheet): Rect {
  let r2 = 0
  let c2 = 0
  for (const [r, row] of sh.rows) {
    if (r > r2) r2 = r
    for (const c of row.keys()) if (c > c2) c2 = c
  }
  return { r1: 0, c1: 0, r2, c2 }
}

function clampToUsed(sh: Sheet, rect: Rect): Rect {
  const u = used(sh)
  return {
    r1: rect.r1,
    c1: rect.c1,
    r2: rect.r2 >= FULL_ROWS ? Math.max(rect.r1, u.r2) : rect.r2,
    c2: rect.c2 >= FULL_COLS ? Math.max(rect.c1, u.c2) : rect.c2
  }
}

/* ── Escribir en celdas ────────────────────────────────────────────────── */

/** ¿La celda forma parte de una fórmula matricial (sin ser su origen)? */
function arrayAt(sh: Sheet, r: number, c: number): Rect | null {
  for (const [rr, row] of sh.rows) {
    for (const [cc, cell] of row) {
      if (!cell.arr) continue
      const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/i.exec(cell.arr.replace(/\$/g, ''))
      if (!m) continue
      const rect = normRect({
        r1: rr,
        c1: cc,
        r2: m[4] ? Number(m[4]) - 1 : rr,
        c2: m[3] ? colIndex(m[3]) : cc
      })
      if (r >= rect.r1 && r <= rect.r2 && c >= rect.c1 && c <= rect.c2) return rect
    }
  }
  return null
}

function colIndex(name: string): number {
  let n = 0
  for (const ch of name.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/**
 * Escribe lo que el usuario teclea en una celda: fórmulas en español («=SUMA(A1;A2)»), números con
 * coma decimal, porcentajes, euros, fechas, horas, VERDADERO/FALSO o texto.
 */
export function setInput(tx: Tx, sid: number, r: number, c: number, raw: string) {
  const sh = tx.sheet(sid)
  const prev = getCell(sh, r, c)
  const arr = arrayAt(sh, r, c)
  if (arr && !(arr.r1 === r && arr.c1 === c && arr.r2 === r && arr.c2 === c)) throw new EditError('No se puede cambiar una parte de una fórmula matricial.')
  const base: Cell = { v: null }
  if (prev?.s) base.s = prev.s
  if (prev?.link) base.link = prev.link
  if (prev?.note) base.note = prev.note
  const fmt = prev?.s?.fmt ?? sh.colStyles.get(c)?.fmt
  if (raw.startsWith('=') && raw.length > 1 && !isTextFormat(fmt)) {
    let f: string
    try {
      f = esToEn(closeParens(raw.slice(1)))
    } catch (e) {
      throw new EditError(e instanceof FormulaSyntaxError ? `Hay un error en la fórmula: ${e.message}` : 'Hay un error en la fórmula.')
    }
    const cell: Cell = { ...base, f }
    if (!fmt || fmt === 'General') {
      const auto = formulaFormat(tx.wb, sh, f)
      if (auto) cell.s = patchStyle(base.s, { fmt: auto })
    }
    tx.set(sid, r, c, cell)
    return
  }
  if (isTextFormat(fmt)) {
    tx.set(sid, r, c, { ...base, v: raw === '' ? null : raw })
    return
  }
  const parsed = parseInput(raw)
  const cell: Cell = { ...base, v: parsed.value }
  if (parsed.numFmt && (!fmt || fmt === 'General')) cell.s = patchStyle(base.s, { fmt: parsed.numFmt })
  tx.set(sid, r, c, cell)
}

/** Funciones que siempre devuelven una fecha o una hora, con el formato que les da Excel. */
const DATE_FUNCTIONS: Record<string, string> = {
  TODAY: 'dd/mm/yyyy',
  DATE: 'dd/mm/yyyy',
  EDATE: 'dd/mm/yyyy',
  EOMONTH: 'dd/mm/yyyy',
  WORKDAY: 'dd/mm/yyyy',
  DATEVALUE: 'dd/mm/yyyy',
  NOW: 'dd/mm/yyyy h:mm',
  TIME: 'h:mm',
  TIMEVALUE: 'h:mm'
}

/** Funciones cuyo resultado tiene las mismas unidades que sus datos (SUMA de euros da euros). */
const SAME_UNITS = new Set(['SUM', 'AVERAGE', 'MIN', 'MAX', 'ROUND', 'ROUNDUP', 'ROUNDDOWN', 'TRUNC', 'ABS', 'SUMIF', 'SUMIFS', 'AVERAGEIF', 'AVERAGEIFS', 'MAXIFS', 'MINIFS', 'SUBTOTAL', 'MEDIAN', 'LARGE', 'SMALL', 'MROUND', 'CEILING', 'FLOOR', 'CEILING.MATH', 'FLOOR.MATH'])

/** Argumentos de una función que llevan las unidades del resultado. */
function unitArgs(n: Extract<Node, { t: 'fn' }>): Node[] {
  // SUMAR.SI(rango; criterio; rango_suma): las del rango que se suma.
  if (n.name === 'SUMIF' || n.name === 'AVERAGEIF') return [n.args[2] ?? n.args[0]!]
  if (n.name === 'SUMIFS' || n.name === 'AVERAGEIFS' || n.name === 'MAXIFS' || n.name === 'MINIFS') return n.args.slice(0, 1)
  if (n.name === 'SUBTOTAL') return n.args.slice(1)
  if (n.name === 'LARGE' || n.name === 'SMALL') return n.args.slice(0, 1)
  return n.args
}

/**
 * Formato que Excel da a una fórmula recién escrita en una celda sin formato: fecha para HOY(),
 * FECHA()…; y el de la primera celda con formato a la que se refiere una operación o una suma
 * (=A1+30 con A1 fecha da fecha; =SUMA(B2:B9) con euros da euros). undefined si no hay.
 */
export function formulaFormat(wb: Workbook, host: Sheet, f: string): string | undefined {
  let node: Node
  try {
    node = parseEn(f)
  } catch {
    return undefined
  }
  while (node.t === 'paren' || (node.t === 'un' && node.op !== '%')) node = node.x
  if (node.t === 'fn') {
    const d = DATE_FUNCTIONS[node.name]
    if (d) return d
    if (!SAME_UNITS.has(node.name)) return undefined
  } else if (!(node.t === 'cell' || node.t === 'range' || (node.t === 'bin' && '+-*/'.includes(node.op)))) return undefined
  // Primera referencia (de izquierda a derecha) cuya celda tiene un formato de número.
  let found: string | undefined
  const visit = (n: Node) => {
    if (found) return
    switch (n.t) {
      case 'cell':
      case 'range': {
        const sh = n.sheet ? sheetByName(wb, n.sheet) : host
        if (!sh) return
        const r1 = n.t === 'cell' ? n.r : n.r1
        const c1 = n.t === 'cell' ? n.c : n.c1
        const r2 = n.t === 'cell' ? n.r : Math.min(n.r2, n.r1 + 50)
        const c2 = n.t === 'cell' ? n.c : Math.min(n.c2, n.c1 + 50)
        for (let r = r1; r <= r2 && !found; r++)
          for (let c = c1; c <= c2 && !found; c++) {
            const fmt = getCell(sh, r, c)?.s?.fmt
            if (fmt && fmt !== 'General' && !isTextFormat(fmt)) found = fmt
          }
        return
      }
      case 'paren':
      case 'un':
        visit(n.x)
        return
      case 'bin':
        if ('+-*/'.includes(n.op)) {
          visit(n.a)
          visit(n.b)
        }
        return
      case 'fn':
        if (SAME_UNITS.has(n.name)) for (const a of unitArgs(n)) visit(a)
        return
    }
  }
  visit(node)
  return found
}

/** Como Excel: cierra los paréntesis que el usuario dejó abiertos al final de la fórmula. */
export function closeParens(src: string): string {
  let depth = 0
  let inStr = false
  for (const ch of src) {
    if (ch === '"') inStr = !inStr
    else if (!inStr && ch === '(') depth++
    else if (!inStr && ch === ')') depth--
  }
  return depth > 0 && !inStr ? src + ')'.repeat(depth) : src
}

/** Mismo contenido en todas las celdas de un área (Ctrl Intro). Las fórmulas se desplazan. */
export function setInputRange(tx: Tx, sid: number, rect: Rect, raw: string) {
  const sh = tx.sheet(sid)
  const area = clampToUsed(sh, rect)
  setInput(tx, sid, area.r1, area.c1, raw)
  const first = getCell(sh, area.r1, area.c1)
  for (let r = area.r1; r <= area.r2; r++)
    for (let c = area.c1; c <= area.c2; c++) {
      if (r === area.r1 && c === area.c1) continue
      const prev = getCell(sh, r, c)
      if (first?.f) tx.set(sid, r, c, { v: null, f: shiftFormula(first.f, r - area.r1, c - area.c1), s: prev?.s, link: prev?.link, note: prev?.note })
      else setInput(tx, sid, r, c, raw)
    }
}

export type ClearWhat = 'contents' | 'formats' | 'all' | 'notes' | 'links'

export function clearRange(tx: Tx, sid: number, rects: Rect[], what: ClearWhat) {
  const sh = tx.sheet(sid)
  for (const rect of rects) {
    for (const { r, c, cell } of cellsIn(sh, rect)) {
      if (cell.arr === undefined && arrayAt(sh, r, c) && what !== 'formats' && what !== 'notes') {
        const a = arrayAt(sh, r, c)!
        if (a.r1 < rect.r1 || a.c1 < rect.c1 || a.r2 > rect.r2 || a.c2 > rect.c2) throw new EditError('No se puede borrar una parte de una fórmula matricial.')
      }
      let next: Cell | undefined
      switch (what) {
        case 'contents':
          next = { v: null, s: cell.s, note: cell.note, link: cell.link }
          break
        case 'formats':
          next = { ...cloneCell(cell)!, s: undefined }
          break
        case 'notes':
          next = { ...cloneCell(cell)!, note: undefined }
          break
        case 'links':
          next = { ...cloneCell(cell)!, link: undefined }
          break
        case 'all':
          next = undefined
      }
      tx.set(sid, r, c, next)
    }
    if (what === 'formats' || what === 'all') {
      if (rect.r1 === 0 && rect.r2 >= FULL_ROWS) {
        const meta = tx.meta(sid)
        for (let c = rect.c1; c <= Math.min(rect.c2, FULL_COLS); c++) meta.colStyles.delete(c)
      }
      // Quitar el formato condicional que quede dentro del área.
      if (what === 'all') {
        const meta = tx.meta(sid)
        meta.cf = meta.cf
          .map((cf) => ({ ...cf, ranges: cf.ranges.flatMap((r) => subtractRect(r, rect)) }))
          .filter((cf) => cf.ranges.length)
      }
    }
  }
}

/** Resta un rectángulo de otro (devuelve hasta cuatro piezas). */
export function subtractRect(a: Rect, b: Rect): Rect[] {
  const i = rectIntersection(a, b)
  if (!i) return [a]
  const out: Rect[] = []
  if (a.r1 < i.r1) out.push({ r1: a.r1, c1: a.c1, r2: i.r1 - 1, c2: a.c2 })
  if (i.r2 < a.r2) out.push({ r1: i.r2 + 1, c1: a.c1, r2: a.r2, c2: a.c2 })
  if (a.c1 < i.c1) out.push({ r1: i.r1, c1: a.c1, r2: i.r2, c2: i.c1 - 1 })
  if (i.c2 < a.c2) out.push({ r1: i.r1, c1: i.c2 + 1, r2: i.r2, c2: a.c2 })
  return out
}

/* ── Formato ───────────────────────────────────────────────────────────── */

/** Aplica un cambio de formato a las áreas (las columnas enteras guardan el formato de columna). */
export function styleRange(tx: Tx, sid: number, rects: Rect[], patch: StylePatch | ((s: Style | undefined, r: number, c: number) => Style | undefined)) {
  const sh = tx.sheet(sid)
  const apply = (s: Style | undefined, r: number, c: number) => (typeof patch === 'function' ? patch(s, r, c) : patchStyle(s, patch))
  for (const rect of rects) {
    const wholeCols = rect.r1 === 0 && rect.r2 >= FULL_ROWS
    const wholeRows = rect.c1 === 0 && rect.c2 >= FULL_COLS
    if (wholeCols && !wholeRows) {
      const meta = tx.meta(sid)
      for (let c = rect.c1; c <= rect.c2; c++) {
        const s = apply(meta.colStyles.get(c), -1, c)
        if (s) meta.colStyles.set(c, s)
        else meta.colStyles.delete(c)
      }
    }
    const area = clampToUsed(sh, rect)
    const big = (area.r2 - area.r1 + 1) * (area.c2 - area.c1 + 1) > 200_000
    if (big || wholeCols) {
      for (const { r, c, cell } of cellsIn(sh, area)) tx.set(sid, r, c, { ...cloneCell(cell)!, s: apply(cell.s, r, c) })
      continue
    }
    for (let r = area.r1; r <= area.r2; r++)
      for (let c = area.c1; c <= area.c2; c++) {
        const cell = getCell(sh, r, c)
        const base = cell?.s ?? sh.colStyles.get(c)
        const s = apply(base, r, c)
        if (cell) tx.set(sid, r, c, { ...cloneCell(cell)!, s })
        else if (s) tx.set(sid, r, c, { v: null, s })
      }
  }
}

export type BorderPreset = 'all' | 'outside' | 'inside' | 'top' | 'bottom' | 'left' | 'right' | 'none' | 'thickOutside' | 'bottomDouble'

export function setBorders(tx: Tx, sid: number, rects: Rect[], preset: BorderPreset, color?: string) {
  const sh = tx.sheet(sid)
  for (const raw of rects) {
    const rect = clampToUsed(sh, raw)
    const line = (style: BorderSide['style']): BorderSide => (color ? { style, color } : { style })
    styleRange(tx, sid, [rect], (s, r, c) => {
      const b = { ...(s?.border ?? {}) }
      const top = r === rect.r1
      const bottom = r === rect.r2
      const left = c === rect.c1
      const right = c === rect.c2
      switch (preset) {
        case 'none':
          return intern({ ...(s ?? {}), border: undefined })
        case 'all':
          b.t = b.b = b.l = b.r = line('thin')
          break
        case 'outside':
        case 'thickOutside': {
          const st = preset === 'thickOutside' ? 'medium' : 'thin'
          if (top) b.t = line(st)
          if (bottom) b.b = line(st)
          if (left) b.l = line(st)
          if (right) b.r = line(st)
          break
        }
        case 'inside':
          if (!bottom) b.b = line('thin')
          if (!right) b.r = line('thin')
          if (!top) b.t = line('thin')
          if (!left) b.l = line('thin')
          break
        case 'top':
          if (top) b.t = line('thin')
          break
        case 'bottom':
          if (bottom) b.b = line('thin')
          break
        case 'bottomDouble':
          if (bottom) b.b = line('double')
          break
        case 'left':
          if (left) b.l = line('thin')
          break
        case 'right':
          if (right) b.r = line('thin')
          break
      }
      return intern({ ...(s ?? {}), border: b })
    })
  }
}

/** Sube o baja los decimales del formato de número de las celdas. */
export function changeDecimals(tx: Tx, sid: number, rects: Rect[], delta: 1 | -1) {
  const sh = tx.sheet(sid)
  styleRange(tx, sid, rects, (s, r, c) => {
    const v = r >= 0 ? getCell(sh, r, c)?.v : null
    let fmt = s?.fmt ?? 'General'
    if (fmt === 'General') {
      if (typeof v !== 'number') return s
      const dec = (String(v).split('.')[1] ?? '').length
      fmt = dec ? `0.${'0'.repeat(Math.min(dec, 10))}` : '0'
    }
    const next = fmt.replace(/(0+)(\.0*)?(?=[^0.]|$)/, (_m, int: string, frac?: string) => {
      const n = Math.max(0, (frac ? frac.length - 1 : 0) + delta)
      return n ? `${int}.${'0'.repeat(n)}` : int
    })
    return patchStyle(s, { fmt: next })
  })
}

/* ── Combinar ──────────────────────────────────────────────────────────── */

export function mergeCells(tx: Tx, sid: number, rect: Rect, mode: 'merge' | 'center' | 'across' = 'center') {
  const sh = tx.meta(sid)
  if (rect.r1 === rect.r2 && rect.c1 === rect.c2) return
  if ((rect.r2 - rect.r1 + 1) * (rect.c2 - rect.c1 + 1) > 1_000_000) throw new EditError('El área es demasiado grande para combinarla.')
  const pieces = mode === 'across' ? Array.from({ length: rect.r2 - rect.r1 + 1 }, (_, i) => ({ r1: rect.r1 + i, c1: rect.c1, r2: rect.r1 + i, c2: rect.c2 })) : [rect]
  for (const p of pieces) {
    if (sh.tables.some((t) => rectsIntersect(t.rect, p))) throw new EditError('No se pueden combinar celdas dentro de una tabla.')
    // Quitar combinaciones que se solapen.
    sh.merges = sh.merges.filter((m) => !rectsIntersect(m, p))
    // Se conserva solo el valor de arriba a la izquierda (como Excel).
    let keep: Cell | undefined
    for (const { r, c, cell } of cellsIn(sh, p).sort((a, b) => a.r - b.r || a.c - b.c)) {
      if (!keep && (cell.v !== null || cell.f !== undefined)) keep = cell
      if (r !== p.r1 || c !== p.c1) tx.set(sid, r, c, cell.s ? { v: null, s: cell.s } : undefined)
    }
    const tl = getCell(sh, p.r1, p.c1)
    const content = keep ?? tl
    let s = tl?.s
    if (mode === 'center' || mode === 'across') s = patchStyle(s, { h: 'center' })
    if (content || s) tx.set(sid, p.r1, p.c1, { ...(cloneCell(content) ?? { v: null }), s })
    sh.merges.push(p)
  }
}

export function unmergeCells(tx: Tx, sid: number, rect: Rect) {
  const sh = tx.meta(sid)
  sh.merges = sh.merges.filter((m) => !rectsIntersect(m, rect))
}

/* ── Reescribir referencias en todo el libro ───────────────────────────── */

/** Aplica `fn` a todas las fórmulas del libro (celdas, formato condicional, validación, gráficos, nombres). */
export function rewriteFormulas(tx: Tx, fn: (f: string, host: Sheet) => string) {
  const wb = tx.wb
  for (const sh of wb.sheets) {
    for (const [r, row] of sh.rows)
      for (const [c, cell] of row) {
        if (cell.f === undefined) continue
        const nf = fn(cell.f, sh)
        if (nf !== cell.f) tx.set(sh.id, r, c, { ...cloneCell(cell)!, f: nf })
      }
    const cfChanged = sh.cf.some((cf) => cfFormulas(cf).some((f) => fn(f, sh) !== f))
    const dvChanged = sh.validations.some((v) => [v.f1, v.f2].some((f) => f !== undefined && fn(f, sh) !== f))
    const chChanged = sh.charts.some((ch) => ch.series.some((s) => [s.nameRef, s.cat, s.val].some((f) => f !== undefined && fn(f, sh) !== f)))
    if (cfChanged || dvChanged || chChanged) {
      const meta = tx.meta(sh.id)
      meta.cf = meta.cf.map((cf) => mapCfFormulas(cf, (f) => fn(f, sh)))
      meta.validations = meta.validations.map((v) => ({ ...v, f1: v.f1 !== undefined ? fn(v.f1, sh) : undefined, f2: v.f2 !== undefined ? fn(v.f2, sh) : undefined }))
      meta.charts = meta.charts.map((ch) => ({
        ...ch,
        series: ch.series.map((s) => ({
          ...s,
          nameRef: s.nameRef !== undefined ? fn(s.nameRef, sh) : undefined,
          cat: s.cat !== undefined ? fn(s.cat, sh) : undefined,
          val: fn(s.val, sh)
        }))
      }))
    }
  }
  const host = (n: DefinedName) => (n.scope !== undefined ? sheetById(wb, n.scope) : undefined) ?? wb.sheets[0]!
  if (wb.names.some((n) => fn(n.ref, host(n)) !== n.ref)) {
    tx.shape()
    wb.names = wb.names.map((n) => ({ ...n, ref: fn(n.ref, host(n)) }))
  }
}

function cfFormulas(cf: CondFormat): string[] {
  const r = cf.rule
  if (r.type === 'cellIs') return [r.f1, ...(r.f2 !== undefined ? [r.f2] : [])]
  if (r.type === 'expression') return [r.f]
  return []
}

function mapCfFormulas(cf: CondFormat, fn: (f: string) => string): CondFormat {
  const r = cf.rule
  if (r.type === 'cellIs') return { ...cf, rule: { ...r, f1: fn(r.f1), f2: r.f2 !== undefined ? fn(r.f2) : undefined } }
  if (r.type === 'expression') return { ...cf, rule: { ...r, f: fn(r.f) } }
  return cf
}

/* ── Insertar y eliminar filas y columnas ──────────────────────────────── */

export function shiftRect(rect: Rect, axis: 'row' | 'col', at: number, count: number): Rect | null {
  const max = axis === 'row' ? FULL_ROWS : FULL_COLS
  const [a, b] = axis === 'row' ? [rect.r1, rect.r2] : [rect.c1, rect.c2]
  let na: number
  let nb: number
  if (count > 0) {
    na = a >= at ? a + count : a
    nb = b >= at || b >= max ? b + count : b
    if (b >= max) nb = max
    if (na > max) return null
    nb = Math.min(nb, max)
  } else {
    const end = at - count - 1
    if (a >= at && b <= end) return null
    na = a < at ? a : a <= end ? at : a + count
    nb = b >= max ? max : b < at ? b : b <= end ? at - 1 : b + count
    if (nb < na) return null
  }
  return axis === 'row' ? { ...rect, r1: na, r2: nb } : { ...rect, c1: na, c2: nb }
}

function shiftIndexMap<T>(map: Map<number, T>, at: number, count: number): Map<number, T> {
  const out = new Map<number, T>()
  for (const [k, v] of map) {
    if (k < at) out.set(k, v)
    else if (count > 0) out.set(k + count, v)
    else if (k >= at - count) out.set(k + count, v)
  }
  return out
}

function shiftIndexSet(set: Set<number>, at: number, count: number): Set<number> {
  return new Set(shiftIndexMap(new Map([...set].map((k) => [k, true])), at, count).keys())
}

function structural(tx: Tx, sid: number, axis: 'row' | 'col', at: number, count: number) {
  const sh = tx.meta(sid)
  tx.structural()
  const max = axis === 'row' ? MAX_ROWS : MAX_COLS
  if (count < 0) {
    const end = at - count - 1
    // Tablas: no se puede borrar solo la fila de encabezado.
    for (const t of sh.tables) {
      if (axis === 'row' && t.headerRow && t.rect.r1 >= at && t.rect.r1 <= end && t.rect.r2 > end)
        throw new EditError(`No se puede eliminar la fila de encabezado de la tabla «${t.name}» sin eliminar la tabla entera.`)
    }
  } else {
    // Celdas que quedarían fuera de la hoja.
    for (const [r, row] of sh.rows)
      for (const c of row.keys()) {
        const idx = axis === 'row' ? r : c
        if (idx + count >= max && (row.get(c)!.v !== null || row.get(c)!.f !== undefined))
          throw new EditError('No hay sitio: hay datos al final de la hoja que quedarían fuera.')
      }
  }
  const ch: StructuralChange = { sheet: sh.name, axis, at, count }
  rewriteFormulas(tx, (f, host) => adjustFormula(f, host.name, ch))

  // Mover celdas de la hoja.
  const moves: { r: number; c: number; cell: Cell }[] = []
  for (const [r, row] of sh.rows)
    for (const [c, cell] of row) {
      const idx = axis === 'row' ? r : c
      if (idx >= at) moves.push({ r, c, cell })
    }
  for (const m of moves) tx.set(sid, m.r, m.c, undefined)
  for (const m of moves) {
    const idx = axis === 'row' ? m.r : m.c
    if (count < 0 && idx <= at - count - 1) continue
    const ni = idx + count
    if (ni < 0 || ni >= max) continue
    if (axis === 'row') tx.set(sid, ni, m.c, m.cell)
    else tx.set(sid, m.r, ni, m.cell)
  }

  // Propiedades de la hoja.
  if (axis === 'row') {
    sh.rowHeights = shiftIndexMap(sh.rowHeights, at, count)
    sh.hiddenRows = shiftIndexSet(sh.hiddenRows, at, count)
    sh.filteredRows = shiftIndexSet(sh.filteredRows, at, count)
  } else {
    sh.colWidths = shiftIndexMap(sh.colWidths, at, count)
    sh.hiddenCols = shiftIndexSet(sh.hiddenCols, at, count)
    sh.colStyles = shiftIndexMap(sh.colStyles, at, count)
  }
  const sr = (r: Rect) => shiftRect(r, axis, at, count)
  sh.merges = sh.merges.map(sr).filter((m): m is Rect => !!m && (m.r1 !== m.r2 || m.c1 !== m.c2))
  sh.cf = sh.cf.map((cf) => ({ ...cf, ranges: cf.ranges.map(sr).filter((x): x is Rect => !!x) })).filter((cf) => cf.ranges.length)
  sh.validations = sh.validations.map((v) => ({ ...v, ranges: v.ranges.map(sr).filter((x): x is Rect => !!x) })).filter((v) => v.ranges.length)
  if (sh.autoFilter) {
    const old = sh.autoFilter
    const rect = sr(old.rect)
    if (rect) {
      const columns =
        axis === 'col'
          ? old.columns
              .map((fc) => ({ abs: fc.col + old.rect.c1, fc }))
              .filter(({ abs }) => count > 0 || abs < at || abs > at - count - 1)
              .map(({ abs, fc }) => ({ ...fc, col: shiftColumnIndex(abs, at, count) - rect.c1 }))
          : old.columns
      sh.autoFilter = { rect, columns }
    } else sh.autoFilter = undefined
  }
  sh.tables = sh.tables.flatMap((t) => {
    const rect = sr(t.rect)
    if (!rect) return []
    if (axis === 'col') {
      const cols = [...t.columns]
      if (count > 0 && at > t.rect.c1 && at <= t.rect.c2) {
        const pos = at - t.rect.c1
        const names = Array.from({ length: count }, (_, i) => uniqueColumnName(cols, `Columna${cols.length + i + 1}`))
        cols.splice(pos, 0, ...names)
      } else if (count < 0) {
        const from = Math.max(at, t.rect.c1) - t.rect.c1
        const to = Math.min(at - count - 1, t.rect.c2) - t.rect.c1
        if (to >= from) cols.splice(from, to - from + 1)
      }
      return [{ ...t, rect, columns: cols }]
    }
    return [{ ...t, rect }]
  })
  sh.charts = sh.charts.map((chart) => {
    const idx = axis === 'row' ? chart.anchor.r : chart.anchor.c
    const ni = count > 0 ? (idx >= at ? idx + count : idx) : idx < at ? idx : idx <= at - count - 1 ? at : idx + count
    return { ...chart, anchor: axis === 'row' ? { ...chart.anchor, r: Math.max(0, ni) } : { ...chart.anchor, c: Math.max(0, ni) } }
  })
  if (sh.page.printArea) sh.page = { ...sh.page, printArea: sr(sh.page.printArea) ?? undefined }
  if (axis === 'row' && sh.page.titleRows) {
    const t = sr({ r1: sh.page.titleRows.r1, c1: 0, r2: sh.page.titleRows.r2, c2: 0 })
    sh.page = { ...sh.page, titleRows: t ? { r1: t.r1, r2: t.r2 } : undefined }
  }
}

function shiftColumnIndex(i: number, at: number, count: number) {
  return i >= at ? i + count : i
}

function uniqueColumnName(existing: string[], base: string) {
  let name = base
  let n = 2
  while (existing.some((e) => e.toLowerCase() === name.toLowerCase())) name = `${base}${n++}`
  return name
}

export const insertRows = (tx: Tx, sid: number, at: number, count = 1) => structural(tx, sid, 'row', at, count)
export const deleteRows = (tx: Tx, sid: number, at: number, count = 1) => structural(tx, sid, 'row', at, -count)
export const insertCols = (tx: Tx, sid: number, at: number, count = 1) => structural(tx, sid, 'col', at, count)
export const deleteCols = (tx: Tx, sid: number, at: number, count = 1) => structural(tx, sid, 'col', at, -count)

/** Inserta celdas desplazando hacia abajo o a la derecha (solo dentro del área). */
export function insertCells(tx: Tx, sid: number, rect: Rect, shift: 'down' | 'right') {
  moveBlock(tx, sid, shift === 'down' ? { r1: rect.r1, c1: rect.c1, r2: FULL_ROWS - (rect.r2 - rect.r1 + 1), c2: rect.c2 } : { r1: rect.r1, c1: rect.c1, r2: rect.r2, c2: FULL_COLS - (rect.c2 - rect.c1 + 1) }, shift === 'down' ? rect.r2 - rect.r1 + 1 : 0, shift === 'right' ? rect.c2 - rect.c1 + 1 : 0)
}

export function deleteCells(tx: Tx, sid: number, rect: Rect, shift: 'up' | 'left') {
  const sh = tx.sheet(sid)
  clearRange(tx, sid, [rect], 'all')
  const block = shift === 'up' ? { r1: rect.r2 + 1, c1: rect.c1, r2: FULL_ROWS, c2: rect.c2 } : { r1: rect.r1, c1: rect.c2 + 1, r2: rect.r2, c2: FULL_COLS }
  if (!cellsIn(sh, block).length) return
  moveBlock(tx, sid, block, shift === 'up' ? -(rect.r2 - rect.r1 + 1) : 0, shift === 'left' ? -(rect.c2 - rect.c1 + 1) : 0)
}

/** Mueve un bloque de celdas (con sus referencias) dentro de la hoja. */
function moveBlock(tx: Tx, sid: number, block: Rect, dr: number, dc: number) {
  const sh = tx.sheet(sid)
  const cells = cellsIn(sh, block)
  if (!cells.length) return
  tx.structural()
  const src = { sheet: sh.name, ...block }
  rewriteFormulas(tx, (f, host) => transformFormula(f, (n) => moveRefsNode(n, host.name, src, { sheet: sh.name, r: block.r1 + dr, c: block.c1 + dc })))
  const moved = cellsIn(sh, block)
  for (const m of moved) tx.set(sid, m.r, m.c, undefined)
  for (const m of moved) {
    const r = m.r + dr
    const c = m.c + dc
    if (r >= 0 && c >= 0 && r < MAX_ROWS && c < MAX_COLS) tx.set(sid, r, c, m.cell)
  }
}

/* ── Ordenar ───────────────────────────────────────────────────────────── */

export interface SortKey {
  /** Columna absoluta. */
  col: number
  desc: boolean
}

const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true })

/** Compara como Excel: números < texto < lógicos < errores; vacías siempre al final. */
export function compareForSort(a: Scalar, b: Scalar, desc: boolean): number {
  const ea = a === null || a === ''
  const eb = b === null || b === ''
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1
  const ra = isError(a) ? 4 : typeRank(a)
  const rb = isError(b) ? 4 : typeRank(b)
  let d: number
  if (ra !== rb) d = ra - rb
  else if (typeof a === 'number' && typeof b === 'number') d = a - b
  else if (typeof a === 'string' && typeof b === 'string') d = collator.compare(a, b)
  else if (typeof a === 'boolean' && typeof b === 'boolean') d = Number(a) - Number(b)
  else d = 0
  return desc ? -d : d
}

export function sortRange(tx: Tx, sid: number, rect: Rect, keys: SortKey[], header: boolean) {
  const sh = tx.sheet(sid)
  const area = clampToUsed(sh, rect)
  const r1 = header ? area.r1 + 1 : area.r1
  if (r1 >= area.r2 || !keys.length) return
  if (sh.merges.some((m) => rectsIntersect(m, { ...area, r1 }))) throw new EditError('No se puede ordenar un área con celdas combinadas.')
  const rows: { r: number; keys: Scalar[] }[] = []
  for (let r = r1; r <= area.r2; r++) rows.push({ r, keys: keys.map((k) => getCell(sh, r, k.col)?.v ?? null) })
  const sorted = [...rows].sort((a, b) => {
    for (let i = 0; i < keys.length; i++) {
      const d = compareForSort(a.keys[i]!, b.keys[i]!, keys[i]!.desc)
      if (d) return d
    }
    return a.r - b.r
  })
  if (sorted.every((x, i) => x.r === rows[i]!.r)) return
  const snapshot = new Map<number, Map<number, Cell | undefined>>()
  for (const { r } of rows) {
    const m = new Map<number, Cell | undefined>()
    for (let c = area.c1; c <= area.c2; c++) m.set(c, getCell(sh, r, c))
    snapshot.set(r, m)
  }
  sorted.forEach((src, i) => {
    const dst = r1 + i
    for (let c = area.c1; c <= area.c2; c++) {
      const cell = snapshot.get(src.r)!.get(c)
      if (!cell) tx.set(sid, dst, c, undefined)
      else tx.set(sid, dst, c, cell.f !== undefined && dst !== src.r ? { ...cloneCell(cell)!, f: shiftFormula(cell.f, dst - src.r, 0) } : cell)
    }
  })
}

/* ── Rellenar (controlador de relleno, Ctrl D, Ctrl R) ─────────────────── */

const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const DAYS_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
const LISTS: string[][] = [MONTHS_ES, MONTHS_SHORT, DAYS_ES, DAYS_SHORT]

function matchCase(sample: string, word: string) {
  if (sample === sample.toUpperCase()) return word.toUpperCase()
  if (sample[0] === sample[0]!.toUpperCase()) return word[0]!.toUpperCase() + word.slice(1)
  return word
}

/** Genera el valor n-ésimo (n ≥ número de fuentes) de una serie a partir de las celdas de origen. */
function seriesValue(src: (Cell | undefined)[], n: number, fmtOf: (cell: Cell | undefined) => string | undefined): Cell | undefined {
  const len = src.length
  const base = src[((n % len) + len) % len]
  const vals = src.map((c) => c?.v ?? null)
  const nums = vals.every((v) => typeof v === 'number') && src.every((c) => c?.f === undefined)
  if (nums && (len >= 2 || isDateFormat(fmtOf(src[0])))) {
    const first = vals[0] as number
    const last = vals[len - 1] as number
    const step = len >= 2 ? (last - first) / (len - 1) : 1
    return { ...cloneCell(src[len - 1])!, v: Math.round((first + step * n) * 1e10) / 1e10 }
  }
  if (base?.f !== undefined) return base
  // Texto con número final («Trimestre 1»).
  const strs = vals.every((v) => typeof v === 'string') ? (vals as string[]) : null
  if (strs) {
    const m = strs.map((s) => /^(.*?)(\d+)$/.exec(s))
    if (m.every((x) => x && x[1] === m[0]![1])) {
      const ns = m.map((x) => Number(x![2]))
      const step = len >= 2 ? (ns[len - 1]! - ns[0]!) / (len - 1) : 1
      if (Number.isInteger(step)) {
        // Con ceros a la izquierda se conservan las cifras («Producto 001» → «Producto 002»).
        const digits = m[0]![2]!
        const k = ns[0]! + step * n
        const num = digits.length > 1 && digits.startsWith('0') && k >= 0 ? String(k).padStart(digits.length, '0') : String(k)
        return { ...cloneCell(src[((n % len) + len) % len])!, v: `${m[0]![1]}${num}` }
      }
    }
    for (const list of LISTS) {
      const idx = strs.map((s) => list.indexOf(s.toLowerCase().replace(/\.$/, '')))
      if (idx.every((i) => i >= 0)) {
        const step = len >= 2 ? idx[1]! - idx[0]! : 1
        const k = (((idx[0]! + step * n) % list.length) + list.length) % list.length
        return { ...cloneCell(src[((n % len) + len) % len])!, v: matchCase(strs[0]!, list[k]!) }
      }
    }
  }
  return base
}

/**
 * Rellena `target` (que contiene a `source` y lo amplía en una dirección) continuando la serie:
 * números, fechas, días, meses, textos con número; las fórmulas se copian desplazadas.
 */
export function fillRange(tx: Tx, sid: number, source: Rect, target: Rect) {
  const sh = tx.sheet(sid)
  const vertical = target.r1 !== source.r1 || target.r2 !== source.r2
  const fmtOf = (cell: Cell | undefined) => cell?.s?.fmt
  if (vertical) {
    const len = source.r2 - source.r1 + 1
    const down = target.r2 > source.r2
    for (let c = source.c1; c <= source.c2; c++) {
      const src = Array.from({ length: len }, (_, i) => getCell(sh, source.r1 + i, c))
      const from = down ? source.r2 + 1 : target.r1
      const to = down ? target.r2 : source.r1 - 1
      for (let r = from; r <= to; r++) {
        if (sh.hiddenRows.has(r) || sh.filteredRows.has(r)) continue
        const n = r - source.r1
        const srcIdx = ((n % len) + len) % len
        let cell = seriesValue(src, n, fmtOf)
        if (cell?.f !== undefined) cell = { ...cloneCell(cell)!, f: shiftFormula(cell.f, r - (source.r1 + srcIdx), 0) }
        tx.set(sid, r, c, cell ? { ...cloneCell(cell)!, note: undefined } : undefined)
      }
    }
  } else {
    const len = source.c2 - source.c1 + 1
    const right = target.c2 > source.c2
    for (let r = source.r1; r <= source.r2; r++) {
      const src = Array.from({ length: len }, (_, i) => getCell(sh, r, source.c1 + i))
      const from = right ? source.c2 + 1 : target.c1
      const to = right ? target.c2 : source.c1 - 1
      for (let c = from; c <= to; c++) {
        if (sh.hiddenCols.has(c)) continue
        const n = c - source.c1
        const srcIdx = ((n % len) + len) % len
        let cell = seriesValue(src, n, fmtOf)
        if (cell?.f !== undefined) cell = { ...cloneCell(cell)!, f: shiftFormula(cell.f, 0, c - (source.c1 + srcIdx)) }
        tx.set(sid, r, c, cell ? { ...cloneCell(cell)!, note: undefined } : undefined)
      }
    }
  }
}

/* ── Copiar y pegar ────────────────────────────────────────────────────── */

export interface Clip {
  sid: number
  rect: Rect
  cells: (Cell | undefined)[][]
  /** Combinaciones relativas al origen. */
  merges: Rect[]
  cut: boolean
  /** Anchos de columna del origen (para «pegar anchos»). */
  widths: number[]
}

export function copyClip(wb: Workbook, sid: number, rect: Rect, cut = false): Clip {
  const sh = sheetById(wb, sid)
  if (!sh) throw new EditError('La hoja ya no existe.')
  const area = clampToUsed(sh, rect)
  if ((area.r2 - area.r1 + 1) * (area.c2 - area.c1 + 1) > 2_000_000) throw new EditError('El área es demasiado grande para copiarla.')
  const cells: (Cell | undefined)[][] = []
  for (let r = area.r1; r <= area.r2; r++) {
    const row: (Cell | undefined)[] = []
    for (let c = area.c1; c <= area.c2; c++) row.push(cloneCell(getCell(sh, r, c)))
    cells.push(row)
  }
  const merges = sh.merges
    .filter((m) => m.r1 >= area.r1 && m.r2 <= area.r2 && m.c1 >= area.c1 && m.c2 <= area.c2)
    .map((m) => ({ r1: m.r1 - area.r1, c1: m.c1 - area.c1, r2: m.r2 - area.r1, c2: m.c2 - area.c1 }))
  const widths = Array.from({ length: area.c2 - area.c1 + 1 }, (_, i) => sh.colWidths.get(area.c1 + i) ?? sh.defaultColWidth)
  return { sid, rect: area, cells, merges, cut, widths }
}

/** Texto (tabulaciones) y HTML para el portapapeles del sistema. */
export function clipToText(clip: Clip): { text: string; html: string } {
  const shown = (cell: Cell | undefined) => formatValue(cell?.v ?? null, cell?.s?.fmt).text
  const text = clip.cells.map((row) => row.map((c) => shown(c).replace(/[\t\n]/g, ' ')).join('\t')).join('\r\n')
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const html =
    '<table>' +
    clip.cells
      .map(
        (row) =>
          `<tr>${row
            .map((c) => {
              const st: string[] = []
              if (c?.s?.font?.b) st.push('font-weight:bold')
              if (c?.s?.font?.i) st.push('font-style:italic')
              if (c?.s?.font?.color) st.push(`color:${c.s.font.color}`)
              if (c?.s?.fill) st.push(`background:${c.s.fill}`)
              if (c?.s?.h) st.push(`text-align:${c.s.h}`)
              return `<td${st.length ? ` style="${st.join(';')}"` : ''}>${esc(shown(c))}</td>`
            })
            .join('')}</tr>`
      )
      .join('') +
    '</table>'
  return { text, html }
}

export type PasteMode = 'all' | 'values' | 'formats' | 'formulas' | 'transpose' | 'widths'

/**
 * Pega un recorte en (r, c). Si `target` es un múltiplo del tamaño del recorte, se repite.
 * Devuelve el área pegada.
 */
export function paste(tx: Tx, sid: number, at: { r: number; c: number }, clip: Clip, mode: PasteMode = 'all', target?: Rect): Rect {
  const sh = tx.sheet(sid)
  const transpose = mode === 'transpose'
  const h = transpose ? clip.cells[0]!.length : clip.cells.length
  const w = transpose ? clip.cells.length : clip.cells[0]!.length
  if (mode === 'widths') {
    const meta = tx.meta(sid)
    clip.widths.forEach((px, i) => meta.colWidths.set(at.c + i, px))
    return { r1: at.r, c1: at.c, r2: at.r, c2: at.c + clip.widths.length - 1 }
  }
  let reps = { r: 1, c: 1 }
  if (target && !clip.cut) {
    const th = target.r2 - target.r1 + 1
    const tw = target.c2 - target.c1 + 1
    if (th % h === 0 && tw % w === 0 && th * tw <= 1_000_000) reps = { r: th / h, c: tw / w }
  }
  const out: Rect = { r1: at.r, c1: at.c, r2: at.r + h * reps.r - 1, c2: at.c + w * reps.c - 1 }
  if (out.r2 >= MAX_ROWS || out.c2 >= MAX_COLS) throw new EditError('Lo que se pega no cabe en la hoja.')
  const blockingMerge = sh.merges.find((m) => rectsIntersect(m, out) && !(m.r1 >= out.r1 && m.r2 <= out.r2 && m.c1 >= out.c1 && m.c2 <= out.c2))
  if (blockingMerge) throw new EditError('No se puede pegar sobre una parte de unas celdas combinadas.')

  // Cortar y pegar: mover (las referencias al origen pasan al destino).
  if (clip.cut && mode === 'all') {
    const srcSheet = sheetById(tx.wb, clip.sid)
    if (!srcSheet) throw new EditError('La hoja de origen ya no existe.')
    tx.structural()
    const src = { sheet: srcSheet.name, ...clip.rect }
    rewriteFormulas(tx, (f, host) => transformFormula(f, (n) => moveRefsNode(n, host.name, src, { sheet: sh.name, r: at.r, c: at.c })))
    const current = copyClip(tx.wb, clip.sid, clip.rect)
    for (let r = clip.rect.r1; r <= clip.rect.r2; r++) for (let c = clip.rect.c1; c <= clip.rect.c2; c++) tx.set(clip.sid, r, c, undefined)
    if (current.merges.length || clip.merges.length) {
      const sm = tx.meta(clip.sid)
      sm.merges = sm.merges.filter((m) => !(m.r1 >= clip.rect.r1 && m.r2 <= clip.rect.r2 && m.c1 >= clip.rect.c1 && m.c2 <= clip.rect.c2))
    }
    current.cells.forEach((row, i) => row.forEach((cell, j) => tx.set(sid, at.r + i, at.c + j, cell)))
    if (current.merges.length) {
      const dm = tx.meta(sid)
      dm.merges = dm.merges.filter((m) => !rectsIntersect(m, out))
      for (const m of current.merges) dm.merges.push({ r1: m.r1 + at.r, c1: m.c1 + at.c, r2: m.r2 + at.r, c2: m.c2 + at.c })
    }
    return out
  }

  for (let rr = 0; rr < reps.r; rr++)
    for (let rc = 0; rc < reps.c; rc++)
      for (let i = 0; i < h; i++)
        for (let j = 0; j < w; j++) {
          const src = transpose ? clip.cells[j]![i] : clip.cells[i]![j]
          const r = at.r + rr * h + i
          const c = at.c + rc * w + j
          const prev = getCell(sh, r, c)
          const srcR = clip.rect.r1 + (transpose ? j : i)
          const srcC = clip.rect.c1 + (transpose ? i : j)
          const shifted = (cell: Cell | undefined): Cell | undefined =>
            cell?.f !== undefined ? { ...cloneCell(cell)!, f: shiftFormula(cell.f, r - srcR, c - srcC), arr: undefined } : cloneCell(cell)
          let next: Cell | undefined
          switch (mode) {
            case 'all':
            case 'transpose':
              next = shifted(src)
              break
            case 'values':
              next = src && (src.v !== null) ? { v: src.v, s: prev?.s } : prev?.s ? { v: null, s: prev.s } : undefined
              break
            case 'formulas': {
              const s = shifted(src)
              next = s ? { ...s, s: prev?.s } : prev?.s ? { v: null, s: prev.s } : undefined
              break
            }
            case 'formats':
              next = prev ? { ...cloneCell(prev)!, s: src?.s } : src?.s ? { v: null, s: src.s } : undefined
              break
          }
          tx.set(sid, r, c, next)
        }
  if ((mode === 'all' || mode === 'formats') && clip.merges.length) {
    const dm = tx.meta(sid)
    dm.merges = dm.merges.filter((m) => !rectsIntersect(m, out))
    for (let rr = 0; rr < reps.r; rr++)
      for (let rc = 0; rc < reps.c; rc++)
        for (const m of clip.merges) dm.merges.push({ r1: m.r1 + at.r + rr * h, c1: m.c1 + at.c + rc * w, r2: m.r2 + at.r + rr * h, c2: m.c2 + at.c + rc * w })
  }
  return out
}

/** Interpreta texto pegado de otra aplicación (tabulaciones o una tabla HTML). */
export function parseClipboardText(text: string): string[][] {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')
  return lines.map((l) => l.split('\t'))
}

export function pasteText(tx: Tx, sid: number, at: { r: number; c: number }, rows: string[][]): Rect {
  const h = rows.length
  const w = Math.max(1, ...rows.map((r) => r.length))
  if (at.r + h > MAX_ROWS || at.c + w > MAX_COLS) throw new EditError('Lo que se pega no cabe en la hoja.')
  rows.forEach((row, i) =>
    row.forEach((raw, j) => {
      if (raw === '' && !getCell(tx.sheet(sid), at.r + i, at.c + j)) return
      setInput(tx, sid, at.r + i, at.c + j, raw.trim() === '' ? '' : raw)
    })
  )
  return { r1: at.r, c1: at.c, r2: at.r + h - 1, c2: at.c + w - 1 }
}

/* ── Filas y columnas: tamaño, ocultar, inmovilizar ────────────────────── */

export function setColWidths(tx: Tx, sid: number, cols: number[], px: number | null) {
  const sh = tx.meta(sid)
  for (const c of cols) {
    if (px === null) sh.colWidths.delete(c)
    else sh.colWidths.set(c, Math.max(0, Math.min(2000, Math.round(px))))
    if (px === 0) {
      sh.colWidths.delete(c)
      sh.hiddenCols.add(c)
    }
  }
}

export function setRowHeights(tx: Tx, sid: number, rows: number[], px: number | null) {
  const sh = tx.meta(sid)
  for (const r of rows) {
    if (px === null) sh.rowHeights.delete(r)
    else sh.rowHeights.set(r, Math.max(0, Math.min(800, Math.round(px))))
    if (px === 0) {
      sh.rowHeights.delete(r)
      sh.hiddenRows.add(r)
    }
  }
}

export function setHidden(tx: Tx, sid: number, axis: 'row' | 'col', from: number, to: number, hidden: boolean) {
  const sh = tx.meta(sid)
  const set = axis === 'row' ? sh.hiddenRows : sh.hiddenCols
  if (to - from > 100_000 && hidden) throw new EditError('Demasiadas filas o columnas a la vez.')
  if (!hidden) {
    for (const i of [...set]) if (i >= from && i <= to) set.delete(i)
    return
  }
  for (let i = from; i <= to; i++) set.add(i)
}

export function setFreeze(tx: Tx, sid: number, rows: number, cols: number) {
  const sh = tx.meta(sid)
  sh.freeze = { rows: Math.max(0, Math.min(rows, 1000)), cols: Math.max(0, Math.min(cols, 200)) }
}

/* ── Hojas ─────────────────────────────────────────────────────────────── */

export function addSheet(tx: Tx, name?: string, at?: number): Sheet {
  const wb = tx.shape()
  const n = name ?? nextSheetName(wb)
  const err = validateSheetName(wb, n)
  if (err) throw new EditError(err)
  const sh = newSheet(wb.nextSheetId++, n.trim())
  const pos = at === undefined ? wb.sheets.length : Math.max(0, Math.min(at, wb.sheets.length))
  wb.sheets.splice(pos, 0, sh)
  wb.active = pos
  return sh
}

export function deleteSheet(tx: Tx, sid: number) {
  const wb = tx.shape()
  const visible = wb.sheets.filter((s) => s.state === 'visible')
  const sh = tx.sheet(sid)
  if (visible.length <= 1 && sh.state === 'visible') throw new EditError('Un libro debe tener al menos una hoja visible.')
  const idx = wb.sheets.indexOf(sh)
  wb.sheets.splice(idx, 1)
  rewriteFormulas(tx, (f) => transformFormula(f, (n) => dropSheetNode(n, sh.name)))
  wb.names = wb.names.filter((n) => n.scope !== sid)
  wb.active = Math.max(0, Math.min(idx, wb.sheets.length - 1))
  if (wb.sheets[wb.active]?.state !== 'visible') wb.active = wb.sheets.findIndex((s) => s.state === 'visible')
}

export function renameSheet(tx: Tx, sid: number, name: string) {
  const wb = tx.shape()
  const sh = tx.meta(sid)
  const n = name.trim()
  if (n === sh.name) return
  const err = validateSheetName(wb, n, sid)
  if (err) throw new EditError(err)
  const from = sh.name
  rewriteFormulas(tx, (f) => transformFormula(f, (node) => renameSheetNode(node, from, n)))
  sh.name = n
}

export function moveSheet(tx: Tx, sid: number, to: number) {
  const wb = tx.shape()
  const sh = tx.sheet(sid)
  const from = wb.sheets.indexOf(sh)
  wb.sheets.splice(from, 1)
  wb.sheets.splice(Math.max(0, Math.min(to, wb.sheets.length)), 0, sh)
  wb.active = wb.sheets.indexOf(sh)
}

export function duplicateSheet(tx: Tx, sid: number): Sheet {
  const wb = tx.shape()
  const src = tx.sheet(sid)
  let base = `${src.name} (2)`
  for (let i = 2; sheetByName(wb, base); i++) base = `${src.name.slice(0, 24)} (${i})`
  const sh = newSheet(wb.nextSheetId++, base.slice(0, 31))
  const meta = structuredClone({ ...src, rows: undefined })
  Object.assign(sh, meta, { id: sh.id, name: sh.name, rows: new Map(), state: 'visible' as const })
  // Las tablas necesitan nombres únicos en el libro.
  const tableNames = new Set(wb.sheets.flatMap((s) => s.tables.map((t) => t.name.toLowerCase())))
  sh.tables = sh.tables.map((t) => {
    let name = t.name
    for (let i = 2; tableNames.has(name.toLowerCase()); i++) name = `${t.name}${i}`
    tableNames.add(name.toLowerCase())
    return { ...t, name }
  })
  sh.charts = sh.charts.map((c, i) => ({
    ...c,
    id: `ch${sh.id}-${i + 1}`,
    series: c.series.map((s) => ({
      ...s,
      nameRef: s.nameRef ? transformFormula(s.nameRef, (n) => renameSheetNode(n, src.name, sh.name)) : undefined,
      cat: s.cat ? transformFormula(s.cat, (n) => renameSheetNode(n, src.name, sh.name)) : undefined,
      val: transformFormula(s.val, (n) => renameSheetNode(n, src.name, sh.name))
    }))
  }))
  wb.sheets.splice(wb.sheets.indexOf(src) + 1, 0, sh)
  for (const [r, row] of src.rows) for (const [c, cell] of row) tx.set(sh.id, r, c, cloneCell(cell))
  wb.active = wb.sheets.indexOf(sh)
  return sh
}

export function setSheetState(tx: Tx, sid: number, state: Sheet['state']) {
  const wb = tx.shape()
  const sh = tx.meta(sid)
  if (state !== 'visible' && wb.sheets.filter((s) => s.state === 'visible' && s.id !== sid).length === 0) throw new EditError('Un libro debe tener al menos una hoja visible.')
  sh.state = state
  if (state !== 'visible' && wb.sheets[wb.active]?.id === sid) wb.active = wb.sheets.findIndex((s) => s.state === 'visible')
}

export function setTabColor(tx: Tx, sid: number, color: string | undefined) {
  tx.meta(sid).tabColor = color
}

/* ── Nombres definidos ─────────────────────────────────────────────────── */

export function setDefinedName(tx: Tx, def: DefinedName, previous?: string) {
  const wb = tx.shape()
  const err = validateDefinedName(def.name)
  if (err) throw new EditError(err)
  if (wb.sheets.some((s) => s.tables.some((t) => t.name.toLowerCase() === def.name.toLowerCase()))) throw new EditError('Ya hay una tabla con ese nombre.')
  const clash = wb.names.find((n) => n.name.toLowerCase() === def.name.toLowerCase() && n.scope === def.scope && n.name.toLowerCase() !== previous?.toLowerCase())
  if (clash) throw new EditError(`Ya existe el nombre «${def.name}».`)
  let ref: string
  try {
    ref = def.ref.startsWith('=') ? esToEn(def.ref.slice(1)) : def.ref
  } catch {
    throw new EditError('La referencia del nombre no es válida.')
  }
  wb.names = wb.names.filter((n) => !(previous && n.name.toLowerCase() === previous.toLowerCase() && n.scope === def.scope))
  wb.names.push({ ...def, ref })
}

export function deleteDefinedName(tx: Tx, name: string, scope?: number) {
  const wb = tx.shape()
  wb.names = wb.names.filter((n) => !(n.name.toLowerCase() === name.toLowerCase() && n.scope === scope))
}

/* ── Formato condicional y validación ──────────────────────────────────── */

export function addCondFormat(tx: Tx, sid: number, cf: Omit<CondFormat, 'id'>) {
  const sh = tx.meta(sid)
  sh.cf = [...sh.cf, { ...cf, id: `cf${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` }]
}

export function removeCondFormat(tx: Tx, sid: number, id: string) {
  const sh = tx.meta(sid)
  sh.cf = sh.cf.filter((c) => c.id !== id)
}

export function clearCondFormats(tx: Tx, sid: number, rects: Rect[] | 'all') {
  const sh = tx.meta(sid)
  if (rects === 'all') {
    sh.cf = []
    return
  }
  sh.cf = sh.cf.map((cf) => ({ ...cf, ranges: cf.ranges.flatMap((r) => rects.reduce<Rect[]>((acc, x) => acc.flatMap((a) => subtractRect(a, x)), [r])) })).filter((cf) => cf.ranges.length)
}

export function setValidation(tx: Tx, sid: number, rects: Rect[], v: Omit<Validation, 'id' | 'ranges'> | null) {
  const sh = tx.meta(sid)
  sh.validations = sh.validations
    .map((x) => ({ ...x, ranges: x.ranges.flatMap((r) => rects.reduce<Rect[]>((acc, cut) => acc.flatMap((a) => subtractRect(a, cut)), [r])) }))
    .filter((x) => x.ranges.length)
  if (v) sh.validations.push({ ...v, ranges: rects, id: `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` })
}

/* ── Filtros ───────────────────────────────────────────────────────────── */

export function setAutoFilter(tx: Tx, sid: number, rect: Rect | null) {
  const sh = tx.meta(sid)
  if (rect && sh.tables.some((t) => rectsIntersect(t.rect, rect))) throw new EditError('Las tablas ya tienen su propio filtro: usa los botones de su encabezado.')
  sh.autoFilter = rect ? { rect, columns: [] } : undefined
  applyFilter(sh)
}

function shownText(cell: Cell | undefined): string {
  return formatValue(cell?.v ?? null, cell?.s?.fmt).text
}

function passes(cell: Cell | undefined, fc: FilterColumn): boolean {
  const text = shownText(cell)
  if (fc.values) {
    if (text === '') return !!fc.blanks
    if (!fc.values.includes(text)) return false
  }
  if (fc.custom && fc.custom.conds.length) {
    const v = cell?.v ?? null
    const test = (cond: NonNullable<FilterColumn['custom']>['conds'][number]) => {
      // El valor se escribe como en una celda: «1.234,5», «15 %», «01/03/2026»…
      const parsed = cond.val.trim() === '' ? null : parseInput(cond.val.trim()).value
      const num = typeof parsed === 'number' ? parsed : parsed === null ? NaN : Number(cond.val.replace(',', '.'))
      const both = typeof v === 'number' && Number.isFinite(num)
      const cmp = both ? (v as number) - num : collator.compare(text, cond.val)
      switch (cond.op) {
        case 'equal':
          return both ? cmp === 0 : wildcard(cond.val).test(text)
        case 'notEqual':
          return both ? cmp !== 0 : !wildcard(cond.val).test(text)
        case 'greaterThan':
          return cmp > 0
        case 'greaterThanOrEqual':
          return cmp >= 0
        case 'lessThan':
          return cmp < 0
        case 'lessThanOrEqual':
          return cmp <= 0
      }
    }
    const results = fc.custom.conds.map(test)
    if (!(fc.custom.and ? results.every(Boolean) : results.some(Boolean))) return false
  }
  return true
}

function wildcard(p: string): RegExp {
  const re = p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp(`^${re}$`, 'i')
}

/** Área con filtro (filtro automático o tabla) a la que pertenece una celda de encabezado. */
export interface FilterTarget {
  table?: string
  rect: Rect
  columns: FilterColumn[]
}

export function filterTargetAt(sh: Sheet, r: number, c: number): FilterTarget | null {
  const t = sh.tables.find((x) => x.showFilter && x.headerRow && x.rect.r1 === r && c >= x.rect.c1 && c <= x.rect.c2)
  if (t) return { table: t.name, rect: { ...t.rect, r2: t.totalsRow ? t.rect.r2 - 1 : t.rect.r2 }, columns: t.filter ?? [] }
  const af = sh.autoFilter
  if (af && af.rect.r1 === r && c >= af.rect.c1 && c <= af.rect.c2) return { rect: af.rect, columns: af.columns }
  return null
}

/** Recalcula qué filas ocultan el filtro automático y los filtros de las tablas. */
export function applyFilter(sh: Sheet) {
  sh.filteredRows = new Set()
  const targets: FilterTarget[] = []
  if (sh.autoFilter) targets.push({ rect: sh.autoFilter.rect, columns: sh.autoFilter.columns })
  for (const t of sh.tables) if (t.filter?.length) targets.push({ table: t.name, rect: { ...t.rect, r2: t.totalsRow ? t.rect.r2 - 1 : t.rect.r2 }, columns: t.filter })
  for (const tg of targets) {
    if (!tg.columns.length) continue
    for (let r = tg.rect.r1 + 1; r <= tg.rect.r2; r++) {
      for (const fc of tg.columns) {
        if (!passes(getCell(sh, r, tg.rect.c1 + fc.col), fc)) {
          sh.filteredRows.add(r)
          break
        }
      }
    }
  }
}

/** Cambia el filtro de una columna (absoluta) del área de filtro cuyo encabezado está en `headerRow`. */
export function setFilterColumn(tx: Tx, sid: number, col: number, fc: Omit<FilterColumn, 'col'> | null, headerRow?: number) {
  const sh = tx.meta(sid)
  const target = filterTargetAt(sh, headerRow ?? sh.autoFilter?.rect.r1 ?? -1, col)
  if (!target) return
  const rel = col - target.rect.c1
  const columns = target.columns.filter((x) => x.col !== rel)
  if (fc && (fc.values || fc.custom)) columns.push({ ...fc, col: rel })
  if (target.table) sh.tables = sh.tables.map((t) => (t.name === target.table ? { ...t, filter: columns } : t))
  else if (sh.autoFilter) sh.autoFilter = { ...sh.autoFilter, columns }
  applyFilter(sh)
}

/** Valores distintos (tal como se ven) de una columna de un área de filtro, para la lista de casillas. */
export function filterValues(sh: Sheet, col: number, rect?: Rect): { values: string[]; blanks: boolean } {
  const area = rect ?? sh.autoFilter?.rect
  if (!area) return { values: [], blanks: false }
  const set = new Set<string>()
  let blanks = false
  for (let r = area.r1 + 1; r <= area.r2; r++) {
    const t = shownText(getCell(sh, r, col))
    if (t === '') blanks = true
    else set.add(t)
  }
  return { values: [...set].sort((a, b) => collator.compare(a, b)), blanks }
}

/* ── Tablas ────────────────────────────────────────────────────────────── */

export const TABLE_STYLES = [
  { id: 'TableStyleMedium2', label: 'Azul', header: '#4472c4', band: '#d9e1f2', headerText: '#ffffff' },
  { id: 'TableStyleMedium3', label: 'Naranja', header: '#ed7d31', band: '#fce4d6', headerText: '#ffffff' },
  { id: 'TableStyleMedium4', label: 'Gris', header: '#a5a5a5', band: '#ededed', headerText: '#ffffff' },
  { id: 'TableStyleMedium5', label: 'Dorado', header: '#ffc000', band: '#fff2cc', headerText: '#ffffff' },
  { id: 'TableStyleMedium6', label: 'Azul claro', header: '#5b9bd5', band: '#ddebf7', headerText: '#ffffff' },
  { id: 'TableStyleMedium7', label: 'Verde', header: '#70ad47', band: '#e2efda', headerText: '#ffffff' },
  { id: 'TableStyleLight1', label: 'Sencillo', header: '#ffffff', band: '#f2f2f2', headerText: '#000000' }
] as const

export function tableStyleColors(id: string) {
  const known = TABLE_STYLES.find((s) => s.id === id)
  if (known) return known
  const m = /(Light|Medium|Dark)(\d+)/.exec(id)
  const n = m ? Number(m[2]) : 2
  return TABLE_STYLES[(n - 1) % 6]!
}

export function createTable(tx: Tx, sid: number, rect: Rect, hasHeader: boolean, style = 'TableStyleMedium2'): Table {
  const sh = tx.meta(sid)
  if (sh.tables.some((t) => rectsIntersect(t.rect, rect))) throw new EditError('El área se solapa con otra tabla.')
  if (sh.merges.some((m) => rectsIntersect(m, rect))) throw new EditError('Una tabla no puede contener celdas combinadas.')
  if (rect.r2 - rect.r1 > 100000) throw new EditError('El área es demasiado grande para una tabla.')
  let area = rect
  if (!hasHeader) {
    insertRows(tx, sid, rect.r1, 1)
    area = { ...rect, r2: rect.r2 + 1 }
  }
  const columns: string[] = []
  for (let c = area.c1; c <= area.c2; c++) {
    const v = getCell(sh, area.r1, c)?.v
    const base = v !== null && v !== undefined && !isError(v) && String(v).trim() ? String(v).trim() : `Columna${c - area.c1 + 1}`
    const name = uniqueColumnName(columns, base)
    columns.push(name)
    if (String(v ?? '') !== name) tx.set(sid, area.r1, c, { ...(cloneCell(getCell(sh, area.r1, c)) ?? { v: null }), v: name, f: undefined })
  }
  const names = new Set(tx.wb.sheets.flatMap((s) => s.tables.map((t) => t.name.toLowerCase())))
  let i = 1
  while (names.has(`tabla${i}`)) i++
  const table: Table = { name: `Tabla${i}`, rect: area, headerRow: true, totalsRow: false, columns, style, bandedRows: true, showFilter: true }
  sh.tables = [...sh.tables, table]
  tx.structural()
  return table
}

export function updateTable(tx: Tx, sid: number, name: string, patch: Partial<Pick<Table, 'style' | 'bandedRows' | 'bandedCols' | 'firstCol' | 'lastCol' | 'showFilter' | 'totalsRow' | 'name'>>) {
  const sh = tx.meta(sid)
  const t = sh.tables.find((x) => x.name === name)
  if (!t) return
  const next: Table = { ...t, ...patch }
  if (patch.name !== undefined && patch.name !== t.name) {
    const err = validateDefinedName(patch.name)
    if (err) throw new EditError(err)
    if (tx.wb.sheets.some((s) => s.tables.some((x) => x !== t && x.name.toLowerCase() === patch.name!.toLowerCase()))) throw new EditError('Ya hay una tabla con ese nombre.')
    if (tx.wb.names.some((n) => n.name.toLowerCase() === patch.name!.toLowerCase())) throw new EditError('Ya hay un nombre definido igual.')
    const from = t.name
    rewriteFormulas(tx, (f) => transformFormula(f, (n) => renameTableNode(n, from, patch.name!)))
  }
  if (patch.totalsRow !== undefined && patch.totalsRow !== t.totalsRow) {
    if (patch.totalsRow) {
      const row = t.rect.r2 + 1
      if (row >= MAX_ROWS) throw new EditError('No hay sitio para la fila de totales.')
      for (let c = t.rect.c1; c <= t.rect.c2; c++) if (getCell(sh, row, c)?.v !== undefined && getCell(sh, row, c)?.v !== null) throw new EditError('La fila de debajo de la tabla no está vacía.')
      next.rect = { ...t.rect, r2: row }
      tx.set(sid, row, t.rect.c1, { v: 'Total' })
      const last = t.rect.c2
      const colName = t.columns[last - t.rect.c1]!
      tx.set(sid, row, last, { v: null, f: `SUBTOTAL(109,${t.name}[${colName.replace(/([[\]#'])/g, "'$1")}])` })
    } else {
      for (let c = t.rect.c1; c <= t.rect.c2; c++) tx.set(sid, t.rect.r2, c, undefined)
      next.rect = { ...t.rect, r2: t.rect.r2 - 1 }
    }
  }
  sh.tables = sh.tables.map((x) => (x === t ? next : x))
  tx.structural()
}

export function removeTable(tx: Tx, sid: number, name: string) {
  const sh = tx.meta(sid)
  sh.tables = sh.tables.filter((t) => t.name !== name)
  applyFilter(sh)
  tx.structural()
}

/* ── Gráficos ──────────────────────────────────────────────────────────── */

export function addChart(tx: Tx, sid: number, chart: Omit<Chart, 'id'>): Chart {
  const sh = tx.meta(sid)
  const c: Chart = { ...chart, id: `ch${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}` }
  sh.charts = [...sh.charts, c]
  return c
}

export function updateChart(tx: Tx, sid: number, id: string, patch: Partial<Chart>) {
  const sh = tx.meta(sid)
  sh.charts = sh.charts.map((c) => (c.id === id ? { ...c, ...patch, id } : c))
}

export function removeChart(tx: Tx, sid: number, id: string) {
  const sh = tx.meta(sid)
  sh.charts = sh.charts.filter((c) => c.id !== id)
}

/** Series de un gráfico a partir de un área: primera fila/columna como nombres y categorías. */
export function chartFromRange(sh: Sheet, rect: Rect, type: Chart['type']): Omit<Chart, 'id' | 'anchor'> {
  const q = (name: string) => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`)
  const abs = (r1: number, c1: number, r2: number, c2: number) => `${q(sh.name)}!$${colToName(c1)}$${r1 + 1}${r1 === r2 && c1 === c2 ? '' : `:$${colToName(c2)}$${r2 + 1}`}`
  const textAt = (r: number, c: number) => {
    const v = getCell(sh, r, c)?.v
    return typeof v === 'string'
  }
  const hasHeaderRow = rect.r2 > rect.r1 && Array.from({ length: rect.c2 - rect.c1 + 1 }, (_, i) => rect.c1 + i).some((c, i) => i > 0 && textAt(rect.r1, c))
  const hasCatCol = rect.c2 > rect.c1 && Array.from({ length: rect.r2 - rect.r1 + 1 }, (_, i) => rect.r1 + i).some((r, i) => (i > 0 || !hasHeaderRow) && textAt(r, rect.c1))
  const dataR1 = hasHeaderRow ? rect.r1 + 1 : rect.r1
  const dataC1 = hasCatCol || type === 'scatter' ? rect.c1 + 1 : rect.c1
  const cat = hasCatCol || type === 'scatter' ? abs(dataR1, rect.c1, rect.r2, rect.c1) : undefined
  const series = []
  for (let c = dataC1; c <= rect.c2; c++) {
    series.push({ nameRef: hasHeaderRow ? abs(rect.r1, c, rect.r1, c) : undefined, cat, val: abs(dataR1, c, rect.r2, c) })
    if (type === 'pie') break
  }
  if (!series.length) throw new EditError('Selecciona datos con al menos una columna de números.')
  return { type, series, legend: type === 'pie' || series.length > 1 ? 'r' : 'none', gridlines: type !== 'pie', title: series.length === 1 && hasHeaderRow ? String(getCell(sh, rect.r1, dataC1)?.v ?? '') || undefined : undefined }
}

/* ── Notas e hipervínculos ─────────────────────────────────────────────── */

export function setNote(tx: Tx, sid: number, r: number, c: number, note: string | undefined) {
  const cell = tx.get(sid, r, c)
  tx.set(sid, r, c, { ...(cloneCell(cell) ?? { v: null }), note: note?.trim() ? note : undefined })
}

export function setLink(tx: Tx, sid: number, r: number, c: number, link: string | undefined, text?: string) {
  const cell = tx.get(sid, r, c)
  const next: Cell = { ...(cloneCell(cell) ?? { v: null }), link: link || undefined }
  if (text !== undefined && cell?.f === undefined) next.v = text
  if (link && (next.v === null || next.v === '')) next.v = link
  tx.set(sid, r, c, next)
}

/* ── Buscar y reemplazar ───────────────────────────────────────────────── */

export interface FindOptions {
  text: string
  matchCase: boolean
  wholeCell: boolean
  /** Buscar también en las fórmulas (como se escriben en español). */
  inFormulas: boolean
  /** Todo el libro o solo una hoja. */
  sid?: number
}

export interface FindHit {
  sid: number
  r: number
  c: number
}

export function findCells(wb: Workbook, opts: FindOptions, formulaText: (f: string) => string): FindHit[] {
  if (!opts.text) return []
  const needle = opts.matchCase ? opts.text : opts.text.toLocaleLowerCase('es')
  const re = wildcardSearch(needle, opts.wholeCell)
  const out: FindHit[] = []
  for (const sh of wb.sheets) {
    if (opts.sid !== undefined && sh.id !== opts.sid) continue
    const rows = [...sh.rows.keys()].sort((a, b) => a - b)
    for (const r of rows) {
      const row = sh.rows.get(r)!
      for (const c of [...row.keys()].sort((a, b) => a - b)) {
        const cell = row.get(c)!
        const hay = [shownText(cell)]
        if (opts.inFormulas && cell.f !== undefined) hay.push(`=${formulaText(cell.f)}`)
        if (hay.some((h) => re.test(opts.matchCase ? h : h.toLocaleLowerCase('es')))) out.push({ sid: sh.id, r, c })
      }
    }
  }
  return out
}

function wildcardSearch(needle: string, whole: boolean): RegExp {
  const body = needle.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/~\*/g, '\u0001').replace(/~\?/g, '\u0002').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\u0001/g, '\\*').replace(/\u0002/g, '\\?')
  return new RegExp(whole ? `^${body}$` : body)
}

/** Reemplaza en los valores de texto (y números escritos) de las celdas indicadas. No toca fórmulas. */
export function replaceInCells(tx: Tx, hits: FindHit[], opts: FindOptions, replacement: string): number {
  let n = 0
  const flags = opts.matchCase ? 'g' : 'gi'
  const pattern = opts.text.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  const re = new RegExp(opts.wholeCell ? `^${pattern}$` : pattern, flags)
  for (const h of hits) {
    const cell = tx.get(h.sid, h.r, h.c)
    if (!cell || cell.f !== undefined || cell.v === null) continue
    const text = typeof cell.v === 'string' ? cell.v : shownText(cell)
    const next = text.replace(re, replacement.replace(/\$/g, '$$$$'))
    if (next === text) continue
    setInput(tx, h.sid, h.r, h.c, typeof cell.v === 'string' && /^[=']/.test(next) ? `'${next}` : next)
    n++
  }
  return n
}

/* ── Selección ─────────────────────────────────────────────────────────── */

/** Amplía un área para que incluya enteras las celdas combinadas que toca. */
export function expandToMerges(sh: Sheet, rect: Rect): Rect {
  let r = { ...rect }
  let changed = true
  while (changed) {
    changed = false
    for (const m of sh.merges) {
      if (!rectsIntersect(m, r)) continue
      const n = { r1: Math.min(r.r1, m.r1), c1: Math.min(r.c1, m.c1), r2: Math.max(r.r2, m.r2), c2: Math.max(r.c2, m.c2) }
      if (n.r1 !== r.r1 || n.c1 !== r.c1 || n.r2 !== r.r2 || n.c2 !== r.c2) {
        r = n
        changed = true
      }
    }
  }
  return r
}

/** Región de datos contigua alrededor de una celda (Ctrl A, autofiltro, tablas). */
export function currentRegion(sh: Sheet, r: number, c: number): Rect {
  const has = (rr: number, cc: number) => {
    const v = getCell(sh, rr, cc)
    return !!v && (v.v !== null || v.f !== undefined)
  }
  let rect: Rect = { r1: r, c1: c, r2: r, c2: c }
  for (let guard = 0; guard < 1000; guard++) {
    let grew = false
    const tryGrow = (next: Rect) => {
      if (next.r1 < 0 || next.c1 < 0 || next.r2 > FULL_ROWS || next.c2 > FULL_COLS) return
      rect = next
      grew = true
    }
    const scanRow = (rr: number) => {
      for (let cc = rect.c1 - 1; cc <= rect.c2 + 1; cc++) if (cc >= 0 && has(rr, cc)) return true
      return false
    }
    const scanCol = (cc: number) => {
      for (let rr = rect.r1 - 1; rr <= rect.r2 + 1; rr++) if (rr >= 0 && has(rr, cc)) return true
      return false
    }
    if (rect.r1 > 0 && scanRow(rect.r1 - 1)) tryGrow({ ...rect, r1: rect.r1 - 1 })
    if (scanRow(rect.r2 + 1)) tryGrow({ ...rect, r2: rect.r2 + 1 })
    if (rect.c1 > 0 && scanCol(rect.c1 - 1)) tryGrow({ ...rect, c1: rect.c1 - 1 })
    if (scanCol(rect.c2 + 1)) tryGrow({ ...rect, c2: rect.c2 + 1 })
    if (!grew) break
  }
  return rect
}

export { mergeAt, rectToA1 }
