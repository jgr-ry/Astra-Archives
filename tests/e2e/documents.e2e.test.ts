import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ElectronApplication, Page } from 'playwright-core'
import { PDFDocument } from '@cantoo/pdf-lib'
import * as D from 'docx'
import { DOCUMENT_TEMPLATES } from '@core/documents/templates'
import { readDocx } from '@core/documents/docx-read'
import { textOf, walk, type PMNode } from '@core/documents/model'
import { answerOpenDialog, answerSaveDialog, createSession, hasText, openFile, quit, shots, until, view } from './helpers'

/**
 * Editor de documentos de principio a fin: abrir un DOCX real, escribir con formato, tablas y listas,
 * paginar, guardar (y leer lo guardado), exportar a PDF con las mismas páginas que la vista,
 * buscar y reemplazar, comentarios y control de cambios.
 */
describe('Documentos', () => {
  let session: Awaited<ReturnType<typeof createSession>>
  let app: ElectronApplication
  let page: Page
  let docPath: string

  const editor = () => view(page).locator('.de-doc .ProseMirror')
  const pagesLabel = async () => (await view(page).locator('[data-testid="doc-pages"]').textContent()) ?? ''
  const totalPages = async () => Number((await pagesLabel()).match(/de (\d+)/)?.[1] ?? 0)

  /** Ctrl S y espera a que termine de guardarse (el aviso «Guardado» de antes puede seguir visible). */
  async function save() {
    await page.keyboard.press('Control+s')
    await until('guardado', async () => (await page.locator('.tab[aria-selected="true"] .tab-dirty').count()) === 0, 15000)
  }

  async function saved(): Promise<PMNode> {
    const r = await readDocx(new Uint8Array(await fs.readFile(docPath)))
    return r.doc
  }

  beforeAll(async () => {
    session = await createSession('astra-docs-')
    docPath = path.join(session.docs, 'Informe.docx')
    const tpl = DOCUMENT_TEMPLATES.find((t) => t.id === 'informe')!
    await fs.writeFile(docPath, await tpl.build())
    ;({ app, page } = await session.launch())
    await openFile(app, page, docPath)
    await view(page).locator('.de-doc .ProseMirror .de-section').waitFor({ timeout: 20000 })
  })

  afterAll(async () => {
    await quit(app)
    await session.cleanup()
  })

  it('abre un DOCX con sus estilos y lo muestra paginado', async () => {
    await until('paginación', async () => (await totalPages()) >= 1)
    await page.screenshot({ path: path.join(shots, 'documentos-abierto.png') })
    expect(await editor().locator('p[data-style="Title"]').count()).toBe(1)
    expect(await editor().locator('p[data-style="Heading1"]').count()).toBeGreaterThan(0)
    // Las plantillas propias no deben avisar de aproximaciones.
    expect(await view(page).locator('.de-notice').count()).toBe(0)
  })

  it('escribe con formato, lista y tabla y marca el documento como modificado', async () => {
    // (No vale «el último p»: es el pie de página de la última hoja, que no es texto editable.)
    await editor().locator('p', { hasText: 'Tercera acción recomendada' }).click()
    await page.keyboard.press('Control+End')
    // La plantilla acaba en una lista: dos Intro salen de ella.
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Control+b')
    await page.keyboard.type('Texto en negrita')
    await page.keyboard.press('Control+b')
    await page.keyboard.type(' y normal.')
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Lista con viñetas' }).click()
    await page.keyboard.type('Primer punto')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Segundo punto')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Insertar tabla' }).click()
    await page.getByRole('button', { name: '2 × 3' }).click()
    await page.keyboard.type('Celda A1')
    await page.keyboard.press('Tab')
    await page.keyboard.type('Celda B1')
    await until('tabla', async () => (await editor().locator('table', { hasText: 'Celda A1' }).locator('td').count()) === 6)
    await until('pestaña modificada', async () => (await page.locator('.tab[aria-selected="true"] .tab-dirty').count()) === 1)
  })

  it('pagina el texto largo como lo haría al imprimir', async () => {
    const before = await totalPages()
    await editor().locator('p', { hasText: 'Texto en negrita' }).click()
    await page.keyboard.press('Control+End')
    for (let i = 0; i < 45; i++) {
      await page.keyboard.insertText(`Párrafo ${i + 1}. Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.`)
      await page.keyboard.press('Enter')
    }
    await until('más páginas', async () => (await totalPages()) > before, 10000)
    await view(page).locator('.de-pb').first().scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(shots, 'documentos-salto-pagina.png') })
    // El texto sigue después de la tabla, no dentro de ella.
    expect(await editor().locator('table p', { hasText: 'Párrafo 1.' }).count()).toBe(0)
  })

  it('Ctrl S guarda un DOCX que conserva el texto, la negrita, la lista y la tabla', async () => {
    await page.keyboard.press('Control+s')
    await hasText(page.locator('.toast-success'), 'Guardado «Informe.docx»', 15000)
    const doc = await saved()
    const all = textOf(doc)
    expect(all).toContain('Texto en negrita y normal.')
    expect(all).toContain('Párrafo 45.')
    let bold = false
    let bullets = 0
    let cells = 0
    walk(doc, (n) => {
      if (n.type === 'text' && n.text === 'Texto en negrita' && n.marks?.some((m) => m.type === 'bold')) bold = true
      if (n.type === 'bulletList') bullets += n.content?.length ?? 0
      if (n.type === 'tableCell' || n.type === 'tableHeader') cells++
    })
    expect(bold).toBe(true)
    expect(bullets).toBeGreaterThanOrEqual(2)
    expect(cells).toBeGreaterThanOrEqual(6)
  })

  it('exporta a PDF con el mismo número de páginas que la vista', async () => {
    const n = await totalPages()
    const target = path.join(session.docs, 'Informe.pdf')
    await answerSaveDialog(app, target)
    await page.getByRole('button', { name: 'Más opciones de archivo' }).click()
    await page.getByRole('menuitem', { name: 'Exportar a PDF…' }).click()
    await hasText(page.locator('.toast-success'), 'Informe.pdf', 20000)
    const pdf = await PDFDocument.load(await fs.readFile(target))
    expect(pdf.getPageCount()).toBe(n)
    await fs.copyFile(target, path.join(shots, 'documentos-exportado.pdf'))
  })

  it('busca y reemplaza en todo el documento', async () => {
    await editor().click()
    await page.keyboard.press('Control+h')
    await page.getByRole('textbox', { name: 'Buscar', exact: true }).fill('Lorem ipsum')
    await page.screenshot({ path: path.join(shots, 'documentos-buscar.png') })
    await hasText(view(page).locator('.de-find-count'), 'de 45')
    await page.getByRole('textbox', { name: 'Reemplazar por' }).fill('Texto de prueba')
    await page.getByRole('button', { name: 'Reemplazar todo' }).click()
    await hasText(page.locator('.toast-success'), '45 reemplazos')
    await hasText(view(page).locator('.de-find-count'), 'Sin resultados')
    await page.screenshot({ path: path.join(shots, 'documentos-buscar.png') })
    await page.getByRole('button', { name: 'Cerrar búsqueda' }).click()
  })

  it('añade un comentario a la selección y lo muestra en el panel', async () => {
    const target = editor().locator('p', { hasText: 'Texto en negrita' })
    await target.click({ clickCount: 3 })
    await page.getByRole('button', { name: 'Más elementos' }).click()
    await page.locator('.tb-menu button', { hasText: 'Comentario' }).click()
    await page.getByRole('textbox', { name: 'Comentario' }).fill('Revisar esta frase')
    await page.getByRole('button', { name: 'Comentar' }).click()
    await hasText(view(page).locator('.de-panel .de-card'), 'Revisar esta frase')
    expect(await editor().locator('.de-comment').count()).toBeGreaterThan(0)
  })

  it('con el control de cambios, lo escrito queda marcado y se puede aceptar', async () => {
    await page.getByRole('button', { name: 'Activar el control de cambios' }).click()
    await hasText(view(page).locator('.sb'), 'Control de cambios activado')
    await editor().locator('p', { hasText: 'Segundo punto' }).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' añadido')
    await until('inserción marcada', async () => (await editor().locator('ins.de-ins').count()) > 0)
    await view(page).locator('.de-panel [role="tab"]', { hasText: 'Cambios' }).click()
    await hasText(view(page).locator('.de-panel .de-change'), 'añadido')
    await page.screenshot({ path: path.join(shots, 'documentos-revision.png') })
    await page.getByRole('button', { name: 'Aceptar todo' }).click()
    await until('sin marcas', async () => (await editor().locator('ins.de-ins').count()) === 0)
    expect(await editor().locator('p', { hasText: 'Segundo punto añadido' }).count()).toBe(1)
  })

  it('guarda comentarios y control de cambios y los recupera al reabrir', async () => {
    await save()
    const doc = await saved()
    expect((doc.attrs?.['comments'] as { text: string }[]).map((c) => c.text)).toContain('Revisar esta frase')
    expect(doc.attrs?.['trackChanges']).toBe(true)
    // Cerrar la pestaña y volver a abrir el archivo.
    await page.keyboard.press('Control+w')
    await answerOpenDialog(app, [docPath])
    await openFile(app, page, docPath)
    await view(page).locator('.de-doc .ProseMirror .de-section').waitFor({ timeout: 20000 })
    await hasText(view(page).locator('.de-panel .de-card'), 'Revisar esta frase')
    expect(await editor().locator('p', { hasText: 'Segundo punto añadido' }).count()).toBe(1)
  })

  it('inserta un índice con los números de página reales', async () => {
    await editor().locator('p[data-style="Title"]').click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Más elementos' }).click()
    await page.locator('.tb-menu button', { hasText: 'Índice' }).click()
    await until('índice', async () => (await editor().locator('.de-toc a').count()) >= 4)
    // Tras estabilizarse la paginación, cada entrada tiene su página.
    await until('páginas del índice', async () => {
      const last = await editor().locator('.de-toc a span:last-child').allTextContents()
      return last.length > 0 && last.every((t) => /^\d+$/.test(t))
    })
    expect(await editor().locator('.de-toc a', { hasText: 'Resumen' }).count()).toBe(1)
  })

  it('inserta una nota al pie y se edita en la lista de notas', async () => {
    await editor().locator('p', { hasText: 'Explica la situación' }).click()
    await page.keyboard.press('End')
    await page.getByRole('button', { name: 'Más elementos' }).click()
    await page.locator('.tb-menu button', { hasText: 'Nota al pie' }).click()
    const note = page.getByRole('textbox', { name: 'Nota 1' })
    await until('nota con foco', async () => await note.evaluate((el) => el === el.ownerDocument.activeElement))
    await note.fill('Fuente: datos internos.')
    await until('nota guardada en el documento', async () => (await note.inputValue()) === 'Fuente: datos internos.')
    expect(await editor().locator('sup.de-fn-live').count()).toBe(1)
  })

  it('inserta una imagen ajustada al ancho del texto', async () => {
    const png = path.join(session.docs, 'captura.png')
    await fs.copyFile(path.join(shots, 'documentos-abierto.png'), png)
    await editor().locator('p', { hasText: 'Escribe aquí' }).click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await answerOpenDialog(app, [png])
    await page.getByRole('button', { name: 'Insertar imagen' }).click()
    const img = editor().locator('img:not(.ProseMirror-separator)')
    await until('imagen', async () => (await img.count()) === 1)
    const src = (await img.getAttribute('src')) ?? ''
    expect(src.startsWith('data:image/png;base64,')).toBe(true)
    const width = await img.evaluate((el) => el.getBoundingClientRect().width)
    expect(width).toBeGreaterThan(100)
    expect(width).toBeLessThanOrEqual(606)
    await page.screenshot({ path: path.join(shots, 'documentos-imagen-indice.png') })
  })

  it('guarda la nota, la imagen y el índice en el DOCX', async () => {
    await save()
    const doc = await saved()
    let note = ''
    let images = 0
    walk(doc, (n) => {
      if (n.type === 'footnote') note = String(n.attrs?.['text'] ?? '')
      if (n.type === 'image') images++
    })
    expect(note).toBe('Fuente: datos internos.')
    expect(images).toBe(1)
    expect(textOf(doc)).toContain('Resumen')
  })

  /* ── Regresiones encontradas usando el editor ─────────────────────────── */

  async function openNew(name: string, children: D.FileChild[], properties?: D.ISectionPropertiesOptions) {
    const file = path.join(session.docs, name)
    const d = new D.Document({ sections: [{ properties, children }] })
    await fs.writeFile(file, new Uint8Array(await D.Packer.toArrayBuffer(d)))
    await openFile(app, page, file)
    await editor().locator('.de-section').waitFor({ timeout: 20000 })
    await until('paginación', async () => (await totalPages()) >= 1)
    return file
  }

  /** Hace que el disco tarde en terminar cada guardado, para poder actuar mientras tanto. */
  const slowDisk = (ms: number) =>
    app.evaluate((_e, ms) => {
      const p = process.getBuiltinModule('node:fs').promises as any
      p.__rename ??= p.rename
      p.rename = ms ? async (...a: unknown[]) => (await new Promise((r) => setTimeout(r, ms)), p.__rename(...a)) : p.__rename
    }, ms)

  it('lo que se escribe mientras se guarda sigue pendiente de guardar (antes se perdía al cerrar)', async () => {
    const file = await openNew('Mientras.docx', [new D.Paragraph('Hola')])
    const dirty = page.locator('.tab[aria-selected="true"] .tab-dirty')
    const text = async () => textOf((await readDocx(new Uint8Array(await fs.readFile(file)))).doc)
    await editor().locator('p', { hasText: 'Hola' }).click()
    await page.waitForTimeout(300)
    await page.keyboard.press('End')
    await page.keyboard.type(' uno')
    await slowDisk(1200)
    try {
      await page.keyboard.press('Control+s')
      await page.waitForTimeout(500)
      await page.keyboard.type(' dos')
      await until('primer guardado', async () => (await text()).includes('uno'))
      await page.waitForTimeout(500)
      expect(await text()).not.toContain('dos')
      expect(await dirty.count()).toBe(1)
      // Guardar dos veces seguidas no es un conflicto con otra aplicación.
      await page.keyboard.press('Control+s')
      await page.waitForTimeout(300)
      await page.keyboard.type(' tres')
      await page.keyboard.press('Control+s')
      await until('último guardado', async () => (await text()).includes('dos tres'), 15000)
      await until('sin cambios', async () => (await dirty.count()) === 0)
      expect(await page.locator('.dialog').count()).toBe(0)
    } finally {
      await slowDisk(0)
    }
  })

  it('pegar texto con color de otra aplicación se puede guardar (antes fallaba con «Invalid hex value»)', async () => {
    const file = await openNew('Color.docx', ['Primero.', 'Segundo.', 'Tercero.'].map((t) => new D.Paragraph(t)))
    await editor().locator('p', { hasText: 'Tercero.' }).click()
    // En una pestaña recién abierta, el editor tarda un instante en leer el cursor del navegador.
    await page.waitForTimeout(300)
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await until('párrafo nuevo', async () => (await editor().locator('.de-section > p').count()) === 4)
    // Lo que pega el navegador desde una página web: colores rgb(), tamaños en px y listas de fuentes.
    await page.evaluate(`(() => {
      const el = document.querySelector('.doc-view:not([aria-hidden]) .de-doc .ProseMirror')
      const data = new DataTransfer()
      data.setData('text/html', '<p><span style="color: rgb(192, 0, 0); font-size: 16px; font-family: &quot;Times New Roman&quot;, serif">Pegado</span></p>')
      data.setData('text/plain', 'Pegado')
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })()`)
    await until('pegado', async () => (await editor().locator('.de-section > p').nth(3).textContent()) === 'Pegado')
    await save()
    const doc = (await readDocx(new Uint8Array(await fs.readFile(file)))).doc
    let style: Record<string, unknown> | undefined
    walk(doc, (n) => {
      if (n.text === 'Pegado') style = n.marks?.find((m) => m.type === 'textStyle')?.attrs
    })
    expect(style).toMatchObject({ color: '#c00000', fontSize: '12pt', fontFamily: 'Times New Roman' })
  })

  it('«Alinear a la izquierda» funciona en un párrafo de estilo centrado (Cita)', async () => {
    const p = editor().locator('p', { hasText: 'Segundo.' })
    const align = () => p.evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).textAlign)
    // En un equipo lento, el editor puede no haber leído aún el cursor del clic: se repite como haría una persona.
    await until('cita centrada', async () => {
      await p.click()
      await page.waitForTimeout(300)
      await view(page).getByLabel('Estilo de párrafo').selectOption('Quote')
      await page.waitForTimeout(100)
      return (await align()) === 'center'
    })
    await page.getByRole('button', { name: 'Alinear a la izquierda' }).click()
    await until('a la izquierda', async () => (await align()) === 'left')
    expect(await page.getByRole('button', { name: 'Centrar' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('con el control de cambios, Retroceso al principio de un párrafo los une sin duplicar texto', async () => {
    await page.getByRole('button', { name: 'Activar el control de cambios' }).click()
    // El editor lee la posición del cursor del navegador de forma asíncrona: una tecla pulsada
    // al instante (solo pasa en pruebas automáticas) actuaría sobre la posición anterior.
    const caretAtStart = () => page.evaluate(`(() => { const s = getSelection(); return s.anchorNode && s.anchorNode.textContent === 'Pegado' && s.anchorOffset === 0 })()`)
    await until('cursor al principio de «Pegado»', async () => {
      await editor().locator('p', { hasText: 'Pegado' }).click()
      await page.waitForTimeout(150)
      await page.keyboard.press('Home')
      await page.waitForTimeout(250)
      return (await caretAtStart()) === true
    })
    await page.keyboard.press('Backspace')
    await until('unidos', async () => (await editor().locator('p', { hasText: 'Tercero.Pegado' }).count()) === 1)
    expect(await editor().locator('del').count()).toBe(0)
    // Borrar una letra marca solo esa letra (antes se marcaba el doble).
    await page.keyboard.press('Backspace')
    await expect.poll(async () => (await editor().locator('del').allTextContents()).join('')).toBe('.')
    // Ctrl Z no desactiva el control de cambios.
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+z')
    await hasText(view(page).locator('.sb'), 'Control de cambios activado')
  })

  it('una tabla larga se parte entre filas y el PDF tiene las mismas páginas', async () => {
    const rows = Array.from({ length: 70 }, (_, r) => new D.TableRow({ children: [0, 1, 2].map((k) => new D.TableCell({ children: [new D.Paragraph(`F${r} C${k}`)] })) }))
    await openNew('Tabla.docx', [new D.Paragraph({ text: 'Tabla larga', heading: D.HeadingLevel.HEADING_1 }), new D.Paragraph('Texto antes de la tabla.'), new D.Table({ rows }), new D.Paragraph('Texto después.')])
    await until('varias hojas', async () => (await totalPages()) >= 2, 10000)
    await until('filas hueco', async () => (await view(page).locator('tr.de-pb-row').count()) >= 1)
    // La fila hueco no rompe la tabla: siguen estando las 70 filas.
    expect(await editor().locator('table tr:not(.de-pb-row)').count()).toBe(70)
    await view(page).locator('tr.de-pb-row').first().scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(shots, 'documentos-tabla-partida.png') })
    const n = await totalPages()
    const target = path.join(session.docs, 'Tabla.pdf')
    await answerSaveDialog(app, target)
    await page.getByRole('button', { name: 'Más opciones de archivo' }).click()
    await page.getByRole('menuitem', { name: 'Exportar a PDF…' }).click()
    await hasText(page.locator('.toast-success'), 'Tabla.pdf', 20000)
    expect((await PDFDocument.load(await fs.readFile(target))).getPageCount()).toBe(n)
  })

  it('un DOCX con márgenes mayores que el papel se abre sin colgarse y el diálogo no los permite', async () => {
    await openNew('Margenes.docx', [new D.Paragraph('Texto con márgenes imposibles.')], {
      page: { margin: { top: 9000, bottom: 9000, left: 1000, right: 1000 } }
    })
    await until('paginado', async () => (await totalPages()) >= 1)
    await editor().locator('p', { hasText: 'Texto con márgenes' }).click()
    await page.getByRole('button', { name: 'Página', exact: true }).click()
    await page.locator('.tb-menu button', { hasText: 'Configurar página' }).click()
    // A5 (14,8 cm de ancho) con 10 cm a cada lado: no queda sitio para el texto.
    await page.getByLabel('Tamaño del papel').selectOption('A5')
    await page.getByRole('spinbutton', { name: 'Izquierdo' }).fill('10')
    await page.getByRole('spinbutton', { name: 'Derecho' }).fill('10')
    await expect.poll(async () => page.getByRole('button', { name: 'Aplicar' }).isDisabled()).toBe(true)
    await expect.poll(async () => page.getByRole('alert').count()).toBeGreaterThan(0)
    await page.getByRole('spinbutton', { name: 'Izquierdo' }).fill('2')
    await page.getByRole('spinbutton', { name: 'Derecho' }).fill('2')
    await page.getByRole('spinbutton', { name: 'Superior' }).fill('2.5')
    await page.getByRole('spinbutton', { name: 'Inferior' }).fill('2.5')
    await expect.poll(async () => page.getByRole('button', { name: 'Aplicar' }).isDisabled()).toBe(false)
    await page.getByRole('button', { name: 'Aplicar' }).click()
  })
})
