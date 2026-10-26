import type { Scalar } from '../../values'
import type { Node } from '../ast'
import { Throw, toMatrix, toScalar } from '../coerce'
import { isArr, isRef, type EvalContext, type Value } from '../types'

export interface FnImpl {
  min: number
  max: number
  volatile?: boolean
  /** Recibe los argumentos sin evaluar (para SI, SI.ERROR, ELEGIR…); `e` los evalúa. */
  fn(args: Node[], ctx: EvalContext, e: (n: Node) => Value, node: Node): Value
}

export type FnTable = Record<string, FnImpl>

export const MANY = 255

/** Función que evalúa todos sus argumentos antes de calcular. */
export function eager(min: number, max: number, f: (vals: Value[], ctx: EvalContext, args: Node[]) => Value, volatile = false): FnImpl {
  return {
    min,
    max,
    volatile,
    fn: (args, ctx, e) => f(args.map((a) => e(a)), ctx, args)
  }
}

/**
 * Función escalar que se aplica elemento a elemento si algún argumento es una matriz o un rango
 * de varias celdas (como Excel con matrices). `undefined` = argumento omitido; un argumento vacío
 * («;;») llega como null.
 */
export function lift(min: number, max: number, f: (s: (Scalar | undefined)[], ctx: EvalContext) => Scalar): FnImpl {
  return {
    min,
    max,
    fn: (args, ctx, e) => {
      const vals = args.map((a) => e(a))
      const multi = vals.some((v) => isArr(v) || (isRef(v) && (v.r1 !== v.r2 || v.c1 !== v.c2)))
      if (!multi) return f(vals.map((v) => (isRef(v) ? toScalar(v, ctx) : (v as Scalar))), ctx)
      const mats = vals.map((v) => (isArr(v) || isRef(v) ? toMatrix(v, ctx) : [[v as Scalar]]))
      const rows = Math.max(...mats.map((m) => m.length))
      const cols = Math.max(...mats.map((m) => m[0]?.length ?? 0))
      const out: Scalar[][] = []
      for (let r = 0; r < rows; r++) {
        const row: Scalar[] = []
        for (let c = 0; c < cols; c++) {
          const s = mats.map((m) => {
            const rr = m.length === 1 ? 0 : r
            const cc = (m[0]?.length ?? 0) === 1 ? 0 : c
            return m[rr]?.[cc] ?? null
          })
          try {
            row.push(f(s, ctx))
          } catch (err) {
            if (err instanceof Throw) row.push(err.e)
            else throw err
          }
        }
        out.push(row)
      }
      return { kind: 'arr', rows: out }
    }
  }
}

/**
 * Desplaza la coma decimal `d` posiciones (x·10^d) sin el error binario de multiplicar: se trabaja
 * con la mantisa y el exponente en texto. Vale también para números muy pequeños o muy grandes
 * (1,5E-7 o 1E+22), que en notación científica no admiten añadir otro exponente al texto.
 */
function shift(abs: number, d: number): number {
  if (abs === 0 || !Number.isFinite(abs)) return abs
  const [mant, exp = '0'] = abs.toExponential().split('e') as [string, string?]
  return Number(`${mant}e${Number(exp) + d}`)
}

/** Redondeo «a la mitad lejos de cero» con dígitos decimales (negativos: decenas, centenas…). */
export function roundHalfAway(x: number, digits: number): number {
  if (!Number.isFinite(x)) return x
  const d = Math.trunc(digits)
  const sign = x < 0 ? -1 : 1
  // Limpia el error binario (2,675 → 2,67499999…) a 15 cifras significativas antes de redondear.
  const abs = Number(Math.abs(x).toPrecision(15))
  const shifted = shift(abs, d)
  // Más decimales de los que caben en un número: no hay nada que redondear.
  if (!Number.isFinite(shifted)) return x
  const r = Math.round(shifted)
  // Math.round redondea .5 hacia arriba; con positivos coincide con «lejos de cero».
  return sign * shift(r, -d)
}

export function roundUp(x: number, digits: number): number {
  if (!Number.isFinite(x)) return x
  const d = Math.trunc(digits)
  const sign = x < 0 ? -1 : 1
  const abs = Number(Math.abs(x).toPrecision(15))
  const shifted = Number(shift(abs, d).toPrecision(15))
  if (!Number.isFinite(shifted)) return x
  return sign * shift(Math.ceil(shifted), -d)
}

export function roundDown(x: number, digits: number): number {
  if (!Number.isFinite(x)) return x
  const d = Math.trunc(digits)
  const sign = x < 0 ? -1 : 1
  const abs = Number(Math.abs(x).toPrecision(15))
  const shifted = Number(shift(abs, d).toPrecision(15))
  if (!Number.isFinite(shifted)) return x
  return sign * shift(Math.floor(shifted), -d)
}

/** Cociente limpio de error binario para MULTIPLO.SUPERIOR y similares. */
export const cleanQuotient = (a: number, b: number) => Number((a / b).toPrecision(15))
