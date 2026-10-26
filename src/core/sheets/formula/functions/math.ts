import { ERR, isError, type Scalar } from '../../values'
import { collectNumbers, eachNumber, fail, toMatrix, toNumber, dims } from '../coerce'
import { isArr, isRef, type EvalContext, type Value } from '../types'
import { MANY, cleanQuotient, eager, lift, roundDown, roundHalfAway, roundUp, type FnTable } from './helpers'

const num = (v: Scalar | undefined, def?: number): number => {
  if (v === undefined) {
    if (def === undefined) return fail(ERR.value)
    return def
  }
  return toNumber(v)
}

const finite = (n: number): number => (Number.isFinite(n) ? n : fail(ERR.num))

function ceiling(n: number, sig: number): number {
  if (sig === 0 || n === 0) return 0
  if (n > 0 && sig < 0) return fail(ERR.num)
  if (n < 0 && sig < 0) return -Math.ceil(cleanQuotient(-n, -sig)) * -sig
  return Math.ceil(cleanQuotient(n, sig)) * sig
}

function floorFn(n: number, sig: number): number {
  if (sig === 0) return n === 0 ? 0 : fail(ERR.div0)
  if (n === 0) return 0
  if (n > 0 && sig < 0) return fail(ERR.num)
  if (n < 0 && sig < 0) return -Math.floor(cleanQuotient(-n, -sig)) * -sig
  return Math.floor(cleanQuotient(n, sig)) * sig
}

const fix = (x: number) => Number(x.toPrecision(15))

/** Función de SUBTOTALES por número (1-11 y 101-111). */
function subtotalOf(code: number, nums: number[], countA: number): Scalar {
  const n = nums.length
  const sum = nums.reduce((a, b) => a + b, 0)
  const mean = n ? sum / n : 0
  const ss = nums.reduce((a, b) => a + (b - mean) ** 2, 0)
  switch (code % 100) {
    case 1:
      return n ? sum / n : ERR.div0
    case 2:
      return n
    case 3:
      return countA
    case 4:
      return n ? Math.max(...nums) : 0
    case 5:
      return n ? Math.min(...nums) : 0
    case 6:
      return nums.reduce((a, b) => a * b, n ? 1 : 0)
    case 7:
      return n > 1 ? Math.sqrt(ss / (n - 1)) : ERR.div0
    case 8:
      return n ? Math.sqrt(ss / n) : ERR.div0
    case 9:
      return sum
    case 10:
      return n > 1 ? ss / (n - 1) : ERR.div0
    case 11:
      return n ? ss / n : ERR.div0
  }
  return ERR.value
}

export const MATH: FnTable = {
  SUM: eager(1, MANY, (vals, ctx) => {
    let s = 0
    eachNumber(vals, ctx, (n) => (s += n))
    return finite(s)
  }),
  PRODUCT: eager(1, MANY, (vals, ctx) => {
    const nums = collectNumbers(vals, ctx)
    if (!nums.length) return 0
    return finite(nums.reduce((a, b) => a * b, 1))
  }),
  SUMSQ: eager(1, MANY, (vals, ctx) => collectNumbers(vals, ctx).reduce((a, b) => a + b * b, 0)),
  SUMPRODUCT: eager(1, MANY, (vals, ctx) => {
    const mats = vals.map((v) => {
      if (isError(v)) return fail(v)
      return toMatrix(v, ctx)
    })
    const d0 = dims(vals[0]!)
    for (const v of vals) {
      const d = dims(v)
      if (d.rows !== d0.rows || d.cols !== d0.cols) return ERR.value
    }
    let total = 0
    for (let r = 0; r < d0.rows; r++)
      for (let c = 0; c < d0.cols; c++) {
        let p = 1
        for (const m of mats) {
          const x = m[r]?.[c] ?? null
          if (isError(x)) return x
          p *= typeof x === 'number' ? x : 0
        }
        total += p
      }
    return finite(total)
  }),
  ROUND: lift(2, 2, ([x, d]) => roundHalfAway(num(x), num(d))),
  ROUNDUP: lift(2, 2, ([x, d]) => roundUp(num(x), num(d))),
  ROUNDDOWN: lift(2, 2, ([x, d]) => roundDown(num(x), num(d))),
  TRUNC: lift(1, 2, ([x, d]) => roundDown(num(x), num(d, 0))),
  INT: lift(1, 1, ([x]) => Math.floor(fix(num(x)))),
  ABS: lift(1, 1, ([x]) => Math.abs(num(x))),
  SIGN: lift(1, 1, ([x]) => Math.sign(num(x))),
  MOD: lift(2, 2, ([a, b]) => {
    const x = num(a)
    const y = num(b)
    if (y === 0) return ERR.div0
    const r = x - y * Math.floor(cleanQuotient(x, y))
    return fix(r)
  }),
  QUOTIENT: lift(2, 2, ([a, b]) => {
    const y = num(b)
    if (y === 0) return ERR.div0
    return Math.trunc(cleanQuotient(num(a), y))
  }),
  POWER: lift(2, 2, ([a, b]) => {
    const x = num(a)
    const y = num(b)
    if (x === 0 && y === 0) return ERR.num
    if (x === 0 && y < 0) return ERR.div0
    const r = Math.pow(x, y)
    return Number.isFinite(r) ? r : ERR.num
  }),
  SQRT: lift(1, 1, ([x]) => {
    const n = num(x)
    return n < 0 ? ERR.num : Math.sqrt(n)
  }),
  PI: eager(0, 0, () => Math.PI),
  EXP: lift(1, 1, ([x]) => finite(Math.exp(num(x)))),
  LN: lift(1, 1, ([x]) => {
    const n = num(x)
    return n <= 0 ? ERR.num : Math.log(n)
  }),
  LOG10: lift(1, 1, ([x]) => {
    const n = num(x)
    return n <= 0 ? ERR.num : Math.log10(n)
  }),
  LOG: lift(1, 2, ([x, b]) => {
    const n = num(x)
    const base = num(b, 10)
    if (n <= 0 || base <= 0) return ERR.num
    if (base === 1) return ERR.div0
    return base === 10 ? Math.log10(n) : Math.log(n) / Math.log(base)
  }),
  CEILING: lift(2, 2, ([x, s]) => ceiling(num(x), num(s))),
  FLOOR: lift(2, 2, ([x, s]) => floorFn(num(x), num(s))),
  'CEILING.MATH': lift(1, 3, ([x, s, m]) => {
    const n = num(x)
    const sig = Math.abs(num(s, 1)) || 0
    if (sig === 0) return 0
    const mode = num(m, 0)
    if (n < 0 && mode !== 0) return -Math.ceil(cleanQuotient(-n, sig)) * sig
    return Math.ceil(cleanQuotient(n, sig)) * sig
  }),
  'FLOOR.MATH': lift(1, 3, ([x, s, m]) => {
    const n = num(x)
    const sig = Math.abs(num(s, 1)) || 0
    if (sig === 0) return 0
    const mode = num(m, 0)
    if (n < 0 && mode !== 0) return -Math.floor(cleanQuotient(-n, sig)) * sig
    return Math.floor(cleanQuotient(n, sig)) * sig
  }),
  MROUND: lift(2, 2, ([x, m]) => {
    const n = num(x)
    const mul = num(m)
    if (mul === 0) return 0
    if (Math.sign(n) * Math.sign(mul) < 0) return ERR.num
    return fix(roundHalfAway(cleanQuotient(n, mul), 0) * mul)
  }),
  EVEN: lift(1, 1, ([x]) => {
    const n = num(x)
    const s = n < 0 ? -1 : 1
    let r = Math.ceil(fix(Math.abs(n)))
    if (r % 2) r++
    return s * r
  }),
  ODD: lift(1, 1, ([x]) => {
    const n = num(x)
    const s = n < 0 ? -1 : 1
    let r = Math.ceil(fix(Math.abs(n)))
    if (r % 2 === 0) r++
    return s * r
  }),
  RAND: eager(0, 0, (_v, ctx) => ctx.random(), true),
  RANDBETWEEN: {
    min: 2,
    max: 2,
    volatile: true,
    fn: (args, ctx, e) =>
      lift(2, 2, ([a, b], c) => {
        const lo = Math.ceil(num(a))
        const hi = Math.floor(num(b))
        if (lo > hi) return ERR.num
        return lo + Math.floor(c.random() * (hi - lo + 1))
      }).fn(args, ctx, e, args[0]!)
  },
  SUBTOTAL: {
    min: 2,
    max: MANY,
    fn: (args, ctx, e) => {
      const code = Math.trunc(toNumber(scalarOf(e(args[0]!), ctx)))
      if (!((code >= 1 && code <= 11) || (code >= 101 && code <= 111))) return ERR.value
      const nums: number[] = []
      let countA = 0
      for (const a of args.slice(1)) {
        const v = e(a)
        if (!isRef(v)) return ERR.value
        ctx.each(v.sid, v, (x, r, c) => {
          // Como Excel: las filas que oculta un filtro nunca cuentan; las ocultas a mano, no con 101-111.
          const hidden = ctx.rowHidden?.(v.sid, r) ?? 0
          if (hidden === 1 || (hidden === 2 && code > 100)) return
          // Los SUBTOTALES anidados no se cuentan dos veces (como Excel).
          const f = ctx.formulaText?.(v.sid, r, c)
          if (f && /^\s*(_xlfn\.)?SUBTOTAL\s*\(/i.test(f)) return
          if (x !== null) countA++
          if (typeof x === 'number') nums.push(x)
          else if (isError(x)) fail(x)
        })
      }
      return subtotalOf(code, nums, countA)
    }
  }
}

function scalarOf(v: Value, ctx: EvalContext): Scalar {
  if (isRef(v)) return ctx.get(v.sid, v.r1, v.c1)
  if (isArr(v)) return v.rows[0]?.[0] ?? null
  return v
}
