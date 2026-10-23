import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from 'react'
import type {
  AppInfo,
  AstraErrorPayload,
  DocKind,
  LibraryState,
  OpenedFile,
  RecoverySnapshot,
  Settings
} from '@shared/types'
import { basename, samePath } from '../lib/format'

export type View =
  | { type: 'home' }
  | { type: 'recents' }
  | { type: 'favorites' }
  | { type: 'kind'; kind: DocKind }
  | { type: 'folder'; path: string }
  | { type: 'tab'; id: string }

export interface Tab {
  id: string
  file: OpenedFile
  /** Cambio detectado fuera de la aplicación. */
  external?: 'changed' | 'deleted'
  /** Se incrementa al recargar para que la vista vuelva a leer el archivo. */
  revision: number
}

export interface Toast {
  id: number
  tone: 'info' | 'error' | 'success'
  title: string
  detail?: string
}

export type DialogState =
  | null
  | { type: 'trash'; path: string }
  | { type: 'rename'; path: string }
  | { type: 'settings' }
  | { type: 'search' }

interface State {
  ready: boolean
  info: AppInfo | null
  library: LibraryState
  settings: Settings | null
  recovery: RecoverySnapshot[]
  tabs: Tab[]
  view: View
  toasts: Toast[]
  dialog: DialogState
}

type Action =
  | { type: 'init'; info: AppInfo; library: LibraryState; settings: Settings; recovery: RecoverySnapshot[] }
  | { type: 'library'; library: LibraryState }
  | { type: 'settings'; settings: Settings }
  | { type: 'recovery'; recovery: RecoverySnapshot[] }
  | { type: 'view'; view: View }
  | { type: 'open-tab'; file: OpenedFile }
  | { type: 'replace-tab'; id: string; file: OpenedFile }
  | { type: 'close-tab'; id: string }
  | { type: 'external'; path: string; deleted: boolean }
  | { type: 'path-renamed'; from: string; to: string }
  | { type: 'toast'; toast: Toast }
  | { type: 'dismiss'; id: number }
  | { type: 'dialog'; dialog: DialogState }

const initial: State = {
  ready: false,
  info: null,
  library: { recents: [], favorites: [], folders: [] },
  settings: null,
  recovery: [],
  tabs: [],
  view: { type: 'home' },
  toasts: [],
  dialog: null
}

let tabSeq = 0

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'init': {
      const { type: _type, ...data } = action
      return { ...state, ready: true, ...data }
    }
    case 'library':
      return { ...state, library: action.library }
    case 'settings':
      return { ...state, settings: action.settings }
    case 'recovery':
      return { ...state, recovery: action.recovery }
    case 'view':
      return { ...state, view: action.view }
    case 'open-tab': {
      const existing = state.tabs.find((t) => samePath(t.file.path, action.file.path))
      if (existing) {
        return {
          ...state,
          tabs: state.tabs.map((t) =>
            t === existing ? { ...t, file: action.file, external: undefined, revision: t.revision + 1 } : t
          ),
          view: { type: 'tab', id: existing.id }
        }
      }
      const tab: Tab = { id: `t${++tabSeq}`, file: action.file, revision: 0 }
      return { ...state, tabs: [...state.tabs, tab], view: { type: 'tab', id: tab.id } }
    }
    case 'replace-tab':
      return {
        ...state,
        tabs: state.tabs.map((t) =>
          t.id === action.id ? { ...t, file: action.file, external: undefined, revision: t.revision + 1 } : t
        )
      }
    case 'close-tab': {
      const idx = state.tabs.findIndex((t) => t.id === action.id)
      if (idx < 0) return state
      const tabs = state.tabs.filter((t) => t.id !== action.id)
      let view = state.view
      if (view.type === 'tab' && view.id === action.id) {
        const neighbour = tabs[idx] ?? tabs[idx - 1]
        view = neighbour ? { type: 'tab', id: neighbour.id } : { type: 'home' }
      }
      return { ...state, tabs, view }
    }
    case 'external':
      return {
        ...state,
        tabs: state.tabs.map((t) =>
          samePath(t.file.path, action.path) ? { ...t, external: action.deleted ? 'deleted' : 'changed' } : t
        )
      }
    case 'path-renamed':
      return {
        ...state,
        tabs: state.tabs.map((t) =>
          samePath(t.file.path, action.from)
            ? { ...t, file: { ...t.file, path: action.to, name: basename(action.to) } }
            : t
        )
      }
    case 'toast':
      return { ...state, toasts: [...state.toasts.slice(-2), action.toast] }
    case 'dismiss':
      return { ...state, toasts: state.toasts.filter((t) => t.id !== action.id) }
    case 'dialog':
      return { ...state, dialog: action.dialog }
  }
}

function useActions(state: State, dispatch: React.Dispatch<Action>) {
  const api = window.astra
  const stateRef = useRef(state)
  stateRef.current = state
  const toastSeq = useRef(0)

  return useMemo(() => {
    const toast = (tone: Toast['tone'], title: string, detail?: string) => {
      const id = ++toastSeq.current
      dispatch({ type: 'toast', toast: { id, tone, title, detail } })
      setTimeout(() => dispatch({ type: 'dismiss', id }), tone === 'error' ? 9000 : 4500)
    }
    const fail = (title: string, error: AstraErrorPayload) => toast('error', title, error.message)

    const openPaths = async (paths: string[]) => {
      for (const p of paths) {
        const res = await api.files.open(p)
        if (!res.ok) {
          fail(`No se ha podido abrir «${basename(p)}»`, res.error)
          continue
        }
        dispatch({ type: 'open-tab', file: res.value })
        void api.files.watch(res.value.path, res.value.stamp)
        for (const w of res.value.warnings) toast('info', res.value.name, w)
      }
    }

    return {
      toast,
      dismissToast: (id: number) => dispatch({ type: 'dismiss', id }),
      setView: (view: View) => dispatch({ type: 'view', view }),
      setDialog: (dialog: DialogState) => dispatch({ type: 'dialog', dialog }),
      openPaths,

      async openWithDialog() {
        const res = await api.files.openDialog()
        if (!res.ok) return fail('No se ha podido abrir el selector de archivos', res.error)
        await openPaths(res.value)
      },

      async create(kind: DocKind) {
        const res = await api.files.create(kind)
        if (!res.ok) return fail('No se ha podido crear el archivo', res.error)
        if (!res.value) return // Cancelado por el usuario.
        dispatch({ type: 'open-tab', file: res.value })
        void api.files.watch(res.value.path, res.value.stamp)
        toast('success', `Creado «${res.value.name}»`)
      },

      async reloadTab(id: string) {
        const tab = stateRef.current.tabs.find((t) => t.id === id)
        if (!tab) return
        const res = await api.files.open(tab.file.path)
        if (!res.ok) return fail(`No se ha podido recargar «${tab.file.name}»`, res.error)
        dispatch({ type: 'replace-tab', id, file: res.value })
        void api.files.watch(res.value.path, res.value.stamp)
      },

      closeTab(id: string) {
        const tab = stateRef.current.tabs.find((t) => t.id === id)
        if (tab) void api.files.unwatch(tab.file.path)
        dispatch({ type: 'close-tab', id })
      },

      async rename(path: string, newName: string): Promise<string | null> {
        const res = await api.files.rename(path, newName)
        if (!res.ok) return res.error.message
        dispatch({ type: 'path-renamed', from: path, to: res.value })
        const tab = stateRef.current.tabs.find((t) => samePath(t.file.path, path))
        if (tab) void api.files.watch(res.value, tab.file.stamp)
        toast('success', `Renombrado a «${basename(res.value)}»`)
        return null
      },

      async duplicate(path: string) {
        const res = await api.files.duplicate(path)
        if (!res.ok) return fail('No se ha podido duplicar', res.error)
        toast('success', `Creada «${basename(res.value)}»`)
      },

      async trash(path: string) {
        const res = await api.files.trash(path)
        if (!res.ok) return fail('No se ha podido mover a la papelera', res.error)
        for (const t of stateRef.current.tabs) if (samePath(t.file.path, path)) dispatch({ type: 'close-tab', id: t.id })
        toast('success', `«${basename(path)}» está en la papelera`, 'Puedes recuperarlo desde la Papelera de reciclaje.')
      },

      toggleFavorite: (path: string, favorite: boolean) => void api.library.setFavorite(path, favorite),
      removeRecent: (path: string) => void api.library.removeRecent(path),
      showInFolder: (path: string) => void api.files.showInFolder(path),

      async addFolder() {
        const res = await api.library.addFolder()
        if (!res.ok) return fail('No se ha podido añadir la carpeta', res.error)
        if (res.value) dispatch({ type: 'view', view: { type: 'folder', path: res.value } })
      },

      removeFolder(path: string) {
        void api.library.removeFolder(path)
        const v = stateRef.current.view
        if (v.type === 'folder' && samePath(v.path, path)) dispatch({ type: 'view', view: { type: 'home' } })
      },

      async updateSettings(patch: Partial<Settings>) {
        dispatch({ type: 'settings', settings: await api.settings.update(patch) })
      },

      async discardRecovery(id: string) {
        await api.recovery.discard(id)
        dispatch({ type: 'recovery', recovery: await api.recovery.list() })
      }
    }
  }, [api, dispatch])
}

export type Actions = ReturnType<typeof useActions>

const Ctx = createContext<{ state: State; actions: Actions } | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initial)
  const actions = useActions(state, dispatch)

  useEffect(() => {
    const api = window.astra
    let alive = true
    void (async () => {
      const [info, library, settings, recovery] = await Promise.all([
        api.app.info(),
        api.library.get(),
        api.settings.get(),
        api.recovery.list()
      ])
      if (!alive) return
      dispatch({ type: 'init', info, library, settings, recovery })
      const pending = await api.app.takePendingOpens()
      if (pending.length) await actions.openPaths(pending)
    })()
    const offs = [
      api.library.onChange((library) => dispatch({ type: 'library', library })),
      api.settings.onChange((settings) => dispatch({ type: 'settings', settings })),
      api.files.onExternalChange((e) => dispatch({ type: 'external', path: e.path, deleted: e.deleted })),
      api.app.onOpenRequest((paths) => void actions.openPaths(paths))
    ]
    return () => {
      alive = false
      offs.forEach((off) => off())
    }
  }, [actions])

  return <Ctx.Provider value={{ state, actions }}>{children}</Ctx.Provider>
}

export function useStore() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useStore fuera de StoreProvider')
  return ctx
}

/** Atajo para comprobar si una ruta está marcada como favorita. */
export function useIsFavorite() {
  const { state } = useStore()
  return useCallback((p: string) => state.library.favorites.some((f) => samePath(f, p)), [state.library.favorites])
}
