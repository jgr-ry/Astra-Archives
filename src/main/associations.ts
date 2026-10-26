import { app, shell } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { log } from './log'

const run = promisify(execFile)

/**
 * Asociación de formatos con Windows, SOLO a petición del usuario (Ajustes).
 *
 * Se registra un ProgID por familia en HKEY_CURRENT_USER (sin permisos de administrador) y se añade a
 * «Abrir con» de cada extensión. No se cambia la aplicación predeterminada: Windows 10/11 no permite
 * hacerlo por programa, así que después se abre la página de Aplicaciones predeterminadas para que el
 * usuario lo decida. Quitar la asociación borra exactamente lo que se añadió.
 */

const PROGIDS: Record<string, { progId: string; label: string }> = {
  docx: { progId: 'AstraArchives.Documento', label: 'Documento (Astra Archives)' },
  xlsx: { progId: 'AstraArchives.Hoja', label: 'Hoja de cálculo (Astra Archives)' },
  csv: { progId: 'AstraArchives.Hoja', label: 'Hoja de cálculo (Astra Archives)' },
  pptx: { progId: 'AstraArchives.Presentacion', label: 'Presentación (Astra Archives)' },
  pdf: { progId: 'AstraArchives.PDF', label: 'PDF (Astra Archives)' }
}

const ROOT = 'HKCU\\Software\\Classes'

async function reg(args: string[]) {
  await run('reg.exe', args, { windowsHide: true })
}

export function associationsAvailable(): boolean {
  return process.platform === 'win32' && app.isPackaged
}

export async function isAssociated(): Promise<boolean> {
  if (!associationsAvailable()) return false
  try {
    await run('reg.exe', ['query', `${ROOT}\\AstraArchives.Documento\\shell\\open\\command`], { windowsHide: true })
    return true
  } catch {
    return false
  }
}

export async function associate(): Promise<void> {
  if (!associationsAvailable()) throw new Error('Solo disponible en la versión instalada para Windows')
  const exe = process.execPath
  const done = new Set<string>()
  for (const [ext, { progId, label }] of Object.entries(PROGIDS)) {
    if (!done.has(progId)) {
      await reg(['add', `${ROOT}\\${progId}`, '/ve', '/d', label, '/f'])
      await reg(['add', `${ROOT}\\${progId}\\DefaultIcon`, '/ve', '/d', `"${exe}",0`, '/f'])
      await reg(['add', `${ROOT}\\${progId}\\shell\\open\\command`, '/ve', '/d', `"${exe}" "%1"`, '/f'])
      done.add(progId)
    }
    await reg(['add', `${ROOT}\\.${ext}\\OpenWithProgids`, '/v', progId, '/t', 'REG_NONE', '/f'])
  }
  log('info', 'asociaciones', 'Formatos asociados a petición del usuario')
  // Que el usuario elija la predeterminada si quiere.
  await shell.openExternal('ms-settings:defaultapps').catch(() => undefined)
}

export async function dissociate(): Promise<void> {
  if (!associationsAvailable()) return
  const progIds = new Set(Object.values(PROGIDS).map((p) => p.progId))
  for (const [ext, { progId }] of Object.entries(PROGIDS)) {
    await reg(['delete', `${ROOT}\\.${ext}\\OpenWithProgids`, '/v', progId, '/f']).catch(() => undefined)
  }
  for (const progId of progIds) await reg(['delete', `${ROOT}\\${progId}`, '/f']).catch(() => undefined)
  log('info', 'asociaciones', 'Asociaciones de formatos eliminadas a petición del usuario')
}
