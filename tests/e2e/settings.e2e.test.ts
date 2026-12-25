import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ElectronApplication, Page } from 'playwright-core'
import { createSession, quit, until } from './helpers'

describe('Ajustes, diagnóstico y actualizaciones', () => {
  let session: Awaited<ReturnType<typeof createSession>>
  let app: ElectronApplication
  let page: Page

  beforeAll(async () => {
    session = await createSession('astra-settings-')
    ;({ app, page } = await session.launch())
  })
  afterAll(async () => {
    await quit(app)
    await session.cleanup()
  })

  it('cambia la frecuencia de las copias y las versiones, y lo guarda', async () => {
    await page.keyboard.press('Control+,')
    await page.getByLabel('Frecuencia de las copias de recuperación').selectOption('60')
    await page.getByLabel('Número de versiones anteriores que se conservan').selectOption('20')
    await until('ajustes guardados', async () => {
      const raw = await fs.readFile(path.join(session.userData, 'ajustes.json'), 'utf8').catch(() => '{}')
      const s = JSON.parse(raw)
      return s.autosaveSeconds === 60 && s.versionsToKeep === 20
    })
  })

  it('las actualizaciones vienen activadas, se pueden desactivar y se pueden buscar a mano', async () => {
    const look = page.getByLabel('Buscar actualizaciones')
    const alone = page.getByLabel('Instalar solas')
    expect([await look.isChecked(), await alone.isChecked()]).toEqual([true, true])
    // El ajuste se guarda antes de cambiar la casilla: `check()` exige que cambie al instante.
    await look.click()
    await until('sin buscar, tampoco se instalan solas', async () => (await alone.isDisabled()) && !(await alone.isChecked()))
    await look.click()
    await until('vuelven como estaban', () => alone.isChecked())
    if (process.env['ASTRA_CAPTURA']) await page.screenshot({ path: process.env['ASTRA_CAPTURA'] })
    await page.getByRole('button', { name: 'Buscar ahora' }).click()
    await until('resultado de la búsqueda', async () => (await page.locator('.settings-result').count()) === 1, 20000)
    await page.getByRole('button', { name: 'Listo' }).click()
  })

  it('los errores de la interfaz quedan en el registro local', async () => {
    await page.evaluate(() => {
      setTimeout(() => {
        throw new Error('error-de-prueba-registro')
      })
    })
    await until('error en el registro', async () => {
      const text = await fs.readFile(path.join(session.userData, 'registros', 'astra.log'), 'utf8').catch(() => '')
      return text.includes('error-de-prueba-registro')
    })
  })
})
