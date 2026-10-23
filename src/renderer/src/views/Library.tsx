import { useCallback, useEffect, useMemo, useState } from 'react'
import { FolderMinus, FolderOpen, Plus, RefreshCw } from 'lucide-react'
import type { DocKind, FolderFile } from '@shared/types'
import { useStore } from '../state/store'
import { basename, samePath } from '../lib/format'
import { KIND_TEXT } from '../lib/kinds'
import { FileList, type FileRowData } from '../components/FileList'
import { KindFilter } from './Home'

export function RecentsView() {
  const { state } = useStore()
  const [filter, setFilter] = useState<DocKind | 'all'>('all')
  const files = state.library.recents
    .filter((r) => filter === 'all' || r.kind === filter)
    .map((r) => ({ path: r.path, name: r.name, kind: r.kind, date: r.lastOpenedAt, isRecent: true }))
  return (
    <div className="page">
      <div className="page-head">
        <h1 className="page-title">Recientes</h1>
        <KindFilter value={filter} onChange={setFilter} />
      </div>
      {files.length ? (
        <FileList files={files} dateLabel="Abierto por última vez" />
      ) : (
        <div className="empty">
          <p>Todavía no hay archivos recientes{filter === 'all' ? '' : ' de este tipo'}.</p>
        </div>
      )}
    </div>
  )
}

export function FavoritesView() {
  const { state } = useStore()
  const files: FileRowData[] = state.library.favorites.map((p) => {
    const recent = state.library.recents.find((r) => samePath(r.path, p))
    return { path: p, name: basename(p), kind: recent?.kind ?? kindFromName(p), date: recent?.lastOpenedAt }
  })
  return (
    <div className="page">
      <div className="page-head">
        <h1 className="page-title">Favoritos</h1>
      </div>
      {files.length ? (
        <FileList files={files} dateLabel="Abierto por última vez" />
      ) : (
        <div className="empty">
          <p>Marca un archivo con la estrella para tenerlo siempre a mano aquí.</p>
        </div>
      )}
    </div>
  )
}

function kindFromName(p: string): DocKind {
  const ext = p.split('.').pop()?.toLowerCase()
  if (ext === 'xlsx' || ext === 'csv' || ext === 'ods' || ext === 'xls') return 'spreadsheet'
  if (ext === 'pptx' || ext === 'odp' || ext === 'ppt') return 'presentation'
  if (ext === 'pdf') return 'pdf'
  return 'document'
}

/** Escanea las carpetas de la biblioteca. Compartido por la vista de carpeta, la de tipo y la búsqueda. */
export function useFolderFiles(folders: string[]) {
  const [files, setFiles] = useState<FolderFile[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const key = folders.join('\n')

  const load = useCallback(async () => {
    setFiles(null)
    setError(null)
    const all: FolderFile[] = []
    for (const folder of folders) {
      const res = await window.astra.library.scanFolder(folder)
      if (res.ok) all.push(...res.value)
      else setError(res.error.message)
    }
    setFiles(all.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)))
  }, [key])

  useEffect(() => {
    void load()
  }, [load])

  return { files, error, reload: load }
}

export function FolderView({ path }: { path: string }) {
  const { actions } = useStore()
  const folders = useMemo(() => [path], [path])
  const { files, error, reload } = useFolderFiles(folders)
  const [filter, setFilter] = useState<DocKind | 'all'>('all')
  const rows = (files ?? [])
    .filter((f) => filter === 'all' || f.kind === filter)
    .map((f) => ({ path: f.path, name: f.name, kind: f.kind, date: f.modifiedAt, detail: f.relativePath }))

  return (
    <div className="page">
      <div className="page-head">
        <div style={{ minWidth: 0 }}>
          <h1 className="page-title">{basename(path)}</h1>
          <div style={{ color: 'var(--text-2)', marginTop: 4 }}>{path}</div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-ghost" onClick={() => void reload()} title="Volver a leer la carpeta">
            <RefreshCw size={15} />
            Actualizar
          </button>
          <button className="btn btn-ghost" onClick={() => actions.removeFolder(path)} title="No borra nada del disco">
            <FolderMinus size={15} />
            Quitar de la barra
          </button>
        </div>
      </div>
      <div className="section-head" style={{ marginTop: 0 }}>
        <h2 className="section-title">
          {files ? `${rows.length} ${rows.length === 1 ? 'archivo' : 'archivos'}` : 'Leyendo la carpeta…'}
        </h2>
        <KindFilter value={filter} onChange={setFilter} />
      </div>
      {error && <div className="notice" style={{ marginBottom: 12 }}><p>{error}</p></div>}
      {files && rows.length === 0 ? (
        <div className="empty">
          <p>Esta carpeta no contiene documentos, hojas, presentaciones ni PDF compatibles.</p>
        </div>
      ) : (
        <FileList files={rows} dateLabel="Modificado" />
      )}
    </div>
  )
}

export function KindView({ kind }: { kind: DocKind }) {
  const { state, actions } = useStore()
  const { files } = useFolderFiles(state.library.folders)
  const text = KIND_TEXT[kind]
  const recents = state.library.recents
    .filter((r) => r.kind === kind)
    .map((r) => ({ path: r.path, name: r.name, kind: r.kind, date: r.lastOpenedAt, isRecent: true }))
  const inFolders = (files ?? [])
    .filter((f) => f.kind === kind && !recents.some((r) => samePath(r.path, f.path)))
    .map((f) => ({ path: f.path, name: f.name, kind: f.kind, date: f.modifiedAt }))

  return (
    <div className="page">
      <div className="page-head">
        <h1 className="page-title">{text.many}</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" onClick={() => void actions.openWithDialog()}>
            <FolderOpen size={15} />
            Abrir
          </button>
          <button className="btn btn-primary" onClick={() => void actions.create(kind)}>
            <Plus size={15} />
            {text.newAction}
          </button>
        </div>
      </div>
      <div className="section-head" style={{ marginTop: 0 }}>
        <h2 className="section-title">Abiertos recientemente</h2>
      </div>
      {recents.length ? (
        <FileList files={recents} dateLabel="Abierto por última vez" />
      ) : (
        <div className="empty">
          <p>Aún no has abierto ningún archivo de este tipo.</p>
        </div>
      )}
      {state.library.folders.length > 0 && (
        <>
          <div className="section-head">
            <h2 className="section-title">En tus carpetas</h2>
          </div>
          {files === null ? (
            <p style={{ color: 'var(--text-2)' }}>Leyendo tus carpetas…</p>
          ) : inFolders.length ? (
            <FileList files={inFolders} dateLabel="Modificado" />
          ) : (
            <div className="empty">
              <p>No hay más archivos de este tipo en tus carpetas.</p>
            </div>
          )}
        </>
      )}
    </div>
  )
}
