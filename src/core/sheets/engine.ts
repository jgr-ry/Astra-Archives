/**
 * Motor de cálculo del libro: analiza las fórmulas, mantiene el grafo de dependencias y
 * recalcula solo lo afectado por cada cambio, en orden topológico (algoritmo de Kahn).
 * Las referencias circulares se detectan con Tarjan y se marcan con #¡CIRCULAR!.
 *
 * Las fases largas (preparar el grafo y recalcular todo al abrir) son generadores que ceden el
 * control cada pocos cientos de celdas: `runSync` las ejecuta de golpe (pruebas, Node) y
 * `runSliced` las trocea por tiempo para no congelar la interfaz.
 */
import { MAX_COLS, MAX_ROWS, cellKey, decodeKey, rectContains, type Rect } from './address'
import { jsDateToSerial } from './dates'
import type { Node } from './formula/ast'
import { evaluateToScalar, tableRef } from './formula/evaluator'
import { parseEn } from './formula/parser'
import { isRef, type EvalContext, type TableInfo } from './formula/types'
import { eachCellIn, getCell, sheetById, sheetByName, usedRect, type Cell, type Sheet, type Workbook } from './model'
import { ERR, isError, type Scalar } from './values'

interface Prec {
  sid: number
  r1: number
  c1: number
  r2: number
  c2: number
}

interface RangeEntry {
  rect: Prec
  dep: number
}

const ROW_BLOCK = 256
const MAX_BUCKETS_PER_RANGE = 64
const YIELD_EVERY = 200

export type Step = Generator<number, void, void>

/** Ejecuta una fase de golpe. */
export function runSync(gen: Step): void {
  for (let r = gen.next(); !r.done; r = gen.next()) {
    /* nada */
  }
}

/**
 * Ejecuta una fase troceada: trabaja como máximo `budgetMs` seguidos y cede al bucle de eventos.
 * Devuelve la mayor duración de un trozo (para medir cuánto se bloquea la interfaz).
 */
export async function runSliced(
  gen: Step,
  opts: { budgetMs?: number; onProgress?: (done: number) => void; yieldFn?: () => Promise<void> } = {}
): Promise<{ longestSliceMs: number; slices: number }> {
  const budget = opts.budgetMs ?? 12
  const yieldFn = opts.yieldFn ?? (() => new Promise<void>((r) => setTimeout(r, 0)))
  let longest = 0
  let slices = 0
  for (;;) {
    const start = performance.now()
    let res = gen.next()
    while (!res.done && performance.now() - start < budget) res = gen.next()
    const took = performance.now() - start
    slices++
    if (took > longest) longest = took
    if (res.done) return { longestSliceMs: longest, slices }
    opts.onProgress?.(res.value)
    await yieldFn()
  }
}

export class Engine {
  /** Precedentes de cada celda con fórmula. */
  private precs = new Map<number, Prec[]>()
  private cellIndex = new Map<number, Set<number>>()
  private buckets = new Map<number, Map<number, Set<RangeEntry>>>()
  private wide = new Map<number, Set<RangeEntry>>()
  private entriesOf = new Map<number, RangeEntry[]>()
  /** Celdas con funciones volátiles (HOY, AHORA, ALEATORIO…). */
  readonly volatile = new Set<number>()
  /** Celdas en una referencia circular. */
  readonly circular = new Set<number>()
  /** Celdas con SUBTOTALES: dependen también de qué filas están ocultas o filtradas. */
  readonly subtotals = new Set<number>()
  private nameCache = new Map<string, Node | null>()
  private usedCache = new Map<number, Rect | null>()
  private currentKey = -1
  private sawVolatile = false
  /** Número de serie fijo para HOY/AHORA (pruebas). */
  nowOverride: number | null = null
  random: () => number = Math.random

  constructor(public wb: Workbook) {}

  // ─── Contexto de evaluación ────────────────────────────────────────────

  private ctx: EvalContext = {
    sid: 0,
    row: 0,
    col: 0,
    get: (sid, r, c) => {
      const sh = this.sheet(sid)
      const v = sh ? (getCell(sh, r, c)?.v ?? null) : ERR.ref
      return v
    },
    each: (sid, rect, cb) => {
      const sh = this.sheet(sid)
      if (!sh) return
      eachCellIn(sh, rect, (cell, r, c) => {
        if (cell.v !== null) cb(cell.v, r, c)
      })
    },
    used: (sid) => {
      if (this.usedCache.has(sid)) return this.usedCache.get(sid)!
      const sh = this.sheet(sid)
      const u = sh ? usedRect(sh) : null
      this.usedCache.set(sid, u)
      return u
    },
    sheetId: (name) => sheetByName(this.wb, name)?.id ?? -1,
    name: (name, sid) => this.resolveName(name, sid),
    table: (name) => this.tableInfo(name),
    tableAt: (sid, r, c) => {
      const sh = this.sheet(sid)
      const t = sh?.tables.find((x) => rectContains(x.rect, r, c))
      return t ? { name: t.name, sid, rect: t.rect, headerRow: t.headerRow, totalsRow: t.totalsRow, columns: t.columns } : null
    },
    now: () => this.nowOverride ?? this.wb.fixedNow ?? jsDateToSerial(new Date()),
    random: () => this.random(),
    markVolatile: () => {
      this.sawVolatile = true
    },
    formulaText: (sid, r, c) => {
      const sh = this.sheet(sid)
      return sh ? (getCell(sh, r, c)?.f ?? null) : null
    },
    rowHidden: (sid, r) => {
      const sh = this.sheet(sid)
      if (!sh) return 0
      return sh.filteredRows.has(r) ? 1 : sh.hiddenRows.has(r) ? 2 : 0
    }
  }

  private sheetCache = new Map<number, Sheet>()
  private sheet(sid: number): Sheet | undefined {
    let sh = this.sheetCache.get(sid)
    if (sh && this.wb.sheets.includes(sh)) return sh
    sh = sheetById(this.wb, sid)
    if (sh) this.sheetCache.set(sid, sh)
    else this.sheetCache.delete(sid)
    return sh
  }

  private tableInfo(name: string): TableInfo | null {
    const low = name.toLowerCase()
    for (const sh of this.wb.sheets) {
      const t = sh.tables.find((x) => x.name.toLowerCase() === low)
      if (t) return { name: t.name, sid: sh.id, rect: t.rect, headerRow: t.headerRow, totalsRow: t.totalsRow, columns: t.columns }
    }
    return null
  }

  private resolveName(name: string, sid: number): Node | null {
    const low = name.toLowerCase()
    const def =
      this.wb.names.find((n) => n.name.toLowerCase() === low && n.scope === sid) ??
      this.wb.names.find((n) => n.name.toLowerCase() === low && n.scope === undefined)
    if (!def) return null
    const key = `${def.scope ?? ''}|${def.name}|${def.ref}`
    if (this.nameCache.has(key)) return this.nameCache.get(key)!
    let node: Node | null
    try {
      node = parseEn(def.ref)
    } catch {
      node = { t: 'err', v: ERR.ref }
    }
    this.nameCache.set(key, node)
    return node
  }

  /** Avisa de que el área usada puede haber cambiado. */
  touchSheet(sid: number) {
    this.usedCache.delete(sid)
  }

  /** Nombres o tablas cambiados: hay que rehacer el grafo. */
  invalidateNames() {
    this.nameCache.clear()
  }

  // ─── Análisis y grafo ──────────────────────────────────────────────────

  /** Analiza (si hace falta) la fórmula de una celda. Marca las funciones desconocidas. */
  static parseCell(cell: Cell): Node | null {
    if (cell.f === undefined) return null
    if (cell.n !== undefined) return cell.n
    try {
      cell.n = parseEn(cell.f)
      cell.unk = hasUnknown(cell.n)
    } catch {
      // Sintaxis que no entendemos (de otra aplicación): se conserva tal cual con su valor.
      cell.n = null
      cell.unk = true
    }
    return cell.n
  }

  private collectPrecs(node: Node, sid: number, out: Prec[], depth = 0) {
    const sheetOf = (name?: string) => (name === undefined ? sid : (sheetByName(this.wb, name)?.id ?? -1))
    const walk = (n: Node, d: number) => {
      switch (n.t) {
        case 'cell': {
          const s = sheetOf(n.sheet)
          if (s >= 0) out.push({ sid: s, r1: n.r, c1: n.c, r2: n.r, c2: n.c })
          return
        }
        case 'range': {
          const s = sheetOf(n.sheet)
          if (s >= 0)
            out.push({ sid: s, r1: Math.min(n.r1, n.r2), c1: Math.min(n.c1, n.c2), r2: Math.max(n.r1, n.r2), c2: Math.max(n.c1, n.c2) })
          return
        }
        case 'name': {
          if (d > 16) return
          const s = n.sheet !== undefined ? sheetOf(n.sheet) : sid
          const def = this.resolveName(n.name, s)
          if (def) walk(def, d + 1)
          else {
            const t = this.tableInfo(n.name)
            if (t) out.push({ sid: t.sid, ...t.rect })
          }
          return
        }
        case 'struct': {
          // Solo la parte de la tabla a la que apunta (no la tabla entera: la fila de totales
          // depende de los datos y sería una referencia circular).
          const k = this.currentKey >= 0 ? decodeKey(this.currentKey) : null
          let t = n.table ? this.tableInfo(n.table) : null
          if (!t && !n.table && k) {
            const sh = this.sheet(sid)
            const tt = sh?.tables.find((x) => rectContains(x.rect, k.r, k.c))
            if (tt) t = { name: tt.name, sid, rect: tt.rect, headerRow: tt.headerRow, totalsRow: tt.totalsRow, columns: tt.columns }
          }
          if (t) {
            const ref = tableRef(t, n, { sid: k?.sid ?? sid, row: k?.r ?? -1 })
            if (isRef(ref)) out.push({ sid: ref.sid, r1: ref.r1, c1: ref.c1, r2: ref.r2, c2: ref.c2 })
            else if (!n.items.includes('thisRow')) out.push({ sid: t.sid, ...t.rect })
          }
          return
        }
        case 'fn':
          n.args.forEach((a) => walk(a, d))
          return
        case 'un':
        case 'paren':
          walk(n.x, d)
          return
        case 'bin':
          walk(n.a, d)
          walk(n.b, d)
          return
        default:
          return
      }
    }
    walk(node, depth)
  }

  private bucketsOf(sid: number) {
    let b = this.buckets.get(sid)
    if (!b) {
      b = new Map()
      this.buckets.set(sid, b)
    }
    return b
  }

  private unindex(key: number) {
    const old = this.precs.get(key)
    if (!old) return
    for (const p of old) {
      if (p.r1 === p.r2 && p.c1 === p.c2) {
        const k = cellKey(p.sid, p.r1, p.c1)
        const set = this.cellIndex.get(k)
        if (set) {
          set.delete(key)
          if (!set.size) this.cellIndex.delete(k)
        }
      }
    }
    for (const e of this.entriesOf.get(key) ?? []) {
      const ids = bucketIds(e.rect)
      if (!ids) this.wide.get(e.rect.sid)?.delete(e)
      else {
        const b = this.buckets.get(e.rect.sid)
        if (b) for (const id of ids) b.get(id)?.delete(e)
      }
    }
    this.entriesOf.delete(key)
    this.precs.delete(key)
  }

  private index(key: number, precs: Prec[]) {
    this.precs.set(key, precs)
    const entries: RangeEntry[] = []
    for (const p of precs) {
      if (p.r1 === p.r2 && p.c1 === p.c2) {
        const k = cellKey(p.sid, p.r1, p.c1)
        let set = this.cellIndex.get(k)
        if (!set) {
          set = new Set()
          this.cellIndex.set(k, set)
        }
        set.add(key)
        continue
      }
      const e: RangeEntry = { rect: p, dep: key }
      entries.push(e)
      const ids = bucketIds(p)
      if (!ids) {
        let w = this.wide.get(p.sid)
        if (!w) {
          w = new Set()
          this.wide.set(p.sid, w)
        }
        w.add(e)
      } else {
        const b = this.bucketsOf(p.sid)
        for (const id of ids) {
          let s = b.get(id)
          if (!s) {
            s = new Set()
            b.set(id, s)
          }
          s.add(e)
        }
      }
    }
    if (entries.length) this.entriesOf.set(key, entries)
  }

  /** (Re)indexa la celda: analiza su fórmula y registra sus precedentes. */
  indexCell(sid: number, r: number, c: number) {
    const key = cellKey(sid, r, c)
    this.unindex(key)
    this.volatile.delete(key)
    this.subtotals.delete(key)
    const sh = this.sheet(sid)
    const cell = sh ? getCell(sh, r, c) : undefined
    if (!cell || cell.f === undefined) {
      this.circular.delete(key)
      return
    }
    if (/SUBTOTAL\s*\(/i.test(cell.f)) this.subtotals.add(key)
    const node = Engine.parseCell(cell)
    if (!node) return
    const precs: Prec[] = []
    this.currentKey = key
    this.collectPrecs(node, sid, precs)
    this.currentKey = -1
    this.index(key, precs)
  }

  /** Recorre las celdas con fórmula que dependen directamente de (sid, r, c) (puede repetir). */
  forEachDependent(sid: number, r: number, c: number, cb: (dep: number) => void) {
    const direct = this.cellIndex.get(cellKey(sid, r, c))
    if (direct) for (const d of direct) cb(d)
    const b = this.buckets.get(sid)
    if (b) {
      const s = b.get(bucketId(r, c))
      if (s) for (const e of s) if (inPrec(e.rect, r, c)) cb(e.dep)
    }
    const w = this.wide.get(sid)
    if (w) for (const e of w) if (inPrec(e.rect, r, c)) cb(e.dep)
  }

  /** Celdas con fórmula que dependen directamente de (sid, r, c). */
  dependents(sid: number, r: number, c: number): Set<number> {
    const out = new Set<number>()
    this.forEachDependent(sid, r, c, (d) => out.add(d))
    return out
  }

  /** Precedentes de una celda (para resaltarlos o para auditoría). */
  precedentsOf(sid: number, r: number, c: number): Prec[] {
    return this.precs.get(cellKey(sid, r, c)) ?? []
  }

  /** Rehace todo el grafo (al abrir, o tras cambios de estructura). */
  *build(): Step {
    this.precs.clear()
    this.cellIndex.clear()
    this.buckets.clear()
    this.wide.clear()
    this.entriesOf.clear()
    this.volatile.clear()
    this.subtotals.clear()
    this.nameCache.clear()
    this.usedCache.clear()
    let n = 0
    for (const sh of this.wb.sheets) {
      for (const [r, row] of sh.rows) {
        for (const [c, cell] of row) {
          if (cell.f === undefined) continue
          this.indexCell(sh.id, r, c)
          if (++n % YIELD_EVERY === 0) yield n
        }
      }
    }
  }

  formulaCount(): number {
    return this.precs.size
  }

  // ─── Recálculo ─────────────────────────────────────────────────────────

  private evalKey(key: number) {
    const { sid, r, c } = decodeKey(key)
    const sh = this.sheet(sid)
    const cell = sh ? getCell(sh, r, c) : undefined
    if (!cell || cell.f === undefined) return
    if (cell.unk) {
      // Función que no sabemos calcular: se conserva el último valor guardado por Excel.
      // Si no lo hay (fórmula recién escrita), es un nombre desconocido.
      if (cell.v === null) cell.v = ERR.name
      return
    }
    const node = Engine.parseCell(cell)
    this.circular.delete(key)
    if (!node) {
      cell.v = ERR.name
      return
    }
    this.ctx.sid = sid
    this.ctx.row = r
    this.ctx.col = c
    this.sawVolatile = false
    let v: Scalar
    try {
      v = evaluateToScalar(node, this.ctx)
    } catch {
      v = ERR.value
    }
    if (typeof v === 'number' && (!Number.isFinite(v) || Number.isNaN(v))) v = ERR.num
    // Excel no guarda −0.
    if (v === 0) v = 0
    cell.v = v
    if (this.sawVolatile) this.volatile.add(key)
    else this.volatile.delete(key)
  }

  /**
   * Recalcula las celdas afectadas por un cambio en `roots` (celdas modificadas, con o sin
   * fórmula). Incluye siempre las volátiles. Devuelve las celdas recalculadas.
   */
  *recalc(roots: Iterable<number>, all = false): Generator<number, number[], void> {
    // 1. Conjunto afectado (dependientes transitivos). Cada celda recibe un índice local denso
    //    (su posición en `queue`) y las aristas se guardan en arrays (más rápido que Map).
    const local = new Map<number, number>()
    const queue: number[] = []
    const push = (k: number): number => {
      let i = local.get(k)
      if (i === undefined) {
        i = queue.length
        local.set(k, i)
        queue.push(k)
      }
      return i
    }
    if (all) for (const k of this.precs.keys()) push(k)
    for (const k of roots) push(k)
    for (const k of this.volatile) push(k)
    const edges: (number[] | undefined)[] = []
    let indeg = new Int32Array(Math.max(64, queue.length * 2))
    let steps = 0
    for (let i = 0; i < queue.length; i++) {
      const k = queue[i]!
      const c = k % MAX_COLS
      const rest = (k - c) / MAX_COLS
      const r = rest % MAX_ROWS
      const sid = (rest - r) / MAX_ROWS
      let list: number[] | undefined
      this.forEachDependent(sid, r, c, (d) => {
        const j = push(d)
        if (!list) list = [j]
        else if (list.length < 8 ? !list.includes(j) : true) list.push(j)
      })
      if (list) {
        if (list.length >= 8) list = [...new Set(list)]
        edges[i] = list
        if (queue.length > indeg.length) {
          const grown = new Int32Array(queue.length * 2)
          grown.set(indeg)
          indeg = grown
        }
        for (const j of list) indeg[j]!++
      }
      if (++steps % YIELD_EVERY === 0) yield steps
    }
    // 2. Kahn.
    const n = queue.length
    const ready: number[] = []
    for (let i = 0; i < n; i++) if (indeg[i] === 0) ready.push(i)
    const done: number[] = []
    const evaluated = new Uint8Array(n)
    let evaluatedCount = 0
    const drain = function* (this: Engine): Generator<number, void, void> {
      while (ready.length) {
        const i = ready.pop()!
        if (evaluated[i]) continue
        evaluated[i] = 1
        evaluatedCount++
        const k = queue[i]!
        this.evalKey(k)
        done.push(k)
        const list = edges[i]
        if (list)
          for (const j of list) {
            if (--indeg[j]! === 0) ready.push(j)
          }
        if (done.length % YIELD_EVERY === 0) yield done.length
      }
    }.bind(this)
    yield* drain()
    // 3. Lo que queda está en un ciclo o depende de uno.
    if (evaluatedCount < n) {
      const restIdx: number[] = []
      for (let i = 0; i < n; i++) if (!evaluated[i]) restIdx.push(i)
      const cyclic = findCycles(restIdx, edges, evaluated)
      const markCircular = (i: number) => {
        const k = queue[i]!
        const { sid, r, c } = decodeKey(k)
        const sh = this.sheet(sid)
        const cell = sh && getCell(sh, r, c)
        if (cell && cell.f !== undefined) cell.v = ERR.circ
        this.circular.add(k)
        evaluated[i] = 1
        evaluatedCount++
        done.push(k)
      }
      for (const i of cyclic) markCircular(i)
      for (const i of cyclic)
        for (const j of edges[i] ?? []) {
          if (cyclic.has(j)) continue
          if (--indeg[j]! === 0) ready.push(j)
        }
      yield* drain()
      // Por seguridad: cualquier resto (no debería haberlo) se marca circular.
      for (let i = 0; i < n; i++) if (!evaluated[i]) markCircular(i)
    }
    return done
  }

  /** Recalcula de forma síncrona (ediciones). */
  recalcSync(roots: Iterable<number>, all = false): number[] {
    const gen = this.recalc(roots, all)
    for (;;) {
      const r = gen.next()
      if (r.done) return r.value
    }
  }

  /** Prepara el grafo y recalcula todo, de golpe. */
  fullSync() {
    runSync(this.build())
    this.recalcSync([], true)
  }

  /** Prepara el grafo y recalcula todo, en trozos. */
  *full(): Step {
    yield* this.build()
    const gen = this.recalc([], true)
    for (;;) {
      const r = gen.next()
      if (r.done) return
      yield r.value
    }
  }

  /** Valor actual de una celda. */
  value(sid: number, r: number, c: number): Scalar {
    const sh = this.sheet(sid)
    return sh ? (getCell(sh, r, c)?.v ?? null) : null
  }

  /** Evalúa una fórmula suelta (validación personalizada, formato condicional) en el contexto de una celda. */
  evalFormula(node: Node, sid: number, r: number, c: number): Scalar {
    this.ctx.sid = sid
    this.ctx.row = r
    this.ctx.col = c
    try {
      return evaluateToScalar(node, this.ctx)
    } catch {
      return ERR.value
    }
  }

  /** Contexto para funciones de la interfaz que necesitan evaluar con el libro. */
  context(sid: number, r: number, c: number): EvalContext {
    this.ctx.sid = sid
    this.ctx.row = r
    this.ctx.col = c
    return this.ctx
  }
}

function hasUnknown(n: Node): boolean {
  switch (n.t) {
    case 'fn':
      return !n.known || n.args.some(hasUnknown)
    case 'un':
    case 'paren':
      return hasUnknown(n.x)
    case 'bin':
      return hasUnknown(n.a) || hasUnknown(n.b)
    default:
      return false
  }
}

const inPrec = (p: Prec, r: number, c: number) => r >= p.r1 && r <= p.r2 && c >= p.c1 && c <= p.c2

const bucketId = (r: number, c: number) => Math.floor(r / ROW_BLOCK) * MAX_COLS + c

/** Cubos que ocupa un rango, o null si son demasiados (el rango va a la lista de rangos anchos). */
function bucketIds(p: Prec): number[] | null {
  const b1 = Math.floor(p.r1 / ROW_BLOCK)
  const b2 = Math.floor(Math.min(p.r2, MAX_ROWS - 1) / ROW_BLOCK)
  const n = (b2 - b1 + 1) * (p.c2 - p.c1 + 1)
  if (n > MAX_BUCKETS_PER_RANGE) return null
  const ids: number[] = []
  for (let b = b1; b <= b2; b++) for (let c = p.c1; c <= p.c2; c++) ids.push(b * MAX_COLS + c)
  return ids
}

/** Índices locales que forman parte de algún ciclo (Tarjan iterativo sobre los nodos sin evaluar). */
function findCycles(nodes: number[], edges: (number[] | undefined)[], skip: Uint8Array): Set<number> {
  const index = new Map<number, number>()
  const low = new Map<number, number>()
  const onStack = new Set<number>()
  const stack: number[] = []
  const cyclic = new Set<number>()
  let idx = 0
  const nodeSet = new Set(nodes)
  const out = (v: number) => (edges[v] ?? []).filter((w) => nodeSet.has(w) && !skip[w])
  for (const start of nodes) {
    if (index.has(start)) continue
    const work: { v: number; i: number; e: number[] }[] = [{ v: start, i: 0, e: out(start) }]
    index.set(start, idx)
    low.set(start, idx++)
    stack.push(start)
    onStack.add(start)
    while (work.length) {
      const top = work[work.length - 1]!
      if (top.i < top.e.length) {
        const w = top.e[top.i++]!
        if (!index.has(w)) {
          index.set(w, idx)
          low.set(w, idx++)
          stack.push(w)
          onStack.add(w)
          work.push({ v: w, i: 0, e: out(w) })
        } else if (onStack.has(w)) low.set(top.v, Math.min(low.get(top.v)!, index.get(w)!))
        continue
      }
      work.pop()
      if (work.length) {
        const parent = work[work.length - 1]!.v
        low.set(parent, Math.min(low.get(parent)!, low.get(top.v)!))
      }
      if (low.get(top.v) === index.get(top.v)) {
        const comp: number[] = []
        for (;;) {
          const w = stack.pop()!
          onStack.delete(w)
          comp.push(w)
          if (w === top.v) break
        }
        const selfLoop = comp.length === 1 && (edges[comp[0]!] ?? []).includes(comp[0]!)
        if (comp.length > 1 || selfLoop) for (const w of comp) cyclic.add(w)
      }
    }
  }
  return cyclic
}

export { isError }
