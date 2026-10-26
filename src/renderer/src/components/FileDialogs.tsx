import { useEffect, useState } from 'react'
import type { FileVersion } from '@shared/types'
import { useStore } from '../state/store'
import { fileSize, relativeDate, versionDate } from '../lib/format'
import { KindIcon } from './art'
import { Modal } from './Dialogs'

/** Cerrar una pestaña (o la ventana) con cambios sin guardar. */
export function UnsavedDialog({ tabIds, closingWindow }: { tabIds: string[]; closingWindow: boolean }) {
  const { state, actions } = useStore()
  const [busy, setBusy] = useState(false)
  const tabs = state.tabs.filter((t) => tabIds.includes(t.id))
  const close = () => actions.setDialog(null)
  const finish = () => {
    close()
    if (closingWindow) window.astra.app.forceClose()
  }
  const one = tabs.length === 1 ? tabs[0] : undefined

  return (
    <Modal onClose={close} label="Cambios sin guardar">
      <div className="dialog">
        <h2>{one ? `¿Guardar los cambios de «${one.file.name}»?` : `Hay ${tabs.length} archivos con cambios sin guardar`}</h2>
        <p>Si no los guardas, se perderán.</p>
        {!one && (
          <ul className="dialog-list">
            {tabs.map((t) => (
              <li key={t.id}>
                <KindIcon kind={t.file.format.kind} size={16} /> {t.file.name}
              </li>
            ))}
          </ul>
        )}
        <div className="dialog-actions">
          <button className="btn" onClick={close} disabled={busy}>
            Cancelar
          </button>
          <button
            className="btn"
            disabled={busy}
            onClick={() => {
              for (const t of tabs) actions.closeTabNow(t.id)
              finish()
            }}
          >
            No guardar
          </button>
          <button
            className="btn btn-primary"
            disabled={busy}
            autoFocus
            onClick={async () => {
              setBusy(true)
              for (const t of tabs) {
                const ok = await actions.save(t.id)
                if (!ok) {
                  // El guardado falló o abrió otro diálogo (conflicto): no se cierra nada más.
                  setBusy(false)
                  return
                }
                if (!closingWindow) actions.closeTabNow(t.id)
              }
              finish()
            }}
          >
            {one ? 'Guardar' : 'Guardar todo'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

/** El archivo cambió en disco mientras se editaba. */
export function ConflictDialog({ tabId }: { tabId: string }) {
  const { state, actions } = useStore()
  const tab = state.tabs.find((t) => t.id === tabId)
  const close = () => actions.setDialog(null)
  if (!tab) return null
  return (
    <Modal onClose={close} label="Conflicto al guardar">
      <div className="dialog">
        <h2>«{tab.file.name}» ha cambiado en el disco</h2>
        <p>
          Otra aplicación lo ha modificado desde que lo abriste. Puedes reemplazar esa versión con la tuya (se guarda una
          copia de la anterior en el historial de versiones) o guardar la tuya como un archivo nuevo.
        </p>
        <div className="dialog-actions">
          <button className="btn" onClick={close}>
            Cancelar
          </button>
          <button
            className="btn"
            onClick={() => {
              close()
              void actions.saveAs(tabId)
            }}
          >
            Guardar como copia…
          </button>
          <button
            className="btn btn-danger"
            onClick={() => {
              close()
              void actions.save(tabId, true)
            }}
          >
            Reemplazar
          </button>
        </div>
      </div>
    </Modal>
  )
}

/** Copias de recuperación encontradas al arrancar (cierre inesperado). */
export function RecoveryDialog() {
  const { state, actions } = useStore()
  const close = () => actions.setDialog(null)
  return (
    <Modal onClose={close} label="Recuperar documentos">
      <div className="dialog" style={{ width: 'min(520px, calc(100vw - 32px))' }}>
        <h2>Astra Archives se cerró sin guardar algunos cambios</h2>
        <p>Estas son las copias de recuperación. Recupera las que quieras conservar.</p>
        <ul className="recovery-list">
          {state.recovery.map((r) => (
            <li key={r.id}>
              <KindIcon kind={r.kind} size={20} />
              <div>
                <strong>{r.title}</strong>
                <span>Copia de {relativeDate(r.savedAt)}</span>
              </div>
              <button className="btn btn-ghost" onClick={() => void actions.discardRecovery(r.id)}>
                Descartar
              </button>
              <button className="btn" onClick={() => void actions.restoreRecovery(r)}>
                Recuperar
              </button>
            </li>
          ))}
        </ul>
        {state.recovery.length === 0 && <p>No quedan copias pendientes.</p>}
        <div className="dialog-actions">
          <button className="btn btn-primary" onClick={close}>
            {state.recovery.length ? 'Decidir más tarde' : 'Listo'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

/**
 * Historial de versiones de un archivo: las copias que se guardan automáticamente cada vez que se
 * sobrescribe. Se puede guardar una versión como archivo nuevo o restaurarla (con confirmación;
 * lo que había antes también pasa al historial).
 */
export function VersionsDialog({ tabId }: { tabId: string }) {
  const { state, actions } = useStore()
  const tab = state.tabs.find((t) => t.id === tabId)
  const [list, setList] = useState<FileVersion[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const close = () => actions.setDialog(null)
  const path = tab?.file.path

  useEffect(() => {
    if (!path) return
    let alive = true
    void window.astra.files.versions(path).then((res) => {
      if (!alive) return
      if (res.ok) setList(res.value)
      else setError(res.error.message)
    })
    return () => {
      alive = false
    }
  }, [path, tab?.file.stamp.mtimeMs])

  if (!tab) return null
  return (
    <Modal onClose={close} label="Versiones anteriores">
      <div className="dialog" style={{ width: 'min(560px, calc(100vw - 32px))' }}>
        <h2>Versiones anteriores de «{tab.file.name}»</h2>
        <p>
          Cada vez que guardas encima del archivo, Astra Archives conserva una copia de lo que había
          {state.settings ? ` (las ${state.settings.versionsToKeep} últimas)` : ''}.
        </p>
        {tab.dirty && (
          <p className="notice">Tienes cambios sin guardar. Guárdalos o descártalos antes de restaurar una versión.</p>
        )}
        {error && <p role="alert">{error}</p>}
        {!list && !error && <p aria-busy="true">Buscando versiones…</p>}
        {list && list.length === 0 && <p className="versions-empty">Todavía no hay versiones anteriores de este archivo.</p>}
        {list && list.length > 0 && (
          <ul className="recovery-list versions-list">
            {list.map((v) => (
              <li key={v.id}>
                <KindIcon kind={tab.file.format.kind} size={20} />
                <div>
                  <strong>{versionDate(v.savedAt)}</strong>
                  <span>
                    {relativeDate(v.savedAt)} · {fileSize(v.size)}
                  </span>
                </div>
                {confirm === v.id ? (
                  <>
                    <button className="btn btn-ghost" disabled={busy} onClick={() => setConfirm(null)}>
                      Cancelar
                    </button>
                    <button
                      className="btn btn-primary"
                      disabled={busy}
                      autoFocus
                      onClick={async () => {
                        setBusy(true)
                        const ok = await actions.restoreVersion(tab.id, v)
                        setBusy(false)
                        if (ok) close()
                      }}
                    >
                      Sustituir el archivo
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className="btn btn-ghost"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true)
                        const ok = await actions.saveVersionCopy(tab.id, v)
                        setBusy(false)
                        if (ok) close()
                      }}
                    >
                      Guardar copia…
                    </button>
                    <button className="btn" disabled={busy || tab.dirty} onClick={() => setConfirm(v.id)}>
                      Restaurar
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {confirm && (
          <p className="versions-hint">
            Restaurar sustituye el contenido actual del archivo por esa versión. Lo que hay ahora se guarda también
            en el historial, así que podrás volver a ello.
          </p>
        )}
        <div className="dialog-actions">
          <button className="btn btn-primary" onClick={close}>
            Listo
          </button>
        </div>
      </div>
    </Modal>
  )
}
