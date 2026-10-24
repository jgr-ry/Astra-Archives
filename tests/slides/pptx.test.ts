import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import PptxGenJS from 'pptxgenjs'
import { readPptx } from '@core/slides/pptx-read'
import { writePptx } from '@core/slides/pptx-write'
import { THEMES, newSlide } from '@core/slides/themes'
import {
  SIZE_16_9,
  SIZE_4_3,
  bodyText,
  emptyPresentation,
  newId,
  para,
  textBody,
  type ChartElement,
  type IconElement,
  type ImageElement,
  type Presentation,
  type ShapeElement,
  type TableElement
} from '@core/slides/model'

/** PNG real de 2 × 2 px (rojo). */
const PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mP8z8DwnwEIGBkZGRgYGAAoUAQB4jRyWQAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0)
)

function rich(): Presentation {
  const pres = emptyPresentation(THEMES[2]!, SIZE_16_9)
  pres.title = 'Presentación de prueba'
  const media = newId('m')
  pres.media[media] = { mime: 'image/png', data: PNG }

  const s1 = newSlide('title', pres.size)
  ;(s1.elements[0] as ShapeElement).text!.paragraphs = [para('Título principal', { align: 'center' })]
  ;(s1.elements[1] as ShapeElement).text!.paragraphs = [para('Subtítulo', { align: 'center' })]
  s1.notes = 'Notas de la primera\nSegunda línea'
  s1.transition = { type: 'push', duration: 800, dir: 'left' }

  const s2 = newSlide('title-content', pres.size)
  ;(s2.elements[0] as ShapeElement).text!.paragraphs = [para('Contenido')]
  ;(s2.elements[1] as ShapeElement).text!.paragraphs = [
    { runs: [{ text: 'Negrita', bold: true }, { text: ' y ' }, { text: 'cursiva roja', italic: true, color: 'E5484D', size: 28 }], bullet: 'bullet' },
    { runs: [{ text: 'Segundo nivel', underline: true, font: 'Georgia' }], bullet: 'bullet', level: 1 },
    { runs: [{ text: 'Numerado' }], bullet: 'number', align: 'right', lineSpacing: 1.5, spaceBefore: 6, spaceAfter: 12 },
    { runs: [{ text: 'Enlace', link: 'https://example.com/' }] }
  ]
  const shape: ShapeElement = {
    id: newId(),
    kind: 'shape',
    geom: 'roundRect',
    adj: { adj: 30000 },
    x: 500,
    y: 300,
    w: 200,
    h: 100,
    rot: 30,
    flipH: true,
    fill: { type: 'solid', color: 'accent2', alpha: 0.5 },
    line: { type: 'solid', color: '112233', width: 2, dash: 'dash' },
    text: textBody([para('En forma', { align: 'center' })], { anchor: 'middle', autofit: 'none', defaults: { size: 20, color: 'bg1', font: '+mn-lt', bold: true } }),
    anim: { type: 'fade', duration: 600, order: 1 }
  }
  const arrow: ShapeElement = {
    id: newId(),
    kind: 'shape',
    geom: 'line',
    x: 50,
    y: 400,
    w: 200,
    h: 0,
    rot: 0,
    fill: { type: 'none' },
    line: { type: 'solid', color: 'accent1', width: 3, tail: 'triangle' },
    anim: { type: 'fly', dir: 'left', duration: 500, order: 2 }
  }
  s2.elements.push(shape, arrow)
  s2.background = { type: 'gradient', angle: 90, stops: [{ pos: 0, color: 'bg1' }, { pos: 1, color: 'D0E0F0' }] }

  const s3 = newSlide('blank', pres.size)
  const img: ImageElement = { id: newId(), kind: 'image', mediaId: media, x: 10, y: 20, w: 100, h: 100, rot: 0, line: { type: 'none' }, alt: 'Cuadro rojo', crop: { l: 0.1, t: 0, r: 0.2, b: 0 } }
  const table: TableElement = {
    id: newId(),
    kind: 'table',
    x: 150,
    y: 50,
    w: 300,
    h: 90,
    rot: 0,
    cols: [100, 100, 100],
    rows: [
      { h: 30, cells: [{ paragraphs: [para('A', {}, { bold: true })], fill: { type: 'solid', color: 'accent1' }, colSpan: 2 }, { paragraphs: [para('')], merged: true }, { paragraphs: [para('C')] }] },
      { h: 30, cells: [{ paragraphs: [para('D')], rowSpan: 2, anchor: 'middle' }, { paragraphs: [para('E')], borders: { b: { type: 'solid', color: '000000', width: 1 } } }, { paragraphs: [para('F')] }] },
      { h: 30, cells: [{ paragraphs: [para('')], merged: true }, { paragraphs: [para('H')] }, { paragraphs: [para('I')] }] }
    ]
  }
  const chart: ChartElement = {
    id: newId(),
    kind: 'chart',
    x: 480,
    y: 60,
    w: 400,
    h: 300,
    rot: 0,
    chartType: 'column',
    categories: ['T1', 'T2', 'T3'],
    series: [
      { name: 'Ventas', values: [10, 20, 30] },
      { name: 'Costes', values: [5, 8, 13], color: 'accent3' }
    ],
    title: 'Resultados',
    showLegend: true,
    showValues: true
  }
  const icon: IconElement = {
    id: newId(),
    kind: 'icon',
    iconName: 'star',
    nodes: [['path', { d: 'M12 2l3 7h7l-5.5 4 2 7-6.5-4.5L5.5 20l2-7L2 9h7z' }]],
    color: '5B5BD6',
    strokeWidth: 2,
    x: 20,
    y: 300,
    w: 48,
    h: 48,
    rot: 0
  }
  const g = newId('g')
  const a: ShapeElement = { ...shape, id: newId(), anim: undefined, rot: 0, flipH: false, x: 100, y: 450, w: 60, h: 40, groupId: g, text: undefined }
  const b: ShapeElement = { ...a, id: newId(), geom: 'ellipse', x: 180, y: 460 }
  s3.elements.push(img, table, chart, icon, a, b)
  s3.hidden = true
  s3.transition = { type: 'fade', duration: 400 }
  pres.slides = [s1, s2, s3]
  return pres
}

describe('PPTX: escritura y lectura', () => {
  it('genera un paquete OOXML válido con todas las partes', async () => {
    const bytes = await writePptx(rich())
    // Para revisarlo a mano (PowerPoint, LibreOffice): ASTRA_DUMP=/ruta/salida.pptx
    if (process.env['ASTRA_DUMP']) await import('node:fs').then((fs) => fs.promises.writeFile(process.env['ASTRA_DUMP']!, bytes))
    const zip = await JSZip.loadAsync(bytes)
    const names = Object.keys(zip.files)
    for (const p of ['[Content_Types].xml', '_rels/.rels', 'ppt/presentation.xml', 'ppt/slides/slide3.xml', 'ppt/slideMasters/slideMaster1.xml', 'ppt/theme/theme1.xml', 'ppt/notesSlides/notesSlide1.xml', 'ppt/charts/chart1.xml', 'ppt/embeddings/Hoja_de_datos1.xlsx'])
      expect(names).toContain(p)
    expect(names.filter((n) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(n))).toHaveLength(8)
    const types = await zip.file('[Content_Types].xml')!.async('string')
    expect(types).toContain('Extension="png"')
    expect(types).toContain('Extension="svg"')
    // Cada destino de relación existe en el paquete.
    for (const relPath of names.filter((n) => n.endsWith('.rels'))) {
      const xml = await zip.file(relPath)!.async('string')
      const base = relPath.replace(/_rels\/[^/]*\.rels$/, '')
      for (const m of xml.matchAll(/Target="([^"]+)"(?! TargetMode)/g)) {
        if (xml.includes(`Target="${m[1]}" TargetMode`)) continue
        const parts = (base + m[1]).split('/')
        const out: string[] = []
        for (const p of parts) (p === '..' ? out.pop() : p && p !== '.' && out.push(p))
        expect(names, `${relPath} → ${m[1]}`).toContain(out.join('/'))
      }
    }
  })

  it('conserva texto, formato, formas, fondos, notas, transiciones y animaciones', async () => {
    const src = rich()
    const { pres, warnings } = await readPptx(await writePptx(src))
    expect(warnings).toEqual([])
    expect(pres.slides).toHaveLength(3)
    expect(pres.title).toBe('Presentación de prueba')
    expect(pres.theme.name).toBe(src.theme.name)
    expect(pres.theme.colors).toEqual(src.theme.colors)
    expect(pres.theme.fonts).toEqual(src.theme.fonts)

    const [s1, s2, s3] = pres.slides
    expect(s1!.layout).toBe('title')
    expect(s1!.notes).toBe('Notas de la primera\nSegunda línea')
    expect(s1!.transition).toEqual({ type: 'push', duration: 800, dir: 'left' })
    const title = s1!.elements.find((e) => e.placeholder === 'title') as ShapeElement
    expect(bodyText(title.text)).toBe('Título principal')
    expect(title.text!.paragraphs[0]!.align).toBe('center')
    expect(title.text!.defaults).toMatchObject({ size: 48, font: '+mj-lt', color: 'tx1' })
    expect(title.x).toBeCloseTo((src.slides[0]!.elements[0] as ShapeElement).x, 1)

    expect(s2!.layout).toBe('title-content')
    const body = s2!.elements.find((e) => e.placeholder === 'body') as ShapeElement
    const [p1, p2, p3, p4] = body.text!.paragraphs
    expect(p1!.bullet).toBe('bullet')
    expect(p1!.runs.map((r) => r.text).join('')).toBe('Negrita y cursiva roja')
    expect(p1!.runs[0]).toMatchObject({ text: 'Negrita', bold: true })
    expect(p1!.runs[2]).toMatchObject({ italic: true, color: 'E5484D', size: 28 })
    expect(p2).toMatchObject({ bullet: 'bullet', level: 1 })
    expect(p2!.runs[0]).toMatchObject({ underline: true, font: 'Georgia' })
    expect(p3).toMatchObject({ bullet: 'number', align: 'right', lineSpacing: 1.5, spaceBefore: 6, spaceAfter: 12 })
    expect(p4!.runs[0]!.link).toBe('https://example.com/')
    expect(p4!.bullet).toBeUndefined()

    const shape = s2!.elements.find((e) => e.kind === 'shape' && e.geom === 'roundRect') as ShapeElement
    expect(shape).toMatchObject({ x: 500, y: 300, w: 200, h: 100, rot: 30, flipH: true, adj: { adj: 30000 } })
    expect(shape.fill).toEqual({ type: 'solid', color: 'accent2', alpha: 0.5 })
    expect(shape.line).toEqual({ type: 'solid', color: '112233', width: 2, dash: 'dash' })
    expect(shape.text!.anchor).toBe('middle')
    expect(shape.text!.defaults).toMatchObject({ size: 20, color: 'bg1', bold: true })
    expect(shape.anim).toEqual({ type: 'fade', duration: 600, order: 1 })
    const line = s2!.elements.find((e) => e.kind === 'shape' && e.geom === 'line') as ShapeElement
    expect(line.line).toMatchObject({ color: 'accent1', width: 3, tail: 'triangle' })
    expect(line.anim).toEqual({ type: 'fly', dir: 'left', duration: 500, order: 2 })
    expect(s2!.background).toEqual(src.slides[1]!.background)

    expect(s3!.hidden).toBe(true)
    expect(s3!.transition).toEqual({ type: 'fade', duration: 400 })
    const img = s3!.elements.find((e) => e.kind === 'image') as ImageElement
    expect(img.alt).toBe('Cuadro rojo')
    expect(img.crop).toEqual({ l: 0.1, t: 0, r: 0.2, b: 0 })
    expect(pres.media[img.mediaId]!.data).toEqual(PNG)
    const table = s3!.elements.find((e) => e.kind === 'table') as TableElement
    expect(table.cols).toEqual([100, 100, 100])
    expect(table.rows.map((r) => r.cells.map((c) => bodyText(c)).join(','))).toEqual(['A,,C', 'D,E,F', ',H,I'])
    expect(table.rows[0]!.cells[0]).toMatchObject({ colSpan: 2, fill: { type: 'solid', color: 'accent1' } })
    expect(table.rows[0]!.cells[1]!.merged).toBe(true)
    expect(table.rows[1]!.cells[0]).toMatchObject({ rowSpan: 2, anchor: 'middle' })
    expect(table.rows[2]!.cells[0]!.merged).toBe(true)
    expect(table.rows[1]!.cells[1]!.borders?.b).toMatchObject({ color: '000000', width: 1 })
    const chart = s3!.elements.find((e) => e.kind === 'chart') as ChartElement
    expect(chart).toMatchObject({ chartType: 'column', categories: ['T1', 'T2', 'T3'], title: 'Resultados', showLegend: true, showValues: true })
    expect(chart.series).toEqual([{ name: 'Ventas', values: [10, 20, 30], color: 'accent1' }, { name: 'Costes', values: [5, 8, 13], color: 'accent3' }])
    const icon = s3!.elements.find((e) => e.kind === 'icon') as IconElement
    expect(icon).toMatchObject({ iconName: 'star', color: '5B5BD6', strokeWidth: 2 })
    expect(icon.nodes[0]![0]).toBe('path')
    const grouped = s3!.elements.filter((e) => e.groupId)
    expect(grouped).toHaveLength(2)
    expect(new Set(grouped.map((e) => e.groupId)).size).toBe(1)
    expect(grouped.map((e) => [e.x, e.y, e.w, e.h])).toEqual([
      [100, 450, 60, 40],
      [180, 460, 60, 40]
    ])
  })

  it('una segunda vuelta produce el mismo modelo (estable)', async () => {
    const once = (await readPptx(await writePptx(rich()))).pres
    const twice = (await readPptx(await writePptx(once))).pres
    const strip = (p: Presentation) =>
      JSON.parse(JSON.stringify(p.slides, (k, v) => (k === 'id' || k === 'groupId' || k === 'mediaId' ? undefined : v)))
    expect(strip(twice)).toEqual(strip(once))
  })

  it('nunca escribe caracteres que XML no admite (el archivo quedaría dañado para PowerPoint)', async () => {
    // Regresión: un tabulador vertical (lo pone PowerPoint al copiar texto) u otro control pegado
    // en un cuadro, en las notas o en un gráfico producía un XML mal formado.
    const pres = emptyPresentation(THEMES[0]!, SIZE_16_9)
    const s = newSlide('title-content', pres.size)
    ;(s.elements[0] as ShapeElement).text!.paragraphs = [para('Uno\u000bdos\u0001 😀 tres\u0007\ud800')]
    s.notes = 'nota\u000bcon control\u0002'
    s.elements.push({ id: newId(), kind: 'chart', x: 10, y: 10, w: 300, h: 200, rot: 0, chartType: 'column', categories: ['A\u0003'], series: [{ name: 'S\u0008', values: [1] }], title: 'T\u001f', showLegend: true, showValues: false })
    pres.slides.push(s)
    const bytes = await writePptx(pres)
    const zip = await JSZip.loadAsync(bytes)
    const invalid = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
    for (const name of Object.keys(zip.files).filter((n) => n.endsWith('.xml') || n.endsWith('.rels'))) expect(invalid.test(await zip.file(name)!.async('string')), name).toBe(false)
    const back = (await readPptx(bytes)).pres.slides[0]!
    expect(bodyText((back.elements[0] as ShapeElement).text)).toBe('Uno\ndos 😀 tres')
    expect(back.notes).toBe('nota\ncon control')
    expect(back.elements.find((e) => e.kind === 'chart')).toMatchObject({ categories: ['A'], title: 'T' })
  })

  it('respeta el tamaño 4:3 y las presentaciones sin diapositivas', async () => {
    const p = emptyPresentation(THEMES[0]!, SIZE_4_3)
    const { pres } = await readPptx(await writePptx(p))
    expect(pres.size).toEqual(SIZE_4_3)
    expect(pres.slides).toHaveLength(0)
  })

  it('lee un PPTX de pptxgenjs y lo vuelve a escribir sin perder el texto', async () => {
    const g = new PptxGenJS()
    g.layout = 'LAYOUT_WIDE'
    const s = g.addSlide()
    s.addText('Hola desde pptxgenjs', { x: 1, y: 1, w: 6, h: 1, fontSize: 32, bold: true, color: '336699' })
    s.addShape(g.ShapeType.ellipse, { x: 7, y: 2, w: 2, h: 2, fill: { color: 'FF8800' } })
    s.addNotes('Notas de origen')
    const bytes = (await g.write({ outputType: 'uint8array' })) as Uint8Array
    const first = (await readPptx(bytes)).pres
    const again = (await readPptx(await writePptx(first))).pres
    const txt = (p: Presentation) => p.slides[0]!.elements.map((e) => (e.kind === 'shape' ? bodyText(e.text) : '')).join('|')
    expect(txt(again)).toBe(txt(first))
    expect(txt(again)).toContain('Hola desde pptxgenjs')
    expect(again.slides[0]!.notes).toBe('Notas de origen')
    const run = (again.slides[0]!.elements.find((e) => e.kind === 'shape' && bodyText(e.text).startsWith('Hola')) as ShapeElement).text!.paragraphs[0]!.runs[0]!
    expect(run).toMatchObject({ bold: true, color: '336699' })
    const ellipse = again.slides[0]!.elements.find((e) => e.kind === 'shape' && e.geom === 'ellipse') as ShapeElement
    expect(ellipse.fill).toEqual({ type: 'solid', color: 'FF8800' })
  })
})
