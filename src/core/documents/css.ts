/**
 * Conversión de valores CSS (los que llegan al pegar HTML o desde el navegador) a los que admite
 * Word. El navegador normaliza los colores a `rgb(…)` y los tamaños pueden venir en píxeles; Word
 * solo admite colores hexadecimales de 6 cifras, tamaños en medios puntos y un nombre de fuente.
 */

const NAMED: Record<string, string> = {
  black: '000000',
  white: 'FFFFFF',
  red: 'FF0000',
  green: '008000',
  lime: '00FF00',
  blue: '0000FF',
  yellow: 'FFFF00',
  cyan: '00FFFF',
  aqua: '00FFFF',
  magenta: 'FF00FF',
  fuchsia: 'FF00FF',
  gray: '808080',
  grey: '808080',
  silver: 'C0C0C0',
  maroon: '800000',
  navy: '000080',
  olive: '808000',
  purple: '800080',
  teal: '008080',
  orange: 'FFA500'
}

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')

/**
 * Color CSS (#rgb, #rrggbb, #rrggbbaa, rgb(), rgba(), nombres básicos) → «RRGGBB».
 * Devuelve undefined si no se reconoce o es transparente.
 */
export function cssColorToHex(value: string | null | undefined): string | undefined {
  if (!value) return undefined
  const v = value.trim().toLowerCase()
  if (!v || v === 'transparent' || v === 'inherit' || v === 'initial' || v === 'currentcolor' || v === 'auto') return undefined
  const short = v.match(/^#?([0-9a-f])([0-9a-f])([0-9a-f])$/)
  if (short) return `${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase()
  const long = v.match(/^#?([0-9a-f]{6})([0-9a-f]{2})?$/)
  if (long) return long[2] === '00' ? undefined : long[1]!.toUpperCase()
  const rgb = v.match(/^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)(?:[\s,/]+([\d.]+%?))?\s*\)$/)
  if (rgb) {
    const channel = (s: string) => (s.endsWith('%') ? (Number.parseFloat(s) * 255) / 100 : Number.parseFloat(s))
    const alpha = rgb[4] === undefined ? 1 : rgb[4].endsWith('%') ? Number.parseFloat(rgb[4]) / 100 : Number.parseFloat(rgb[4])
    if (!(alpha > 0)) return undefined
    return `${hex2(channel(rgb[1]!))}${hex2(channel(rgb[2]!))}${hex2(channel(rgb[3]!))}`.toUpperCase()
  }
  return NAMED[v]
}

const KEYWORD_SIZES: Record<string, number> = {
  'xx-small': 7,
  'x-small': 7.5,
  small: 10,
  medium: 12,
  large: 13.5,
  'x-large': 18,
  'xx-large': 24
}

/** Tamaño de fuente CSS (pt, px, palabras clave) → puntos. undefined si es relativo (em, %) o no válido. */
export function cssSizeToPt(value: string | null | undefined): number | undefined {
  if (!value) return undefined
  const v = value.trim().toLowerCase()
  if (KEYWORD_SIZES[v]) return KEYWORD_SIZES[v]
  const m = v.match(/^([\d.]+)\s*(pt|px)?$/)
  if (!m) return undefined
  const n = Number.parseFloat(m[1]!)
  if (!Number.isFinite(n) || n <= 0) return undefined
  const pt = m[2] === 'px' ? n * 0.75 : n
  // Word admite de 1 a 1638 puntos, en medios puntos.
  return Math.min(1638, Math.max(1, Math.round(pt * 2) / 2))
}

const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'inherit', 'initial'])

/** Lista de fuentes CSS (`"Times New Roman", serif`) → la primera fuente con nombre, sin comillas. */
export function cssFontName(value: string | null | undefined): string | undefined {
  if (!value) return undefined
  for (const part of value.split(',')) {
    const name = part.trim().replace(/^["']|["']$/g, '').trim()
    if (name && !GENERIC.has(name.toLowerCase()) && !name.startsWith('-')) return name
  }
  return undefined
}
