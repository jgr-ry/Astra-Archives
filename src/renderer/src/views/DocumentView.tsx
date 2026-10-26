import { Suspense, useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Download, FileDown, FolderOpen, History, MoreHorizontal, Printer, RefreshCw, Save, Star, X } from 'lucide-react'
import { registerEditorHandle, useIsFavorite, useStore, type Tab } from '../state/store'
import { KindIcon } from '../components/art'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { Menu } from '../components/Menu'
import { EDITORS } from '../modules/registry'
import type { EditorHandle } from '../modules/types'

function ExternalBanner({ tab }: { tab: Tab }) {
  const { actions } = useStore()
  if (!tab.external) return null
  return (
    <div className="notice doc-banner" role="status">
      <AlertTriangle size={16} style={{ flex: 'none', marginTop: 2 }} />
      <p>
        {tab.external === 'deleted'
          ? 'El archivo se ha borrado o movido fuera de Astra Archives.'
          : tab.dirty
            ? 'El archivo ha cambiado fuera de Astra Archives y tú tienes cambios sin guardar. Al guardar podrás elegir qué versión conservar.'
            : 'El archivo ha cambiado fuera de Astra Archives. Lo que ves puede estar desactualizado.'}
      </p>
      {tab.external === 'deleted' ? (
        tab.dirty ? (
          <button className="btn" onClick={() => void actions.saveAs(tab.id)}>
            <Save size={14} /> Guardar como…
          </button>
        ) : (
          <button className="btn" onClick={() => actions.closeTab(tab.id)}>
            <X size={14} /> Cerrar pestaña
          </button>
        )
      ) : (
        !tab.dirty && (
          <button className="btn" onClick={() => void actions.reloadTab(tab.id)}>
            <RefreshCw size={14} /> Recargar
          </button>
        )
      )}
    </div>
  )
}

/** Barra común de todos los editores: nombre, estado de guardado y acciones de archivo. */
function DocBar({ tab }: { tab: Tab }) {
  const { actions } = useStore()
  const isFavorite = useIsFavorite()
  const fav = isFavorite(tab.file.path)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  return (
    <div className="doc-bar">
      <KindIcon kind={tab.file.format.kind} size={22} />
      <div className="doc-bar-title">
        <strong title={tab.file.path}>{tab.file.name}</strong>
        <span className={tab.dirty ? 'unsaved' : undefined}>{tab.dirty ? 'Cambios sin guardar' : 'Guardado'}</span>
      </div>
      <button
        className={`btn ${tab.dirty ? 'btn-primary' : 'btn-ghost'}`}
        onClick={() => void actions.save(tab.id)}
        title="Guardar (Ctrl S)"
      >
        <Save size={15} />
        Guardar
      </button>
      <button
        className="icon-btn"
        aria-label="Más opciones de archivo"
        aria-haspopup="menu"
        aria-expanded={!!menu}
        title="Más opciones"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setMenu({ x: r.right - 230, y: r.bottom + 4 })
        }}
      >
        <MoreHorizontal size={17} />
      </button>
      {menu && (
        <Menu
          at={menu}
          label="Opciones de archivo"
          onClose={() => setMenu(null)}
          items={[
            { label: 'Guardar como…', icon: <Download size={15} />, onSelect: () => void actions.saveAs(tab.id) },
            { label: 'Exportar a PDF…', icon: <FileDown size={15} />, onSelect: () => void actions.exportPdf(tab.id) },
            { label: 'Imprimir…', icon: <Printer size={15} />, onSelect: () => void actions.print(tab.id) },
            'separator',
            { label: 'Versiones anteriores…', icon: <History size={15} />, onSelect: () => actions.setDialog({ type: 'versions', tabId: tab.id }) },
            {
              label: fav ? 'Quitar de favoritos' : 'Añadir a favoritos',
              icon: <Star size={15} />,
              onSelect: () => actions.toggleFavorite(tab.file.path, !fav)
            },
            { label: 'Mostrar en la carpeta', icon: <FolderOpen size={15} />, onSelect: () => actions.showInFolder(tab.file.path) }
          ]}
        />
      )}
    </div>
  )
}

function EditorHost({ tab }: { tab: Tab }) {
  const { actions } = useStore()
  const [bytes, setBytes] = useState<Uint8Array | null>(tab.initialBytes ?? null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (tab.initialBytes) return
    let alive = true
    void window.astra.files.readBytes(tab.file.path).then((res) => {
      if (!alive) return
      if (res.ok) setBytes(res.value)
      else setError(res.error.message)
    })
    return () => {
      alive = false
    }
  }, [tab.file.path, tab.initialBytes])

  const register = useCallback((h: EditorHandle | null) => registerEditorHandle(tab.id, h), [tab.id])
  const setDirty = useCallback((d: boolean) => actions.setDirty(tab.id, d), [actions, tab.id])

  if (error) {
    return (
      <div className="pdf-message">
        <div className="dialog" role="alert">
          <h2>No se puede abrir el archivo</h2>
          <p>{error}</p>
        </div>
      </div>
    )
  }
  if (!bytes) return <div className="pdf-message" aria-busy="true">Abriendo…</div>
  const Editor = EDITORS[tab.file.format.kind]
  return (
    <Suspense fallback={<div className="pdf-message" aria-busy="true">Cargando el editor…</div>}>
      <Editor tab={tab} bytes={bytes} setDirty={setDirty} register={register} services={actions.services} />
    </Suspense>
  )
}

const EDITOR_NAMES = {
  document: 'el editor de documentos',
  spreadsheet: 'el editor de hojas de cálculo',
  presentation: 'el editor de presentaciones',
  pdf: 'el editor de PDF'
} as const

export function DocumentView({ tab, hidden = false }: { tab: Tab; hidden?: boolean }) {
  const { actions } = useStore()
  return (
    <div className="doc-view" style={hidden ? { display: 'none' } : undefined} aria-hidden={hidden || undefined} data-tab={tab.id}>
      <DocBar tab={tab} />
      <ExternalBanner tab={tab} />
      <div className="doc-body">
        <ErrorBoundary
          key={`${tab.id}:${tab.revision}`}
          what={EDITOR_NAMES[tab.file.format.kind]}
          onRetry={() => void actions.reloadTab(tab.id)}
        >
          <EditorHost tab={tab} />
        </ErrorBoundary>
      </div>
    </div>
  )
}
