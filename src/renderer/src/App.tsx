import { useEffect, type ReactNode } from 'react'
import { useStore } from './state/store'
import { Sidebar } from './components/Sidebar'
import { TitleBar } from './components/TitleBar'
import { useSidebarHidden } from './lib/sidebar'
import { RenameDialog, Toasts, TrashDialog } from './components/Dialogs'
import { SearchPalette } from './components/SearchPalette'
import { SettingsDialog } from './components/SettingsDialog'
import { ConflictDialog, RecoveryDialog, UnsavedDialog, VersionsDialog } from './components/FileDialogs'
import { ShortcutsDialog } from './components/ShortcutsDialog'
import { Home } from './views/Home'
import { FavoritesView, FolderView, KindView, RecentsView } from './views/Library'
import { DocumentView } from './views/DocumentView'

/** Aplica tema y acento al documento, y avisa a Windows para el color de los botones de la ventana. */
function useAppearance() {
  const { state } = useStore()
  const settings = state.settings
  useEffect(() => {
    if (!settings) return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = settings.theme === 'dark' || (settings.theme === 'system' && media.matches)
      document.documentElement.dataset['theme'] = dark ? 'dark' : 'light'
      window.astra.app.setTitleBarTheme({ dark })
    }
    apply()
    document.documentElement.style.setProperty('--accent', settings.accent)
    // Texto blanco o negro sobre el acento según su luminosidad.
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(settings.accent.slice(i, i + 2), 16) / 255) as [number, number, number]
    const lum = 0.2126 * r ** 2.2 + 0.7152 * g ** 2.2 + 0.0722 * b ** 2.2
    document.documentElement.style.setProperty('--accent-fg', lum > 0.45 ? '#1d1d1f' : '#ffffff')
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [settings])

  useEffect(() => {
    if (state.info?.mica) document.documentElement.classList.add('mica')
  }, [state.info])
}

/** Abrir archivos arrastrándolos desde el Explorador a la ventana. */
function useFileDrop() {
  const { actions } = useStore()
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files')
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    }
    const drop = (e: DragEvent) => {
      // Si un editor ya lo ha atendido (p. ej. una imagen en un documento), no se abre.
      if (!hasFiles(e) || e.defaultPrevented) return
      e.preventDefault()
      const files = [...(e.dataTransfer?.files ?? [])]
      if (files.length) void actions.openDropped(files)
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [actions])
}

function useShortcuts() {
  const { state, actions } = useStore()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault()
        actions.setDialog({ type: 'shortcuts' })
        return
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const key = e.key.toLowerCase()
      if (key === 'k') {
        e.preventDefault()
        actions.setDialog(state.dialog?.type === 'search' ? null : { type: 'search' })
      } else if (key === 'o') {
        e.preventDefault()
        void actions.openWithDialog()
      } else if (key === ',') {
        e.preventDefault()
        actions.setDialog({ type: 'settings' })
      } else if (key === 's' && state.view.type === 'tab') {
        e.preventDefault()
        if (e.shiftKey) void actions.saveAs(state.view.id)
        else void actions.save(state.view.id)
      } else if (key === 'p' && state.view.type === 'tab') {
        e.preventDefault()
        void actions.print(state.view.id)
      } else if (key === 't' && e.shiftKey) {
        e.preventDefault()
        void actions.reopenClosed()
      } else if (key === 'w' && state.view.type === 'tab') {
        e.preventDefault()
        actions.closeTab(state.view.id)
      }
    }
    // Ctrl Tab cambia de pestaña aunque el foco esté en un campo de texto (en las hojas de cálculo
    // siempre lo está). Se atiende en la fase de captura para que ningún editor lo use como Tab.
    const onTabKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !e.ctrlKey || e.altKey || e.metaKey) return
      e.preventDefault()
      e.stopPropagation()
      const order = ['home', ...state.tabs.map((t) => t.id)]
      const cur = state.view.type === 'tab' ? state.view.id : 'home'
      const next = order[(order.indexOf(cur) + (e.shiftKey ? -1 : 1) + order.length) % order.length]!
      actions.setView(next === 'home' ? { type: 'home' } : { type: 'tab', id: next })
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keydown', onTabKey, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keydown', onTabKey, true)
    }
  }, [state.view, state.tabs, state.dialog, actions])
}

function Content() {
  const { state } = useStore()
  const v = state.view
  // Las pestañas abiertas siguen montadas aunque no se vean: al volver a una se conserva todo
  // (cambios sin guardar, deshacer, posición, selección), como en cualquier editor de escritorio.
  const activeTab = v.type === 'tab' ? v.id : null
  const tabs = state.tabs.map((tab) => <DocumentView key={tab.id} tab={tab} hidden={tab.id !== activeTab} />)
  let page: ReactNode = null
  switch (v.type) {
    case 'home':
      page = <Home />
      break
    case 'recents':
      page = <RecentsView />
      break
    case 'favorites':
      page = <FavoritesView />
      break
    case 'kind':
      page = <KindView kind={v.kind} />
      break
    case 'folder':
      page = <FolderView key={v.path} path={v.path} />
      break
    case 'tab':
      if (!state.tabs.some((t) => t.id === v.id)) page = <Home />
      break
  }
  return (
    <>
      {page}
      {tabs}
    </>
  )
}

export function App() {
  const { state } = useStore()
  useAppearance()
  useShortcuts()
  useFileDrop()
  const sidebarHidden = useSidebarHidden()
  if (!state.ready) return null
  const d = state.dialog
  return (
    <div className={`shell${sidebarHidden ? ' sidebar-hidden' : ''}`}>
      {!sidebarHidden && <Sidebar />}
      <div className="main">
        <TitleBar />
        <main className="content">
          <Content />
        </main>
      </div>
      {d?.type === 'trash' && <TrashDialog path={d.path} />}
      {d?.type === 'rename' && <RenameDialog path={d.path} />}
      {d?.type === 'settings' && <SettingsDialog />}
      {d?.type === 'search' && <SearchPalette />}
      {d?.type === 'unsaved' && <UnsavedDialog tabIds={d.tabIds} closingWindow={d.closingWindow} />}
      {d?.type === 'conflict' && <ConflictDialog tabId={d.tabId} />}
      {d?.type === 'recovery' && <RecoveryDialog />}
      {d?.type === 'versions' && <VersionsDialog tabId={d.tabId} />}
      {d?.type === 'shortcuts' && <ShortcutsDialog />}
      <Toasts />
    </div>
  )
}
