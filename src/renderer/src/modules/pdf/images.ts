/** Imágenes para el PDF: pdf-lib solo incrusta PNG y JPEG; el resto se convierte a PNG aquí. */

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']

const isPng = (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8

export async function imageToPngOrJpeg(name: string, bytes: Uint8Array): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(new Blob([bytes as BlobPart]))
  } catch {
    throw new Error(`«${name}» no es una imagen que se pueda leer.`)
  }
  const { width, height } = bmp
  // JPEG CMYK y PNG raros: si el navegador lo decodifica, pdf-lib suele poder incrustarlo tal cual.
  if (isPng(bytes) || isJpeg(bytes)) {
    bmp.close()
    return { bytes, width, height }
  }
  const c = document.createElement('canvas')
  c.width = width
  c.height = height
  c.getContext('2d')!.drawImage(bmp, 0, 0)
  bmp.close()
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'))
  if (!blob) throw new Error(`No se ha podido convertir «${name}».`)
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height }
}
