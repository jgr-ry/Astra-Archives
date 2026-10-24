import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ElectronApplication, Page } from 'playwright-core'
import { PDFDict, PDFDocument, PDFName, StandardFonts } from '@cantoo/pdf-lib'
import { answerOpenDialog, answerSaveDialog, createSession, hasCount, hasText, openFile, quit, samplePdf, shots, until } from './helpers'

/**
 * Módulo PDF de extremo a extremo: se edita con la interfaz real y se comprueba el archivo
 * guardado con pdf-lib y pdf.js (páginas, texto, anotaciones, campos, cifrado).
 */

async function pdfText(bytes: Uint8Array, password?: string): Promise<string[]> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({ data: new Uint8Array(bytes), password, verbosity: 0 })
  const doc = await task.promise
  const out: string[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent()
    out.push(tc.items.map((it) => ('str' in it ? it.str : '')).join(' ').replace(/\s+/g, ' '))
  }
  await task.destroy()
  return out
}

async function annotTypes(doc: PDFDocument, page: number): Promise<string[]> {
  const annots = doc.getPage(page).node.Annots()
  if (!annots) return []
  return annots
    .asArray()
    .map((r) => (doc.context.lookup(r) as PDFDict).get(PDFName.of('Subtype'))?.toString().slice(1) ?? '')
    .sort()
}

describe('Editor PDF', () => {
  let session: Awaited<ReturnType<typeof createSession>>
  let app: ElectronApplication
  let page: Page
  let docs: string
  const shot = (name: string) => page.screenshot({ path: path.join(shots, name) })

  /** Cuadro de la página N en pantalla. */
  const pageBox = async (n: number) => (await page.locator(`.pdf-page[data-page="${n}"]`).boundingBox())!
  const tool = (name: string) => page.locator('.pe-toolbar').getByRole('button', { name, exact: true })
  const menu = async (item: string) => {
    await page.getByRole('button', { name: 'Herramientas de PDF' }).click()
    await page.getByRole('menuitemradio', { name: item }).click()
  }
  const save = async (name: string) => {
    await page.keyboard.press('Control+s')
    await hasText(page.locator('.toast-success').last(), `Guardado «${name}»`, 20000)
  }
  /** Cierra los avisos visibles (con su botón, nunca tocando el DOM que gestiona React). */
  const dismissToasts = async () => {
    const buttons = page.getByRole('button', { name: 'Cerrar aviso' })
    for (let i = 0; i < 10 && (await buttons.count()) > 0; i++) await buttons.first().click().catch(() => undefined)
    await hasCount(page.locator('.toast'), 0)
  }

  beforeAll(async () => {
    session = await createSession('astra-pdf-')
    docs = session.docs
    ;({ app, page } = await session.launch())
    // Los errores de la interfaz se muestran en la salida de la prueba para poder diagnosticarlos.
    page.on('pageerror', (e) => console.log('[error de página]', e.message))
    page.on('console', (m) => m.type() === 'error' && console.log('[consola]', m.text().slice(0, 600)))
  })

  afterAll(async () => {
    await quit(app)
    await session.cleanup()
  })

  // Si una prueba falla con un diálogo abierto, se cierra para que las demás no fallen en cascada.
  beforeEach(async () => {
    for (let i = 0; i < 3 && (await page.locator('.scrim, .tb-popover').count()) > 0; i++) {
      await page.keyboard.press('Escape')
      await new Promise((r) => setTimeout(r, 150))
    }
  })

  it('abre el PDF con miniaturas y barra de herramientas', async () => {
    const file = path.join(docs, 'Informe.pdf')
    await samplePdf(file, 4)
    await openFile(app, page, file)
    await page.waitForSelector('.pdf-page[data-page="1"] canvas', { timeout: 20000 })
    await page.waitForSelector('.pdf-page[data-page="1"] .textLayer span')
    await page.waitForSelector('.thumb[data-thumb="1"] canvas')
    expect(await page.locator('.pdf-toolbar').textContent()).toContain('de 4')
    await shot('pdf-01-editor.png')
  })

  it('busca texto, resalta los resultados y salta entre ellos', async () => {
    await page.locator('.pdf-pages').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('Control+f')
    await page.getByLabel('Buscar en el documento').fill('pagina 3')
    await hasText(page.locator('.pe-find-count'), '1 de 1')
    await page.waitForSelector('.pdf-page[data-page="3"] .pe-hit.is-current')
    await page.getByLabel('Buscar en el documento').fill('texto de ejemplo')
    await hasText(page.locator('.pe-find-count'), '1 de 88')
    await page.getByLabel('Buscar en el documento').press('Enter')
    await hasText(page.locator('.pe-find-count'), '2 de 88')
    await shot('pdf-02-busqueda.png')
    await page.getByRole('button', { name: 'Cerrar la búsqueda' }).click()
    await hasCount(page.locator('.pe-hit'), 0)
  })

  it('anota: resaltado sobre texto, dibujo, cuadro de texto, nota, rectángulo y flecha', async () => {
    await page.locator('.page-input').fill('1')
    await page.locator('.page-input').press('Enter')
    await new Promise((r) => setTimeout(r, 400))
    // Resaltar: seleccionar el título arrastrando con la herramienta activa.
    await tool('Resaltar texto').click()
    const title = (await page.locator('.pdf-page[data-page="1"] .textLayer span').first().boundingBox())!
    await page.mouse.move(title.x + 2, title.y + title.height / 2)
    await page.mouse.down()
    await page.mouse.move(title.x + title.width - 2, title.y + title.height / 2, { steps: 8 })
    await page.mouse.up()
    await hasCount(page.locator('.pdf-page[data-page="1"] [data-kind="highlight"]'), 1)

    const box = await pageBox(1)
    // Dibujo a mano alzada.
    await tool('Dibujar a mano alzada').click()
    await page.mouse.move(box.x + 120, box.y + 420)
    await page.mouse.down()
    for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + 120 + i * 12, box.y + 420 + Math.sin(i) * 20)
    await page.mouse.up()
    await hasCount(page.locator('.pdf-page[data-page="1"] [data-kind="ink"]'), 1)

    // Rectángulo y flecha.
    await tool('Formas').click()
    await page.getByRole('menuitemradio', { name: 'Rectángulo' }).click()
    await page.mouse.move(box.x + 300, box.y + 380)
    await page.mouse.down()
    await page.mouse.move(box.x + 420, box.y + 450, { steps: 5 })
    await page.mouse.up()
    await tool('Formas').click()
    await page.getByRole('menuitemradio', { name: 'Flecha' }).click()
    await page.mouse.move(box.x + 450, box.y + 500)
    await page.mouse.down()
    await page.mouse.move(box.x + 540, box.y + 560, { steps: 5 })
    await page.mouse.up()
    await hasCount(page.locator('.pdf-page[data-page="1"] [data-kind="rect"]'), 1)
    await hasCount(page.locator('.pdf-page[data-page="1"] [data-kind="arrow"]'), 1)

    // Cuadro de texto.
    await tool('Cuadro de texto').click()
    await page.mouse.click(box.x + 120, box.y + 520)
    await page.keyboard.type('Revisado por Ana Núñez')
    await page.locator('.pdf-page[data-page="1"]').click({ position: { x: 30, y: 30 } })
    await hasText(page.locator('.pdf-page[data-page="1"] .pe-text-body'), 'Revisado por Ana Núñez')

    // Nota adhesiva.
    await tool('Nota').click()
    await page.mouse.click(box.x + box.width - 60, box.y + 60)
    await page.getByLabel('Texto de la nota').fill('Comprobar las cifras')
    await page.locator('.pdf-page[data-page="1"]').click({ position: { x: 30, y: 30 } })
    await hasCount(page.locator('.pdf-page[data-page="1"] .pe-note'), 1)
    await shot('pdf-03-anotaciones.png')
  })

  it('mueve un elemento y deshace', async () => {
    const rect = page.locator('.pdf-page[data-page="1"] [data-kind="rect"] rect')
    const before = (await rect.boundingBox())!
    await page.mouse.move(before.x + 2, before.y + before.height / 2)
    await page.mouse.down()
    await page.mouse.move(before.x + 42, before.y + before.height / 2 + 30, { steps: 5 })
    await page.mouse.up()
    await until('se ha movido', async () => ((await rect.boundingBox())!.x - before.x) > 30)
    await page.locator('.pdf-pages').focus()
    await page.keyboard.press('Control+z')
    await until('vuelve a su sitio', async () => Math.abs((await rect.boundingBox())!.x - before.x) < 2)
  })

  it('firma: dibuja una firma y la coloca en la página', async () => {
    await tool('Firmar').click()
    const pad = (await page.getByLabel('Recuadro para dibujar la firma').boundingBox())!
    await page.mouse.move(pad.x + 40, pad.y + 100)
    await page.mouse.down()
    for (let i = 1; i <= 20; i++) await page.mouse.move(pad.x + 40 + i * 14, pad.y + 100 - Math.sin(i / 2) * 40)
    await page.mouse.up()
    await shot('pdf-04-firma.png')
    await page.getByRole('button', { name: 'Colocar en la página' }).click()
    const box = await pageBox(1)
    await page.mouse.click(box.x + box.width - 160, box.y + 620)
    await hasCount(page.locator('.pdf-page[data-page="1"] .pe-image'), 1)
    // Sin permiso explícito no se guarda en el equipo.
    expect(await page.evaluate(() => localStorage.getItem('astra.pdf.signatures'))).toBeNull()
  })

  it('organiza: gira, elimina, inserta en blanco y reordena arrastrando', async () => {
    await tool('Organizar páginas').click()
    await page.waitForSelector('.pe-organizer .thumb[data-thumb="4"] canvas')
    await page.locator('.pe-organizer .thumb[data-thumb="2"]').click()
    await page.getByRole('button', { name: 'Girar a la derecha' }).click()
    await page.locator('.pe-organizer .thumb[data-thumb="4"]').click()
    await page.getByRole('button', { name: 'Eliminar páginas' }).click()
    await hasCount(page.locator('.pe-organizer .thumb'), 3)
    await page.locator('.pe-organizer .thumb[data-thumb="3"]').click()
    await page.getByRole('button', { name: 'Insertar página en blanco' }).click()
    await hasCount(page.locator('.pe-organizer .thumb'), 4)
    // Arrastrar la página 3 delante de la 1.
    await page.locator('.pe-organizer .thumb[data-thumb="3"]').dragTo(page.locator('.pe-organizer .thumb[data-thumb="1"]'), { targetPosition: { x: 10, y: 60 } })
    await shot('pdf-05-organizar.png')
    await tool('Organizar páginas').click()
    await page.waitForSelector('.pdf-page[data-page="1"]')
  })

  it('guarda todo en el PDF: páginas, anotaciones reales y firma', async () => {
    await dismissToasts()
    await save('Informe.pdf')
    const bytes = await fs.readFile(path.join(docs, 'Informe.pdf'))
    const doc = await PDFDocument.load(bytes)
    expect(doc.getPageCount()).toBe(4)
    const text = await pdfText(bytes)
    expect(text[0]).toContain('pagina 3')
    expect(text[1]).toContain('pagina 1')
    expect(text[2]).toContain('pagina 2')
    expect(text[3]!.trim()).toBe('')
    expect(doc.getPage(2).getRotation().angle).toBe(90)
    expect(await annotTypes(doc, 1)).toEqual(['FreeText', 'Highlight', 'Ink', 'Line', 'Square', 'Text'])
    const free = doc.getPage(1).node.Annots()!.asArray().map((r) => doc.context.lookup(r) as PDFDict).find((d) => d.get(PDFName.of('Subtype'))?.toString() === '/FreeText')!
    expect((free.lookup(PDFName.of('Contents')) as unknown as { decodeText(): string }).decodeText()).toBe('Revisado por Ana Núñez')
    // La firma es una imagen dibujada en el contenido de la página 2 (la antigua 1).
    const xobj = (doc.getPage(1).node.Resources()!.lookup(PDFName.of('XObject')) as PDFDict).keys().map(String)
    expect(xobj.some((k) => k.startsWith('/AstraIm'))).toBe(true)
  })

  it('al reabrir, las anotaciones propias siguen siendo editables', async () => {
    await page.keyboard.press('Control+w')
    await hasCount(page.locator('.tab:not(.tab-home)'), 0)
    await openFile(app, page, path.join(docs, 'Informe.pdf'))
    await page.waitForSelector('.pdf-page[data-page="2"] [data-kind="highlight"]', { timeout: 20000 })
    await hasCount(page.locator('.pdf-page[data-page="2"] .pe-note'), 1)
    await hasText(page.locator('.pdf-page[data-page="2"] .pe-text-body'), 'Revisado por Ana Núñez')
  })

  it('numera las páginas y añade una marca de agua', async () => {
    await menu('Numerar páginas, encabezado o pie…')
    await page.getByRole('button', { name: 'Añadir', exact: true }).click()
    await menu('Marca de agua…')
    await page.getByLabel('Texto de la marca de agua').fill('BORRADOR')
    await page.getByRole('button', { name: 'Añadir', exact: true }).click()
    await page.waitForSelector('.pdf-page[data-page="1"] .pe-stamp')
    await shot('pdf-06-sellos.png')
    await dismissToasts()
    await save('Informe.pdf')
    const text = await pdfText(await fs.readFile(path.join(docs, 'Informe.pdf')))
    expect(text[0]).toContain('BORRADOR')
    expect(text[0]).toContain('Página 1 de 4')
    expect(text[3]).toContain('Página 4 de 4')
  })

  it('une con otro PDF sin tocar los originales', async () => {
    const other = path.join(docs, 'Anexo.pdf')
    await samplePdf(other, 2)
    const before = await fs.readFile(path.join(docs, 'Informe.pdf'))
    await menu('Unir con otros PDF…')
    await answerOpenDialog(app, [other])
    await page.getByRole('button', { name: 'Añadir PDF…' }).click()
    await hasText(page.locator('.pe-files'), 'Anexo.pdf')
    await shot('pdf-07-unir.png')
    const target = path.join(docs, 'Unido.pdf')
    await answerSaveDialog(app, target)
    await page.getByRole('button', { name: 'Unir y guardar…' }).click()
    await page.waitForSelector('.pe-done')
    await page.locator('.pe-dialog').getByRole('button', { name: 'Cerrar', exact: true }).click()
    const merged = await PDFDocument.load(await fs.readFile(target))
    expect(merged.getPageCount()).toBe(6)
    expect(Buffer.compare(await fs.readFile(path.join(docs, 'Informe.pdf')), before)).toBe(0)
  })

  it('divide cada página en un archivo dentro de una carpeta', async () => {
    const out = path.join(docs, 'Partes')
    await fs.mkdir(out)
    await menu('Dividir…')
    await page.getByRole('button', { name: 'Cada N páginas' }).click()
    await answerOpenDialog(app, [out])
    await page.getByRole('button', { name: /Crear 4 archivos/ }).click()
    await hasText(page.locator('.pe-dialog'), 'Se han creado 4 archivos')
    await page.locator('.pe-dialog').getByRole('button', { name: 'Cerrar', exact: true }).click()
    const files = (await fs.readdir(out)).sort()
    expect(files).toHaveLength(4)
    expect(files[0]).toBe('Informe (págs. 1).pdf')
    expect((await PDFDocument.load(await fs.readFile(path.join(out, files[1]!)))).getPageCount()).toBe(1)
  })

  it('exporta páginas como PNG', async () => {
    const out = path.join(docs, 'Imagenes')
    await fs.mkdir(out)
    await menu('Exportar páginas como PNG…')
    await page.getByLabel('Qué páginas').selectOption('range')
    await page.getByLabel('Intervalo de páginas').fill('1-2')
    await answerOpenDialog(app, [out])
    await page.getByRole('button', { name: /Exportar 2 imágenes/ }).click()
    await until('imágenes escritas', async () => (await fs.readdir(out).catch(() => [])).length === 2, 20000)
    const png = await fs.readFile(path.join(out, (await fs.readdir(out)).sort()[0]!))
    expect(png.subarray(1, 4).toString()).toBe('PNG')
  })

  it('extrae el texto a .txt y las tablas a .csv', async () => {
    const txt = path.join(docs, 'Informe.txt')
    await answerSaveDialog(app, txt)
    await menu('Extraer el texto (.txt)…')
    await until('txt escrito', async () => !!(await fs.stat(txt).catch(() => null)))
    const content = await fs.readFile(txt, 'utf8')
    expect(content).toContain('--- Página 2 ---')
    expect(content).toContain('Informe trimestral - pagina 1')
    const csv = path.join(docs, 'Tablas.csv')
    await answerSaveDialog(app, csv)
    await menu('Extraer tablas (.csv)…')
    await until('csv escrito', async () => !!(await fs.stat(csv).catch(() => null)), 15000)
    expect(await fs.readFile(csv, 'utf8')).toContain('Página 1')
  })

  it('comprime y avisa con honestidad del resultado', async () => {
    await menu('Comprimir…')
    await page.getByRole('button', { name: 'Comprimir', exact: true }).click()
    await page.waitForSelector('.pe-report')
    const report = await page.locator('.pe-report').textContent()
    expect(report).toMatch(/Pasa de|No se ha conseguido reducirlo/)
    await shot('pdf-08-comprimir.png')
    await page.getByRole('button', { name: 'Cancelar' }).click()
  })

  it('compara con otra versión y muestra las diferencias por página', async () => {
    const v2 = await PDFDocument.create()
    const font = await v2.embedFont(StandardFonts.Helvetica)
    v2.addPage([595, 842]).drawText('Informe trimestral - pagina 9', { x: 56, y: 770, size: 22, font })
    const v2Path = path.join(docs, 'Version2.pdf')
    await fs.writeFile(v2Path, await v2.save())
    await menu('Comparar con otro PDF…')
    await answerOpenDialog(app, [v2Path])
    await page.getByRole('button', { name: 'Elegir PDF…' }).click()
    await page.waitForSelector('.pe-compare')
    expect(await page.locator('.pe-compare ins').first().textContent()).toContain('9')
    await shot('pdf-09-comparar.png')
    await page.getByRole('button', { name: 'Cerrar la comparación' }).click()
  })

  it('protege con contraseña al guardar y pide la contraseña al abrir', async () => {
    await menu('Proteger con contraseña…')
    await page.getByLabel('Contraseña para abrir').fill('secreta-1')
    await page.getByLabel('Repite la contraseña').fill('secreta-1')
    await page.getByRole('button', { name: 'Proteger' }).click()
    await hasText(page.locator('.pe-badge'), 'Protegido')
    await dismissToasts()
    await save('Informe.pdf')
    const bytes = await fs.readFile(path.join(docs, 'Informe.pdf'))
    await expect(PDFDocument.load(bytes)).rejects.toThrow()
    expect((await pdfText(bytes, 'secreta-1'))[0]).toContain('BORRADOR')
    await page.keyboard.press('Control+w')
    await openFile(app, page, path.join(docs, 'Informe.pdf'))
    await page.getByLabel('Contraseña').fill('mala')
    await page.keyboard.press('Enter')
    await page.waitForSelector('.field-error:has-text("no es correcta")')
    await page.getByLabel('Contraseña').fill('secreta-1')
    await page.keyboard.press('Enter')
    await page.waitForSelector('.pdf-page[data-page="1"] canvas', { timeout: 20000 })
    // Quitar la contraseña.
    await menu('Proteger con contraseña…')
    await page.getByRole('button', { name: 'Quitar la protección' }).click()
    await dismissToasts()
    await save('Informe.pdf')
    expect((await PDFDocument.load(await fs.readFile(path.join(docs, 'Informe.pdf')))).getPageCount()).toBe(4)
  })

  it('redacta de verdad: la página pasa a imagen y el texto desaparece del archivo', async () => {
    const file = path.join(docs, 'Datos.pdf')
    const d = await PDFDocument.create()
    const font = await d.embedFont(StandardFonts.Helvetica)
    const p1 = d.addPage([595, 842])
    p1.drawText('Titular: Juan', { x: 60, y: 760, size: 14, font })
    p1.drawText('IBAN ES91 2100 0418 4502 0005 1332', { x: 60, y: 700, size: 14, font })
    d.addPage([595, 842]).drawText('Segunda hoja sin datos sensibles', { x: 60, y: 760, size: 14, font })
    await fs.writeFile(file, await d.save())
    await openFile(app, page, file)
    await page.waitForSelector('.pdf-page[data-page="1"] .textLayer span', { timeout: 20000 })
    await tool('Redactar (eliminar contenido)').click()
    const iban = (await page.locator('.pdf-page[data-page="1"] .textLayer span', { hasText: 'IBAN' }).boundingBox())!
    await page.mouse.move(iban.x - 4, iban.y - 4)
    await page.mouse.down()
    await page.mouse.move(iban.x + iban.width + 4, iban.y + iban.height + 4, { steps: 6 })
    await page.mouse.up()
    await hasText(page.locator('.pe-notice.is-redact'), '1 zona marcada')
    await shot('pdf-10-redaccion-marcada.png')
    await page.getByRole('button', { name: 'Aplicar redacción' }).click()
    await page.getByRole('button', { name: 'Redactar 1 página' }).click()
    await hasText(page.locator('.toast-success').last(), 'Redacción aplicada', 20000)
    await shot('pdf-11-redaccion-aplicada.png')
    await dismissToasts()
    await save('Datos.pdf')
    const bytes = await fs.readFile(file)
    const text = await pdfText(bytes)
    expect(text[0]).not.toContain('IBAN')
    expect(text[0]).not.toContain('Juan')
    expect(text[1]).toContain('Segunda hoja')
    // Ni rastro del texto en el archivo (los flujos se guardan comprimidos: se busca en todos).
    const doc = await PDFDocument.load(bytes)
    const { decodePDFRawStream, PDFRawStream } = await import('@cantoo/pdf-lib')
    const hexIban = Buffer.from('IBAN ES91', 'latin1').toString('hex').toUpperCase()
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFRawStream)) continue
      let data: Uint8Array
      try {
        data = decodePDFRawStream(obj).decode()
      } catch {
        continue
      }
      const s = Buffer.from(data).toString('latin1')
      expect(s.includes('IBAN') || s.toUpperCase().includes(hexIban)).toBe(false)
    }
  })

  it('rellena un formulario y lo guarda', async () => {
    const file = path.join(docs, 'Solicitud.pdf')
    const d = await PDFDocument.create()
    const p = d.addPage([595, 842])
    const font = await d.embedFont(StandardFonts.Helvetica)
    p.drawText('Nombre:', { x: 60, y: 745, size: 12, font })
    p.drawText('Acepto las condiciones', { x: 85, y: 703, size: 12, font })
    const form = d.getForm()
    form.createTextField('nombre').addToPage(p, { x: 120, y: 740, width: 250, height: 20 })
    form.createCheckBox('acepto').addToPage(p, { x: 60, y: 700, width: 16, height: 16 })
    await fs.writeFile(file, await d.save())
    await openFile(app, page, file)
    await page.waitForSelector('[data-field="nombre"]', { timeout: 20000 })
    await hasText(page.locator('.pe-notice.is-form'), '2 campos')
    await page.locator('[data-field="nombre"]').fill('María Pérez')
    await page.locator('[data-field="acepto"]').check()
    await shot('pdf-12-formulario.png')
    await dismissToasts()
    await save('Solicitud.pdf')
    const saved = await PDFDocument.load(await fs.readFile(file))
    expect(saved.getForm().getTextField('nombre').getText()).toBe('María Pérez')
    expect(saved.getForm().getCheckBox('acepto').isChecked()).toBe(true)
  })

  it('reconoce texto (OCR local) y el PDF guardado se puede buscar', async () => {
    // Imagen con texto (sin capa de texto): un «escaneo».
    const png = await page.evaluate(() => {
      const c = (globalThis as any).document.createElement('canvas')
      c.width = 1240
      c.height = 400
      const ctx = c.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.fillStyle = '#000'
      ctx.font = '64px Arial, sans-serif'
      ctx.fillText('Factura número 2026', 60, 140)
      ctx.fillText('Total a pagar 345 euros', 60, 260)
      return c.toDataURL('image/png').split(',')[1]!
    })
    const d = await PDFDocument.create()
    const img = await d.embedPng(Buffer.from(png, 'base64'))
    d.addPage([595, 192]).drawImage(img, { x: 0, y: 0, width: 595, height: 192 })
    const file = path.join(docs, 'Escaneo.pdf')
    await fs.writeFile(file, await d.save())
    await openFile(app, page, file)
    await page.waitForSelector('.pdf-page[data-page="1"] canvas', { timeout: 20000 })
    await menu('Reconocer texto (OCR)…')
    await page.getByRole('button', { name: 'Reconocer' }).click()
    await page.waitForSelector('.pe-progress')
    await shot('pdf-13-ocr.png')
    await hasText(page.locator('.toast-success').last(), 'Texto reconocido', 120000)
    await dismissToasts()
    await save('Escaneo.pdf')
    const text = (await pdfText(await fs.readFile(file)))[0]!
    expect(text).toMatch(/Factura/)
    expect(text).toMatch(/2026/)
  }, 180000)

  it('crea un PDF a partir de imágenes', async () => {
    const pngPath = path.join(docs, 'foto.png')
    const png = await page.evaluate(() => {
      const c = (globalThis as any).document.createElement('canvas')
      c.width = 400
      c.height = 300
      const ctx = c.getContext('2d')!
      ctx.fillStyle = '#3e63dd'
      ctx.fillRect(0, 0, 400, 300)
      return c.toDataURL('image/png').split(',')[1]!
    })
    await fs.writeFile(pngPath, Buffer.from(png, 'base64'))
    await menu('Crear PDF con imágenes…')
    await answerOpenDialog(app, [pngPath, pngPath])
    await page.getByRole('button', { name: 'Añadir imágenes…' }).click()
    await hasCount(page.locator('.pe-image-grid figure'), 2)
    const target = path.join(docs, 'Fotos.pdf')
    await answerSaveDialog(app, target)
    await page.getByRole('button', { name: 'Crear y guardar…' }).click()
    await page.waitForSelector('.pe-done')
    await page.locator('.pe-dialog').getByRole('button', { name: 'Cerrar', exact: true }).click()
    expect((await PDFDocument.load(await fs.readFile(target))).getPageCount()).toBe(2)
  })

  it('procesa varios PDF a la vez y deja los resultados en otra carpeta', async () => {
    const a = path.join(docs, 'Lote A.pdf')
    const b = path.join(docs, 'Lote B.pdf')
    await samplePdf(a, 2)
    await samplePdf(b, 1)
    const out = path.join(docs, 'Salida')
    await fs.mkdir(out)
    await menu('Procesar varios PDF…')
    await answerOpenDialog(app, [a, b])
    await page.getByRole('button', { name: 'Añadir PDF…' }).click()
    await hasCount(page.locator('.pe-files li'), 2)
    await page.getByLabel('Marca de agua del lote').fill('COPIA')
    await page.locator('.pe-dialog select').first().selectOption('90')
    await answerOpenDialog(app, [out])
    await page.getByRole('button', { name: /Procesar 2 archivos/ }).click()
    await hasText(page.locator('.pe-report'), 'Se han guardado 2 archivos')
    await shot('pdf-14-lote.png')
    await page.locator('.pe-dialog').getByRole('button', { name: 'Cerrar', exact: true }).click()
    const res = await PDFDocument.load(await fs.readFile(path.join(out, 'Lote A (procesado).pdf')))
    expect(res.getPage(0).getRotation().angle).toBe(90)
    expect((await pdfText(await fs.readFile(path.join(out, 'Lote B (procesado).pdf'))))[0]).toContain('COPIA')
  })

  it('se ve bien en el tema oscuro', async () => {
    await page.locator('.tab', { hasText: 'Informe.pdf' }).click()
    await page.waitForSelector('.pdf-page[data-page="1"] canvas', { timeout: 20000 })
    await page.keyboard.press('Control+,')
    await page.getByRole('button', { name: 'Oscuro' }).click()
    await until('tema oscuro', async () => (await page.locator('html').getAttribute('data-theme')) === 'dark')
    await page.getByRole('button', { name: 'Listo' }).click()
    await tool('Organizar páginas').click()
    await page.waitForSelector('.pe-organizer .thumb[data-thumb="1"] canvas')
    await shot('pdf-15-oscuro-organizar.png')
    await tool('Organizar páginas').click()
    await menu('Proteger con contraseña…')
    await new Promise((r) => setTimeout(r, 300)) // fin de la animación del diálogo
    await shot('pdf-16-oscuro-dialogo.png')
    await page.getByRole('button', { name: 'Cancelar' }).click()
  })
})
