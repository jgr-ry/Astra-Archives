import { describe, expect, it } from 'vitest'
import { SIZE_16_9, SIZE_4_3, bodyText, emptyPresentation, para, type Paragraph, type ShapeElement, type TableElement } from '@core/slides/model'
import { THEMES, newSlide } from '@core/slides/themes'
import { applyLayout, copyElements, deleteCol, deleteRow, formatElementParagraphs, formatElementText, insertCol, insertRow, newShape, newTable, newTextBox, parseChartNumber, rescaleSlide, scaleTable, unmergeAll } from '@core/slides/edit'
import { docToParagraphs, paragraphsToDoc } from '@core/slides/richtext'

describe('Edición: formato de elementos completos', () => {
  it('aplica formato de carácter a todos los runs y a los valores por defecto', () => {
    const box = newTextBox(0, 0, 100, 'Hola')
    box.text!.paragraphs.push({ runs: [{ text: 'Adiós', color: 'accent1' }] })
    const out = formatElementText(box, { bold: true, size: 30 }) as ShapeElement
    expect(out.text!.defaults).toMatchObject({ bold: true, size: 30 })
    expect(out.text!.paragraphs.flatMap((p) => p.runs)).toEqual([
      { text: 'Hola', bold: true, size: 30 },
      { text: 'Adiós', color: 'accent1', bold: true, size: 30 }
    ])
    // Quitar un valor (color automático).
    const plain = formatElementText(out, { color: undefined }) as ShapeElement
    expect(plain.text!.paragraphs[1]!.runs[0]!.color).toBeUndefined()
    expect(box.text!.defaults?.bold).toBeUndefined()
  })

  it('aplica formato de párrafo a las celdas de una tabla', () => {
    const t = newTable(2, 2, 0, 0, 200)
    const out = formatElementParagraphs(t, { align: 'center' }) as TableElement
    expect(out.rows.flatMap((r) => r.cells.map((c) => c.paragraphs[0]!.align))).toEqual(['center', 'center', 'center', 'center'])
  })

  it('las líneas nuevas no tienen relleno ni texto', () => {
    const l = newShape('line', 0, 0, 100, 50)
    expect(l).toMatchObject({ h: 0, fill: { type: 'none' }, line: { type: 'solid' } })
    expect(l.text).toBeUndefined()
  })

  it('copia elementos con id y grupos nuevos', () => {
    const a = { ...newShape('rect', 0, 0, 10, 10), groupId: 'g1' }
    const b = { ...newShape('ellipse', 20, 0, 10, 10), groupId: 'g1' }
    const [ca, cb] = copyElements([a, b], 5, 5)
    expect(ca!.id).not.toBe(a.id)
    expect(ca!.x).toBe(5)
    expect(ca!.groupId).toBe(cb!.groupId)
    expect(ca!.groupId).not.toBe('g1')
  })
})

describe('Edición: tablas', () => {
  const t = newTable(2, 3, 0, 0, 300)
  it('inserta y elimina filas y columnas manteniendo el ancho', () => {
    const r = insertRow(t, 1)
    expect(r.rows).toHaveLength(3)
    expect(r.h).toBe(t.h + t.rows[0]!.h)
    const c = insertCol(t, 0)
    expect(c.cols).toHaveLength(4)
    expect(c.cols.reduce((a, b) => a + b, 0)).toBeCloseTo(300, 5)
    expect(c.rows.every((row) => row.cells.length === 4)).toBe(true)
    expect(deleteCol(t, 0)!.cols.reduce((a, b) => a + b, 0)).toBeCloseTo(300, 5)
    expect(deleteRow(t, 0)!.rows).toHaveLength(1)
    expect(deleteRow(deleteRow(t, 0)!, 0)).toBeNull()
  })
  it('la fila nueva bajo el encabezado copia el formato del cuerpo', () => {
    const r = insertRow(t, 1)
    expect(r.rows[1]!.cells[0]!.paragraphs[0]!.endRun).toEqual(t.rows[1]!.cells[0]!.paragraphs[0]!.endRun)
  })
  it('separa las celdas combinadas antes de cambiar la estructura', () => {
    const m: TableElement = { ...t, rows: [{ ...t.rows[0]!, cells: [{ ...t.rows[0]!.cells[0]!, colSpan: 2 }, { paragraphs: [para('x')], merged: true }, t.rows[0]!.cells[2]!] }, t.rows[1]!] }
    const u = unmergeAll(m)
    expect(u.rows[0]!.cells[0]!.colSpan).toBeUndefined()
    expect(u.rows[0]!.cells[1]!.merged).toBeUndefined()
    expect(bodyText(u.rows[0]!.cells[1]!)).toBe('')
  })
  it('escala columnas y filas en proporción', () => {
    const s = scaleTable(t, 600, t.h * 2)
    expect(s.cols).toEqual([200, 200, 200])
    expect(s.rows[0]!.h).toBeCloseTo(t.rows[0]!.h * 2)
  })
})

describe('Edición: diapositivas de otro tamaño', () => {
  it('una diapositiva 16:9 pegada en una 4:3 cabe entera, centrada y sin deformarse', () => {
    // Regresión: al pegar diapositivas entre presentaciones de distinto tamaño, lo que quedaba
    // a la derecha se salía de la diapositiva.
    const s = newSlide('blank', SIZE_16_9)
    const wide = newShape('rect', 860, 100, 100, 50) // a la derecha (16:9 mide 960 × 540 pt)
    const table = newTable(2, 2, 0, 0, 960)
    s.elements.push(wide, table)
    const out = rescaleSlide(s, SIZE_16_9, SIZE_4_3)
    const k = 720 / 960
    const [w2, t2] = out.elements as [ShapeElement, TableElement]
    expect(w2.x + w2.w).toBeCloseTo(720, 5)
    expect(w2.w / w2.h).toBeCloseTo(2, 5)
    expect(w2.y).toBeCloseTo((540 - 540 * k) / 2 + 100 * k, 5)
    expect(t2.cols.reduce((a, b) => a + b, 0)).toBeCloseTo(720, 5)
    expect(t2.rows.reduce((a, r) => a + r.h, 0)).toBeCloseTo(t2.h, 5)
    // Del mismo tamaño no cambia nada.
    expect(rescaleSlide(s, SIZE_16_9, SIZE_16_9)).toBe(s)
  })
})

describe('Edición: cambio de diseño', () => {
  it('lleva el título y el contenido al diseño nuevo y conserva lo demás', () => {
    const pres = emptyPresentation(THEMES[0]!, SIZE_16_9)
    const s = newSlide('title-content', pres.size)
    ;(s.elements[0] as ShapeElement).text!.paragraphs = [para('Mi título')]
    ;(s.elements[1] as ShapeElement).text!.paragraphs = [para('Punto uno', { bullet: 'bullet' })]
    const deco = newShape('rect', 0, 0, 20, 20)
    s.elements.unshift(deco)
    const two = applyLayout(s, 'two-content', pres.size)
    expect(two.layout).toBe('two-content')
    const bodies = two.elements.filter((e) => e.placeholder === 'body') as ShapeElement[]
    expect(bodies).toHaveLength(2)
    expect(bodyText(bodies[0]!.text)).toBe('Punto uno')
    expect(bodyText((two.elements.find((e) => e.placeholder === 'title') as ShapeElement).text)).toBe('Mi título')
    expect(two.elements.some((e) => e.id === deco.id)).toBe(true)
    // A «Solo título»: el contenido se queda como cuadro normal (no se pierde).
    const only = applyLayout(s, 'title-only', pres.size)
    const kept = only.elements.find((e) => e.kind === 'shape' && bodyText(e.text) === 'Punto uno')
    expect(kept).toBeTruthy()
    expect(kept!.placeholder).toBeUndefined()
    // A «En blanco»: los marcadores vacíos desaparecen.
    const empty = newSlide('title-content', pres.size)
    expect(applyLayout(empty, 'blank', pres.size).elements).toHaveLength(0)
  })
})

describe('Texto enriquecido: modelo ↔ editor', () => {
  it('ida y vuelta sin perder formato, saltos de línea ni atributos de párrafo', () => {
    const paras: Paragraph[] = [
      { runs: [{ text: 'Hola ', bold: true }, { text: 'mundo', italic: true, color: 'accent1', size: 24, font: 'Georgia' }], align: 'center', bullet: 'bullet', level: 1 },
      { runs: [{ text: 'línea 1\nlínea 2', underline: true }], lineSpacing: 1.5, spaceBefore: 6 },
      { runs: [{ text: 'enlace', link: 'https://example.com' }] },
      { runs: [], endRun: { size: 30 } }
    ]
    const doc = paragraphsToDoc(paras)
    expect(doc.content).toHaveLength(4)
    expect(doc.content![1]!.content!.map((n) => n.type)).toEqual(['text', 'hardBreak', 'text'])
    const back = docToParagraphs(doc)
    expect(back[0]).toMatchObject({ align: 'center', bullet: 'bullet', level: 1 })
    expect(back[0]!.runs).toEqual([
      { text: 'Hola ', bold: true },
      { text: 'mundo', italic: true, color: 'accent1', size: 24, font: 'Georgia' }
    ])
    expect(back[1]!.runs).toEqual([{ text: 'línea 1\nlínea 2', underline: true }])
    expect(back[1]).toMatchObject({ lineSpacing: 1.5, spaceBefore: 6 })
    expect(back[2]!.runs[0]).toEqual({ text: 'enlace', link: 'https://example.com' })
    expect(back[3]).toEqual({ runs: [], endRun: { size: 30 } })
  })

  it('respeta la negrita por defecto del cuadro (y la desactivación explícita)', () => {
    const defaults = { bold: true }
    const doc = paragraphsToDoc([{ runs: [{ text: 'A' }, { text: 'B', bold: false }] }], defaults)
    expect(doc.content![0]!.content![0]!.marks).toEqual([{ type: 'bold' }])
    expect(doc.content![0]!.content![1]!.marks).toBeUndefined()
    const back = docToParagraphs(doc, defaults)
    expect(back[0]!.runs).toEqual([
      { text: 'A', bold: true },
      { text: 'B', bold: false }
    ])
  })

  it('une fragmentos con el mismo formato y descarta enlaces no seguros', () => {
    const back = docToParagraphs({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'a', marks: [{ type: 'bold' }] },
            { type: 'text', text: 'b', marks: [{ type: 'bold' }] },
            { type: 'text', text: 'c', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }
          ]
        }
      ]
    })
    expect(back[0]!.runs).toEqual([{ text: 'ab', bold: true }, { text: 'c' }])
  })
})

describe('Edición: datos de gráficos', () => {
  it('entiende los números escritos en formato español', () => {
    // Regresión: «1.500» se leía como 1,5 en lugar de mil quinientos.
    expect(parseChartNumber('1.500')).toBe(1500)
    expect(parseChartNumber('1.234.567')).toBe(1234567)
    expect(parseChartNumber('1.234,5')).toBe(1234.5)
    expect(parseChartNumber('2,5')).toBe(2.5)
    expect(parseChartNumber('-1.500')).toBe(-1500)
    expect(parseChartNumber(' 12 500 ')).toBe(12500)
    // Un punto que no agrupa miles es decimal.
    expect(parseChartNumber('2.5')).toBe(2.5)
    expect(parseChartNumber('0.25')).toBe(0.25)
    expect(parseChartNumber('')).toBe(0)
    expect(parseChartNumber('abc')).toBeNaN()
  })
})
