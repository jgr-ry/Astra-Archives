import { isNewer } from './version'

/**
 * Reglas de las actualizaciones, sin red ni disco (se prueban solas). Son las mismas que las de Astra:
 * lo que se fía es el repositorio (solo https, solo archivos de sus propias versiones publicadas) y el
 * tamaño y el SHA-256 que da GitHub; y por su cuenta solo se instala cuando nadie usa el equipo.
 */

export const RELEASES_REPO = 'jgr-ry/Astra-Archives'
export const RELEASES_URL = `https://github.com/${RELEASES_REPO}/releases`

/** Un instalador mayor que esto no es nuestro. */
const MAX_SIZE = 600 * 1024 * 1024

export interface Update {
  version: string
  notes: string[]
  asset: { url: string; size: number; sha256: string }
}

const text = (v: unknown) => (typeof v === 'string' ? v : '')

/** Novedades en español, una por línea: lo que hay bajo «## Novedades» hasta el siguiente título o «---». */
export function notesFrom(body: string): string[] {
  const clean = body.replace(/\r\n/g, '\n').split('\n---')[0]!
  const at = clean.indexOf('## Novedades')
  const part = at < 0 ? clean : clean.slice(at + '## Novedades'.length).split('\n## ')[0]!
  return part
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*]|#+)\s+/, '').replace(/\*\*|`/g, '').trim())
    .filter(Boolean)
    .slice(0, 8)
}

/**
 * La última versión de GitHub como actualización de `current`: `null` si no es más nueva. Lanza
 * `noBuild` si es más nueva pero aún no tiene un instalador que se pueda comprobar.
 */
export function updateFrom(release: unknown, current: string): Update | null {
  const r = (release ?? {}) as { tag_name?: unknown; body?: unknown; assets?: unknown }
  const version = /^v?(\d+\.\d+\.\d+)$/i.exec(text(r.tag_name).trim())?.[1]
  if (!version) throw new Error('server')
  if (!isNewer(version, current)) return null
  const from = `https://github.com/${RELEASES_REPO}/releases/download/`.toLowerCase()
  for (const a of Array.isArray(r.assets) ? r.assets : []) {
    const url = text(a?.browser_download_url)
    const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(text(a?.digest))?.[1]
    const size = Number(a?.size)
    if (!/-instalador\.exe$/i.test(text(a?.name)) || a.state !== 'uploaded' || !url.toLowerCase().startsWith(from)) continue
    if (!sha256 || !Number.isInteger(size) || size < 1 || size > MAX_SIZE) continue
    return { version, notes: notesFrom(text(r.body)), asset: { url, size, sha256: sha256.toLowerCase() } }
  }
  throw new Error('noBuild')
}

/** Nombre propio del instalador guardado, nunca el que diga la versión publicada. */
export const installerName = (version: string) => `${version}-instalador.exe`

/** Lo que sobra en la carpeta de descargas: instaladores ya usados y descargas cortadas. */
export function staleFiles(names: string[], current: string): string[] {
  return names.filter((n) => {
    const v = /^(\d+\.\d+\.\d+)-instalador\.exe$/.exec(n)?.[1]
    return !v || !isNewer(v, current)
  })
}

/** Segundos sin tocar el teclado ni el ratón para dar por hecho que no hay nadie. */
export const QUIET_SECONDS = 5 * 60

/**
 * Si algún programa usa ahora la cámara o el micrófono, según lo que Windows apunta para su propio
 * indicador de privacidad (`reg query …\ConsentStore\<dispositivo> /s`). Astra escucha «Oye Astra»
 * todo el día: eso no es una llamada.
 */
export function deviceInUse(regOutput: string): boolean {
  for (const block of regOutput.replace(/\r\n/g, '\n').split(/\n(?=HKEY_)/)) {
    const key = block.split('\n')[0]!.trim()
    if (/#astra\.exe$/i.test(key)) continue
    const value = (name: string) => new RegExp(`${name}\\s+REG_QWORD\\s+0x([0-9a-f]+)`, 'i').exec(block)?.[1]
    const start = value('LastUsedTimeStart')
    if (start && !/^0+$/.test(start) && /^0*$/.test(value('LastUsedTimeStop') ?? '')) return true
  }
  return false
}
