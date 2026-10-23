import { useState } from 'react'
import { Copy, FolderOpen, MoreHorizontal, PenLine, Star, Trash2, X, ExternalLink } from 'lucide-react'
import type { DocKind } from '@shared/types'
import { useIsFavorite, useStore } from '../state/store'
import { dirname, relativeDate } from '../lib/format'
import { KindIcon } from './art'
import { Menu, type MenuEntry } from './Menu'

export interface FileRowData {
  path: string
  name: string
  kind: DocKind
  /** ISO 8601: última apertura o modificación. */
  date?: string
  /** Texto secundario; por defecto, la carpeta. */
  detail?: string
  /** Si la fila viene de «Recientes», ofrece quitarla de la lista. */
  isRecent?: boolean
}

export function FileList({ files, dateLabel }: { files: FileRowData[]; dateLabel: string }) {
  const { actions } = useStore()
  const isFavorite = useIsFavorite()
  const [menu, setMenu] = useState<{ path: string; x: number; y: number } | null>(null)

  const menuFor = (f: FileRowData): MenuEntry[] => {
    const fav = isFavorite(f.path)
    return [
      { label: 'Abrir', icon: <ExternalLink size={15} />, onSelect: () => void actions.openPaths([f.path]) },
      { label: 'Mostrar en la carpeta', icon: <FolderOpen size={15} />, onSelect: () => actions.showInFolder(f.path) },
      {
        label: fav ? 'Quitar de favoritos' : 'Añadir a favoritos',
        icon: <Star size={15} />,
        onSelect: () => actions.toggleFavorite(f.path, !fav)
      },
      'separator',
      {
        label: 'Renombrar…',
        icon: <PenLine size={15} />,
        onSelect: () => actions.setDialog({ type: 'rename', path: f.path })
      },
      { label: 'Duplicar', icon: <Copy size={15} />, onSelect: () => void actions.duplicate(f.path) },
      ...(f.isRecent
        ? [{ label: 'Quitar de recientes', icon: <X size={15} />, onSelect: () => actions.removeRecent(f.path) }]
        : []),
      'separator',
      {
        label: 'Mover a la papelera…',
        icon: <Trash2 size={15} />,
        danger: true,
        onSelect: () => actions.setDialog({ type: 'trash', path: f.path })
      }
    ]
  }

  const current = menu ? files.find((f) => f.path === menu.path) : undefined

  return (
    <>
      <ul className="file-list" aria-label="Archivos">
        {files.map((f) => {
          const fav = isFavorite(f.path)
          return (
            <li
              key={f.path}
              className="file-row"
              onContextMenu={(e) => {
                e.preventDefault()
                setMenu({ path: f.path, x: e.clientX, y: e.clientY })
              }}
            >
              <button
                className="open-area"
                aria-label={`Abrir ${f.name}`}
                onClick={() => void actions.openPaths([f.path])}
              />
              <KindIcon kind={f.kind} size={24} />
              <div className="file-name">
                <strong>{f.name}</strong>
                {/* El texto va en RTL para que, si no cabe, se recorte el principio de la ruta y no la carpeta final. */}
                <span>
                  <bdi>{f.detail ?? dirname(f.path)}</bdi>
                </span>
              </div>
              <span className="file-date" title={dateLabel}>
                {f.date ? relativeDate(f.date) : ''}
              </span>
              <div className="row-actions">
                <button
                  className="icon-btn"
                  aria-pressed={fav}
                  aria-label={fav ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                  title={fav ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                  onClick={() => actions.toggleFavorite(f.path, !fav)}
                >
                  <Star size={15} fill={fav ? 'currentColor' : 'none'} />
                </button>
                <button
                  className="icon-btn"
                  aria-label={`Más acciones para ${f.name}`}
                  aria-haspopup="menu"
                  aria-expanded={menu?.path === f.path}
                  title="Más acciones"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect()
                    setMenu({ path: f.path, x: r.right - 210, y: r.bottom + 4 })
                  }}
                >
                  <MoreHorizontal size={16} />
                </button>
              </div>
            </li>
          )
        })}
      </ul>
      {menu && current && (
        <Menu
          at={{ x: menu.x, y: menu.y }}
          items={menuFor(current)}
          label={`Acciones para ${current.name}`}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  )
}
