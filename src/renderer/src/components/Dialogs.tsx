import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import { useStore } from '../state/store'
import { basename, samePath } from '../lib/format'

/** Capa modal: cierra con Esc o al pulsar fuera, y mantiene el foco dentro. */
export function Modal({ children, onClose, label }: { children: ReactNode; onClose: () => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        closeRef.current()
      }
      if (e.key === 'Tab' && ref.current) {
        const focusables = [...ref.current.querySelectorAll<HTMLElement>('button, input, [tabindex]:not([tabindex="-1"])')]
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last?.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first?.focus()
        }
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      prev?.focus?.()
    }
  }, [])
  return (
    <div
      className="scrim"
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      {children}
    </div>
  )
}

export function TrashDialog({ path }: { path: string }) {
  const { state, actions } = useStore()
  const close = () => actions.setDialog(null)
  const confirm = useRef<HTMLButtonElement>(null)
  useEffect(() => confirm.current?.focus(), [])
  const open = state.tabs.find((t) => samePath(t.file.path, path))
  return (
    <Modal onClose={close} label="Mover a la papelera">
      <div className="dialog">
        <h2>¿Mover «{basename(path)}» a la papelera?</h2>
        <p>Podrás recuperarlo desde la Papelera de reciclaje de Windows.</p>
        {open && (
          <p className="notice">
            {open.dirty
              ? 'Está abierto y tiene cambios sin guardar: se cerrará y esos cambios se perderán.'
              : 'Está abierto: se cerrará su pestaña.'}
          </p>
        )}
        <div className="dialog-actions">
          <button className="btn" onClick={close}>
            Cancelar
          </button>
          <button
            ref={confirm}
            className="btn btn-danger"
            onClick={() => {
              close()
              void actions.trash(path)
            }}
          >
            Mover a la papelera
          </button>
        </div>
      </div>
    </Modal>
  )
}

export function RenameDialog({ path }: { path: string }) {
  const { actions } = useStore()
  const name = basename(path)
  const dot = name.lastIndexOf('.')
  const [value, setValue] = useState(name)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const close = () => actions.setDialog(null)

  useEffect(() => {
    input.current?.focus()
    // Selecciona solo el nombre, sin la extensión, como el Explorador de Windows.
    input.current?.setSelectionRange(0, dot > 0 ? dot : name.length)
  }, [dot, name.length])

  return (
    <Modal onClose={close} label="Renombrar">
      <form
        className="dialog"
        onSubmit={async (e) => {
          e.preventDefault()
          if (value.trim() === name) return close()
          setBusy(true)
          const err = await actions.rename(path, value)
          setBusy(false)
          if (err) setError(err)
          else close()
        }}
      >
        <h2>Renombrar</h2>
        <input
          ref={input}
          className="field"
          aria-label="Nuevo nombre"
          value={value}
          onChange={(e) => {
            setValue(e.target.value)
            setError(null)
          }}
          aria-invalid={!!error}
        />
        {error && <div className="field-error">{error}</div>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={close}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !value.trim()}>
            Renombrar
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function Toasts() {
  const { state, actions } = useStore()
  return (
    <div className="toasts" role="status" aria-live="polite">
      {state.toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.tone}`}>
          {t.tone === 'error' ? (
            <AlertCircle size={17} style={{ flex: 'none' }} />
          ) : t.tone === 'success' ? (
            <CheckCircle2 size={17} style={{ flex: 'none' }} />
          ) : (
            <Info size={17} style={{ flex: 'none', color: 'var(--accent)' }} />
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <strong>{t.title}</strong>
            {t.detail && <p>{t.detail}</p>}
            {t.action && (
              <button
                className="btn"
                style={{ marginTop: 8 }}
                onClick={() => {
                  t.action?.run()
                  actions.dismissToast(t.id)
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
          <button className="icon-btn" aria-label="Cerrar aviso" onClick={() => actions.dismissToast(t.id)}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}
