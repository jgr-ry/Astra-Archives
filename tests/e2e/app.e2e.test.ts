import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { _electron as electron, type ElectronApplication, type Locator, type Page } from 'playwright-core'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'

/**
 * Arranca la aplicación real (out/main/index.js) con una carpeta de datos aislada.
 * Los diálogos nativos de Windows se sustituyen por respuestas fijas, porque una
 * prueba automática no puede pulsar en ellos.
 */

const root = path.resolve(__dirname, '../..')
const shots = path.join(root, 'tests', 'e2e', 'capturas')
let work: string
let userData: string
let docs: string

/** Espera hasta que la condición se cumpla (los cambios de la interfaz no son instantáneos). */
async function until(what: string, fn: () => Promise<boolean>, timeout = 8000) {
  const end = Date.now() + timeout
  let last: unknown
  while (Date.now() < end) {
    try {
      if (await fn()) return
    } catch (err) {
      last = err
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`No se cumplió a tiempo: ${what}${last ? ` (${String(last)})` : ''}`)
}
const hasCount = (l: Locator, n: number) => until(`${n} elementos`, async () => (await l.count()) === n)
const hasText = (l: Locator, t: string, timeout?: number) =>
  until(`texto «${t}»`, async () => ((await l.first().textContent()) ?? '').includes(t), timeout)
const hasTheme = (p: Page, t: string) =>
  until(`tema ${t}`, async () => (await p.locator('html').getAttribute('data-theme')) === t)

async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [root, '--no-sandbox'],
    env: { ...process.env, ASTRA_USER_DATA: userData, ELECTRON_RENDERER_URL: '' },
    cwd: root
  })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1360, height: 860 })
  await page.waitForSelector('.shell')
  return { app, page }
}

/** Siguiente diálogo «Guardar como» devolverá esta ruta. */
async function answerSaveDialog(app: ElectronApplication, filePath: string) {
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as typeof dialog.showSaveDialog
  }, filePath)
}

async function answerOpenDialog(app: ElectronApplication, filePaths: string[]) {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: p })) as typeof dialog.showOpenDialog
  }, filePaths)
}

async function samplePdf(file: string, pages: number) {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  for (let i = 1; i <= pages; i++) {
    const page = pdf.addPage([595, 842])
    page.drawText(`Informe trimestral — página ${i}`, { x: 56, y: 770, size: 22, font: bold })
    page.drawRectangle({ x: 56, y: 740, width: 120, height: 4, color: rgb(0.86, 0.24, 0.26) })
    for (let l = 0; l < 22; l++) {
      page.drawText('Texto de ejemplo que se puede seleccionar y copiar desde el visor.', {
        x: 56,
        y: 700 - l * 22,
        size: 12,
        font,
        color: rgb(0.2, 0.2, 0.25)
      })
    }
  }
  await fs.writeFile(file, await pdf.save())
}

describe('Astra Archives (aplicación completa)', () => {
  let app: ElectronApplication
  let page: Page

  beforeAll(async () => {
    work = await fs.mkdtemp(path.join(os.tmpdir(), 'astra-e2e-'))
    userData = path.join(work, 'datos')
    docs = path.join(work, 'Documentos')
    await fs.mkdir(docs, { recursive: true })
    await fs.mkdir(shots, { recursive: true })
    ;({ app, page } = await launch())
  })

  afterAll(async () => {
    await app?.close().catch(() => undefined)
    await fs.rm(work, { recursive: true, force: true })
  })

  it('arranca en la pantalla de inicio con las cuatro hojas para crear', async () => {
    await hasCount(page.locator('.create-tile'), 4)
    expect(await page.locator('.page-title').textContent()).toMatch(/^Buen(os|as) /)
    expect(await page.locator('.empty').textContent()).toContain('Aquí aparecerán')
    await page.screenshot({ path: path.join(shots, '01-inicio-vacio.png') })
  })

  it('crea un documento, lo guarda en disco y lo abre en una pestaña', async () => {
    const target = path.join(docs, 'Carta.docx')
    await answerSaveDialog(app, target)
    await page.locator('.create-tile', { hasText: 'Documento' }).click()
    await page.waitForSelector('.tab[aria-selected="true"]:has-text("Carta.docx")')
    await hasText(page.locator('.facts'), 'Párrafos')
    const bytes = await fs.readFile(target)
    expect(bytes.subarray(0, 2).toString()).toBe('PK')
  })

  it('crea una hoja de cálculo y una presentación', async () => {
    for (const [label, name] of [
      ['Hoja de cálculo', 'Ventas.xlsx'],
      ['Presentación', 'Propuesta.pptx']
    ] as const) {
      await page.locator('.tab-home').click()
      await answerSaveDialog(app, path.join(docs, name))
      await page.locator('.create-tile', { hasText: label }).click()
      await page.waitForSelector(`.tab[aria-selected="true"]:has-text("${name}")`)
    }
    await hasCount(page.locator('.data-table'), 0) // ahora está activa la presentación
    await hasText(page.locator('.facts'), '16:9')
  })

  it('abre un PDF de varias páginas y lo pinta con su capa de texto', async () => {
    const pdfPath = path.join(docs, 'Informe trimestral.pdf')
    await samplePdf(pdfPath, 4)
    await answerOpenDialog(app, [pdfPath])
    await page.keyboard.press('Control+o')
    await page.waitForSelector('.pdf-page[data-page="1"] canvas', { timeout: 20000 })
    await page.waitForSelector('.pdf-page[data-page="1"] .textLayer span')
    expect(await page.locator('.pdf-toolbar').textContent()).toContain('de 4')
    const text = await page.locator('.pdf-page[data-page="1"] .textLayer').textContent()
    expect(text).toContain('Informe trimestral')
    await page.waitForSelector('.thumb[data-thumb="1"] canvas')
    await page.screenshot({ path: path.join(shots, '02-visor-pdf.png') })

    // Zoom y navegación
    await page.getByRole('button', { name: 'Acercar' }).click()
    await page.locator('.page-input').fill('3')
    await page.locator('.page-input').press('Enter')
    await hasText(page.locator('.thumb[aria-current="true"]'), '3')
  })

  it('avisa con claridad si el archivo está dañado', async () => {
    const broken = path.join(docs, 'roto.docx')
    await fs.writeFile(broken, 'esto no es un docx')
    await answerOpenDialog(app, [broken])
    await page.keyboard.press('Control+o')
    await hasText(page.locator('.toast-error'), 'no corresponde a su extensión')
  })

  it('detecta cuando otra aplicación modifica un archivo abierto', async () => {
    await page.locator('.tab', { hasText: 'Carta.docx' }).click()
    await new Promise((r) => setTimeout(r, 300))
    await fs.appendFile(path.join(docs, 'Carta.docx'), Buffer.from([0]))
    await hasText(page.locator('.notice[role="status"]'), 'ha cambiado fuera', 10000)
  })

  it('la búsqueda global encuentra archivos por nombre aproximado', async () => {
    await page.keyboard.press('Control+k')
    await page.locator('.palette-input input').fill('infrme')
    await hasText(page.locator('.palette-item').first(), 'Informe trimestral.pdf')
    await page.screenshot({ path: path.join(shots, '03-busqueda.png') })
    await page.keyboard.press('Escape')
    await hasCount(page.locator('.palette'), 0)
  })

  it('renombra desde el menú sin perder la pestaña', async () => {
    await page.locator('.tab-home').click()
    const row = page.locator('.file-row', { hasText: 'Ventas.xlsx' })
    await row.hover()
    await row.getByRole('button', { name: /Más acciones/ }).click()
    await page.getByRole('menuitem', { name: 'Renombrar…' }).click()
    await page.locator('.dialog .field').fill('Ventas 2026')
    await page.keyboard.press('Enter')
    await hasCount(page.locator('.tab', { hasText: 'Ventas 2026.xlsx' }), 1)
    await fs.access(path.join(docs, 'Ventas 2026.xlsx'))
    await page.screenshot({ path: path.join(shots, '04-inicio-recientes.png') })
  })

  it('cambia a tema oscuro y lo recuerda tras reiniciar, junto con los recientes', async () => {
    await page.keyboard.press('Control+,')
    await page.getByRole('button', { name: 'Oscuro' }).click()
    await hasTheme(page, 'dark')
    expect(await page.locator('.settings').textContent()).toContain('Astra Archives 0.1.0')
    await page.screenshot({ path: path.join(shots, '05-ajustes-oscuro.png') })
    await page.getByRole('button', { name: 'Listo' }).click()

    await app.close()
    ;({ app, page } = await launch())
    await hasTheme(page, 'dark')
    await hasCount(page.locator('.file-row'), 4)
    await page.screenshot({ path: path.join(shots, '06-inicio-oscuro.png') })

    // Reabrir desde recientes tras el reinicio.
    await page.locator('.file-row', { hasText: 'Propuesta.pptx' }).locator('.open-area').click()
    await page.waitForSelector('.tab[aria-selected="true"]:has-text("Propuesta.pptx")')
  })

  it('no permite leer archivos que el usuario no ha elegido', async () => {
    const secret = path.join(work, 'secreto.pdf')
    await samplePdf(secret, 1)
    const res = await page.evaluate((p) => (globalThis as any).astra.files.readBytes(p), secret)
    expect(res).toMatchObject({ ok: false, error: { code: 'access-denied' } })
  })
})
