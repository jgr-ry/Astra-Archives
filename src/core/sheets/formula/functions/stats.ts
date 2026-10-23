import { ERR, isError, type Scalar } from '../../values'
import { collectNumbers, compare, eachNumber, fail, makeCriterion, toMatrix, toNumber, toScalar, type Criterion } from '../coerce'
import { isArr, isRef, type EvalContext, type RefValue, type Value } from '../types'
import { MANY, eager, type FnTable } from './helpers'

function variance(nums: number[], sample: boolean): number {
  const n = nums.length
  if (n < (sample ? 2 : 1)) return fail(ERR.div0)
  const mean = nums.reduce((a, b) => a + b, 0) / n
  const ss = nums.reduce((a, b) => a + (b - mean) ** 2, 0)
  return ss / (sample ? n - 1 : n)
}

/** Recorre todas las celdas de un rango (también las vacías) como matriz. */
function cells(v: Value, ctx: EvalContext): Scalar[][] {
  if (isError(v)) return fail(v)
  if (isRef(v) || isArr(v)) return toMatrix(v, ctx)
  return [[v]]
}

/** Rango de criterios con el mismo tamaño que el de referencia (SUMAR.SI amplía el de suma). */
function sameShape(base: RefValue | null, v: Value): Value {
  if (!base || !isRef(v)) return v
  return { ...v, r2: v.r1 + (base.r2 - base.r1), c2: v.c1 + (base.c2 - base.c1) }
}

function crit(v: Value, ctx: EvalContext): Criterion {
  return makeCriterion(toScalar(v, ctx))
}

/** Une pares (rango; criterio) y devuelve la máscara de filas/columnas que cumplen todos. */
function conditionMask(pairs: [Value, Value][], ctx: EvalContext): { mask: boolean[][]; rows: number; cols: number } {
  let rows = -1
  let cols = -1
  let mask: boolean[][] = []
  for (const [rangeV, critV] of pairs) {
    if (!isRef(rangeV) && !isArr(rangeV)) return fail(ERR.value)
    const m = cells(rangeV, ctx)
    const c = crit(critV, ctx)
    if (rows < 0) {
      rows = m.length
      cols = m[0]?.length ?? 0
      mask = m.map((r) => r.map(() => true))
    } else if (m.length !== rows || (m[0]?.length ?? 0) !== cols) return fail(ERR.value)
    for (let r = 0; r < rows; r++) for (let cc = 0; cc < cols; cc++) if (mask[r]![cc] && !c(m[r]![cc] ?? null)) mask[r]![cc] = false
  }
  return { mask, rows, cols }
}

function aggregateIfs(vals: Value[], ctx: EvalContext, target: Value | null, kind: 'sum' | 'count' | 'avg' | 'max' | 'min'): Scalar {
  const pairs: [Value, Value][] = []
  for (let i = 0; i < vals.length; i += 2) pairs.push([vals[i]!, vals[i + 1] ?? null])
  const { mask, rows, cols } = conditionMask(pairs, ctx)
  const t = target ? cells(target, ctx) : null
  if (t && (t.length !== rows || (t[0]?.length ?? 0) !== cols)) return ERR.value
  let sum = 0
  let n = 0
  let mx = -Infinity
  let mn = Infinity
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      if (!mask[r]![c]) continue
      if (kind === 'count') {
        n++
        continue
      }
      const x = t![r]![c] ?? null
      if (isError(x)) return x
      if (typeof x !== 'number') continue
      sum += x
      n++
      if (x > mx) mx = x
      if (x < mn) mn = x
    }
  switch (kind) {
    case 'count':
      return n
    case 'sum':
      return sum
    case 'avg':
      return n ? sum / n : ERR.div0
    case 'max':
      return n ? mx : 0
    case 'min':
      return n ? mn : 0
  }
}

function sortedNumbers(vals: Value[], ctx: EvalContext) {
  return collectNumbers(vals, ctx).sort((a, b) => a - b)
}

export const STATS: FnTable = {
  AVERAGE: eager(1, MANY, (vals, ctx) => {
    let s = 0
    let n = 0
    eachNumber(vals, ctx, (x) => {
      s += x
      n++
    })
    return n ? s / n : ERR.div0
  }),
  AVERAGEA: eager(1, MANY, (vals, ctx) => {
    const nums = collectNumbers(vals, ctx, { countA: true })
    return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : ERR.div0
  }),
  MIN: eager(1, MANY, (vals, ctx) => {
    let m = Infinity
    eachNumber(vals, ctx, (x) => (m = Math.min(m, x)))
    return m === Infinity ? 0 : m
  }),
  MAX: eager(1, MANY, (vals, ctx) => {
    let m = -Infinity
    eachNumber(vals, ctx, (x) => (m = Math.max(m, x)))
    return m === -Infinity ? 0 : m
  }),
  MINA: eager(1, MANY, (vals, ctx) => {
    const n = collectNumbers(vals, ctx, { countA: true })
    return n.length ? Math.min(...n) : 0
  }),
  MAXA: eager(1, MANY, (vals, ctx) => {
    const n = collectNumbers(vals, ctx, { countA: true })
    return n.length ? Math.max(...n) : 0
  }),
  COUNT: eager(1, MANY, (vals, ctx) => {
    let n = 0
    for (const a of vals) {
      if (isRef(a)) ctx.each(a.sid, a, (v) => typeof v === 'number' && n++)
      else if (isArr(a)) for (const row of a.rows) for (const v of row) typeof v === 'number' && n++
      else if (typeof a === 'number' || typeof a === 'boolean') n++
      else if (typeof a === 'string' && !Number.isNaN(Number(a.replace(',', '.'))) && a.trim() !== '') n++
    }
    return n
  }),
  COUNTA: eager(1, MANY, (vals, ctx, args) => {
    let n = 0
    vals.forEach((a, i) => {
      if (isRef(a)) ctx.each(a.sid, a, (v) => v !== null && n++)
      else if (isArr(a)) for (const row of a.rows) for (const v of row) v !== null && n++
      else if (args[i]!.t !== 'missing') n++
    })
    return n
  }),
  COUNTBLANK: eager(1, 1, (vals, ctx) => {
    const v = vals[0]!
    if (!isRef(v)) return ERR.value
    const total = (v.r2 - v.r1 + 1) * (v.c2 - v.c1 + 1)
    let filled = 0
    ctx.each(v.sid, v, (x) => x !== null && x !== '' && filled++)
    return total - filled
  }),
  SUMIF: eager(2, 3, (vals, ctx) => {
    const range = vals[0]!
    if (!isRef(range) && !isArr(range)) return ERR.value
    const sumRange = vals[2] !== undefined && vals[2] !== null ? sameShape(isRef(range) ? range : null, vals[2]) : range
    return aggregateIfs([range, vals[1]!], ctx, sumRange, 'sum')
  }),
  SUMIFS: eager(3, MANY, (vals, ctx) => {
    if (vals.length % 2 === 0) return ERR.value
    return aggregateIfs(vals.slice(1), ctx, vals[0]!, 'sum')
  }),
  COUNTIF: eager(2, 2, (vals, ctx) => aggregateIfs(vals, ctx, null, 'count')),
  COUNTIFS: eager(2, MANY, (vals, ctx) => {
    if (vals.length % 2) return ERR.value
    return aggregateIfs(vals, ctx, null, 'count')
  }),
  AVERAGEIF: eager(2, 3, (vals, ctx) => {
    const range = vals[0]!
    if (!isRef(range) && !isArr(range)) return ERR.value
    const avgRange = vals[2] !== undefined && vals[2] !== null ? sameShape(isRef(range) ? range : null, vals[2]) : range
    return aggregateIfs([range, vals[1]!], ctx, avgRange, 'avg')
  }),
  AVERAGEIFS: eager(3, MANY, (vals, ctx) => {
    if (vals.length % 2 === 0) return ERR.value
    return aggregateIfs(vals.slice(1), ctx, vals[0]!, 'avg')
  }),
  MAXIFS: eager(3, MANY, (vals, ctx) => {
    if (vals.length % 2 === 0) return ERR.value
    return aggregateIfs(vals.slice(1), ctx, vals[0]!, 'max')
  }),
  MINIFS: eager(3, MANY, (vals, ctx) => {
    if (vals.length % 2 === 0) return ERR.value
    return aggregateIfs(vals.slice(1), ctx, vals[0]!, 'min')
  }),
  MEDIAN: eager(1, MANY, (vals, ctx) => {
    const s = sortedNumbers(vals, ctx)
    if (!s.length) return ERR.num
    const mid = s.length >> 1
    return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
  }),
  MODE: eager(1, MANY, (vals, ctx) => mode(collectNumbers(vals, ctx))),
  'MODE.SNGL': eager(1, MANY, (vals, ctx) => mode(collectNumbers(vals, ctx))),
  STDEV: eager(1, MANY, (vals, ctx) => Math.sqrt(variance(collectNumbers(vals, ctx), true))),
  'STDEV.S': eager(1, MANY, (vals, ctx) => Math.sqrt(variance(collectNumbers(vals, ctx), true))),
  'STDEV.P': eager(1, MANY, (vals, ctx) => Math.sqrt(variance(collectNumbers(vals, ctx), false))),
  STDEVP: eager(1, MANY, (vals, ctx) => Math.sqrt(variance(collectNumbers(vals, ctx), false))),
  VAR: eager(1, MANY, (vals, ctx) => variance(collectNumbers(vals, ctx), true)),
  'VAR.S': eager(1, MANY, (vals, ctx) => variance(collectNumbers(vals, ctx), true)),
  'VAR.P': eager(1, MANY, (vals, ctx) => variance(collectNumbers(vals, ctx), false)),
  VARP: eager(1, MANY, (vals, ctx) => variance(collectNumbers(vals, ctx), false)),
  LARGE: eager(2, 2, (vals, ctx) => {
    const s = sortedNumbers([vals[0]!], ctx)
    const k = Math.ceil(toNumber(toScalar(vals[1]!, ctx)))
    if (k < 1 || k > s.length) return ERR.num
    return s[s.length - k]!
  }),
  SMALL: eager(2, 2, (vals, ctx) => {
    const s = sortedNumbers([vals[0]!], ctx)
    const k = Math.ceil(toNumber(toScalar(vals[1]!, ctx)))
    if (k < 1 || k > s.length) return ERR.num
    return s[k - 1]!
  }),
  RANK: eager(2, 3, (vals, ctx) => rankEq(vals, ctx)),
  'RANK.EQ': eager(2, 3, (vals, ctx) => rankEq(vals, ctx))
}

function mode(nums: number[]): Scalar {
  const counts = new Map<number, number>()
  let best: number | null = null
  let bestN = 1
  for (const n of nums) {
    const c = (counts.get(n) ?? 0) + 1
    counts.set(n, c)
    // Ante empate gana el que aparece primero (como Excel).
    if (c > bestN) {
      bestN = c
      best = n
    }
  }
  if (best === null) return ERR.na
  // Si varios llegan al máximo, Excel devuelve el primero que aparece en los datos.
  for (const n of nums) if (counts.get(n) === bestN) return n
  return best
}

function rankEq(vals: Value[], ctx: EvalContext): Scalar {
  const x = toNumber(toScalar(vals[0]!, ctx))
  if (!isRef(vals[1]!) && !isArr(vals[1]!)) return ERR.value
  const nums = collectNumbers([vals[1]!], ctx)
  const asc = vals[2] !== undefined && vals[2] !== null && toNumber(toScalar(vals[2], ctx)) !== 0
  if (!nums.includes(x)) return ERR.na
  let r = 1
  for (const n of nums) if (asc ? n < x : n > x) r++
  return r
}

export { compare }
