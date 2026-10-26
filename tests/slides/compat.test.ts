import { describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { readPptx } from '@core/slides/pptx-read'
import { writePptx } from '@core/slides/pptx-write'
import { SIZE_4_3, bodyText, newId, para, type ChartElement, type Presentation, type ShapeElement, type TableElement } from '@core/slides/model'
import { THEMES, newSlide } from '@core/slides/themes'

/**
 * Compatibilidad con un archivo hecho con la plantilla por defecto de python-pptx, que procede de
 * PowerPoint (patrón, diseños, herencia de marcadores, gráfico con libro incrustado, grupos).
 * Se genera con tests/slides/fixtures (ver docs/modulos/presentaciones.md).
 */
const FIXTURE = path.join(__dirname, 'fixtures', 'python-pptx.pptx')

describe('Compatibilidad con archivos de PowerPoint', () => {
  it('lee el contenido heredado del patrón y lo conserva al guardar', async () => {
    const first = (await readPptx(new Uint8Array(await fs.readFile(FIXTURE)))).pres
    expect(first.size).toEqual(SIZE_4_3)
    expect(first.slides).toHaveLength(4)
    const check = (p: Presentation) => {
      const [s1, s2, s3, s4] = p.slides
      const title = s1!.elements.find((e) => e.placeholder === 'title') as ShapeElement
      expect(bodyText(title.text)).toBe('Informe anual')
      // La posición del título viene del diseño (el archivo no la escribe en la diapositiva).
      expect(title.w).toBeGreaterThan(400)
      expect(title.text!.paragraphs[0]!.align ?? 'center').toBe('center')
      expect(s1!.notes).toBe('Bienvenida al público')
      const body = s2!.elements.find((e) => e.placeholder === 'body') as ShapeElement
      expect(body.text!.paragraphs.map((x) => [x.runs.map((r) => r.text).join(''), x.level ?? 0, x.bullet])).toEqual([
        ['Primer nivel', 0, 'bullet'],
        ['Segundo nivel', 1, 'bullet'],
        ['Con negrita', 0, 'bullet']
      ])
      expect(body.text!.paragraphs[2]!.runs[0]).toMatchObject({ bold: true, color: 'C00000' })
      const chart = s3!.elements.find((e) => e.kind === 'chart') as ChartElement
      expect(chart).toMatchObject({ chartType: 'column', categories: ['Norte', 'Sur', 'Este'] })
      expect(chart.series[0]).toMatchObject({ name: '2025', values: [12.5, 9, 15] })
      const table = s3!.elements.find((e) => e.kind === 'table') as TableElement
      expect(table.rows.map((r) => r.cells.map((c) => bodyText(c)).join(','))).toEqual(['R0C0,R0C1', 'R1C0,R1C1', 'R2C0,R2C1'])
      const grouped = s4!.elements.filter((e) => e.groupId)
      expect(grouped).toHaveLength(2)
      expect(bodyText((grouped[0] as ShapeElement).text)).toBe('Caja A')
      expect((grouped[1] as ShapeElement).fill).toEqual({ type: 'solid', color: '12A594' })
      expect(s4!.elements.some((e) => e.kind === 'image')).toBe(true)
    }
    check(first)
    const again = (await readPptx(await writePptx(first))).pres
    check(again)
  })

  it('una presentación grande se escribe y se lee en un tiempo razonable', async () => {
    const pres: Presentation = { size: { cx: 12192000, cy: 6858000 }, theme: THEMES[1]!, slides: [], media: {} }
    // 8 imágenes «grandes» (1,5 MB de bytes aleatorios con cabecera PNG) compartidas por 200 diapositivas.
    const ids: string[] = []
    for (let i = 0; i < 8; i++) {
      const data = new Uint8Array(1_500_000)
      for (let k = 0; k < data.length; k += 4096) data[k] = (k * 31 + i) & 255
      data.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      const id = newId('m')
      pres.media[id] = { mime: 'image/png', data }
      ids.push(id)
    }
    for (let i = 0; i < 200; i++) {
      const s = newSlide('title-content', pres.size)
      ;(s.elements[0] as ShapeElement).text!.paragraphs = [para(`Diapositiva ${i + 1}`)]
      ;(s.elements[1] as ShapeElement).text!.paragraphs = Array.from({ length: 6 }, (_, k) => para(`Punto ${k + 1} de la diapositiva ${i + 1}`, { bullet: 'bullet' }))
      s.elements.push({ id: newId(), kind: 'image', mediaId: ids[i % ids.length]!, x: 600, y: 200, w: 200, h: 150, rot: 0, line: { type: 'none' } })
      s.notes = `Notas ${i + 1}`
      pres.slides.push(s)
    }
    const t0 = performance.now()
    const bytes = await writePptx(pres)
    const t1 = performance.now()
    const back = (await readPptx(bytes)).pres
    const t2 = performance.now()
    expect(back.slides).toHaveLength(200)
    // Cada imagen se guarda una sola vez aunque la usen muchas diapositivas.
    expect(Object.keys(back.media)).toHaveLength(8)
    expect(t1 - t0).toBeLessThan(15000)
    expect(t2 - t1).toBeLessThan(15000)
  }, 60000)
})
