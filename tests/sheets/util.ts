import { cellKey, parseA1 } from '../../src/core/sheets/address'
import { dateToSerial } from '../../src/core/sheets/dates'
import { Engine } from '../../src/core/sheets/engine'
import { esToEn } from '../../src/core/sheets/formula/parser'
import { getCell, newSheet, newWorkbook, setCellRaw, sheetByName, type Workbook } from '../../src/core/sheets/model'
import { errorToEs, isError, type Scalar } from '../../src/core/sheets/values'

/**
 * Libro de prueba: `set('A1', 5)`, `set('B1', '=SUMA(A1;2)')` (fórmulas en español, como las
 * escribe el usuario) y `get('B1')`. Los textos que empiezan por «=» son fórmulas.
 */
export function book(data: Record<string, Scalar | string> = {}, sheets: string[] = []) {
  const wb: Workbook = newWorkbook()
  for (const name of sheets) wb.sheets.push(newSheet(wb.nextSheetId++, name))
  const engine = new Engine(wb)
  engine.nowOverride = dateToSerial(2026, 3, 15)! + 0.5 // 15/03/2026 12:00
  const place = (ref: string) => {
    const bang = ref.lastIndexOf('!')
    const sheetName = bang >= 0 ? ref.slice(0, bang).replace(/^'|'$/g, '') : wb.sheets[0]!.name
    const sh = sheetByName(wb, sheetName)
    if (!sh) throw new Error(`Hoja ${sheetName}`)
    const p = parseA1(bang >= 0 ? ref.slice(bang + 1) : ref)
    if (!p) throw new Error(`Referencia ${ref}`)
    return { sh, ...p }
  }
  const write = (ref: string, v: Scalar | string) => {
    const { sh, row, col } = place(ref)
    if (typeof v === 'string' && v.startsWith('=') && v.length > 1) setCellRaw(sh, row, col, { v: null, f: esToEn(v.slice(1)) })
    else setCellRaw(sh, row, col, v === null ? undefined : { v: v as Scalar })
    engine.touchSheet(sh.id)
    engine.indexCell(sh.id, row, col)
    return { sid: sh.id, row, col }
  }
  for (const [k, v] of Object.entries(data)) write(k, v)
  engine.fullSync()
  return {
    wb,
    engine,
    /** Cambia una celda y recalcula lo dependiente; devuelve las celdas recalculadas. */
    set(ref: string, v: Scalar | string) {
      const { sid, row, col } = write(ref, v)
      return engine.recalcSync([cellKey(sid, row, col)])
    },
    get(ref: string): Scalar {
      const { sh, row, col } = place(ref)
      return getCell(sh, row, col)?.v ?? null
    },
    /** Valor como lo ve el usuario para errores (#¡DIV/0!…) o el valor tal cual. */
    show(ref: string): Scalar {
      const v = this.get(ref)
      return isError(v) ? errorToEs(v) : v
    },
    formula(ref: string) {
      const { sh, row, col } = place(ref)
      return getCell(sh, row, col)?.f
    }
  }
}

/** Evalúa una fórmula en español en un libro con datos opcionales y devuelve el valor (errores en español). */
export function calc(formula: string, data: Record<string, Scalar | string> = {}): Scalar {
  const b = book({ ...data, ZZ1000: formula.startsWith('=') ? formula : `=${formula}` })
  return b.show('ZZ1000')
}
