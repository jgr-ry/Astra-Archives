import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ElectronApplication, Page } from 'playwright-core'
import { answerOpenDialog, answerSaveDialog, createSession, hasCount, hasText, openFile, quit, samplePdf, until, view } from './helpers'

/**
 * Infraestructura común de los editores: guardar, conflictos, exportar a PDF,
 * HTML → PDF, recuperación tras cierre inesperado y aviso de cambios sin guardar.
 */
describe('Guardado, exportación y recuperación', () => {
  let session: Awaited<ReturnType<typeof createSession>>
  let app: ElectronApplication
  let page: Page
  let pdfPath: string
  let original: Buffer

  beforeAll(async () => {
    session = await createSession('astra-files-')
    pdfPath = path.join(session.docs, 'Contrato.pdf')
    await samplePdf(pdfPath, 2)
    original = await fs.readFile(pdfPath)
    ;({ app, page } = await session.launch())
    await openFile(app, page, pdfPath)
  })

  afterAll(async () => {
    await quit(app)
    await session.cleanup()
  })

  it('Ctrl S guarda el archivo abierto', async () => {
    await view(page).locator('.pdf-page[data-page="1"] canvas').waitFor({ timeout: 20000 })
    await page.keyboard.press('Control+s')
    await hasText(page.locator('.toast-success'), 'Guardado «Contrato.pdf»')
  })

  it('si otra aplicación cambió el archivo, pregunta antes de sobrescribir', async () => {
    await fs.writeFile(pdfPath, Buffer.concat([original, Buffer.from('\n% cambio externo\n')]))
    await hasText(view(page).locator('.doc-banner'), 'ha cambiado fuera', 10000)
    await page.keyboard.press('Control+s')
    await page.waitForSelector('.dialog:has-text("ha cambiado en el disco")')
    await page.getByRole('button', { name: 'Reemplazar' }).click()
    // El aviso «Guardado» del guardado anterior puede seguir a la vista: se mira el archivo.
    await until('archivo reemplazado', async () => Buffer.compare(await fs.readFile(pdfPath), original) === 0)
  })

  it('exporta a PDF con el diálogo «Guardar como» sin tocar el original', async () => {
    const target = path.join(session.docs, 'Copia exportada.pdf')
    await answerSaveDialog(app, target)
    await page.getByRole('button', { name: 'Más opciones de archivo' }).click()
    await page.getByRole('menuitem', { name: 'Exportar a PDF…' }).click()
    await hasText(page.locator('.toast-success'), 'Copia exportada.pdf')
    expect((await fs.readFile(target)).subarray(0, 5).toString()).toBe('%PDF-')
    expect(Buffer.compare(await fs.readFile(pdfPath), original)).toBe(0)
  })

  it('convierte HTML en PDF con el motor de la aplicación', async () => {
    const res = (await page.evaluate(() =>
      (globalThis as any).astra.app.printToPdf(
        '<!doctype html><style>@page{size:A4;margin:2cm}</style><h1>Hola</h1><p>Prueba de exportación</p>'
      )
    )) as { ok: boolean; value: Uint8Array }
    expect(res.ok).toBe(true)
    expect(Buffer.from(res.value).subarray(0, 5).toString()).toBe('%PDF-')
  })

  it('la interfaz solo puede usar canales de módulo con el prefijo mod:', async () => {
    const err = await page.evaluate(() =>
      (globalThis as any).astra.invoke('files:read-bytes', '/etc/passwd').then(
        () => 'permitido',
        (e: Error) => e.message
      )
    )
    expect(err).toContain('Canal no permitido')
  })

  it('tras un cierre inesperado ofrece recuperar el documento, que se abre con cambios sin guardar', async () => {
    await page.evaluate(
      async ([p, bytes]) => {
        await (globalThis as any).astra.recovery.save(
          { id: 'r-prueba-12345', originalPath: p, title: 'Contrato.pdf', kind: 'pdf', format: 'pdf' },
          new Uint8Array(bytes as number[])
        )
      },
      [pdfPath, Array.from(original)] as const
    )
    await quit(app)
    ;({ app, page } = await session.launch())
    await page.waitForSelector('.dialog:has-text("se cerró sin guardar")')
    await page.getByRole('button', { name: 'Recuperar' }).click()
    await page.waitForSelector('.tab[aria-selected="true"]:has-text("Contrato.pdf") .tab-dirty')
    await page.getByRole('button', { name: 'Listo' }).click()
    await hasText(view(page).locator('.doc-bar'), 'Cambios sin guardar')
    await hasCount(page.locator('.tab:not(.tab-home)'), 1)
  })

  it('cerrar una pestaña con cambios pregunta, y «No guardar» la cierra y borra la copia', async () => {
    await page.keyboard.press('Control+w')
    await page.waitForSelector('.dialog:has-text("¿Guardar los cambios")')
    await page.getByRole('button', { name: 'No guardar' }).click()
    await hasCount(page.locator('.tab:not(.tab-home)'), 0)
    const left = await page.evaluate(() => (globalThis as any).astra.recovery.list())
    expect(left).toEqual([])
  })

  it('soltar archivos sobre la ventana solo abre archivos reales del disco', async () => {
    // Un archivo creado en la página (sin ruta en el disco) no concede acceso a nada.
    await page.evaluate(() => {
      const g = globalThis as any
      const dt = new g.DataTransfer()
      dt.items.add(new g.File(['hola'], 'C:\\Windows\\win.ini'))
      g.window.dispatchEvent(new g.DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    })
    await hasText(page.locator('.toast'), 'Solo se pueden abrir archivos')
    await hasCount(page.locator('.tab:not(.tab-home)'), 0)
  })

  it('con muchas pestañas se desplazan, muestran la lista y se cierran desde su menú', async () => {
    const files: string[] = []
    for (let i = 1; i <= 14; i++) {
      const f = path.join(session.docs, `Anexo ${i}.pdf`)
      await samplePdf(f, 1)
      files.push(f)
    }
    await answerOpenDialog(app, files)
    await page.keyboard.press('Control+o')
    await hasCount(page.locator('.tab:not(.tab-home)'), 14)
    // Las pestañas no se encogen hasta quedarse sin nombre: aparece la lista de todas.
    const w = await page.locator('.tab:not(.tab-home)').first().evaluate((n) => (n as unknown as { offsetWidth: number }).offsetWidth)
    expect(w).toBeGreaterThanOrEqual(112)
    await page.getByRole('button', { name: 'Todas las pestañas' }).click()
    await page.getByRole('menuitem', { name: 'Anexo 2.pdf' }).click()
    await page.waitForSelector('.tab[aria-selected="true"]:has-text("Anexo 2.pdf")')
    // La pestaña activa queda a la vista.
    const box = await page.locator('.tab[aria-selected="true"]').boundingBox()
    const bar = await page.locator('.tabs').boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(bar!.x - 1)
    expect(box!.x + box!.width).toBeLessThanOrEqual(bar!.x + bar!.width + 1)
    await page.locator('.tab', { hasText: 'Anexo 2.pdf' }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Cerrar las demás' }).click()
    await hasCount(page.locator('.tab:not(.tab-home)'), 1)
    await hasCount(page.getByRole('button', { name: 'Todas las pestañas' }), 0)
  })

  it('el historial de versiones permite restaurar una versión anterior y guardarla como copia', async () => {
    const target = path.join(session.docs, 'Historial.docx')
    await page.locator('.tab-home').click()
    await answerSaveDialog(app, target)
    await page.locator('.create-tile', { hasText: 'Documento' }).click()
    await page.waitForSelector('.tab[aria-selected="true"]:has-text("Historial.docx")')
    const editor = view(page).locator('.ProseMirror')
    await editor.click()
    await page.keyboard.type('Primera redacción')
    await page.keyboard.press('Control+s')
    await hasText(view(page).locator('.doc-bar'), 'Guardado')
    await page.keyboard.type(' y un añadido')
    await page.keyboard.press('Control+s')
    await until('guardado', async () => !(await view(page).locator('.tab-dirty').count()) && (await view(page).locator('.doc-bar').textContent())!.includes('Guardado'))

    await view(page).getByRole('button', { name: 'Más opciones de archivo' }).click()
    await page.getByRole('menuitem', { name: 'Versiones anteriores…' }).click()
    const rows = page.locator('.versions-list li')
    await hasCount(rows, 2)

    // Guardar una copia no toca el original y abre la copia.
    const copy = path.join(session.docs, 'Historial (copia).docx')
    await answerSaveDialog(app, copy)
    await rows.first().getByRole('button', { name: 'Guardar copia…' }).click()
    await page.waitForSelector('.tab[aria-selected="true"]:has-text("Historial (copia).docx")')
    await hasText(view(page).locator('.ProseMirror'), 'Primera redacción')
    expect((await view(page).locator('.ProseMirror').textContent()) ?? '').not.toContain('añadido')

    // Restaurar sustituye el archivo, previa confirmación.
    await page.locator('.tab', { hasText: 'Historial.docx' }).first().click()
    await view(page).getByRole('button', { name: 'Más opciones de archivo' }).click()
    await page.getByRole('menuitem', { name: 'Versiones anteriores…' }).click()
    await rows.first().getByRole('button', { name: 'Restaurar' }).click()
    await page.getByRole('button', { name: 'Sustituir el archivo' }).click()
    await hasText(page.locator('.toast'), 'Restaurada la versión')
    await until('contenido restaurado', async () => {
      const t = (await view(page).locator('.ProseMirror').textContent()) ?? ''
      return t.includes('Primera redacción') && !t.includes('añadido')
    })
    // Lo que había antes de restaurar también queda en el historial.
    await view(page).getByRole('button', { name: 'Más opciones de archivo' }).click()
    await page.getByRole('menuitem', { name: 'Versiones anteriores…' }).click()
    await hasCount(rows, 3)
    await page.getByRole('button', { name: 'Listo' }).click()
  })
})
