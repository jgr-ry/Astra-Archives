/**
 * Renderizador de códigos de formato de número de Excel con la configuración regional es-ES
 * (coma decimal, punto de miles, nombres de meses y días en español).
 *
 * Los códigos se guardan en el archivo en su forma canónica («#,##0.00», «dd/mm/yyyy»); en la
 * interfaz se muestran y se aceptan también en la forma española («#.##0,00», «dd/mm/aaaa»).
 */
import { DAYS_ES, DAYS_ES_SHORT, MONTHS_ES, MONTHS_ES_SHORT, dateToSerial, serialToParts, timeToSerial } from './dates'
import { ERROR_ES, isError, type Scalar } from './values'

export const DEC = ','
export const THOUSANDS = '.'

export interface Formatted {
  text: string
  color?: string
  /** Posición del carácter de relleno «*» (formato contabilidad): el texto se reparte a los lados. */
  fillAt?: number
}

/** Formatos integrados de Excel por número (numFmtId) en la forma canónica. */
export const BUILTIN_FORMATS: Record<number, string> = {
  0: 'General',
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  9: '0%',
  10: '0.00%',
  11: '0.00E+00',
  12: '# ?/?',
  13: '# ??/??',
  14: 'dd/mm/yyyy',
  15: 'd-mmm-yy',
  16: 'd-mmm',
  17: 'mmm-yy',
  18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM',
  20: 'h:mm',
  21: 'h:mm:ss',
  22: 'dd/mm/yyyy h:mm',
  37: '#,##0 ;(#,##0)',
  38: '#,##0 ;[Red](#,##0)',
  39: '#,##0.00;(#,##0.00)',
  40: '#,##0.00;[Red](#,##0.00)',
  45: 'mm:ss',
  46: '[h]:mm:ss',
  47: 'mmss.0',
  48: '##0.0E+0',
  49: '@'
}

/** Formatos que ofrece la interfaz (canónicos). */
export const FORMAT_PRESETS = {
  general: 'General',
  number: '#,##0.00',
  integer: '#,##0',
  currency: '#,##0.00 "€"',
  accounting: '_-* #,##0.00 "€"_-;\\-* #,##0.00 "€"_-;_-* "-"?? "€"_-;_-@_-',
  percent: '0%',
  percent2: '0.00%',
  shortDate: 'dd/mm/yyyy',
  longDate: 'dddd, d" de "mmmm" de "yyyy',
  time: 'h:mm:ss',
  shortTime: 'h:mm',
  scientific: '0.00E+00',
  fraction: '# ?/?',
  text: '@'
} as const

const COLOR_NAMES: Record<string, string> = {
  BLACK: '#000000',
  NEGRO: '#000000',
  WHITE: '#ffffff',
  BLANCO: '#ffffff',
  RED: '#d0021b',
  ROJO: '#d0021b',
  GREEN: '#008a00',
  VERDE: '#008a00',
  BLUE: '#1f4fd8',
  AZUL: '#1f4fd8',
  YELLOW: '#b8a000',
  AMARILLO: '#b8a000',
  MAGENTA: '#c000c0',
  CYAN: '#008b8b',
  AGUAMARINA: '#008b8b'
}

// ─── Análisis de códigos ────────────────────────────────────────────────────

type Tok =
  | { k: 'lit'; v: string }
  | { k: 'digit'; v: '0' | '#' | '?' }
  | { k: 'dec' }
  | { k: 'comma' }
  | { k: 'pct' }
  | { k: 'exp'; sign: '+' | '-' }
  | { k: 'slash' }
  | { k: 'text' }
  | { k: 'fill'; v: string }
  | { k: 'skip'; v: string }
  | { k: 'date'; v: string }
  | { k: 'ampm'; v: string }
  | { k: 'elapsed'; v: 'h' | 'm' | 's'; n: number }

interface Section {
  toks: Tok[]
  color?: string
  cond?: { op: string; v: number }
  isDate: boolean
  isText: boolean
  hasNumber: boolean
  general: boolean
}

const cache = new Map<string, Section[]>()

function tokenizeSection(src: string): Section {
  const toks: Tok[] = []
  let color: string | undefined
  let cond: Section['cond']
  let i = 0
  let general = false
  while (i < src.length) {
    const ch = src[i]!
    const rest = src.slice(i)
    if (ch === '"') {
      const end = src.indexOf('"', i + 1)
      const v = end < 0 ? src.slice(i + 1) : src.slice(i + 1, end)
      toks.push({ k: 'lit', v })
      i = end < 0 ? src.length : end + 1
      continue
    }
    if (ch === '\\' || ch === '!') {
      toks.push({ k: 'lit', v: src[i + 1] ?? '' })
      i += 2
      continue
    }
    if (ch === '_') {
      toks.push({ k: 'skip', v: src[i + 1] ?? ' ' })
      i += 2
      continue
    }
    if (ch === '*') {
      toks.push({ k: 'fill', v: src[i + 1] ?? ' ' })
      i += 2
      continue
    }
    if (ch === '[') {
      const end = src.indexOf(']', i)
      const inner = end < 0 ? src.slice(i + 1) : src.slice(i + 1, end)
      i = end < 0 ? src.length : end + 1
      const up = inner.toUpperCase()
      const el = /^(H+|M+|S+)$/.exec(up)
      if (el) {
        toks.push({ k: 'elapsed', v: el[1]![0]!.toLowerCase() as 'h', n: el[1]!.length })
        continue
      }
      const cm = /^(<=|>=|<>|<|>|=)\s*(-?[\d.]+)$/.exec(inner)
      if (cm) {
        cond = { op: cm[1]!, v: Number(cm[2]) }
        continue
      }
      if (inner.startsWith('$')) {
        // [$€-C0A] → símbolo de moneda
        const sym = inner.slice(1).split('-')[0] ?? ''
        if (sym) toks.push({ k: 'lit', v: sym })
        continue
      }
      if (COLOR_NAMES[up]) color = COLOR_NAMES[up]
      else if (/^COLOR\s*\d+$/.test(up)) color = undefined
      continue
    }
    if (/^general/i.test(rest) || /^estándar/i.test(rest)) {
      general = true
      toks.push({ k: 'lit', v: '\u0000GENERAL' })
      i += /^general/i.test(rest) ? 7 : 8
      continue
    }
    if (/^(AM\/PM|A\/P|a\.\s?m\.\/p\.\s?m\.)/i.test(rest)) {
      const m = /^(AM\/PM|A\/P|a\.\s?m\.\/p\.\s?m\.)/i.exec(rest)!
      toks.push({ k: 'ampm', v: m[1]!.toUpperCase().startsWith('A/P') ? 'A/P' : 'AM/PM' })
      i += m[1]!.length
      continue
    }
    if (/^[Ee][+-]/.test(rest)) {
      toks.push({ k: 'exp', sign: rest[1] as '+' })
      i += 2
      continue
    }
    const dm = /^(y+|a+|m+|d+|h+|s+|e+|g+|b+)/i.exec(rest)
    if (dm && !/^e[+-]/i.test(rest)) {
      let v = dm[1]!.toLowerCase()
      if (v[0] === 'a') v = 'y'.repeat(v.length) // «aaaa» es el año en Excel en español
      if (v[0] === 'e') v = 'yyyy'
      if (v[0] === 'g' || v[0] === 'b') {
        i += dm[1]!.length
        continue
      }
      toks.push({ k: 'date', v })
      i += dm[1]!.length
      continue
    }
    if (ch === '0' || ch === '#' || ch === '?') {
      toks.push({ k: 'digit', v: ch })
      i++
      continue
    }
    if (ch === '.') {
      toks.push({ k: 'dec' })
      i++
      continue
    }
    if (ch === ',') {
      toks.push({ k: 'comma' })
      i++
      continue
    }
    if (ch === '%') {
      toks.push({ k: 'pct' })
      i++
      continue
    }
    if (ch === '/') {
      toks.push({ k: 'slash' })
      i++
      continue
    }
    if (ch === '@') {
      toks.push({ k: 'text' })
      i++
      continue
    }
    toks.push({ k: 'lit', v: ch })
    i++
  }
  // «m» después de «h» o antes de «s» son minutos.
  for (let j = 0; j < toks.length; j++) {
    const t = toks[j]!
    if (t.k !== 'date' || t.v[0] !== 'm' || t.v.length > 2) continue
    const prev = findDate(toks, j, -1)
    const next = findDate(toks, j, 1)
    if ((prev && (prev.v[0] === 'h' || prev.k === 'elapsed')) || (next && next.v[0] === 's')) t.v = t.v.length === 1 ? 'M' : 'MM'
  }
  const isDate = toks.some((t) => t.k === 'date' || t.k === 'elapsed')
  const hasNumber = toks.some((t) => t.k === 'digit')
  return { toks, color, cond, isDate, isText: toks.some((t) => t.k === 'text'), hasNumber, general }
}

function findDate(toks: Tok[], from: number, dir: 1 | -1): (Tok & { v: string }) | null {
  for (let j = from + dir; j >= 0 && j < toks.length; j += dir) {
    const t = toks[j]!
    if (t.k === 'date') return t
    if (t.k === 'elapsed') return { ...t, v: t.v } as Tok & { v: string }
  }
  return null
}

function splitSections(code: string): string[] {
  const out: string[] = []
  let cur = ''
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]!
    if (ch === '"') {
      const end = code.indexOf('"', i + 1)
      const part = end < 0 ? code.slice(i) : code.slice(i, end + 1)
      cur += part
      i += part.length - 1
      continue
    }
    if (ch === '\\') {
      cur += ch + (code[i + 1] ?? '')
      i++
      continue
    }
    if (ch === '[') {
      const end = code.indexOf(']', i)
      const part = end < 0 ? code.slice(i) : code.slice(i, end + 1)
      cur += part
      i += part.length - 1
      continue
    }
    if (ch === ';') {
      out.push(cur)
      cur = ''
      continue
    }
    cur += ch
  }
  out.push(cur)
  return out
}

function sections(code: string): Section[] {
  let s = cache.get(code)
  if (!s) {
    s = splitSections(code).map(tokenizeSection)
    if (cache.size > 2000) cache.clear()
    cache.set(code, s)
  }
  return s
}

export function isDateFormat(code: string | undefined): boolean {
  if (!code) return false
  const s = sections(code)[0]
  return !!s && s.isDate
}

export function isTextFormat(code: string | undefined): boolean {
  return !!code && code.trim() === '@'
}

// ─── General ────────────────────────────────────────────────────────────────

export function formatGeneral(v: number): string {
  if (!Number.isFinite(v)) return '#¡NUM!'
  if (v === 0) return '0'
  const abs = Math.abs(v)
  if (Number.isInteger(v) && abs < 1e11) return String(v)
  if (abs >= 1e11 || abs < 1e-9) {
    const [m, e] = v.toExponential(5).split('e') as [string, string]
    const mant = String(Number(m)).replace('.', DEC)
    const exp = Number(e)
    return `${mant}E${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`
  }
  // Hasta 10 cifras significativas, como una columna de ancho normal.
  const digits = abs >= 1 ? Math.max(1, 10 - Math.floor(Math.log10(abs))) : 10
  const s = String(Number(v.toFixed(Math.min(digits, 15))))
  if (s.includes('e')) return formatGeneral(Number(s))
  return s.replace('.', DEC)
}

// ─── Números ────────────────────────────────────────────────────────────────

function groupThousands(int: string): string {
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, THOUSANDS)
}

function gcdFraction(x: number, maxDen: number): [number, number] {
  // Mejor aproximación racional con denominador ≤ maxDen (fracciones continuas).
  let [h1, h0, k1, k0] = [1, 0, 0, 1]
  let b = x
  for (let i = 0; i < 64; i++) {
    const a = Math.floor(b)
    const h2 = a * h1 + h0
    const k2 = a * k1 + k0
    if (k2 > maxDen) break
    ;[h0, h1, k0, k1] = [h1, h2, k1, k2]
    if (Math.abs(b - a) < 1e-12) break
    b = 1 / (b - a)
  }
  return [h1, k1]
}

function fillDigits(pattern: Tok[], digits: string, leftAlign: boolean): string {
  // pattern: solo dígitos; digits: cifras a colocar. Para la parte entera se rellena por la derecha.
  const n = pattern.length
  let out = ''
  if (!leftAlign) {
    let di = digits.length - 1
    for (let p = n - 1; p >= 0; p--) {
      const d = (pattern[p] as { v: string }).v
      if (di >= 0) out = digits[di--]! + out
      else if (d === '0') out = '0' + out
      else if (d === '?') out = ' ' + out
    }
    if (di >= 0) out = digits.slice(0, di + 1) + out
    return out
  }
  for (let p = 0; p < n; p++) {
    const d = (pattern[p] as { v: string }).v
    const ch = digits[p]
    if (ch !== undefined && ch !== '') out += ch
    else if (d === '0') out += '0'
    else if (d === '?') out += ' '
  }
  return out
}

function formatNumberSection(v: number, sec: Section, signHandled: boolean): Formatted {
  const toks = sec.toks
  if (sec.general) {
    const g = formatGeneral(Math.abs(v))
    const text = toks.map((t) => (t.k === 'lit' ? (t.v === '\u0000GENERAL' ? g : t.v) : t.k === 'skip' ? ' ' : '')).join('')
    return { text: (v < 0 && !signHandled ? '-' : '') + text, color: sec.color }
  }
  let pct = 0
  let scale = 0
  const firstDigit = toks.findIndex((t) => t.k === 'digit')
  let lastDigit = -1
  for (let j = toks.length - 1; j >= 0; j--)
    if (toks[j]!.k === 'digit') {
      lastDigit = j
      break
    }
  const decIdx = toks.findIndex((t, j) => t.k === 'dec' && j > firstDigit - 1 && j <= lastDigit + 1)
  const expIdx = toks.findIndex((t) => t.k === 'exp')
  const slashIdx = toks.findIndex((t) => t.k === 'slash')
  let thousands = false
  for (let j = 0; j < toks.length; j++) {
    const t = toks[j]!
    if (t.k === 'pct') pct++
    if (t.k === 'comma') {
      // Coma entre dígitos: separador de miles. Coma al final de los dígitos: divide entre 1000.
      const before = j > firstDigit && j < lastDigit
      const intEnd = decIdx >= 0 ? decIdx : expIdx >= 0 ? expIdx : lastDigit + 1
      if (before && j < intEnd) thousands = true
      else if (j >= intEnd - 1 && (decIdx < 0 || j < decIdx || j > lastDigit)) {
        if (j > firstDigit) scale++
      }
    }
  }
  let x = Math.abs(v) * Math.pow(100, pct) / Math.pow(1000, scale)
  const neg = v < 0 && !signHandled

  if (firstDigit < 0) {
    // Sin dígitos: solo literales (p. ej. «"cero"»).
    const text = toks.map((t) => (t.k === 'lit' ? t.v : t.k === 'skip' ? ' ' : t.k === 'pct' ? '%' : '')).join('')
    return withFill(toks, (neg ? '-' : '') + text, sec.color)
  }

  const isDigitTok = (t: Tok) => t.k === 'digit'

  // Fracciones «# ?/?» o «?/8».
  if (slashIdx > 0) {
    const denToks = toks.slice(slashIdx + 1).filter(isDigitTok)
    const fixedDen = (() => {
      const m = toks
        .slice(slashIdx + 1)
        .map((t) => (t.k === 'lit' && /\d/.test(t.v) ? t.v : t.k === 'digit' && t.v === '0' ? '' : ''))
        .join('')
      return m ? Number(m) : 0
    })()
    // ¿Hay parte entera? Dígitos antes de un literal espacio que preceden al numerador.
    let numStart = slashIdx - 1
    while (numStart > 0 && toks[numStart - 1]!.k === 'digit') numStart--
    const hasInt = toks.slice(0, numStart).some(isDigitTok)
    let int = hasInt ? Math.floor(x) : 0
    const frac = hasInt ? x - int : x
    let num: number
    let den: number
    if (fixedDen) {
      den = fixedDen
      num = Math.round(frac * den)
    } else {
      const maxDen = Math.pow(10, Math.max(1, denToks.length)) - 1
      ;[num, den] = gcdFraction(frac, maxDen)
    }
    if (num === den && hasInt) {
      int += 1
      num = 0
    }
    let out = ''
    for (let j = 0; j < toks.length; j++) {
      const t = toks[j]!
      if (j < numStart) {
        if (t.k === 'digit') {
          // Bloque de dígitos enteros completo.
          let e = j
          while (e < numStart && toks[e]!.k === 'digit') e++
          const intTxt = int === 0 && num !== 0 ? '' : String(int)
          out += fillDigits(toks.slice(j, e), intTxt, false)
          j = e - 1
        } else out += tokText(t)
      } else if (j < slashIdx) {
        if (t.k === 'digit') {
          let e = j
          while (e < slashIdx && toks[e]!.k === 'digit') e++
          out += num === 0 && hasInt ? ' '.repeat(e - j) : fillDigits(toks.slice(j, e), String(num), false)
          j = e - 1
        } else out += tokText(t)
      } else if (j === slashIdx) out += num === 0 && hasInt ? ' ' : '/'
      else if (t.k === 'digit') {
        let e = j
        while (e < toks.length && toks[e]!.k === 'digit') e++
        const d = String(den)
        out += num === 0 && hasInt ? ' '.repeat(e - j) : d.padEnd(e - j, ' ')
        j = e - 1
      } else if (!(t.k === 'lit' && /\d/.test(t.v))) out += tokText(t)
      else out += t.v
    }
    if (int === 0 && num === 0) out = out.replace(/^(\s*)\s/, '$10').trimEnd() || '0'
    return withFill(toks, (neg ? '-' : '') + out, sec.color)
  }

  // Científico.
  let expPart = ''
  if (expIdx >= 0) {
    const intToks = toks.slice(0, decIdx >= 0 ? decIdx : expIdx).filter(isDigitTok)
    const fracToks = decIdx >= 0 ? toks.slice(decIdx + 1, expIdx).filter(isDigitTok) : []
    const expToks = toks.slice(expIdx + 1).filter(isDigitTok)
    let e = x === 0 ? 0 : Math.floor(Math.log10(x))
    const step = intToks.length > 1 && intToks[0] && (intToks[0] as { v: string }).v === '#' ? intToks.length : 1
    if (step > 1) e = Math.floor(e / step) * step
    else e = e - (intToks.length - 1)
    let m = x / Math.pow(10, e)
    m = Number(m.toFixed(fracToks.length))
    if (m >= Math.pow(10, Math.max(1, step > 1 ? step : intToks.length))) {
      m /= 10
      e += 1
    }
    const [mi, mf = ''] = m.toFixed(fracToks.length).split('.')
    const sign = e < 0 ? '-' : (toks[expIdx] as { sign: string }).sign === '+' ? '+' : ''
    expPart = `E${sign}${fillDigits(expToks, String(Math.abs(e)), false)}`
    const intTxt = fillDigits(intToks, mi === '0' && intToks.every((t) => (t as { v: string }).v !== '0') ? '' : mi!, false)
    const fracTxt = fillDigits(fracToks, mf, true)
    let out = ''
    let placedNumber = false
    for (let j = 0; j < toks.length; j++) {
      const t = toks[j]!
      if (j > expIdx && t.k === 'digit') continue
      if (t.k === 'digit' || t.k === 'dec' || t.k === 'comma') {
        if (!placedNumber) {
          out += intTxt + (fracToks.length || decIdx >= 0 ? DEC + fracTxt : '')
          placedNumber = true
        }
        continue
      }
      if (t.k === 'exp') {
        out += expPart
        continue
      }
      out += tokText(t)
    }
    return withFill(toks, (neg ? '-' : '') + out, sec.color)
  }

  // Decimal normal.
  const intEndIdx = decIdx >= 0 ? decIdx : lastDigit + 1
  const intToks = toks.slice(0, intEndIdx).filter(isDigitTok)
  const fracToks = decIdx >= 0 ? toks.slice(decIdx + 1).filter(isDigitTok) : []
  const decimals = fracToks.length
  const fixed = x.toFixed(Math.min(decimals, 20))
  let [ip, fp = ''] = fixed.split('.') as [string, string?]
  if (/e/.test(ip)) ip = BigInt(Math.round(x)).toString()
  // Decimales: quita los ceros finales donde el patrón es «#» (o los cambia por espacio con «?»).
  let fracTxt = fp
  {
    let keep = decimals
    while (keep > 0 && fracTxt[keep - 1] === '0' && (fracToks[keep - 1] as { v: string }).v !== '0') keep--
    fracTxt =
      fracTxt.slice(0, keep) +
      fracToks
        .slice(keep)
        .map((t) => ((t as { v: string }).v === '?' ? ' ' : ''))
        .join('')
  }
  const allOptional = intToks.every((t) => (t as { v: string }).v !== '0')
  let intTxt = fillDigits(intToks, ip === '0' && allOptional ? '' : ip, false)
  if (thousands) {
    const lead = /^ */.exec(intTxt)![0]
    intTxt = lead + groupThousands(intTxt.slice(lead.length))
  }
  let out = ''
  let placedInt = false
  for (let j = 0; j < toks.length; j++) {
    const t = toks[j]!
    if (t.k === 'digit' || t.k === 'comma') {
      if (j < intEndIdx && t.k === 'digit' && !placedInt) {
        out += intTxt
        placedInt = true
      }
      continue
    }
    if (t.k === 'dec' && j === decIdx) {
      if (!placedInt) {
        out += intTxt
        placedInt = true
      }
      out += DEC + fracTxt
      continue
    }
    out += tokText(t)
  }
  const nonZero = /[1-9]/.test(intTxt + fracTxt)
  return withFill(toks, (neg && nonZero ? '-' : '') + out, sec.color)
}

function tokText(t: Tok): string {
  switch (t.k) {
    case 'lit':
      return t.v
    case 'skip':
      return ' '
    case 'pct':
      return '%'
    case 'dec':
      return DEC
    case 'comma':
      return ''
    case 'slash':
      return '/'
    case 'fill':
      return '\u0001'
    default:
      return ''
  }
}

function withFill(_toks: Tok[], text: string, color?: string): Formatted {
  const at = text.indexOf('\u0001')
  if (at < 0) return color ? { text, color } : { text }
  const clean = text.slice(0, at) + text.slice(at + 1).replace(/\u0001/g, '')
  return color ? { text: clean, color, fillAt: at } : { text: clean, fillAt: at }
}

// ─── Fechas ─────────────────────────────────────────────────────────────────

function formatDateSection(v: number, sec: Section): Formatted {
  if (v < 0 || v > 2958465.99999) return { text: '#'.repeat(8) }
  const hasAmPm = sec.toks.some((t) => t.k === 'ampm')
  // Decimales de segundo: «ss.0».
  let fracDigits = 0
  for (let j = 0; j < sec.toks.length; j++) {
    const t = sec.toks[j]!
    if (t.k === 'dec') {
      let n = 0
      while (sec.toks[j + 1 + n]?.k === 'digit') n++
      if (n && findDate(sec.toks, j + 1, -1)?.v[0] === 's') fracDigits = n
    }
  }
  const rounded = fracDigits ? v : Math.round(v * 86400) / 86400
  const p = serialToParts(rounded)
  let out = ''
  for (let j = 0; j < sec.toks.length; j++) {
    const t = sec.toks[j]!
    switch (t.k) {
      case 'date': {
        const v0 = t.v
        switch (v0) {
          case 'yy':
          case 'y':
            out += String(p.y % 100).padStart(2, '0')
            break
          case 'yyy':
          case 'yyyy':
            out += String(p.y)
            break
          case 'm':
            out += String(p.m)
            break
          case 'mm':
            out += String(p.m).padStart(2, '0')
            break
          case 'mmm':
            out += MONTHS_ES_SHORT[p.m - 1]
            break
          case 'mmmmm':
            out += MONTHS_ES[p.m - 1]![0]
            break
          case 'd':
            out += String(p.d)
            break
          case 'dd':
            out += String(p.d).padStart(2, '0')
            break
          case 'ddd':
            out += DAYS_ES_SHORT[p.dow]
            break
          case 'h':
          case 'hh': {
            let h = p.h
            if (hasAmPm) h = h % 12 || 12
            out += v0 === 'hh' ? String(h).padStart(2, '0') : String(h)
            break
          }
          case 'M':
            out += String(p.mi)
            break
          case 'MM':
            out += String(p.mi).padStart(2, '0')
            break
          case 's':
            out += String(p.s)
            break
          case 'ss':
            out += String(p.s).padStart(2, '0')
            break
          default:
            if (v0[0] === 'm') out += v0.length >= 4 ? MONTHS_ES[p.m - 1] : MONTHS_ES_SHORT[p.m - 1]
            else if (v0[0] === 'd') out += DAYS_ES[p.dow]
            else if (v0[0] === 'y') out += String(p.y)
            else if (v0[0] === 'h') out += String(p.h).padStart(2, '0')
            else if (v0[0] === 's') out += String(p.s).padStart(2, '0')
        }
        break
      }
      case 'elapsed': {
        const totalSec = Math.round(v * 86400)
        const val = t.v === 'h' ? Math.floor(totalSec / 3600) : t.v === 'm' ? Math.floor(totalSec / 60) : totalSec
        out += String(val).padStart(t.n, '0')
        break
      }
      case 'ampm':
        out += t.v === 'A/P' ? (p.h < 12 ? 'a' : 'p') : p.h < 12 ? 'a. m.' : 'p. m.'
        break
      case 'dec': {
        if (fracDigits) {
          const frac = (p.ms / 1000).toFixed(fracDigits).slice(2)
          out += DEC + frac
          j += fracDigits
        } else out += DEC
        break
      }
      case 'digit':
        break
      case 'comma':
        out += ','
        break
      default:
        out += tokText(t)
    }
  }
  return withFill(sec.toks, out, sec.color)
}

// ─── Entrada principal ──────────────────────────────────────────────────────

function condMatches(c: { op: string; v: number }, x: number) {
  switch (c.op) {
    case '<':
      return x < c.v
    case '>':
      return x > c.v
    case '<=':
      return x <= c.v
    case '>=':
      return x >= c.v
    case '=':
      return x === c.v
    case '<>':
      return x !== c.v
  }
  return false
}

export function formatNumber(v: number, code: string | undefined): Formatted {
  if (!Number.isFinite(v)) return { text: ERROR_ES['#NUM!'] }
  if (!code || /^general$/i.test(code.trim())) return { text: formatGeneral(v) }
  const secs = sections(code)
  let sec: Section
  let signHandled = false
  const hasCond = secs.some((s) => s.cond)
  if (hasCond) {
    const numeric = secs.filter((s) => !s.isText)
    const match = numeric.find((s) => s.cond && condMatches(s.cond, v))
    sec = match ?? numeric.find((s) => !s.cond) ?? numeric[numeric.length - 1] ?? secs[0]!
    signHandled = !!match || numeric.length > 1
  } else {
    const numeric = secs.filter((s, i) => i < 3 && !(s.isText && !s.hasNumber && i === 3))
    if (v > 0 || numeric.length === 1) sec = numeric[0]!
    else if (v < 0) {
      sec = numeric[1] ?? numeric[0]!
      signHandled = numeric.length > 1
    } else sec = numeric[2] ?? numeric[0]!
    if (numeric.length === 1) signHandled = false
  }
  if (sec.isText && !sec.hasNumber && !sec.isDate) {
    // Sección de texto usada para un número: Excel muestra el número en General.
    return { text: formatGeneral(v) }
  }
  if (sec.isDate) return formatDateSection(v, sec)
  return formatNumberSection(v, sec, signHandled)
}

export function formatText(s: string, code: string | undefined): Formatted {
  if (!code) return { text: s }
  const secs = sections(code)
  const sec = secs.length >= 4 ? secs[3] : secs.find((x) => x.isText)
  if (!sec) return { text: s }
  const text = sec.toks.map((t) => (t.k === 'text' ? s : tokText(t))).join('')
  return withFill(sec.toks, text, sec.color)
}

/** Texto que se muestra en la celda para un valor y un código de formato. */
export function formatValue(v: Scalar, code?: string): Formatted {
  if (v === null) return { text: '' }
  if (typeof v === 'number') return formatNumber(v, code)
  if (typeof v === 'boolean') return { text: v ? 'VERDADERO' : 'FALSO' }
  if (isError(v)) return { text: ERROR_ES[v.code] }
  return formatText(v, code)
}

// ─── Conversión de códigos entre la forma canónica y la española ───────────

function mapOutsideLiterals(code: string, fn: (seg: string) => string): string {
  let out = ''
  let seg = ''
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]!
    if (ch === '"' || ch === '[' || ch === '\\') {
      out += fn(seg)
      seg = ''
      if (ch === '\\') {
        out += ch + (code[i + 1] ?? '')
        i++
        continue
      }
      const close = ch === '"' ? '"' : ']'
      const end = code.indexOf(close, i + 1)
      const part = end < 0 ? code.slice(i) : code.slice(i, end + 1)
      out += part
      i += part.length - 1
      continue
    }
    seg += ch
  }
  return out + fn(seg)
}

/** «#,##0.00» → «#.##0,00»; «dd/mm/yyyy» → «dd/mm/aaaa»; «General» → «Estándar». */
export function formatCodeToEs(code: string): string {
  if (/^general$/i.test(code)) return 'Estándar'
  return mapOutsideLiterals(code, (seg) =>
    seg
      .replace(/[.,]/g, (c) => (c === '.' ? ',' : '.'))
      .replace(/y/gi, 'a')
      .replace(/General/gi, 'Estándar')
  )
}

export function formatCodeFromEs(code: string): string {
  if (/^est[aá]ndar$/i.test(code.trim())) return 'General'
  return mapOutsideLiterals(code, (seg) =>
    seg
      .replace(/[.,]/g, (c) => (c === '.' ? ',' : '.'))
      .replace(/a(?=[a\s/\-.,]|$)|(?<=a)a/gi, 'y')
      .replace(/Est[aá]ndar/gi, 'General')
  )
}

// ─── Interpretación de lo que escribe el usuario ───────────────────────────

export interface ParsedInput {
  value: Scalar
  /** Formato que Excel aplicaría automáticamente (moneda, porcentaje, fecha…). */
  numFmt?: string
}

/** Número escrito en es-ES («1.234,5», «-3», «1,5E+3»). null si no lo es. */
export function parseLocaleNumber(text: string): number | null {
  let s = text.trim()
  if (!s) return null
  let neg = false
  if (/^\(.*\)$/.test(s)) {
    neg = true
    s = s.slice(1, -1).trim()
  }
  if (/^[+-]/.test(s)) {
    if (s[0] === '-') neg = !neg
    s = s.slice(1).trim()
  }
  if (!/^(\d{1,3}(\.\d{3})+|\d+)?(,\d*)?([eE][+-]?\d+)?$/.test(s) || !/\d/.test(s)) return null
  const n = Number(s.replace(/\./g, '').replace(',', '.'))
  if (!Number.isFinite(n)) return null
  return neg ? -n : n
}

const MONTH_LOOKUP: Record<string, number> = {}
MONTHS_ES.forEach((m, i) => {
  MONTH_LOOKUP[m] = i + 1
  MONTH_LOOKUP[m.slice(0, 3)] = i + 1
})
MONTH_LOOKUP['sept'] = 9
MONTH_LOOKUP['set'] = 9

/** Fecha u hora escrita en es-ES. Devuelve el número de serie y el formato que se aplicaría. */
export function parseLocaleDateTime(text: string, today = new Date()): { serial: number; numFmt: string } | null {
  const s = text.trim().toLowerCase()
  let m = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:,(\d+))?)?\s*(a\.?\s?m\.?|p\.?\s?m\.?|am|pm)?$/.exec(s)
  if (m) {
    let h = Number(m[1])
    const mi = Number(m[2])
    const sec = m[3] ? Number(m[3]) + (m[4] ? Number(`0.${m[4]}`) : 0) : 0
    if (m[5]) {
      if (h > 12) return null
      if (m[5].startsWith('p') && h < 12) h += 12
      if (m[5].startsWith('a') && h === 12) h = 0
    }
    if (mi > 59 || sec >= 60 || h > 9999) return null
    return { serial: timeToSerial(h, mi, sec), numFmt: m[3] ? 'h:mm:ss' : 'h:mm' }
  }
  // dd/mm/aaaa [hh:mm[:ss]]
  m = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{1,4}))?(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s)
  if (m) {
    const d = Number(m[1])
    const mo = Number(m[2])
    let y = m[3] !== undefined ? Number(m[3]) : today.getFullYear()
    if (m[3] !== undefined && m[3].length <= 2) y += y < 30 ? 2000 : 1900
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null
    const serial = dateToSerial(y, mo, d)
    if (serial === null) return null
    // 31/02 no es una fecha: Excel lo deja como texto.
    const back = serialToParts(serial)
    if (back.d !== d && !(y === 1900 && mo === 2 && d === 29)) return null
    if (m[4] !== undefined) {
      return {
        serial: serial + timeToSerial(Number(m[4]), Number(m[5]), m[6] ? Number(m[6]) : 0),
        numFmt: 'dd/mm/yyyy h:mm'
      }
    }
    return { serial, numFmt: m[3] !== undefined ? 'dd/mm/yyyy' : 'd-mmm' }
  }
  // ISO aaaa-mm-dd
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ t](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s)
  if (m) {
    const serial = dateToSerial(Number(m[1]), Number(m[2]), Number(m[3]))
    if (serial === null || Number(m[2]) > 12 || Number(m[3]) > 31) return null
    if (m[4] !== undefined)
      return { serial: serial + timeToSerial(Number(m[4]), Number(m[5]), m[6] ? Number(m[6]) : 0), numFmt: 'dd/mm/yyyy h:mm' }
    return { serial, numFmt: 'dd/mm/yyyy' }
  }
  // «5 de marzo de 2026», «5-mar-2026», «5 mar»
  m = /^(\d{1,2})(?:\s+de\s+|[\s-])([a-zé]{3,10})\.?(?:(?:\s+de\s+|[\s-])(\d{2,4}))?$/.exec(s)
  if (m) {
    const mo = MONTH_LOOKUP[m[2]!] ?? MONTH_LOOKUP[m[2]!.slice(0, 3)]
    if (!mo) return null
    let y = m[3] ? Number(m[3]) : today.getFullYear()
    if (m[3] && m[3].length <= 2) y += y < 30 ? 2000 : 1900
    const serial = dateToSerial(y, mo, Number(m[1]))
    if (serial === null) return null
    return { serial, numFmt: m[3] ? 'd-mmm-yy' : 'd-mmm' }
  }
  return null
}

/**
 * Interpreta lo que el usuario escribe en una celda (sin fórmulas): números en es-ES,
 * porcentajes, moneda en euros, fechas, horas y valores lógicos. Lo demás es texto.
 */
export function parseInput(raw: string, today = new Date()): ParsedInput {
  if (raw === '') return { value: null }
  if (raw.startsWith("'")) return { value: raw.slice(1) }
  const s = raw.trim()
  const up = s.toUpperCase()
  if (up === 'VERDADERO' || up === 'TRUE') return { value: true }
  if (up === 'FALSO' || up === 'FALSE') return { value: false }
  let m = /^(.*?)\s*%$/.exec(s)
  if (m) {
    const n = parseLocaleNumber(m[1]!)
    if (n !== null) return { value: n / 100, numFmt: m[1]!.includes(',') ? '0.00%' : '0%' }
  }
  m = /^(?:€\s*(.+)|(.+?)\s*€)$/.exec(s)
  if (m) {
    const n = parseLocaleNumber((m[1] ?? m[2])!)
    if (n !== null) return { value: n, numFmt: FORMAT_PRESETS.currency }
  }
  const n = parseLocaleNumber(s)
  if (n !== null) {
    if (/[eE]/.test(s)) return { value: n, numFmt: '0.00E+00' }
    if (/\d\.\d{3}/.test(s)) return { value: n, numFmt: s.includes(',') ? '#,##0.00' : '#,##0' }
    return { value: n }
  }
  const dt = parseLocaleDateTime(s, today)
  if (dt) return { value: dt.serial, numFmt: dt.numFmt }
  return { value: raw }
}

/** Valor tal y como se muestra al editar una celda (sin formato de miles, coma decimal). */
export function editText(v: Scalar, code?: string): string {
  if (v === null) return ''
  if (typeof v === 'boolean') return v ? 'VERDADERO' : 'FALSO'
  if (isError(v)) return ERROR_ES[v.code]
  if (typeof v === 'string') return v
  if (code && isDateFormat(code)) {
    const p = serialToParts(v)
    const hasDate = v >= 1
    const hasTime = Math.abs(v - Math.floor(v)) > 1e-9
    const date = `${String(p.d).padStart(2, '0')}/${String(p.m).padStart(2, '0')}/${p.y}`
    const time = `${p.h}:${String(p.mi).padStart(2, '0')}:${String(p.s).padStart(2, '0')}`
    if (hasDate && hasTime) return `${date} ${time}`
    if (hasDate) return date
    return time
  }
  if (code && /%/.test(code.replace(/"[^"]*"/g, ''))) return `${formatGeneral(v * 100)}%`
  // Como Excel, 15 cifras significativas: 0,1+0,2 pegado como valor se edita como «0,3».
  let s = String(Number(v.toPrecision(15)))
  if (/e/i.test(s)) s = formatGeneral(v)
  return s.replace('.', DEC)
}
