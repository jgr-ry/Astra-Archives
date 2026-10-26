import { describe, expect, it } from 'vitest'
import { SHEET_TEMPLATES } from '../../src/core/sheets/templates'
import { readXlsx } from '../../src/core/sheets/xlsx-read'
import { Book } from '../../src/core/sheets/book'
import { isError } from '../../src/core/sheets/values'

describe('Plantillas de hojas', () => {
  for (const t of SHEET_TEMPLATES) {
    it(`«${t.name}» se abre sin errores en las fórmulas`, async () => {
      const wb = await readXlsx(await t.build())
      expect(wb.unsupported).toEqual([])
      const book = new Book(wb)
      book.engine.fullSync()
      let formulas = 0
      for (const sh of wb.sheets)
        for (const row of sh.rows.values())
          for (const cell of row.values())
            if (cell.f !== undefined) {
              formulas++
              expect(isError(cell.v), `${sh.name}: ${cell.f}`).toBe(false)
            }
      if (t.id !== 'horario') expect(formulas).toBeGreaterThan(0)
    })
  }
})
