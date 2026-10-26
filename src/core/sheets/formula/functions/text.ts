import { formatCodeFromEs, formatValue } from '../../format'
import { ERR, isError, type Scalar } from '../../values'
import { fail, textToNumber, toBool, toMatrix, toNumber, toText } from '../coerce'
import { isArr, isRef, type Value } from '../types'
import { MANY, eager, lift, type FnTable } from './helpers'

const MAX_TEXT = 32767

const str = (v: Scalar | undefined, def?: string): string => {
  if (v === undefined) {
    if (def === undefined) return fail(ERR.value)
    return def
  }
  return toText(v)
}
const int = (v: Scalar | undefined, def: number): number => (v === undefined || v === null ? def : Math.trunc(toNumber(v)))
const limit = (s: string) => (s.length > MAX_TEXT ? fail(ERR.value) : s)

/** Todos los valores de los argumentos como texto (rangos incluidos, por filas). */
function texts(vals: Value[], ctx: Parameters<typeof toMatrix>[1]): string[] {
  const out: string[] = []
  for (const v of vals) {
    if (isRef(v) || isArr(v)) for (const row of toMatrix(v, ctx)) for (const x of row) out.push(toText(x))
    else out.push(toText(v))
  }
  return out
}

/** Primera letra de cada palabra en mayúscula (NOMPROPIO): una «palabra» empieza tras cualquier no-letra. */
function proper(s: string): string {
  let out = ''
  let prevLetter = false
  for (const ch of s) {
    const isLetter = ch.toLocaleLowerCase('es') !== ch.toLocaleUpperCase('es')
    out += isLetter ? (prevLetter ? ch.toLocaleLowerCase('es') : ch.toLocaleUpperCase('es')) : ch
    prevLetter = isLetter
  }
  return out
}

export const TEXT: FnTable = {
  CONCAT: eager(1, MANY, (vals, ctx) => limit(texts(vals, ctx).join(''))),
  CONCATENATE: lift(1, MANY, (s) => limit(s.map((x) => str(x ?? null)).join(''))),
  TEXTJOIN: eager(3, MANY, (vals, ctx) => {
    const delim = texts([vals[0]!], ctx)
    const ignore = toBool(isRef(vals[1]) ? ctx.get(vals[1].sid, vals[1].r1, vals[1].c1) : (vals[1] as Scalar))
    const parts = texts(vals.slice(2), ctx).filter((t) => !ignore || t !== '')
    let out = ''
    parts.forEach((p, i) => {
      if (i) out += delim.length ? delim[(i - 1) % delim.length] : ''
      out += p
    })
    return limit(out)
  }),
  LEFT: lift(1, 2, ([t, n]) => {
    const k = int(n, 1)
    if (k < 0) return ERR.value
    return Array.from(str(t)).slice(0, k).join('')
  }),
  RIGHT: lift(1, 2, ([t, n]) => {
    const k = int(n, 1)
    if (k < 0) return ERR.value
    const a = Array.from(str(t))
    return k === 0 ? '' : a.slice(Math.max(0, a.length - k)).join('')
  }),
  MID: lift(3, 3, ([t, s, n]) => {
    const start = int(s, 1)
    const k = int(n, 0)
    if (start < 1 || k < 0) return ERR.value
    return Array.from(str(t))
      .slice(start - 1, start - 1 + k)
      .join('')
  }),
  LEN: lift(1, 1, ([t]) => str(t).length),
  LOWER: lift(1, 1, ([t]) => str(t).toLocaleLowerCase('es')),
  UPPER: lift(1, 1, ([t]) => str(t).toLocaleUpperCase('es')),
  PROPER: lift(1, 1, ([t]) => proper(str(t))),
  TRIM: lift(1, 1, ([t]) => str(t).replace(/ +/g, ' ').trim()),
  CLEAN: lift(1, 1, ([t]) => str(t).replace(/[\x00-\x1f]/g, '')),
  SUBSTITUTE: lift(3, 4, ([t, o, nw, inst]) => {
    const text = str(t)
    const old = str(o)
    const rep = str(nw)
    if (!old) return text
    if (inst === undefined || inst === null) return limit(text.split(old).join(rep))
    const k = int(inst, 1)
    if (k < 1) return ERR.value
    let idx = -1
    for (let i = 0; i < k; i++) {
      idx = text.indexOf(old, idx + 1)
      if (idx < 0) return text
    }
    return limit(text.slice(0, idx) + rep + text.slice(idx + old.length))
  }),
  REPLACE: lift(4, 4, ([t, s, n, nw]) => {
    const text = str(t)
    const start = int(s, 1)
    const k = int(n, 0)
    if (start < 1 || k < 0) return ERR.value
    return limit(text.slice(0, start - 1) + str(nw) + text.slice(start - 1 + k))
  }),
  FIND: lift(2, 3, ([f, t, s]) => {
    const find = str(f)
    const text = str(t)
    const start = int(s, 1)
    if (start < 1 || start > text.length + 1) return ERR.value
    const i = text.indexOf(find, start - 1)
    return i < 0 ? ERR.value : i + 1
  }),
  SEARCH: lift(2, 3, ([f, t, s]) => {
    const find = str(f)
    const text = str(t)
    const start = int(s, 1)
    if (start < 1 || start > text.length + 1) return ERR.value
    let re = ''
    for (let i = 0; i < find.length; i++) {
      const ch = find[i]!
      if (ch === '~' && i + 1 < find.length && '*?~'.includes(find[i + 1]!)) {
        re += '\\' + find[++i]
      } else if (ch === '*') re += '[\\s\\S]*?'
      else if (ch === '?') re += '[\\s\\S]'
      else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
    const m = new RegExp(re, 'i').exec(text.slice(start - 1))
    return m ? m.index + start : ERR.value
  }),
  TEXT: lift(2, 2, ([v, f]) => {
    const code = formatCodeFromEs(str(f))
    let x = v ?? null
    if (isError(x)) return x
    if (typeof x === 'string') {
      const n = textToNumber(x)
      if (n !== null) x = n
    }
    if (typeof x === 'boolean') return x ? 'VERDADERO' : 'FALSO'
    return formatValue(x, code).text
  }),
  VALUE: lift(1, 1, ([v]) => {
    const x = v ?? null
    if (typeof x === 'number') return x
    if (x === null) return 0
    if (typeof x === 'boolean') return ERR.value
    if (isError(x)) return x
    const n = textToNumber(x)
    return n === null ? ERR.value : n
  }),
  REPT: lift(2, 2, ([t, n]) => {
    const k = int(n, 0)
    const s = str(t)
    if (k < 0 || s.length * k > MAX_TEXT) return ERR.value
    return s.repeat(k)
  }),
  EXACT: lift(2, 2, ([a, b]) => str(a) === str(b)),
  CHAR: lift(1, 1, ([n]) => {
    const k = int(n, 0)
    if (k < 1 || k > 255) return ERR.value
    // Página de códigos 1252 de Windows (la que usa Excel en España).
    const cp1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ'
    if (k >= 128 && k <= 159) return cp1252[k - 128]!
    return String.fromCharCode(k)
  }),
  CODE: lift(1, 1, ([t]) => {
    const s = str(t)
    if (!s) return ERR.value
    const ch = s[0]!
    const cp1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ'
    const i = cp1252.indexOf(ch)
    if (i >= 0) return 128 + i
    const c = ch.charCodeAt(0)
    return c <= 255 ? c : 63
  }),
  T: lift(1, 1, ([v]) => (typeof v === 'string' ? v : isError(v) ? v : '')),
  N: lift(1, 1, ([v]) => (typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : isError(v) ? v : 0))
}
