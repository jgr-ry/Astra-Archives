import { describe, expect, it } from 'vitest'
import { intern, newSheet, setCellRaw } from '@core/sheets/model'
import { autoRowHeights } from '../../src/renderer/src/modules/sheets/autoheight'
import { colAxis, rowAxis } from '../../src/renderer/src/modules/sheets/layout'

describe('alto automático de filas', () => {
  it('una fila con letra grande crece; las demás no cambian', () => {
    const sh = newSheet(1, 'Hoja1')
    setCellRaw(sh, 0, 0, { v: 'Título', s: intern({ font: { size: 22, b: true } }) })
    setCellRaw(sh, 1, 0, { v: 'normal' })
    setCellRaw(sh, 2, 0, { v: '', s: intern({ font: { size: 30 } }) })
    const auto = autoRowHeights(sh, colAxis(sh))
    expect(auto.get(0)).toBeGreaterThan(36)
    expect(auto.has(1)).toBe(false)
    // Una celda vacía con letra grande no agranda la fila.
    expect(auto.has(2)).toBe(false)
    const rows = rowAxis(sh, auto)
    expect(rows.pos(1)).toBe(auto.get(0))
  })

  it('el alto puesto a mano tiene prioridad', () => {
    const sh = newSheet(1, 'Hoja1')
    setCellRaw(sh, 0, 0, { v: 'Título', s: intern({ font: { size: 22 } }) })
    sh.rowHeights.set(0, 24)
    const auto = autoRowHeights(sh, colAxis(sh))
    expect(auto.has(0)).toBe(false)
    expect(rowAxis(sh, auto).size(0)).toBe(24)
  })
})
