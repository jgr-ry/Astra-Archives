import { _electron as electron, type ElectronApplication, type Locator, type Page } from 'playwright-core'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib'

/**
 * Utilidades compartidas por las pruebas de extremo a extremo. Arrancan la aplicación real
 * (compilada con `npm run build`) con una carpeta de datos aislada, y sustituyen los diálogos
 * nativos de Windows por respuestas fijas, porque una prueba automática no puede pulsar en ellos.
 */

export const root = path.resolve(__dirname, '../..')
export const shots = path.join(root, 'tests', 'e2e', 'capturas')

/** Espera hasta que la condición se cumpla (los cambios de la interfaz no son instantáneos). */
export async function until(what: string, fn: () => Promise<boolean>, timeout = process.env.CI ? 25000 : 8000) {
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
export const hasCount = (l: Locator, n: number, timeout?: number) =>
  until(`${n} elementos`, async () => (await l.count()) === n, timeout)
export const hasText = (l: Locator, t: string, timeout?: number) =>
  until(`texto «${t}»`, async () => ((await l.first().textContent()) ?? '').includes(t), timeout)
export const hasTheme = (p: Page, t: string) =>
  until(`tema ${t}`, async () => (await p.locator('html').getAttribute('data-theme')) === t)

/**
 * La vista del archivo activo. Las demás pestañas abiertas siguen montadas (ocultas), así que los
 * selectores de clase de los editores deben limitarse a la vista visible.
 */
export const view = (p: Page) => p.locator('.doc-view:not([aria-hidden])')

/** Carpeta temporal con datos de la aplicación aislados y una carpeta «Documentos». */
export async function createSession(prefix = 'astra-e2e-') {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  const userData = path.join(work, 'datos')
  const docs = path.join(work, 'Documentos')
  await fs.mkdir(docs, { recursive: true })
  await fs.mkdir(shots, { recursive: true })
  return {
    work,
    userData,
    docs,
    async launch(extraArgs: string[] = []): Promise<{ app: ElectronApplication; page: Page }> {
      const app = await electron.launch({
        args: [root, '--no-sandbox', ...extraArgs],
        env: { ...process.env, ASTRA_USER_DATA: userData, ELECTRON_RENDERER_URL: '' },
        cwd: root
      })
      const page = await app.firstWindow()
      // Cualquier excepción no capturada de la interfaz queda en la salida de la prueba y en
      // tests/e2e/capturas/errores-interfaz.txt, aunque la prueba pase.
      page.on('pageerror', (e) => {
        const line = `[${new Date().toISOString()}] ${e.message}\n${e.stack ?? ''}\n`
        console.error(`Error en la interfaz: ${e.message}`)
        void fs.appendFile(path.join(shots, 'errores-interfaz.txt'), line).catch(() => undefined)
      })
      // ASTRA_E2E_FRENO=6 imita un equipo seis veces más lento (como los de GitHub).
      const slow = Number(process.env['ASTRA_E2E_FRENO'] ?? 0)
      if (slow > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: slow })
      await page.setViewportSize({ width: 1360, height: 860 })
      await page.waitForSelector('.shell')
      return { app, page }
    },
    async cleanup() {
      await fs.rm(work, { recursive: true, force: true })
    }
  }
}

/** Cierra la aplicación sin preguntar por cambios sin guardar. */
export async function quit(app: ElectronApplication | undefined) {
  if (!app) return
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => undefined)
  await app.close().catch(() => undefined)
}

/** El siguiente diálogo «Guardar como» devolverá esta ruta. */
export async function answerSaveDialog(app: ElectronApplication, filePath: string) {
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as typeof dialog.showSaveDialog
  }, filePath)
}

/** Los siguientes diálogos «Abrir» (archivos o carpetas) devolverán estas rutas. */
export async function answerOpenDialog(app: ElectronApplication, filePaths: string[]) {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: p })) as typeof dialog.showOpenDialog
  }, filePaths)
}

/** Abre un archivo existente como lo haría el usuario con Ctrl O. */
export async function openFile(app: ElectronApplication, page: Page, filePath: string) {
  await answerOpenDialog(app, [filePath])
  await page.keyboard.press('Control+o')
  await page.waitForSelector(`.tab[aria-selected="true"]:has-text("${path.basename(filePath)}")`)
}

/** PDF de prueba con texto real seleccionable. */
export async function samplePdf(file: string, pages: number) {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  for (let i = 1; i <= pages; i++) {
    const page = pdf.addPage([595, 842])
    page.drawText(`Informe trimestral - pagina ${i}`, { x: 56, y: 770, size: 22, font: bold })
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
