import { app } from 'electron'
import { appendFileSync, mkdirSync, renameSync, statSync, existsSync, rmSync } from 'node:fs'
import path from 'node:path'

/**
 * Registro de diagnóstico local: errores y avisos de la aplicación en
 * %APPDATA%/Astra Archives/registros/astra.log (rota a 2 MB, guarda 3 archivos).
 * Nunca se envía a ningún sitio y nunca contiene el contenido de los documentos.
 */

const MAX_BYTES = 2 * 1024 * 1024
const KEEP = 3
let dir: string | null = null

export function logDir(): string {
  if (!dir) {
    dir = path.join(app.getPath('userData'), 'registros')
    mkdirSync(dir, { recursive: true })
  }
  return dir
}

function rotate(file: string) {
  try {
    if (!existsSync(file) || statSync(file).size < MAX_BYTES) return
    rmSync(`${file}.${KEEP}`, { force: true })
    for (let i = KEEP - 1; i >= 1; i--) {
      if (existsSync(`${file}.${i}`)) renameSync(`${file}.${i}`, `${file}.${i + 1}`)
    }
    renameSync(file, `${file}.1`)
  } catch {
    // Si no se puede rotar, se sigue escribiendo en el mismo archivo.
  }
}

/** Quita rutas personales del texto: C:\Users\<nombre>\ → C:\Users\…\ */
function scrub(text: string): string {
  return text.replace(/([\\/](?:Users|home)[\\/])[^\\/\s]+/gi, '$1…')
}

export function log(level: 'info' | 'warn' | 'error', source: string, message: string, detail?: unknown) {
  const line = [
    new Date().toISOString(),
    level.toUpperCase().padEnd(5),
    `[${source}]`,
    scrub(message),
    detail === undefined ? '' : scrub(detail instanceof Error ? `${detail.message}\n${detail.stack ?? ''}` : String(detail))
  ]
    .join(' ')
    .trim()
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  try {
    const file = path.join(logDir(), 'astra.log')
    rotate(file)
    appendFileSync(file, line + '\n', 'utf8')
  } catch {
    // El registro nunca debe tumbar la aplicación.
  }
}

/** Captura errores no controlados del proceso principal. */
export function installCrashLogging() {
  process.on('uncaughtException', (err) => log('error', 'main', 'Excepción no controlada', err))
  process.on('unhandledRejection', (reason) => log('error', 'main', 'Promesa rechazada sin controlar', reason))
  app.on('render-process-gone', (_e, _wc, details) =>
    log('error', 'renderer', `El proceso de la interfaz terminó: ${details.reason} (código ${details.exitCode})`)
  )
  app.on('child-process-gone', (_e, details) =>
    log('warn', 'child', `Proceso auxiliar terminado: ${details.type} ${details.reason}`)
  )
}
