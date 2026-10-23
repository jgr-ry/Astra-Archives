import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ElectronApplication, Page } from 'playwright-core'
import { PDFDocument } from '@cantoo/pdf-lib'
import { writeXlsx } from '@core/sheets/xlsx-write'
import { readXlsx } from '@core/sheets/xlsx-read'
import { Engine } from '@core/sheets/engine'
import { esToEn } from '@core/sheets/formula/parser'
import { getCell, intern, newWorkbook, setCellRaw } from '@core/sheets/model'
import { isError } from '@core/sheets/values'
import { answerSaveDialog, createSession, hasText, openFile, quit, shots, until } from './helpers'

async function sampleBook(file: string) {
  const wb = newWorkbook()
  const sh = wb.sheets[0]!
  sh.name = 'Ventas'
  const head = intern({ font: { b: true, color: '#ffffff' }, fill: '#4472c4', h: 'center' })
  ;['Mes', 'Ingresos', 'Gastos', 'Beneficio'].forEach((t, c) => setCellRaw(sh, 0, c, { v: t, s: head }))
  const months = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio']
  const euro = intern({ fmt: '#,##0.00 "€"' })
  months.forEach((m, i) => {
    setCellRaw(sh, i + 1, 0, { v: m })
    setCellRaw(sh, i + 1, 1, { v: 1000 + i * 250, s: euro })
    setCellRaw(sh, i + 1, 2, { v: 800 + i * 90, s: euro })
    setCellRaw(sh, i + 1, 3, { v: null, f: esToEn(`B${i + 2}-C${i + 2}`), s: euro })
  })
  setCellRaw(sh, 7, 0, { v: 'Total', s: intern({ font: { b: true } }) })
  setCellRaw(sh, 7, 1, { v: null, f: esToEn('SUMA(B2:B7)'), s: intern({ fmt: '#,##0.00 "€"', font: { b: true }, border: { t: { style: 'thin' } } }) })
  sh.colWidths.set(0, 110)
  sh.colWidths.set(1, 110)
  sh.colWidths.set(2, 110)
  sh.colWidths.set(3, 110)
  sh.cf.push({ id: 'a', ranges: [{ r1: 1, c1: 3, r2: 6, c2: 3 }], rule: { type: 'dataBar', color: '#63be7b', min: { type: 'min' }, max: { type: 'max' } } })
  sh.charts.push({ id: 'c1', type: 'column', title: 'Ingresos y gastos', series: [{ nameRef: 'Ventas!$B$1', cat: 'Ventas!$A$2:$A$7', val: 'Ventas!$B$2:$B$7' }, { nameRef: 'Ventas!$C$1', cat: 'Ventas!$A$2:$A$7', val: 'Ventas!$C$2:$C$7' }], legend: 'b', anchor: { r: 1, c: 5, dx: 0, dy: 0, w: 420, h: 250 }, gridlines: true })
  sh.freeze = { rows: 1, cols: 0 }
  new Engine(wb).fullSync()
  await fs.writeFile(file, await writeXlsx(wb))
}

describe('Hojas de cálculo', () => {
  let session: Awaited<ReturnType<typeof createSession>>
  let app: ElectronApplication
  let page: Page
  let file: string

  const nameBox = () => page.getByRole('combobox', { name: 'Cuadro de nombres' })
  const bar = () => page.getByRole('textbox', { name: 'Barra de fórmulas' })
  const go = async (ref: string) => {
    await nameBox().fill(ref)
    await nameBox().press('Enter')
    await until(`celda ${ref}`, async () => (await nameBox().inputValue()) === ref.toUpperCase())
  }
  const saved = async () => readXlsx(new Uint8Array(await fs.readFile(file)))

  beforeAll(async () => {
    session = await createSession('astra-sheets-')
    file = path.join(session.docs, 'Ventas.xlsx')
    await sampleBook(file)
    ;({ app, page } = await session.launch())
    await openFile(app, page, file)
    await page.waitForSelector('.sg-canvas', { timeout: 20000 })
  })

  afterAll(async () => {
    await quit(app)
    await session.cleanup()
  })

  it('abre un XLSX con formato, fórmulas y gráfico', async () => {
    await until('gráfico', async () => (await page.locator('.sg-chart').count()) === 1)
    await go('B8')
    expect(await bar().inputValue()).toBe('=SUMA(B2:B7)')
    await page.screenshot({ path: path.join(shots, 'hojas-abierto.png') })
  })

  it('escribe números y fórmulas en español y recalcula', async () => {
    await go('B2')
    await page.keyboard.type('2000')
    await page.keyboard.press('Enter')
    await go('E2')
    await page.keyboard.type('=SI(D2>500;"Bien";"Revisar")')
    await page.keyboard.press('Enter')
    await go('E2')
    expect(await bar().inputValue()).toBe('=SI(D2>500;"Bien";"Revisar")')
    await page.screenshot({ path: path.join(shots, 'hojas-formula.png') })
  })

  it('selección muestra la suma en la barra de estado', async () => {
    await go('B2:B7')
    await hasText(page.locator('[data-testid="ss-sum"]'), 'Suma')
    const text = (await page.locator('[data-testid="ss-sum"]').textContent()) ?? ''
    expect(text).toContain('10.750')
  })

  it('deshacer y rehacer', async () => {
    await go('A10')
    await page.keyboard.type('Nota temporal')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Control+z')
    await go('A10')
    expect(await bar().inputValue()).toBe('')
    await page.keyboard.press('Control+y')
    await go('A10')
    expect(await bar().inputValue()).toBe('Nota temporal')
  })

  it('Ctrl S guarda un XLSX válido con los cambios', async () => {
    await page.keyboard.press('Control+s')
    await hasText(page.locator('.toast-success'), 'Guardado', 15000)
    const wb = await saved()
    const sh = wb.sheets[0]!
    expect(getCell(sh, 1, 1)?.v).toBe(2000)
    expect(getCell(sh, 7, 1)?.v).toBe(10750)
    expect(getCell(sh, 1, 4)?.v).toBe('Bien')
    expect(getCell(sh, 1, 4)?.f).toBe('IF(D2>500,"Bien","Revisar")')
    expect(sh.charts.length).toBe(1)
    expect(sh.cf.length).toBe(1)
    expect(sh.freeze.rows).toBe(1)
    const e = getCell(sh, 9, 0)?.v
    expect(isError(e)).toBe(false)
  })

  it('exporta a PDF', async () => {
    const target = path.join(session.docs, 'Ventas.pdf')
    await answerSaveDialog(app, target)
    await page.getByRole('button', { name: 'Más opciones de archivo' }).click()
    await page.getByRole('menuitem', { name: 'Exportar a PDF…' }).click()
    await hasText(page.locator('.toast-success'), 'Ventas.pdf', 20000)
    const pdf = await PDFDocument.load(await fs.readFile(target))
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(1)
    await fs.copyFile(target, path.join(shots, 'hojas-exportado.pdf'))
  })
})
