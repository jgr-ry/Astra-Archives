import { ERROR_LITERALS, parseErrorLiteral, type XError } from '../values'
import type { Locale } from './ast'

export type Token =
  | { k: 'num'; v: number; pos: number; end: number }
  | { k: 'str'; v: string; pos: number; end: number }
  | { k: 'err'; v: XError; sheet?: string; pos: number; end: number }
  /** Referencia de celda o rango (con hoja opcional). text sin la hoja. */
  | { k: 'ref'; sheet?: string; text: string; pos: number; end: number }
  /** Identificador: función (si va seguido de «(») o nombre definido. */
  | { k: 'ident'; v: string; fn: boolean; sheet?: string; pos: number; end: number }
  /** Referencia estructurada: tabla y contenido entre corchetes. */
  | { k: 'struct'; table: string; spec: string; pos: number; end: number }
  | { k: 'op'; v: string; pos: number; end: number }
  | { k: 'punct'; v: '(' | ')' | '{' | '}' | ',' | ';' | '\\'; pos: number; end: number }
  /** Espacio entre dos referencias: operador de intersección. */
  | { k: 'isect'; pos: number; end: number }

export class FormulaSyntaxError extends Error {
  constructor(
    message: string,
    readonly pos: number
  ) {
    super(message)
  }
}

const SHEET_RE = /^(?:'((?:[^']|'')+)'|([A-Za-z_\u00C0-\uFFFF][\w.\u00C0-\uFFFF]*))!/
// Celda o rango de celdas, columnas o filas. La anticipación evita confundir «LOG10(» con una celda.
const CELL_AREA_RE = /^\$?[A-Za-z]{1,3}\$?\d{1,7}(?::\$?[A-Za-z]{1,3}\$?\d{1,7})?(?![\w.(\u00C0-\uFFFF[])/
const COL_AREA_RE = /^\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![\w.(\u00C0-\uFFFF])/
const ROW_AREA_RE = /^\$?\d{1,7}:\$?\d{1,7}(?![\w.(\u00C0-\uFFFF])/
const IDENT_RE = /^[A-Za-z_\u00C0-\uFFFF][\w.\u00C0-\uFFFF]*/

const isRefStart = (ch: string | undefined) => !!ch && /[A-Za-z$'_\u00C0-\uFFFF(\d]/.test(ch)

/** Divide el texto de una fórmula (sin el «=» inicial) en elementos. */
export function tokenize(src: string, loc: Locale): Token[] {
  const out: Token[] = []
  let i = 0
  const n = src.length
  const numRe =
    loc.decimal === ','
      ? /^(?:\d+(?:,\d*)?|,\d+)(?:[eE][+-]?\d+)?/
      : /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/

  const prevIsOperand = () => {
    const p = out[out.length - 1]
    if (!p) return false
    return p.k === 'ref' || p.k === 'ident' || p.k === 'struct' || (p.k === 'punct' && p.v === ')')
  }

  while (i < n) {
    const ch = src[i]!
    if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t') {
      const start = i
      while (i < n && /\s/.test(src[i]!)) i++
      // Intersección: «A1:B5 B2:C3» (espacio entre dos referencias).
      const p = out[out.length - 1]
      const operand = prevIsOperand() && !(p?.k === 'ident' && p.fn)
      if (operand && isRefStart(src[i]) && src[i] !== '(') out.push({ k: 'isect', pos: start, end: i })
      continue
    }
    const rest = src.slice(i)

    if (ch === '"') {
      let j = i + 1
      let s = ''
      for (;;) {
        if (j >= n) throw new FormulaSyntaxError('Falta cerrar las comillas de un texto.', i)
        if (src[j] === '"') {
          if (src[j + 1] === '"') {
            s += '"'
            j += 2
            continue
          }
          break
        }
        s += src[j]
        j++
      }
      out.push({ k: 'str', v: s, pos: i, end: j + 1 })
      i = j + 1
      continue
    }

    if (ch === '#') {
      const up = rest.toUpperCase()
      const lit = ERROR_LITERALS.find((l) => up.startsWith(l))
      if (!lit) throw new FormulaSyntaxError('Valor de error no reconocido.', i)
      out.push({ k: 'err', v: parseErrorLiteral(lit)!, pos: i, end: i + lit.length })
      i += lit.length
      continue
    }

    // Prefijo de hoja: Hoja1!A1, 'Mi hoja'!A1:B2, Hoja1!Nombre
    const sm = SHEET_RE.exec(rest)
    if (sm && !(sm[2] && /^(TRUE|FALSE)$/i.test(sm[2]))) {
      const sheet = sm[1] !== undefined ? sm[1].replace(/''/g, "'") : sm[2]!
      const after = rest.slice(sm[0].length)
      const area = CELL_AREA_RE.exec(after) ?? COL_AREA_RE.exec(after) ?? ROW_AREA_RE.exec(after)
      if (area) {
        out.push({ k: 'ref', sheet, text: area[0], pos: i, end: i + sm[0].length + area[0].length })
        i += sm[0].length + area[0].length
        continue
      }
      const eUp = after.toUpperCase()
      const lit = ERROR_LITERALS.find((l) => eUp.startsWith(l))
      if (lit) {
        out.push({ k: 'err', v: parseErrorLiteral(lit)!, sheet, pos: i, end: i + sm[0].length + lit.length })
        i += sm[0].length + lit.length
        continue
      }
      const id = IDENT_RE.exec(after)
      if (id) {
        out.push({ k: 'ident', v: id[0], fn: false, sheet, pos: i, end: i + sm[0].length + id[0].length })
        i += sm[0].length + id[0].length
        continue
      }
      throw new FormulaSyntaxError('Después del nombre de la hoja falta una referencia.', i)
    }

    const area = CELL_AREA_RE.exec(rest) ?? COL_AREA_RE.exec(rest) ?? (prevIsOperand() ? null : ROW_AREA_RE.exec(rest))
    if (area) {
      out.push({ k: 'ref', text: area[0], pos: i, end: i + area[0].length })
      i += area[0].length
      continue
    }

    const num = /[\d.,]/.test(ch) ? numRe.exec(rest) : null
    if (num && num[0] !== loc.decimal) {
      const text = loc.decimal === ',' ? num[0].replace(',', '.') : num[0]
      out.push({ k: 'num', v: Number(text), pos: i, end: i + num[0].length })
      i += num[0].length
      continue
    }

    if (ch === '[') {
      // «[@Col]» o «[[#Esta fila];[Col]]» sin nombre de tabla (dentro de la propia tabla).
      const end = matchBracket(src, i)
      out.push({ k: 'struct', table: '', spec: src.slice(i + 1, end), pos: i, end: end + 1 })
      i = end + 1
      continue
    }

    const id = IDENT_RE.exec(rest)
    if (id) {
      const j = i + id[0].length
      if (src[j] === '[') {
        const end = matchBracket(src, j)
        out.push({ k: 'struct', table: id[0], spec: src.slice(j + 1, end), pos: i, end: end + 1 })
        i = end + 1
        continue
      }
      const fn = src[j] === '('
      out.push({ k: 'ident', v: id[0], fn, pos: i, end: j })
      i = j
      continue
    }

    const two = src.slice(i, i + 2)
    if (two === '<>' || two === '<=' || two === '>=') {
      out.push({ k: 'op', v: two, pos: i, end: i + 2 })
      i += 2
      continue
    }
    if ('+-*/^&=<>%:'.includes(ch)) {
      out.push({ k: 'op', v: ch, pos: i, end: i + 1 })
      i++
      continue
    }
    if ('(){},;\\'.includes(ch)) {
      out.push({ k: 'punct', v: ch as '(', pos: i, end: i + 1 })
      i++
      continue
    }
    throw new FormulaSyntaxError(`Carácter no válido «${ch}».`, i)
  }
  return out
}

function matchBracket(src: string, start: number): number {
  let depth = 0
  for (let j = start; j < src.length; j++) {
    const c = src[j]
    if (c === "'") {
      j++ // carácter de escape dentro de referencias estructuradas
      continue
    }
    if (c === '[') depth++
    else if (c === ']') {
      depth--
      if (depth === 0) return j
    }
  }
  throw new FormulaSyntaxError('Falta cerrar un corchete.', start)
}
