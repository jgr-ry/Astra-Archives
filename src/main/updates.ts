import { app, net } from 'electron'
import type { UpdateInfo } from '@shared/types'
import { isNewer } from '@core/version'
import { log } from './log'

/**
 * Comprobación de actualizaciones. Es la ÚNICA función de la aplicación que usa Internet, y solo se
 * ejecuta cuando el usuario la pide o si activó la comprobación automática en Ajustes.
 *
 * Consulta la última versión publicada en GitHub (HTTPS) y, si es más nueva, ofrece abrir la página de
 * descarga en el navegador. No descarga ni ejecuta nada por su cuenta: el usuario instala el
 * instalador oficial. Las versiones se publican como Releases del propio repositorio: mientras sea
 * privado, GitHub responde 404 a las copias instaladas y no verán las versiones nuevas.
 */

export const RELEASES_REPO = 'jgr-ry/Astra-Archives'
const API = `https://api.github.com/repos/${RELEASES_REPO}/releases/latest`

export async function checkForUpdates(): Promise<UpdateInfo> {
  const current = app.getVersion()
  try {
    const res = await net.fetch(API, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': `AstraArchives/${current}` }
    })
    if (res.status === 404) return { status: 'unavailable', current, message: 'Todavía no hay versiones publicadas.' }
    if (!res.ok) return { status: 'error', current, message: `El servidor de actualizaciones respondió ${res.status}.` }
    const data = (await res.json()) as { tag_name?: string; html_url?: string; name?: string; body?: string }
    const latest = String(data.tag_name ?? '').replace(/^v/i, '')
    const url = typeof data.html_url === 'string' && data.html_url.startsWith('https://github.com/') ? data.html_url : undefined
    if (!latest) return { status: 'error', current, message: 'La respuesta no indica ninguna versión.' }
    if (isNewer(latest, current)) {
      return { status: 'available', current, latest, url, notes: typeof data.body === 'string' ? data.body.slice(0, 4000) : undefined }
    }
    return { status: 'current', current, latest }
  } catch (err) {
    log('warn', 'actualizaciones', 'No se pudo comprobar si hay actualizaciones', err)
    return { status: 'error', current, message: 'No se ha podido conectar. Comprueba tu conexión a Internet.' }
  }
}
