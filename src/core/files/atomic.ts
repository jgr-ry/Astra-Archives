import { createHash, randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { FileStamp } from '@shared/types'
import { AstraError, toAstraError } from '../errors'

const RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES'])

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms))
}

/**
 * En Windows, el antivirus o el indexador pueden retener un archivo unos milisegundos
 * justo después de escribirlo. Se reintenta un número corto de veces antes de rendirse.
 */
async function withRetry<T>(fn: () => Promise<T>, attempts = 5): Promise<T> {
  let last: unknown
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn()
    } catch (err) {
      last = err
      const code = (err as NodeJS.ErrnoException).code
      if (!code || !RETRYABLE.has(code)) throw err
      await sleep(40 * (i + 1))
    }
  }
  throw last
}

export async function stampOf(filePath: string): Promise<FileStamp> {
  const st = await fs.stat(filePath)
  return { mtimeMs: Math.floor(st.mtimeMs), size: st.size }
}

export function sameStamp(a: FileStamp, b: FileStamp): boolean {
  return a.mtimeMs === b.mtimeMs && a.size === b.size
}

export interface AtomicWriteOptions {
  /** Si se indica, falla con 'conflict' cuando el archivo ha cambiado en disco desde esa huella. */
  expectedStamp?: FileStamp
  /** Si es false y el destino existe, falla con 'exists' (nunca sobrescribe). */
  overwrite?: boolean
  /** Carpeta donde guardar la versión anterior antes de reemplazarla. */
  versionsDir?: string
  versionsToKeep?: number
}

/** Carpeta de versiones de un archivo concreto: estable para la misma ruta. */
export function versionFolderFor(versionsDir: string, filePath: string): string {
  const hash = createHash('sha256').update(path.resolve(filePath).toLowerCase()).digest('hex').slice(0, 16)
  return path.join(versionsDir, hash)
}

async function keepPreviousVersion(target: string, versionsDir: string, keep: number) {
  const folder = versionFolderFor(versionsDir, target)
  await fs.mkdir(folder, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const ext = path.extname(target)
  await fs.copyFile(target, path.join(folder, `${stamp}${ext}`))
  await fs.writeFile(path.join(folder, 'origen.txt'), path.resolve(target), 'utf8')
  const entries = (await fs.readdir(folder)).filter((f) => f !== 'origen.txt').sort()
  for (const old of entries.slice(0, Math.max(0, entries.length - keep))) {
    await fs.rm(path.join(folder, old), { force: true })
  }
}

/**
 * Escritura atómica: se escribe un temporal en la MISMA carpeta (mismo volumen),
 * se fuerza a disco y se renombra sobre el destino. Si algo falla a mitad,
 * el archivo original queda intacto y el temporal se elimina.
 */
export async function atomicWrite(target: string, data: Uint8Array | string, options: AtomicWriteOptions = {}) {
  const dir = path.dirname(target)
  const base = path.basename(target)
  const tmp = path.join(dir, `.~${base}.${randomBytes(4).toString('hex')}.tmp`)

  let exists = true
  try {
    const current = await stampOf(target)
    if (options.overwrite === false) throw new AstraError('exists', 'Ya existe un archivo con ese nombre.')
    if (options.expectedStamp && !sameStamp(current, options.expectedStamp)) {
      throw new AstraError(
        'conflict',
        'El archivo ha cambiado en el disco desde que lo abriste. Elige si quieres sobrescribirlo o guardar una copia.'
      )
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') exists = false
    else throw toAstraError(err)
  }

  try {
    const handle = await fs.open(tmp, 'wx')
    try {
      await handle.writeFile(data)
      await handle.sync()
    } finally {
      await handle.close()
    }
    if (exists && options.versionsDir) {
      await keepPreviousVersion(target, options.versionsDir, Math.max(1, options.versionsToKeep ?? 10))
    }
    await withRetry(() => fs.rename(tmp, target))
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    throw toAstraError(err)
  }
  return stampOf(target)
}

/** Elimina temporales huérfanos de escrituras interrumpidas (p. ej. un corte de luz). */
export async function cleanupStaleTemps(dir: string, olderThanMs = 60 * 60 * 1000): Promise<number> {
  let removed = 0
  const now = Date.now()
  for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
    if (!/^\.~.+\.[0-9a-f]{8}\.tmp$/.test(name)) continue
    const full = path.join(dir, name)
    const st = await fs.stat(full).catch(() => null)
    if (st && now - st.mtimeMs > olderThanMs) {
      await fs.rm(full, { force: true })
      removed++
    }
  }
  return removed
}
