import { describe, expect, it } from 'vitest'
import { fuzzyMatch } from '../../src/renderer/src/lib/search'

describe('búsqueda aproximada', () => {
  it('encuentra con letras salteadas y sin acentos', () => {
    expect(fuzzyMatch('infrme', 'Informe trimestral.pdf')).not.toBeNull()
    expect(fuzzyMatch('presentacion', 'Presentación final.pptx')).not.toBeNull()
  })

  it('descarta lo que no contiene las letras en orden', () => {
    expect(fuzzyMatch('xyz', 'Informe.pdf')).toBeNull()
    expect(fuzzyMatch('emrofni', 'Informe.pdf')).toBeNull()
  })

  it('prefiere coincidencias exactas y al inicio de palabra', () => {
    const exact = fuzzyMatch('ventas', 'Ventas 2026.xlsx')!
    const inside = fuzzyMatch('ventas', 'Preventas.xlsx')!
    const scattered = fuzzyMatch('ventas', 'Ver entradas.xlsx')!
    expect(exact.score).toBeGreaterThan(inside.score)
    expect(inside.score).toBeGreaterThan(scattered.score)
  })

  it('devuelve las posiciones para resaltar', () => {
    expect(fuzzyMatch('car', 'Carta.docx')!.indices).toEqual([0, 1, 2])
  })
})
