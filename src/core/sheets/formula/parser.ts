import { MAX_COLS, MAX_ROWS, colToName, nameToCol, quoteSheetName } from '../address'
import { ERROR_ES, err, type XError } from '../values'
import { LOCALE_EN, LOCALE_ES, type BinOp, type Locale, type Node, type StructItem, type StructRefNode } from './ast'
import { canonicalFunction, esName, fileName, stripPrefix } from './names'
import { FormulaSyntaxError, tokenize, type Token } from './tokenizer'

export { FormulaSyntaxError }

/** Precedencia de Excel (mayor = se aplica antes). */
const BIN_PREC: Record<string, number> = {
  '=': 1,
  '<>': 1,
  '<': 1,
  '>': 1,
  '<=': 1,
  '>=': 1,
  '&': 2,
  '+': 3,
  '-': 3,
  '*': 4,
  '/': 4,
  '^': 5
}
const PREC_PERCENT = 6
const PREC_NEG = 7

const STRUCT_ITEMS: Record<string, StructItem> = {
  '#ALL': 'all',
  '#TODO': 'all',
  '#DATA': 'data',
  '#DATOS': 'data',
  '#HEADERS': 'headers',
  '#ENCABEZADOS': 'headers',
  '#TOTALS': 'totals',
  '#TOTALES': 'totals',
  '#THIS ROW': 'thisRow',
  '#ESTA FILA': 'thisRow'
}

/** Analiza el texto de una referencia («$A$1», «B2:C5», «A:A», «3:4»). */
export function parseRefText(text: string, sheet?: string): Node | null {
  const parts = text.split(':')
  const one = (p: string) => {
    const m = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})$/.exec(p)
    if (!m) return null
    const c = nameToCol(m[2]!)
    const r = Number(m[4]) - 1
    if (c < 0 || r < 0 || r >= MAX_ROWS) return null
    return { r, c, ar: m[3] === '$', ac: m[1] === '$' }
  }
  if (parts.length === 1) {
    const p = one(parts[0]!)
    return p ? { t: 'cell', sheet, ...p } : null
  }
  if (parts.length !== 2) return null
  const [a, b] = parts as [string, string]
  const pa = one(a)
  const pb = one(b)
  if (pa && pb) {
    return { t: 'range', sheet, kind: 'cells', r1: pa.r, c1: pa.c, r2: pb.r, c2: pb.c, ar1: pa.ar, ac1: pa.ac, ar2: pb.ar, ac2: pb.ac }
  }
  const ca = /^(\$?)([A-Za-z]{1,3})$/.exec(a)
  const cb = /^(\$?)([A-Za-z]{1,3})$/.exec(b)
  if (ca && cb) {
    const c1 = nameToCol(ca[2]!)
    const c2 = nameToCol(cb[2]!)
    if (c1 < 0 || c2 < 0) return null
    return { t: 'range', sheet, kind: 'cols', r1: 0, c1, r2: MAX_ROWS - 1, c2, ar1: true, ac1: ca[1] === '$', ar2: true, ac2: cb[1] === '$' }
  }
  const ra = /^(\$?)(\d{1,7})$/.exec(a)
  const rb = /^(\$?)(\d{1,7})$/.exec(b)
  if (ra && rb) {
    const r1 = Number(ra[2]) - 1
    const r2 = Number(rb[2]) - 1
    if (r1 < 0 || r2 < 0 || r1 >= MAX_ROWS || r2 >= MAX_ROWS) return null
    return { t: 'range', sheet, kind: 'rows', r1, c1: 0, r2, c2: MAX_COLS - 1, ar1: ra[1] === '$', ac1: true, ar2: rb[1] === '$', ac2: true }
  }
  return null
}

function parseStructSpec(table: string, spec: string, pos: number): StructRefNode {
  const node: StructRefNode = { t: 'struct', table, items: [] }
  let s = spec.trim()
  if (s.startsWith('@')) {
    node.items.push('thisRow')
    s = s.slice(1).trim()
    if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1)
    if (s) node.col1 = node.col2 = unescapeCol(s)
    return node
  }
  if (!s.startsWith('[')) {
    if (s) {
      const item = STRUCT_ITEMS[s.toUpperCase()]
      if (item) node.items.push(item)
      else node.col1 = node.col2 = unescapeCol(s)
    }
    return node
  }
  // Lista de partes: [#Datos];[Col1]:[Col2]
  const parts: string[] = []
  let depth = 0
  let cur = ''
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!
    if (ch === "'") {
      cur += ch + (s[i + 1] ?? '')
      i++
      continue
    }
    if (ch === '[') depth++
    if (ch === ']') depth--
    if (depth === 0 && (ch === ',' || ch === ';')) {
      parts.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }
  if (cur.trim()) parts.push(cur.trim())
  for (const p of parts) {
    const range = /^\[([^\]]*(?:'.[^\]]*)*)\]\s*:\s*\[(.*)\]$/.exec(p)
    if (range) {
      node.col1 = unescapeCol(range[1]!)
      node.col2 = unescapeCol(range[2]!)
      continue
    }
    const inner = p.replace(/^\[/, '').replace(/\]$/, '')
    const item = STRUCT_ITEMS[inner.trim().toUpperCase()]
    if (item) node.items.push(item)
    else if (inner.startsWith('@')) {
      node.items.push('thisRow')
      if (inner.slice(1)) node.col1 = node.col2 = unescapeCol(inner.slice(1))
    } else if (inner) node.col1 = node.col2 = unescapeCol(inner)
    else throw new FormulaSyntaxError('Referencia de tabla no válida.', pos)
  }
  return node
}

const unescapeCol = (s: string) => s.replace(/'(.)/g, '$1')
const escapeCol = (s: string) => s.replace(/([[\]#'@])/g, "'$1")

class Parser {
  private i = 0
  constructor(
    private toks: Token[],
    private loc: Locale,
    private src: string
  ) {}

  peek(): Token | undefined {
    return this.toks[this.i]
  }
  next(): Token | undefined {
    return this.toks[this.i++]
  }
  isPunct(v: string) {
    const t = this.peek()
    return !!t && t.k === 'punct' && t.v === v
  }
  isArgSep() {
    return this.isPunct(this.loc.argSep)
  }
  expectPunct(v: string, msg: string) {
    if (!this.isPunct(v)) throw new FormulaSyntaxError(msg, this.peek()?.pos ?? this.src.length)
    this.i++
  }

  parseFormula(): Node {
    if (!this.toks.length) throw new FormulaSyntaxError('La fórmula está vacía.', 0)
    const n = this.expr(0)
    const t = this.peek()
    if (t) {
      if (t.k === 'punct' && t.v === ')') throw new FormulaSyntaxError('Sobra un paréntesis de cierre.', t.pos)
      throw new FormulaSyntaxError('Hay algo de más en la fórmula; revisa los separadores (se usa «;» entre argumentos).', t.pos)
    }
    return n
  }

  expr(minPrec: number): Node {
    let left = this.unary()
    for (;;) {
      const t = this.peek()
      if (!t) break
      if (t.k === 'op' && t.v === '%') {
        if (PREC_PERCENT < minPrec) break
        this.i++
        left = { t: 'un', op: '%', x: left }
        continue
      }
      if (t.k !== 'op' || !(t.v in BIN_PREC)) break
      const prec = BIN_PREC[t.v]!
      if (prec < minPrec) break
      this.i++
      // «^» es asociativo por la izquierda en Excel (2^3^2 = 64).
      const right = this.expr(prec + 1)
      left = { t: 'bin', op: t.v as BinOp, a: left, b: right }
    }
    return left
  }

  unary(): Node {
    const t = this.peek()
    if (t && t.k === 'op' && (t.v === '-' || t.v === '+')) {
      this.i++
      const x = this.unary()
      // La negación se aplica antes que «^» (-2^2 = 4) pero después de «:»
      return { t: 'un', op: t.v, x }
    }
    return this.postfixRange(this.primary())
  }

  /** «:» e intersección (espacio) entre referencias, con la máxima precedencia. */
  postfixRange(left: Node): Node {
    for (;;) {
      const t = this.peek()
      if (t && t.k === 'op' && t.v === ':') {
        this.i++
        const right = this.primary()
        left = { t: 'bin', op: ':', a: left, b: right }
        continue
      }
      if (t && t.k === 'isect') {
        this.i++
        const right = this.primary()
        left = { t: 'bin', op: ' ', a: left, b: right }
        continue
      }
      return left
    }
  }

  primary(): Node {
    const t = this.next()
    if (!t) throw new FormulaSyntaxError('La fórmula está incompleta.', this.src.length)
    switch (t.k) {
      case 'num':
        return { t: 'num', v: t.v }
      case 'str':
        return { t: 'str', v: t.v }
      case 'err':
        return t.sheet ? { t: 'err', v: t.v, sheet: t.sheet } : { t: 'err', v: t.v }
      case 'ref': {
        const n = parseRefText(t.text, t.sheet)
        if (n) return n
        // No es una referencia válida (p. ej. columna más allá de XFD): es un nombre.
        return { t: 'name', name: t.text, ...(t.sheet ? { sheet: t.sheet } : {}) }
      }
      case 'struct':
        return parseStructSpec(t.table, t.spec, t.pos)
      case 'ident': {
        if (t.fn) return this.call(t.v, t.pos)
        const up = t.v.toUpperCase()
        if (!t.sheet && (up === 'TRUE' || (this.loc.es && up === 'VERDADERO'))) return { t: 'bool', v: true }
        if (!t.sheet && (up === 'FALSE' || (this.loc.es && up === 'FALSO'))) return { t: 'bool', v: false }
        return { t: 'name', name: t.v, ...(t.sheet ? { sheet: t.sheet } : {}) }
      }
      case 'punct':
        if (t.v === '(') {
          const x = this.expr(0)
          this.expectPunct(')', 'Falta cerrar un paréntesis.')
          return { t: 'paren', x }
        }
        if (t.v === '{') return this.array()
        throw new FormulaSyntaxError(
          t.v === ')' ? 'Sobra un paréntesis de cierre.' : `No se esperaba «${t.v}» aquí.`,
          t.pos
        )
      case 'op':
        throw new FormulaSyntaxError(`Falta un valor antes de «${t.v}».`, t.pos)
      case 'isect':
        throw new FormulaSyntaxError('Espacio inesperado.', t.pos)
    }
  }

  call(rawName: string, pos: number): Node {
    this.expectPunct('(', 'Falta el paréntesis de la función.')
    const fn = canonicalFunction(rawName, this.loc.es)
    const args: Node[] = []
    if (this.isPunct(')')) {
      this.i++
    } else {
      for (;;) {
        if (this.isArgSep() || this.isPunct(')')) args.push({ t: 'missing' })
        else args.push(this.expr(0))
        if (this.isArgSep()) {
          this.i++
          if (this.isPunct(')')) {
            args.push({ t: 'missing' })
            this.i++
            break
          }
          continue
        }
        if (this.isPunct(')')) {
          this.i++
          break
        }
        const bad = this.peek()
        if (!bad) throw new FormulaSyntaxError(`Falta cerrar el paréntesis de ${rawName.toUpperCase()}.`, pos)
        throw new FormulaSyntaxError(
          this.loc.es && bad.k === 'punct' && bad.v === ','
            ? 'Separa los argumentos con «;».'
            : `Revisa los argumentos de ${rawName.toUpperCase()}.`,
          bad.pos
        )
      }
    }
    if (fn) return { t: 'fn', name: fn.en, known: true, args }
    const bare = stripPrefix(rawName)
    const prefix = rawName.slice(0, rawName.length - bare.length)
    return { t: 'fn', name: bare.toUpperCase(), known: false, args, ...(prefix ? { prefix } : {}) }
  }

  array(): Node {
    const rows: Node[][] = [[]]
    for (;;) {
      const t = this.peek()
      if (!t) throw new FormulaSyntaxError('Falta cerrar la llave de la matriz.', this.src.length)
      let sign = 1
      if (t.k === 'op' && (t.v === '-' || t.v === '+')) {
        this.i++
        if (t.v === '-') sign = -1
      }
      const v = this.next()
      if (!v) throw new FormulaSyntaxError('Falta cerrar la llave de la matriz.', this.src.length)
      if (v.k === 'num') rows[rows.length - 1]!.push({ t: 'num', v: sign * v.v })
      else if (v.k === 'str') rows[rows.length - 1]!.push({ t: 'str', v: v.v })
      else if (v.k === 'err') rows[rows.length - 1]!.push({ t: 'err', v: v.v })
      else if (v.k === 'ident' && /^(TRUE|FALSE|VERDADERO|FALSO)$/i.test(v.v))
        rows[rows.length - 1]!.push({ t: 'bool', v: /^(TRUE|VERDADERO)$/i.test(v.v) })
      else throw new FormulaSyntaxError('Una matriz constante solo puede contener valores.', v.pos)
      const sep = this.next()
      if (!sep || sep.k !== 'punct') throw new FormulaSyntaxError('Falta cerrar la llave de la matriz.', this.src.length)
      if (sep.v === '}') break
      // En inglés: «,» separa columnas y «;» filas. En Excel en español: «\» columnas y «;» filas.
      if (sep.v === this.loc.arrCol) continue
      if (sep.v === this.loc.arrRow) {
        rows.push([])
        continue
      }
      throw new FormulaSyntaxError('Separador no válido en la matriz.', sep.pos)
    }
    const w = rows[0]!.length
    if (rows.some((r) => r.length !== w)) throw new FormulaSyntaxError('Todas las filas de la matriz deben tener el mismo tamaño.', 0)
    return { t: 'arr', rows }
  }
}

/** Analiza una fórmula sin el «=» inicial. `es`: como la escribe el usuario en español. */
export function parseFormula(src: string, loc: Locale = LOCALE_EN): Node {
  const toks = tokenize(src, loc)
  return new Parser(toks, loc, src).parseFormula()
}

export const parseEn = (src: string) => parseFormula(src, LOCALE_EN)
export const parseEs = (src: string) => parseFormula(src, LOCALE_ES)

// ─── Impresión ──────────────────────────────────────────────────────────────

export interface PrintOptions {
  loc: Locale
  /** Añadir «_xlfn.» a las funciones nuevas (al guardar en el archivo). */
  file?: boolean
}

function refCell(r: number, c: number, ar: boolean, ac: boolean) {
  return `${ac ? '$' : ''}${colToName(c)}${ar ? '$' : ''}${r + 1}`
}

function sheetPrefix(sheet: string | undefined) {
  return sheet === undefined ? '' : `${quoteSheetName(sheet)}!`
}

function fmtNumber(v: number, loc: Locale): string {
  let s: string
  if (Number.isInteger(v) && Math.abs(v) < 1e21) s = String(v)
  else {
    s = String(Number(v.toPrecision(15)))
  }
  s = s.replace('e+', 'E+').replace('e-', 'E-')
  return loc.decimal === ',' ? s.replace('.', ',') : s
}

function printErr(e: XError, loc: Locale) {
  return loc.es ? ERROR_ES[e.code] : e.code
}

function printStruct(n: StructRefNode, loc: Locale, file = false): string {
  const sep = loc.es ? ';' : ','
  if (file && n.items.includes('thisRow')) {
    // En el archivo, «@» se escribe como [#This Row].
    const col = n.col1 === undefined ? '' : n.col1 === n.col2 ? `,[${escapeCol(n.col1)}]` : `,[${escapeCol(n.col1)}]:[${escapeCol(n.col2!)}]`
    return `${n.table}[[#This Row]${col}]`
  }
  const itemName = (i: StructItem) =>
    loc.es
      ? { all: '#Todo', data: '#Datos', headers: '#Encabezados', totals: '#Totales', thisRow: '#Esta fila' }[i]
      : { all: '#All', data: '#Data', headers: '#Headers', totals: '#Totals', thisRow: '#This Row' }[i]
  const col = n.col1 === undefined ? null : n.col1 === n.col2 ? `[${escapeCol(n.col1)}]` : `[${escapeCol(n.col1)}]:[${escapeCol(n.col2!)}]`
  if (n.items.length === 1 && n.items[0] === 'thisRow' && n.col1 !== undefined && n.col1 === n.col2 && !n.table) {
    return `[@${/^[\wÀ-￿]+$/.test(n.col1) ? n.col1 : `[${escapeCol(n.col1)}]`}]`
  }
  if (n.items.length === 1 && n.items[0] === 'thisRow' && n.col1 !== undefined && n.col1 === n.col2) {
    return `${n.table}[@${/^[\wÀ-￿]+$/.test(n.col1) ? n.col1 : `[${escapeCol(n.col1)}]`}]`
  }
  const parts = n.items.map((i) => `[${itemName(i)}]`)
  if (col) parts.push(col)
  if (parts.length === 0) return `${n.table}[]`
  if (parts.length === 1 && n.items.length === 0 && n.col1 === n.col2) return `${n.table}${col}`
  if (parts.length === 1 && n.items.length === 1) return `${n.table}[${itemName(n.items[0]!)}]`
  return `${n.table}[${parts.join(sep)}]`
}

/** Convierte el árbol en texto (sin «=»). */
export function printFormula(node: Node, opts: PrintOptions): string {
  const { loc } = opts
  const p = (n: Node, parentPrec = 0): string => {
    switch (n.t) {
      case 'num':
        return fmtNumber(n.v, loc)
      case 'str':
        return `"${n.v.replace(/"/g, '""')}"`
      case 'bool':
        return loc.es ? (n.v ? 'VERDADERO' : 'FALSO') : n.v ? 'TRUE' : 'FALSE'
      case 'err':
        return sheetPrefix(n.sheet) + printErr(n.v, loc)
      case 'cell':
        return sheetPrefix(n.sheet) + refCell(n.r, n.c, n.ar, n.ac)
      case 'range':
        if (n.kind === 'cols')
          return `${sheetPrefix(n.sheet)}${n.ac1 ? '$' : ''}${colToName(n.c1)}:${n.ac2 ? '$' : ''}${colToName(n.c2)}`
        if (n.kind === 'rows') return `${sheetPrefix(n.sheet)}${n.ar1 ? '$' : ''}${n.r1 + 1}:${n.ar2 ? '$' : ''}${n.r2 + 1}`
        return `${sheetPrefix(n.sheet)}${refCell(n.r1, n.c1, n.ar1, n.ac1)}:${refCell(n.r2, n.c2, n.ar2, n.ac2)}`
      case 'name':
        return sheetPrefix(n.sheet) + n.name
      case 'struct':
        return printStruct(n, loc, !!opts.file)
      case 'missing':
        return ''
      case 'paren':
        return `(${p(n.x)})`
      case 'arr':
        return `{${n.rows.map((r) => r.map((x) => p(x)).join(loc.arrCol)).join(loc.arrRow)}}`
      case 'fn': {
        let name: string
        if (n.known) name = loc.es ? esName(n.name) : opts.file ? fileName(n.name) : n.name
        // Las desconocidas conservan su prefijo original en inglés (para escribirlas intactas).
        else name = loc.es ? n.name : (n.prefix ?? '') + n.name
        return `${name}(${n.args.map((a) => p(a)).join(loc.argSep)})`
      }
      case 'un': {
        if (n.op === '%') return `${p(n.x, PREC_PERCENT)}%`
        return `${n.op}${p(n.x, PREC_NEG)}`
      }
      case 'bin': {
        if (n.op === ':') return `${p(n.a, 10)}:${p(n.b, 10)}`
        if (n.op === ' ') return `${p(n.a, 10)} ${p(n.b, 10)}`
        const prec = BIN_PREC[n.op]!
        const s = `${p(n.a, prec)}${n.op}${p(n.b, prec + 1)}`
        return prec < parentPrec ? `(${s})` : s
      }
    }
  }
  return p(node)
}

export const toEs = (n: Node) => printFormula(n, { loc: LOCALE_ES })
export const toEn = (n: Node) => printFormula(n, { loc: LOCALE_EN })
export const toFile = (n: Node) => printFormula(n, { loc: LOCALE_EN, file: true })

/** Traduce una fórmula escrita en español a la forma canónica (inglés). Lanza FormulaSyntaxError. */
export function esToEn(src: string): string {
  return toEn(parseEs(src))
}

export function enToEs(src: string): string {
  try {
    return toEs(parseEn(src))
  } catch {
    return src
  }
}

export { err }
