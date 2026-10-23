import { ERR, isError, type Scalar } from '../../values'
import { Throw, compare, fail, toBool, toMatrix, toScalar } from '../coerce'
import { isArr, isRef, type EvalContext, type Value } from '../types'
import { MANY, eager, lift, type FnImpl, type FnTable } from './helpers'

/** Valor lógico de un argumento ya evaluado (en SI, la condición). */
function condOf(v: Value, ctx: EvalContext): boolean {
  return toBool(toScalar(v, ctx))
}

/** Recorre los valores lógicos para Y/O/XO: en rangos se ignoran texto y vacías. */
function eachLogical(vals: Value[], ctx: EvalContext, cb: (b: boolean) => void): number {
  let n = 0
  for (const v of vals) {
    if (isRef(v) || isArr(v)) {
      for (const row of toMatrix(v, ctx))
        for (const x of row) {
          if (isError(x)) fail(x)
          if (typeof x === 'boolean' || typeof x === 'number') {
            cb(typeof x === 'boolean' ? x : x !== 0)
            n++
          }
        }
    } else if (v !== null) {
      cb(toBool(v))
      n++
    }
  }
  return n
}

/** Elige el valor de una rama sin convertir una referencia en escalar (SI puede devolver rangos). */
const IF: FnImpl = {
  min: 1,
  max: 3,
  fn: (args, ctx, e) => {
    const c = e(args[0]!)
    if (isArr(c)) {
      // SI con matriz en la condición: se evalúa elemento a elemento.
      const thenV = args[1] ? e(args[1]) : true
      const elseV = args[2] ? e(args[2]) : false
      const pick = (v: Value, r: number, cc: number): Scalar => {
        if (isArr(v) || isRef(v)) {
          const m = toMatrix(v, ctx)
          return m[m.length === 1 ? 0 : r]?.[(m[0]?.length ?? 0) === 1 ? 0 : cc] ?? ERR.na
        }
        return v as Scalar
      }
      return {
        kind: 'arr',
        rows: c.rows.map((row, r) =>
          row.map((x, cc) => {
            if (isError(x)) return x
            try {
              return toBool(x) ? pick(thenV, r, cc) : args[2] ? pick(elseV, r, cc) : false
            } catch (err) {
              if (err instanceof Throw) return err.e
              throw err
            }
          })
        )
      }
    }
    const ok = condOf(c, ctx)
    if (ok) return args[1] === undefined ? true : args[1].t === 'missing' ? 0 : e(args[1])
    if (args[2] === undefined) return false
    return args[2].t === 'missing' ? 0 : e(args[2])
  }
}

export const LOGIC: FnTable = {
  IF,
  IFS: {
    min: 2,
    max: MANY,
    fn: (args, ctx, e) => {
      if (args.length % 2) return ERR.value
      for (let i = 0; i < args.length; i += 2) if (condOf(e(args[i]!), ctx)) return e(args[i + 1]!)
      return ERR.na
    }
  },
  IFERROR: {
    min: 2,
    max: 2,
    fn: (args, ctx, e) => {
      const v = e(args[0]!)
      const s = isRef(v) && v.r1 === v.r2 && v.c1 === v.c2 ? ctx.get(v.sid, v.r1, v.c1) : v
      if (isError(s)) return e(args[1]!)
      if (isArr(s)) {
        const alt = e(args[1]!)
        const a = toScalar(alt, ctx)
        return { kind: 'arr', rows: s.rows.map((r) => r.map((x) => (isError(x) ? a : x))) }
      }
      return v
    }
  },
  IFNA: {
    min: 2,
    max: 2,
    fn: (args, ctx, e) => {
      const v = e(args[0]!)
      const s = isRef(v) && v.r1 === v.r2 && v.c1 === v.c2 ? ctx.get(v.sid, v.r1, v.c1) : v
      if (isError(s) && s.code === '#N/A') return e(args[1]!)
      return v
    }
  },
  AND: eager(1, MANY, (vals, ctx) => {
    let all = true
    const n = eachLogical(vals, ctx, (b) => (all = all && b))
    return n ? all : ERR.value
  }),
  OR: eager(1, MANY, (vals, ctx) => {
    let any = false
    const n = eachLogical(vals, ctx, (b) => (any = any || b))
    return n ? any : ERR.value
  }),
  XOR: eager(1, MANY, (vals, ctx) => {
    let odd = false
    const n = eachLogical(vals, ctx, (b) => b && (odd = !odd))
    return n ? odd : ERR.value
  }),
  NOT: lift(1, 1, ([x]) => !toBool(x ?? null)),
  TRUE: eager(0, 0, () => true),
  FALSE: eager(0, 0, () => false),
  SWITCH: {
    min: 3,
    max: MANY,
    fn: (args, ctx, e) => {
      const x = toScalar(e(args[0]!), ctx)
      if (isError(x)) return x
      let i = 1
      for (; i + 1 < args.length; i += 2) {
        const v = toScalar(e(args[i]!), ctx)
        if (isError(v)) return v
        if (compare(x, v) === 0 && typeof x === typeof v) return e(args[i + 1]!)
      }
      return i < args.length ? e(args[i]!) : ERR.na
    }
  }
}
