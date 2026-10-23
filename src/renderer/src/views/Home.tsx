import { useMemo, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import type { DocKind } from '@shared/types'
import { useStore } from '../state/store'
import { greeting } from '../lib/format'
import { KINDS, KIND_EXT, KIND_TEXT } from '../lib/kinds'
import { PaperArt } from '../components/art'
import { FileList } from '../components/FileList'
import { Templates } from '../components/Templates'

export function CreateRow() {
  const { actions } = useStore()
  return (
    <div className="create-row">
      {KINDS.map((kind) => (
        <button
          key={kind}
          className="create-tile"
          style={{ ['--kind' as string]: KIND_TEXT[kind].color }}
          onClick={() => void actions.create(kind)}
        >
          <span className="create-paper">
            <PaperArt kind={kind} />
          </span>
          <span className="create-label">
            {KIND_TEXT[kind].blank}
            <span className="create-sub">Archivo {KIND_EXT[kind]}</span>
          </span>
        </button>
      ))}
    </div>
  )
}

export function KindFilter({ value, onChange }: { value: DocKind | 'all'; onChange: (v: DocKind | 'all') => void }) {
  const options: { id: DocKind | 'all'; label: string }[] = [
    { id: 'all', label: 'Todos' },
    ...KINDS.map((k) => ({ id: k, label: KIND_TEXT[k].many }))
  ]
  return (
    <div className="segmented" role="group" aria-label="Filtrar por tipo">
      {options.map((o) => (
        <button key={o.id} aria-pressed={value === o.id} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Home() {
  const { state, actions } = useStore()
  const [filter, setFilter] = useState<DocKind | 'all'>('all')
  const recents = useMemo(
    () =>
      state.library.recents
        .filter((r) => filter === 'all' || r.kind === filter)
        .slice(0, 12)
        .map((r) => ({ path: r.path, name: r.name, kind: r.kind, date: r.lastOpenedAt, isRecent: true })),
    [state.library.recents, filter]
  )

  return (
    <div className="page">
      <div className="page-head">
        <h1 className="page-title">{greeting()}</h1>
        <button className="btn" onClick={() => void actions.openWithDialog()}>
          <FolderOpen size={15} />
          Abrir archivo
          <kbd>Ctrl O</kbd>
        </button>
      </div>

      <CreateRow />

      <Templates />

      <div className="section-head">
        <h2 className="section-title">Recientes</h2>
        {state.library.recents.length > 0 && <KindFilter value={filter} onChange={setFilter} />}
      </div>

      {state.library.recents.length === 0 ? (
        <div className="empty">
          <p>Aquí aparecerán los archivos que abras o crees. Empieza con una hoja en blanco o abre uno de tu equipo.</p>
          <button className="btn btn-primary" onClick={() => void actions.openWithDialog()}>
            Abrir archivo
          </button>
        </div>
      ) : recents.length === 0 ? (
        <div className="empty">
          <p>No has abierto ningún archivo de este tipo últimamente.</p>
        </div>
      ) : (
        <FileList files={recents} dateLabel="Abierto por última vez" />
      )}
    </div>
  )
}
