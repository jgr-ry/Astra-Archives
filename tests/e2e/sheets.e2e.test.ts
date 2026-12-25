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
import { answerSaveDialog, createSession, hasText, openFile, quit, shots, until, view } from './helpers'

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
        if (attempt >= 2) throw e
      }
    }
  }
  const saved = async () => readXlsx(new Uint8Array(await fs.readFile(file)))

  beforeAll(async () => {
    session = await createSession('astra-sheets-')
    file = path.join(session.docs, 'Ventas.xlsx')
    await sampleBook(file)
    ;({ app, page } = await session.launch())
    await openFile(app, page, file)
    await view(page).locator('.sg-canvas').waitFor({ timeout: 20000 })
  })

  afterAll(async () => {
    await quit(app)
    await session.cleanup()
  })

  it('abre un XLSX con formato, fórmulas y gráfico', async () => {
    await until('gráfico', async () => (await view(page).locator('.sg-chart').count()) === 1)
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
    await hasText(view(page).locator('[data-testid="ss-sum"]'), 'Suma')
    const text = (await view(page).locator('[data-testid="ss-sum"]').textContent()) ?? ''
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

  it('copiar y pegar con el portapapeles', async () => {
    await go('A3')
    await page.keyboard.press('Control+c')
    await go('A20')
    await page.keyboard.press('Control+v')
    await go('A20')
    expect(await bar().inputValue()).toBe('Febrero')
    await page.keyboard.press('Escape')
  })

  it('ordena con la barra de herramientas', async () => {
    await go('A1:D7')
    await page.getByRole('button', { name: 'Ordenar de Z a A' }).click()
    await go('A2')
    expect(await bar().inputValue()).toBe('Mayo')
    await go('D2')
    expect(await bar().inputValue()).toBe('=B2-C2')
  })

  it('inserta una fila desde el menú de la cabecera y ajusta las fórmulas', async () => {
    await go('A2')
    const box = (await view(page).locator('.sg').boundingBox())!
    await page.mouse.click(box.x + 12, box.y + 22 + 2 * 20 + 10, { button: 'right' })
    await page.getByRole('menuitem', { name: 'Insertar fila encima' }).click()
    await go('B9')
    expect(await bar().inputValue()).toBe('=SUMA(B2:B8)')
  })

  it('filtra con el botón del encabezado', async () => {
    await go('A1:E9')
    await page.keyboard.press('Control+Shift+L')
    const box = (await view(page).locator('.sg').boundingBox())!
    await page.mouse.click(box.x + 40 + 110 - 10, box.y + 22 + 10)
    await view(page).locator('.ss-filter').waitFor()
    await view(page).locator('.ss-filter-check', { hasText: 'Marzo' }).locator('input').uncheck()
    await page.getByRole('button', { name: 'Aceptar' }).click()
    await go('A1')
    await hasText(view(page).locator('.sb'), 'Filtro: 1 filas ocultas')
    await page.screenshot({ path: path.join(shots, 'hojas-filtro.png') })
    await page.keyboard.press('Control+Shift+L')
    await hasText(view(page).locator('.sb'), 'Listo')
  })

  it('inserta un gráfico a partir de la selección', async () => {
    await go('A1:B7')
    await page.getByRole('button', { name: 'Insertar gráfico' }).click()
    await page.getByRole('menuitemradio', { name: 'Líneas' }).click()
    await until('segundo gráfico', async () => (await view(page).locator('.sg-chart').count()) === 2)
  })

  it('añade y renombra hojas', async () => {
    await page.getByRole('button', { name: 'Nueva hoja' }).click()
    await until('hoja nueva', async () => (await page.getByRole('tab', { name: 'Hoja2' }).count()) === 1)
    await page.getByRole('tab', { name: 'Hoja2' }).dblclick()
    await page.getByRole('textbox', { name: 'Nombre de la hoja' }).fill('Resumen')
    await page.keyboard.press('Enter')
    await until('renombrada', async () => (await page.getByRole('tab', { name: 'Resumen' }).count()) === 1)
    await go('A1')
    await page.keyboard.type('=SUMA(Ventas!B2:B8)')
    await page.keyboard.press('Enter')
    await go('A1')
    expect(await bar().inputValue()).toBe('=SUMA(Ventas!B2:B8)')
    await page.screenshot({ path: path.join(shots, 'hojas-varias.png') })
    await page.keyboard.press('Control+s')
    await hasText(page.locator('.toast-success'), 'Guardado', 15000)
    const wb = await saved()
    expect(wb.sheets.map((x) => x.name)).toEqual(['Ventas', 'Resumen'])
    expect(getCell(wb.sheets[1]!, 0, 0)?.v).toBe(10750)
    expect(wb.sheets[0]!.charts.length).toBe(2)
  })

  it('crea un libro desde una plantilla del inicio', async () => {
    const target = path.join(session.docs, 'Mi presupuesto.xlsx')
    await answerSaveDialog(app, target)
    await page.getByRole('button', { name: 'Inicio', exact: true }).first().click()
    await page.locator('.template-card', { hasText: 'Presupuesto mensual' }).click()
    await page.waitForSelector('.tab[aria-selected="true"]:has-text("Mi presupuesto.xlsx")', { timeout: 20000 })
    await view(page).locator('.sg-canvas').waitFor({ timeout: 20000 })
    await go('C20')
    expect(await bar().inputValue()).toBe('=C8-C18')
    await page.screenshot({ path: path.join(shots, 'hojas-plantilla.png') })
  })

  it('crea una presentación desde una plantilla del inicio', async () => {
    const target = path.join(session.docs, 'Mi formación.pptx')
    await answerSaveDialog(app, target)
    await page.getByRole('button', { name: 'Inicio', exact: true }).first().click()
    await page.locator('.template-card', { hasText: 'Sesión de formación' }).click()
    await page.waitForSelector('.tab[aria-selected="true"]:has-text("Mi formación.pptx")', { timeout: 20000 })
    await view(page).locator('[data-testid="slide-canvas"] .sl').waitFor({ timeout: 20000 })
    expect(await view(page).locator('.sx-thumb').count()).toBeGreaterThan(3)
  })

  it('abre un CSV y lo guarda conservando el separador', async () => {
    const csv = path.join(session.docs, 'datos.csv')
    await fs.writeFile(csv, 'Producto;Precio\r\nManzanas;1,25\r\nPeras;2,10\r\n')
    await openFile(app, page, csv)
    await view(page).locator('.sg-canvas').waitFor({ timeout: 20000 })
    await go('B4')
    await page.keyboard.type('3,5')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Control+s')
    await hasText(page.locator('.toast-success'), 'Guardado «datos.csv»', 15000)
    expect(await fs.readFile(csv, 'utf8')).toBe('Producto;Precio\r\nManzanas;1,25\r\nPeras;2,10\r\n;3,5\r\n')
  })
})
