/**
 * CSV: lectura con detección del separador y del estilo de números, y escritura con el mismo
 * estilo que tenía el archivo (para no cambiar comas por puntos al guardar).
 */
import { formatValue, isDateFormat, parseInput } from './format'
import { newWorkbook, setCellRaw, type Cell, type Workbook } from './model'
import { isError, ERROR_ES, type Scalar } from './values'

export interface CsvDialect {
  sep: ',' | ';' | '\t' | '|'
  /** Separador decimal de los números del archivo. */
  decimal: ',' | '.'
  /** El archivo empezaba con BOM UTF-8. */
  bom: boolean
  eol: '\r\n' | '\n'
  /** El archivo estaba en la codificación de Europa occidental (Excel en Windows), no en UTF-8. */
  ansi?: boolean
}

function splitRecords(text: string, sep: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += ch
      continue
    }
    if (ch === '"' && field === '') quoted = true
    else if (ch === sep) {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

/** Elige el separador que da un número de columnas más constante en las primeras líneas. */
export function detectDialect(text: string): CsvDialect {
  const sample = text.slice(0, 20000)
  const lines = sample.split(/\r?\n/).filter((l) => l.trim()).slice(0, 30)
  let best: CsvDialect['sep'] = ','
  let bestScore = -1
  for (const sep of [';', ',', '\t', '|'] as const) {
    const counts = splitRecords(lines.join('\n'), sep).map((r) => r.length)
    if (!counts.length) continue
    const first = counts[0]!
    if (first < 2) continue
    const consistent = counts.filter((c) => c === first).length / counts.length
    const score = consistent * 10 + Math.min(first, 50) / 50
    if (score > bestScore) {
      bestScore = score
      best = sep
    }
  }
  // Con «;» lo habitual es la coma decimal (Excel en español); con «,» el punto.
  let decimal: CsvDialect['decimal'] = best === ',' ? '.' : ','
  if (best !== ',') {
    const dots = (sample.match(/\d\.\d{1,2}(?!\d)/g) ?? []).length
    const commas = (sample.match(/\d,\d+/g) ?? []).length
    if (dots > commas * 2) decimal = '.'
  }
  return { sep: best, decimal, bom: text.charCodeAt(0) === 0xfeff, eol: /\r\n/.test(sample) ? '\r\n' : '\n' }
}

function decodeText(bytes: Uint8Array): { text: string; ansi: boolean } {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), ansi: false }
  } catch {
    // Archivos guardados por Excel en Windows con la codificación de Europa occidental.
    return { text: new TextDecoder('windows-1252').decode(bytes), ansi: true }
  }
}

/** Texto en Windows-1252, o null si tiene algo que no cabe en esa codificación. */
function encodeAnsi(text: string): Uint8Array | null {
  const table = new Map([...new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 256 }, (_, i) => i))].map((ch, i) => [ch, i]))
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) {
    const b = table.get(text[i]!)
    if (b === undefined) return null
    out[i] = b
  }
  return out
}

export function readCsv(bytes: Uint8Array, sheetName = 'Hoja1'): { wb: Workbook; dialect: CsvDialect } {
  const decoded = decodeText(bytes)
  let text = decoded.text
  const dialect = detectDialect(text)
  if (decoded.ansi) dialect.ansi = true
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const wb = newWorkbook()
  const sh = wb.sheets[0]!
  sh.name = sheetName.slice(0, 31) || 'Hoja1'
  const rows = splitRecords(text, dialect.sep)
  rows.forEach((fields, r) => {
    fields.forEach((raw, c) => {
      if (raw === '') return
      let input = raw
      // Números con punto decimal en un archivo de ese estilo: se pasan a la forma española.
      if (dialect.decimal === '.' && /^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(raw.trim())) input = raw.trim().replace('.', ',')
      // …también con comas de miles («1,234.50» de un CSV en inglés).
      else if (dialect.decimal === '.' && /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw.trim())) input = raw.trim().replace(/,/g, '').replace('.', ',')
      const parsed = raw.startsWith('=') ? { value: raw } : parseInput(input)
      const cell: Cell = parsed.numFmt ? { v: parsed.value, s: { fmt: parsed.numFmt } } : { v: parsed.value }
      // «08001», «10-12» o «1,50» no se escribirían igual a partir de su valor.
      if (parsed.value !== raw) cell.csv = { text: raw, v: parsed.value, fmt: parsed.numFmt }
      setCellRaw(sh, r, c, cell)
    })
  })
  return { wb, dialect }
}

function cellText(v: Scalar, decimal: ',' | '.', fmt?: string): string {
  if (v === null) return ''
  if (typeof v === 'boolean') return v ? 'VERDADERO' : 'FALSO'
  if (isError(v)) return ERROR_ES[v.code]
  if (typeof v === 'number') {
    // Fechas y horas como se ven («01/02/2026», «8:30»), no como su número de serie.
    if (isDateFormat(fmt)) {
      const t = formatValue(v, fmt).text
      if (!t.startsWith('#')) return t
    }
    // Precisión completa (no la de la vista de la celda), con 15 cifras como Excel.
    const pct = !!fmt && /%/.test(fmt.replace(/"[^"]*"|\\./g, ''))
    const s = String(Number((pct ? v * 100 : v).toPrecision(15))) + (pct ? '%' : '')
    return decimal === ',' ? s.replace('.', ',') : s
  }
  return v
}

/** CSV de una hoja (solo valores). */
export function writeCsv(wb: Workbook, sheetIndex: number, dialect: CsvDialect): Uint8Array {
  const sh = wb.sheets[sheetIndex] ?? wb.sheets[0]!
  let maxR = -1
  let maxC = -1
  for (const [r, row] of sh.rows)
    for (const [c, cell] of row)
      if (cell.v !== null) {
        if (r > maxR) maxR = r
        if (c > maxC) maxC = c
      }
  const lines: string[] = []
  for (let r = 0; r <= maxR; r++) {
    const row = sh.rows.get(r)
    const fields: string[] = []
    for (let c = 0; c <= maxC; c++) {
      const cell = row?.get(c)
      const was = cell?.f === undefined ? cell?.csv : undefined
      const t = was && was.v === cell!.v && was.fmt === cell!.s?.fmt ? was.text : cellText(cell?.v ?? null, dialect.decimal, cell?.s?.fmt)
      fields.push(/["\r\n]/.test(t) || t.includes(dialect.sep) ? `"${t.replace(/"/g, '""')}"` : t)
    }
    lines.push(fields.join(dialect.sep))
  }
  const body = lines.join(dialect.eol) + (lines.length ? dialect.eol : '')
  const ansi = dialect.ansi ? encodeAnsi(body) : null
  if (ansi) return ansi
  return new TextEncoder().encode((dialect.bom || dialect.ansi ? '﻿' : '') + body)
}
