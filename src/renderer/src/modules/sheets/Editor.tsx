import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import type { EditorProps } from '../types'
import { MAX_COLS, MAX_ROWS, colToName, parseRect, rectToA1, type Rect } from '@core/sheets/address'
import { Book } from '@core/sheets/book'
import { Engine } from '@core/sheets/engine'
import { listOptions, passesValidation, validationAt } from '@core/sheets/cf'
import type { CsvDialect } from '@core/sheets/csv'
import { editText, formatValue } from '@core/sheets/format'
import { enToEs } from '@core/sheets/formula/parser'
import { getCell, sheetById, usedRect, type Chart, type Sheet, type Style, type StylePatch, type Workbook } from '@core/sheets/model'
import * as ops from '@core/sheets/ops'
import { isError } from '@core/sheets/values'
import { sheetsClient } from './sheetsClient'
import { Grid, type GridHandle } from './Grid'
import { FormulaBar } from './FormulaBar'
import { SheetTabs } from './SheetTabs'
import { Toolbar } from './Toolbar'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { FilterMenu } from './FilterMenu'
import { FindBar } from './FindBar'
import { SheetDialogs, type DialogState } from './dialogs'
import { printableWorkbook } from './print'
import { FONT_STACK } from './paint'
import { REF_COLORS, canPickRef, currentCall, findRefs, refText, suggestFunctions, toggleAbsolute, typingFunction } from './formulaText'
import { FN_HINTS } from './fnHints'
import type { EditState, Move, Popup, Selection } from './types'
import './sheets.css'

/* ── Carga ─────────────────────────────────────────────────────────────── */

export default function Editor(props: EditorProps) {
  const { bytes, register, tab } = props
  const [state, setState] = useState<{ book: Book; dialect: CsvDialect | null; progress?: number } | { error: string } | null>(null)
  const isCsv = tab.file.format.id === 'csv'

  useEffect(() => {
    let alive = true
    setState(null)
    ;(async () => {
      let wb: Workbook
      let dialect: CsvDialect | null = null
      if (isCsv) {
        const r = await sheetsClient.readCsv(bytes, tab.file.name.replace(/\.[^.]+$/, '').slice(0, 31))
        wb = r.wb
        dialect = r.dialect
      } else {
        wb = bytes.length ? await sheetsClient.readXlsx(bytes) : (await import('@core/sheets/model')).newWorkbook()
      }
      const book = new Book(wb)
      await book.init((n) => alive && setState({ book, dialect, progress: n }))
      if (alive) setState({ book, dialect })
    })().catch((e: unknown) => alive && setState({ error: e instanceof Error ? e.message : String(e) }))
    return () => {
      alive = false
    }
  }, [bytes, isCsv, tab.file.name])

  const failed = state && 'error' in state
  useEffect(() => {
    if (!failed) return
    register({ serialize: async () => bytes })
    return () => register(null)
  }, [failed, bytes, register])

  if (state && 'error' in state)
    return (
      <div className="overview">
        <div className="notice notice-error">
          <AlertTriangle size={16} style={{ flex: 'none', marginTop: 2 }} />
          <div>
            <p>
              <strong>No se puede abrir este libro.</strong>
            </p>
            <p>{state.error}</p>
          </div>
        </div>
      </div>
    )
  if (!state || state.progress !== undefined)
    return (
      <div className="pdf-message" aria-busy="true">
        {state?.progress ? `Calculando fórmulas… (${state.progress.toLocaleString('es-ES')})` : 'Abriendo libro…'}
      </div>
    )
  return <SheetEditor {...props} book={state.book} dialect={state.dialect} />
}

/* ── Utilidades ────────────────────────────────────────────────────────── */

const isFullCols = (r: Rect) => r.r1 === 0 && r.r2 >= MAX_ROWS - 1
const isFullRows = (r: Rect) => r.c1 === 0 && r.c2 >= MAX_COLS - 1

function cellRect(r: number, c: number): Rect {
  return { r1: r, c1: c, r2: r, c2: c }
}

function readAccent(): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()
  return /^#[0-9a-f]{6}$/i.test(v) ? v : '#0a6cff'
}

/** Texto que se edita en una celda: la fórmula en español o el valor. */
function editTextOf(sh: Sheet, r: number, c: number): string {
  const cell = getCell(sh, r, c)
  if (!cell) return ''
  if (cell.f !== undefined) {
    try {
      return `=${enToEs(cell.f)}`
    } catch {
      return `=${cell.f}`
    }
  }
  const t = editText(cell.v, cell.s?.fmt)
  return typeof cell.v === 'string' && /^[=+\-@]/.test(cell.v) && cell.v.length > 1 ? `'${t}` : t
}

/* ── Editor ────────────────────────────────────────────────────────────── */

function SheetEditor({ tab, setDirty, register, services, book, dialect }: EditorProps & { book: Book; dialect: CsvDialect | null }) {
  const wb = book.wb
  const [version, setVersion] = useState(book.version)
  const [, setViewTick] = useState(0)
  const bumpView = () => setViewTick((t) => t + 1)
  const sh = wb.sheets[wb.active] ?? wb.sheets[0]!
  const sid = sh.id
  const selections = useRef(new Map<number, Selection>())
  const initialSel = (s: Sheet): Selection => {
    const a = s.active ?? { r: s.freeze.rows, c: s.freeze.cols }
    return { active: a, ranges: [cellRect(a.r, a.c)] }
  }
  const [sel, setSelState] = useState<Selection>(() => selections.current.get(sid) ?? initialSel(sh))
  const selRef = useRef(sel)
  selRef.current = sel
  const setSel = useCallback(
    (s: Selection) => {
      selections.current.set(wb.sheets[wb.active]!.id, s)
      selRef.current = s
      setSelState(s)
    },
    [wb]
  )
  const [editing, setEditing] = useState<EditState | null>(null)
  const editingRef = useRef(editing)
  editingRef.current = editing
  const [popupIndex, setPopupIndex] = useState(0)
  const [clip, setClip] = useState<ops.Clip | null>(null)
  const clipText = useRef<string>('')
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [filterMenu, setFilterMenu] = useState<{ r: number; c: number; x: number; y: number } | null>(null)
  const [listMenu, setListMenu] = useState<{ r: number; c: number; x: number; y: number; options: string[] } | null>(null)
  const [find, setFind] = useState<{ replace: boolean } | null>(null)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [notice, setNotice] = useState(wb.unsupported.length > 0)
  const grid = useRef<GridHandle>(null)
  const dark = document.documentElement.dataset['theme'] === 'dark'
  const accent = useMemo(readAccent, [])

  // Cambios del libro → interfaz y «cambios sin guardar».
  useEffect(() => {
    return book.subscribe(() => {
      setVersion(book.version)
      setDirty(true)
    })
  }, [book, setDirty])
  useEffect(() => {
    book.setUiState(() => ({ sid: wb.sheets[wb.active]?.id, sel: selRef.current }))
  }, [book, wb])

  // Al abrir, el foco va a la hoja (se puede escribir o moverse con el teclado enseguida).
  useEffect(() => {
    const t = window.setTimeout(() => grid.current?.focus(), 50)
    return () => window.clearTimeout(t)
  }, [])

  // Guardar y exportar.
  const csvWarned = useRef(false)
  useEffect(() => {
    register({
      serialize: async () => {
        if (dialect) {
          if (!csvWarned.current && (wb.sheets.length > 1 || wb.sheets.some((s) => [...s.rows.values()].some((row) => [...row.values()].some((c) => c.f !== undefined || c.s))))) {
            csvWarned.current = true
            services.toast('info', 'El CSV solo guarda valores', 'Se guarda la hoja activa sin fórmulas, formatos ni otras hojas. Usa «Guardar como» .xlsx para conservarlo todo.')
          }
          return sheetsClient.writeCsv(wb, wb.active, dialect)
        }
        return sheetsClient.writeXlsx(wb)
      },
      toPrintableHtml: async () => ({ html: printableWorkbook(book) })
    })
    return () => register(null)
  }, [book, wb, dialect, register, services])

  /* ── Ejecutar cambios ──────────────────────────────────────────────── */

  const run = useCallback(
    <T,>(label: string, fn: (tx: Parameters<Parameters<Book['edit']>[1]>[0]) => T): T | undefined => {
      try {
        return book.edit(label, fn)
      } catch (e) {
        services.toast('error', e instanceof ops.EditError ? e.message : `No se pudo ${label.toLowerCase()}`, e instanceof ops.EditError ? undefined : e instanceof Error ? e.message : String(e))
        return undefined
      }
    },
    [book, services]
  )

  const rects = () => selRef.current.ranges
  const focusGrid = () => requestAnimationFrame(() => grid.current?.focus())

  const switchSheet = (index: number) => {
    if (index < 0 || index >= wb.sheets.length || index === wb.active) return
    if (editingRef.current) commit('none', { ctrl: false })
    selections.current.set(sh.id, selRef.current)
    wb.active = index
    const next = wb.sheets[index]!
    setSelState(selections.current.get(next.id) ?? initialSel(next))
    setFilterMenu(null)
    bumpView()
    focusGrid()
  }

  // Tras deshacer, cambiar de hoja si hace falta y restaurar la selección.
  const restore = (ui: unknown) => {
    const u = ui as { sid?: number; sel?: Selection } | undefined
    if (!u) return
    const idx = wb.sheets.findIndex((s) => s.id === u.sid)
    if (idx >= 0 && idx !== wb.active) wb.active = idx
    if (u.sel) setSelState(u.sel)
    bumpView()
  }
  const undo = () => {
    const r = book.undo()
    if (r) restore(r.ui)
  }
  const redo = () => {
    const r = book.redo()
    if (r) restore(r.ui)
  }

  /* ── Edición de celdas ─────────────────────────────────────────────── */

  const startEdit = (mode: 'enter' | 'edit', text?: string, source: 'cell' | 'bar' = 'cell') => {
    const { r, c } = selRef.current.active
    const t = text ?? (mode === 'edit' ? editTextOf(sh, r, c) : '')
    setPopupIndex(0)
    setEditing({ r, c, text: t, mode, source, caret: t.length, caretSeq: Date.now(), pick: null })
  }

  const editChange = (text: string, caret: number) => {
    setEditing((e) => (e ? { ...e, text, caret, pick: e.text === text ? e.pick : null } : e))
    setPopupIndex(0)
  }

  const moveActive = (move: Move, within = true) => {
    const s = selRef.current
    let { r, c } = s.active
    const range = s.ranges[s.ranges.length - 1]!
    const multi = within && s.ranges.length === 1 && (range.r1 !== range.r2 || range.c1 !== range.c2) && !isFullCols(range) && !isFullRows(range)
    const m = ops.expandToMerges(sh, cellRect(r, c))
    const rowsAxis = (dr: number) => {
      let x = dr > 0 ? m.r2 + 1 : m.r1 - 1
      while (x >= 0 && x < MAX_ROWS && (sh.hiddenRows.has(x) || sh.filteredRows.has(x))) x += dr
      return Math.max(0, Math.min(MAX_ROWS - 1, x))
    }
    const colsAxis = (dc: number) => {
      let x = dc > 0 ? m.c2 + 1 : m.c1 - 1
      while (x >= 0 && x < MAX_COLS && sh.hiddenCols.has(x)) x += dc
      return Math.max(0, Math.min(MAX_COLS - 1, x))
    }
    if (move === 'none') return
    if (multi) {
      // Dentro de la selección: recorrerla.
      if (move === 'down' || move === 'up') {
        const d = move === 'down' ? 1 : -1
        r = d > 0 ? m.r2 + 1 : m.r1 - 1
        if (r > range.r2) {
          r = range.r1
          c = c + 1 > range.c2 ? range.c1 : c + 1
        } else if (r < range.r1) {
          r = range.r2
          c = c - 1 < range.c1 ? range.c2 : c - 1
        }
      } else {
        const d = move === 'right' ? 1 : -1
        c = d > 0 ? m.c2 + 1 : m.c1 - 1
        if (c > range.c2) {
          c = range.c1
          r = r + 1 > range.r2 ? range.r1 : r + 1
        } else if (c < range.c1) {
          c = range.c2
          r = r - 1 < range.r1 ? range.r2 : r - 1
        }
      }
      setSel({ ranges: s.ranges, active: { r, c } })
      return
    }
    if (move === 'down') r = rowsAxis(1)
    if (move === 'up') r = rowsAxis(-1)
    if (move === 'right') c = colsAxis(1)
    if (move === 'left') c = colsAxis(-1)
    setSel({ active: { r, c }, ranges: [ops.expandToMerges(sh, cellRect(r, c))] })
  }

  /**
   * Como Excel: tras escribir una fila con Tab, Intro baja a la columna donde se empezó (no a la
   * de la última celda). `tabRun` recuerda esa columna y dónde debe estar la celda activa.
   */
  const tabRun = useRef<{ startC: number; at: { r: number; c: number } } | null>(null)
  const moveAfter = (move: Move, key?: 'enter' | 'tab') => {
    const s = selRef.current
    const one = s.ranges.length === 1 && (() => {
      const m = ops.expandToMerges(sh, cellRect(s.active.r, s.active.c))
      const r = s.ranges[0]!
      return r.r1 === m.r1 && r.c1 === m.c1 && r.r2 === m.r2 && r.c2 === m.c2
    })()
    const run0 = tabRun.current
    const onRun = !!run0 && run0.at.r === s.active.r && run0.at.c === s.active.c
    tabRun.current = null
    if (one && key === 'tab' && move === 'right') {
      const startC = onRun ? run0!.startC : s.active.c
      moveActive('right')
      tabRun.current = { startC, at: { ...selRef.current.active } }
      return
    }
    moveActive(move)
    if (one && key === 'enter' && move === 'down' && onRun) {
      const r = selRef.current.active.r
      setSel({ active: { r, c: run0!.startC }, ranges: [ops.expandToMerges(sh, cellRect(r, run0!.startC))] })
    }
  }

  function commit(move: Move, opts: { ctrl: boolean; key?: 'enter' | 'tab' }) {
    const e = editingRef.current
    if (!e) return
    const target = sheetById(wb, sid)
    if (!target) return
    let ok: boolean
    if (opts.ctrl) {
      ok = run('Escribir', (tx) => {
        for (const rect of selRef.current.ranges) ops.setInputRange(tx, sid, rect, e.text)
        return true
      }) === true
    } else {
      ok = run('Escribir', (tx) => {
        ops.setInput(tx, sid, e.r, e.c, e.text)
        widenToFit(tx, e.r, e.c)
        return true
      }) === true
    }
    if (!ok) return
    // Validación de datos
    const v = validationAt(sh, e.r, e.c)
    if (v) {
      const value = getCell(sh, e.r, e.c)?.v ?? null
      if (!passesValidation(book, sh, v, e.r, e.c, value)) {
        const msg = v.error || 'El valor no coincide con las restricciones de validación de datos definidas para esta celda.'
        if ((v.errorStyle ?? 'stop') === 'stop') {
          book.rollback()
          services.toast('error', v.errorTitle || 'Valor no válido', msg)
          return
        }
        services.toast('info', v.errorTitle || 'Aviso', msg)
      }
    }
    setEditing(null)
    if (!opts.ctrl) moveAfter(move, opts.key)
    focusGrid()
  }

  /**
   * Como Excel: al escribir una fecha, un importe u otro número con formato que no cabe en una
   * columna de ancho estándar, la columna se ensancha (en vez de mostrar «########»).
   */
  const widened = useRef(new Map<number, Set<number>>())
  const measure = useRef<CanvasRenderingContext2D | null>(null)
  const widenToFit = (tx: Parameters<Parameters<Book['edit']>[1]>[0], r: number, c: number) => {
    const target = tx.sheet(sid)
    // Solo columnas de ancho estándar o que ya se ensancharon así (no las que ajustó el usuario).
    const auto = widened.current.get(sid)
    if ((target.colWidths.has(c) && !auto?.has(c)) || target.hiddenCols.has(c) || ops.expandToMerges(target, cellRect(r, c)).c2 !== c) return
    const cell = getCell(target, r, c)
    const fmt = cell?.s?.fmt
    if (!cell || !fmt || fmt === 'General' || fmt.trim() === '@' || cell.s?.wrap) return
    let v = cell.v
    if (cell.f !== undefined) {
      const node = Engine.parseCell(cell)
      if (!node || cell.unk) return
      v = book.engine.evalFormula(node, sid, r, c)
    }
    if (typeof v !== 'number') return
    const shown = formatValue(v, fmt)
    if (shown.fillAt !== undefined) return
    measure.current ??= document.createElement('canvas').getContext('2d')
    const ctx = measure.current
    if (!ctx) return
    const st = cell.s
    ctx.font = `${st?.font?.i ? 'italic ' : ''}${st?.font?.b ? '700 ' : ''}${((st?.font?.size ?? 11) * 4) / 3}px ${FONT_STACK(st?.font?.name)}`
    const need = Math.ceil(ctx.measureText(shown.text).width + 3 * 2 + (st?.indent ?? 0) * 9 + 2)
    if (need <= (target.colWidths.get(c) ?? target.defaultColWidth)) return
    ops.setColWidths(tx, sid, [c], Math.min(need, 400))
    if (!auto) widened.current.set(sid, new Set([c]))
    else auto.add(c)
  }

  const cancel = () => {
    setEditing(null)
    focusGrid()
  }

  // Elegir referencias con el ratón mientras se escribe una fórmula.
  const canPick = () => {
    const e = editingRef.current
    if (!e) return false
    return !!e.pick || canPickRef(e.text, e.caret)
  }
  const pickRef = (rect: Rect, sheetName: string, keys?: { anchor: { r: number; c: number }; cursor: { r: number; c: number } }) => {
    setEditing((e) => {
      if (!e) return e
      const editSheet = sheetById(wb, sid)?.name
      const ref = refText(rect.r2 >= MAX_ROWS - 1 ? { ...rect } : rect, sheetName, editSheet)
      const fullCol = rect.r1 === 0 && rect.r2 >= MAX_ROWS - 1
      const fullRow = rect.c1 === 0 && rect.c2 >= MAX_COLS - 1
      const text = fullCol ? `${colToName(rect.c1)}:${colToName(rect.c2)}` : fullRow ? `${rect.r1 + 1}:${rect.r2 + 1}` : ref
      const start = e.pick?.start ?? e.caret
      const end = e.pick?.end ?? e.caret
      const next = e.text.slice(0, start) + text + e.text.slice(end)
      // El modo no cambia: tras elegir, las flechas siguen moviendo la referencia (como Excel).
      return { ...e, text: next, caret: start + text.length, caretSeq: Date.now(), pick: { start, end: start + text.length, ...(keys ?? { anchor: { r: rect.r1, c: rect.c1 }, cursor: { r: Math.min(rect.r2, MAX_ROWS - 1), c: Math.min(rect.c2, MAX_COLS - 1) } }) } }
    })
  }

  /**
   * Señalar con las flechas (modo «Señalar» de Excel): tras «=», «(», «;» o un operador, las
   * flechas eligen la celda vecina de la que se edita en vez de confirmar; Mayús amplía el rango
   * y Ctrl salta al borde de los datos. Devuelve false si la tecla no es para señalar.
   */
  const pickByKey = (ev: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    const e = editingRef.current
    const dir: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
    const d = dir[ev.key]
    if (!e || !d || e.source !== 'cell' || ev.altKey) return false
    if (!(e.mode === 'enter' || e.pick) || !canPick()) return false
    ev.preventDefault()
    const [dr, dc] = d
    const from = e.pick?.cursor ?? { r: e.r, c: e.c }
    const step = (p: { r: number; c: number }) => {
      if (ev.ctrlKey || ev.metaKey) return dataEdge(p.r, p.c, dr, dc)
      let r = p.r + dr
      let c = p.c + dc
      while (r > 0 && r < MAX_ROWS - 1 && dr && (sh.hiddenRows.has(r) || sh.filteredRows.has(r))) r += dr
      while (c > 0 && c < MAX_COLS - 1 && dc && sh.hiddenCols.has(c)) c += dc
      return { r: Math.max(0, Math.min(MAX_ROWS - 1, r)), c: Math.max(0, Math.min(MAX_COLS - 1, c)) }
    }
    // Sin referencia elegida, la primera flecha parte de la celda que se edita.
    const cursor = step(from)
    const anchor = ev.shiftKey && e.pick?.anchor ? e.pick.anchor : ev.shiftKey && !e.pick ? { r: e.r, c: e.c } : cursor
    const rect = ops.expandToMerges(sh, { r1: Math.min(anchor.r, cursor.r), c1: Math.min(anchor.c, cursor.c), r2: Math.max(anchor.r, cursor.r), c2: Math.max(anchor.c, cursor.c) })
    pickRef(rect, sh.name, { anchor, cursor })
    grid.current?.scrollTo(cursor.r, cursor.c)
    return true
  }

  // Autocompletar funciones y ayuda de argumentos.
  const popup: Popup | null = useMemo(() => {
    if (!editing || !editing.text.startsWith('=')) return null
    const typing = typingFunction(editing.text, editing.caret)
    const items = typing ? suggestFunctions(typing.prefix).filter((n) => n !== typing.prefix || !FN_HINTS[n]) : []
    const call = currentCall(editing.text, editing.caret)
    const h = call ? FN_HINTS[call.name] : undefined
    return { items, index: Math.min(popupIndex, Math.max(0, items.length - 1)), hint: h && call ? { name: call.name, args: h.args, arg: Math.min(call.arg, h.args.length - 1), desc: h.desc } : null }
  }, [editing, popupIndex])

  const pickFunction = (i: number) => {
    const e = editingRef.current
    if (!e || !popup) return
    const name = popup.items[i]
    const typing = typingFunction(e.text, e.caret)
    if (!name || !typing) return
    const text = `${e.text.slice(0, typing.start)}${name}(${e.text.slice(e.caret)}`
    const caret = typing.start + name.length + 1
    setEditing({ ...e, text, caret, caretSeq: Date.now(), pick: null })
  }

  const onEditKey = (ev: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    const e = editingRef.current
    if (!e) return false
    if (popup && popup.items.length) {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault()
        setPopupIndex((i) => (i + (ev.key === 'ArrowDown' ? 1 : popup.items.length - 1)) % popup.items.length)
        return true
      }
      if (ev.key === 'Tab') {
        ev.preventDefault()
        pickFunction(popup.index)
        return true
      }
    }
    if (pickByKey(ev)) return true
    if (ev.key === 'F4') {
      ev.preventDefault()
      const t = toggleAbsolute(e.text, ev.currentTarget.selectionStart)
      if (t) setEditing({ ...e, text: t.text, caret: t.caret, caretSeq: Date.now(), pick: null })
      return true
    }
    if (ev.key === 'F2') {
      ev.preventDefault()
      setEditing({ ...e, mode: e.mode === 'enter' ? 'edit' : 'enter' })
      return true
    }
    return false
  }

  const formulaRefs = useMemo(() => {
    if (!editing || !editing.text.startsWith('=')) return []
    let i = 0
    const out: { rect: Rect; color: string }[] = []
    for (const r of findRefs(editing.text)) {
      const color = REF_COLORS[i++ % REF_COLORS.length]!
      if (!r.sheet || r.sheet.toLowerCase() === sh.name.toLowerCase()) out.push({ rect: r.rect, color })
    }
    return out
  }, [editing, sh.name])

  /* ── Navegación y atajos ───────────────────────────────────────────── */

  const dataEdge = (r: number, c: number, dr: number, dc: number): { r: number; c: number } => {
    const has = (rr: number, cc: number) => {
      const cell = getCell(sh, rr, cc)
      return !!cell && (cell.v !== null || cell.f !== undefined)
    }
    const used = usedRect(sh)
    const limitR = dr > 0 ? Math.max(used?.r2 ?? 0, r) + 1 : 0
    const limitC = dc > 0 ? Math.max(used?.c2 ?? 0, c) + 1 : 0
    let rr = r
    let cc = c
    const next = () => {
      rr += dr
      cc += dc
    }
    const inside = () => rr >= 0 && cc >= 0 && rr < MAX_ROWS && cc < MAX_COLS && (dr <= 0 || rr <= limitR) && (dc <= 0 || cc <= limitC)
    const cur = has(r, c)
    next()
    if (!inside()) return { r: Math.max(0, Math.min(rr - dr, MAX_ROWS - 1)), c: Math.max(0, Math.min(cc - dc, MAX_COLS - 1)) }
    if (cur && has(rr, cc)) {
      while (inside() && has(rr + dr, cc + dc)) next()
      return { r: rr, c: cc }
    }
    while (inside() && !has(rr, cc)) next()
    if (!inside()) return dr > 0 ? { r: MAX_ROWS - 1, c } : dc > 0 ? { r, c: MAX_COLS - 1 } : { r: Math.max(0, rr), c: Math.max(0, cc) }
    return { r: rr, c: cc }
  }

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    const s = selRef.current
    const ctrl = e.ctrlKey || e.metaKey
    const k = e.key
    const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
    if (arrows[k]) {
      e.preventDefault()
      const [dr, dc] = arrows[k]!
      if (e.shiftKey) {
        // Ampliar la selección desde la celda activa.
        const last = s.ranges[s.ranges.length - 1]!
        const a = s.active
        let edgeR = last.r1 === a.r ? last.r2 : last.r1
        let edgeC = last.c1 === a.c ? last.c2 : last.c1
        if (ctrl) {
          const t = dataEdge(edgeR, edgeC, dr, dc)
          edgeR = t.r
          edgeC = t.c
        } else {
          edgeR = Math.max(0, Math.min(MAX_ROWS - 1, edgeR + dr))
          edgeC = Math.max(0, Math.min(MAX_COLS - 1, edgeC + dc))
        }
        const rect = ops.expandToMerges(sh, { r1: Math.min(a.r, edgeR), c1: Math.min(a.c, edgeC), r2: Math.max(a.r, edgeR), c2: Math.max(a.c, edgeC) })
        setSel({ active: a, ranges: [...s.ranges.slice(0, -1), rect] })
        grid.current?.scrollTo(edgeR, edgeC)
        return true
      }
      if (ctrl) {
        const t = dataEdge(s.active.r, s.active.c, dr, dc)
        setSel({ active: t, ranges: [ops.expandToMerges(sh, cellRect(t.r, t.c))] })
        return true
      }
      moveActive(dr > 0 ? 'down' : dr < 0 ? 'up' : dc > 0 ? 'right' : 'left', false)
      return true
    }
    if (k === 'Enter' || k === 'Tab') {
      e.preventDefault()
      moveAfter(k === 'Enter' ? (e.shiftKey ? 'up' : 'down') : e.shiftKey ? 'left' : 'right', k === 'Enter' ? 'enter' : 'tab')
      return true
    }
    if (k === 'Home') {
      e.preventDefault()
      const t = ctrl ? { r: sh.freeze.rows, c: sh.freeze.cols } : { r: s.active.r, c: 0 }
      setSel({ active: t, ranges: [cellRect(t.r, t.c)] })
      return true
    }
    if (k === 'End' && ctrl) {
      e.preventDefault()
      const u = usedRect(sh)
      const t = { r: u?.r2 ?? 0, c: u?.c2 ?? 0 }
      setSel({ active: t, ranges: [cellRect(t.r, t.c)] })
      return true
    }
    if (k === 'PageDown' || k === 'PageUp') {
      e.preventDefault()
      if (ctrl) {
        const vis = wb.sheets.map((x, i) => ({ x, i })).filter(({ x }) => x.state === 'visible')
        const pos = vis.findIndex(({ i }) => i === wb.active)
        const next = vis[pos + (k === 'PageDown' ? 1 : -1)]
        if (next) switchSheet(next.i)
        return true
      }
      const n = 25
      const r = Math.max(0, Math.min(MAX_ROWS - 1, s.active.r + (k === 'PageDown' ? n : -n)))
      setSel({ active: { r, c: s.active.c }, ranges: [cellRect(r, s.active.c)] })
      return true
    }
    if (k === 'F2') {
      e.preventDefault()
      startEdit('edit')
      return true
    }
    if (k === 'Delete') {
      e.preventDefault()
      run('Borrar', (tx) => ops.clearRange(tx, sid, rects(), 'contents'))
      return true
    }
    if (k === 'Backspace') {
      e.preventDefault()
      startEdit('enter', '')
      return true
    }
    if (k === 'Escape') {
      if (clip) {
        setClip(null)
        return true
      }
      return false
    }
    if (k === 'F9') {
      e.preventDefault()
      if (ctrl && e.altKey) book.recalcAll()
      else book.recalcVolatile()
      return true
    }
    if (k === 'F11' && e.shiftKey) {
      e.preventDefault()
      addSheet()
      return true
    }
    if (e.altKey && (k === '=' || (e.shiftKey && k === '0'))) {
      e.preventDefault()
      autoSum('SUMA')
      return true
    }
    if (ctrl && !e.altKey) {
      const key = k.toLowerCase()
      switch (key) {
        case 'z':
          e.preventDefault()
          if (e.shiftKey) redo()
          else undo()
          return true
        case 'y':
          e.preventDefault()
          redo()
          return true
        case 'b':
        case 'n':
          e.preventDefault()
          toggleFont('b')
          return true
        case 'i':
        case 'k':
          if (key === 'k') return false
          e.preventDefault()
          toggleFont('i')
          return true
        case 'u':
        case 's':
          if (key === 's') return false
          e.preventDefault()
          toggleFont('u')
          return true
        case '5':
          e.preventDefault()
          toggleFont('s')
          return true
        case 'a': {
          e.preventDefault()
          const region = ops.currentRegion(sh, s.active.r, s.active.c)
          const last = s.ranges[s.ranges.length - 1]!
          const same = last.r1 === region.r1 && last.c1 === region.c1 && last.r2 === region.r2 && last.c2 === region.c2
          const single = region.r1 === region.r2 && region.c1 === region.c2
          setSel({ active: s.active, ranges: [same || single ? { r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 } : region] })
          return true
        }
        case 'd':
        case 'r': {
          e.preventDefault()
          const last = s.ranges[s.ranges.length - 1]!
          if (key === 'd' && last.r2 > last.r1) run('Rellenar hacia abajo', (tx) => ops.paste(tx, sid, { r: last.r1 + 1, c: last.c1 }, ops.copyClip(wb, sid, { ...last, r2: last.r1 }), 'all', { ...last, r1: last.r1 + 1 }))
          else if (key === 'd' && last.r1 > 0) run('Rellenar hacia abajo', (tx) => ops.paste(tx, sid, { r: last.r1, c: last.c1 }, ops.copyClip(wb, sid, { ...last, r1: last.r1 - 1, r2: last.r1 - 1 }), 'all', last))
          else if (key === 'r' && last.c2 > last.c1) run('Rellenar a la derecha', (tx) => ops.paste(tx, sid, { r: last.r1, c: last.c1 + 1 }, ops.copyClip(wb, sid, { ...last, c2: last.c1 }), 'all', { ...last, c1: last.c1 + 1 }))
          else if (key === 'r' && last.c1 > 0) run('Rellenar a la derecha', (tx) => ops.paste(tx, sid, { r: last.r1, c: last.c1 }, ops.copyClip(wb, sid, { ...last, c1: last.c1 - 1, c2: last.c1 - 1 }), 'all', last))
          return true
        }
        // Fecha con «;» y hora con «:» (Ctrl ; y Ctrl Mayús ; en un teclado inglés; Ctrl Mayús , y
        // Ctrl Mayús . en uno español). Ctrl , es el atajo de Ajustes de la aplicación: no se toca.
        case ';':
        case ':': {
          e.preventDefault()
          const now = new Date()
          const text = key === ':' ? `${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}` : `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`
          startEdit('enter', text)
          return true
        }
        case '1':
          e.preventDefault()
          setDialog({ kind: 'format' })
          return true
        case 'f':
        case 'h':
          e.preventDefault()
          setFind({ replace: key === 'h' })
          return true
        case 'l':
          if (e.shiftKey) {
            e.preventDefault()
            toggleFilter()
            return true
          }
          return false
        case 't':
          e.preventDefault()
          setDialog({ kind: 'table' })
          return true
        case ' ':
          e.preventDefault()
          setSel({ active: s.active, ranges: s.ranges.map((r) => ({ r1: 0, c1: r.c1, r2: MAX_ROWS - 1, c2: r.c2 })) })
          return true
        case '+':
          e.preventDefault()
          insertSmart()
          return true
        case '-':
          e.preventDefault()
          deleteSmart()
          return true
      }
      return false
    }
    if (k === ' ' && e.shiftKey) {
      e.preventDefault()
      setSel({ active: s.active, ranges: s.ranges.map((r) => ({ r1: r.r1, c1: 0, r2: r.r2, c2: MAX_COLS - 1 })) })
      return true
    }
    return false
  }

  /* ── Portapapeles ──────────────────────────────────────────────────── */

  const onCopy = (e: React.ClipboardEvent, cut: boolean) => {
    if (sel.ranges.length > 1) {
      services.toast('error', 'No se puede copiar una selección múltiple', 'Selecciona un solo rango.')
      e.preventDefault()
      return
    }
    try {
      const c = ops.copyClip(wb, sid, sel.ranges[0]!, cut)
      const { text, html } = ops.clipToText(c)
      e.clipboardData.setData('text/plain', text)
      e.clipboardData.setData('text/html', html)
      e.preventDefault()
      clipText.current = text.replace(/\r\n/g, '\n')
      setClip(c)
    } catch (err) {
      e.preventDefault()
      services.toast('error', err instanceof Error ? err.message : 'No se pudo copiar')
    }
  }

  const onPaste = (e: React.ClipboardEvent) => {
    e.preventDefault()
    const text = e.clipboardData.getData('text/plain')
    const at = { r: sel.ranges[sel.ranges.length - 1]!.r1, c: sel.ranges[sel.ranges.length - 1]!.c1 }
    const target = sel.ranges[sel.ranges.length - 1]!
    // Lo copiado aquí mismo: se pega con fórmulas y formato.
    if (clip && text.replace(/\r\n/g, '\n') === clipText.current) {
      const out = run(clip.cut ? 'Mover' : 'Pegar', (tx) => ops.paste(tx, sid, at, clip, 'all', target))
      if (out) setSel({ active: at, ranges: [out] })
      if (clip.cut) setClip(null)
      return
    }
    let rows: string[][] | null = null
    const html = e.clipboardData.getData('text/html')
    if (html && /<table/i.test(html)) {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      const trs = [...doc.querySelectorAll('tr')]
      if (trs.length) rows = trs.map((tr) => [...tr.querySelectorAll('td,th')].map((td) => (td.textContent ?? '').replace(/ /g, ' ').trim()))
    }
    if (!rows && text) rows = ops.parseClipboardText(text)
    if (!rows) return
    const out = run('Pegar', (tx) => {
      const rect = ops.pasteText(tx, sid, at, rows!)
      // Fechas o importes pegados que no caben: la columna se ensancha, como al escribirlos.
      for (let r = rect.r1; r <= Math.min(rect.r2, rect.r1 + 500); r++) for (let c = rect.c1; c <= Math.min(rect.c2, rect.c1 + 100); c++) widenToFit(tx, r, c)
      return rect
    })
    if (out) setSel({ active: at, ranges: [out] })
  }

  const pasteSpecial = (mode: ops.PasteMode) => {
    if (!clip) {
      services.toast('info', 'Primero copia celdas de esta aplicación', 'El pegado especial usa lo último que copiaste aquí con Ctrl C.')
      return
    }
    const at = { r: sel.ranges[0]!.r1, c: sel.ranges[0]!.c1 }
    const out = run('Pegado especial', (tx) => ops.paste(tx, sid, at, { ...clip, cut: false }, mode, mode === 'transpose' ? undefined : sel.ranges[0]))
    if (out) setSel({ active: at, ranges: [out] })
  }

  /* ── Comandos ──────────────────────────────────────────────────────── */

  const activeStyle: Style | undefined = getCell(sh, sel.active.r, sel.active.c)?.s ?? sh.colStyles.get(sel.active.c)
  const styleAll = (patch: StylePatch | ((s: Style | undefined) => Style | undefined), label = 'Formato') => run(label, (tx) => ops.styleRange(tx, sid, rects(), patch as StylePatch))
  const toggleFont = (k: 'b' | 'i' | 'u' | 's') => styleAll({ font: { [k]: !activeStyle?.font?.[k] } })

  const addSheet = () => {
    const created = run('Insertar hoja', (tx) => ops.addSheet(tx, undefined, wb.active + 1))
    if (created) {
      setSelState(initialSel(created))
      bumpView()
      focusGrid()
    }
  }

  const insertSmart = () => {
    const last = sel.ranges[sel.ranges.length - 1]!
    if (isFullRows(last)) run('Insertar filas', (tx) => ops.insertRows(tx, sid, last.r1, last.r2 - last.r1 + 1))
    else if (isFullCols(last)) run('Insertar columnas', (tx) => ops.insertCols(tx, sid, last.c1, last.c2 - last.c1 + 1))
    else setDialog({ kind: 'insertCells' })
  }
  const deleteSmart = () => {
    const last = sel.ranges[sel.ranges.length - 1]!
    if (isFullRows(last)) run('Eliminar filas', (tx) => ops.deleteRows(tx, sid, last.r1, last.r2 - last.r1 + 1))
    else if (isFullCols(last)) run('Eliminar columnas', (tx) => ops.deleteCols(tx, sid, last.c1, last.c2 - last.c1 + 1))
    else setDialog({ kind: 'deleteCells' })
  }

  const sortRegion = (): { rect: Rect; header: boolean } => {
    const last = sel.ranges[sel.ranges.length - 1]!
    const single = last.r1 === last.r2 && last.c1 === last.c2
    const rect = single ? ops.currentRegion(sh, last.r1, last.c1) : last
    const top = rect.r1
    const header = rect.r2 > rect.r1 && Array.from({ length: rect.c2 - rect.c1 + 1 }, (_, i) => getCell(sh, top, rect.c1 + i)?.v).every((v) => v === null || v === undefined || typeof v === 'string') && Array.from({ length: rect.c2 - rect.c1 + 1 }, (_, i) => getCell(sh, top + 1, rect.c1 + i)?.v).some((v) => typeof v === 'number')
    return { rect, header }
  }

  const quickSort = (desc: boolean) => {
    const { rect, header } = sortRegion()
    run('Ordenar', (tx) => ops.sortRange(tx, sid, rect, [{ col: sel.active.c, desc }], header))
  }

  const toggleFilter = () => {
    if (sh.autoFilter) {
      run('Quitar filtro', (tx) => ops.setAutoFilter(tx, sid, null))
      return
    }
    const last = sel.ranges[sel.ranges.length - 1]!
    const rect = last.r1 === last.r2 && last.c1 === last.c2 ? ops.currentRegion(sh, last.r1, last.c1) : last
    if (rect.r1 === rect.r2) {
      services.toast('info', 'Selecciona una tabla de datos con encabezados', 'El filtro necesita al menos una fila de encabezados y una de datos.')
      return
    }
    run('Filtro', (tx) => ops.setAutoFilter(tx, sid, rect))
  }

  const autoSum = (fn: string) => {
    const last = sel.ranges[sel.ranges.length - 1]!
    if (last.r1 !== last.r2 || last.c1 !== last.c2) {
      // Totales debajo de cada columna seleccionada.
      const row = last.r2 + 1
      run('Autosuma', (tx) => {
        for (let c = last.c1; c <= last.c2; c++) ops.setInput(tx, sid, row, c, `=${fn}(${colToName(c)}${last.r1 + 1}:${colToName(c)}${last.r2 + 1})`)
      })
      return
    }
    const { r, c } = sel.active
    const num = (rr: number, cc: number) => typeof getCell(sh, rr, cc)?.v === 'number'
    let r1 = r - 1
    while (r1 >= 0 && num(r1, c)) r1--
    let range = ''
    if (r1 < r - 1) range = `${colToName(c)}${r1 + 2}:${colToName(c)}${r}`
    else {
      let c1 = c - 1
      while (c1 >= 0 && num(r, c1)) c1--
      if (c1 < c - 1) range = `${colToName(c1 + 1)}${r + 1}:${colToName(c - 1)}${r + 1}`
    }
    const text = `=${fn}(${range})`
    setEditing({ r, c, text, mode: 'edit', source: 'cell', caret: text.length - 1, caretSeq: Date.now(), pick: range ? null : { start: text.length - 1, end: text.length - 1 } })
  }

  const insertChart = (type: Chart['type']) => {
    const last = sel.ranges[sel.ranges.length - 1]!
    const rect = last.r1 === last.r2 && last.c1 === last.c2 ? ops.currentRegion(sh, last.r1, last.c1) : last
    try {
      const base = ops.chartFromRange(sh, rect, type)
      const anchor = { r: rect.r1, c: Math.min(MAX_COLS - 8, rect.c2 + 2), dx: 0, dy: 0, w: 480, h: 288 }
      run('Insertar gráfico', (tx) => ops.addChart(tx, sid, { ...base, anchor }))
    } catch (e) {
      services.toast('error', e instanceof Error ? e.message : 'No se pudo crear el gráfico')
    }
  }

  const resize = (axis: 'row' | 'col', indices: number[], px: number | null) => {
    // Un ancho elegido a mano ya no se ensancha solo al escribir.
    if (axis === 'col') for (const c of indices) widened.current.get(sid)?.delete(c)
    return run(axis === 'col' ? 'Ancho de columna' : 'Alto de fila', (tx) => (axis === 'col' ? ops.setColWidths(tx, sid, indices, px) : ops.setRowHeights(tx, sid, indices, px)))
  }

  const autofit = (axis: 'row' | 'col', indices: number[]) => {
    const ctx = document.createElement('canvas').getContext('2d')!
    if (axis === 'col') {
      const widths = indices.map((c) => {
        let w = 0
        for (const [r, row] of sh.rows) {
          const cell = row.get(c)
          if (!cell || cell.v === null || sh.merges.some((m) => m.c1 !== m.c2 && r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2)) continue
          const s = cell.s
          ctx.font = `${s?.font?.b ? '700 ' : ''}${((s?.font?.size ?? 11) * 4) / 3}px "${s?.font?.name ?? 'Calibri'}", Carlito, "Segoe UI", sans-serif`
          const t = formatValue(cell.v, s?.fmt).text
          w = Math.max(w, ...t.split('\n').map((l) => ctx.measureText(l).width))
        }
        return w
      })
      run('Autoajustar', (tx) => indices.forEach((c, i) => ops.setColWidths(tx, sid, [c], widths[i]! > 0 ? Math.ceil(widths[i]! + 12) : null)))
    } else {
      run('Autoajustar', (tx) => ops.setRowHeights(tx, sid, indices, null))
    }
  }

  const contextMenu = (x: number, y: number, kind: 'cell' | 'row' | 'col') => {
    // La selección puede haber cambiado en este mismo clic (aún no hay nuevo render).
    const cur = selRef.current
    const last = cur.ranges[cur.ranges.length - 1]!
    const n = kind === 'row' ? last.r2 - last.r1 + 1 : last.c2 - last.c1 + 1
    const cell = getCell(sh, cur.active.r, cur.active.c)
    const items: MenuItem[] = [
      { label: 'Cortar', hint: 'Ctrl X', run: () => document.execCommand('cut') },
      { label: 'Copiar', hint: 'Ctrl C', run: () => document.execCommand('copy') },
      {
        label: 'Pegar',
        hint: 'Ctrl V',
        // Un pegado normal en la hoja (como Ctrl V): la interfaz nunca lee el portapapeles por su cuenta.
        run: () => {
          grid.current?.focus()
          window.setTimeout(() => services.paste(), 30)
        }
      },
      {
        label: 'Pegado especial',
        disabled: !clip,
        sub: [
          { label: 'Solo valores', run: () => pasteSpecial('values') },
          { label: 'Solo fórmulas', run: () => pasteSpecial('formulas') },
          { label: 'Solo formato', run: () => pasteSpecial('formats') },
          { label: 'Transponer', run: () => pasteSpecial('transpose') },
          { label: 'Ancho de columnas', run: () => pasteSpecial('widths') }
        ]
      },
      'sep'
    ]
    if (kind === 'row') {
      items.push(
        { label: n > 1 ? `Insertar ${n} filas encima` : 'Insertar fila encima', run: () => run('Insertar filas', (tx) => ops.insertRows(tx, sid, last.r1, n)) },
        { label: n > 1 ? `Eliminar ${n} filas` : 'Eliminar fila', run: () => run('Eliminar filas', (tx) => ops.deleteRows(tx, sid, last.r1, n)) },
        { label: 'Alto de fila…', run: () => setDialog({ kind: 'size', axis: 'row' }) },
        { label: 'Ocultar', run: () => run('Ocultar filas', (tx) => ops.setHidden(tx, sid, 'row', last.r1, last.r2, true)) },
        { label: 'Mostrar', run: () => run('Mostrar filas', (tx) => ops.setHidden(tx, sid, 'row', Math.max(0, last.r1 - 1), last.r2 + 1, false)) }
      )
    } else if (kind === 'col') {
      items.push(
        { label: n > 1 ? `Insertar ${n} columnas a la izquierda` : 'Insertar columna a la izquierda', run: () => run('Insertar columnas', (tx) => ops.insertCols(tx, sid, last.c1, n)) },
        { label: n > 1 ? `Eliminar ${n} columnas` : 'Eliminar columna', run: () => run('Eliminar columnas', (tx) => ops.deleteCols(tx, sid, last.c1, n)) },
        { label: 'Ancho de columna…', run: () => setDialog({ kind: 'size', axis: 'col' }) },
        { label: 'Autoajustar ancho', run: () => autofit('col', Array.from({ length: Math.min(n, 200) }, (_, i) => last.c1 + i)) },
        { label: 'Ocultar', run: () => run('Ocultar columnas', (tx) => ops.setHidden(tx, sid, 'col', last.c1, last.c2, true)) },
        { label: 'Mostrar', run: () => run('Mostrar columnas', (tx) => ops.setHidden(tx, sid, 'col', Math.max(0, last.c1 - 1), last.c2 + 1, false)) },
        'sep',
        { label: 'Ordenar de A a Z', run: () => quickSort(false) },
        { label: 'Ordenar de Z a A', run: () => quickSort(true) }
      )
    } else {
      items.push(
        { label: 'Insertar…', run: () => setDialog({ kind: 'insertCells' }) },
        { label: 'Eliminar…', run: () => setDialog({ kind: 'deleteCells' }) },
        {
          label: 'Borrar',
          sub: [
            { label: 'Contenido', hint: 'Supr', run: () => run('Borrar', (tx) => ops.clearRange(tx, sid, rects(), 'contents')) },
            { label: 'Formato', run: () => run('Borrar formato', (tx) => ops.clearRange(tx, sid, rects(), 'formats')) },
            { label: 'Todo', run: () => run('Borrar todo', (tx) => ops.clearRange(tx, sid, rects(), 'all')) }
          ]
        },
        'sep',
        { label: 'Ordenar de A a Z', run: () => quickSort(false) },
        { label: 'Ordenar de Z a A', run: () => quickSort(true) },
        { label: 'Ordenar…', run: () => setDialog({ kind: 'sort' }) },
        { label: sh.autoFilter ? 'Quitar filtro' : 'Filtro', hint: 'Ctrl Mayús L', run: toggleFilter },
        'sep',
        { label: cell?.note ? 'Editar nota…' : 'Insertar nota…', run: () => setDialog({ kind: 'note' }) },
        ...(cell?.note ? [{ label: 'Eliminar nota', run: () => run('Eliminar nota', (tx) => ops.setNote(tx, sid, cur.active.r, cur.active.c, undefined)) }] : []),
        { label: cell?.link ? 'Editar vínculo…' : 'Vínculo…', run: () => setDialog({ kind: 'link' }) },
        ...(cell?.link ? [{ label: 'Abrir vínculo', run: () => openLink(cell.link!) }, { label: 'Quitar vínculo', run: () => run('Quitar vínculo', (tx) => ops.setLink(tx, sid, cur.active.r, cur.active.c, undefined)) }] : []),
        'sep',
        { label: 'Definir nombre…', run: () => setDialog({ kind: 'names', create: true }) },
        { label: 'Formato de celdas…', hint: 'Ctrl 1', run: () => setDialog({ kind: 'format' }) }
      )
    }
    setMenu({ x, y, items })
  }

  const openLink = (url: string) => {
    if (/^(https?:|mailto:)/i.test(url)) window.open(url, '_blank', 'noopener')
    else if (/^#?'?[^!]+'?!/.test(url) || parseRect(url.replace(/^#/, ''))) {
      // Vínculo interno («#Hoja2!A1»).
      const t = url.replace(/^#/, '')
      const bang = t.lastIndexOf('!')
      const sheetName = bang >= 0 ? t.slice(0, bang).replace(/^'|'$/g, '') : sh.name
      const rect = parseRect(bang >= 0 ? t.slice(bang + 1) : t)
      const idx = wb.sheets.findIndex((s) => s.name.toLowerCase() === sheetName.toLowerCase())
      if (idx >= 0 && rect) {
        switchSheet(idx)
        setSelState({ active: { r: rect.r1, c: rect.c1 }, ranges: [rect] })
        grid.current?.scrollTo(rect.r1, rect.c1)
      }
    } else services.toast('error', 'Este vínculo no se puede abrir', 'Solo se abren direcciones web (https://), correos y vínculos dentro del libro.')
  }

  // Lista desplegable de validación
  const showList = (r: number, c: number, x: number, y: number) => {
    const v = validationAt(sh, r, c)
    if (!v) return
    setListMenu({ r, c, x, y, options: listOptions(book, sh, v, r, c) })
  }

  // Ir a una referencia o nombre desde el cuadro de nombres.
  const navigate = (text: string): boolean => {
    if (editingRef.current) commit('none', { ctrl: false })
    const t = text.trim()
    const bang = t.lastIndexOf('!')
    const sheetName = bang >= 0 ? t.slice(0, bang).replace(/^'|'$/g, '') : null
    let rect = parseRect(bang >= 0 ? t.slice(bang + 1) : t)
    let idx = sheetName ? wb.sheets.findIndex((s) => s.name.toLowerCase() === sheetName.toLowerCase()) : wb.active
    if (!rect) {
      const def = wb.names.find((n) => n.name.toLowerCase() === t.toLowerCase())
      if (def) {
        const m = /^(?:'?(.+?)'?!)?(\$?[A-Z]+\$?\d+(?::\$?[A-Z]+\$?\d+)?)$/i.exec(def.ref)
        if (m) {
          rect = parseRect(m[2]!)
          if (m[1]) idx = wb.sheets.findIndex((s) => s.name.toLowerCase() === m[1]!.toLowerCase())
        }
      }
      const table = wb.sheets.flatMap((s, i) => s.tables.map((tb) => ({ tb, i }))).find(({ tb }) => tb.name.toLowerCase() === t.toLowerCase())
      if (!rect && table) {
        rect = table.tb.rect
        idx = table.i
      }
    }
    if (!rect || idx < 0) return false
    if (idx !== wb.active) switchSheet(idx)
    setSelState({ active: { r: rect.r1, c: rect.c1 }, ranges: [rect] })
    grid.current?.scrollTo(rect.r1, rect.c1)
    focusGrid()
    return true
  }

  /* ── Barra de estado ───────────────────────────────────────────────── */

  const stats = useMemo(() => {
    let sum = 0
    let count = 0
    let nums = 0
    let cells = 0
    for (const rect of sel.ranges) {
      for (const [r, row] of sh.rows) {
        if (r < rect.r1 || r > rect.r2 || sh.filteredRows.has(r) || sh.hiddenRows.has(r)) continue
        for (const [c, cell] of row) {
          if (c < rect.c1 || c > rect.c2) continue
          cells++
          if (cell.v !== null && cell.v !== '') count++
          if (typeof cell.v === 'number') {
            sum += cell.v
            nums++
          }
        }
      }
    }
    return { sum, count, nums, cells }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, sh, version])

  const zoom = sh.zoom / 100
  const setZoom = (z: number) => {
    sh.zoom = Math.round(Math.max(25, Math.min(400, z * 100)))
    bumpView()
  }

  const nameBox = (() => {
    const last = sel.ranges[sel.ranges.length - 1]!
    if (editing) return `${colToName(editing.c)}${editing.r + 1}`
    if (last.r1 === last.r2 && last.c1 === last.c2) return `${colToName(sel.active.c)}${sel.active.r + 1}`
    const m = ops.expandToMerges(sh, cellRect(sel.active.r, sel.active.c))
    if (m.r1 === last.r1 && m.c1 === last.c1 && m.r2 === last.r2 && m.c2 === last.c2) return `${colToName(sel.active.c)}${sel.active.r + 1}`
    if (isFullCols(last) && isFullRows(last)) return 'Todo'
    if (isFullCols(last)) return `${colToName(last.c1)}:${colToName(last.c2)}`
    if (isFullRows(last)) return `${last.r1 + 1}:${last.r2 + 1}`
    return rectToA1(last)
  })()

  const cellContent = editing ? editing.text : editTextOf(sh, sel.active.r, sel.active.c)
  const activeValue = getCell(sh, sel.active.r, sel.active.c)?.v

  return (
    <div className="ss-root">
      <Toolbar
        book={book}
        sh={sh}
        style={activeStyle}
        canUndo={book.canUndo()}
        canRedo={book.canRedo()}
        undoLabel={book.undoLabel()}
        redoLabel={book.redoLabel()}
        onUndo={undo}
        onRedo={redo}
        onStyle={(patch, label) => styleAll(patch, label)}
        onBorders={(preset, color) => run('Bordes', (tx) => ops.setBorders(tx, sid, rects(), preset, color))}
        onDecimals={(d) => run('Decimales', (tx) => ops.changeDecimals(tx, sid, rects(), d))}
        onMerge={(mode) =>
          run('Combinar', (tx) => {
            const last = sel.ranges[sel.ranges.length - 1]!
            if (mode === 'unmerge') ops.unmergeCells(tx, sid, last)
            else ops.mergeCells(tx, sid, last, mode)
          })
        }
        onSort={quickSort}
        onSortDialog={() => setDialog({ kind: 'sort' })}
        onFilter={toggleFilter}
        filterOn={!!sh.autoFilter}
        onInsertRows={() => {
          const last = sel.ranges[sel.ranges.length - 1]!
          run('Insertar filas', (tx) => ops.insertRows(tx, sid, last.r1, Math.min(last.r2, last.r1 + 1000) - last.r1 + 1))
        }}
        onInsertCols={() => {
          const last = sel.ranges[sel.ranges.length - 1]!
          run('Insertar columnas', (tx) => ops.insertCols(tx, sid, last.c1, Math.min(last.c2, last.c1 + 200) - last.c1 + 1))
        }}
        onDeleteRows={() => {
          const last = sel.ranges[sel.ranges.length - 1]!
          run('Eliminar filas', (tx) => ops.deleteRows(tx, sid, last.r1, Math.min(last.r2 - last.r1 + 1, MAX_ROWS - last.r1)))
        }}
        onDeleteCols={() => {
          const last = sel.ranges[sel.ranges.length - 1]!
          run('Eliminar columnas', (tx) => ops.deleteCols(tx, sid, last.c1, Math.min(last.c2 - last.c1 + 1, MAX_COLS - last.c1)))
        }}
        onFreeze={(mode) =>
          run('Inmovilizar', (tx) => {
            if (mode === 'none') ops.setFreeze(tx, sid, 0, 0)
            else if (mode === 'row') ops.setFreeze(tx, sid, 1, 0)
            else if (mode === 'col') ops.setFreeze(tx, sid, 0, 1)
            else ops.setFreeze(tx, sid, sel.active.r, sel.active.c)
          })
        }
        onAutoSum={autoSum}
        onChart={insertChart}
        onDialog={(d) => setDialog(d)}
        onFind={(replace) => setFind({ replace })}
        onClearCf={(all) => run('Borrar reglas', (tx) => ops.clearCondFormats(tx, sid, all ? 'all' : rects()))}
        onWrap={() => styleAll({ wrap: !activeStyle?.wrap })}
        gridlines={sh.showGridLines}
        onGridlines={() => run('Líneas de cuadrícula', (tx) => (tx.meta(sid).showGridLines = !sh.showGridLines))}
      />
      {notice && (
        <div className="notice ss-notice" role="status">
          <AlertTriangle size={16} style={{ flex: 'none', marginTop: 2 }} />
          <p>
            <strong>Este libro tiene elementos que Astra no puede editar:</strong> {wb.unsupported.join('; ')}. Si guardas encima del archivo, <strong>esos elementos se perderán</strong>. Usa «Guardar como» (Ctrl Mayús S) para conservar el original.
          </p>
          <button className="icon-btn" aria-label="Cerrar aviso" onClick={() => setNotice(false)}>
            <X size={15} />
          </button>
        </div>
      )}
      <FormulaBar
        nameBox={nameBox}
        onNavigate={navigate}
        names={wb.names.map((n) => n.name).concat(wb.sheets.flatMap((s) => s.tables.map((t) => t.name)))}
        content={cellContent}
        editing={editing}
        isFormula={getCell(sh, sel.active.r, sel.active.c)?.f !== undefined}
        valueHint={activeValue !== undefined && activeValue !== null && isError(activeValue) ? 'Error' : null}
        onStart={(text, caret) => setEditing({ r: sel.active.r, c: sel.active.c, text, mode: 'edit', source: 'bar', caret, caretSeq: Date.now(), pick: null })}
        onChange={(text, caret) => editChange(text, caret)}
        onCommit={(move, ctrl, key) => commit(move, { ctrl, key })}
        onCancel={cancel}
        onKey={onEditKey}
        popup={editing?.source === 'bar' ? popup : null}
        onPopupPick={pickFunction}
        onInsertFunction={() => setDialog({ kind: 'function' })}
      />
      <div className="ss-main">
        {find && <FindBar book={book} sid={sid} replace={find.replace} onClose={() => (setFind(null), focusGrid())} onGo={(h) => navigate(`'${sheetById(wb, h.sid)!.name}'!${colToName(h.c)}${h.r + 1}`)} run={run} toast={services.toast} />}
        <Grid
          ref={grid}
          book={book}
          sh={sh}
          version={version}
          zoom={zoom}
          dark={dark}
          accent={accent}
          sel={sel}
          onSelect={(s) => {
            setSel(s)
            setMenu(null)
          }}
          editing={editing}
          copyRect={clip && clip.sid === sid ? clip.rect : null}
          refs={formulaRefs}
          popup={editing?.source === 'cell' ? popup : null}
          onPopupPick={pickFunction}
          onStartEdit={(mode, text) => startEdit(mode, text)}
          onEditChange={editChange}
          onCommit={(move, o) => commit(move, o)}
          onCancel={cancel}
          onKey={onKey}
          onEditKey={onEditKey}
          onCopy={onCopy}
          onPaste={onPaste}
          onFill={(src, target) => {
            const out = run('Rellenar', (tx) => ops.fillRange(tx, sid, src, target))
            void out
            setSel({ active: sel.active, ranges: [target] })
          }}
          onResize={resize}
          onAutofit={autofit}
          onContextMenu={contextMenu}
          onFilterButton={(r, c, x, y) => setFilterMenu({ r, c, x, y })}
          onValidationList={showList}
          onPickRef={pickRef}
          canPick={canPick}
          onChartChange={(id, patch) => run('Gráfico', (tx) => ops.updateChart(tx, sid, id, patch))}
          onChartEdit={(id) => setDialog({ kind: 'chart', id })}
          onChartDelete={(id) => run('Eliminar gráfico', (tx) => ops.removeChart(tx, sid, id))}
          onZoom={setZoom}
          onOpenLink={openLink}
        />
      </div>
      <SheetTabs
        book={book}
        active={wb.active}
        onSwitch={switchSheet}
        onAdd={addSheet}
        run={run}
        onChanged={() => {
          const cur = wb.sheets[wb.active]!
          setSelState(selections.current.get(cur.id) ?? initialSel(cur))
          bumpView()
        }}
      />
      <div className="sb" role="status" aria-label="Estado de la hoja">
        {stats.nums > 1 ? (
          <>
            <span>Promedio: {(stats.sum / stats.nums).toLocaleString('es-ES', { maximumFractionDigits: 10, useGrouping: 'always' })}</span>
            <span>Recuento: {stats.count.toLocaleString('es-ES')}</span>
            <span data-testid="ss-sum">Suma: {stats.sum.toLocaleString('es-ES', { maximumFractionDigits: 10, useGrouping: 'always' })}</span>
          </>
        ) : stats.count > 1 ? (
          <span>Recuento: {stats.count.toLocaleString('es-ES')}</span>
        ) : (
          <span>{sh.autoFilter && sh.filteredRows.size ? `Filtro: ${sh.filteredRows.size.toLocaleString('es-ES')} filas ocultas` : 'Listo'}</span>
        )}
        <span className="sb-grow" />
        <button className="tb-btn" aria-label="Alejar" onClick={() => setZoom(Math.max(0.25, zoom - 0.1))}>
          −
        </button>
        <button className="tb-btn sb-zoom" aria-label="Restablecer zoom" onClick={() => setZoom(1)}>
          {Math.round(zoom * 100)} %
        </button>
        <button className="tb-btn" aria-label="Acercar" onClick={() => setZoom(Math.min(4, zoom + 0.1))}>
          +
        </button>
      </div>

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => (setMenu(null), focusGrid())} />}
      {filterMenu && ops.filterTargetAt(sh, filterMenu.r, filterMenu.c) && (
        <FilterMenu
          sh={sh}
          row={filterMenu.r}
          col={filterMenu.c}
          x={filterMenu.x}
          y={filterMenu.y}
          onClose={() => (setFilterMenu(null), focusGrid())}
          onSort={(desc) => {
            const target = ops.filterTargetAt(sh, filterMenu.r, filterMenu.c)!
            run('Ordenar', (tx) => ops.sortRange(tx, sid, target.rect, [{ col: filterMenu.c, desc }], true))
            setFilterMenu(null)
          }}
          onApply={(fc) => {
            run('Filtrar', (tx) => ops.setFilterColumn(tx, sid, filterMenu.c, fc, filterMenu.r))
            setFilterMenu(null)
            focusGrid()
          }}
        />
      )}
      {listMenu && (
        <ContextMenu
          x={listMenu.x - 160}
          y={listMenu.y}
          items={listMenu.options.length ? listMenu.options.slice(0, 500).map((o) => ({ label: o, run: () => run('Escribir', (tx) => ops.setInput(tx, sid, listMenu.r, listMenu.c, o)) })) : [{ label: 'La lista está vacía', disabled: true, run: () => undefined }]}
          onClose={() => (setListMenu(null), focusGrid())}
          minWidth={160}
        />
      )}
      {dialog && (
        <SheetDialogs
          state={dialog}
          book={book}
          sh={sh}
          sel={sel}
          run={run}
          toast={services.toast}
          onClose={() => {
            setDialog(null)
            focusGrid()
          }}
          onNavigate={navigate}
          onInsertText={(text) => {
            const e = editingRef.current
            if (e) {
              const t = e.text.slice(0, e.caret) + text + e.text.slice(e.caret)
              setEditing({ ...e, text: t, caret: e.caret + text.length - 1, caretSeq: Date.now() })
            } else setEditing({ r: sel.active.r, c: sel.active.c, text: `=${text}`, mode: 'edit', source: 'cell', caret: text.length, caretSeq: Date.now(), pick: null })
          }}
        />
      )}
    </div>
  )
}
