import { dateToSerial, daysInMonth, serialToDate, serialToParts, timeToSerial, weekday } from '../../dates'
import { parseLocaleDateTime } from '../../format'
import { ERR, isError, type Scalar } from '../../values'
import { collectNumbers, fail, toMatrix, toNumber, toText } from '../coerce'
import { isArr, isRef, type EvalContext, type Value } from '../types'
import { eager, lift, type FnTable } from './helpers'

const MAX_SERIAL = 2958465

/** Fecha de un argumento: número de serie o texto con una fecha. */
function dateArg(v: Scalar | undefined): number {
  if (v === undefined) return fail(ERR.value)
  if (typeof v === 'string') {
    const p = parseLocaleDateTime(v)
    if (!p) return fail(ERR.value)
    return p.serial
  }
  const n = toNumber(v)
  if (n < 0 || n > MAX_SERIAL + 1) return fail(ERR.num)
  return n
}

const int = (v: Scalar | undefined, def?: number): number => {
  if (v === undefined || v === null) {
    if (def === undefined) return fail(ERR.value)
    return def
  }
  return Math.trunc(toNumber(v))
}

function edate(start: number, months: number): number {
  const d = serialToDate(start)
  const total = d.y * 12 + (d.m - 1) + months
  const y = Math.floor(total / 12)
  const m = (total % 12) + 1
  const day = Math.min(d.d, daysInMonth(y, m))
  const s = dateToSerial(y, m, day)
  if (s === null) return fail(ERR.num)
  return s
}

function eomonth(start: number, months: number): number {
  const d = serialToDate(start)
  const total = d.y * 12 + (d.m - 1) + months
  const y = Math.floor(total / 12)
  const m = (total % 12) + 1
  const s = dateToSerial(y, m, daysInMonth(y, m))
  if (s === null) return fail(ERR.num)
  return s
}

/** Días festivos de un argumento (rango, matriz o valor). */
function holidaySet(v: Value | undefined, ctx: EvalContext): Set<number> {
  const set = new Set<number>()
  if (v === undefined || v === null) return set
  if (isRef(v) || isArr(v)) {
    for (const row of toMatrix(v, ctx))
      for (const x of row) {
        if (isError(x)) fail(x)
        if (typeof x === 'number') set.add(Math.floor(x))
        else if (typeof x === 'string') set.add(Math.floor(dateArg(x)))
      }
  } else set.add(Math.floor(dateArg(v as Scalar)))
  return set
}

const isWeekend = (serial: number) => {
  const w = weekday(serial)
  return w === 1 || w === 7
}

function scalarOf(v: Value | undefined, ctx: EvalContext): Scalar | undefined {
  if (v === undefined) return undefined
  if (isRef(v)) return ctx.get(v.sid, v.r1, v.c1)
  if (isArr(v)) return v.rows[0]?.[0] ?? null
  return v
}

export const DATETIME: FnTable = {
  TODAY: eager(0, 0, (_v, ctx) => Math.floor(ctx.now()), true),
  NOW: eager(0, 0, (_v, ctx) => ctx.now(), true),
  DATE: lift(3, 3, ([y, m, d]) => {
    const s = dateToSerial(int(y), int(m), int(d))
    return s === null ? ERR.num : s
  }),
  TIME: lift(3, 3, ([h, m, s]) => {
    const t = timeToSerial(int(h), int(m), int(s))
    if (t < 0) return ERR.num
    return t - Math.floor(t)
  }),
  YEAR: lift(1, 1, ([v]) => serialToDate(dateArg(v)).y),
  MONTH: lift(1, 1, ([v]) => serialToDate(dateArg(v)).m),
  DAY: lift(1, 1, ([v]) => serialToDate(dateArg(v)).d),
  HOUR: lift(1, 1, ([v]) => serialToParts(dateArg(v)).h),
  MINUTE: lift(1, 1, ([v]) => serialToParts(dateArg(v)).mi),
  SECOND: lift(1, 1, ([v]) => serialToParts(dateArg(v)).s),
  WEEKDAY: lift(1, 2, ([v, t]) => {
    const s = dateArg(v)
    const type = int(t, 1)
    const w = weekday(s) // 1 = domingo
    switch (type) {
      case 1:
      case 17:
        return w
      case 2:
      case 11:
        return ((w + 5) % 7) + 1
      case 3:
        return (w + 5) % 7
      case 12:
      case 13:
      case 14:
      case 15:
      case 16: {
        // 12 = semana desde el martes … 16 = desde el sábado
        const startDow = type - 10 // 2 = martes (en base 1 = domingo → lunes = 2)
        return ((w - startDow - 1 + 14) % 7) + 1
      }
    }
    return ERR.num
  }),
  WEEKNUM: lift(1, 2, ([v, t]) => {
    const s = Math.floor(dateArg(v))
    const type = int(t, 1)
    if (type === 21) {
      // ISO 8601
      const wd = ((weekday(s) + 5) % 7) + 1 // lunes = 1
      const thursday = s - wd + 4
      const y = serialToDate(thursday).y
      const jan1 = dateToSerial(y, 1, 1)!
      return Math.floor((thursday - jan1) / 7) + 1
    }
    const startMap: Record<number, number> = { 1: 1, 17: 1, 2: 2, 11: 2, 12: 3, 13: 4, 14: 5, 15: 6, 16: 7 }
    const start = startMap[type]
    if (!start) return ERR.num
    const y = serialToDate(s).y
    const jan1 = dateToSerial(y, 1, 1)!
    const offset = (weekday(jan1) - start + 7) % 7
    return Math.floor((s - jan1 + offset) / 7) + 1
  }),
  EDATE: lift(2, 2, ([d, m]) => edate(Math.floor(dateArg(d)), int(m))),
  EOMONTH: lift(2, 2, ([d, m]) => eomonth(Math.floor(dateArg(d)), int(m))),
  DATEDIF: lift(3, 3, ([a, b, u]) => {
    const s = Math.floor(dateArg(a))
    const e = Math.floor(dateArg(b))
    if (s > e) return ERR.num
    const unit = toText(u ?? null).toUpperCase()
    const ds = serialToDate(s)
    const de = serialToDate(e)
    let months = (de.y - ds.y) * 12 + (de.m - ds.m)
    if (de.d < ds.d) months--
    switch (unit) {
      case 'D':
        return e - s
      case 'M':
        return months
      case 'Y':
        return Math.floor(months / 12)
      case 'YM':
        return months % 12
      case 'MD': {
        let diff = de.d - ds.d
        if (diff < 0) {
          const pm = de.m === 1 ? 12 : de.m - 1
          const py = de.m === 1 ? de.y - 1 : de.y
          diff += daysInMonth(py, pm)
        }
        return diff
      }
      case 'YD': {
        let start = dateToSerial(de.y, ds.m, ds.d)!
        if (start > e) start = dateToSerial(de.y - 1, ds.m, ds.d)!
        return e - start
      }
    }
    return ERR.num
  }),
  NETWORKDAYS: {
    min: 2,
    max: 3,
    fn: (args, ctx, ev) => {
      const s = Math.floor(dateArg(scalarOf(ev(args[0]!), ctx)))
      const e = Math.floor(dateArg(scalarOf(ev(args[1]!), ctx)))
      const hol = holidaySet(args[2] ? ev(args[2]) : undefined, ctx)
      const [lo, hi, sign] = s <= e ? [s, e, 1] : [e, s, -1]
      if (hi - lo > 4_000_000) return ERR.num
      let n = 0
      for (let d = lo; d <= hi; d++) if (!isWeekend(d) && !hol.has(d)) n++
      return n * sign
    }
  },
  WORKDAY: {
    min: 2,
    max: 3,
    fn: (args, ctx, ev) => {
      let d = Math.floor(dateArg(scalarOf(ev(args[0]!), ctx)))
      let days = Math.trunc(toNumber(scalarOf(ev(args[1]!), ctx) ?? null))
      const hol = holidaySet(args[2] ? ev(args[2]) : undefined, ctx)
      const step = days < 0 ? -1 : 1
      while (days !== 0) {
        d += step
        if (d < 1 || d > MAX_SERIAL) return ERR.num
        if (!isWeekend(d) && !hol.has(d)) days -= step
      }
      return d
    }
  },
  DAYS: lift(2, 2, ([e, s]) => Math.floor(dateArg(e)) - Math.floor(dateArg(s))),
  DATEVALUE: lift(1, 1, ([v]) => {
    if (typeof v !== 'string') return ERR.value
    const p = parseLocaleDateTime(v)
    if (!p || p.serial < 1) return ERR.value
    return Math.floor(p.serial)
  }),
  TIMEVALUE: lift(1, 1, ([v]) => {
    if (typeof v !== 'string') return ERR.value
    const p = parseLocaleDateTime(v)
    if (!p) return ERR.value
    return p.serial - Math.floor(p.serial)
  })
}

export { collectNumbers }
