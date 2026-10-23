import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { FolderFile } from '@shared/types'
import { formatFromExtension } from '../formats/registry'

export interface ScanOptions {
  maxDepth?: number
  maxFiles?: number
  signal?: AbortSignal
}

const SKIP_DIRS = new Set(['node_modules', '$recycle.bin', 'system volume information', 'appdata', '.git'])

/**
 * Recorre una carpeta elegida por el usuario y devuelve los documentos compatibles.
 * Limita profundidad y número de resultados para no bloquear con carpetas enormes,
 * ignora archivos ocultos, temporales de Office (~$…) y los temporales propios (.~…).
 */
export async function scanFolder(root: string, options: ScanOptions = {}): Promise<FolderFile[]> {
  const maxDepth = options.maxDepth ?? 4
  const maxFiles = options.maxFiles ?? 5000
  const out: FolderFile[] = []

  async function walk(dir: string, depth: number): Promise<void> {
    if (out.length >= maxFiles || options.signal?.aborted) return
    let entries: import('node:fs').Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return // Sin permiso o desaparecida: se omite sin detener el escaneo.
    }
    for (const entry of entries) {
      if (out.length >= maxFiles || options.signal?.aborted) return
      const name = entry.name
      if (name.startsWith('.') || name.startsWith('~$')) continue
      const full = path.join(dir, name)
      if (entry.isDirectory()) {
        if (depth < maxDepth && !SKIP_DIRS.has(name.toLowerCase())) await walk(full, depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      const format = formatFromExtension(name)
      if (!format) continue
      const st = await fs.stat(full).catch(() => null)
      if (!st) continue
      out.push({
        path: full,
        name,
        relativePath: path.relative(root, full),
        kind: format.kind,
        size: st.size,
        modifiedAt: st.mtime.toISOString()
      })
    }
  }

  await walk(root, 0)
  return out.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
}
