import { useMemo, useState } from 'react'
import { Modal } from '../../components/Dialogs'
import { MAX_COLS, MAX_ROWS, colToName, parseRect, rectToA1, type Rect } from '@core/sheets/address'
import type { Book, Tx } from '@core/sheets/book'
import { FORMAT_PRESETS, formatCodeFromEs, formatCodeToEs, formatValue, parseInput } from '@core/sheets/format'
import { enToEs, esToEn } from '@core/sheets/formula/parser'
import { FUNCTION_NAMES } from '@core/sheets/formula/names'
import { getCell, type CfRule, type CfStyle, type Chart, type DefinedName, type Sheet, type Validation } from '@core/sheets/model'
import * as ops from '@core/sheets/ops'
import { dateToSerial, serialToParts } from '@core/sheets/dates'
import { FN_HINTS } from './fnHints'
import type { Selection } from './types'

export type CfPreset = 'greaterThan' | 'lessThan' | 'between' | 'equal' | 'containsText' | 'duplicateValues' | 'top10' | 'aboveAverage' | 'dataBar' | 'colorScale' | 'expression'

export type DialogState =
  | { kind: 'format' }
  | { kind: 'insertCells' }
  | { kind: 'deleteCells' }
  | { kind: 'sort' }
  | { kind: 'table' }
  | { kind: 'note' }
  | { kind: 'link' }
  | { kind: 'names'; create?: boolean }
  | { kind: 'size'; axis: 'row' | 'col' }
  | { kind: 'chart'; id: string }
  | { kind: 'function' }
  | { kind: 'cf'; preset: CfPreset }
  | { kind: 'cfManage' }
  | { kind: 'validation' }
  | { kind: 'pageSetup' }

type Run = <T>(label: string, fn: (tx: Tx) => T) => T | undefined

interface Common {
  book: Book
  sh: Sheet
  sel: Selection
  run: Run
  toast(tone: 'info' | 'error' | 'success', title: string, detail?: string): void
  onClose(): void
}

/* ── Conversión de valores escritos en los diálogos ────────────────────── */

/** «=A1*2» → fórmula canónica; «1,5» → «1.5»; «15/03/2026» → número de serie; otro texto → «"texto"». */
function toCanonical(text: string): string {
  const t = text.trim()
  if (t.startsWith('=')) return esToEn(t.slice(1))
  const p = parseInput(t)
  if (typeof p.value === 'number') return String(p.value)
  return `"${t.replace(/"/g, '""')}"`
}

function fromCanonical(f: string | undefined, dateLike = false): string {
  if (f === undefined) return ''
  const n = Number(f)
  if (f.trim() !== '' && Number.isFinite(n)) {
    if (dateLike && n > 0) {
      const d = serialToParts(n)
      return `${String(d.d).padStart(2, '0')}/${String(d.m).padStart(2, '0')}/${d.y}`
    }
    return String(n).replace('.', ',')
  }
  const s = /^"(.*)"$/s.exec(f)
  if (s) return s[1]!.replace(/""/g, '"')
  try {
    return `=${enToEs(f)}`
  } catch {
    return `=${f}`
  }
}

function selectionText(sel: Selection) {
  return sel.ranges.map(rectToA1).join(' ')
}

function parseRanges(text: string): Rect[] | null {
  const parts = text.split(/[\s;,]+/).filter(Boolean)
  const rects = parts.map((p) => parseRect(p.replace(/^.*!/, '')))
  return rects.length && rects.every(Boolean) ? (rects as Rect[]) : null
}

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <label className={`de-field${wide ? ' de-field-wide' : ''}`}>
      <span>{label}</span>
      {children}
    </label>
  )
}

function Actions({ onClose, onOk, okLabel = 'Aceptar', disabled, extra }: { onClose(): void; onOk(): void; okLabel?: string; disabled?: boolean; extra?: React.ReactNode }) {
  return (
    <div className="dialog-actions">
      {extra}
      <button type="button" className="btn" onClick={onClose}>
        Cancelar
      </button>
      <button type="submit" className="btn btn-primary" disabled={disabled} onClick={onOk}>
        {okLabel}
      </button>
    </div>
  )
}

/* ── Formato de celdas ─────────────────────────────────────────────────── */

const CATEGORIES: { id: string; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'number', label: 'Número' },
  { id: 'currency', label: 'Moneda' },
  { id: 'accounting', label: 'Contabilidad' },
  { id: 'date', label: 'Fecha' },
  { id: 'time', label: 'Hora' },
  { id: 'percent', label: 'Porcentaje' },
  { id: 'fraction', label: 'Fracción' },
  { id: 'scientific', label: 'Científica' },
  { id: 'text', label: 'Texto' },
  { id: 'custom', label: 'Personalizada' }
]

const DATE_CODES = ['dd/mm/yyyy', 'd/m/yy', 'dddd, d" de "mmmm" de "yyyy', 'd-mmm-yy', 'mmmm" de "yyyy', 'dd/mm/yyyy h:mm', 'yyyy-mm-dd']
const TIME_CODES = ['h:mm:ss', 'h:mm', 'h:mm AM/PM', '[h]:mm:ss', 'mm:ss']

function categoryOf(code: string): string {
  if (code === 'General') return 'general'
  if (code === '@') return 'text'
  if (DATE_CODES.includes(code)) return 'date'
  if (TIME_CODES.includes(code)) return 'time'
  if (code === FORMAT_PRESETS.accounting) return 'accounting'
  if (/%/.test(code)) return 'percent'
  if (/E\+/.test(code)) return 'scientific'
  if (/\?\//.test(code)) return 'fraction'
  if (/€/.test(code)) return 'currency'
  if (/^#?,?#*0(\.0+)?(;\[Red\]-?#?,?#*0(\.0+)?)?$/.test(code) || /^#,##0/.test(code)) return 'number'
  return 'custom'
}

function FormatDialog({ book, sh, sel, run, onClose }: Common) {
  const cell = getCell(sh, sel.active.r, sel.active.c)
  const st = cell?.s
  const initial = st?.fmt ?? 'General'
  const [tab, setTab] = useState<'number' | 'align'>('number')
  const [cat, setCat] = useState(categoryOf(initial))
  const decMatch = /0\.(0+)/.exec(initial)
  const [decimals, setDecimals] = useState(decMatch ? decMatch[1]!.length : 2)
  const [thousands, setThousands] = useState(/#,##0/.test(initial))
  const [negRed, setNegRed] = useState(/\[Red\]/.test(initial))
  const [dateCode, setDateCode] = useState(DATE_CODES.includes(initial) ? initial : DATE_CODES[0]!)
  const [timeCode, setTimeCode] = useState(TIME_CODES.includes(initial) ? initial : TIME_CODES[0]!)
  const [custom, setCustom] = useState(formatCodeToEs(initial))
  const [h, setH] = useState(st?.h ?? '')
  const [v, setV] = useState(st?.v ?? 'bottom')
  const [wrap, setWrap] = useState(!!st?.wrap)
  const [indent, setIndent] = useState(st?.indent ?? 0)

  const code = useMemo(() => {
    const dec = decimals > 0 ? `.${'0'.repeat(decimals)}` : ''
    switch (cat) {
      case 'general':
        return 'General'
      case 'number': {
        const base = `${thousands ? '#,##0' : '0'}${dec}`
        return negRed ? `${base};[Red]-${base}` : base
      }
      case 'currency': {
        const base = `#,##0${dec} "€"`
        return negRed ? `${base};[Red]-${base}` : base
      }
      case 'accounting':
        return decimals === 2 ? FORMAT_PRESETS.accounting : `_-* #,##0${dec} "€"_-;\\-* #,##0${dec} "€"_-;_-* "-"?? "€"_-;_-@_-`
      case 'date':
        return dateCode
      case 'time':
        return timeCode
      case 'percent':
        return `0${dec}%`
      case 'fraction':
        return '# ?/?'
      case 'scientific':
        return `0${dec || '.00'}E+00`
      case 'text':
        return '@'
      default:
        return formatCodeFromEs(custom || 'Estándar')
    }
  }, [cat, decimals, thousands, negRed, dateCode, timeCode, custom])

  const sample = cell?.v ?? (cat === 'date' || cat === 'time' ? 46096.5 : 1234.5678)
  const preview = formatValue(typeof sample === 'string' && cat !== 'text' && cat !== 'general' ? 1234.5678 : sample, code)

  const apply = () => {
    run('Formato de celdas', (tx) =>
      ops.styleRange(tx, sh.id, sel.ranges, {
        fmt: code === 'General' ? undefined : code,
        h: (h || undefined) as never,
        v: v === 'bottom' ? undefined : (v as never),
        wrap: wrap || undefined,
        indent: indent || undefined
      })
    )
    void book
    onClose()
  }

  return (
    <Modal onClose={onClose} label="Formato de celdas">
      <form className="settings ss-dialog" style={{ width: 'min(620px, calc(100vw - 32px))' }} onSubmit={(e) => e.preventDefault()}>
        <h2>Formato de celdas</h2>
        <div className="segmented" role="tablist">
          <button type="button" role="tab" aria-pressed={tab === 'number'} onClick={() => setTab('number')}>
            Número
          </button>
          <button type="button" role="tab" aria-pressed={tab === 'align'} onClick={() => setTab('align')}>
            Alineación
          </button>
        </div>
        {tab === 'number' ? (
          <div className="ss-format">
            <div className="ss-format-cats" role="listbox" aria-label="Categoría">
              {CATEGORIES.map((c) => (
                <button key={c.id} type="button" role="option" aria-selected={cat === c.id} onClick={() => setCat(c.id)}>
                  {c.label}
                </button>
              ))}
            </div>
            <div className="ss-format-opts">
              <div className="ss-format-preview" aria-label="Muestra">
                <span>Muestra</span>
                <strong style={{ color: preview.color }}>{preview.text || ' '}</strong>
              </div>
              {['number', 'currency', 'accounting', 'percent', 'scientific'].includes(cat) && (
                <Field label="Posiciones decimales">
                  <input className="field" type="number" min={0} max={10} value={decimals} onChange={(e) => setDecimals(Math.max(0, Math.min(10, Number(e.target.value) || 0)))} />
                </Field>
              )}
              {cat === 'number' && (
                <label className="settings-check">
                  <input type="checkbox" checked={thousands} onChange={(e) => setThousands(e.target.checked)} /> Usar separador de miles (.)
                </label>
              )}
              {(cat === 'number' || cat === 'currency') && (
                <label className="settings-check">
                  <input type="checkbox" checked={negRed} onChange={(e) => setNegRed(e.target.checked)} /> Números negativos en rojo
                </label>
              )}
              {cat === 'date' && (
                <Field label="Tipo">
                  <select className="field" value={dateCode} onChange={(e) => setDateCode(e.target.value)}>
                    {DATE_CODES.map((c) => (
                      <option key={c} value={c}>
                        {formatValue(46096.5, c).text}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {cat === 'time' && (
                <Field label="Tipo">
                  <select className="field" value={timeCode} onChange={(e) => setTimeCode(e.target.value)}>
                    {TIME_CODES.map((c) => (
                      <option key={c} value={c}>
                        {formatValue(0.6458, c).text}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {cat === 'custom' && (
                <Field label="Código de formato (como en Excel en español)">
                  <input className="field" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="#.##0,00 €" />
                </Field>
              )}
              {cat === 'text' && <p className="de-note">Lo que escribas se guardará como texto, aunque parezca un número o una fórmula.</p>}
              {cat === 'general' && <p className="de-note">Sin formato específico: los números se muestran tal cual.</p>}
            </div>
          </div>
        ) : (
          <div className="de-form">
            <Field label="Horizontal">
              <select className="field" value={h} onChange={(e) => setH(e.target.value as never)}>
                <option value="">General</option>
                <option value="left">Izquierda</option>
                <option value="center">Centrar</option>
                <option value="right">Derecha</option>
                <option value="justify">Justificar</option>
                <option value="centerContinuous">Centrar en la selección</option>
              </select>
            </Field>
            <Field label="Vertical">
              <select className="field" value={v} onChange={(e) => setV(e.target.value as never)}>
                <option value="top">Superior</option>
                <option value="middle">Centrar</option>
                <option value="bottom">Inferior</option>
              </select>
            </Field>
            <Field label="Sangría">
              <input className="field" type="number" min={0} max={15} value={indent} onChange={(e) => setIndent(Math.max(0, Math.min(15, Number(e.target.value) || 0)))} />
            </Field>
            <label className="settings-check de-field-wide">
              <input type="checkbox" checked={wrap} onChange={(e) => setWrap(e.target.checked)} /> Ajustar texto
            </label>
          </div>
        )}
        <Actions onClose={onClose} onOk={apply} />
      </form>
    </Modal>
  )
}

/* ── Insertar / eliminar celdas ────────────────────────────────────────── */

function CellsDialog({ sh, sel, run, onClose, mode }: Common & { mode: 'insert' | 'delete' }) {
  const [choice, setChoice] = useState(mode === 'insert' ? 'down' : 'up')
  const r = sel.ranges[sel.ranges.length - 1]!
  const ok = () => {
    run(mode === 'insert' ? 'Insertar celdas' : 'Eliminar celdas', (tx) => {
      if (choice === 'row') return mode === 'insert' ? ops.insertRows(tx, sh.id, r.r1, r.r2 - r.r1 + 1) : ops.deleteRows(tx, sh.id, r.r1, r.r2 - r.r1 + 1)
      if (choice === 'col') return mode === 'insert' ? ops.insertCols(tx, sh.id, r.c1, r.c2 - r.c1 + 1) : ops.deleteCols(tx, sh.id, r.c1, r.c2 - r.c1 + 1)
      if (mode === 'insert') return ops.insertCells(tx, sh.id, r, choice as 'down' | 'right')
      return ops.deleteCells(tx, sh.id, r, choice as 'up' | 'left')
    })
    onClose()
  }
  const opts =
    mode === 'insert'
      ? [
          ['down', 'Desplazar las celdas hacia abajo'],
          ['right', 'Desplazar las celdas hacia la derecha'],
          ['row', 'Insertar toda la fila'],
          ['col', 'Insertar toda la columna']
        ]
      : [
          ['up', 'Desplazar las celdas hacia arriba'],
          ['left', 'Desplazar las celdas hacia la izquierda'],
          ['row', 'Eliminar toda la fila'],
          ['col', 'Eliminar toda la columna']
        ]
  return (
    <Modal onClose={onClose} label={mode === 'insert' ? 'Insertar celdas' : 'Eliminar celdas'}>
      <form className="dialog" onSubmit={(e) => (e.preventDefault(), ok())}>
        <h2>{mode === 'insert' ? 'Insertar' : 'Eliminar'}</h2>
        <div className="ss-radios">
          {opts.map(([id, label]) => (
            <label key={id} className="settings-check">
              <input type="radio" name="cells" checked={choice === id} onChange={() => setChoice(id!)} /> {label}
            </label>
          ))}
        </div>
        <Actions onClose={onClose} onOk={() => undefined} />
      </form>
    </Modal>
  )
}

/* ── Ordenar ───────────────────────────────────────────────────────────── */

function SortDialog({ sh, sel, run, onClose }: Common) {
  const last = sel.ranges[sel.ranges.length - 1]!
  const initial = last.r1 === last.r2 && last.c1 === last.c2 ? ops.currentRegion(sh, last.r1, last.c1) : last
  const [rangeText, setRangeText] = useState(rectToA1(initial))
  const rect = parseRect(rangeText)
  const [header, setHeader] = useState(() => typeof getCell(sh, initial.r1, initial.c1)?.v === 'string' && initial.r2 > initial.r1)
  const [keys, setKeys] = useState<ops.SortKey[]>([{ col: Math.max(initial.c1, Math.min(sel.active.c, initial.c2)), desc: false }])
  const colLabel = (c: number) => {
    const v = rect && header ? getCell(sh, rect.r1, c)?.v : null
    return v !== null && v !== undefined && String(v) ? `${String(v)} (${colToName(c)})` : `Columna ${colToName(c)}`
  }
  const cols = rect ? Array.from({ length: Math.min(rect.c2, rect.c1 + 200) - rect.c1 + 1 }, (_, i) => rect.c1 + i) : []
  const ok = () => {
    if (!rect) return
    run('Ordenar', (tx) => ops.sortRange(tx, sh.id, rect, keys.filter((k) => k.col >= rect.c1 && k.col <= rect.c2), header))
    onClose()
  }
  return (
    <Modal onClose={onClose} label="Ordenar">
      <form className="settings ss-dialog" style={{ width: 'min(560px, calc(100vw - 32px))' }} onSubmit={(e) => (e.preventDefault(), ok())}>
        <h2>Ordenar</h2>
        <div className="de-form">
          <Field label="Rango">
            <input className="field" value={rangeText} onChange={(e) => setRangeText(e.target.value)} />
          </Field>
          <label className="settings-check" style={{ alignSelf: 'end' }}>
            <input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} /> La primera fila tiene encabezados
          </label>
        </div>
        {keys.map((k, i) => (
          <div key={i} className="ss-sort-row">
            <span>{i === 0 ? 'Ordenar por' : 'Luego por'}</span>
            <select className="field" value={k.col} onChange={(e) => setKeys(keys.map((x, j) => (j === i ? { ...x, col: Number(e.target.value) } : x)))}>
              {cols.map((c) => (
                <option key={c} value={c}>
                  {colLabel(c)}
                </option>
              ))}
            </select>
            <select className="field" value={k.desc ? 'desc' : 'asc'} onChange={(e) => setKeys(keys.map((x, j) => (j === i ? { ...x, desc: e.target.value === 'desc' } : x)))}>
              <option value="asc">De menor a mayor (A → Z)</option>
              <option value="desc">De mayor a menor (Z → A)</option>
            </select>
            {i > 0 && (
              <button type="button" className="btn btn-ghost" onClick={() => setKeys(keys.filter((_, j) => j !== i))}>
                Quitar
              </button>
            )}
          </div>
        ))}
        {keys.length < 6 && rect && (
          <button type="button" className="btn btn-ghost" onClick={() => setKeys([...keys, { col: rect.c1, desc: false }])}>
            Agregar nivel
          </button>
        )}
        {!rect && <div className="field-error">El rango no es válido.</div>}
        <Actions onClose={onClose} onOk={() => undefined} disabled={!rect} />
      </form>
    </Modal>
  )
}

/* ── Tabla ─────────────────────────────────────────────────────────────── */

function TableDialog({ sh, sel, run, onClose, toast }: Common) {
  const existing = sh.tables.find((t) => sel.active.r >= t.rect.r1 && sel.active.r <= t.rect.r2 && sel.active.c >= t.rect.c1 && sel.active.c <= t.rect.c2)
  const last = sel.ranges[sel.ranges.length - 1]!
  const initial = last.r1 === last.r2 && last.c1 === last.c2 ? ops.currentRegion(sh, last.r1, last.c1) : last
  const [rangeText, setRangeText] = useState(rectToA1(existing?.rect ?? initial))
  const [header, setHeader] = useState(true)
  const [style, setStyle] = useState(existing?.style ?? 'TableStyleMedium2')
  const [name, setName] = useState(existing?.name ?? '')
  const [banded, setBanded] = useState(existing?.bandedRows ?? true)
  const [totals, setTotals] = useState(existing?.totalsRow ?? false)
  const [first, setFirst] = useState(!!existing?.firstCol)
  const [lastCol, setLastCol] = useState(!!existing?.lastCol)
  const rect = parseRect(rangeText)
  const ok = () => {
    if (existing) {
      run('Tabla', (tx) => {
        ops.updateTable(tx, sh.id, existing.name, { style, bandedRows: banded, firstCol: first, lastCol, name: name.trim() || existing.name })
        if (totals !== existing.totalsRow) ops.updateTable(tx, sh.id, name.trim() || existing.name, { totalsRow: totals })
      })
      onClose()
      return
    }
    if (!rect) return
    const t = run('Crear tabla', (tx) => ops.createTable(tx, sh.id, rect, header, style))
    if (t) {
      toast('success', `Tabla «${t.name}» creada`, 'Puedes usarla en fórmulas, por ejemplo =SUMA(' + t.name + '[' + t.columns[t.columns.length - 1] + ']).')
      onClose()
    }
  }
  return (
    <Modal onClose={onClose} label="Tabla">
      <form className="settings ss-dialog" style={{ width: 'min(520px, calc(100vw - 32px))' }} onSubmit={(e) => (e.preventDefault(), ok())}>
        <h2>{existing ? `Tabla «${existing.name}»` : 'Dar formato como tabla'}</h2>
        <div className="de-form">
          {existing ? (
            <Field label="Nombre de la tabla">
              <input className="field" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
          ) : (
            <>
              <Field label="Datos de la tabla">
                <input className="field" value={rangeText} onChange={(e) => setRangeText(e.target.value)} />
              </Field>
              <label className="settings-check" style={{ alignSelf: 'end' }}>
                <input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} /> La tabla tiene encabezados
              </label>
            </>
          )}
        </div>
        <div className="ss-table-styles" role="radiogroup" aria-label="Estilo">
          {ops.TABLE_STYLES.map((s) => (
            <button key={s.id} type="button" role="radio" aria-checked={style === s.id} title={s.label} onClick={() => setStyle(s.id)}>
              <span style={{ background: s.header, color: s.headerText }}>{s.label}</span>
              <span style={{ background: s.band }} />
              <span />
              <span style={{ background: s.band }} />
            </button>
          ))}
        </div>
        {existing && (
          <div className="ss-radios">
            <label className="settings-check">
              <input type="checkbox" checked={banded} onChange={(e) => setBanded(e.target.checked)} /> Filas con bandas
            </label>
            <label className="settings-check">
              <input type="checkbox" checked={totals} onChange={(e) => setTotals(e.target.checked)} /> Fila de totales
            </label>
            <label className="settings-check">
              <input type="checkbox" checked={first} onChange={(e) => setFirst(e.target.checked)} /> Primera columna destacada
            </label>
            <label className="settings-check">
              <input type="checkbox" checked={lastCol} onChange={(e) => setLastCol(e.target.checked)} /> Última columna destacada
            </label>
          </div>
        )}
        {!existing && !rect && <div className="field-error">El rango no es válido.</div>}
        <Actions
          onClose={onClose}
          onOk={() => undefined}
          disabled={!existing && !rect}
          extra={
            existing ? (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  run('Convertir en rango', (tx) => ops.removeTable(tx, sh.id, existing.name))
                  onClose()
                }}
              >
                Convertir en rango normal
              </button>
            ) : undefined
          }
        />
      </form>
    </Modal>
  )
}

/* ── Nota y vínculo ────────────────────────────────────────────────────── */

function NoteDialog({ sh, sel, run, onClose }: Common) {
  const [text, setText] = useState(getCell(sh, sel.active.r, sel.active.c)?.note ?? '')
  const ok = () => {
    run('Nota', (tx) => ops.setNote(tx, sh.id, sel.active.r, sel.active.c, text))
    onClose()
  }
  return (
    <Modal onClose={onClose} label="Nota">
      <form className="dialog" onSubmit={(e) => (e.preventDefault(), ok())}>
        <h2>Nota en {colToName(sel.active.c)}{sel.active.r + 1}</h2>
        <textarea className="field de-hf-text" rows={5} autoFocus aria-label="Nota" value={text} onChange={(e) => setText(e.target.value)} />
        <Actions onClose={onClose} onOk={() => undefined} />
      </form>
    </Modal>
  )
}

function LinkDialog({ sh, sel, run, onClose }: Common) {
  const cell = getCell(sh, sel.active.r, sel.active.c)
  const [href, setHref] = useState(cell?.link ?? '')
  const [text, setText] = useState(cell && cell.f === undefined && cell.v !== null ? String(cell.v) : '')
  const [error, setError] = useState<string | null>(null)
  const ok = () => {
    let url = href.trim()
    if (/^www\./i.test(url)) url = `https://${url}`
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(url)) url = `mailto:${url}`
    if (!/^(https?:\/\/|mailto:|#)/i.test(url) && !/!/.test(url)) {
      setError('Escribe una dirección web (https://…), un correo o un lugar del libro («Hoja2!A1»).')
      return
    }
    if (!/^(https?:|mailto:|#)/i.test(url)) url = `#${url}`
    run('Vínculo', (tx) => ops.setLink(tx, sh.id, sel.active.r, sel.active.c, url, cell?.f === undefined ? text || undefined : undefined))
    onClose()
  }
  return (
    <Modal onClose={onClose} label="Vínculo">
      <form className="dialog" onSubmit={(e) => (e.preventDefault(), ok())}>
        <h2>Vínculo</h2>
        <input className="field" autoFocus placeholder="https://… , correo@ejemplo.com o Hoja2!A1" aria-label="Dirección" value={href} onChange={(e) => (setHref(e.target.value), setError(null))} />
        {cell?.f === undefined && <input className="field" placeholder="Texto que se muestra" aria-label="Texto" value={text} onChange={(e) => setText(e.target.value)} />}
        {error && <div className="field-error">{error}</div>}
        <Actions onClose={onClose} onOk={() => undefined} />
      </form>
    </Modal>
  )
}

/* ── Nombres definidos ─────────────────────────────────────────────────── */

function NamesDialog({ book, sh, sel, run, onClose, create }: Common & { create?: boolean }) {
  const wb = book.wb
  const selRef = () => {
    const r = sel.ranges[0]!
    const q = /^[A-Za-z_][\w.]*$/.test(sh.name) ? sh.name : `'${sh.name.replace(/'/g, "''")}'`
    const abs = `$${colToName(r.c1)}$${r.r1 + 1}${r.r1 === r.r2 && r.c1 === r.c2 ? '' : `:$${colToName(r.c2)}$${r.r2 + 1}`}`
    return `=${q}!${abs}`
  }
  const [editing, setEditing] = useState<{ prev?: string; name: string; ref: string; scope: string; comment: string } | null>(create ? { name: '', ref: selRef(), scope: '', comment: '' } : null)
  const [error, setError] = useState<string | null>(null)
  const save = () => {
    if (!editing) return
    const def: DefinedName = { name: editing.name.trim(), ref: editing.ref.trim().startsWith('=') ? editing.ref.trim() : `=${editing.ref.trim()}`, scope: editing.scope ? Number(editing.scope) : undefined, comment: editing.comment || undefined }
    try {
      book.edit('Nombre definido', (tx) => ops.setDefinedName(tx, def, editing.prev))
      setEditing(null)
      setError(null)
      if (create) onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  const scopeName = (n: DefinedName) => (n.scope === undefined ? 'Libro' : (wb.sheets.find((s) => s.id === n.scope)?.name ?? '?'))
  return (
    <Modal onClose={onClose} label="Administrador de nombres">
      <div className="settings ss-dialog" style={{ width: 'min(640px, calc(100vw - 32px))' }}>
        <h2>Nombres definidos</h2>
        {!editing && (
          <>
            {wb.names.length === 0 ? (
              <p className="de-note">No hay nombres. Un nombre hace las fórmulas más legibles: =SUMA(Ventas) en lugar de =SUMA(B2:B40).</p>
            ) : (
              <table className="ss-list">
                <thead>
                  <tr>
                    <th>Nombre</th>
                    <th>Se refiere a</th>
                    <th>Ámbito</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {wb.names.map((n) => (
                    <tr key={`${n.scope}:${n.name}`}>
                      <td>{n.name}</td>
                      <td>{fromCanonical(n.ref)}</td>
                      <td>{scopeName(n)}</td>
                      <td className="ss-list-actions">
                        <button type="button" className="btn btn-ghost" onClick={() => setEditing({ prev: n.name, name: n.name, ref: fromCanonical(n.ref).startsWith('=') ? fromCanonical(n.ref) : `=${fromCanonical(n.ref)}`, scope: n.scope === undefined ? '' : String(n.scope), comment: n.comment ?? '' })}>
                          Editar
                        </button>
                        <button type="button" className="btn btn-ghost" onClick={() => run('Eliminar nombre', (tx) => ops.deleteDefinedName(tx, n.name, n.scope))}>
                          Eliminar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="dialog-actions">
              <button type="button" className="btn" onClick={() => setEditing({ name: '', ref: selRef(), scope: '', comment: '' })}>
                Nuevo…
              </button>
              <button type="button" className="btn btn-primary" onClick={onClose}>
                Cerrar
              </button>
            </div>
          </>
        )}
        {editing && (
          <form onSubmit={(e) => (e.preventDefault(), save())}>
            <div className="de-form">
              <Field label="Nombre">
                <input className="field" autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
              </Field>
              <Field label="Ámbito">
                <select className="field" value={editing.scope} onChange={(e) => setEditing({ ...editing, scope: e.target.value })}>
                  <option value="">Libro</option>
                  {wb.sheets.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Se refiere a" wide>
                <input className="field" value={editing.ref} onChange={(e) => setEditing({ ...editing, ref: e.target.value })} />
              </Field>
              <Field label="Comentario" wide>
                <input className="field" value={editing.comment} onChange={(e) => setEditing({ ...editing, comment: e.target.value })} />
              </Field>
            </div>
            {error && <div className="field-error">{error}</div>}
            <Actions onClose={() => (create ? onClose() : setEditing(null))} onOk={() => undefined} okLabel="Guardar" disabled={!editing.name.trim()} />
          </form>
        )}
      </div>
    </Modal>
  )
}

/* ── Alto de fila / ancho de columna ───────────────────────────────────── */

function SizeDialog({ sh, sel, run, onClose, axis }: Common & { axis: 'row' | 'col' }) {
  const r = sel.ranges[sel.ranges.length - 1]!
  const first = axis === 'col' ? r.c1 : r.r1
  const px = axis === 'col' ? (sh.colWidths.get(first) ?? sh.defaultColWidth) : (sh.rowHeights.get(first) ?? sh.defaultRowHeight)
  // Como en Excel: ancho en caracteres, alto en puntos.
  const [value, setValue] = useState(axis === 'col' ? String(Math.round(((px - 5) / 7) * 100) / 100).replace('.', ',') : String(Math.round(px * 0.75 * 100) / 100).replace('.', ','))
  const ok = () => {
    const n = Number(value.replace(',', '.'))
    if (!Number.isFinite(n) || n < 0) return
    const target = axis === 'col' ? Math.round(n * 7 + 5) : Math.round(n / 0.75)
    const idx = Array.from({ length: Math.min(axis === 'col' ? r.c2 - r.c1 : r.r2 - r.r1, 5000) + 1 }, (_, i) => first + i)
    run(axis === 'col' ? 'Ancho de columna' : 'Alto de fila', (tx) => (axis === 'col' ? ops.setColWidths(tx, sh.id, idx, n === 0 ? 0 : target) : ops.setRowHeights(tx, sh.id, idx, n === 0 ? 0 : target)))
    onClose()
  }
  return (
    <Modal onClose={onClose} label={axis === 'col' ? 'Ancho de columna' : 'Alto de fila'}>
      <form className="dialog" onSubmit={(e) => (e.preventDefault(), ok())}>
        <h2>{axis === 'col' ? 'Ancho de columna (caracteres)' : 'Alto de fila (puntos)'}</h2>
        <input className="field" autoFocus inputMode="decimal" aria-label="Tamaño" value={value} onChange={(e) => setValue(e.target.value)} />
        <Actions onClose={onClose} onOk={() => undefined} />
      </form>
    </Modal>
  )
}

/* ── Gráfico ───────────────────────────────────────────────────────────── */

function ChartDialog({ sh, run, onClose, id }: Common & { id: string }) {
  const chart = sh.charts.find((c) => c.id === id)
  const [c, setC] = useState<Chart | undefined>(chart ? structuredClone(chart) : undefined)
  const [error, setError] = useState<string | null>(null)
  if (!c) return null
  const refIn = (f: string | undefined) => (f ? fromCanonical(f).replace(/^=/, '') : '')
  const refOut = (t: string) => (t.trim() ? esToEn(t.trim().replace(/^=/, '')) : undefined)
  const ok = () => {
    try {
      const series = c.series.map((s) => ({ ...s, val: refOut(refIn(s.val)) ?? s.val }))
      run('Gráfico', (tx) => ops.updateChart(tx, sh.id, id, { ...c, series }))
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  const set = (patch: Partial<Chart>) => setC({ ...c, ...patch })
  return (
    <Modal onClose={onClose} label="Gráfico">
      <form className="settings ss-dialog" style={{ width: 'min(640px, calc(100vw - 32px))' }} onSubmit={(e) => (e.preventDefault(), ok())}>
        <h2>Gráfico</h2>
        <div className="de-form">
          <Field label="Tipo">
            <select className="field" value={c.type} onChange={(e) => set({ type: e.target.value as Chart['type'] })}>
              <option value="column">Columnas</option>
              <option value="bar">Barras</option>
              <option value="line">Líneas</option>
              <option value="area">Áreas</option>
              <option value="pie">Circular</option>
              <option value="scatter">Dispersión</option>
            </select>
          </Field>
          <Field label="Leyenda">
            <select className="field" value={c.legend} onChange={(e) => set({ legend: e.target.value as Chart['legend'] })}>
              <option value="r">Derecha</option>
              <option value="b">Abajo</option>
              <option value="t">Arriba</option>
              <option value="l">Izquierda</option>
              <option value="none">Sin leyenda</option>
            </select>
          </Field>
          <Field label="Título" wide>
            <input className="field" value={c.title ?? ''} onChange={(e) => set({ title: e.target.value || undefined })} />
          </Field>
          {c.type !== 'pie' && (
            <>
              <Field label="Título del eje horizontal">
                <input className="field" value={c.xTitle ?? ''} onChange={(e) => set({ xTitle: e.target.value || undefined })} />
              </Field>
              <Field label="Título del eje vertical">
                <input className="field" value={c.yTitle ?? ''} onChange={(e) => set({ yTitle: e.target.value || undefined })} />
              </Field>
            </>
          )}
        </div>
        <div className="ss-radios">
          {c.type !== 'pie' && (
            <label className="settings-check">
              <input type="checkbox" checked={c.gridlines !== false} onChange={(e) => set({ gridlines: e.target.checked })} /> Líneas de división
            </label>
          )}
          {(c.type === 'column' || c.type === 'bar' || c.type === 'area') && (
            <label className="settings-check">
              <input type="checkbox" checked={!!c.stacked} onChange={(e) => set({ stacked: e.target.checked })} /> Apilado
            </label>
          )}
          <label className="settings-check">
            <input type="checkbox" checked={!!c.dataLabels} onChange={(e) => set({ dataLabels: e.target.checked })} /> Etiquetas de datos
          </label>
        </div>
        <h3 className="ss-subtitle">Series</h3>
        {c.series.map((s, i) => (
          <div key={i} className="ss-series">
            <input className="field" aria-label={`Nombre de la serie ${i + 1}`} placeholder="Nombre" value={s.name ?? refIn(s.nameRef)} onChange={(e) => set({ series: c.series.map((x, j) => (j === i ? { ...x, name: e.target.value || undefined, nameRef: undefined } : x)) })} />
            <input className="field" aria-label={`Valores de la serie ${i + 1}`} placeholder="Valores: Hoja1!B2:B10" value={refIn(s.val)} onChange={(e) => {
              try {
                set({ series: c.series.map((x, j) => (j === i ? { ...x, val: refOut(e.target.value) ?? '' } : x)) })
                setError(null)
              } catch {
                setError('La referencia de valores no es válida.')
              }
            }} />
            <input type="color" aria-label={`Color de la serie ${i + 1}`} value={s.color ?? '#4472c4'} onChange={(e) => set({ series: c.series.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)) })} />
            {c.series.length > 1 && (
              <button type="button" className="btn btn-ghost" onClick={() => set({ series: c.series.filter((_, j) => j !== i) })}>
                Quitar
              </button>
            )}
          </div>
        ))}
        {error && <div className="field-error">{error}</div>}
        <Actions
          onClose={onClose}
          onOk={() => undefined}
          extra={
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                run('Eliminar gráfico', (tx) => ops.removeChart(tx, sh.id, id))
                onClose()
              }}
            >
              Eliminar gráfico
            </button>
          }
        />
      </form>
    </Modal>
  )
}

/* ── Insertar función ──────────────────────────────────────────────────── */

const ALL_FUNCTIONS = [...new Set(FUNCTION_NAMES.map((f) => f.es))].sort((a, b) => a.localeCompare(b, 'es'))

function FunctionDialog({ onClose, onInsert }: { onClose(): void; onInsert(text: string): void }) {
  const [q, setQ] = useState('')
  const [pick, setPick] = useState<string | null>('SUMA')
  const list = ALL_FUNCTIONS.filter((f) => f.includes(q.toUpperCase()) || (FN_HINTS[f]?.desc.toLowerCase().includes(q.toLowerCase()) ?? false))
  const hint = pick ? FN_HINTS[pick] : undefined
  return (
    <Modal onClose={onClose} label="Insertar función">
      <form className="settings ss-dialog" style={{ width: 'min(560px, calc(100vw - 32px))' }} onSubmit={(e) => (e.preventDefault(), pick && (onInsert(`${pick}()`), onClose()))}>
        <h2>Insertar función</h2>
        <input className="field" autoFocus placeholder="Buscar una función (p. ej. «buscar», «fecha», «SI»)" aria-label="Buscar función" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="ss-fn-list" role="listbox" aria-label="Funciones">
          {list.map((f) => (
            <button key={f} type="button" role="option" aria-selected={pick === f} onClick={() => setPick(f)} onDoubleClick={() => (onInsert(`${f}()`), onClose())}>
              {f}
            </button>
          ))}
          {!list.length && <p className="de-note">No hay funciones con ese nombre.</p>}
        </div>
        {pick && (
          <div className="ss-fn-help">
            <strong>
              {pick}({hint?.args.join('; ') ?? '…'})
            </strong>
            <p>{hint?.desc ?? 'Función compatible con Excel.'}</p>
          </div>
        )}
        <Actions onClose={onClose} onOk={() => undefined} okLabel="Insertar" disabled={!pick} />
      </form>
    </Modal>
  )
}

/* ── Formato condicional ───────────────────────────────────────────────── */

const CF_STYLES: { id: string; label: string; style: CfStyle }[] = [
  { id: 'red', label: 'Relleno rojo claro con texto rojo oscuro', style: { fill: '#ffc7ce', font: { color: '#9c0006' } } },
  { id: 'yellow', label: 'Relleno amarillo con texto amarillo oscuro', style: { fill: '#ffeb9c', font: { color: '#9c5700' } } },
  { id: 'green', label: 'Relleno verde con texto verde oscuro', style: { fill: '#c6efce', font: { color: '#006100' } } },
  { id: 'redFill', label: 'Relleno rojo claro', style: { fill: '#ffc7ce' } },
  { id: 'redText', label: 'Texto rojo', style: { font: { color: '#c00000' } } },
  { id: 'bold', label: 'Negrita', style: { font: { b: true } } }
]

const CF_TITLES: Record<CfPreset, string> = {
  greaterThan: 'Mayor que',
  lessThan: 'Menor que',
  between: 'Entre',
  equal: 'Igual a',
  containsText: 'Texto que contiene',
  duplicateValues: 'Valores duplicados',
  top10: '10 mejores',
  aboveAverage: 'Por encima del promedio',
  dataBar: 'Barras de datos',
  colorScale: 'Escala de colores',
  expression: 'Regla con fórmula'
}

function CfDialog({ sh, sel, run, onClose, preset }: Common & { preset: CfPreset }) {
  const [rangeText, setRangeText] = useState(selectionText(sel))
  const [v1, setV1] = useState('')
  const [v2, setV2] = useState('')
  const [styleId, setStyleId] = useState('red')
  const [rank, setRank] = useState('10')
  const [percent, setPercent] = useState(false)
  const [bottom, setBottom] = useState(false)
  const [below, setBelow] = useState(false)
  const [unique, setUnique] = useState(false)
  const [barColor, setBarColor] = useState('#638ec6')
  const [scale, setScale] = useState<'gyr' | 'ryg' | 'wb' | 'wr'>('ryg')
  const [error, setError] = useState<string | null>(null)
  const ranges = parseRanges(rangeText)
  const style = CF_STYLES.find((s) => s.id === styleId)!.style
  const ok = () => {
    if (!ranges) return setError('El rango no es válido.')
    let rule: CfRule
    try {
      switch (preset) {
        case 'greaterThan':
        case 'lessThan':
        case 'equal':
          if (!v1.trim()) return setError('Escribe un valor.')
          rule = { type: 'cellIs', op: preset, f1: toCanonical(v1), style }
          break
        case 'between':
          if (!v1.trim() || !v2.trim()) return setError('Escribe los dos valores.')
          rule = { type: 'cellIs', op: 'between', f1: toCanonical(v1), f2: toCanonical(v2), style }
          break
        case 'containsText':
          if (!v1) return setError('Escribe el texto.')
          rule = { type: 'containsText', text: v1, style }
          break
        case 'duplicateValues':
          rule = { type: unique ? 'uniqueValues' : 'duplicateValues', style }
          break
        case 'top10':
          rule = { type: 'top10', rank: Math.max(1, Number(rank) || 10), percent, bottom, style }
          break
        case 'aboveAverage':
          rule = { type: 'aboveAverage', below, style }
          break
        case 'dataBar':
          rule = { type: 'dataBar', color: barColor, min: { type: 'min' }, max: { type: 'max' } }
          break
        case 'colorScale': {
          const colors = { ryg: ['#f8696b', '#ffeb84', '#63be7b'], gyr: ['#63be7b', '#ffeb84', '#f8696b'], wb: ['#ffffff', '#5a8ac6'], wr: ['#ffffff', '#f8696b'] }[scale]
          rule = { type: 'colorScale', colors, points: colors.length === 3 ? [{ type: 'min' }, { type: 'percentile', value: 50 }, { type: 'max' }] : [{ type: 'min' }, { type: 'max' }] }
          break
        }
        case 'expression':
          if (!v1.trim()) return setError('Escribe una fórmula que devuelva VERDADERO o FALSO.')
          rule = { type: 'expression', f: esToEn(v1.trim().replace(/^=/, '')), style }
          break
      }
    } catch (e) {
      return setError(e instanceof Error ? `Fórmula no válida: ${e.message}` : 'Fórmula no válida.')
    }
    run('Formato condicional', (tx) => ops.addCondFormat(tx, sh.id, { ranges, rule }))
    onClose()
  }
  const needsStyle = !['dataBar', 'colorScale'].includes(preset)
  return (
    <Modal onClose={onClose} label="Formato condicional">
      <form className="settings ss-dialog" style={{ width: 'min(560px, calc(100vw - 32px))' }} onSubmit={(e) => (e.preventDefault(), ok())}>
        <h2>{CF_TITLES[preset]}</h2>
        <div className="de-form">
          <Field label="Aplicar a" wide>
            <input className="field" value={rangeText} onChange={(e) => setRangeText(e.target.value)} />
          </Field>
          {(preset === 'greaterThan' || preset === 'lessThan' || preset === 'equal' || preset === 'between') && (
            <>
              <Field label={preset === 'between' ? 'Desde' : 'Valor'}>
                <input className="field" autoFocus placeholder="100, 15/03/2026 o =B1" value={v1} onChange={(e) => setV1(e.target.value)} />
              </Field>
              {preset === 'between' && (
                <Field label="Hasta">
                  <input className="field" value={v2} onChange={(e) => setV2(e.target.value)} />
                </Field>
              )}
            </>
          )}
          {preset === 'containsText' && (
            <Field label="Texto" wide>
              <input className="field" autoFocus value={v1} onChange={(e) => setV1(e.target.value)} />
            </Field>
          )}
          {preset === 'expression' && (
            <Field label="Fórmula (relativa a la primera celda del rango)" wide>
              <input className="field" autoFocus placeholder="=$C2>MEDIANA($C$2:$C$100)" value={v1} onChange={(e) => setV1(e.target.value)} />
            </Field>
          )}
          {preset === 'top10' && (
            <>
              <Field label="Cuántos">
                <input className="field" type="number" min={1} value={rank} onChange={(e) => setRank(e.target.value)} />
              </Field>
              <div className="ss-radios" style={{ alignSelf: 'end' }}>
                <label className="settings-check">
                  <input type="checkbox" checked={percent} onChange={(e) => setPercent(e.target.checked)} /> En porcentaje
                </label>
                <label className="settings-check">
                  <input type="checkbox" checked={bottom} onChange={(e) => setBottom(e.target.checked)} /> Los inferiores
                </label>
              </div>
            </>
          )}
          {preset === 'aboveAverage' && (
            <label className="settings-check de-field-wide">
              <input type="checkbox" checked={below} onChange={(e) => setBelow(e.target.checked)} /> Por debajo del promedio
            </label>
          )}
          {preset === 'duplicateValues' && (
            <Field label="Resaltar">
              <select className="field" value={unique ? 'u' : 'd'} onChange={(e) => setUnique(e.target.value === 'u')}>
                <option value="d">Valores duplicados</option>
                <option value="u">Valores únicos</option>
              </select>
            </Field>
          )}
          {preset === 'dataBar' && (
            <Field label="Color de las barras">
              <input type="color" value={barColor} onChange={(e) => setBarColor(e.target.value)} />
            </Field>
          )}
          {preset === 'colorScale' && (
            <Field label="Escala" wide>
              <select className="field" value={scale} onChange={(e) => setScale(e.target.value as typeof scale)}>
                <option value="ryg">Rojo – amarillo – verde (bajo a alto)</option>
                <option value="gyr">Verde – amarillo – rojo (bajo a alto)</option>
                <option value="wb">Blanco – azul</option>
                <option value="wr">Blanco – rojo</option>
              </select>
            </Field>
          )}
          {needsStyle && (
            <Field label="Con" wide>
              <select className="field" value={styleId} onChange={(e) => setStyleId(e.target.value)}>
                {CF_STYLES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        {error && <div className="field-error">{error}</div>}
        <Actions onClose={onClose} onOk={() => undefined} />
      </form>
    </Modal>
  )
}

function describeRule(rule: CfRule): string {
  switch (rule.type) {
    case 'cellIs': {
      const ops2: Record<string, string> = { greaterThan: 'mayor que', lessThan: 'menor que', between: 'entre', notBetween: 'no entre', equal: 'igual a', notEqual: 'distinto de', greaterThanOrEqual: 'mayor o igual que', lessThanOrEqual: 'menor o igual que' }
      return `Valor ${ops2[rule.op]} ${fromCanonical(rule.f1)}${rule.f2 !== undefined ? ` y ${fromCanonical(rule.f2)}` : ''}`
    }
    case 'containsText':
      return `Texto que contiene «${rule.text}»`
    case 'duplicateValues':
      return 'Valores duplicados'
    case 'uniqueValues':
      return 'Valores únicos'
    case 'expression':
      return `Fórmula: =${enToEs(rule.f)}`
    case 'colorScale':
      return `Escala de ${rule.colors.length} colores`
    case 'dataBar':
      return 'Barras de datos'
    case 'top10':
      return `${rule.bottom ? 'Inferiores' : 'Superiores'} ${rule.rank}${rule.percent ? ' %' : ''}`
    case 'aboveAverage':
      return rule.below ? 'Por debajo del promedio' : 'Por encima del promedio'
  }
}

function CfManageDialog({ sh, run, onClose }: Common) {
  return (
    <Modal onClose={onClose} label="Reglas de formato condicional">
      <div className="settings ss-dialog" style={{ width: 'min(640px, calc(100vw - 32px))' }}>
        <h2>Reglas de formato condicional de «{sh.name}»</h2>
        {sh.cf.length === 0 ? (
          <p className="de-note">Esta hoja no tiene reglas.</p>
        ) : (
          <table className="ss-list">
            <thead>
              <tr>
                <th>Regla</th>
                <th>Se aplica a</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sh.cf.map((cf) => (
                <tr key={cf.id}>
                  <td>{describeRule(cf.rule)}</td>
                  <td>{cf.ranges.map(rectToA1).join(' ')}</td>
                  <td className="ss-list-actions">
                    <button type="button" className="btn btn-ghost" onClick={() => run('Eliminar regla', (tx) => ops.removeCondFormat(tx, sh.id, cf.id))}>
                      Eliminar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>
    </Modal>
  )
}

/* ── Validación de datos ───────────────────────────────────────────────── */

const V_TYPES: { id: Validation['type'] | 'any'; label: string }[] = [
  { id: 'any', label: 'Cualquier valor' },
  { id: 'list', label: 'Lista' },
  { id: 'whole', label: 'Número entero' },
  { id: 'decimal', label: 'Decimal' },
  { id: 'date', label: 'Fecha' },
  { id: 'time', label: 'Hora' },
  { id: 'textLength', label: 'Longitud del texto' },
  { id: 'custom', label: 'Personalizada (fórmula)' }
]
const V_OPS: { id: NonNullable<Validation['op']>; label: string }[] = [
  { id: 'between', label: 'entre' },
  { id: 'notBetween', label: 'no está entre' },
  { id: 'equal', label: 'igual a' },
  { id: 'notEqual', label: 'no igual a' },
  { id: 'greaterThan', label: 'mayor que' },
  { id: 'lessThan', label: 'menor que' },
  { id: 'greaterThanOrEqual', label: 'mayor o igual que' },
  { id: 'lessThanOrEqual', label: 'menor o igual que' }
]

function ValidationDialog({ sh, sel, run, onClose }: Common) {
  const existing = sh.validations.find((v) => v.ranges.some((r) => sel.active.r >= r.r1 && sel.active.r <= r.r2 && sel.active.c >= r.c1 && sel.active.c <= r.c2))
  const dateLike = existing?.type === 'date'
  const [type, setType] = useState<Validation['type'] | 'any'>(existing?.type ?? 'list')
  const [op, setOp] = useState<NonNullable<Validation['op']>>(existing?.op ?? 'between')
  const [v1, setV1] = useState(existing?.type === 'list' ? (/^"(.*)"$/.exec(existing.f1 ?? '')?.[1]?.replace(/,/g, '; ') ?? fromCanonical(existing.f1)) : fromCanonical(existing?.f1, dateLike))
  const [v2, setV2] = useState(fromCanonical(existing?.f2, dateLike))
  const [blank, setBlank] = useState(existing?.allowBlank ?? true)
  const [dropdown, setDropdown] = useState(existing?.showDropdown ?? true)
  const [prompt, setPrompt] = useState(existing?.prompt ?? '')
  const [errorStyle, setErrorStyle] = useState<NonNullable<Validation['errorStyle']>>(existing?.errorStyle ?? 'stop')
  const [errorTitle, setErrorTitle] = useState(existing?.errorTitle ?? '')
  const [errorText, setErrorText] = useState(existing?.error ?? '')
  const [error, setError] = useState<string | null>(null)
  const two = op === 'between' || op === 'notBetween'
  const limit = (t: string) => {
    if (type === 'date' && !t.startsWith('=')) {
      const p = parseInput(t)
      if (typeof p.value === 'number') return String(p.value)
      const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t.trim())
      if (m) return String(dateToSerial(Number(m[3]), Number(m[2]), Number(m[1])))
    }
    return toCanonical(t)
  }
  const ok = () => {
    let v: Omit<Validation, 'id' | 'ranges'> | null = null
    try {
      if (type !== 'any') {
        if (type === 'list') {
          if (!v1.trim()) return setError('Escribe las opciones separadas por «;» o una referencia (=$A$1:$A$10).')
          v = { type, f1: v1.trim().startsWith('=') ? esToEn(v1.trim().slice(1)) : `"${v1.split(/\s*;\s*/).filter(Boolean).join(',')}"`, allowBlank: blank, showDropdown: dropdown }
        } else if (type === 'custom') {
          if (!v1.trim()) return setError('Escribe una fórmula que devuelva VERDADERO o FALSO.')
          v = { type, f1: esToEn(v1.trim().replace(/^=/, '')), allowBlank: blank }
        } else {
          if (!v1.trim() || (two && !v2.trim())) return setError('Escribe los límites.')
          v = { type, op, f1: limit(v1), f2: two ? limit(v2) : undefined, allowBlank: blank }
        }
        v = { ...v, prompt: prompt || undefined, errorStyle, errorTitle: errorTitle || undefined, error: errorText || undefined }
      }
    } catch (e) {
      return setError(e instanceof Error ? `Fórmula no válida: ${e.message}` : 'Fórmula no válida.')
    }
    run('Validación de datos', (tx) => ops.setValidation(tx, sh.id, sel.ranges, v))
    onClose()
  }
  return (
    <Modal onClose={onClose} label="Validación de datos">
      <form className="settings ss-dialog" style={{ width: 'min(600px, calc(100vw - 32px))' }} onSubmit={(e) => (e.preventDefault(), ok())}>
        <h2>Validación de datos</h2>
        <p className="de-note">Se aplica a {selectionText(sel)}.</p>
        <div className="de-form">
          <Field label="Permitir">
            <select className="field" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
              {V_TYPES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </Field>
          {type !== 'any' && type !== 'list' && type !== 'custom' && (
            <Field label="Datos">
              <select className="field" value={op} onChange={(e) => setOp(e.target.value as typeof op)}>
                {V_OPS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {type === 'list' && (
            <Field label="Origen (opciones separadas por «;» o =rango)" wide>
              <input className="field" autoFocus placeholder="Sí; No; Quizá   o   =$H$2:$H$20" value={v1} onChange={(e) => setV1(e.target.value)} />
            </Field>
          )}
          {type === 'custom' && (
            <Field label="Fórmula" wide>
              <input className="field" autoFocus placeholder="=Y(A2>0;A2<100)" value={v1} onChange={(e) => setV1(e.target.value)} />
            </Field>
          )}
          {type !== 'any' && type !== 'list' && type !== 'custom' && (
            <>
              <Field label={two ? 'Mínimo' : 'Valor'}>
                <input className="field" value={v1} onChange={(e) => setV1(e.target.value)} placeholder={type === 'date' ? 'dd/mm/aaaa' : ''} />
              </Field>
              {two && (
                <Field label="Máximo">
                  <input className="field" value={v2} onChange={(e) => setV2(e.target.value)} placeholder={type === 'date' ? 'dd/mm/aaaa' : ''} />
                </Field>
              )}
            </>
          )}
        </div>
        {type !== 'any' && (
          <>
            <div className="ss-radios">
              <label className="settings-check">
                <input type="checkbox" checked={blank} onChange={(e) => setBlank(e.target.checked)} /> Omitir celdas en blanco
              </label>
              {type === 'list' && (
                <label className="settings-check">
                  <input type="checkbox" checked={dropdown} onChange={(e) => setDropdown(e.target.checked)} /> Mostrar la lista desplegable
                </label>
              )}
            </div>
            <div className="de-form">
              <Field label="Mensaje al seleccionar la celda (opcional)" wide>
                <input className="field" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
              </Field>
              <Field label="Si el dato no es válido">
                <select className="field" value={errorStyle} onChange={(e) => setErrorStyle(e.target.value as typeof errorStyle)}>
                  <option value="stop">Impedirlo</option>
                  <option value="warning">Avisar</option>
                  <option value="information">Informar</option>
                </select>
              </Field>
              <Field label="Título del aviso">
                <input className="field" value={errorTitle} onChange={(e) => setErrorTitle(e.target.value)} />
              </Field>
              <Field label="Mensaje del aviso" wide>
                <input className="field" value={errorText} onChange={(e) => setErrorText(e.target.value)} />
              </Field>
            </div>
          </>
        )}
        {error && <div className="field-error">{error}</div>}
        <Actions
          onClose={onClose}
          onOk={() => undefined}
          extra={
            existing ? (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  run('Quitar validación', (tx) => ops.setValidation(tx, sh.id, sel.ranges, null))
                  onClose()
                }}
              >
                Borrar validación
              </button>
            ) : undefined
          }
        />
      </form>
    </Modal>
  )
}

/* ── Configurar página ─────────────────────────────────────────────────── */

function PageSetupDialog({ sh, sel, run, onClose }: Common) {
  const p = sh.page
  const [orientation, setOrientation] = useState(p.orientation)
  const [paper, setPaper] = useState(p.paper)
  const [fit, setFit] = useState(p.fit)
  const [scale, setScale] = useState(String(p.scale))
  const [gridlines, setGridlines] = useState(p.gridlines)
  const [headings, setHeadings] = useState(p.headings)
  const [center, setCenter] = useState(!!p.center)
  const [area, setArea] = useState(p.printArea ? rectToA1(p.printArea) : '')
  const [titles, setTitles] = useState(p.titleRows ? `${p.titleRows.r1 + 1}:${p.titleRows.r2 + 1}` : '')
  const [m, setM] = useState({ ...p.margins })
  const [error, setError] = useState<string | null>(null)
  const ok = () => {
    const printArea = area.trim() ? parseRect(area) : undefined
    if (area.trim() && !printArea) return setError('El área de impresión no es válida.')
    let titleRows: { r1: number; r2: number } | undefined
    if (titles.trim()) {
      const t = /^\$?(\d+)(?::\$?(\d+))?$/.exec(titles.trim())
      if (!t) return setError('Las filas que se repiten deben escribirse como «1:2».')
      titleRows = { r1: Number(t[1]) - 1, r2: Number(t[2] ?? t[1]) - 1 }
    }
    run('Configurar página', (tx) => {
      const meta = tx.meta(sh.id)
      meta.page = { ...meta.page, orientation, paper, fit, scale: Math.max(10, Math.min(400, Number(scale) || 100)), gridlines, headings, center, printArea: printArea ?? undefined, titleRows, margins: m }
    })
    onClose()
  }
  const cm = (inches: number) => String(Math.round(inches * 2.54 * 100) / 100).replace('.', ',')
  const fromCm = (t: string) => Math.max(0, Number(t.replace(',', '.')) / 2.54 || 0)
  return (
    <Modal onClose={onClose} label="Configurar página">
      <form className="settings ss-dialog" style={{ width: 'min(600px, calc(100vw - 32px))' }} onSubmit={(e) => (e.preventDefault(), ok())}>
        <h2>Configurar página de «{sh.name}»</h2>
        <div className="de-form">
          <Field label="Orientación">
            <select className="field" value={orientation} onChange={(e) => setOrientation(e.target.value as typeof orientation)}>
              <option value="portrait">Vertical</option>
              <option value="landscape">Horizontal</option>
            </select>
          </Field>
          <Field label="Tamaño del papel">
            <select className="field" value={paper} onChange={(e) => setPaper(e.target.value as typeof paper)}>
              <option value="A4">A4</option>
              <option value="A3">A3</option>
              <option value="A5">A5</option>
              <option value="Letter">Carta</option>
              <option value="Legal">Oficio (Legal)</option>
            </select>
          </Field>
          <Field label="Ajuste">
            <select className="field" value={fit} onChange={(e) => setFit(e.target.value as typeof fit)}>
              <option value="none">Tamaño real (escala)</option>
              <option value="width">Todas las columnas en una página</option>
              <option value="page">Toda la hoja en una página</option>
            </select>
          </Field>
          {fit === 'none' && (
            <Field label="Escala (%)">
              <input className="field" type="number" min={10} max={400} value={scale} onChange={(e) => setScale(e.target.value)} />
            </Field>
          )}
          <Field label="Área de impresión (vacío: todo lo usado)">
            <div className="ss-inline">
              <input className="field" value={area} onChange={(e) => setArea(e.target.value)} placeholder="A1:H40" />
              <button type="button" className="btn btn-ghost" onClick={() => setArea(rectToA1(sel.ranges[0]!))}>
                Selección
              </button>
            </div>
          </Field>
          <Field label="Filas que se repiten arriba">
            <input className="field" value={titles} onChange={(e) => setTitles(e.target.value)} placeholder="1:1" />
          </Field>
          {(['top', 'bottom', 'left', 'right'] as const).map((k) => (
            <Field key={k} label={`Margen ${{ top: 'superior', bottom: 'inferior', left: 'izquierdo', right: 'derecho' }[k]} (cm)`}>
              <input className="field" inputMode="decimal" defaultValue={cm(m[k])} onChange={(e) => setM({ ...m, [k]: fromCm(e.target.value) })} />
            </Field>
          ))}
        </div>
        <div className="ss-radios">
          <label className="settings-check">
            <input type="checkbox" checked={gridlines} onChange={(e) => setGridlines(e.target.checked)} /> Imprimir líneas de cuadrícula
          </label>
          <label className="settings-check">
            <input type="checkbox" checked={headings} onChange={(e) => setHeadings(e.target.checked)} /> Imprimir encabezados de filas y columnas
          </label>
          <label className="settings-check">
            <input type="checkbox" checked={center} onChange={(e) => setCenter(e.target.checked)} /> Centrar horizontalmente
          </label>
        </div>
        <p className="de-note">Se aplica al imprimir (Ctrl P) y al exportar a PDF. Se guarda en el archivo .xlsx.</p>
        {error && <div className="field-error">{error}</div>}
        <Actions onClose={onClose} onOk={() => undefined} />
      </form>
    </Modal>
  )
}

/* ── Selector ──────────────────────────────────────────────────────────── */

export function SheetDialogs({
  state,
  onNavigate,
  onInsertText,
  ...common
}: Common & { state: DialogState; onNavigate(t: string): boolean; onInsertText(t: string): void }) {
  void onNavigate
  void MAX_COLS
  void MAX_ROWS
  switch (state.kind) {
    case 'format':
      return <FormatDialog {...common} />
    case 'insertCells':
      return <CellsDialog {...common} mode="insert" />
    case 'deleteCells':
      return <CellsDialog {...common} mode="delete" />
    case 'sort':
      return <SortDialog {...common} />
    case 'table':
      return <TableDialog {...common} />
    case 'note':
      return <NoteDialog {...common} />
    case 'link':
      return <LinkDialog {...common} />
    case 'names':
      return <NamesDialog {...common} create={state.create} />
    case 'size':
      return <SizeDialog {...common} axis={state.axis} />
    case 'chart':
      return <ChartDialog {...common} id={state.id} />
    case 'function':
      return <FunctionDialog onClose={common.onClose} onInsert={onInsertText} />
    case 'cf':
      return <CfDialog {...common} preset={state.preset} />
    case 'cfManage':
      return <CfManageDialog {...common} />
    case 'validation':
      return <ValidationDialog {...common} />
    case 'pageSetup':
      return <PageSetupDialog {...common} />
  }
}
