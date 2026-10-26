/**
 * Libro editable: el modelo, el motor de cálculo y el historial (deshacer/rehacer).
 *
 * Toda modificación pasa por una transacción (`book.edit`). La transacción guarda el estado
 * anterior de lo que toca (celdas, propiedades de hoja, lista de hojas y nombres) y, al terminar,
 * actualiza el motor: recalcula solo lo afectado o, tras cambios de estructura, todo.
 *
 * Las celdas se tratan como inmutables: nunca se modifican en su sitio, se sustituyen. Así
 * guardar «antes» es guardar la referencia. (El motor sí escribe `v` en las celdas con fórmula,
 * pero al deshacer se vuelven a calcular.)
 */
import { cellKey } from './address'
import { Engine, runSliced } from './engine'
import { cloneSheetMeta, getCell, restoreSheetMeta, setCellRaw, sheetById, type Cell, type DefinedName, type Sheet, type Workbook } from './model'

interface CellChange {
  sid: number
  r: number
  c: number
  before: Cell | undefined
  after: Cell | undefined
}

interface WorkbookShape {
  sheets: Sheet[]
  names: DefinedName[]
  active: number
}

interface Entry {
  label: string
  cells: Map<number, CellChange>
  metas: Map<number, { before: Omit<Sheet, 'rows'>; after: Omit<Sheet, 'rows'> }>
  shape?: { before: WorkbookShape; after: WorkbookShape }
  /** Hace falta rehacer todo el grafo de cálculo (estructura, nombres, tablas). */
  full: boolean
  /** Datos de la interfaz (selección) antes y después. */
  ui?: { before: unknown; after: unknown }
}

const shapeOf = (wb: Workbook): WorkbookShape => ({ sheets: [...wb.sheets], names: structuredClone(wb.names), active: wb.active })

/** Más de estas celdas cambiadas: es más rápido rehacer el grafo entero. */
const FULL_THRESHOLD = 4000

export class Tx {
  readonly cells = new Map<number, CellChange>()
  readonly metaBefore = new Map<number, Omit<Sheet, 'rows'>>()
  shapeBefore: WorkbookShape | null = null
  full = false

  constructor(readonly wb: Workbook) {}

  sheet(sid: number): Sheet {
    const sh = sheetById(this.wb, sid)
    if (!sh) throw new Error('La hoja ya no existe.')
    return sh
  }

  get(sid: number, r: number, c: number): Cell | undefined {
    const sh = sheetById(this.wb, sid)
    return sh ? getCell(sh, r, c) : undefined
  }

  /** Sustituye una celda (undefined la borra). */
  set(sid: number, r: number, c: number, cell: Cell | undefined) {
    const sh = this.sheet(sid)
    const key = cellKey(sid, r, c)
    const prev = getCell(sh, r, c)
    const rec = this.cells.get(key)
    if (rec) rec.after = cell
    else this.cells.set(key, { sid, r, c, before: prev, after: cell })
    setCellRaw(sh, r, c, cell)
  }

  /** Avisa de que se van a cambiar propiedades de la hoja (anchos, combinaciones, formato condicional…). */
  meta(sid: number): Sheet {
    const sh = this.sheet(sid)
    if (!this.metaBefore.has(sid)) this.metaBefore.set(sid, cloneSheetMeta(sh))
    return sh
  }

  /** Avisa de que se va a cambiar la lista de hojas, los nombres definidos o la hoja activa. */
  shape(): Workbook {
    if (!this.shapeBefore) this.shapeBefore = shapeOf(this.wb)
    this.full = true
    return this.wb
  }

  /** Cambios que obligan a rehacer el grafo de cálculo (filas insertadas, tablas…). */
  structural() {
    this.full = true
  }
}

export type Listener = (info: { label: string; recalculated: number }) => void

export class Book {
  readonly engine: Engine
  private undoStack: Entry[] = []
  private redoStack: Entry[] = []
  private listeners = new Set<Listener>()
  /** Aumenta con cada cambio (para refrescar la interfaz y las cachés). */
  version = 0
  /** Cambios desde el último guardado. */
  private savedVersion = 0
  private ui: () => unknown = () => undefined

  constructor(readonly wb: Workbook) {
    this.engine = new Engine(wb)
  }

  /** Prepara el grafo y recalcula todo en trozos (no bloquea la interfaz). */
  async init(onProgress?: (done: number) => void) {
    await runSliced(this.engine.full(), { onProgress })
    this.version++
  }

  /** Datos de la interfaz (selección) que se restauran al deshacer. */
  setUiState(get: () => unknown) {
    this.ui = get
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit(label: string, recalculated: number) {
    this.version++
    for (const l of this.listeners) l({ label, recalculated })
  }

  get dirty() {
    return this.version !== this.savedVersion
  }

  markSaved() {
    this.savedVersion = this.version
  }

  canUndo() {
    return this.undoStack.length > 0
  }
  canRedo() {
    return this.redoStack.length > 0
  }
  undoLabel() {
    return this.undoStack[this.undoStack.length - 1]?.label
  }
  redoLabel() {
    return this.redoStack[this.redoStack.length - 1]?.label
  }

  /**
   * Ejecuta una modificación. Si `fn` lanza un error, se deshace lo que hubiera hecho y el
   * error se propaga (con su mensaje para el usuario).
   */
  edit<T>(label: string, fn: (tx: Tx) => T): T {
    const tx = new Tx(this.wb)
    const uiBefore = this.ui()
    let result: T
    try {
      result = fn(tx)
    } catch (e) {
      this.revert(tx)
      throw e
    }
    const metas = new Map<number, { before: Omit<Sheet, 'rows'>; after: Omit<Sheet, 'rows'> }>()
    for (const [sid, before] of tx.metaBefore) {
      const sh = sheetById(this.wb, sid)
      if (sh) metas.set(sid, { before, after: cloneSheetMeta(sh) })
    }
    // Quitar celdas que no cambiaron de verdad.
    for (const [k, ch] of tx.cells) if (ch.before === ch.after) tx.cells.delete(k)
    const entry: Entry = {
      label,
      cells: tx.cells,
      metas,
      shape: tx.shapeBefore ? { before: tx.shapeBefore, after: shapeOf(this.wb) } : undefined,
      full: tx.full || metas.size > 0 && [...metas.values()].some((m) => JSON.stringify(m.before.tables) !== JSON.stringify(m.after.tables)),
      ui: { before: uiBefore, after: undefined }
    }
    if (!entry.cells.size && !entry.metas.size && !entry.shape) return result
    entry.ui!.after = this.ui()
    this.undoStack.push(entry)
    if (this.undoStack.length > 200) this.undoStack.shift()
    this.redoStack = []
    const n = this.sync(entry)
    this.emit(label, n)
    return result
  }

  /** Deshace lo hecho por una transacción fallida. */
  private revert(tx: Tx) {
    for (const ch of tx.cells.values()) {
      const sh = sheetById(this.wb, ch.sid) ?? tx.shapeBefore?.sheets.find((s) => s.id === ch.sid)
      if (sh) setCellRaw(sh, ch.r, ch.c, ch.before)
    }
    for (const [sid, meta] of tx.metaBefore) {
      const sh = sheetById(this.wb, sid) ?? tx.shapeBefore?.sheets.find((s) => s.id === sid)
      if (sh) restoreSheetMeta(sh, meta)
    }
    if (tx.shapeBefore) this.applyShape(tx.shapeBefore)
  }

  private applyShape(shape: WorkbookShape) {
    this.wb.sheets.splice(0, this.wb.sheets.length, ...shape.sheets)
    this.wb.names = structuredClone(shape.names)
    this.wb.active = Math.min(shape.active, this.wb.sheets.length - 1)
  }

  private findSheet(sid: number, entry: Entry): Sheet | undefined {
    return sheetById(this.wb, sid) ?? entry.shape?.before.sheets.find((s) => s.id === sid) ?? entry.shape?.after.sheets.find((s) => s.id === sid)
  }

  /** Actualiza el motor tras aplicar (o deshacer) una entrada. Devuelve cuántas celdas se recalcularon. */
  private sync(entry: Entry): number {
    if (entry.full || entry.cells.size > FULL_THRESHOLD) {
      this.engine.fullSync()
      return -1
    }
    const keys: number[] = []
    const sheets = new Set<number>()
    for (const [key, ch] of entry.cells) {
      sheets.add(ch.sid)
      keys.push(key)
    }
    // Filtrar u ocultar filas cambia lo que suman los SUBTOTALES (la fila de totales de una tabla).
    const rowsShown = (m: Omit<Sheet, 'rows'>) => `${[...m.filteredRows].sort((a, b) => a - b)}|${[...m.hiddenRows].sort((a, b) => a - b)}`
    if (this.engine.subtotals.size && [...entry.metas.values()].some((m) => rowsShown(m.before) !== rowsShown(m.after))) keys.push(...this.engine.subtotals)
    for (const sid of sheets) this.engine.touchSheet(sid)
    for (const ch of entry.cells.values()) this.engine.indexCell(ch.sid, ch.r, ch.c)
    return this.engine.recalcSync(keys).length
  }

  private apply(entry: Entry, dir: 'undo' | 'redo') {
    const undo = dir === 'undo'
    if (entry.shape) this.applyShape(undo ? entry.shape.before : entry.shape.after)
    for (const ch of entry.cells.values()) {
      const sh = this.findSheet(ch.sid, entry)
      if (sh) setCellRaw(sh, ch.r, ch.c, undo ? ch.before : ch.after)
    }
    for (const [sid, m] of entry.metas) {
      const sh = this.findSheet(sid, entry)
      if (sh) restoreSheetMeta(sh, undo ? m.before : m.after)
    }
    const n = this.sync(entry)
    this.emit(undo ? `Deshacer: ${entry.label}` : `Rehacer: ${entry.label}`, n)
  }

  /** Deshace el último cambio. Devuelve el estado de interfaz de antes (selección) o undefined. */
  undo(): { ui: unknown } | null {
    const e = this.undoStack.pop()
    if (!e) return null
    this.apply(e, 'undo')
    this.redoStack.push(e)
    return { ui: e.ui?.before }
  }

  /**
   * Deshace el último cambio sin dejarlo para rehacer (un valor que rechaza la validación de
   * datos no debe volver con Ctrl Y).
   */
  rollback() {
    if (!this.undoStack.length) return
    this.undo()
    this.redoStack.pop()
  }

  redo(): { ui: unknown } | null {
    const e = this.redoStack.pop()
    if (!e) return null
    this.apply(e, 'redo')
    this.undoStack.push(e)
    return { ui: e.ui?.after }
  }

  /** Recalcula las funciones volátiles (HOY, AHORA, ALEATORIO…) — F9. */
  recalcVolatile() {
    const keys = [...this.engine.volatile]
    if (!keys.length) return
    const n = this.engine.recalcSync(keys).length
    this.emit('Recalcular', n)
  }

  /** Recalcula todo (Ctrl Alt F9). */
  recalcAll() {
    this.engine.fullSync()
    this.emit('Recalcular todo', -1)
  }
}
