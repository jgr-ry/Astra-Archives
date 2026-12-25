const rtf = new Intl.RelativeTimeFormat('es', { numeric: 'auto' })
const dateFmt = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit' })
const numFmt = new Intl.NumberFormat('es')

/** «hace 5 minutos», «ayer, 18:40», «3 oct 2026». */
export function relativeDate(iso: string, now = new Date()): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const diff = (d.getTime() - now.getTime()) / 1000
  const abs = Math.abs(diff)
  if (abs < 45) return 'ahora mismo'
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute')
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (d.getTime() >= startOfToday) return `hoy, ${timeFmt.format(d)}`
  if (d.getTime() >= startOfToday - 86400_000) return `ayer, ${timeFmt.format(d)}`
  return dateFmt.format(d)
}

const fullFmt = new Intl.DateTimeFormat('es', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** «24/10/2026, 17:40»: fecha y hora completas (historial de versiones). */
export function versionDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : fullFmt.format(d)
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${numFmt.format(Math.round(bytes / 102.4) / 10)} KB`
  return `${numFmt.format(Math.round(bytes / (1024 ** 2 / 10)) / 10)} MB`
}

export const number = (n: number) => numFmt.format(n)

export function dirname(p: string): string {
  const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'))
  return i > 0 ? p.slice(0, i) : p
}

export function basename(p: string): string {
  const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'))
  return i >= 0 ? p.slice(i + 1) : p
}

export function samePath(a: string, b: string): boolean {
  const n = (p: string) => p.replace(/[\\/]+/g, '/').toLowerCase()
  return n(a) === n(b)
}

export function greeting(now = new Date()): string {
  const h = now.getHours()
  if (h >= 6 && h < 13) return 'Buenos días'
  if (h >= 13 && h < 21) return 'Buenas tardes'
  return 'Buenas noches'
}

/** Página de una versión publicada, para leer sus novedades o descargarla. */
export const releasePage = (version: string) =>
  `https://github.com/jgr-ry/Astra-Archives/releases/tag/v${encodeURIComponent(version)}`
