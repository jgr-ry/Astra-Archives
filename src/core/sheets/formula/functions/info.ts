import { ERR, isError, type Scalar } from '../../values'
import { Throw, toNumber, toScalar } from '../coerce'
import { isArr, isRef, type EvalContext, type Value } from '../types'
import { eager, type FnImpl, type FnTable } from './helpers'

/** Las funciones ES… no propagan errores: los inspeccionan. */
function test(pred: (v: Scalar) => boolean, refAware = false): FnImpl {
  return {
    min: 1,
    max: 1,
    fn: (args, ctx, e) => {
      let v: Value
      try {
        v = e(args[0]!)
      } catch (err) {
        if (err instanceof Throw) return pred(err.e)
        throw err
      }
      if (isArr(v)) return { kind: 'arr', rows: v.rows.map((r) => r.map((x) => pred(x))) }
      if (isRef(v) && (v.r1 !== v.r2 || v.c1 !== v.c2)) {
        if (refAware) {
          const s = singleOrIntersect(v, ctx)
          return pred(s)
        }
        const rows: Scalar[][] = []
        for (let r = v.r1; r <= Math.min(v.r2, v.r1 + 10000); r++) {
          const row: Scalar[] = []
          for (let c = v.c1; c <= v.c2; c++) row.push(pred(ctx.get(v.sid, r, c)))
          rows.push(row)
        }
        return { kind: 'arr', rows }
      }
      return pred(isRef(v) ? ctx.get(v.sid, v.r1, v.c1) : (v as Scalar))
    }
  }
}

function singleOrIntersect(v: Value, ctx: EvalContext): Scalar {
  try {
    return toScalar(v, ctx)
  } catch (err) {
    if (err instanceof Throw) return err.e
    throw err
  }
}

export const INFO: FnTable = {
  ISBLANK: test((v) => v === null),
  ISNUMBER: test((v) => typeof v === 'number'),
  ISTEXT: test((v) => typeof v === 'string'),
  ISNONTEXT: test((v) => typeof v !== 'string'),
  ISLOGICAL: test((v) => typeof v === 'boolean'),
  ISERROR: test((v) => isError(v)),
  ISERR: test((v) => isError(v) && v.code !== '#N/A'),
  ISNA: test((v) => isError(v) && v.code === '#N/A'),
  ISEVEN: eager(1, 1, (vals, ctx) => {
    const v = toScalar(vals[0]!, ctx)
    if (isError(v)) return v
    if (typeof v === 'boolean') return ERR.value
    return Math.trunc(toNumber(v)) % 2 === 0
  }),
  ISODD: eager(1, 1, (vals, ctx) => {
    const v = toScalar(vals[0]!, ctx)
    if (isError(v)) return v
    if (typeof v === 'boolean') return ERR.value
    return Math.abs(Math.trunc(toNumber(v)) % 2) === 1
  }),
  NA: eager(0, 0, () => ERR.na)
}
