import { formatGeneral, parseInput, parseLocaleNumber } from '../format'
import { ERR, XError, isError, type Scalar } from '../values'
import { isArr, isRef, type EvalContext, type RefValue, type Value } from './types'

/** Lanza un error de Excel desde cualquier punto de una función; el evaluador lo recoge. */
export class Throw {
  constructor(readonly e: XError) {}
}
export const fail = (e: XError): never => {
  throw new Throw(e)
}

/** Recorta un rango de columnas o filas completas al área usada de la hoja. */
export function clipRef(ref: RefValue, ctx: EvalContext): RefValue | null {
  const used = ctx.used(ref.sid)
  if (!used) return null
  const r2 = Math.min(ref.r2, used.r2)
  const c2 = Math.min(ref.c2, used.c2)
  if (r2 < ref.r1 || c2 < ref.c1) return null
  return { ...ref, r2, c2 }
}

/** Valor único: celda de una referencia de 1×1, primer elemento de matriz, o intersección implícita. */
export function toScalar(v: Value, ctx: EvalContext): Scalar {
  if (isRef(v)) {
    if (v.r1 === v.r2 && v.c1 === v.c2) return ctx.get(v.sid, v.r1, v.c1)
    // Intersección implícita con la fila o columna de la celda que se calcula.
    if (v.c1 === v.c2 && ctx.sid === v.sid && ctx.row >= v.r1 && ctx.row <= v.r2) return ctx.get(v.sid, ctx.row, v.c1)
    if (v.r1 === v.r2 && ctx.sid === v.sid && ctx.col >= v.c1 && ctx.col <= v.c2) return ctx.get(v.sid, v.r1, ctx.col)
    return ERR.value
  }
  if (isArr(v)) return v.rows[0]?.[0] ?? null
  return v
}

/** Primer elemento (sin intersección implícita): para argumentos de funciones escalares dentro de matrices. */
export function firstScalar(v: Value, ctx: EvalContext): Scalar {
  if (isRef(v)) return ctx.get(v.sid, v.r1, v.c1)
  if (isArr(v)) return v.rows[0]?.[0] ?? null
  return v
}

/** Texto a número como Excel en es-ES: «1,5», «50 %», «3 €», «01/02/2026». null si no se puede. */
export function textToNumber(s: string): number | null {
  const t = s.trim()
  if (!t) return null
  const n = parseLocaleNumber(t)
  if (n !== null) return n
  const p = parseInput(t)
  if (typeof p.value === 'number') return p.value
  return null
}

export function toNumber(v: Scalar): number {
  if (v === null) return 0
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  if (isError(v)) return fail(v)
  const n = textToNumber(v)
  if (n === null) return fail(ERR.value)
  return n
}

/**
 * Número convertido a texto dentro de una fórmula (="Total: "&A1, LARGO, CONCATENAR…): como
 * Excel, con hasta 15 cifras significativas y sin el límite de ancho de una celda, así que
 * 1234567890123 no pasa a «1,23457E+12» ni 1/3 pierde decimales.
 */
export function numberToText(n: number): string {
  if (!Number.isFinite(n)) return formatGeneral(n)
  const x = Number(n.toPrecision(15))
  if (x === 0) return '0'
  const abs = Math.abs(x)
  if (abs >= 1e15 || abs < 1e-9) {
    const [m, e] = x.toExponential().split('e') as [string, string]
    const exp = Number(e)
    return `${m.replace('.', ',')}E${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`
  }
  return String(x).replace('.', ',')
}

export function toText(v: Scalar): string {
  if (v === null) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'boolean') return v ? 'VERDADERO' : 'FALSO'
  if (typeof v === 'number') return numberToText(v)
  return fail(v)
}

export function toBool(v: Scalar): boolean {
  if (v === null) return false
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  if (isError(v)) return fail(v)
  const up = v.trim().toUpperCase()
  if (up === 'VERDADERO' || up === 'TRUE') return true
  if (up === 'FALSO' || up === 'FALSE') return false
  return fail(ERR.value)
}

export const checkErr = (v: Scalar): Scalar => (isError(v) ? fail(v) : v)

/** Valores de un argumento como matriz 2D (referencias leídas celda a celda). */
export function toMatrix(v: Value, ctx: EvalContext): Scalar[][] {
  if (isArr(v)) return v.rows
  if (isRef(v)) {
    const ref = v.r2 - v.r1 > 100000 || v.c2 - v.c1 > 1000 ? clipRef(v, ctx) : v
    if (!ref) return [[null]]
    const out: Scalar[][] = []
    for (let r = ref.r1; r <= ref.r2; r++) {
      const row: Scalar[] = []
      for (let c = ref.c1; c <= ref.c2; c++) row.push(ctx.get(ref.sid, r, c))
      out.push(row)
    }
    return out
  }
  return [[v]]
}

export function dims(v: Value): { rows: number; cols: number } {
  if (isArr(v)) return { rows: v.rows.length, cols: v.rows[0]?.length ?? 0 }
  if (isRef(v)) return { rows: v.r2 - v.r1 + 1, cols: v.c2 - v.c1 + 1 }
  return { rows: 1, cols: 1 }
}

/**
 * Recorre los valores de un argumento al estilo de SUMA: en referencias y matrices solo cuentan
 * los números (el texto y los lógicos se ignoran, los errores se propagan); los valores escritos
 * directamente como argumento se convierten («5» suma 5, VERDADERO suma 1).
 */
export function eachNumber(args: Value[], ctx: EvalContext, cb: (n: number) => void, opts: { countA?: boolean } = {}) {
  for (const a of args) {
    if (isRef(a)) {
      ctx.each(a.sid, a, (v) => {
        if (typeof v === 'number') cb(v)
        else if (isError(v)) fail(v)
        else if (opts.countA && v !== null) cb(typeof v === 'boolean' ? (v ? 1 : 0) : 0)
      })
    } else if (isArr(a)) {
      for (const row of a.rows)
        for (const v of row) {
          if (typeof v === 'number') cb(v)
          else if (isError(v)) fail(v)
          else if (opts.countA && v !== null) cb(typeof v === 'boolean' ? (v ? 1 : 0) : 0)
        }
    } else if (a !== null) {
      cb(toNumber(a))
    }
  }
}

export function collectNumbers(args: Value[], ctx: EvalContext, opts?: { countA?: boolean }): number[] {
  const out: number[] = []
  eachNumber(args, ctx, (n) => out.push(n), opts)
  return out
}

/** Lista plana de valores de un argumento (por filas). */
export function flatValues(v: Value, ctx: EvalContext): Scalar[] {
  return toMatrix(v, ctx).flat()
}

// ─── Comparación ────────────────────────────────────────────────────────────

/**
 * Igualdad de números como Excel: se comparan con 15 cifras significativas, así que
 * 0,1+0,2 = 0,3 es VERDADERO aunque en binario difieran en el último bit.
 */
export function numEquals(a: number, b: number): boolean {
  if (a === b) return true
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false
  // Solo merece la pena redondear si la diferencia es del orden del error binario.
  if (Math.abs(a - b) > Math.max(Math.abs(a), Math.abs(b)) * 1e-13) return false
  return Number(a.toPrecision(15)) === Number(b.toPrecision(15))
}

const rank = (v: Scalar) => (typeof v === 'number' ? 1 : typeof v === 'string' ? 2 : typeof v === 'boolean' ? 3 : 0)

/** Compara como los operadores de Excel: números < texto < lógicos; texto sin distinguir mayúsculas. */
export function compare(a: Scalar, b: Scalar): number {
  if (a === null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0
  if (b === null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0
  const ra = rank(a)
  const rb = rank(b)
  if (ra !== rb) return ra - rb
  if (typeof a === 'number') return numEquals(a, b as number) ? 0 : a < (b as number) ? -1 : 1
  if (typeof a === 'string') {
    const x = a.toLocaleLowerCase('es')
    const y = (b as string).toLocaleLowerCase('es')
    return x === y ? 0 : x.localeCompare(y, 'es') < 0 ? -1 : 1
  }
  if (typeof a === 'boolean') return a === b ? 0 : a ? 1 : -1
  return 0
}

/** Igualdad para búsquedas (BUSCARV exacto, COINCIDIR 0): sin conversión de tipos. */
export function lookupEquals(a: Scalar, b: Scalar): boolean {
  if (a === null || b === null) return a === b || (a === null && b === '') || (b === null && a === '')
  if (typeof a !== typeof b) return false
  if (typeof a === 'string') return a.toLocaleLowerCase('es') === (b as string).toLocaleLowerCase('es')
  if (typeof a === 'number') return numEquals(a, b as number)
  return a === b
}

// ─── Criterios (SUMAR.SI, CONTAR.SI…) ─────────────────────────────────────

export type Criterion = (v: Scalar) => boolean

export function wildcardRegex(pattern: string): RegExp {
  let re = ''
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!
    if (ch === '~' && i + 1 < pattern.length && '*?~'.includes(pattern[i + 1]!)) {
      re += '\\' + pattern[i + 1]
      i++
    } else if (ch === '*') re += '[\\s\\S]*'
    else if (ch === '?') re += '[\\s\\S]'
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`, 'i')
}

export const hasWildcards = (s: string) => /(^|[^~])[*?]/.test(s)

export function makeCriterion(crit: Scalar): Criterion {
  if (isError(crit)) return (v) => isError(v) && v.code === crit.code
  // Como Excel: el criterio 5 también cuenta el texto «5».
  if (typeof crit === 'number') return (v) => (typeof v === 'number' ? numEquals(v, crit) : typeof v === 'string' && textToNumber(v) === crit)
  if (typeof crit === 'boolean') return (v) => v === crit
  if (crit === null) return (v) => v === null || v === ''
  const m = /^(<=|>=|<>|=|<|>)?([\s\S]*)$/.exec(crit)!
  const op = m[1] ?? '='
  const rhs = m[2]!
  if (op === '=' && rhs === '') return (v) => v === null || v === ''
  if (op === '<>' && rhs === '') return (v) => v !== null && v !== ''
  const num = textToNumber(rhs)
  const errLit = /^#/.test(rhs) ? rhs.toUpperCase() : null
  const upr = rhs.toUpperCase()
  const boolV = upr === 'VERDADERO' || upr === 'TRUE' ? true : upr === 'FALSO' || upr === 'FALSE' ? false : null
  if (num !== null) {
    return (v) => {
      if (typeof v !== 'number') {
        // «=5» también cuenta el texto «5» (como Excel); «<>5» cuenta todo lo que no sea 5.
        const asNum = typeof v === 'string' ? textToNumber(v) : null
        if (op === '=') return asNum === num
        if (op === '<>') return asNum !== num
        return false
      }
      switch (op) {
        case '=':
          return numEquals(v, num)
        case '<>':
          return !numEquals(v, num)
        case '<':
          return v < num
        case '>':
          return v > num
        case '<=':
          return v <= num
        case '>=':
          return v >= num
      }
      return false
    }
  }
  if (boolV !== null) {
    return (v) => (op === '<>' ? v !== boolV : op === '=' ? v === boolV : false)
  }
  if (errLit) {
    return (v) => {
      const is = isError(v) && (v.code === errLit || v.toString() === errLit)
      return op === '<>' ? !is : is
    }
  }
  if (op === '=' || op === '<>') {
    const re = hasWildcards(rhs) || rhs.includes('~') ? wildcardRegex(rhs) : null
    const low = rhs.toLocaleLowerCase('es')
    const eq = (v: Scalar) => {
      if (typeof v !== 'string') return false
      return re ? re.test(v) : v.toLocaleLowerCase('es') === low
    }
    return op === '=' ? eq : (v) => !eq(v)
  }
  // < > con texto: comparación alfabética solo con textos.
  return (v) => {
    if (typeof v !== 'string') return false
    const c = compare(v, rhs)
    return op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0
  }
}
