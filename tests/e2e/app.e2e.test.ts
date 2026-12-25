import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { promises as fs, readFileSync } from 'node:fs'
import path from 'node:path'
import type { ElectronApplication, Page } from 'playwright-core'
import {
  answerOpenDialog,
  answerSaveDialog,
  createSession,
  hasCount,
  hasText,
  hasTheme,
  quit,
  root,
  samplePdf,
  shots,
  until,
  view
} from './helpers'

const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string }

let work: string
let docs: string
let session: Awaited<ReturnType<typeof createSession>>
const launch = () => session.launch()

describe('Astra Archives (aplicación completa)', () => {
  let app: ElectronApplication
  let page: Page

  beforeAll(async () => {
    session = await createSession()
    work = session.work
    docs = session.docs
    ;({ app, page } = await launch())
  })

  afterAll(async () => {
    await quit(app)
    await session.cleanup()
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
    await hasText(view(page).locator('.doc-bar'), 'Carta.docx')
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
    await hasText(view(page).locator('.doc-bar'), 'Propuesta.pptx')
    await hasCount(page.locator('.tab:not(.tab-home)'), 3)
  })

  it('abre un PDF de varias páginas y lo pinta con su capa de texto', async () => {
    const pdfPath = path.join(docs, 'Informe trimestral.pdf')
    await samplePdf(pdfPath, 4)
    await answerOpenDialog(app, [pdfPath])
    await page.keyboard.press('Control+o')
    await view(page).locator('.pdf-page[data-page="1"] canvas').waitFor({ timeout: 20000 })
    await view(page).locator('.pdf-page[data-page="1"] .textLayer span').first().waitFor()
    expect(await view(page).locator('.pdf-toolbar').textContent()).toContain('de 4')
    const text = await view(page).locator('.pdf-page[data-page="1"] .textLayer').textContent()
    expect(text).toContain('Informe trimestral')
    await view(page).locator('.thumb[data-thumb="1"] canvas').waitFor()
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
    await hasText(view(page).locator('.doc-banner'), 'ha cambiado fuera', 10000)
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
    await page.getByRole('button', { name: 'Oscuro', exact: true }).click()
    await hasTheme(page, 'dark')
    expect(await page.locator('.settings').textContent()).toContain(`Astra Archives ${version}`)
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

  it('la barra lateral se oculta y se vuelve a mostrar, y lo recuerda', async () => {
    await page.getByRole('button', { name: 'Ocultar la barra lateral' }).click()
    await hasCount(page.locator('.sidebar'), 0)
    await page.reload()
    await page.waitForSelector('.shell')
    await hasCount(page.locator('.sidebar'), 0)
    await page.getByRole('button', { name: 'Mostrar la barra lateral' }).click()
    await hasCount(page.locator('.sidebar'), 1)
  })

  it('copiar al portapapeles y la pantalla completa funcionan; leer el portapapeles no', async () => {
    const res = await page.evaluate(async () => {
      const g = globalThis as any
      const out: string[] = []
      try {
        await g.navigator.clipboard.writeText('copiado desde Astra')
        out.push('escribir:sí')
      } catch {
        out.push('escribir:no')
      }
      try {
        await g.navigator.clipboard.readText()
        out.push('leer:sí')
      } catch {
        out.push('leer:no')
      }
      try {
        await g.document.documentElement.requestFullscreen()
        out.push(`completa:${!!g.document.fullscreenElement}`)
        await g.document.exitFullscreen()
      } catch {
        out.push('completa:no')
      }
      return out.join(' ')
    })
    expect(res).toBe('escribir:sí leer:no completa:true')
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe('copiado desde Astra')
  })

  it('Ctrl Tab cambia de pestaña también desde una hoja de cálculo y Ctrl Mayús T reabre la cerrada', async () => {
    for (const name of ['Propuesta.pptx', 'Ventas 2026.xlsx']) {
      await page.locator('.tab-home').click()
      await page.locator('.file-row', { hasText: name }).locator('.open-area').click()
      await page.waitForSelector(`.tab[aria-selected="true"]:has-text("${name}")`)
    }
    // La hoja toma el foco al abrirse (un campo de texto oculto recibe lo que se escribe).
    await until('foco en la hoja', () =>
      page.evaluate(() => !!(globalThis as any).document.activeElement?.classList.contains('sg-input')), 20000)
    await page.keyboard.press('Control+Tab')
    await page.waitForSelector('.tab-home[aria-selected="true"]')
    await page.keyboard.press('Control+Tab')
    await page.waitForSelector('.tab[aria-selected="true"]:has-text("Propuesta.pptx")')
    await page.keyboard.press('Control+w')
    await hasCount(page.locator('.tab', { hasText: 'Propuesta.pptx' }), 0)
    await page.keyboard.press('Control+Shift+T')
    await page.waitForSelector('.tab[aria-selected="true"]:has-text("Propuesta.pptx")')
  })

  it('mover a la papelera un archivo abierto avisa de que se cerrará', async () => {
    await page.locator('.tab-home').click()
    const row = page.locator('.file-row', { hasText: 'Propuesta.pptx' })
    await row.hover()
    await row.getByRole('button', { name: /Más acciones/ }).click()
    await page.getByRole('menuitem', { name: /papelera/ }).click()
    await hasText(page.locator('.dialog'), 'Está abierto')
    await page.getByRole('button', { name: 'Cancelar' }).click()
  })

  it('si un reciente ya no existe, el aviso permite quitarlo de la lista', async () => {
    const gone = path.join(docs, 'Borrado.pdf')
    await samplePdf(gone, 1)
    await answerOpenDialog(app, [gone])
    await page.keyboard.press('Control+o')
    await page.waitForSelector('.tab[aria-selected="true"]:has-text("Borrado.pdf")')
    await page.keyboard.press('Control+w')
    await fs.rm(gone)
    await page.locator('.tab-home').click()
    await page.locator('.file-row', { hasText: 'Borrado.pdf' }).locator('.open-area').click()
    await page.locator('.toast-error').getByRole('button', { name: 'Quitar de recientes' }).click()
    await hasCount(page.locator('.file-row', { hasText: 'Borrado.pdf' }), 0)
  })
})
