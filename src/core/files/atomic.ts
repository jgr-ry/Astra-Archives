import { createHash, randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { FileStamp, FileVersion } from '@shared/types'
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

const VERSION_NAME = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z(\.[a-z0-9]{1,10})?$/i

/** Versiones anteriores de un archivo, de la más reciente a la más antigua. */
export async function listVersions(versionsDir: string, filePath: string): Promise<FileVersion[]> {
  const folder = versionFolderFor(versionsDir, filePath)
  const names = await fs.readdir(folder).catch(() => [] as string[])
  const out: FileVersion[] = []
  for (const id of names) {
    const m = VERSION_NAME.exec(id)
    if (!m) continue
    const st = await fs.stat(path.join(folder, id)).catch(() => null)
    if (!st?.isFile()) continue
    out.push({ id, savedAt: `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`, size: st.size })
  }
  return out.sort((a, b) => (a.id < b.id ? 1 : -1))
}

/** Contenido de una versión. El identificador debe ser uno de los que devuelve listVersions. */
export async function readVersion(versionsDir: string, filePath: string, id: string): Promise<Uint8Array> {
  if (!VERSION_NAME.test(id)) throw new AstraError('not-found', 'Esa versión no existe.')
  try {
    return new Uint8Array(await fs.readFile(path.join(versionFolderFor(versionsDir, filePath), id)))
  } catch {
    throw new AstraError('not-found', 'Esa versión ya no existe.')
  }
}

/** Al renombrar un archivo, su historial de versiones pasa a la nueva ruta. */
export async function moveVersions(versionsDir: string, from: string, to: string) {
  const a = versionFolderFor(versionsDir, from)
  const b = versionFolderFor(versionsDir, to)
  if (a === b) return
  const exists = await fs.stat(a).then(() => true, () => false)
  if (!exists || (await fs.stat(b).then(() => true, () => false))) return
  await fs.rename(a, b)
  await fs.writeFile(path.join(b, 'origen.txt'), path.resolve(to), 'utf8')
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
