import { cssFontName, cssSizeToPt } from '@core/documents/css'

/**
 * Imágenes para el documento: se incrustan como data: URI en formatos que Word admite
 * (PNG, JPEG, GIF, BMP). El resto (WebP, SVG, AVIF…) se convierte a PNG con un canvas.
 */

const NATIVE: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp'
}
const CONVERTIBLE: Record<string, string> = {
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  ico: 'image/x-icon'
}

export const IMAGE_EXTENSIONS = [...Object.keys(NATIVE), ...Object.keys(CONVERTIBLE)]

export const SUPPORTED_DATA_URI = /^data:image\/(png|jpeg|gif|bmp);base64,/i

function base64(bytes: Uint8Array): string {
  let s = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(s)
}

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('No se pudo leer la imagen.'))
    img.src = src
  })
}

export interface PreparedImage {
  src: string
  width: number
  height: number
}

/**
 * Prepara una imagen para insertarla. `maxWidth` en píxeles CSS (ancho del área de texto).
 * Lanza un error con un mensaje para el usuario si el archivo no es una imagen válida.
 */
export async function prepareImage(name: string, bytes: Uint8Array, mimeHint: string | null, maxWidth: number): Promise<PreparedImage> {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  const mime = NATIVE[ext] ?? CONVERTIBLE[ext] ?? mimeHint ?? ''
  if (!mime.startsWith('image/')) throw new Error('El archivo no es una imagen compatible.')
  if (bytes.length > 25 * 1024 * 1024) throw new Error('La imagen ocupa más de 25 MB.')
  let src = `data:${mime};base64,${base64(bytes)}`
  const img = await load(src)
  let w = img.naturalWidth || 300
  let h = img.naturalHeight || 200
  if (!Object.values(NATIVE).includes(mime)) {
    const canvas = document.createElement('canvas')
    // Los SVG sin tamaño propio se dibujan a un ancho razonable.
    if (mime === 'image/svg+xml' && (!img.naturalWidth || !img.naturalHeight)) {
      w = 600
      h = 400
    }
    const scale = Math.min(1, 4000 / Math.max(w, h))
    canvas.width = Math.round(w * scale * (mime === 'image/svg+xml' ? 2 : 1))
    canvas.height = Math.round(h * scale * (mime === 'image/svg+xml' ? 2 : 1))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('No se pudo convertir la imagen.')
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    src = canvas.toDataURL('image/png')
  }
  if (w > maxWidth) {
    h = Math.round((h * maxWidth) / w)
    w = Math.round(maxWidth)
  }
  return { src, width: w, height: h }
}

/** Quita del HTML pegado las imágenes que no se pueden guardar (enlaces remotos, formatos raros). */
export function sanitizePastedHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('script, style, meta, link, iframe, object, embed, svg').forEach((n) => n.remove())
  doc.querySelectorAll('img').forEach((img) => {
    if (!SUPPORTED_DATA_URI.test(img.getAttribute('src') ?? '')) img.remove()
  })
  // Tamaños en píxeles → puntos y listas de fuentes → la primera fuente: así la barra de herramientas,
  // el PDF y el DOCX guardado muestran lo mismo que la pantalla.
  // Se reescribe el texto del atributo (no con el CSSOM, que volvería a poner comillas).
  doc.querySelectorAll<HTMLElement>('[style]').forEach((el) => {
    const decls = (el.getAttribute('style') ?? '').split(';').flatMap((decl) => {
      const i = decl.indexOf(':')
      if (i < 0) return []
      const prop = decl.slice(0, i).trim().toLowerCase()
      const value = decl.slice(i + 1).trim()
      if (prop === 'font-size' && /px$/i.test(value)) {
        const pt = cssSizeToPt(value)
        return pt ? [`font-size: ${pt}pt`] : []
      }
      if (prop === 'font-family') {
        const name = cssFontName(value)
        return name ? [`font-family: ${name}`] : []
      }
      return [decl.trim()]
    })
    el.setAttribute('style', decls.join('; '))
  })
  return doc.body.innerHTML
}
