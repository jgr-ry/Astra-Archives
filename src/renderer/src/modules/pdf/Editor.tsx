import { useEffect, useState } from 'react'
import { Lock } from 'lucide-react'
import type { Inspection } from '@core/pdf/ops'
import { useStore } from '../../state/store'
import type { EditorProps } from '../types'
import { PasswordNeeded, pdfOps } from './opsClient'
import { openSource, PdfSession } from './session'
import { PdfEditor } from './PdfEditor'
import './pdf.css'

let loadSeq = 0

type Load =
  | { status: 'loading' }
  | { status: 'password'; retry: boolean }
  | { status: 'error'; message: string }
  | { status: 'ready'; session: PdfSession; inspection: Inspection | null; password?: string; editError?: string; seq: number }

/**
 * Punto de entrada del módulo PDF: prepara el archivo con pdf-lib (en un worker) para editarlo
 * y con pdf.js para verlo. Si pdf-lib no lo entiende pero pdf.js sí, se abre solo para ver.
 */
export default function Editor(props: EditorProps) {
  const { tab, bytes, register } = props
  const { actions } = useStore()
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [password, setPassword] = useState<string | undefined>(undefined)

  useEffect(() => {
    let alive = true
    let session: PdfSession | null = null
    setLoad({ status: 'loading' })
    void (async () => {
      let inspection: Inspection | null = null
      let editError: string | undefined
      try {
        inspection = await pdfOps.inspect({ bytes, password })
      } catch (err) {
        if (err instanceof PasswordNeeded) {
          if (alive) setLoad({ status: 'password', retry: err.retry })
          return
        }
        editError = err instanceof Error ? err.message : String(err)
      }
      try {
        const main = await openSource(bytes, password, inspection?.display)
        if (!alive) {
          void main.doc.loadingTask.destroy()
          return
        }
        session = new PdfSession(main)
        // Cada carga (archivo cambiado fuera, recarga) estrena un editor: el estado de edición no se mezcla.
        setLoad({ status: 'ready', session, inspection, password, editError, seq: ++loadSeq })
      } catch (err) {
        if (!alive) return
        const name = (err as { name?: string })?.name
        if (name === 'PasswordException') {
          setLoad({ status: 'password', retry: password !== undefined })
          return
        }
        setLoad({
          status: 'error',
          message:
            name === 'InvalidPDFException'
              ? 'El PDF está dañado y no se puede mostrar.'
              : `No se ha podido mostrar el PDF. ${err instanceof Error ? err.message : ''}`
        })
      }
    })()
    return () => {
      alive = false
      void session?.destroy()
    }
  }, [bytes, password])

  // Mientras no se pueda editar, guardar devuelve el archivo tal cual (nunca uno vacío).
  useEffect(() => {
    if (load.status === 'ready') return
    register({ serialize: async () => bytes, exportPdf: async () => bytes })
    return () => register(null)
  }, [load.status, bytes, register])

  if (load.status === 'loading') return <div className="pdf-message" aria-busy="true">Abriendo el PDF…</div>
  if (load.status === 'error')
    return (
      <div className="pdf-message">
        <div className="dialog" role="alert">
          <h2>No se puede mostrar este PDF</h2>
          <p>{load.message}</p>
          <div className="dialog-actions">
            <button className="btn" onClick={() => actions.closeTab(tab.id)}>
              Cerrar pestaña
            </button>
          </div>
        </div>
      </div>
    )
  if (load.status === 'password')
    return <PasswordPrompt name={tab.file.name} retry={load.retry} onSubmit={setPassword} onCancel={() => actions.closeTab(tab.id)} />
  return <PdfEditor key={load.seq} {...props} session={load.session} inspection={load.inspection} password={load.password} editError={load.editError} />
}

function PasswordPrompt({ name, retry, onSubmit, onCancel }: { name: string; retry: boolean; onSubmit: (pw: string) => void; onCancel: () => void }) {
  const [pw, setPw] = useState('')
  return (
    <div className="pdf-message">
      <form
        className="dialog"
        onSubmit={(e) => {
          e.preventDefault()
          if (pw) onSubmit(pw)
        }}
      >
        <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Lock size={16} /> «{name}» está protegido
        </h2>
        <p>Escribe la contraseña para abrirlo. No se guarda en ningún sitio.</p>
        <input className="field" type="password" autoFocus aria-label="Contraseña" value={pw} onChange={(e) => setPw(e.target.value)} />
        {retry && <div className="field-error">La contraseña no es correcta.</div>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onCancel}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary" disabled={!pw}>
            Abrir
          </button>
        </div>
      </form>
    </div>
  )
}
