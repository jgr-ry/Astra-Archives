import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ElectronApplication, Page } from 'playwright-core'
import { writeXlsx } from '@core/sheets/xlsx-write'
import { readXlsx } from '@core/sheets/xlsx-read'
import { esToEn } from '@core/sheets/formula/parser'
import { getCell, newWorkbook, setCellRaw } from '@core/sheets/model'
import { createSession, hasText, openFile, quit, shots, until, view } from './helpers'

/** Hojas: fórmulas con ayuda, validación, formato condicional, formato de celdas y libros grandes. */
describe('Hojas de cálculo: herramientas y rendimiento', () => {
  let session: Awaited<ReturnType<typeof createSession>>
  let app: ElectronApplication
  let page: Page
  let file: string

  const nameBox = () => page.getByRole('combobox', { name: 'Cuadro de nombres' })
  const bar = () => page.getByRole('textbox', { name: 'Barra de fórmulas' })
  const go = async (ref: string) => {
    for (let attempt = 0; ; attempt++) {
      await nameBox().click()
      await nameBox().fill(ref)
      await nameBox().press('Enter')
      try {
        await until(`celda ${ref}`, async () => (await nameBox().inputValue()) === ref.toUpperCase(), 3000)
        // El foco vuelve a la hoja en el siguiente fotograma: esperar antes de teclear.
        await until('foco en la hoja', () => page.evaluate(() => !!(globalThis as unknown as { document: { activeElement: { classList: { contains(c: string): boolean } } | null } }).document.activeElement?.classList.contains('sg-input')), 3000)
        return
      } catch (e) {
        if (attempt >= 2) {
          await page.screenshot({ path: path.join(shots, 'zz-fallo.png') })
          throw e
        }
      }
    }
  }

  beforeAll(async () => {
    session = await createSession('astra-sheets2-')
    file = path.join(session.docs, 'Notas.xlsx')
    const wb = newWorkbook()
    const sh = wb.sheets[0]!
    ;['Alumno', 'Nota'].forEach((t, c) => setCellRaw(sh, 0, c, { v: t }))
    const data: [string, number][] = [['Ana', 7.5], ['Luis', 4], ['Marta', 9], ['Pablo', 6.25], ['Sara', 3.5]]
    data.forEach(([n, v], i) => {
      setCellRaw(sh, i + 1, 0, { v: n })
      setCellRaw(sh, i + 1, 1, { v })
    })
    await fs.writeFile(file, await writeXlsx(wb))
    ;({ app, page } = await session.launch())
    await openFile(app, page, file)
    await view(page).locator('.sg-canvas').waitFor({ timeout: 20000 })
  })

  afterAll(async () => {
    await quit(app)
    await session.cleanup()
  })

  it('autosuma con Alt = y autocompletado de funciones', async () => {
    await go('B7')
    await page.keyboard.press('Alt+=')
    await page.keyboard.press('Enter')
    await go('B7')
    expect(await bar().inputValue()).toBe('=SUMA(B2:B6)')
    await go('C2')
    await page.keyboard.type('=PROM')
    await until('sugerencias', async () => (await view(page).locator('.sg-popup li').count()) > 0)
    expect(await view(page).locator('.sg-popup li').first().textContent()).toBe('PROMEDIO')
    await page.keyboard.press('Tab')
    await page.keyboard.type('B2:B6')
    await hasText(view(page).locator('.sg-hint'), 'PROMEDIO')
    await page.screenshot({ path: path.join(shots, 'hojas-autocompletar.png') })
    await page.keyboard.press('Enter')
    await go('C2')
    expect(await bar().inputValue()).toBe('=PROMEDIO(B2:B6)')
  })

  it('señala referencias con las flechas mientras se escribe una fórmula', async () => {
    // Antes la flecha confirmaba «=» como texto y lo tecleado después iba a la celda vecina.
    await go('C2')
    await page.keyboard.type('=')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.type('*2')
    await page.keyboard.press('Enter')
    await go('C2')
    expect(await bar().inputValue()).toBe('=B2*2')
    await go('D3')
    await page.keyboard.type('=SUMA(')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Enter')
    await go('D3')
    expect(await bar().inputValue()).toBe('=SUMA(B3:B5)')
    // Tras un número, la flecha sí confirma y se mueve.
    await go('E3')
    await page.keyboard.type('5')
    await page.keyboard.press('ArrowRight')
    await until('F3', async () => (await nameBox().inputValue()) === 'F3')
    for (const ref of ['C2', 'D3', 'E3']) {
      await go(ref)
      await page.keyboard.press('Delete')
    }
  })

  it('Tab e Intro vuelven a la columna inicial; Ctrl , no escribe la fecha en la celda', async () => {
    await go('H2')
    await page.keyboard.type('a')
    await page.keyboard.press('Tab')
    await page.keyboard.type('b')
    await page.keyboard.press('Tab')
    await page.keyboard.type('c')
    await page.keyboard.press('Enter')
    await until('vuelve a H3', async () => (await nameBox().inputValue()) === 'H3')
    await go('H2')
    await page.keyboard.press('Control+,')
    await page.getByRole('button', { name: 'Listo' }).click()
    await go('H3')
    await go('H2')
    expect(await bar().inputValue()).toBe('a')
    await go('H2:J2')
    await page.keyboard.press('Delete')
  })

  it('una fecha escrita ensancha la columna y HOY() se ve como fecha', async () => {
    await go('L2')
    await page.keyboard.type('31/12/2026')
    await page.keyboard.press('Enter')
    await page.keyboard.type('=HOY()')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Control+s')
    await hasText(page.locator('.toast-success'), 'Guardado', 15000)
    const wb = await readXlsx(new Uint8Array(await fs.readFile(file)))
    const sh = wb.sheets[0]!
    expect(sh.colWidths.get(11)).toBeGreaterThan(64)
    expect(getCell(sh, 2, 11)?.s?.fmt).toBe('dd/mm/yyyy')
    await go('L2:L3')
    await page.keyboard.press('Delete')
    // Que el aviso «Guardado» no confunda a la siguiente prueba que guarda.
    await until('sin aviso de guardado', async () => (await page.locator('.toast-success').count()) === 0, 20000)
  })

  it('validación de datos con lista: muestra el desplegable y rechaza valores no válidos', async () => {
    await go('C3:C6')
    await page.getByRole('button', { name: 'Validación de datos' }).click()
    await page.getByPlaceholder('Sí; No; Quizá   o   =$H$2:$H$20').fill('Aprobado; Suspenso')
    await page.getByRole('button', { name: 'Aceptar' }).click()
    await go('C3')
    await until('botón de la lista', async () => (await view(page).locator('.sg-dv-btn').count()) === 1)
    await page.keyboard.type('Quizá')
    await page.keyboard.press('Enter')
    await hasText(page.locator('.toast-error'), 'Valor no válido')
    await page.keyboard.press('Escape')
    await go('C3')
    await page.keyboard.type('Aprobado')
    await page.keyboard.press('Enter')
    await go('C3')
    expect(await bar().inputValue()).toBe('Aprobado')
  })

  it('formato condicional desde el menú', async () => {
    await go('B2:B6')
    await page.getByRole('button', { name: 'Formato condicional' }).click()
    await page.getByRole('menuitemradio', { name: 'Menor que…' }).click()
    await page.getByPlaceholder('100, 15/03/2026 o =B1').fill('5')
    await page.getByRole('button', { name: 'Aceptar' }).click()
    await page.screenshot({ path: path.join(shots, 'hojas-condicional.png') })
  })

  it('formato de celdas (Ctrl 1): moneda con decimales', async () => {
    await go('B2:B6')
    await page.keyboard.press('Control+1')
    await view(page).locator('.ss-format-cats').getByRole('option', { name: 'Moneda' }).click()
    await page.getByRole('spinbutton', { name: 'Posiciones decimales' }).fill('1')
    await page.getByRole('button', { name: 'Aceptar' }).click()
    await page.keyboard.press('Control+s')
    await hasText(page.locator('.toast-success'), 'Guardado', 15000)
    const wb = await readXlsx(new Uint8Array(await fs.readFile(file)))
    const sh = wb.sheets[0]!
    expect(getCell(sh, 1, 1)?.s?.fmt).toBe('#,##0.0 "€"')
    expect(sh.cf[0]?.rule).toMatchObject({ type: 'cellIs', op: 'lessThan', f1: '5' })
    expect(sh.validations[0]).toMatchObject({ type: 'list', f1: '"Aprobado,Suspenso"' })
    expect(getCell(sh, 6, 1)?.v).toBe(30.25)
  })

  it('ajustar texto hace crecer la fila automáticamente', async () => {
    const editorTop = async (ref: string) => {
      await go(ref)
      await page.keyboard.press('F2')
      const el = view(page).locator('.sg-input.is-editing')
      await el.waitFor()
      const top = await el.evaluate((n) => (n as unknown as { offsetTop: number }).offsetTop)
      await page.keyboard.press('Escape')
      return top
    }
    const before = await editorTop('F4')
    await go('F3')
    await page.keyboard.type('Un texto bastante largo que no cabe en una sola línea de la celda')
    await page.keyboard.press('Enter')
    await go('F3')
    await view(page).getByRole('button', { name: 'Ajustar texto' }).click()
    await until('la fila 3 crece', async () => (await editorTop('F4')) > before + 15)
  })

  it('«Pegar» del menú contextual pega el portapapeles como Ctrl V', async () => {
    await app.evaluate(({ clipboard }) => clipboard.writeText('Pegado\t42'))
    const box = (await view(page).locator('.sg').boundingBox())!
    await page.mouse.click(box.x + 60, box.y + 22 + 19 * 20 + 10, { button: 'right' })
    // El clic derecho elige la celda pulsada: se pega allí (la fila exacta depende de los altos).
    const target = await nameBox().inputValue()
    const row = Number(target.replace(/^[A-Z]+/, ''))
    expect(target).toMatch(/^A\d+$/)
    await page.getByRole('menuitem', { name: 'Pegar' }).click()
    await until(`pegado en ${target}`, async () => {
      await go(target)
      return (await bar().inputValue()) === 'Pegado'
    })
    await go(`B${row}`)
    expect(await bar().inputValue()).toBe('42')
  })

  it('un libro grande se abre y se recorre sin bloquear la interfaz', async () => {
    const big = path.join(session.docs, 'Grande.xlsx')
    const wb = newWorkbook()
    const sh = wb.sheets[0]!
    const rows = 40000
    for (let r = 0; r < rows; r++) {
      setCellRaw(sh, r, 0, { v: r + 1 })
      setCellRaw(sh, r, 1, { v: `Fila ${r + 1}` })
      setCellRaw(sh, r, 2, { v: (r * 7) % 100 })
      setCellRaw(sh, r, 3, { v: null, f: esToEn(`A${r + 1}*C${r + 1}`) })
    }
    setCellRaw(sh, rows, 3, { v: null, f: esToEn(`SUMA(D1:D${rows})`) })
    await fs.writeFile(big, await writeXlsx(wb))
    const t0 = Date.now()
    await openFile(app, page, big)
    await view(page).locator('.sg-canvas').waitFor({ timeout: 60000 })
    const openMs = Date.now() - t0
    await until('foco en la hoja', () => page.evaluate(() => !!(globalThis as unknown as { document: { activeElement: { classList: { contains(c: string): boolean } } | null } }).document.activeElement?.classList.contains('sg-input')), 5000)
    // Mientras tanto la interfaz responde (la página contesta a una evaluación en poco tiempo).
    const t1 = Date.now()
    await page.evaluate(() => 1)
    expect(Date.now() - t1).toBeLessThan(500)
    await page.keyboard.press('Control+End')
    await until('última celda', async () => (await nameBox().inputValue()) === `D${rows + 1}`, 10000)
    const sum = Array.from({ length: rows }, (_, r) => (r + 1) * ((r * 7) % 100)).reduce((a, b) => a + b, 0)
    await page.screenshot({ path: path.join(shots, 'hojas-grande.png') })
    expect(Number((await bar().inputValue()) === `=SUMA(D1:D${rows})`)).toBe(1)
    // Cambiar un valor recalcula el total.
    await go('C1')
    await page.keyboard.type('50')
    await page.keyboard.press('Enter')
    await go(`D${rows + 1}`)
    await page.keyboard.press('Control+s')
    await hasText(page.locator('.toast-success'), 'Grande.xlsx', 30000)
    const back = await readXlsx(new Uint8Array(await fs.readFile(big)))
    expect(getCell(back.sheets[0]!, rows, 3)?.v).toBe(sum + 50)
    console.log(`Libro de ${rows * 4} celdas abierto en ${openMs} ms`)
  }, 180000)
})
