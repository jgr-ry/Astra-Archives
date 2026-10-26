import { useEffect, useMemo, useRef } from 'react'
import type { IconElement, Media, Presentation } from '@core/slides/model'
import { iconSvg } from '@core/slides/render'

/**
 * Imágenes de la presentación en la interfaz: URL blob: para pintar (no se recrean en cada
 * cambio), data: para imprimir y exportar, preparación de imágenes nuevas y rasterizado de SVG.
 */

const NATIVE: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp' }
const CONVERTIBLE: Record<string, string> = { webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', svg: 'image/svg+xml' }
export const IMAGE_EXTENSIONS = [...Object.keys(NATIVE), ...Object.keys(CONVERTIBLE)]

export function base64(bytes: Uint8Array): string {
  let s = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(s)
}

export const dataUrl = (m: Media) => `data:${m.mime};base64,${base64(m.data)}`

/** URL blob: estables por medio (se liberan al cerrar el editor). */
export function useMediaUrls(media: Presentation['media']): (id: string) => string | undefined {
  const cache = useRef(new Map<Media, string>())
  useEffect(() => {
    const c = cache.current
    return () => {
      for (const url of c.values()) URL.revokeObjectURL(url)
      c.clear()
    }
  }, [])
  return useMemo(() => {
    return (id: string) => {
      const m = media[id]
      if (!m) return undefined
      let url = cache.current.get(m)
      if (!url) {
        url = URL.createObjectURL(new Blob([m.data as BlobPart], { type: m.mime }))
        cache.current.set(m, url)
      }
      return url
    }
  }, [media])
}

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('No se pudo leer la imagen.'))
    img.src = src
  })
}

function sniff(b: Uint8Array): string | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57) return 'image/webp'
  return null
}

async function canvasPng(img: CanvasImageSource, w: number, h: number): Promise<Uint8Array> {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w))
  canvas.height = Math.max(1, Math.round(h))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No se pudo preparar la imagen.')
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
  if (!blob) throw new Error('No se pudo convertir la imagen.')
  return new Uint8Array(await blob.arrayBuffer())
}

export interface PreparedImage {
  media: Media
  /** Tamaño natural en píxeles. */
  width: number
  height: number
}

/**
 * Prepara una imagen para insertarla. PNG, JPEG, GIF y BMP se guardan tal cual; WebP, AVIF, ICO
 * y SVG se convierten a PNG (PowerPoint no abre todos esos formatos).
 */
export async function prepareImage(name: string, bytes: Uint8Array, mimeHint: string | null): Promise<PreparedImage> {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  const mime = sniff(bytes) ?? NATIVE[ext] ?? CONVERTIBLE[ext] ?? mimeHint ?? ''
  if (!mime.startsWith('image/')) throw new Error('El archivo no es una imagen compatible.')
  if (bytes.length > 40 * 1024 * 1024) throw new Error('La imagen ocupa más de 40 MB.')
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }))
  try {
    const img = await load(url)
    const w = img.naturalWidth || 300
    const h = img.naturalHeight || 200
    if (Object.values(NATIVE).includes(mime)) return { media: { mime, data: bytes }, width: w, height: h }
    // Los SVG se rasterizan con buena resolución.
    const k = mime === 'image/svg+xml' ? Math.max(1, 1200 / Math.max(w, h)) : 1
    return { media: { mime: 'image/png', data: await canvasPng(img, w * k, h * k) }, width: w, height: h }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** PNG de un SVG (imagen de reserva para PowerPoint). */
export async function svgToPng(svg: string, w: number, h: number): Promise<Uint8Array> {
  const img = await load(`data:image/svg+xml;base64,${base64(new TextEncoder().encode(svg))}`)
  return canvasPng(img, w, h)
}

/** Imágenes de reserva para los SVG y los iconos de la presentación (las pide el escritor). */
export async function fallbackPngs(pres: Presentation): Promise<Record<string, Uint8Array>> {
  const out: Record<string, Uint8Array> = {}
  const jobs: Promise<void>[] = []
  for (const [id, m] of Object.entries(pres.media)) {
    if (m.mime !== 'image/svg+xml') continue
    jobs.push(
      (async () => {
        const svg = new TextDecoder().decode(m.data)
        const img = await load(`data:image/svg+xml;base64,${base64(m.data)}`)
        const k = Math.max(1, 800 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1))
        out[id] = await svgToPng(svg, (img.naturalWidth || 300) * k, (img.naturalHeight || 300) * k)
      })().catch(() => undefined)
    )
  }
  for (const s of pres.slides)
    for (const e of s.elements) {
      if (e.kind !== 'icon') continue
      const el = e as IconElement
      jobs.push(
        svgToPng(iconSvg(el, pres.theme), 256, 256)
          .then((png) => void (out[el.id] = png))
          .catch(() => undefined)
      )
    }
  await Promise.all(jobs)
  return out
}

/**
 * PNG de una diapositiva a partir de su HTML (SVG con foreignObject → lienzo).
 * Las imágenes del HTML deben ser data: (un SVG usado como imagen no carga recursos externos).
 */
export async function htmlToPng(html: string, css: string, width: number, height: number, scale: number): Promise<Uint8Array> {
  const doc = new DOMParser().parseFromString(`<div xmlns="http://www.w3.org/1999/xhtml"><style>${css}</style>${html}</div>`, 'text/html')
  const root = doc.body.firstElementChild as HTMLElement
  root.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml')
  const xhtml = new XMLSerializer().serializeToString(root)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="0 0 ${width} ${height}"><foreignObject x="0" y="0" width="${width}" height="${height}">${xhtml}</foreignObject></svg>`
  const img = await load(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`)
  return canvasPng(img, width * scale, height * scale)
}
