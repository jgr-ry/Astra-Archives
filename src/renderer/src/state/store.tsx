import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from 'react'
import type {
  AppInfo,
  AstraErrorPayload,
  DocKind,
  LibraryState,
  FileStamp,
  FileVersion,
  OpenedFile,
  RecoverySnapshot,
  Settings
} from '@shared/types'
import { basename, releasePage, samePath, versionDate } from '../lib/format'
import type { EditorHandle, EditorServices } from '../modules/types'

/**
 * Funciones de guardado de cada editor, por pestaña. Fuera del estado de React porque
 * son funciones vivas del editor montado, no datos que haya que pintar.
 */
const editorHandles = new Map<string, EditorHandle>()
/** Rutas de las últimas pestañas cerradas (Ctrl Mayús T las reabre). */
const closedPaths: string[] = []

export function registerEditorHandle(tabId: string, handle: EditorHandle | null) {
  if (handle) editorHandles.set(tabId, handle)
  else editorHandles.delete(tabId)
}

const newRecoveryId = () => `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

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
  /** Cambios sin guardar. */
  dirty: boolean
  /** Contenido inicial distinto del archivo en disco (al restaurar una copia de recuperación). */
  initialBytes?: Uint8Array
  /** Identificador de su copia de recuperación. */
  recoveryId: string
}

export interface Toast {
  id: number
  tone: 'info' | 'error' | 'success'
  title: string
  detail?: string
  action?: { label: string; run: () => void }
}

export type DialogState =
  | null
  | { type: 'trash'; path: string }
  | { type: 'rename'; path: string }
  | { type: 'settings' }
  | { type: 'search' }
  | { type: 'unsaved'; tabIds: string[]; closingWindow: boolean }
  | { type: 'conflict'; tabId: string }
  | { type: 'recovery' }
  | { type: 'shortcuts' }
  | { type: 'versions'; tabId: string }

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
  | { type: 'open-tab'; file: OpenedFile; initialBytes?: Uint8Array; recoveryId?: string }
  | { type: 'dirty'; id: string; dirty: boolean }
  /** `dirty`: se siguió editando mientras se guardaba, así que quedan cambios pendientes. */
  | { type: 'saved'; id: string; stamp: FileStamp; path?: string; dirty: boolean }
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
      if (existing && existing.dirty) {
        // Ya está abierto con cambios: no se recarga para no perderlos.
        return { ...state, view: { type: 'tab', id: existing.id } }
      }
      if (existing) {
        return {
          ...state,
          tabs: state.tabs.map((t) =>
            t === existing
              ? {
                  ...t,
                  file: action.file,
                  external: undefined,
                  revision: t.revision + 1,
                  initialBytes: action.initialBytes,
                  dirty: !!action.initialBytes,
                  recoveryId: action.recoveryId ?? t.recoveryId
                }
              : t
          ),
          view: { type: 'tab', id: existing.id }
        }
      }
      const tab: Tab = {
        id: `t${++tabSeq}`,
        file: action.file,
        revision: 0,
        dirty: !!action.initialBytes,
        initialBytes: action.initialBytes,
        recoveryId: action.recoveryId ?? newRecoveryId()
      }
      return { ...state, tabs: [...state.tabs, tab], view: { type: 'tab', id: tab.id } }
    }
    case 'replace-tab':
      return {
        ...state,
        tabs: state.tabs.map((t) =>
          t.id === action.id
            ? { ...t, file: action.file, external: undefined, revision: t.revision + 1, dirty: false, initialBytes: undefined }
            : t
        )
      }
    case 'dirty':
      return {
        ...state,
        tabs: state.tabs.map((t) => (t.id === action.id && t.dirty !== action.dirty ? { ...t, dirty: action.dirty } : t))
      }
    case 'saved':
      return {
        ...state,
        tabs: state.tabs.map((t) =>
          t.id === action.id
            ? {
                ...t,
                dirty: action.dirty,
                external: undefined,
                file: {
                  ...t.file,
                  stamp: action.stamp,
                  ...(action.path ? { path: action.path, name: basename(action.path) } : {})
                }
              }
            : t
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
    const toast = (tone: Toast['tone'], title: string, detail?: string, action?: Toast['action']) => {
      const id = ++toastSeq.current
      dispatch({ type: 'toast', toast: { id, tone, title, detail, action } })
      setTimeout(() => dispatch({ type: 'dismiss', id }), action ? 15000 : tone === 'error' ? 9000 : 4500)
      if (tone === 'error') api.app.logError(title, detail)
    }
    const fail = (title: string, error: AstraErrorPayload) => toast('error', title, error.message)

    const openPaths = async (paths: string[]) => {
      for (const p of paths) {
        const res = await api.files.open(p)
        if (!res.ok) {
          const inLibrary = stateRef.current.library.recents.some((r) => samePath(r.path, p))
          if (res.error.code === 'not-found' && inLibrary) {
            toast('error', `No se ha podido abrir «${basename(p)}»`, res.error.message, {
              label: 'Quitar de recientes',
              run: () => void api.library.removeRecent(p)
            })
          } else fail(`No se ha podido abrir «${basename(p)}»`, res.error)
          continue
        }
        dispatch({ type: 'open-tab', file: res.value })
        void api.files.watch(res.value.path, res.value.stamp)
        for (const w of res.value.warnings) toast('info', res.value.name, w)
      }
    }

    const tabById = (id: string) => stateRef.current.tabs.find((t) => t.id === id)

    const serialize = async (tab: Tab): Promise<Uint8Array | null> => {
      const handle = editorHandles.get(tab.id)
      if (!handle) {
        toast('error', 'El editor todavía se está cargando', 'Espera un momento y vuelve a intentarlo.')
        return null
      }
      try {
        return await handle.serialize()
      } catch (err) {
        toast('error', `No se ha podido preparar «${tab.file.name}» para guardarlo`, String(err))
        return null
      }
    }

    /** Cambios hechos en cada pestaña: comparándolos se sabe si se editó mientras se guardaba. */
    const edits = new Map<string, number>()
    const editsOf = (id: string) => edits.get(id) ?? 0

    /** Los guardados de una misma pestaña van de uno en uno: a la vez parecerían un conflicto. */
    const saving = new Map<string, Promise<unknown>>()
    const inTurn = (id: string, task: () => Promise<boolean>): Promise<boolean> => {
      const run = (saving.get(id) ?? Promise.resolve()).then(task)
      const settled = run.catch(() => undefined).then(() => {
        if (saving.get(id) === settled) saving.delete(id)
      })
      saving.set(id, settled)
      return run
    }

    /** Anota el guardado y espera a que la pestaña lo refleje, para que el siguiente parta de ahí. */
    const markSaved = async (tab: Tab, stamp: FileStamp, editsAtStart: number, path?: string) => {
      const dirty = editsOf(tab.id) !== editsAtStart
      dispatch({ type: 'saved', id: tab.id, stamp, path, dirty })
      if (!dirty) void api.recovery.discard(tab.recoveryId)
      for (let i = 0; i < 50 && tabById(tab.id) && tabById(tab.id)?.file.stamp !== stamp; i++) {
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
    }

    const saveNow = async (id: string, force = false): Promise<boolean> => {
      const tab = tabById(id)
      if (!tab) return false
      await editorHandles.get(id)?.settle?.()
      const before = editsOf(id)
      const data = await serialize(tab)
      if (!data) return false
      const res = await api.files.save(tab.file.path, data, force ? null : tab.file.stamp)
      if (!res.ok) {
        if (res.error.code === 'conflict') dispatch({ type: 'dialog', dialog: { type: 'conflict', tabId: id } })
        else fail(`No se ha podido guardar «${tab.file.name}»`, res.error)
        return false
      }
      await markSaved(tab, res.value, before)
      toast('success', `Guardado «${tab.file.name}»`)
      return true
    }

    /** Guarda en el mismo archivo. `force` sobrescribe aunque haya cambiado fuera. Devuelve si se guardó. */
    const save = (id: string, force = false) => inTurn(id, () => saveNow(id, force))

    const saveAsNow = async (id: string): Promise<boolean> => {
      const tab = tabById(id)
      if (!tab) return false
      await editorHandles.get(id)?.settle?.()
      const before = editsOf(id)
      const data = await serialize(tab)
      if (!data) return false
      const f = tab.file.format
      const res = await api.files.saveAs(
        { title: 'Guardar como', defaultName: tab.file.name, filters: [{ name: f.label, extensions: [f.extension] }] },
        data
      )
      if (!res.ok) {
        fail('No se ha podido guardar', res.error)
        return false
      }
      if (!res.value) return false
      void api.files.unwatch(tab.file.path)
      await markSaved(tab, res.value.stamp, before, res.value.path)
      void api.files.watch(res.value.path, res.value.stamp)
      toast('success', `Guardado como «${res.value.name}»`)
      return true
    }

    const saveAs = (id: string) => inTurn(id, () => saveAsNow(id))

    const reloadTab = async (id: string) => {
      const tab = stateRef.current.tabs.find((t) => t.id === id)
      if (!tab) return
      const res = await api.files.open(tab.file.path)
      if (!res.ok) return fail(`No se ha podido recargar «${tab.file.name}»`, res.error)
      dispatch({ type: 'replace-tab', id, file: res.value })
      void api.files.watch(res.value.path, res.value.stamp)
    }

    const closeTabNow = (id: string) => {
      const tab = tabById(id)
      if (tab) {
        closedPaths.push(tab.file.path)
        if (closedPaths.length > 20) closedPaths.shift()
        void api.files.unwatch(tab.file.path)
        void api.recovery.discard(tab.recoveryId)
      }
      editorHandles.delete(id)
      edits.delete(id)
      dispatch({ type: 'close-tab', id })
    }

    const services: EditorServices = {
      toast,
      async pickFiles(options) {
        const res = await api.files.pick(options)
        if (!res.ok) {
          fail('No se ha podido abrir el archivo', res.error)
          return []
        }
        return res.value
      },
      async saveFile(options, data) {
        const res = await api.files.saveAs(options, data)
        if (!res.ok) {
          fail('No se ha podido guardar', res.error)
          return null
        }
        if (res.value) toast('success', `Guardado «${res.value.name}»`)
        return res.value
      },
      async saveMany(options, files) {
        const res = await api.files.saveMany(options, files)
        if (!res.ok) {
          fail('No se han podido guardar los archivos', res.error)
          return null
        }
        if (res.value) toast('success', `${res.value.length} ${res.value.length === 1 ? 'archivo guardado' : 'archivos guardados'}`)
        return res.value
      },
      async printToPdf(html, options) {
        const res = await api.app.printToPdf(html, options)
        if (!res.ok) {
          fail('No se ha podido generar el PDF', res.error)
          return null
        }
        return res.value
      },
      openPaths: (paths) => openPaths(paths),
      paste: () => api.app.paste()
    }

    return {
      toast,
      services,
      save,
      saveAs,
      closeTabNow,
      setDirty: (id: string, dirty: boolean) => {
        if (dirty) edits.set(id, editsOf(id) + 1)
        dispatch({ type: 'dirty', id, dirty })
      },

      async exportPdf(id: string) {
        const tab = tabById(id)
        const handle = editorHandles.get(id)
        if (!tab || !handle) return
        let pdf: Uint8Array | null = null
        try {
          if (handle.exportPdf) pdf = await handle.exportPdf()
          else if (handle.toPrintableHtml) {
            const { html, options } = await handle.toPrintableHtml()
            pdf = await services.printToPdf(html, options)
          } else {
            toast('info', 'Este tipo de archivo todavía no se puede exportar a PDF')
            return
          }
        } catch (err) {
          toast('error', 'No se ha podido exportar a PDF', String(err))
          return
        }
        if (!pdf) return
        const stem = tab.file.name.replace(/\.[^.]+$/, '')
        await services.saveFile(
          { title: 'Exportar a PDF', defaultName: `${stem}.pdf`, filters: [{ name: 'Documento PDF', extensions: ['pdf'] }] },
          pdf
        )
      },

      async print(id: string) {
        const handle = editorHandles.get(id)
        if (!handle?.toPrintableHtml) {
          toast('info', 'Este tipo de archivo todavía no se puede imprimir')
          return
        }
        try {
          const { html, options } = await handle.toPrintableHtml()
          const res = await api.app.printHtml(html, options)
          if (!res.ok) fail('No se ha podido imprimir', res.error)
        } catch (err) {
          toast('error', 'No se ha podido imprimir', String(err))
        }
      },

      /** Copia de recuperación de las pestañas con cambios (la llama un temporizador). */
      async snapshotDirtyTabs() {
        for (const tab of stateRef.current.tabs) {
          if (!tab.dirty) continue
          const handle = editorHandles.get(tab.id)
          if (!handle) continue
          try {
            const data = await handle.serialize()
            await api.recovery.save(
              {
                id: tab.recoveryId,
                originalPath: tab.file.path,
                title: tab.file.name,
                kind: tab.file.format.kind,
                format: tab.file.format.extension
              },
              data
            )
          } catch (err) {
            console.warn('[recuperación] no se pudo guardar la copia de', tab.file.name, err)
          }
        }
      },

      async restoreRecovery(snapshot: RecoverySnapshot) {
        const data = await api.recovery.read(snapshot.id)
        if (!data.ok) return fail('No se ha podido recuperar el documento', data.error)
        if (snapshot.originalPath) {
          const res = await api.files.open(snapshot.originalPath)
          if (res.ok) {
            dispatch({ type: 'open-tab', file: res.value, initialBytes: data.value, recoveryId: snapshot.id })
            void api.files.watch(res.value.path, res.value.stamp)
            dispatch({ type: 'recovery', recovery: stateRef.current.recovery.filter((r) => r.id !== snapshot.id) })
            toast('info', `Recuperado «${snapshot.title}»`, 'Revisa el contenido y guárdalo para conservar los cambios.')
            return
          }
        }
        // El original ya no existe: se pide dónde guardar lo recuperado.
        const saved = await services.saveFile(
          { title: 'Guardar documento recuperado', defaultName: snapshot.title, filters: [] },
          data.value
        )
        if (!saved) return
        await api.recovery.discard(snapshot.id)
        dispatch({ type: 'recovery', recovery: await api.recovery.list() })
        await openPaths([saved.path])
      },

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

      /** Abre los archivos soltados sobre la ventana. */
      async openDropped(files: File[]) {
        const res = await api.files.openDropped(files)
        if (!res.ok) return fail('No se han podido abrir los archivos', res.error)
        if (!res.value.length) return toast('info', 'Solo se pueden abrir archivos', 'Arrastra documentos, hojas de cálculo, presentaciones o PDF.')
        await openPaths(res.value)
      },

      /** Crea un archivo nuevo a partir de una plantilla (pide dónde guardarlo). */
      async createFromTemplate(kind: DocKind, name: string, build: () => Promise<Uint8Array>) {
        let bytes: Uint8Array
        try {
          bytes = await build()
        } catch (e) {
          return toast('error', 'No se ha podido preparar la plantilla', e instanceof Error ? e.message : String(e))
        }
        const res = await api.files.createFrom(kind, name, bytes)
        if (!res.ok) return fail('No se ha podido crear el archivo', res.error)
        if (!res.value) return
        dispatch({ type: 'open-tab', file: res.value })
        void api.files.watch(res.value.path, res.value.stamp)
        toast('success', `Creado «${res.value.name}»`)
      },

      reloadTab,

      /** Cierra la pestaña; si tiene cambios sin guardar, pregunta antes. */
      closeTab(id: string) {
        const tab = tabById(id)
        if (tab?.dirty) {
          dispatch({ type: 'dialog', dialog: { type: 'unsaved', tabIds: [id], closingWindow: false } })
          return
        }
        closeTabNow(id)
      },

      /**
       * Sustituye el archivo por una versión anterior. El contenido actual del disco se guarda a su
       * vez como versión, así que la restauración también se puede deshacer.
       */
      async restoreVersion(tabId: string, version: FileVersion): Promise<boolean> {
        const tab = tabById(tabId)
        if (!tab) return false
        const bytes = await api.files.versionBytes(tab.file.path, version.id)
        if (!bytes.ok) {
          fail('No se ha podido leer la versión', bytes.error)
          return false
        }
        const res = await api.files.save(tab.file.path, bytes.value, tab.file.stamp)
        if (!res.ok) {
          fail(`No se ha podido restaurar «${tab.file.name}»`, res.error)
          return false
        }
        void api.recovery.discard(tab.recoveryId)
        await reloadTab(tabId)
        toast('success', `Restaurada la versión de ${versionDate(version.savedAt)}`, 'La versión que había antes también se ha guardado en el historial.')
        return true
      },

      /** Guarda una versión anterior como archivo nuevo (sin tocar el original) y la abre. */
      async saveVersionCopy(tabId: string, version: FileVersion): Promise<boolean> {
        const tab = tabById(tabId)
        if (!tab) return false
        const bytes = await api.files.versionBytes(tab.file.path, version.id)
        if (!bytes.ok) {
          fail('No se ha podido leer la versión', bytes.error)
          return false
        }
        const f = tab.file.format
        const stem = tab.file.name.replace(/\.[^.]+$/, '')
        const when = versionDate(version.savedAt).replace(/[/:]/g, '-')
        const res = await api.files.saveAs(
          { title: 'Guardar la versión como', defaultName: `${stem} (versión del ${when}).${f.extension}`, filters: [{ name: f.label, extensions: [f.extension] }] },
          bytes.value
        )
        if (!res.ok) {
          fail('No se ha podido guardar la versión', res.error)
          return false
        }
        if (!res.value) return false
        await openPaths([res.value.path])
        return true
      },

      /** Reabre la última pestaña cerrada que no esté ya abierta. */
      async reopenClosed() {
        while (closedPaths.length) {
          const p = closedPaths.pop()!
          if (stateRef.current.tabs.some((t) => samePath(t.file.path, p))) continue
          await openPaths([p])
          return
        }
      },
      canReopen: () => closedPaths.length > 0,

      /** Cierra varias pestañas; las que tienen cambios sin guardar se preguntan juntas. */
      closeTabs(ids: string[]) {
        const dirty = ids.filter((id) => tabById(id)?.dirty)
        for (const id of ids) if (!dirty.includes(id)) closeTabNow(id)
        if (dirty.length) dispatch({ type: 'dialog', dialog: { type: 'unsaved', tabIds: dirty, closingWindow: false } })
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
        for (const t of stateRef.current.tabs) if (samePath(t.file.path, path)) closeTabNow(t.id)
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

      async installUpdate() {
        const res = await api.app.installUpdate()
        if (!res.ok) fail('No se ha podido actualizar', res.error)
        return res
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
  const stateRef = useRef(state)
  stateRef.current = state

  // El proceso principal necesita saber si hay cambios sin guardar para avisar al cerrar.
  const unsaved = state.tabs.filter((t) => t.dirty).length
  useEffect(() => window.astra.app.setUnsavedCount(unsaved), [unsaved])

  // Para no reiniciar por una actualización con algo a medias, y volver a abrir después lo que hay abierto.
  const hold = !state.info || !!state.dialog
  const files = state.tabs.map((t) => t.file.path).join('\n')
  useEffect(() => window.astra.app.setUpdateState({ hold, files: files ? files.split('\n') : [] }), [hold, files])

  // Copias de recuperación periódicas mientras haya cambios sin guardar.
  const autosave = state.settings?.autosaveSeconds ?? 0
  useEffect(() => {
    if (!autosave) return
    const timer = setInterval(() => void actions.snapshotDirtyTabs(), autosave * 1000)
    return () => clearInterval(timer)
  }, [autosave, actions])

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
      if (recovery.length) dispatch({ type: 'dialog', dialog: { type: 'recovery' } })
      const updated = await api.app.takeUpdatedTo()
      if (updated) {
        actions.toast('success', `Astra Archives se ha actualizado a la versión ${updated}`, undefined, {
          label: 'Ver novedades',
          run: () => void api.app.openReleasePage(releasePage(updated))
        })
      }
      const pending = await api.app.takePendingOpens()
      if (pending.length) await actions.openPaths(pending)
    })()
    const offs = [
      api.library.onChange((library) => dispatch({ type: 'library', library })),
      api.settings.onChange((settings) => dispatch({ type: 'settings', settings })),
      api.files.onExternalChange((e) => dispatch({ type: 'external', path: e.path, deleted: e.deleted })),
      api.app.onOpenRequest((paths) => void actions.openPaths(paths)),
      api.app.onUpdateAvailable((u) =>
        actions.toast('info', `Astra Archives ${u.version} está disponible`, u.auto ? 'Se instalará sola cuando no estés usando el equipo.' : undefined, {
          label: u.installable ? 'Instalar ahora' : 'Descargar',
          run: () => void (u.installable ? actions.installUpdate() : api.app.openReleasePage(releasePage(u.version)))
        })
      ),
      api.app.onCloseRequest(() => {
        const dirty = stateRef.current.tabs.filter((t) => t.dirty).map((t) => t.id)
        if (dirty.length) dispatch({ type: 'dialog', dialog: { type: 'unsaved', tabIds: dirty, closingWindow: true } })
        else api.app.forceClose()
      })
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
