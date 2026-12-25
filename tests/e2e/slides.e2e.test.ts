import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ElectronApplication, Page } from 'playwright-core'
import { PDFDocument } from '@cantoo/pdf-lib'
import { SLIDE_TEMPLATES } from '@core/slides/templates'
import { readPptx } from '@core/slides/pptx-read'
import { bodyText, type ChartElement, type Presentation, type ShapeElement, type TableElement } from '@core/slides/model'
import PptxGenJS from 'pptxgenjs'
import { answerOpenDialog, answerSaveDialog, createSession, hasText, openFile, quit, shots, until, view } from './helpers'

/**
 * Editor de presentaciones de principio a fin: abrir un PPTX real, editar texto, añadir
 * diapositivas, formas e imágenes, guardar (y leer lo guardado), exportar a PDF (una página por
 * diapositiva) y a PNG, y el modo presentación.
 */
describe('Presentaciones', () => {
  let session: Awaited<ReturnType<typeof createSession>>
  let app: ElectronApplication
  let page: Page
  let deckPath: string

  const canvas = () => view(page).locator('[data-testid="slide-canvas"]')
  const thumbs = () => view(page).locator('.sx-thumb')
  const countLabel = async () => (await view(page).locator('[data-testid="slide-count"]').textContent()) ?? ''
  const saved = async (): Promise<Presentation> => (await readPptx(new Uint8Array(await fs.readFile(deckPath)))).pres

  /** Centro (en pantalla) de un elemento del lienzo. */
  async function centerOf(selector: string) {
    const box = await canvas().locator(selector).first().boundingBox()
    if (!box) throw new Error(`Sin caja: ${selector}`)
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }

  beforeAll(async () => {
    session = await createSession('astra-slides-')
    deckPath = path.join(session.docs, 'Proyecto.pptx')
    const tpl = SLIDE_TEMPLATES.find((t) => t.id === 'proyecto')!
    await fs.writeFile(deckPath, await tpl.build())
    ;({ app, page } = await session.launch())
    await openFile(app, page, deckPath)
    await view(page).locator('[data-testid="slide-canvas"] .sl').waitFor({ timeout: 20000 })
  })

  afterAll(async () => {
    await quit(app)
    await session.cleanup()
  })

  it('abre un PPTX con sus diapositivas, miniaturas y tema', async () => {
    const n = (await saved()).slides.length
    await until('miniaturas', async () => (await thumbs().count()) === n)
    expect(await countLabel()).toBe(`Diapositiva 1 de ${n}`)
    await hasText(canvas(), 'Nombre del proyecto')
    // Las plantillas propias no deben avisar de pérdidas.
    expect(await view(page).locator('.sx-notice').count()).toBe(0)
    await page.screenshot({ path: path.join(shots, 'presentaciones-abierto.png') })
  })

  it('edita el texto del título en el lienzo y la miniatura lo refleja', async () => {
    const title = canvas().locator('.se', { hasText: 'Nombre del proyecto' })
    await title.dblclick()
    const editor = canvas().locator('.sx-editing .ProseMirror')
    await until('editor de texto', async () => (await editor.count()) === 1)
    await page.keyboard.press('Control+a')
    await page.keyboard.type('Proyecto Atlas')
    await page.keyboard.press('Escape')
    await until('editor cerrado', async () => (await editor.count()) === 0)
    await hasText(canvas(), 'Proyecto Atlas')
    await hasText(thumbs().first(), 'Proyecto Atlas')
    await until('pestaña modificada', async () => (await page.locator('.tab[aria-selected="true"] .tab-dirty').count()) === 1)
  })

  it('añade una diapositiva con un cuadro de texto con formato', async () => {
    const before = await thumbs().count()
    await page.getByRole('tab', { name: 'Insertar' }).click()
    await page.getByRole('button', { name: 'Nueva diapositiva' }).first().click()
    await page.getByRole('menuitem', { name: 'En blanco' }).click()
    await until('diapositiva nueva', async () => (await thumbs().count()) === before + 1)
    expect(await countLabel()).toBe(`Diapositiva 2 de ${before + 1}`)
    await page.getByRole('button', { name: 'Cuadro de texto' }).click()
    const editor = canvas().locator('.sx-editing .ProseMirror')
    await until('editor de texto', async () => (await editor.count()) === 1)
    await page.keyboard.press('Control+b')
    await page.keyboard.type('Texto en negrita')
    await page.keyboard.press('Control+b')
    await page.keyboard.type(' y normal')
    await page.keyboard.press('Control+a')
    await page.getByRole('tab', { name: 'Inicio' }).click()
    await page.getByRole('combobox', { name: 'Tamaño de fuente' }).selectOption('32')
    await page.getByRole('button', { name: 'Centrar' }).click()
    await page.keyboard.press('Escape')
    await until('editor cerrado', async () => (await editor.count()) === 0)
    const box = canvas().locator('.se', { hasText: 'Texto en negrita y normal' })
    await hasText(box, 'Texto en negrita y normal')
    expect(await box.locator('span[style*="font-weight:700"]', { hasText: 'Texto en negrita' }).count()).toBe(1)
    await page.screenshot({ path: path.join(shots, 'presentaciones-texto.png') })
  })

  it('inserta una forma y la mueve, la redimensiona y la gira', async () => {
    await page.getByRole('tab', { name: 'Insertar' }).click()
    await page.getByRole('button', { name: 'Formas' }).click()
    await page.getByRole('menuitem', { name: 'Elipse' }).click()
    const handles = view(page).locator('.sx-handles')
    await until('forma elegida', async () => (await handles.count()) === 1)
    const b0 = (await handles.boundingBox())!
    // Mover arrastrando.
    await page.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2)
    await page.mouse.down()
    await page.mouse.move(b0.x + b0.width / 2 + 60, b0.y + b0.height / 2 + 40, { steps: 6 })
    await page.mouse.up()
    const b1 = (await handles.boundingBox())!
    expect(b1.x - b0.x).toBeGreaterThan(40)
    // Redimensionar con el tirador inferior derecho.
    const se = (await view(page).locator('.sx-h-se').boundingBox())!
    await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2)
    await page.mouse.down()
    await page.mouse.move(se.x + 50, se.y + 30, { steps: 5 })
    await page.mouse.up()
    const b2 = (await handles.boundingBox())!
    expect(b2.width).toBeGreaterThan(b1.width + 30)
    // Girar con el tirador de giro.
    const rot = (await view(page).locator('.sx-rot').boundingBox())!
    await page.mouse.move(rot.x + rot.width / 2, rot.y + rot.height / 2)
    await page.mouse.down()
    await page.mouse.move(b2.x + b2.width + 80, b2.y + b2.height / 2, { steps: 6 })
    await page.mouse.up()
    const transform = (await handles.getAttribute('style')) ?? ''
    expect(transform).toMatch(/rotate\((\d+)deg\)/)
    // Flechas: mover 10 pt con Mayús.
    const left = async () => /left: ([\d.]+)px/.exec((await handles.getAttribute('style')) ?? '')?.[1]
    const before = await left()
    await page.keyboard.press('Shift+ArrowRight')
    await until('desplazada', async () => (await left()) !== before)
    await page.screenshot({ path: path.join(shots, 'presentaciones-forma.png') })
  })

  it('deshace y rehace con Ctrl Z y Ctrl Y', async () => {
    const shapes = () => canvas().locator('.se path')
    const n = await shapes().count()
    await page.keyboard.press('Delete')
    await until('forma eliminada', async () => (await shapes().count()) === n - 1)
    await page.keyboard.press('Control+z')
    await until('forma recuperada', async () => (await shapes().count()) === n)
    await page.keyboard.press('Control+y')
    await until('forma eliminada otra vez', async () => (await shapes().count()) === n - 1)
    await page.keyboard.press('Control+z')
    await until('forma recuperada otra vez', async () => (await shapes().count()) === n)
  })

  it('copia, pega y duplica elementos', async () => {
    const shapes = () => canvas().locator('.se path')
    const n = await shapes().count()
    const handles = view(page).locator('.sx-handles')
    await until('sigue elegida', async () => (await handles.count()) === 1)
    await page.keyboard.press('Control+c')
    await page.keyboard.press('Control+v')
    await until('pegada', async () => (await shapes().count()) === n + 1)
    await page.keyboard.press('Control+d')
    await until('duplicada', async () => (await shapes().count()) === n + 2)
  })

  it('inserta una imagen desde un archivo', async () => {
    const png = path.join(session.docs, 'captura.png')
    await fs.copyFile(path.join(shots, 'presentaciones-abierto.png'), png)
    await answerOpenDialog(app, [png])
    await page.getByRole('tab', { name: 'Insertar' }).click()
    await page.getByRole('button', { name: 'Insertar imagen' }).click()
    const img = canvas().locator('.si img')
    await until('imagen', async () => (await img.count()) === 1)
    expect((await img.getAttribute('src'))?.startsWith('blob:')).toBe(true)
    const w = await img.evaluate((el) => el.getBoundingClientRect().width)
    expect(w).toBeGreaterThan(100)
  })

  it('pega una imagen del portapapeles', async () => {
    // El proceso principal de Electron de las pruebas no expone el portapapeles del sistema:
    // se envía el mismo evento «paste» que produce Ctrl V, con la imagen como archivo.
    const bytes = [...(await fs.readFile(path.join(session.docs, 'captura.png')))]
    await canvas().click({ position: { x: 5, y: 5 } })
    await page.evaluate((data) => {
      // Tipos mínimos del navegador (las pruebas se comprueban sin la librería DOM).
      const w = globalThis as unknown as {
        DataTransfer: new () => { items: { add(f: unknown): void } }
        File: new (parts: unknown[], name: string, opts: { type: string }) => unknown
        ClipboardEvent: new (type: string, init: Record<string, unknown>) => unknown
        document: { activeElement: { dispatchEvent(e: unknown): boolean } | null }
      }
      const dt = new w.DataTransfer()
      dt.items.add(new w.File([new Uint8Array(data)], 'pegada.png', { type: 'image/png' }))
      w.document.activeElement!.dispatchEvent(new w.ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }, bytes)
    const img = canvas().locator('.si img')
    await until('imagen pegada', async () => (await img.count()) === 2)
    await page.keyboard.press('Delete')
    await until('imagen pegada eliminada', async () => (await img.count()) === 1)
  })

  it('escribe notas del orador', async () => {
    await page.getByRole('textbox', { name: 'Notas del orador' }).fill('Recordar los plazos del proveedor')
    await page.screenshot({ path: path.join(shots, 'presentaciones-imagen.png') })
  })

  it('reordena las diapositivas arrastrando la miniatura', async () => {
    // La diapositiva 2 (en blanco) pasa al final.
    const n = await thumbs().count()
    const second = thumbs().nth(1)
    const last = thumbs().nth(n - 1)
    await last.scrollIntoViewIfNeeded()
    await second.scrollIntoViewIfNeeded()
    const sb = (await second.boundingBox())!
    await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2)
    await page.mouse.down()
    await last.scrollIntoViewIfNeeded()
    const lb = (await last.boundingBox())!
    await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height - 3, { steps: 10 })
    await page.mouse.up()
    await until('movida al final', async () => (await countLabel()) === `Diapositiva ${n} de ${n}`)
    await hasText(thumbs().nth(n - 1), 'Texto en negrita')
  })

  it('Ctrl M añade una diapositiva con marcadores de título y contenido', async () => {
    const n = await thumbs().count()
    await page.keyboard.press('Control+m')
    await until('diapositiva nueva', async () => (await thumbs().count()) === n + 1)
    await hasText(canvas(), 'Haz clic para añadir un título')
    await hasText(canvas(), 'Haz clic para añadir texto')
    await canvas().locator('.se', { hasText: 'Haz clic para añadir un título' }).dblclick()
    await until('editor de texto', async () => (await canvas().locator('.sx-editing .ProseMirror').count()) === 1)
    await page.keyboard.type('Tabla y gráfico')
    await page.keyboard.press('Escape')
    await hasText(thumbs().nth(n), 'Tabla y gráfico')
    // Cambiar a «Dos columnas» conserva el título.
    await page.getByRole('tab', { name: 'Inicio' }).click()
    await page.getByRole('button', { name: 'Diseño de la diapositiva' }).click()
    await page.getByRole('menuitem', { name: 'Dos columnas' }).click()
    await until('dos marcadores de contenido', async () => (await canvas().locator('.se', { hasText: 'Haz clic para añadir texto' }).count()) === 2)
    await hasText(canvas(), 'Tabla y gráfico')
  })

  it('inserta una tabla y escribe en sus celdas con Tab', async () => {
    await page.getByRole('tab', { name: 'Insertar' }).click()
    await page.getByRole('button', { name: 'Insertar tabla' }).click()
    await page.getByRole('button', { name: '2 × 3' }).click()
    const table = canvas().locator('table.stb')
    await until('tabla', async () => (await table.locator('td').count()) === 6)
    // Ocupa el marcador de contenido vacío de la izquierda.
    await until('un marcador libre', async () => (await canvas().locator('.se', { hasText: 'Haz clic para añadir texto' }).count()) === 1)
    await table.locator('td[data-cell="0:0"]').dblclick()
    await until('editor de celda', async () => (await canvas().locator('.sx-editing .ProseMirror').count()) === 1)
    for (const t of ['Fase', 'Estado', 'Fecha', 'Diseño']) {
      await page.keyboard.type(t)
      await page.keyboard.press('Tab')
    }
    await page.keyboard.press('Escape')
    await hasText(table.locator('td[data-cell="1:0"]'), 'Diseño')
    await hasText(table.locator('td[data-cell="0:2"]'), 'Fecha')
    // Fila nueva desde la pestaña contextual «Tabla».
    await table.locator('td[data-cell="1:0"]').dblclick()
    await page.getByRole('tab', { name: 'Tabla' }).click()
    await page.getByRole('button', { name: 'Insertar fila debajo' }).click()
    await until('tres filas', async () => (await table.locator('tr').count()) === 3)
  })

  it('inserta un gráfico y edita sus datos', async () => {
    await page.getByRole('tab', { name: 'Insertar' }).click()
    await page.getByRole('button', { name: 'Insertar gráfico' }).click()
    const dialog = page.getByRole('dialog', { name: 'Datos del gráfico' })
    await until('diálogo del gráfico', async () => (await dialog.count()) === 1)
    await dialog.getByRole('combobox').first().selectOption('line')
    await dialog.getByRole('textbox', { name: 'Título' }).fill('Ventas')
    await dialog.getByRole('textbox', { name: 'Valor de Serie 1 en Categoría 1' }).fill('9,5')
    await dialog.getByRole('button', { name: 'Aplicar' }).click()
    await until('diálogo cerrado', async () => (await dialog.count()) === 0)
    await until('gráfico de líneas', async () => (await canvas().locator('svg polyline').count()) === 2)
    // Y el gráfico, el de la derecha.
    await until('sin marcadores libres', async () => (await canvas().locator('.se', { hasText: 'Haz clic para añadir texto' }).count()) === 0)
    await hasText(canvas(), 'Ventas')
  })

  it('cambia el tema y la transición de la diapositiva', async () => {
    await page.getByRole('tab', { name: 'Diseño' }).click()
    await page.getByRole('radio', { name: 'Tema Medianoche' }).click()
    await hasText(view(page).locator('.sb'), 'Tema: Medianoche')
    await page.getByRole('tab', { name: 'Transiciones' }).click()
    await page.getByRole('radio', { name: 'Desvanecer' }).click()
    await until('transición marcada', async () => (await page.getByRole('radio', { name: 'Desvanecer' }).getAttribute('aria-checked')) === 'true')
    await page.screenshot({ path: path.join(shots, 'presentaciones-tabla-grafico.png') })
  })

  it('Ctrl S guarda un PPTX que conserva texto, formato, forma, imagen y notas', async () => {
    await page.keyboard.press('Control+s')
    await hasText(page.locator('.toast-success'), 'Guardado «Proyecto.pptx»', 20000)
    const pres = await saved()
    const first = pres.slides[0]!
    const title = first.elements.find((e) => e.kind === 'shape' && e.placeholder === 'title') as ShapeElement
    expect(bodyText(title.text)).toBe('Proyecto Atlas')
    // Escribir encima del título conserva su alineación.
    expect(title.text!.paragraphs[0]!.align).toBe('center')
    expect(pres.theme.name).toBe('Medianoche')
    const extra = pres.slides[pres.slides.length - 1]!
    expect(extra.transition?.type).toBe('fade')
    const table = extra.elements.find((e) => e.kind === 'table') as TableElement
    expect(table.rows).toHaveLength(3)
    expect(table.rows.map((r) => r.cells.map((c) => bodyText(c)).join('|'))).toEqual(['Fase|Estado|Fecha', 'Diseño||', '||'])
    const chart = extra.elements.find((e) => e.kind === 'chart') as ChartElement
    expect(chart).toMatchObject({ chartType: 'line', title: 'Ventas' })
    expect(chart.series[0]!.values[0]).toBe(9.5)
    const last = pres.slides[pres.slides.length - 2]!
    const tb = last.elements.find((e) => e.kind === 'shape' && bodyText(e.text).startsWith('Texto en negrita')) as ShapeElement
    expect(tb).toBeTruthy()
    const p = tb.text!.paragraphs[0]!
    expect(p.align).toBe('center')
    expect(p.runs[0]).toMatchObject({ text: 'Texto en negrita', bold: true, size: 32 })
    expect(last.elements.filter((e) => e.kind === 'shape' && e.geom === 'ellipse').length).toBe(3)
    expect(last.elements.some((e) => e.kind === 'image')).toBe(true)
    expect(last.notes).toBe('Recordar los plazos del proveedor')
  })

  it('exporta a PDF con una página por diapositiva y la proporción exacta', async () => {
    const n = await thumbs().count()
    const target = path.join(session.docs, 'Proyecto.pdf')
    await answerSaveDialog(app, target)
    await page.getByRole('button', { name: 'Más opciones de archivo' }).click()
    await page.getByRole('menuitem', { name: 'Exportar a PDF…' }).click()
    await hasText(page.locator('.toast-success'), 'Proyecto.pdf', 30000)
    const pdf = await PDFDocument.load(await fs.readFile(target))
    expect(pdf.getPageCount()).toBe(n)
    const { width, height } = pdf.getPage(0).getSize()
    expect(width / height).toBeCloseTo(16 / 9, 2)
    await fs.copyFile(target, path.join(shots, 'presentaciones-exportado.pdf'))
  })

  it('exporta cada diapositiva como imagen PNG', async () => {
    const n = await thumbs().count()
    const folder = path.join(session.docs, 'imagenes')
    await fs.mkdir(folder)
    await answerOpenDialog(app, [folder])
    await page.getByRole('tab', { name: 'Presentación' }).click()
    await page.getByRole('button', { name: 'Exportar las diapositivas como imágenes PNG' }).click()
    await hasText(page.locator('.toast-success'), `${n} archivos guardados`, 30000)
    const files = (await fs.readdir(folder)).filter((f) => f.endsWith('.png')).sort()
    expect(files).toHaveLength(n)
    const first = await fs.readFile(path.join(folder, files[0]!))
    // PNG real de 1920 px de ancho.
    expect(first.subarray(1, 4).toString()).toBe('PNG')
    expect(first.readUInt32BE(16)).toBe(1920)
    expect(first.length).toBeGreaterThan(10000)
    await fs.copyFile(path.join(folder, files[0]!), path.join(shots, 'presentaciones-png-1.png'))
  })

  it('el modo presentación se abre con F5, avanza y se cierra con Esc', async () => {
    await thumbs().first().click()
    await page.keyboard.press('F5')
    const show = view(page).locator('[data-testid="slideshow"]')
    await until('presentación', async () => (await show.count()) === 1)
    await hasText(show, 'Proyecto Atlas')
    await page.screenshot({ path: path.join(shots, 'presentaciones-modo-presentacion.png') })
    await page.keyboard.press('ArrowRight')
    await until('segunda diapositiva', async () => (await show.locator('[data-testid="show-slide"]').getAttribute('data-index')) === '1')
    await hasText(show, 'Resumen')
    await page.mouse.click(400, 400)
    await until('tercera diapositiva', async () => (await show.locator('[data-testid="show-slide"]').getAttribute('data-index')) === '2')
    await page.keyboard.press('ArrowLeft')
    await until('vuelve a la segunda', async () => (await show.locator('[data-testid="show-slide"]').getAttribute('data-index')) === '1')
    await page.keyboard.press('Escape')
    await until('presentación cerrada', async () => (await show.count()) === 0)
    expect(await countLabel()).toMatch(/^Diapositiva 2 de/)
  })

  it('la rueda del ratón avanza y retrocede en la presentación', async () => {
    await page.keyboard.press('Shift+F5')
    const show = view(page).locator('[data-testid="slideshow"]')
    await until('presentación', async () => (await show.count()) === 1)
    const index = async () => show.locator('[data-testid="show-slide"]').getAttribute('data-index')
    const start = Number(await index())
    await page.mouse.move(400, 400)
    await page.mouse.wheel(0, 120)
    await until('avanza', async () => Number(await index()) === start + 1)
    await page.waitForTimeout(400)
    await page.mouse.wheel(0, -120)
    await until('retrocede', async () => Number(await index()) === start)
    await page.keyboard.press('Escape')
    await until('cerrada', async () => (await show.count()) === 0)
  })

  it('«Acercar» desde «ajustar» da un paso que se nota', async () => {
    // Regresión: desde el 66 % de «ajustar», el primer clic iba al 67 %.
    const zoom = view(page).locator('.sb-zoom')
    await zoom.click()
    const pct = async () => Number(((await zoom.textContent()) ?? '').replace(/\D/g, ''))
    const fit = await pct()
    await view(page).getByRole('button', { name: 'Acercar' }).click()
    await until('acercado', async () => (await pct()) !== fit)
    expect((await pct()) / fit).toBeGreaterThan(1.05)
    await zoom.click()
    await until('ajustado', async () => (await pct()) === fit)
  })

  it('la vista del moderador muestra las notas, la siguiente diapositiva y el cronómetro', async () => {
    await page.keyboard.press('Alt+F5')
    const show = view(page).locator('[data-testid="slideshow"]')
    await until('vista del moderador', async () => (await show.count()) === 1)
    await hasText(view(page).locator('[data-testid="presenter-notes"]'), 'Empieza por la conclusión')
    expect(await page.getByLabel('Tiempo transcurrido').textContent()).toMatch(/^\d\d:\d\d$/)
    await page.screenshot({ path: path.join(shots, 'presentaciones-moderador.png') })
    await page.keyboard.press('Escape')
    await until('cerrada', async () => (await show.count()) === 0)
  })

  it('al abrir un archivo con contenido no compatible avisa de lo que se perderá', async () => {
    const g = new PptxGenJS()
    const sl = g.addSlide()
    sl.addText('Con forma libre', { x: 1, y: 1, w: 5, h: 1 })
    sl.addShape('custGeom' as Parameters<typeof sl.addShape>[0], { x: 1, y: 2, w: 3, h: 2, fill: { color: 'FF0000' }, points: [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 1.5, y: 2 }, { close: true }] })
    const file = path.join(session.docs, 'Forma libre.pptx')
    await fs.writeFile(file, (await g.write({ outputType: 'uint8array' })) as Uint8Array)
    await openFile(app, page, file)
    const notice = view(page).locator('.sx-notice')
    await until('aviso', async () => (await notice.count()) === 1, 20000)
    await hasText(notice, 'formas libres')
    await hasText(notice, 'se perderán si lo guardas')
    await page.screenshot({ path: path.join(shots, 'presentaciones-aviso.png') })
  })

  it('reproduce las animaciones de entrada clic a clic en la presentación', async () => {
    const file = path.join(session.docs, 'Lanzamiento.pptx')
    await fs.writeFile(file, await SLIDE_TEMPLATES.find((t) => t.id === 'lanzamiento')!.build())
    await openFile(app, page, file)
    await until('miniaturas', async () => (await thumbs().count()) === 5, 20000)
    await thumbs().nth(2).click()
    await page.getByRole('tab', { name: 'Animaciones' }).click()
    await until('números de animación', async () => (await view(page).locator('.sx-anim-badge').count()) === 6)
    await page.screenshot({ path: path.join(shots, 'presentaciones-animaciones.png') })
    await page.keyboard.press('Shift+F5')
    const show = view(page).locator('[data-testid="slideshow"]')
    await until('presentación', async () => (await show.count()) === 1)
    const hidden = () => show.locator('.anim-hidden').count()
    await until('todo oculto', async () => (await hidden()) === 6)
    await page.keyboard.press('Space')
    await until('primer clic', async () => (await hidden()) === 4)
    expect(await show.locator('.anim-enter').count()).toBe(2)
    await page.keyboard.press('Space')
    await until('segundo clic', async () => (await hidden()) === 2)
    await page.keyboard.press('ArrowLeft')
    await until('vuelve un clic', async () => (await hidden()) === 4)
    await page.keyboard.press('Escape')
    await until('cerrada', async () => (await show.count()) === 0)
  })

  const thumbLabels = async () => Promise.all((await thumbs().all()).map(async (t) => (await t.getAttribute('aria-label')) ?? ''))

  it('el menú contextual de una miniatura actúa sobre esa diapositiva, no sobre la actual', async () => {
    // Regresión: las opciones del menú usaban la diapositiva que estaba elegida antes del clic derecho.
    await thumbs().first().click()
    const before = await thumbLabels()
    await thumbs().nth(3).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Eliminar diapositiva' }).click()
    await until('una menos', async () => (await thumbs().count()) === before.length - 1)
    const after = (await thumbLabels()).map((l) => l.replace(/^Diapositiva \d+/, ''))
    expect(after).toEqual(before.filter((_, i) => i !== 3).map((l) => l.replace(/^Diapositiva \d+/, '')))
    await page.keyboard.press('Control+z')
    await until('recuperada', async () => (await thumbs().count()) === before.length)
  })

  it('tras elegir una miniatura, Supr borra la forma recién insertada y no la diapositiva', async () => {
    // Regresión: el foco se quedaba en las miniaturas y Supr eliminaba la diapositiva entera.
    await thumbs().last().click()
    const n = await thumbs().count()
    await page.getByRole('tab', { name: 'Insertar' }).click()
    await page.getByRole('button', { name: 'Nueva diapositiva' }).first().click()
    await page.getByRole('menuitem', { name: 'En blanco' }).click()
    await until('diapositiva nueva', async () => (await thumbs().count()) === n + 1)
    await thumbs().last().click()
    await page.getByRole('button', { name: 'Formas' }).click()
    await page.getByRole('menuitem', { name: 'Rectángulo', exact: true }).click()
    const shapes = canvas().locator('.se:has(path)')
    await until('forma', async () => (await shapes.count()) === 1)
    await page.keyboard.press('Delete')
    await until('forma borrada', async () => (await shapes.count()) === 0)
    expect(await thumbs().count()).toBe(n + 1)
  })

  it('el menú contextual de un elemento no elegido actúa sobre ese elemento', async () => {
    for (const name of ['Rectángulo', 'Elipse']) {
      await page.getByRole('button', { name: 'Formas' }).click()
      await page.getByRole('menuitem', { name, exact: true }).click()
    }
    // La elipse (elegida) se aparta a la derecha.
    for (let i = 0; i < 20; i++) await page.keyboard.press('Shift+ArrowRight')
    const shapes = canvas().locator('.se:has(path)')
    await until('dos formas', async () => (await shapes.count()) === 2)
    const rect = (await shapes.nth(0).boundingBox())!
    const ell = (await shapes.nth(1).boundingBox())!
    expect(ell.x).toBeGreaterThan(rect.x + rect.width - 10)
    await page.mouse.click(rect.x + 20, rect.y + rect.height / 2, { button: 'right' })
    await page.getByRole('menuitem', { name: 'Eliminar' }).click()
    await until('una forma', async () => (await shapes.count()) === 1)
    const left = (await shapes.first().boundingBox())!
    expect(Math.abs(left.x - ell.x)).toBeLessThan(2)
  })

  it('Ctrl Z, tras deshacer lo escrito, quita el cuadro de texto recién insertado', async () => {
    // Regresión: Ctrl Z dejaba de responder cuando el editor de texto no tenía nada que deshacer.
    const els = canvas().locator('.se:not(.sx-editing)')
    const n = await els.count()
    await page.getByRole('button', { name: 'Cuadro de texto' }).click()
    const editor = canvas().locator('.sx-editing .ProseMirror')
    await until('editor de texto', async () => (await editor.count()) === 1)
    await page.keyboard.type('Texto provisional')
    await until('escrito', async () => ((await editor.textContent()) ?? '').includes('provisional'))
    await page.keyboard.press('Control+z')
    await until('texto deshecho', async () => ((await editor.textContent()) ?? '') === '')
    await page.keyboard.press('Control+z')
    await until('editor cerrado', async () => (await editor.count()) === 0)
    await until('cuadro quitado', async () => (await els.count()) === n)
    // Y Ctrl Y lo devuelve.
    await page.keyboard.press('Control+y')
    await until('cuadro devuelto', async () => (await els.count()) === n + 1)
  })

  it('un cuadro de texto que crece con el texto ajusta su alto al estrecharlo y al agrandar la letra', async () => {
    // Regresión: solo se ajustaba al escribir; al estrecharlo el texto se salía del cuadro.
    await page.getByRole('button', { name: 'Cuadro de texto' }).click()
    const editor = canvas().locator('.sx-editing .ProseMirror')
    await until('editor de texto', async () => (await editor.count()) === 1)
    await page.keyboard.type('Un texto bastante largo que ocupa casi todo el ancho del cuadro de texto')
    await page.keyboard.press('Escape')
    await until('editor cerrado', async () => (await editor.count()) === 0)
    const handles = view(page).locator('.sx-handles')
    const text = canvas().locator('.se', { hasText: 'Un texto bastante largo' }).locator('.st > div')
    const fits = async () => (await handles.boundingBox())!.height + 1 >= (await text.boundingBox())!.height
    expect(await fits()).toBe(true)
    const h0 = (await handles.boundingBox())!.height
    const e = (await view(page).locator('.sx-h-e').boundingBox())!
    await page.mouse.move(e.x + e.width / 2, e.y + e.height / 2)
    await page.mouse.down()
    await page.mouse.move(e.x - 220, e.y + e.height / 2, { steps: 5 })
    await page.mouse.up()
    await until('más alto', async () => (await handles.boundingBox())!.height > h0 * 1.5)
    await until('cabe al estrecharlo', fits)
    const h1 = (await handles.boundingBox())!.height
    await page.keyboard.press('Control+Shift+.')
    await until('más alto con letra mayor', async () => (await handles.boundingBox())!.height > h1)
    await until('cabe con letra mayor', fits)
    // Ajustar el alto no añade pasos de deshacer: Ctrl Z deshace el cambio de letra y su alto.
    await page.keyboard.press('Control+z')
    await until('alto anterior', async () => Math.abs((await handles.boundingBox())!.height - h1) < 2)
    await page.keyboard.press('Delete')
  })

  it('el editor de datos del gráfico entiende «1.500» y su vista previa usa el fondo del tema', async () => {
    await page.getByRole('button', { name: 'Insertar gráfico' }).click()
    const dialog = page.getByRole('dialog', { name: 'Datos del gráfico' })
    await until('diálogo del gráfico', async () => (await dialog.count()) === 1)
    // Tema oscuro (Medianoche): la vista previa no puede ser blanca con el texto claro.
    const bg = await dialog.getByLabel('Vista previa').evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { backgroundColor: string } }).getComputedStyle(el).backgroundColor)
    expect(bg).not.toBe('rgb(255, 255, 255)')
    await dialog.getByRole('textbox', { name: 'Valor de Serie 1 en Categoría 1' }).fill('1.500')
    await dialog.getByRole('checkbox', { name: 'Valores' }).check()
    await dialog.getByRole('button', { name: 'Aplicar' }).click()
    await until('diálogo cerrado', async () => (await dialog.count()) === 0)
    await hasText(canvas().locator('svg', { hasText: '1.500' }), '1.500')
    await page.keyboard.press('Delete')
  })

  it('pegar una diapositiva 16:9 en una presentación 4:3 la ajusta al tamaño', async () => {
    await thumbs().first().click()
    await view(page).locator('.sx-thumbs-list').focus()
    await page.keyboard.press('Control+c')
    const g = new PptxGenJS()
    g.layout = 'LAYOUT_4x3'
    g.addSlide().addText('Diapositiva 4:3', { x: 1, y: 1, w: 6, h: 1 })
    const file = path.join(session.docs, 'Cuatro tercios.pptx')
    await fs.writeFile(file, (await g.write({ outputType: 'uint8array' })) as Uint8Array)
    await openFile(app, page, file)
    await until('abierta', async () => (await thumbs().count()) === 1, 20000)
    await view(page).locator('.sx-thumbs-list').focus()
    await page.keyboard.press('Control+v')
    await until('pegada', async () => (await thumbs().count()) === 2)
    await hasText(canvas(), 'Nombre del producto')
    const board = (await canvas().boundingBox())!
    expect(board.width / board.height).toBeCloseTo(4 / 3, 1)
    for (const el of await canvas().locator('.se').all()) {
      const b = (await el.boundingBox())!
      expect(b.x).toBeGreaterThanOrEqual(board.x - 1)
      expect(b.x + b.width).toBeLessThanOrEqual(board.x + board.width + 1)
    }
  })

  it('el clic derecho en el texto que se edita abre el menú del texto, no el del cuadro', async () => {
    // Regresión: salía el menú del elemento y «Cortar» o «Eliminar» se llevaban el cuadro entero.
    // (Al final: «Copiar» deja este texto en el portapapeles del sistema.)
    await page.getByRole('tab', { name: 'Insertar' }).click()
    await page.getByRole('button', { name: 'Cuadro de texto' }).click()
    const editor = canvas().locator('.sx-editing .ProseMirror')
    await until('editor de texto', async () => (await editor.count()) === 1)
    await page.keyboard.type('Texto con menú')
    await page.keyboard.press('Control+a')
    const box = (await editor.boundingBox())!
    await page.mouse.click(box.x + 10, box.y + box.height / 2, { button: 'right' })
    const menu = page.getByRole('menu')
    await until('menú', async () => (await menu.count()) === 1)
    expect(await menu.getByRole('menuitem', { name: 'Copiar' }).count()).toBe(1)
    expect(await menu.getByRole('menuitem', { name: 'Eliminar' }).count()).toBe(0)
    await menu.getByRole('menuitem', { name: 'Copiar' }).click()
    await until('menú cerrado', async () => (await menu.count()) === 0)
    // Sigue editando el mismo cuadro, con su texto.
    expect(await editor.count()).toBe(1)
    await hasText(editor, 'Texto con menú')
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe('Texto con menú')
    // «Pegar» del menú del texto pega como Ctrl V.
    await page.keyboard.press('End')
    // El editor tarda un instante en leer el cursor; sin esperar, pegaría sobre todo el texto seleccionado.
    await page.waitForTimeout(150)
    await page.mouse.click(box.x + 10, box.y + box.height / 2, { button: 'right' })
    await menu.getByRole('menuitem', { name: 'Pegar' }).click()
    await hasText(editor, 'Texto con menúTexto con menú')
    await page.keyboard.press('Escape')
    await until('editor cerrado', async () => (await editor.count()) === 0)
    await page.keyboard.press('Delete')
  })
})
