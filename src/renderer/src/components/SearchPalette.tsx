import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Download, FileDown, FolderOpen, FolderPlus, History, Keyboard, Moon, PanelLeft, Printer, Save, Search, Settings as SettingsIcon, Sun } from 'lucide-react'
import type { DocKind } from '@shared/types'
import { useStore } from '../state/store'
import { basename, dirname } from '../lib/format'
import { setSidebarHidden, useSidebarHidden } from '../lib/sidebar'
import { fuzzyMatch } from '../lib/search'
import { KINDS, KIND_TEXT } from '../lib/kinds'
import { useFolderFiles } from '../views/Library'
import { KindIcon } from './art'
import { Modal } from './Dialogs'

interface Item {
  id: string
  group: 'Acciones' | 'Archivos'
  label: string
  meta?: string
  icon: ReactNode
  run: () => void
  score: number
  indices: number[]
}

function Highlight({ text, indices }: { text: string; indices: number[] }) {
  if (!indices.length) return <>{text}</>
  const set = new Set(indices)
  return (
    <>
      {[...text].map((ch, i) => (set.has(i) ? <mark key={i}>{ch}</mark> : <Fragment key={i}>{ch}</Fragment>))}
    </>
  )
}

/** Búsqueda global (Ctrl K): archivos recientes, favoritos y de tus carpetas, más las acciones principales. */
export function SearchPalette() {
  const { state, actions } = useStore()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const { files: folderFiles } = useFolderFiles(state.library.folders)
  const close = () => actions.setDialog(null)
  const dark = document.documentElement.dataset['theme'] === 'dark'
  const sidebarHidden = useSidebarHidden()
  const activeTab = state.view.type === 'tab' ? state.tabs.find((t) => state.view.type === 'tab' && t.id === state.view.id) : undefined

  const items = useMemo(() => {
    const out: Item[] = []
    const add = (base: Omit<Item, 'score' | 'indices'>, haystack = base.label) => {
      const m = fuzzyMatch(query, haystack)
      if (!m) return
      out.push({ ...base, score: m.score, indices: haystack === base.label ? m.indices : [] })
    }

    const actionsList: Omit<Item, 'score' | 'indices'>[] = [
      ...KINDS.map((k: DocKind) => ({
        id: `new-${k}`,
        group: 'Acciones' as const,
        label: KIND_TEXT[k].newAction,
        icon: <KindIcon kind={k} size={18} />,
        run: () => void actions.create(k)
      })),
      { id: 'open', group: 'Acciones', label: 'Abrir archivo…', icon: <FolderOpen size={17} />, run: () => void actions.openWithDialog() },
      { id: 'folder', group: 'Acciones', label: 'Añadir carpeta…', icon: <FolderPlus size={17} />, run: () => void actions.addFolder() },
      {
        id: 'theme',
        group: 'Acciones',
        label: dark ? 'Usar tema claro' : 'Usar tema oscuro',
        icon: dark ? <Sun size={17} /> : <Moon size={17} />,
        run: () => void actions.updateSettings({ theme: dark ? 'light' : 'dark' })
      },
      { id: 'settings', group: 'Acciones', label: 'Ajustes', icon: <SettingsIcon size={17} />, run: () => actions.setDialog({ type: 'settings' }) },
      { id: 'shortcuts', group: 'Acciones', label: 'Atajos de teclado', icon: <Keyboard size={17} />, run: () => actions.setDialog({ type: 'shortcuts' }) },
      {
        id: 'sidebar',
        group: 'Acciones',
        label: sidebarHidden ? 'Mostrar la barra lateral' : 'Ocultar la barra lateral',
        icon: <PanelLeft size={17} />,
        run: () => setSidebarHidden(!sidebarHidden)
      }
    ]
    // Acciones sobre el archivo que se está viendo.
    if (activeTab) {
      const id = activeTab.id
      const name = activeTab.file.name
      actionsList.unshift(
        { id: 'save', group: 'Acciones', label: `Guardar «${name}»`, icon: <Save size={17} />, run: () => void actions.save(id) },
        { id: 'save-as', group: 'Acciones', label: 'Guardar como…', icon: <Download size={17} />, run: () => void actions.saveAs(id) },
        { id: 'pdf', group: 'Acciones', label: 'Exportar a PDF…', icon: <FileDown size={17} />, run: () => void actions.exportPdf(id) },
        { id: 'print', group: 'Acciones', label: 'Imprimir…', icon: <Printer size={17} />, run: () => void actions.print(id) },
        { id: 'versions', group: 'Acciones', label: 'Versiones anteriores…', icon: <History size={17} />, run: () => actions.setDialog({ type: 'versions', tabId: id }) }
      )
    }
    for (const a of actionsList) add(a)

    // Conjunto de rutas normalizadas: con carpetas de miles de archivos, comparar una a una con
    // todas las anteriores costaba millones de operaciones por tecla.
    const seen = new Set<string>()
    const addFile = (path: string, kind: DocKind) => {
      const key = path.replace(/[\\/]+/g, '/').toLowerCase()
      if (seen.has(key)) return
      seen.add(key)
      add({
        id: `file-${path}`,
        group: 'Archivos',
        label: basename(path),
        meta: dirname(path),
        icon: <KindIcon kind={kind} size={18} />,
        run: () => void actions.openPaths([path])
      })
    }
    for (const r of state.library.recents) addFile(r.path, r.kind)
    for (const f of folderFiles ?? []) addFile(f.path, f.kind)

    // Sin consulta: las acciones primero y los recientes en su orden. Con consulta: por relevancia.
    if (query.trim()) out.sort((a, b) => b.score - a.score)
    const actionsOut = out.filter((i) => i.group === 'Acciones').slice(0, query.trim() ? 4 : 8)
    const filesOut = out.filter((i) => i.group === 'Archivos').slice(0, 40)
    return query.trim() ? [...filesOut, ...actionsOut] : [...actionsOut, ...filesOut]
  }, [query, state.library.recents, folderFiles, actions, dark, sidebarHidden, activeTab])

  useEffect(() => setSelected(0), [query])
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const run = (item: Item | undefined) => {
    if (!item) return
    close()
    item.run()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelected((s) => Math.min(items.length - 1, s + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelected((s) => Math.max(0, s - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      run(items[selected])
    }
  }

  let lastGroup = ''
  return (
    <Modal onClose={close} label="Buscar">
      <div className="palette" onKeyDown={onKeyDown}>
        <div className="palette-input">
          <Search size={18} />
          <input
            autoFocus
            placeholder="Busca archivos o acciones"
            aria-label="Buscar archivos o acciones"
            aria-controls="palette-results"
            aria-activedescendant={items[selected] ? `pi-${selected}` : undefined}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {folderFiles === null && state.library.folders.length > 0 && (
            <span style={{ fontSize: 12 }}>Leyendo carpetas…</span>
          )}
        </div>
        <div className="palette-results" id="palette-results" role="listbox" ref={list}>
          {items.length === 0 && (
            <div className="palette-empty">
              Nada coincide con «{query}». {state.library.folders.length === 0 && 'Añade una carpeta para buscar también dentro de ella.'}
            </div>
          )}
          {items.map((item, i) => {
            const header = item.group !== lastGroup ? item.group : null
            lastGroup = item.group
            return (
              <Fragment key={item.id}>
                {header && <div className="palette-group">{header}</div>}
                <button
                  id={`pi-${i}`}
                  role="option"
                  className="palette-item"
                  aria-selected={i === selected}
                  onMouseMove={() => setSelected(i)}
                  onClick={() => run(item)}
                  tabIndex={-1}
                >
                  {item.icon}
                  <span>
                    <Highlight text={item.label} indices={item.indices} />
                  </span>
                  {item.meta && <span className="meta">{item.meta}</span>}
                </button>
              </Fragment>
            )
          })}
        </div>
      </div>
    </Modal>
  )
}
