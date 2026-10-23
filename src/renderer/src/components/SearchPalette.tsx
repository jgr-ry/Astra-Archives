import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { FolderOpen, FolderPlus, Moon, Search, Settings as SettingsIcon, Sun } from 'lucide-react'
import type { DocKind } from '@shared/types'
import { useStore } from '../state/store'
import { basename, dirname, samePath } from '../lib/format'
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
      { id: 'settings', group: 'Acciones', label: 'Ajustes', icon: <SettingsIcon size={17} />, run: () => actions.setDialog({ type: 'settings' }) }
    ]
    for (const a of actionsList) add(a)

    const seen: string[] = []
    const addFile = (path: string, kind: DocKind) => {
      if (seen.some((s) => samePath(s, path))) return
      seen.push(path)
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
  }, [query, state.library.recents, folderFiles, actions, dark])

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
