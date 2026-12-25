import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import path from 'node:path'
import { _electron as electron, type ElectronApplication } from 'playwright-core'
import { createSession, quit, root, samplePdf } from './helpers'

/** Al abrir varios archivos a la vez desde el Explorador, Windows lanza un proceso por archivo. */
describe('Abrir varios archivos mientras la aplicación arranca', () => {
  let session: Awaited<ReturnType<typeof createSession>>
  let app: ElectronApplication | undefined

  beforeAll(async () => {
    session = await createSession('astra-inicio-')
  })
  afterAll(async () => {
    await quit(app)
    await session.cleanup()
  })

  it('los que llegan antes de que la interfaz esté lista también se abren', async () => {
    const [uno, dos] = ['Uno.pdf', 'Dos.pdf'].map((n) => path.join(session.docs, n)) as [string, string]
    await samplePdf(uno, 1)
    await samplePdf(dos, 1)
    app = await electron.launch({
      args: [root, '--no-sandbox', uno],
      env: { ...process.env, ASTRA_USER_DATA: session.userData, ELECTRON_RENDERER_URL: '' },
      cwd: root
    })
    await app.evaluate(({ app: a }, file) => void a.emit('second-instance', {}, ['electron', '.', file]), dos)
    const page = await app.firstWindow()
    await page.waitForSelector('.tab:has-text("Uno.pdf")')
    await page.waitForSelector('.tab:has-text("Dos.pdf")', { timeout: 5000 })
    expect(await page.locator('.tab:has-text(".pdf")').count()).toBe(2)
  })
})
