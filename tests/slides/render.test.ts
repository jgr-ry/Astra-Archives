import { describe, expect, it } from 'vitest'
import { SIZE_16_9, emptyPresentation, newId, para, textBody, type ChartElement, type ImageElement, type ShapeElement } from '@core/slides/model'
import { THEMES, newSlide } from '@core/slides/themes'
import { chartSvg, elementHtml, paragraphsHtml, printableHtml, slideHtml, type RenderOptions } from '@core/slides/render'
import { SLIDE_TEMPLATES } from '@core/slides/templates'
import { readPptx } from '@core/slides/pptx-read'

const theme = THEMES[0]!
const opts = (over: Partial<RenderOptions> = {}): RenderOptions => ({ mediaUrl: () => 'data:image/png;base64,AAAA', mode: 'show', idPrefix: 't-', ...over })

const shape = (over: Partial<ShapeElement> = {}): ShapeElement => ({
  id: 'e1',
  kind: 'shape',
  geom: 'rect',
  x: 10,
  y: 20,
  w: 100,
  h: 50,
  rot: 0,
  fill: { type: 'solid', color: 'accent1' },
  line: { type: 'none' },
  ...over
})

describe('Renderizador de diapositivas', () => {
  it('una fuente o un color del archivo no puede meter HTML', () => {
    const bad = `x"><img src="data:,">`
    const el = shape({ fill: { type: 'solid', color: bad }, text: textBody([{ runs: [{ text: 'a', font: bad, color: bad }] }]) })
    const evil = { ...theme, fonts: { heading: bad, body: bad } }
    const table = { id: 't', kind: 'table', x: 0, y: 0, w: 10, h: 10, rot: 0, cols: [10], rows: [{ h: 10, cells: [{ paragraphs: [], fill: { type: 'solid', color: bad } }] }] } as never
    for (const html of [elementHtml(el, evil, opts()), elementHtml(table, evil, opts())]) expect(html).not.toContain('<img')
  })

  it('pinta formas con colores del tema, giro y texto con formato escapado', () => {
    const el = shape({ rot: 30, text: textBody([{ runs: [{ text: '<b>Hola</b> & ', bold: true }, { text: 'adiós', color: 'E5484D', size: 24 }], align: 'center' }]) })
    const html = elementHtml(el, theme, opts())
    expect(html).toContain('left:10px;top:20px;width:100px;height:50px;transform:rotate(30deg)')
    expect(html).toContain(`fill="#${theme.colors.accent1}"`)
    expect(html).toContain('&lt;b&gt;Hola&lt;/b&gt; &amp; ')
    expect(html).toContain('font-weight:700')
    expect(html).toContain('color:#E5484D')
    expect(html).toContain('text-align:center')
    expect(html).not.toContain('<b>')
  })

  it('degradados y puntas de flecha con id únicos por vista', () => {
    const el = shape({ fill: { type: 'gradient', angle: 90, stops: [{ pos: 0, color: 'accent1' }, { pos: 1, color: 'accent2' }] }, line: { type: 'solid', color: 'tx1', width: 2, tail: 'triangle' } })
    const a = elementHtml(el, theme, opts({ idPrefix: 'a-' }))
    const b = elementHtml(el, theme, opts({ idPrefix: 'b-' }))
    expect(a).toContain('id="a-e1g"')
    expect(a).toContain('marker-end="url(#a-e1mt)"')
    expect(b).toContain('id="b-e1g"')
  })

  it('los marcadores vacíos muestran ayuda solo al editar', () => {
    const s = newSlide('title-content', SIZE_16_9)
    const pres = { ...emptyPresentation(theme), slides: [s] }
    expect(slideHtml(s, pres, opts({ mode: 'edit' }))).toContain('Haz clic para añadir un título')
    expect(slideHtml(s, pres, opts({ mode: 'show' }))).not.toContain('Haz clic')
  })

  it('viñetas, numeración y niveles usan los atributos del editor', () => {
    const html = paragraphsHtml([para('uno', { bullet: 'bullet' }), para('dos', { bullet: 'number', level: 1 }), para('')], theme)
    expect(html).toContain('data-b="bullet"')
    expect(html).toContain('data-l="1" data-b="number"')
    expect(html).toContain('--ind:58.5px')
    expect(html).toContain('<br></p>')
  })

  it('la viñeta toma el color del primer run (no el del cuadro), sin teñir los demás runs', () => {
    // Regresión: un texto rojo con viñetas mostraba las viñetas con el color de texto del tema.
    const html = paragraphsHtml([para('rojo', { bullet: 'bullet' }, { color: 'C00000', size: 28 }), para('sin viñeta', {}, { color: 'C00000' })], theme)
    expect(html).toMatch(/data-b="bullet" style="[^"]*font-size:28px;--bc:#C00000"/)
    expect(html.match(/--bc/g)).toHaveLength(1)
    expect(html).not.toMatch(/<p[^>]*style="[^"]*(^|;)color:/)
  })

  it('recorta las imágenes según el modelo y oculta los elementos animados', () => {
    const img: ImageElement = { id: 'i1', kind: 'image', mediaId: 'm1', x: 0, y: 0, w: 100, h: 100, rot: 0, line: { type: 'none' }, crop: { l: 0.5, t: 0, r: 0, b: 0 }, anim: { type: 'fade', duration: 400, order: 1 } }
    const html = elementHtml(img, theme, opts({ anim: { i1: 'hidden' } }))
    expect(html).toContain('left:-100px;top:0px;width:200px;height:100px')
    expect(html).toContain('anim-hidden')
    expect(elementHtml(img, theme, opts({ anim: { i1: 'enter' } }))).toContain('animation-name:sl-fade;animation-duration:400ms')
  })

  it('dibuja los cuatro tipos de gráfico', () => {
    const base: ChartElement = { id: 'c', kind: 'chart', x: 0, y: 0, w: 400, h: 300, rot: 0, chartType: 'column', categories: ['A', 'B'], series: [{ name: 'S', values: [1, 3] }], showLegend: true, showValues: true, title: 'T' }
    expect(chartSvg(base, theme).match(/<rect /g)!.length).toBeGreaterThanOrEqual(3)
    expect(chartSvg({ ...base, chartType: 'bar' }, theme)).toContain('<rect')
    expect(chartSvg({ ...base, chartType: 'line' }, theme)).toContain('<polyline')
    expect(chartSvg({ ...base, chartType: 'pie' }, theme).match(/<path /g)!.length).toBe(2)
    expect(chartSvg(base, theme)).toContain('>T</text>')
  })

  it('el HTML para imprimir tiene una página por diapositiva visible, sin scripts', async () => {
    const { pres } = await readPptx(await SLIDE_TEMPLATES[0]!.build())
    pres.slides[1]!.hidden = true
    const html = printableHtml(pres, () => undefined)
    expect(html.match(/<section class="page">/g)).toHaveLength(pres.slides.length - 1)
    expect(html).toContain('@page{size:960pt 540pt;margin:0}')
    expect(html).not.toMatch(/<script/i)
    expect(printableHtml(pres, () => undefined, { includeHidden: true }).match(/<section class="page">/g)).toHaveLength(pres.slides.length)
  })

  it('un elemento sin medio no rompe la diapositiva', () => {
    const img: ImageElement = { id: newId(), kind: 'image', mediaId: 'falta', x: 0, y: 0, w: 10, h: 10, rot: 0, line: { type: 'none' } }
    expect(elementHtml(img, theme, opts({ mediaUrl: () => undefined }))).not.toContain('<img')
  })
})
