import path from 'node:path'
import type { DocKind, LibraryEntry, LibraryState } from '@shared/types'

export const MAX_RECENTS = 50

export const emptyLibrary = (): LibraryState => ({ recents: [], favorites: [], folders: [] })

/** Compara rutas como lo hace Windows: sin distinguir mayúsculas ni separadores. */
export function samePath(a: string, b: string): boolean {
  const norm = (p: string) => path.resolve(p).replace(/[\\/]+/g, '/').toLowerCase()
  return norm(a) === norm(b)
}

export function touchRecent(lib: LibraryState, filePath: string, kind: DocKind, now = new Date()): LibraryState {
  const entry: LibraryEntry = {
    path: filePath,
    name: path.basename(filePath),
    kind,
    lastOpenedAt: now.toISOString(),
    favorite: lib.favorites.some((f) => samePath(f, filePath))
  }
  const rest = lib.recents.filter((r) => !samePath(r.path, filePath))
  return { ...lib, recents: [entry, ...rest].slice(0, MAX_RECENTS) }
}

export function removeRecent(lib: LibraryState, filePath: string): LibraryState {
  return { ...lib, recents: lib.recents.filter((r) => !samePath(r.path, filePath)) }
}

export function setFavorite(lib: LibraryState, filePath: string, favorite: boolean): LibraryState {
  const favorites = lib.favorites.filter((f) => !samePath(f, filePath))
  if (favorite) favorites.unshift(filePath)
  return {
    ...lib,
    favorites,
    recents: lib.recents.map((r) => (samePath(r.path, filePath) ? { ...r, favorite } : r))
  }
}

/** Mantiene recientes y favoritos coherentes cuando un archivo cambia de nombre o se mueve. */
export function renamePath(lib: LibraryState, from: string, to: string): LibraryState {
  return {
    ...lib,
    favorites: lib.favorites.map((f) => (samePath(f, from) ? to : f)),
    recents: lib.recents.map((r) => (samePath(r.path, from) ? { ...r, path: to, name: path.basename(to) } : r))
  }
}

export function forgetPath(lib: LibraryState, filePath: string): LibraryState {
  return {
    ...lib,
    favorites: lib.favorites.filter((f) => !samePath(f, filePath)),
    recents: lib.recents.filter((r) => !samePath(r.path, filePath))
  }
}

export function addFolder(lib: LibraryState, folder: string): LibraryState {
  if (lib.folders.some((f) => samePath(f, folder))) return lib
  return { ...lib, folders: [...lib.folders, folder] }
}

export function removeFolder(lib: LibraryState, folder: string): LibraryState {
  return { ...lib, folders: lib.folders.filter((f) => !samePath(f, folder)) }
}

/** Repara un estado leído del disco (versión antigua, edición manual, archivo truncado…). */
export function sanitizeLibrary(raw: unknown): LibraryState {
  const lib = emptyLibrary()
  if (!raw || typeof raw !== 'object') return lib
  const r = raw as Partial<LibraryState>
  const kinds: DocKind[] = ['document', 'spreadsheet', 'presentation', 'pdf']
  if (Array.isArray(r.favorites)) lib.favorites = r.favorites.filter((f): f is string => typeof f === 'string')
  if (Array.isArray(r.folders)) lib.folders = r.folders.filter((f): f is string => typeof f === 'string')
  if (Array.isArray(r.recents)) {
    lib.recents = r.recents
      .filter(
        (e): e is LibraryEntry =>
          !!e && typeof e.path === 'string' && kinds.includes(e.kind) && typeof e.lastOpenedAt === 'string'
      )
      .map((e) => ({ ...e, name: path.basename(e.path), favorite: lib.favorites.some((f) => samePath(f, e.path)) }))
      .slice(0, MAX_RECENTS)
  }
  return lib
}

/** Una ruta es accesible si el usuario la abrió, la marcó o está dentro de una carpeta que añadió. */
export function isPathGranted(lib: LibraryState, granted: Iterable<string>, filePath: string): boolean {
  for (const g of granted) if (samePath(g, filePath)) return true
  if (lib.recents.some((r) => samePath(r.path, filePath))) return true
  if (lib.favorites.some((f) => samePath(f, filePath))) return true
  const target = path.resolve(filePath).toLowerCase()
  return lib.folders.some((folder) => {
    const root = path.resolve(folder).toLowerCase()
    const rel = path.relative(root, target)
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
  })
}
