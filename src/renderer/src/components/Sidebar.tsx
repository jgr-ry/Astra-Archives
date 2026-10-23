import { Clock, Folder, FolderPlus, Home, Keyboard, Settings, Star } from 'lucide-react'
import { useStore, type View } from '../state/store'
import { basename, samePath } from '../lib/format'
import { KINDS, KIND_TEXT } from '../lib/kinds'
import { BrandMark, KindIcon } from './art'

function isCurrent(view: View, target: View): boolean {
  if (view.type !== target.type) return false
  if (view.type === 'kind' && target.type === 'kind') return view.kind === target.kind
  if (view.type === 'folder' && target.type === 'folder') return samePath(view.path, target.path)
  return true
}

export function Sidebar() {
  const { state, actions } = useStore()
  const item = (target: View, icon: React.ReactNode, label: string, count?: number) => (
    <button
      className="side-item"
      aria-current={isCurrent(state.view, target) ? 'page' : undefined}
      onClick={() => actions.setView(target)}
      title={label}
    >
      {icon}
      <span className="label">{label}</span>
      {count !== undefined && count > 0 && <span className="count">{count}</span>}
    </button>
  )

  return (
    <aside className="sidebar" aria-label="Navegación">
      <div className="sidebar-brand">
        <BrandMark />
        Astra Archives
      </div>
      <nav className="sidebar-scroll">
        <div className="side-group">
          {item({ type: 'home' }, <Home size={16} />, 'Inicio')}
          {item({ type: 'recents' }, <Clock size={16} />, 'Recientes')}
          {item({ type: 'favorites' }, <Star size={16} />, 'Favoritos', state.library.favorites.length)}
        </div>

        <div className="side-group">
          <div className="side-heading">Tipos</div>
          {KINDS.map((k) => (
            <div key={k}>{item({ type: 'kind', kind: k }, <KindIcon kind={k} size={16} />, KIND_TEXT[k].many)}</div>
          ))}
        </div>

        <div className="side-group">
          <div className="side-heading">Carpetas</div>
          {state.library.folders.map((f) => (
            <div key={f}>{item({ type: 'folder', path: f }, <Folder size={16} />, basename(f) || f)}</div>
          ))}
          <button className="side-item muted" onClick={() => void actions.addFolder()}>
            <FolderPlus size={16} />
            <span className="label">Añadir carpeta</span>
          </button>
        </div>
      </nav>
      <div className="sidebar-foot">
        <button className="side-item" onClick={() => actions.setDialog({ type: 'shortcuts' })}>
          <Keyboard size={16} />
          <span className="label">Atajos de teclado</span>
          <kbd>F1</kbd>
        </button>
        <button className="side-item" onClick={() => actions.setDialog({ type: 'settings' })}>
          <Settings size={16} />
          <span className="label">Ajustes</span>
          <kbd>Ctrl ,</kbd>
        </button>
      </div>
    </aside>
  )
}
