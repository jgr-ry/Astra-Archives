import { describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { SLIDE_TEMPLATES, blankPresentation } from '@core/slides/templates'
import { readPptx } from '@core/slides/pptx-read'
import { slideTitle } from '@core/slides/model'

describe('Plantillas de presentación', () => {
  it('hay entre 4 y 5 plantillas con id único y textos en español', () => {
    expect(SLIDE_TEMPLATES.length).toBeGreaterThanOrEqual(4)
    expect(new Set(SLIDE_TEMPLATES.map((t) => t.id)).size).toBe(SLIDE_TEMPLATES.length)
    for (const t of SLIDE_TEMPLATES) {
      expect(t.name.length).toBeGreaterThan(3)
      expect(t.description.length).toBeGreaterThan(10)
    }
  })

  for (const t of SLIDE_TEMPLATES) {
    it(`«${t.name}» genera un PPTX que se vuelve a abrir sin avisos`, async () => {
      const bytes = await t.build()
      const dir = process.env['ASTRA_DUMP_DIR']
      if (dir) await fs.writeFile(path.join(dir, `${t.id}.pptx`), bytes)
      const { pres, warnings } = await readPptx(bytes)
      expect(warnings).toEqual([])
      expect(pres.slides.length).toBeGreaterThanOrEqual(5)
      // Todas las diapositivas tienen título.
      for (const s of pres.slides) expect(slideTitle(s).length).toBeGreaterThan(0)
      expect(pres.theme.name).not.toBe('Tema del archivo')
    })
  }
})

describe('Presentación en blanco', () => {
  it('tiene el tema Astra y una diapositiva de título con marcadores vacíos', async () => {
    const { pres, warnings } = await readPptx(await blankPresentation('Nueva'))
    expect(warnings).toEqual([])
    expect(pres.title).toBe('Nueva')
    expect(pres.theme.name).toBe('Astra')
    expect(pres.slides).toHaveLength(1)
    expect(pres.slides[0]!.layout).toBe('title')
    expect(pres.slides[0]!.elements.map((e) => e.placeholder)).toEqual(['title', 'subTitle'])
  })
})
