import { Home, Search, X } from 'lucide-react'
import { useStore } from '../state/store'
import { KindIcon } from './art'

export function TitleBar() {
  const { state, actions } = useStore()
  const activeTab = state.view.type === 'tab' ? state.view.id : null
  const onHomeSide = !activeTab

  return (
    <header className="titlebar">
      <div className="tabs" role="tablist" aria-label="Archivos abiertos">
        <button
          role="tab"
          className="tab tab-home"
          aria-selected={onHomeSide}
          aria-label="Biblioteca"
          title="Biblioteca"
          onClick={() => {
            if (!onHomeSide) actions.setView({ type: 'home' })
          }}
        >
          <Home size={15} />
        </button>
        {state.tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            className="tab"
            aria-selected={activeTab === t.id}
            title={t.file.path}
            onClick={() => actions.setView({ type: 'tab', id: t.id })}
            onAuxClick={(e) => {
              if (e.button === 1) actions.closeTab(t.id)
            }}
          >
            <KindIcon kind={t.file.format.kind} size={15} />
            <span className="tab-name">{t.file.name}</span>
            {t.dirty && <span className="tab-dot tab-dirty" title="Cambios sin guardar" />}
            {t.external && !t.dirty && <span className="tab-dot" title="Cambiado fuera de la aplicación" />}
            <span
              className="tab-close"
              role="button"
              aria-label={`Cerrar ${t.file.name}`}
              onClick={(e) => {
                e.stopPropagation()
                actions.closeTab(t.id)
              }}
            >
              <X size={13} />
            </span>
          </button>
        ))}
      </div>
      <button className="search-trigger" onClick={() => actions.setDialog({ type: 'search' })} aria-label="Buscar">
        <Search size={14} />
        <span>Buscar</span>
        <kbd>Ctrl K</kbd>
      </button>
    </header>
  )
}
