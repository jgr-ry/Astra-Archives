import { MAX_COLS, MAX_ROWS } from '../address'
import { ERR, isError, type Scalar } from '../values'
import type { Node, StructRefNode } from './ast'
import { Throw, compare, fail, toMatrix, toNumber, toScalar, toText } from './coerce'
import { FUNCTIONS } from './functions'
import { isArr, isRef, type ArrValue, type EvalContext, type RefValue, type Value } from './types'

const MAX_NAME_DEPTH = 32

/** Evalúa el árbol de una fórmula. Nunca lanza: los errores de Excel se devuelven como valor. */
export function evaluate(node: Node, ctx: EvalContext): Value {
  try {
    return ev(node, ctx, 0)
  } catch (e) {
    if (e instanceof Throw) return e.e
    if (e instanceof RangeError) return ERR.num // pila agotada: fórmula patológica
    throw e
  }
}

/** Resultado final para una celda: un escalar (de una matriz se toma el primer valor). */
export function evaluateToScalar(node: Node, ctx: EvalContext): Scalar {
  const v = evaluate(node, ctx)
  try {
    if (isRef(v)) {
      if (v.r1 === v.r2 && v.c1 === v.c2) {
        const x = ctx.get(v.sid, v.r1, v.c1)
        return x === null ? 0 : x
      }
      const x = toScalar(v, ctx)
      return x === null ? 0 : x
    }
    if (isArr(v)) return v.rows[0]?.[0] ?? 0
    return v
  } catch (e) {
    if (e instanceof Throw) return e.e
    throw e
  }
}

function resolveSheet(sheet: string | undefined, ctx: EvalContext): number {
  if (sheet === undefined) return ctx.sid
  const sid = ctx.sheetId(sheet)
  if (sid < 0) return fail(ERR.ref)
  return sid
}

export function ev(n: Node, ctx: EvalContext, depth: number): Value {
  switch (n.t) {
    case 'num':
      return n.v
    case 'str':
      return n.v
    case 'bool':
      return n.v
    case 'err':
      return n.v
    case 'missing':
      return null
    case 'paren':
      return ev(n.x, ctx, depth)
    case 'cell': {
      const sid = resolveSheet(n.sheet, ctx)
      return { kind: 'ref', sid, r1: n.r, c1: n.c, r2: n.r, c2: n.c }
    }
    case 'range': {
      const sid = resolveSheet(n.sheet, ctx)
      return {
        kind: 'ref',
        sid,
        r1: Math.min(n.r1, n.r2),
        c1: Math.min(n.c1, n.c2),
        r2: Math.max(n.r1, n.r2),
        c2: Math.max(n.c1, n.c2)
      }
    }
    case 'name': {
      if (depth > MAX_NAME_DEPTH) return ERR.ref
      const sid = n.sheet !== undefined ? resolveSheet(n.sheet, ctx) : ctx.sid
      const def = ctx.name(n.name, sid)
      if (!def) {
        const t = ctx.table(n.name)
        if (t) return tableRef(t, { t: 'struct', table: n.name, items: ['data'] }, ctx)
        return ERR.name
      }
      return ev(def, ctx, depth + 1)
    }
    case 'struct': {
      const t = n.table ? ctx.table(n.table) : ctx.tableAt(ctx.sid, ctx.row, ctx.col)
      if (!t) return n.table ? ERR.name : ERR.ref
      return tableRef(t, n, ctx)
    }
    case 'arr':
      return {
        kind: 'arr',
        rows: n.rows.map((r) => r.map((x) => (x.t === 'num' || x.t === 'str' || x.t === 'bool' ? x.v : x.t === 'err' ? x.v : null)))
      }
    case 'un': {
      const x = ev(n.x, ctx, depth)
      if (n.op === '+') return x
      return mapUnary(x, ctx, (v) => (n.op === '-' ? -toNumber(v) : toNumber(v) / 100))
    }
    case 'bin':
      return binary(n.op, n, ctx, depth)
    case 'fn': {
      if (!n.known) return ERR.name
      const impl = FUNCTIONS[n.name]
      if (!impl) return ERR.name
      if (impl.volatile) ctx.markVolatile()
      if (n.args.length < impl.min || n.args.length > impl.max) return ERR.value
      try {
        return impl.fn(n.args, ctx, (a) => ev(a, ctx, depth + 1), n)
      } catch (e) {
        if (e instanceof Throw) return e.e
        throw e
      }
    }
  }
}

/** Área a la que apunta una referencia estructurada (para evaluar y para el grafo de dependencias). */
export function tableRef(t: NonNullable<ReturnType<EvalContext['table']>>, n: StructRefNode, ctx: Pick<EvalContext, 'sid' | 'row'>): Value {
  const { rect } = t
  const dataTop = rect.r1 + (t.headerRow ? 1 : 0)
  const dataBottom = rect.r2 - (t.totalsRow ? 1 : 0)
  let c1 = rect.c1
  let c2 = rect.c2
  if (n.col1 !== undefined) {
    const i1 = t.columns.findIndex((c) => c.toLowerCase() === n.col1!.toLowerCase())
    const i2 = t.columns.findIndex((c) => c.toLowerCase() === (n.col2 ?? n.col1)!.toLowerCase())
    if (i1 < 0 || i2 < 0) return ERR.ref
    c1 = rect.c1 + Math.min(i1, i2)
    c2 = rect.c1 + Math.max(i1, i2)
  }
  const items = n.items.length ? n.items : ['data']
  let r1 = Infinity
  let r2 = -Infinity
  for (const it of items) {
    if (it === 'all') {
      r1 = Math.min(r1, rect.r1)
      r2 = Math.max(r2, rect.r2)
    } else if (it === 'data') {
      r1 = Math.min(r1, dataTop)
      r2 = Math.max(r2, dataBottom)
    } else if (it === 'headers') {
      if (!t.headerRow) return ERR.ref
      r1 = Math.min(r1, rect.r1)
      r2 = Math.max(r2, rect.r1)
    } else if (it === 'totals') {
      if (!t.totalsRow) return ERR.ref
      r1 = Math.min(r1, rect.r2)
      r2 = Math.max(r2, rect.r2)
    } else if (it === 'thisRow') {
      if (ctx.sid !== t.sid || ctx.row < dataTop || ctx.row > dataBottom) return ERR.value
      r1 = Math.min(r1, ctx.row)
      r2 = Math.max(r2, ctx.row)
    }
  }
  if (r2 < r1) return ERR.ref
  return { kind: 'ref', sid: t.sid, r1, c1, r2, c2 }
}

// ─── Operadores con difusión sobre matrices ───────────────────────────────

function asOperand(v: Value, ctx: EvalContext): Scalar | ArrValue {
  if (isRef(v)) {
    if (v.r1 === v.r2 && v.c1 === v.c2) return ctx.get(v.sid, v.r1, v.c1)
    return { kind: 'arr', rows: toMatrix(v, ctx) }
  }
  return v
}

function mapUnary(x: Value, ctx: EvalContext, f: (v: Scalar) => Scalar): Value {
  const o = asOperand(x, ctx)
  if (isArr(o)) return { kind: 'arr', rows: o.rows.map((r) => r.map((v) => safe(() => f(v)))) }
  return f(o)
}

function safe(f: () => Scalar): Scalar {
  try {
    return f()
  } catch (e) {
    if (e instanceof Throw) return e.e
    throw e
  }
}

function scalarOp(op: string, a: Scalar, b: Scalar): Scalar {
  switch (op) {
    case '+': {
      const x = toNumber(a)
      const y = toNumber(b)
      return finite(cancelResidue(x + y, x, y))
    }
    case '-': {
      const x = toNumber(a)
      const y = toNumber(b)
      return finite(cancelResidue(x - y, x, y))
    }
    case '*':
      return finite(toNumber(a) * toNumber(b))
    case '/': {
      const x = toNumber(a)
      const y = toNumber(b)
      if (y === 0) return ERR.div0
      return finite(x / y)
    }
    case '^': {
      const x = toNumber(a)
      const y = toNumber(b)
      if (x === 0 && y === 0) return ERR.num
      if (x === 0 && y < 0) return ERR.div0
      const r = Math.pow(x, y)
      if (Number.isNaN(r)) return ERR.num
      return finite(r)
    }
    case '&':
      return toText(a) + toText(b)
    default: {
      if (isError(a)) return a
      if (isError(b)) return b
      const c = compare(a, b)
      switch (op) {
        case '=':
          return c === 0
        case '<>':
          return c !== 0
        case '<':
          return c < 0
        case '>':
          return c > 0
        case '<=':
          return c <= 0
        case '>=':
          return c >= 0
      }
      return ERR.value
    }
  }
}

/**
 * Como Excel: una suma o resta que da casi cero solo por el error binario (0,5−0,4−0,1 da
 * −2,8E−17) se deja en 0, para que un saldo cuadrado no muestre «-1,13687E-13».
 */
function cancelResidue(r: number, x: number, y: number): number {
  if (r === 0 || !Number.isFinite(r)) return r
  return Math.abs(r) < Math.max(Math.abs(x), Math.abs(y)) * 1e-15 ? 0 : r
}

function finite(n: number): Scalar {
  return Number.isFinite(n) ? n : ERR.num
}

function broadcast(op: string, a: Scalar | ArrValue, b: Scalar | ArrValue): Value {
  if (!isArr(a) && !isArr(b)) return scalarOp(op, a, b)
  const ar = isArr(a) ? a.rows : [[a]]
  const br = isArr(b) ? b.rows : [[b]]
  const rows = Math.max(ar.length, br.length)
  const cols = Math.max(ar[0]?.length ?? 0, br[0]?.length ?? 0)
  const pick = (m: Scalar[][], r: number, c: number): Scalar => {
    const rr = m.length === 1 ? 0 : r
    const cc = (m[0]?.length ?? 0) === 1 ? 0 : c
    const row = m[rr]
    if (!row || cc >= row.length) return ERR.na
    return row[cc]!
  }
  const out: Scalar[][] = []
  for (let r = 0; r < rows; r++) {
    const row: Scalar[] = []
    for (let c = 0; c < cols; c++) row.push(safe(() => scalarOp(op, pick(ar, r, c), pick(br, r, c))))
    out.push(row)
  }
  return { kind: 'arr', rows: out }
}

function binary(op: string, n: Extract<Node, { t: 'bin' }>, ctx: EvalContext, depth: number): Value {
  if (op === ':') {
    const a = ev(n.a, ctx, depth)
    const b = ev(n.b, ctx, depth)
    if (isError(a)) return a
    if (isError(b)) return b
    if (!isRef(a) || !isRef(b)) return ERR.value
    if (a.sid !== b.sid) return ERR.value
    return {
      kind: 'ref',
      sid: a.sid,
      r1: Math.min(a.r1, b.r1),
      c1: Math.min(a.c1, b.c1),
      r2: Math.max(a.r2, b.r2),
      c2: Math.max(a.c2, b.c2)
    }
  }
  if (op === ' ') {
    const a = ev(n.a, ctx, depth)
    const b = ev(n.b, ctx, depth)
    if (!isRef(a) || !isRef(b) || a.sid !== b.sid) return ERR.value
    const r1 = Math.max(a.r1, b.r1)
    const r2 = Math.min(a.r2, b.r2)
    const c1 = Math.max(a.c1, b.c1)
    const c2 = Math.min(a.c2, b.c2)
    if (r1 > r2 || c1 > c2) return ERR.null
    return { kind: 'ref', sid: a.sid, r1, c1, r2, c2 }
  }
  const a = asOperand(ev(n.a, ctx, depth), ctx)
  const b = asOperand(ev(n.b, ctx, depth), ctx)
  return broadcast(op, a, b)
}

/** Para funciones que reciben referencias: valida límites. */
export function refInBounds(r: RefValue): boolean {
  return r.r1 >= 0 && r.c1 >= 0 && r.r2 < MAX_ROWS && r.c2 < MAX_COLS
}
