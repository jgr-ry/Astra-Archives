/**
 * Un libro que viene de un Web Worker llega como copia estructurada: los errores (#¡DIV/0!…)
 * pierden su clase y los estilos dejan de ser los objetos únicos «internados». Esto lo repara.
 */
import { intern, type Style, type Workbook } from './model'
import { err, type ErrorCode, type Scalar } from './values'

function reviveValue(v: unknown): Scalar {
  if (v && typeof v === 'object' && 'code' in (v as object)) return err((v as { code: ErrorCode }).code)
  return v as Scalar
}

export function reviveWorkbook(wb: Workbook): Workbook {
  const styles = new Map<object, Style | undefined>()
  const fix = (s: Style | undefined) => {
    if (!s) return undefined
    let out = styles.get(s)
    if (out === undefined && !styles.has(s)) {
      out = intern(s)
      styles.set(s, out)
    }
    return out
  }
  for (const sh of wb.sheets) {
    for (const row of sh.rows.values()) {
      for (const [c, cell] of row) {
        const v = reviveValue(cell.v)
        const s = fix(cell.s)
        if (v !== cell.v || s !== cell.s) row.set(c, { ...cell, v, s })
      }
    }
    for (const [c, s] of sh.colStyles) {
      const f = fix(s)
      if (f) sh.colStyles.set(c, f)
      else sh.colStyles.delete(c)
    }
  }
  return wb
}

/** Copia para enviar al worker: sin los árboles de fórmulas en caché (se vuelven a analizar). */
export function stripCaches(wb: Workbook): Workbook {
  return {
    ...wb,
    sheets: wb.sheets.map((sh) => ({
      ...sh,
      rows: new Map(
        [...sh.rows].map(([r, row]) => [
          r,
          new Map(
            [...row].map(([c, cell]) => {
              if (cell.n === undefined && cell.unk === undefined) return [c, cell]
              const { n: _n, unk: _u, ...rest } = cell
              return [c, rest]
            })
          )
        ])
      )
    }))
  }
}
