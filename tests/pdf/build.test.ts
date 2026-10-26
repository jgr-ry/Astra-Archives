import { describe, expect, it } from 'vitest'
import { PDFDict, PDFDocument, PDFName, StandardFonts } from '@cantoo/pdf-lib'
import { buildDocument } from '../../src/core/pdf/build'
import { inspectPdf } from '../../src/core/pdf/ops'
import { decodedStreams, openPdf, PdfPasswordError } from '../../src/core/pdf/lowlevel'
import { emptyState, FULL_PERMISSIONS, initialPages, type Item, type PdfEditState } from '../../src/core/pdf/types'
import { annotationsOf, itemsOf, makePdf, RED_PNG, streamsWith, textOf } from './helpers'

const build = (bytes: Uint8Array, state: PdfEditState, assets = {}, extra: Uint8Array[] = []) =>
  buildDocument({ sources: [{ bytes }, ...extra.map((b) => ({ bytes: b }))], state, assets })

describe('Organizar páginas', () => {
  it('reordena, gira, duplica, inserta en blanco y elimina', async () => {
    const src = await makePdf(4)
    const s = emptyState(initialPages(4))
    const [p0, p1, p2] = s.pages
    s.pages = [
      { ...p2!, rotate: 90 },
      p0!,
      { id: 'b', src: -1, index: 0, rotate: 0, size: [300, 400] },
      { ...p0!, id: 'dup' },
      p1!
    ]
    const out = await build(src, s)
    const doc = await PDFDocument.load(out)
    expect(doc.getPageCount()).toBe(5)
    expect(doc.getPage(0).getRotation().angle).toBe(90)
    expect(doc.getPage(2).getSize()).toEqual({ width: 300, height: 400 })
    const text = await textOf(out)
    expect(text[0]).toContain('Pagina 3')
    expect(text[1]).toContain('Pagina 1')
    expect(text[2]).toBe('')
    expect(text[3]).toContain('Pagina 1')
    expect(text[4]).toContain('Pagina 2')
  })

  it('la página eliminada no deja su contenido en el archivo', async () => {
    const src = await makePdf(3, { secret: 'DATO SECRETO' })
    const s = emptyState(initialPages(3))
    // Solo se queda la página 2, y se le quita el texto secreto con otra fuente: la eliminación
    // de 1 y 3 no debe dejar sus flujos de contenido.
    s.pages = [s.pages[1]!]
    const out = await build(src, s)
    const doc = await PDFDocument.load(out)
    expect(doc.getPageCount()).toBe(1)
    const streams = decodedStreams(doc)
    expect(streamsWith(streams, 'Pagina 2 de prueba')).toHaveLength(1)
    expect(streamsWith(streams, 'Pagina 1 de prueba')).toHaveLength(0)
    expect(streamsWith(streams, 'Pagina 3 de prueba')).toHaveLength(0)
  })

  it('inserta páginas de otro PDF', async () => {
    const a = await makePdf(1)
    const b = await makePdf(2, { secret: 'Del otro archivo' })
    const s = emptyState(initialPages(1))
    s.pages.push({ id: 'x', src: 1, index: 1, rotate: 0 })
    const out = await build(a, s, {}, [b])
    const text = await textOf(out)
    expect(text).toHaveLength(2)
    expect(text[1]).toContain('Del otro archivo')
  })

  it('respeta la rotación original al añadir giro', async () => {
    const src = await makePdf(1, { rotate: 90 })
    const s = emptyState(initialPages(1))
    s.pages[0]!.rotate = 90
    const doc = await PDFDocument.load(await build(src, s))
    expect(doc.getPage(0).getRotation().angle).toBe(180)
  })
})

describe('Anotaciones', () => {
  const items: Item[] = [
    { id: 'h', kind: 'highlight', rot: 0, quads: [[56, 790, 300, 790, 56, 765, 300, 765]], color: [1, 1, 0], opacity: 0.4, comment: 'Revisar' },
    { id: 'u', kind: 'underline', rot: 0, quads: [[56, 715, 200, 715, 56, 698, 200, 698]], color: [0, 0, 1], opacity: 1 },
    { id: 's', kind: 'strikeout', rot: 0, quads: [[56, 715, 200, 715, 56, 698, 200, 698]], color: [1, 0, 0], opacity: 1 },
    { id: 'i', kind: 'ink', rot: 0, paths: [[[100, 100], [120, 130], [140, 110], [160, 150]]], color: [0, 0, 0], width: 2, opacity: 1 },
    { id: 't', kind: 'text', rot: 0, rect: [100, 500, 300, 560], text: 'Nota de revisión: añadir cifras', size: 12, color: [0.1, 0.1, 0.1] },
    { id: 'r', kind: 'rect', rot: 0, rect: [50, 50, 150, 90], color: [1, 0, 0], width: 2, fill: null },
    { id: 'e', kind: 'ellipse', rot: 0, rect: [200, 50, 260, 90], color: [0, 0.5, 0], width: 1, fill: [0.9, 1, 0.9] },
    { id: 'a', kind: 'arrow', rot: 0, from: [300, 300], to: [400, 350], color: [0, 0, 0], width: 2 },
    { id: 'n', kind: 'note', rot: 0, at: [500, 800], text: 'Comentario adhesivo', color: [1, 0.85, 0.3] }
  ]

  it('se escriben como anotaciones PDF reales con apariencia', async () => {
    const src = await makePdf(1)
    const s = emptyState(initialPages(1))
    s.items['p0'] = items
    const out = await build(src, s)
    const [annots] = await annotationsOf(out)
    const kinds = annots!.map((a) => a.subtype).sort()
    expect(kinds).toEqual(['Circle', 'FreeText', 'Highlight', 'Ink', 'Line', 'Square', 'StrikeOut', 'Text', 'Underline'].sort())
    expect(annots!.find((a) => a.subtype === 'Highlight')!.contents).toBe('Revisar')
    expect(annots!.find((a) => a.subtype === 'FreeText')!.contents).toBe('Nota de revisión: añadir cifras')
    // Todas tienen flujo de apariencia /AP /N.
    const doc = await PDFDocument.load(out)
    for (const ref of doc.getPage(0).node.Annots()!.asArray()) {
      const d = doc.context.lookup(ref) as PDFDict
      expect(d.lookup(PDFName.of('AP'))).toBeInstanceOf(PDFDict)
    }
  })

  it('al reabrir se recuperan como elementos editables y guardar no los duplica', async () => {
    const src = await makePdf(1)
    const s = emptyState(initialPages(1))
    s.items['p0'] = items
    const first = await build(src, s)
    const info = await inspectPdf({ bytes: first })
    expect(info.items[0]).toHaveLength(items.length)
    expect(info.items[0]!.map((i) => i.id).sort()).toEqual(items.map((i) => i.id).sort())
    // El PDF para mostrar no lleva esas anotaciones (las pinta el editor).
    expect((await annotationsOf(info.display!))[0]).toHaveLength(0)
    // Guardar otra vez con los mismos elementos: siguen siendo 9.
    const s2 = emptyState(initialPages(1))
    s2.items['p0'] = info.items[0]!
    const second = await build(first, s2)
    expect((await annotationsOf(second))[0]).toHaveLength(items.length)
  })

  it('las imágenes y firmas se dibujan en el contenido de la página', async () => {
    const src = await makePdf(1)
    const s = emptyState(initialPages(1))
    s.items['p0'] = [{ id: 'sig', kind: 'image', rot: 0, rect: [300, 100, 460, 160], asset: 'firma', signature: true }]
    const out = await build(src, s, { firma: RED_PNG })
    const doc = await PDFDocument.load(out)
    const streams = decodedStreams(doc).join('\n')
    expect(streams).toMatch(/160 0 0 60 0 0 cm \/AstraIm\S* Do/)
  })
})

describe('Sellos, marca de agua y OCR', () => {
  it('numera las páginas y añade marca de agua con texto real', async () => {
    const src = await makePdf(3)
    const s = emptyState(initialPages(3))
    s.stamps.push({ id: 'n', text: 'Página {n} de {total}', position: 'bottom-center', size: 10, color: [0, 0, 0], margin: 24, from: 2, to: null, startAt: 1 })
    s.watermarks.push({ id: 'w', text: 'BORRADOR', size: 60, color: [0.8, 0, 0], opacity: 0.3, diagonal: true, from: 1, to: null })
    const text = await textOf(await build(src, s))
    expect(text[0]).toContain('BORRADOR')
    expect(text[0]).not.toContain('Página 1 de')
    expect(text[1]).toContain('Página 1 de 3')
    expect(text[2]).toContain('Página 2 de 3')
  })

  it('el sello queda abajo en sentido visual aunque la página esté girada', async () => {
    const src = await makePdf(1, { rotate: 90 })
    const s = emptyState(initialPages(1))
    s.stamps.push({ id: 'n', text: 'PIE', position: 'bottom-center', size: 10, color: [0, 0, 0], margin: 20, from: 1, to: null, startAt: 1 })
    const [items] = await itemsOf(await build(src, s))
    const pie = items!.find((i) => i.str.includes('PIE'))!
    // Con /Rotate 90 el borde inferior visual es x = ancho de usuario (595) y el texto va en vertical.
    expect(pie.x).toBeGreaterThan(560)
  })

  it('el OCR añade una capa de texto invisible que se puede buscar', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([400, 400])
    const src = await doc.save()
    const s = emptyState(initialPages(1))
    s.ocr['p0'] = {
      rot: 0,
      words: [
        { text: 'Factura', rect: [50, 300, 120, 320] },
        { text: 'número', rect: [125, 300, 190, 320] },
        { text: '2026', rect: [195, 300, 230, 320] }
      ]
    }
    const out = await build(src, s)
    const [text] = await textOf(out)
    expect(text).toContain('Factura')
    expect(text).toContain('número')
    expect(decodedStreams(await PDFDocument.load(out)).join('\n')).toContain('3 Tr')
  })
})

describe('Redacción', () => {
  it('la página redactada pasa a ser una imagen y su texto desaparece del archivo', async () => {
    const src = await makePdf(2, { secret: 'IBAN ES12 3456' })
    const s = emptyState(initialPages(2))
    s.pages[0] = { ...s.pages[0]!, raster: 'r0' }
    const out = await build(src, s, { r0: RED_PNG })
    const text = await textOf(out)
    expect(text[0]).toBe('')
    expect(text[1]).toContain('IBAN ES12 3456')
    const doc = await PDFDocument.load(out)
    // Solo la página 2 conserva el texto en algún flujo.
    expect(streamsWith(decodedStreams(doc), 'IBAN ES12 3456')).toHaveLength(1)
    expect(doc.getPage(0).node.Annots()?.size() ?? 0).toBe(0)
  })

  it('quita del formulario los campos de la página redactada', async () => {
    const doc = await PDFDocument.create()
    const p1 = doc.addPage()
    const p2 = doc.addPage()
    const form = doc.getForm()
    form.createTextField('dni').addToPage(p1, { x: 50, y: 700, width: 200, height: 20 })
    form.createTextField('ciudad').addToPage(p2, { x: 50, y: 700, width: 200, height: 20 })
    form.getTextField('dni').setText('12345678Z')
    const src = await doc.save()
    const s = emptyState(initialPages(2))
    s.pages[0] = { ...s.pages[0]!, raster: 'r' }
    const out = await PDFDocument.load(await build(src, s, { r: RED_PNG }))
    expect(out.getForm().getFields().map((f) => f.getName())).toEqual(['ciudad'])
    expect(streamsWith(decodedStreams(out), '12345678Z')).toHaveLength(0)
  })
})

describe('Formularios', () => {
  async function formPdf() {
    const doc = await PDFDocument.create()
    const page = doc.addPage()
    const form = doc.getForm()
    form.createTextField('nombre').addToPage(page, { x: 50, y: 700, width: 200, height: 20 })
    form.createCheckBox('acepta').addToPage(page, { x: 50, y: 650, width: 15, height: 15 })
    const rg = form.createRadioGroup('pago')
    rg.addOptionToPage('tarjeta', page, { x: 50, y: 600, width: 15, height: 15 })
    rg.addOptionToPage('efectivo', page, { x: 100, y: 600, width: 15, height: 15 })
    const dd = form.createDropdown('pais')
    dd.addOptions(['España', 'Portugal'])
    dd.addToPage(page, { x: 50, y: 550, width: 120, height: 20 })
    return doc.save()
  }

  it('rellena campos y los guarda', async () => {
    const s = emptyState(initialPages(1))
    s.forms.values = { nombre: 'María Núñez', acepta: true, pago: 'efectivo', pais: ['Portugal'] }
    const out = await PDFDocument.load(await build(await formPdf(), s))
    const form = out.getForm()
    expect(form.getTextField('nombre').getText()).toBe('María Núñez')
    expect(form.getCheckBox('acepta').isChecked()).toBe(true)
    expect(form.getRadioGroup('pago').getSelected()).toBe('efectivo')
    expect(form.getDropdown('pais').getSelected()).toEqual(['Portugal'])
  })

  it('aplana el formulario: el valor queda como texto fijo', async () => {
    const s = emptyState(initialPages(1))
    s.forms.values = { nombre: 'Lucía' }
    s.forms.flatten = true
    const out = await build(await formPdf(), s)
    const doc = await PDFDocument.load(out)
    expect(doc.getForm().getFields()).toHaveLength(0)
    expect((await textOf(out))[0]).toContain('Lucía')
  })
})

describe('Contraseña y metadatos', () => {
  it('protege con contraseña y se puede abrir solo con ella', async () => {
    const s = emptyState(initialPages(1))
    s.security = { userPassword: 'clave1', ownerPassword: 'dueño', permissions: { ...FULL_PERMISSIONS, copy: false } }
    const out = await build(await makePdf(1), s)
    await expect(PDFDocument.load(out)).rejects.toThrow(/encrypted/)
    await expect(openPdf(out, 'mala')).rejects.toBeInstanceOf(PdfPasswordError)
    expect((await textOf(out, 'clave1'))[0]).toContain('Pagina 1')
    const info = await inspectPdf({ bytes: out, password: 'clave1' })
    expect(info.encrypted).toBe(true)
    expect(info.permissions.copy).toBe(false)
    expect(info.permissions.print).toBe(true)
  })

  it('quita la contraseña al guardar sin protección', async () => {
    const s = emptyState(initialPages(1))
    s.security = { userPassword: 'abc', ownerPassword: 'abc', permissions: FULL_PERMISSIONS }
    const enc = await build(await makePdf(1), s)
    const plain = await buildDocument({ sources: [{ bytes: enc, password: 'abc' }], state: emptyState(initialPages(1)), assets: {} })
    const doc = await PDFDocument.load(plain)
    expect(doc.isEncrypted).toBe(false)
    expect((await textOf(plain))[0]).toContain('Pagina 1')
  })

  it('cambia y quita metadatos', async () => {
    const src = await PDFDocument.create()
    src.addPage()
    src.setTitle('Viejo')
    src.setAuthor('Alguien')
    const bytes = await src.save()
    const s = emptyState(initialPages(1))
    s.meta = { strip: false, title: 'Informe final' }
    const a = await PDFDocument.load(await build(bytes, s))
    expect(a.getTitle()).toBe('Informe final')
    expect(a.getAuthor()).toBe('Alguien')
    s.meta = { strip: true }
    const b = await PDFDocument.load(await build(bytes, s), { updateMetadata: false })
    expect(b.getTitle()).toBeUndefined()
    expect(b.getAuthor()).toBeUndefined()
  })
})

it('sustituye por «?» los caracteres que la fuente estándar no admite', async () => {
  const s = emptyState(initialPages(1))
  s.items['p0'] = [{ id: 't', kind: 'text', rot: 0, rect: [50, 50, 300, 100], text: 'Hola 😀 ñ', size: 12, color: [0, 0, 0] }]
  const out = await build(await makePdf(1), s)
  // El texto de la anotación conserva todo; la apariencia (fuente estándar) pone «?».
  expect((await annotationsOf(out))[0]![0]!.contents).toBe('Hola 😀 ñ')
  const doc = await PDFDocument.load(out)
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const hex = font.encodeText('Hola ? ').toString().slice(1, -1)
  expect(decodedStreams(doc).some((t) => t.includes(hex))).toBe(true)
})
