import { ERR, isError, type Scalar } from '../../values'
import { compare, fail, hasWildcards, lookupEquals, toMatrix, toNumber, toScalar, wildcardRegex, dims } from '../coerce'
import { isArr, isRef, type EvalContext, type RefValue, type Value } from '../types'
import { MANY, eager, type FnTable } from './helpers'

const scalar = (v: Value | undefined, ctx: EvalContext, def: Scalar = null): Scalar =>
  v === undefined ? def : toScalar(v, ctx)

const intArg = (v: Value | undefined, ctx: EvalContext, def: number): number => {
  if (v === undefined || v === null) return def
  return Math.trunc(toNumber(toScalar(v, ctx)))
}

function matcher(needle: Scalar, wildcards: boolean): (v: Scalar) => boolean {
  if (typeof needle === 'string' && wildcards && (hasWildcards(needle) || needle.includes('~'))) {
    const re = wildcardRegex(needle)
    return (v) => typeof v === 'string' && re.test(v)
  }
  return (v) => lookupEquals(v, needle)
}

/**
 * Búsqueda aproximada en datos ordenados ascendentemente (BUSCARV con VERDADERO, COINCIDIR 1):
 * el mayor valor ≤ buscado, solo entre valores del mismo tipo. Búsqueda binaria como Excel.
 */
function approxAsc(list: Scalar[], needle: Scalar): number {
  let lo = 0
  let hi = list.length - 1
  let best = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    let m = mid
    // Salta vacías y valores de otro tipo hacia abajo.
    while (m >= lo && (list[m] === null || typeof list[m] !== typeof needle)) m--
    if (m < lo) {
      lo = mid + 1
      continue
    }
    const c = compare(list[m]!, needle)
    if (c <= 0) {
      best = m
      lo = mid + 1
    } else hi = m - 1
  }
  return best
}

function approxDesc(list: Scalar[], needle: Scalar): number {
  // COINCIDIR -1: el menor valor ≥ buscado en datos descendentes.
  let best = -1
  for (let i = 0; i < list.length; i++) {
    const v = list[i]!
    if (v === null || typeof v !== typeof needle) continue
    if (compare(v, needle) >= 0) best = i
    else break
  }
  return best
}

function vector(v: Value, ctx: EvalContext): Scalar[] {
  if (isError(v)) return fail(v)
  const m = toMatrix(v, ctx)
  if (m.length === 1) return m[0]!
  if ((m[0]?.length ?? 0) === 1) return m.map((r) => r[0]!)
  return fail(ERR.na)
}

/** Recorta referencias de columna o fila completa al área usada (BUSCARV(x;A:C;…)). */
function clip(v: Value, ctx: EvalContext): Value {
  if (!isRef(v)) return v
  if (v.r2 - v.r1 < 5000 && v.c2 - v.c1 < 500) return v
  const used = ctx.used(v.sid)
  if (!used) return { ...v, r2: v.r1, c2: v.c1 }
  return { ...v, r2: Math.max(v.r1, Math.min(v.r2, used.r2)), c2: Math.max(v.c1, Math.min(v.c2, used.c2)) }
}

function xmatchIndex(list: Scalar[], needle: Scalar, mode: number, search: number): number {
  const order = search < 0 ? [...list.keys()].reverse() : [...list.keys()]
  if (search === 2 || search === -2) {
    // Binaria sobre datos ordenados (asc si 2, desc si -2).
    const asc = search === 2
    let lo = 0
    let hi = list.length - 1
    let exact = -1
    let lower = -1
    let upper = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const c = compare(list[mid]!, needle) * (asc ? 1 : -1)
      if (c === 0) {
        exact = mid
        break
      }
      if (c < 0) {
        lower = mid
        lo = mid + 1
      } else {
        upper = mid
        hi = mid - 1
      }
    }
    if (exact >= 0) return exact
    if (mode === -1) return asc ? lower : upper
    if (mode === 1) return asc ? upper : lower
    return -1
  }
  const eq = matcher(needle, mode === 2)
  for (const i of order) if (eq(list[i]!)) return i
  if (mode === 0 || mode === 2) return -1
  // Siguiente menor (-1) o mayor (1).
  let best = -1
  for (const i of order) {
    const v = list[i]!
    if (v === null || typeof v !== typeof needle) continue
    const c = compare(v, needle)
    if (mode === -1 && c < 0 && (best < 0 || compare(v, list[best]!) > 0)) best = i
    if (mode === 1 && c > 0 && (best < 0 || compare(v, list[best]!) < 0)) best = i
  }
  return best
}

function subRef(base: RefValue, r: number, c: number, rows: number, cols: number): RefValue {
  return { kind: 'ref', sid: base.sid, r1: base.r1 + r, c1: base.c1 + c, r2: base.r1 + r + rows - 1, c2: base.c1 + c + cols - 1 }
}

export const LOOKUP: FnTable = {
  VLOOKUP: eager(3, 4, (vals, ctx) => {
    const needle = scalar(vals[0], ctx)
    if (isError(needle)) return needle
    const table = clip(vals[1]!, ctx)
    if (isError(table)) return table
    const col = intArg(vals[2], ctx, 1)
    const approx = vals[3] === undefined || vals[3] === null ? true : toNumber(scalar(vals[3], ctx)) !== 0
    const m = toMatrix(table, ctx)
    const width = m[0]?.length ?? 0
    if (col < 1) return ERR.value
    if (col > width) return ERR.ref
    const first = m.map((r) => r[0]!)
    const idx = approx ? approxAsc(first, needle) : first.findIndex(matcher(needle, true))
    if (idx < 0) return ERR.na
    return m[idx]![col - 1]!
  }),
  HLOOKUP: eager(3, 4, (vals, ctx) => {
    const needle = scalar(vals[0], ctx)
    if (isError(needle)) return needle
    const table = clip(vals[1]!, ctx)
    if (isError(table)) return table
    const row = intArg(vals[2], ctx, 1)
    const approx = vals[3] === undefined || vals[3] === null ? true : toNumber(scalar(vals[3], ctx)) !== 0
    const m = toMatrix(table, ctx)
    if (row < 1) return ERR.value
    if (row > m.length) return ERR.ref
    const first = m[0]!
    const idx = approx ? approxAsc(first, needle) : first.findIndex(matcher(needle, true))
    if (idx < 0) return ERR.na
    return m[row - 1]![idx]!
  }),
  LOOKUP: eager(2, 3, (vals, ctx) => {
    const needle = scalar(vals[0], ctx)
    if (isError(needle)) return needle
    const look = clip(vals[1]!, ctx)
    let list: Scalar[]
    let result: Scalar[]
    if (vals[2] !== undefined) {
      list = vector(look, ctx)
      result = vector(clip(vals[2], ctx), ctx)
    } else {
      const m = toMatrix(look, ctx)
      const wide = (m[0]?.length ?? 0) > m.length
      list = wide ? m[0]! : m.map((r) => r[0]!)
      result = wide ? m[m.length - 1]! : m.map((r) => r[r.length - 1]!)
    }
    const i = approxAsc(list, needle)
    if (i < 0) return ERR.na
    return result[i] ?? ERR.na
  }),
  MATCH: eager(2, 3, (vals, ctx) => {
    const needle = scalar(vals[0], ctx)
    if (isError(needle)) return needle
    const list = vector(clip(vals[1]!, ctx), ctx)
    const type = intArg(vals[2], ctx, 1)
    let i: number
    if (type === 0) i = list.findIndex(matcher(needle, true))
    else if (type > 0) i = approxAsc(list, needle)
    else i = approxDesc(list, needle)
    return i < 0 ? ERR.na : i + 1
  }),
  XMATCH: eager(2, 4, (vals, ctx) => {
    const needle = scalar(vals[0], ctx)
    if (isError(needle)) return needle
    const list = vector(clip(vals[1]!, ctx), ctx)
    const mode = intArg(vals[2], ctx, 0)
    const search = intArg(vals[3], ctx, 1)
    if (![0, -1, 1, 2].includes(mode) || ![1, -1, 2, -2].includes(search)) return ERR.value
    const i = xmatchIndex(list, needle, mode, search)
    return i < 0 ? ERR.na : i + 1
  }),
  XLOOKUP: {
    min: 3,
    max: 6,
    fn: (args, ctx, e) => {
      const needle = toScalar(e(args[0]!), ctx)
      if (isError(needle)) return needle
      const lookV = clip(e(args[1]!), ctx)
      const retV = clip(e(args[2]!), ctx)
      if (isError(lookV)) return lookV
      if (isError(retV)) return retV
      const mode = args[4] && args[4].t !== 'missing' ? Math.trunc(toNumber(toScalar(e(args[4]), ctx))) : 0
      const search = args[5] && args[5].t !== 'missing' ? Math.trunc(toNumber(toScalar(e(args[5]), ctx))) : 1
      if (![0, -1, 1, 2].includes(mode) || ![1, -1, 2, -2].includes(search)) return ERR.value
      const ld = dims(lookV)
      if (ld.rows !== 1 && ld.cols !== 1) return ERR.value
      const vertical = ld.cols === 1 && ld.rows >= 1 && !(ld.rows === 1 && dims(retV).rows === 1 && dims(retV).cols > 1)
      const list = vector(lookV, ctx)
      const rd = dims(retV)
      if (vertical ? rd.rows !== ld.rows : rd.cols !== ld.cols) return ERR.value
      const i = xmatchIndex(list, needle, mode, search)
      if (i < 0) {
        if (args[3] && args[3].t !== 'missing') return e(args[3])
        return ERR.na
      }
      if (isRef(retV)) return vertical ? subRef(retV, i, 0, 1, rd.cols) : subRef(retV, 0, i, rd.rows, 1)
      const m = toMatrix(retV, ctx)
      return vertical ? { kind: 'arr', rows: [m[i]!] } : { kind: 'arr', rows: m.map((r) => [r[i]!]) }
    }
  },
  INDEX: eager(2, 4, (vals, ctx) => {
    const src = vals[0]!
    if (isError(src)) return src
    const d = dims(src)
    let r = intArg(vals[1], ctx, 0)
    let c = intArg(vals[2], ctx, 0)
    if (vals.length === 2 || vals[2] === undefined) {
      // INDICE(vector; n): en un vector fila, n es la columna.
      if (d.rows === 1 && d.cols > 1) {
        c = r
        r = 1
      } else if (d.cols === 1) c = 1
    }
    if (r < 0 || c < 0 || r > d.rows || c > d.cols) return ERR.ref
    if (isRef(src)) {
      if (r === 0 && c === 0) return src
      if (r === 0) return subRef(src, 0, c - 1, d.rows, 1)
      if (c === 0) return subRef(src, r - 1, 0, 1, d.cols)
      return subRef(src, r - 1, c - 1, 1, 1)
    }
    const m = toMatrix(src, ctx)
    if (r === 0 && c === 0) return src
    if (r === 0) return { kind: 'arr', rows: m.map((row) => [row[c - 1]!]) }
    if (c === 0) return { kind: 'arr', rows: [m[r - 1]!] }
    return m[r - 1]![c - 1]!
  }),
  CHOOSE: {
    min: 2,
    max: MANY,
    fn: (args, ctx, e) => {
      const i = Math.trunc(toNumber(toScalar(e(args[0]!), ctx)))
      if (i < 1 || i >= args.length) return ERR.value
      const a = args[i]!
      return a.t === 'missing' ? 0 : e(a)
    }
  },
  ROW: {
    min: 0,
    max: 1,
    fn: (args, ctx, e) => {
      if (!args.length || args[0]!.t === 'missing') return ctx.row + 1
      const v = e(args[0]!)
      if (!isRef(v)) return ERR.value
      if (v.r1 === v.r2) return v.r1 + 1
      return { kind: 'arr', rows: Array.from({ length: Math.min(v.r2 - v.r1 + 1, 100000) }, (_, i) => [v.r1 + i + 1]) }
    }
  },
  COLUMN: {
    min: 0,
    max: 1,
    fn: (args, ctx, e) => {
      if (!args.length || args[0]!.t === 'missing') return ctx.col + 1
      const v = e(args[0]!)
      if (!isRef(v)) return ERR.value
      if (v.c1 === v.c2) return v.c1 + 1
      return { kind: 'arr', rows: [Array.from({ length: v.c2 - v.c1 + 1 }, (_, i) => v.c1 + i + 1)] }
    }
  },
  ROWS: eager(1, 1, (vals) => (isError(vals[0]) ? vals[0]! : dims(vals[0]!).rows)),
  COLUMNS: eager(1, 1, (vals) => (isError(vals[0]) ? vals[0]! : dims(vals[0]!).cols))
}

export { isArr }
