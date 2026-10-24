import { describe, expect, it } from 'vitest'
import { PDFDocument, PDFName, PDFRawStream } from '@cantoo/pdf-lib'
import { batchProcess, compressPdf, imagesToPdf, mergePdfs, splitPdf, type Recompressor } from '../../src/core/pdf/ops'
import { chunks, describePages, flattenRanges, parseRanges } from '../../src/core/pdf/ranges'
import { FULL_PERMISSIONS } from '../../src/core/pdf/types'
import { makePdf, RED_PNG, textOf } from './helpers'

describe('Intervalos de páginas', () => {
  it('entiende páginas sueltas, intervalos y extremos abiertos', () => {
    expect(parseRanges('1-3, 5; 8-', 10)).toEqual({ ok: true, groups: [[0, 1, 2], [4], [7, 8, 9]] })
    expect(parseRanges('-2', 5)).toEqual({ ok: true, groups: [[0, 1]] })
    expect(flattenRanges([[0, 1], [1, 2]])).toEqual([0, 1, 2])
  })

  it('explica los errores en español', () => {
    expect(parseRanges('', 3)).toMatchObject({ ok: false, error: expect.stringContaining('Escribe') })
    expect(parseRanges('4', 3)).toMatchObject({ ok: false, error: expect.stringContaining('3 páginas') })
    expect(parseRanges('3-1', 3)).toMatchObject({ ok: false, error: expect.stringContaining('mayor') })
    expect(parseRanges('a', 3)).toMatchObject({ ok: false, error: expect.stringContaining('no es') })
    expect(parseRanges('0', 3)).toMatchObject({ ok: false, error: expect.stringContaining('empiezan en 1') })
  })

  it('trocea cada N páginas y describe grupos', () => {
    expect(chunks(7, 3)).toEqual([[0, 1, 2], [3, 4, 5], [6]])
    expect(describePages([0, 1, 2, 4, 6, 7])).toBe('1-3, 5, 7-8')
  })
})

describe('Unir y dividir', () => {
  it('une varios PDF en orden', async () => {
    const a = await makePdf(2, { secret: 'Primero' })
    const b = await makePdf(1, { secret: 'Segundo' })
    const out = await mergePdfs([{ name: 'a.pdf', bytes: a }, { name: 'b.pdf', bytes: b }])
    const text = await textOf(out)
    expect(text).toHaveLength(3)
    expect(text[0]).toContain('Primero')
    expect(text[2]).toContain('Segundo')
  })

  it('une también PDF protegidos si se da la contraseña, y avisa si falta', async () => {
    const plain = await makePdf(1)
    const d = await PDFDocument.load(plain)
    d.encrypt({ userPassword: 'x', ownerPassword: 'x' })
    const enc = await d.save()
    await expect(mergePdfs([{ name: 'a.pdf', bytes: plain }, { name: 'cerrado.pdf', bytes: enc }])).rejects.toThrow(/cerrado\.pdf/)
    const ok = await mergePdfs([{ name: 'a.pdf', bytes: plain }, { name: 'cerrado.pdf', bytes: enc, password: 'x' }])
    expect((await PDFDocument.load(ok)).getPageCount()).toBe(2)
  })

  it('divide por intervalos y cada N páginas', async () => {
    const src = await makePdf(5)
    const parts = await splitPdf(src, [[0, 1], [4]])
    expect(parts).toHaveLength(2)
    expect(await textOf(parts[0]!)).toEqual([expect.stringContaining('Pagina 1'), expect.stringContaining('Pagina 2')])
    expect((await textOf(parts[1]!))[0]).toContain('Pagina 5')
    const every = await splitPdf(src, chunks(5, 2))
    expect(await Promise.all(every.map(async (b) => (await PDFDocument.load(b)).getPageCount()))).toEqual([2, 2, 1])
  })
})

describe('Imágenes a PDF', () => {
  it('crea una página por imagen', async () => {
    const out = await imagesToPdf(
      [
        { name: 'a.png', bytes: RED_PNG },
        { name: 'b.png', bytes: RED_PNG }
      ],
      { paper: 'a4', margin: 20 }
    )
    const doc = await PDFDocument.load(out)
    expect(doc.getPageCount()).toBe(2)
    expect(Math.round(doc.getPage(0).getWidth())).toBe(595)
  })

  it('rechaza formatos que no son PNG ni JPEG con un mensaje claro', async () => {
    await expect(imagesToPdf([{ name: 'x.gif', bytes: new Uint8Array([0x47, 0x49, 0x46]) }], { paper: 'fit', margin: 0 })).rejects.toThrow(
      /x\.gif.*PNG o JPEG/
    )
  })
})

describe('Comprimir', () => {
  async function withRawImage() {
    const doc = await PDFDocument.create()
    const page = doc.addPage([400, 400])
    // Imagen RGB de 200×200 sin comprimir con pérdida (Flate).
    const w = 200
    const h = 200
    const raw = new Uint8Array(w * h * 3)
    for (let i = 0; i < raw.length; i += 3) {
      raw[i] = (i * 7) % 255
      raw[i + 1] = (i * 13) % 255
      raw[i + 2] = (i * 3) % 255
    }
    const stream = doc.context.flateStream(raw, { Type: 'XObject', Subtype: 'Image', Width: w, Height: h, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 })
    const ref = doc.context.register(stream)
    const name = page.node.newXObject('Im', ref)
    page.pushOperators()
    const content = doc.context.register(doc.context.flateStream(`q 400 0 0 400 0 0 cm ${name.asString()} Do Q`))
    page.node.addContentStream(content)
    return doc.save({ useObjectStreams: false })
  }

  it('reescribe la estructura e informa del tamaño antes y después', async () => {
    const src = await makePdf(3)
    const { bytes, report } = await compressPdf(src)
    expect(report.before).toBe(src.length)
    expect(report.after).toBe(bytes.length)
    expect(report.imagesReduced).toBe(0)
    expect((await textOf(bytes))[2]).toContain('Pagina 3')
  })

  it('sustituye las imágenes que el recompresor reduce, y solo si ocupan menos', async () => {
    const src = await withRawImage()
    const seen: string[] = []
    const fake: Recompressor = async (img) => {
      seen.push(`${img.kind} ${img.width}x${img.height}x${img.channels} ${img.bytes.length}`)
      // JPEG «falso» de 10 bytes: basta para comprobar la sustitución del flujo.
      return { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0xff, 0xd9]), width: 100, height: 100, channels: 3 }
    }
    const { bytes, report } = await compressPdf(src, fake)
    expect(seen).toEqual(['raw 200x200x3 120000'])
    expect(report).toMatchObject({ imagesFound: 1, imagesReduced: 1 })
    const doc = await PDFDocument.load(bytes)
    const images = [...doc.context.enumerateIndirectObjects()]
      .map(([, o]) => o)
      .filter((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype'))?.toString() === '/Image')
    expect(images).toHaveLength(1)
    expect(images[0]!.dict.get(PDFName.of('Filter'))?.toString()).toBe('/DCTDecode')
    expect(images[0]!.dict.get(PDFName.of('Width'))?.toString()).toBe('100')

    const bigger: Recompressor = async () => ({ jpeg: new Uint8Array(500000), width: 200, height: 200, channels: 3 })
    expect((await compressPdf(src, bigger)).report.imagesReduced).toBe(0)
  })
})

describe('Lotes', () => {
  it('aplica giro, marca de agua, numeración y contraseña', async () => {
    const src = await makePdf(2)
    const out = await batchProcess(
      { name: 'a.pdf', bytes: src },
      {
        rotate: 90,
        watermark: { text: 'CONFIDENCIAL', size: 40, color: [1, 0, 0], opacity: 0.3, diagonal: true },
        stamp: { text: '{n}/{total}', position: 'bottom-right', size: 9, color: [0, 0, 0], margin: 20 },
        security: { userPassword: 'lote', ownerPassword: 'lote', permissions: FULL_PERMISSIONS },
        compress: true
      }
    )
    await expect(PDFDocument.load(out)).rejects.toThrow()
    const doc = await PDFDocument.load(out, { password: 'lote' })
    expect(doc.getPage(1).getRotation().angle).toBe(90)
    const text = await textOf(out, 'lote')
    expect(text[0]).toContain('CONFIDENCIAL')
    expect(text[1]).toContain('2/2')
  })
})
