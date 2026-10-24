import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, Home, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react'
import { setSidebarHidden, useSidebarHidden } from '../lib/sidebar'
import { useStore } from '../state/store'
import { KindIcon } from './art'
import { Menu, type MenuEntry } from './Menu'

export function TitleBar() {
  const { state, actions } = useStore()
  const activeTab = state.view.type === 'tab' ? state.view.id : null
  const onHomeSide = !activeTab
  const sidebarHidden = useSidebarHidden()
  const listRef = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState(false)
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; items: MenuEntry[]; label: string } | null>(null)

  // Si las pestañas no caben, la barra se desplaza en horizontal y aparece la lista de todas.
  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    const check = () => setOverflow(el.scrollWidth > el.clientWidth + 1)
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [state.tabs.length])

  // La pestaña activa siempre queda a la vista.
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('.tab[aria-selected="true"]')
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeTab, state.tabs.length])

  const tabMenu = (id: string, at: { x: number; y: number }) => {
    const i = state.tabs.findIndex((t) => t.id === id)
    const tab = state.tabs[i]
    if (!tab) return
    const others = state.tabs.filter((t) => t.id !== id).map((t) => t.id)
    const right = state.tabs.slice(i + 1).map((t) => t.id)
    const items: MenuEntry[] = [{ label: 'Cerrar', onSelect: () => actions.closeTab(id) }]
    if (others.length) items.push({ label: 'Cerrar las demás', onSelect: () => actions.closeTabs(others) })
    if (right.length) items.push({ label: 'Cerrar las de la derecha', onSelect: () => actions.closeTabs(right) })
    items.push({ label: 'Cerrar todas', onSelect: () => actions.closeTabs(state.tabs.map((t) => t.id)) })
    if (actions.canReopen()) items.push({ label: 'Reabrir la pestaña cerrada', onSelect: () => void actions.reopenClosed() })
    items.push('separator', { label: 'Mostrar en la carpeta', onSelect: () => actions.showInFolder(tab.file.path) })
    setMenu({ at, items, label: `Acciones de ${tab.file.name}` })
  }

  return (
    <header className="titlebar">
      <button
        className="tab-list sidebar-toggle"
        aria-label={sidebarHidden ? 'Mostrar la barra lateral' : 'Ocultar la barra lateral'}
        aria-pressed={!sidebarHidden}
        title={sidebarHidden ? 'Mostrar la barra lateral' : 'Ocultar la barra lateral'}
        onClick={() => setSidebarHidden(!sidebarHidden)}
      >
        {sidebarHidden ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
      </button>
      <button
        className="tab tab-home"
        aria-selected={onHomeSide}
        aria-current={onHomeSide ? 'page' : undefined}
        aria-label="Biblioteca"
        title="Biblioteca"
        onClick={() => {
          if (!onHomeSide) actions.setView({ type: 'home' })
        }}
      >
        <Home size={15} />
      </button>
      <div
        ref={listRef}
        className="tabs"
        role="tablist"
        aria-label="Archivos abiertos"
        onWheel={(e) => {
          if (!overflow || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
          e.currentTarget.scrollLeft += e.deltaY
        }}
      >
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
            onContextMenu={(e) => {
              e.preventDefault()
              tabMenu(t.id, { x: e.clientX, y: e.clientY })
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
      {overflow && (
        <button
          className="tab-list"
          aria-label="Todas las pestañas"
          title="Todas las pestañas"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setMenu({
              at: { x: r.left, y: r.bottom + 4 },
              label: 'Pestañas abiertas',
              items: state.tabs.map((t) => ({
                label: (t.dirty ? '• ' : '') + t.file.name,
                icon: <KindIcon kind={t.file.format.kind} size={14} />,
                onSelect: () => actions.setView({ type: 'tab', id: t.id })
              }))
            })
          }}
        >
          <ChevronDown size={15} />
        </button>
      )}
      <button className="search-trigger" onClick={() => actions.setDialog({ type: 'search' })} aria-label="Buscar">
        <Search size={14} />
        <span>Buscar</span>
        <kbd>Ctrl K</kbd>
      </button>
      {menu && <Menu at={menu.at} items={menu.items} label={menu.label} onClose={() => setMenu(null)} />}
    </header>
  )
}
