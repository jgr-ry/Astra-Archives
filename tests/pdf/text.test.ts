import { describe, expect, it } from 'vitest'
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib'
import { comparePages, diffReport, documentCsv, documentText, findInItems, foldForSearch, pageTable, toCsv } from '../../src/core/pdf/text'
import { makeViewport, mergeLineRects, rectToQuad, uprightFrame } from '../../src/core/pdf/geometry'
import { textChunks } from '../../src/core/pdf/ops'
import { itemsOf, makePdf } from './helpers'

describe('Geometría', () => {
  it('coincide con el viewport de pdf.js en las cuatro rotaciones', async () => {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const src = await PDFDocument.create()
    src.addPage([600, 800]).setMediaBox(10, 20, 600, 800)
    const task = getDocument({ data: await src.save(), verbosity: 0 })
    const page = await (await task.promise).getPage(1)
    const view: [number, number, number, number] = [10, 20, 610, 820]
    for (const rotation of [0, 90, 180, 270]) {
      const ours = makeViewport(view, rotation, 1.5)
      const theirs = page.getViewport({ scale: 1.5, rotation })
      expect(ours.width).toBeCloseTo(theirs.width)
      expect(ours.height).toBeCloseTo(theirs.height)
      for (const p of [[10, 20], [300, 400], [610, 820]] as [number, number][]) {
        const a = ours.toView(p)
        const b = theirs.convertToViewportPoint(p[0], p[1])
        expect(a[0]).toBeCloseTo(b[0]!)
        expect(a[1]).toBeCloseTo(b[1]!)
        const back = ours.toPdf(a)
        expect(back[0]).toBeCloseTo(p[0])
        expect(back[1]).toBeCloseTo(p[1])
      }
    }
    await task.destroy()
  })

  it('el marco derecho apunta hacia la derecha y arriba visuales', () => {
    const rect: [number, number, number, number] = [100, 200, 300, 260]
    for (const rot of [0, 90, 180, 270]) {
      const vp = makeViewport([0, 0, 600, 800], rot, 1)
      const { matrix, width } = uprightFrame(rect, rot)
      const o = vp.toView([matrix[4], matrix[5]])
      const right = vp.toView([matrix[4] + matrix[0] * width, matrix[5] + matrix[1] * width])
      const up = vp.toView([matrix[4] + matrix[2] * 10, matrix[5] + matrix[3] * 10])
      expect(right[0]).toBeGreaterThan(o[0])
      expect(right[1]).toBeCloseTo(o[1])
      expect(up[1]).toBeLessThan(o[1])
      // El origen es la esquina inferior izquierda visual del rectángulo.
      const r = vp.rectToView(rect)
      expect(o[0]).toBeCloseTo(r[0])
      expect(o[1]).toBeCloseTo(r[3])
    }
  })

  it('el cuadrilátero sigue el orden visual de QuadPoints', () => {
    expect(rectToQuad([10, 20, 110, 40], 0)).toEqual([10, 40, 110, 40, 10, 20, 110, 20])
  })

  it('une los trozos de selección de una misma línea', () => {
    const merged = mergeLineRects([
      [10, 10, 50, 22],
      [52, 11, 90, 22],
      [10, 30, 60, 42]
    ])
    expect(merged).toEqual([
      [10, 10, 90, 22],
      [10, 30, 60, 42]
    ])
  })
})

describe('Texto y búsqueda', () => {
  it('busca sin distinguir mayúsculas ni tildes y localiza el fragmento', () => {
    expect(foldForSearch('Árbol Ñandú')).toBe('arbol nandu')
    const items = [
      { str: 'El informe de ', x: 0, y: 100, w: 80, h: 10 },
      { str: 'Gestión', x: 80, y: 100, w: 40, h: 10 },
      { str: 'gestion anual', x: 0, y: 80, w: 70, h: 10 }
    ]
    const m = findInItems(items, 'gestion')
    expect(m).toHaveLength(2)
    expect(m[0]!.parts).toEqual([{ item: 1, start: 0, end: 7 }])
    expect(m[1]!.parts).toEqual([{ item: 2, start: 0, end: 7 }])
    // Frase partida entre dos fragmentos.
    expect(findInItems(items, 'de gestión')[0]!.parts).toEqual([
      { item: 0, start: 11, end: 14 },
      { item: 1, start: 0, end: 7 }
    ])
    // Entre líneas distintas se busca como si hubiera un espacio.
    expect(findInItems(items, 'gestión gestion')).toHaveLength(1)
  })

  it('reconstruye el texto de un PDF real por líneas', async () => {
    const pages = await itemsOf(await makePdf(2))
    const txt = documentText(pages)
    expect(txt).toContain('--- Página 1 ---\nPagina 1 de prueba\nTexto normal de la pagina.')
    expect(txt).toContain('--- Página 2 ---')
  })
})

describe('Tablas (aproximadas)', () => {
  it('saca filas y columnas de una tabla alineada', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([595, 842])
    const font = await doc.embedFont(StandardFonts.Helvetica)
    const rows = [
      ['Producto', 'Unidades', 'Precio'],
      ['Manzanas', '12', '3,50'],
      ['Peras; verdes', '7', '2,10']
    ]
    rows.forEach((r, i) => r.forEach((cell, j) => page.drawText(cell, { x: 60 + j * 150, y: 700 - i * 20, size: 11, font })))
    const [items] = await textChunks(await doc.save())
    expect(pageTable(items!)).toEqual(rows)
    const csv = documentCsv([items!])
    expect(csv.startsWith('﻿Página 1\r\nProducto;Unidades;Precio\r\n')).toBe(true)
    expect(csv).toContain('"Peras; verdes";7;"2,10"')
  })

  it('escapa comillas y separadores', () => {
    expect(toCsv([['a"b', ' x', 'c;d']])).toBe('"a""b";" x";"c;d"\r\n')
  })
})

describe('Comparar', () => {
  it('marca palabras añadidas y quitadas por página, y páginas sobrantes', () => {
    const d = comparePages(['El precio es 100 euros', 'Igual'], ['El precio es 120 euros', 'Igual', 'Anexo'])
    expect(d[0]!.changes).toBe(2)
    expect(d[0]!.parts.filter((p) => p.type === 'removed').map((p) => p.text)).toEqual(['100'])
    expect(d[0]!.parts.filter((p) => p.type === 'added').map((p) => p.text)).toEqual(['120'])
    expect(d[1]!.changes).toBe(0)
    expect(d[2]).toMatchObject({ only: 'b' })
    const report = diffReport(d, 'v1.pdf', 'v2.pdf')
    expect(report).toContain('Página 1: 2 cambios')
    expect(report).toContain('- 100')
    expect(report).toContain('+ 120')
    expect(report).toContain('Página 2: sin cambios.')
    expect(report).toContain('Página 3: solo existe en B.')
  })
})
