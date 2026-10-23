import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { DocKind, RecoverySnapshot } from '@shared/types'
import { atomicWrite } from './atomic'

/**
 * Almacén de recuperación: mientras un documento tiene cambios sin guardar, el editor
 * envía instantáneas periódicas. Si la aplicación se cierra de golpe, al volver a abrirla
 * se ofrecen estas instantáneas. Al guardar o descartar el documento, su instantánea se borra.
 *
 * Cada instantánea son dos archivos: `<id>.json` (metadatos) y `<id>.bin` (contenido).
 * Los metadatos se escriben DESPUÉS del contenido: una instantánea sin .json no existe.
 */

interface SnapshotMeta extends Omit<RecoverySnapshot, 'size'> {
  format: string
}

const ID_RE = /^[a-z0-9-]{8,64}$/

function assertId(id: string) {
  if (!ID_RE.test(id)) throw new Error(`Identificador de recuperación no válido: ${id}`)
}

export async function saveSnapshot(
  dir: string,
  snap: { id: string; originalPath: string | null; title: string; kind: DocKind; format: string },
  data: Uint8Array,
  now = new Date()
): Promise<void> {
  assertId(snap.id)
  await fs.mkdir(dir, { recursive: true })
  await atomicWrite(path.join(dir, `${snap.id}.bin`), data)
  const meta: SnapshotMeta = { ...snap, savedAt: now.toISOString() }
  await atomicWrite(path.join(dir, `${snap.id}.json`), JSON.stringify(meta, null, 2))
}

export async function listSnapshots(dir: string): Promise<RecoverySnapshot[]> {
  const names = await fs.readdir(dir).catch(() => [] as string[])
  const out: RecoverySnapshot[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const id = name.slice(0, -5)
    if (!ID_RE.test(id)) continue
    try {
      const meta = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')) as SnapshotMeta
      const st = await fs.stat(path.join(dir, `${id}.bin`))
      out.push({
        id,
        originalPath: meta.originalPath ?? null,
        title: String(meta.title ?? 'Sin título'),
        kind: meta.kind,
        savedAt: meta.savedAt,
        size: st.size
      })
    } catch {
      // Metadatos ilegibles o contenido ausente: no es una instantánea válida.
    }
  }
  return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt))
}

export async function readSnapshot(dir: string, id: string): Promise<Uint8Array> {
  assertId(id)
  return new Uint8Array(await fs.readFile(path.join(dir, `${id}.bin`)))
}

export async function discardSnapshot(dir: string, id: string): Promise<void> {
  assertId(id)
  // Primero los metadatos: si se interrumpe aquí, ya no se ofrece una instantánea a medias.
  await fs.rm(path.join(dir, `${id}.json`), { force: true })
  await fs.rm(path.join(dir, `${id}.bin`), { force: true })
}
