import { useEffect, useState } from 'react'
import type { AssociationState, ThemePreference, UpdateInfo, UpdateProgress } from '@shared/types'
import { releasePage } from '../lib/format'
import { useStore } from '../state/store'
import { Modal } from './Dialogs'

const ACCENTS: { color: string; name: string }[] = [
  { color: '#5b5bd6', name: 'Índigo' },
  { color: '#0a84ff', name: 'Azul' },
  { color: '#12a594', name: 'Verde azulado' },
  { color: '#30a46c', name: 'Verde' },
  { color: '#f76b15', name: 'Naranja' },
  { color: '#e5484d', name: 'Rojo' },
  { color: '#d6409f', name: 'Rosa' },
  { color: '#8e8e93', name: 'Grafito' }
]

const THEMES: { id: ThemePreference; label: string }[] = [
  { id: 'system', label: 'Como Windows' },
  { id: 'light', label: 'Claro' },
  { id: 'dark', label: 'Oscuro' }
]

const AUTOSAVE = [
  { value: 15, label: 'Cada 15 segundos' },
  { value: 30, label: 'Cada 30 segundos' },
  { value: 60, label: 'Cada minuto' },
  { value: 300, label: 'Cada 5 minutos' },
  { value: 0, label: 'Desactivadas' }
]

function Associations() {
  const [state, setState] = useState<AssociationState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    void window.astra.app.associations().then(setState)
  }, [])
  if (!state) return null
  return (
    <div className="setting">
      <div>
        <h3>Abrir archivos con Astra Archives</h3>
        <p>
          {state.available
            ? 'Añade Astra Archives a «Abrir con» para .docx, .xlsx, .csv, .pptx y .pdf. Después Windows te deja elegirla como aplicación predeterminada.'
            : 'Disponible en la versión instalada para Windows.'}
        </p>
        {error && <p className="field-error">{error}</p>}
      </div>
      {state.available && (
        <button
          className="btn"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setError(null)
            const res = await window.astra.app.setAssociated(!state.associated)
            setBusy(false)
            if (res.ok) setState(res.value)
            else setError(res.error.message)
          }}
        >
          {state.associated ? 'Quitar' : 'Asociar'}
        </button>
      )}
    </div>
  )
}

function Updates() {
  const { state, actions } = useStore()
  const [result, setResult] = useState<UpdateInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<UpdateProgress | null>(null)
  useEffect(() => window.astra.app.onUpdateProgress(setProgress), [])
  const s = state.settings!
  const percent = progress?.kind === 'downloading' && progress.total ? Math.floor((progress.done / progress.total) * 100) : null
  const status = progress
    ? progress.kind === 'installing'
      ? 'Instalando… Astra Archives se cerrará y se volverá a abrir sola.'
      : `Descargando… ${percent ?? 0} %`
    : result?.status === 'available'
      ? `Hay una versión nueva: ${result.latest}.`
      : result?.status === 'current'
        ? `Tienes la última versión (${result.current}).`
        : result?.message
  return (
    <div className="setting">
      <div>
        <h3>Actualizaciones</h3>
        <p>Es la única función que usa Internet: busca en GitHub si hay una versión nueva al abrir la aplicación y cada 6 horas.</p>
        <label className="settings-check">
          <input
            type="checkbox"
            checked={s.checkUpdates}
            onChange={(e) => void actions.updateSettings({ checkUpdates: e.target.checked })}
          />
          Buscar actualizaciones
        </label>
        <br />
        <label className="settings-check">
          <input
            type="checkbox"
            checked={s.checkUpdates && s.autoUpdate}
            disabled={!s.checkUpdates}
            onChange={(e) => void actions.updateSettings({ autoUpdate: e.target.checked })}
          />
          Instalar solas
        </label>
        <p>
          Se descargan de fondo y se instalan cuando no estás usando el equipo, nunca con cambios sin guardar. Después se
          vuelven a abrir tus archivos.
        </p>
        {status && (
          <p className="settings-result" role="status">
            {status}
          </p>
        )}
        {percent !== null && <progress className="settings-progress" max={100} value={percent} aria-label="Descarga de la actualización" />}
        {!progress && result?.status === 'available' && result.notes.length > 0 && (
          <ul className="settings-notes">
            {result.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
      </div>
      {result?.status === 'available' ? (
        <button
          className="btn btn-primary"
          disabled={busy || !!progress}
          onClick={async () => {
            if (!result.installable) return void window.astra.app.openReleasePage(releasePage(result.latest))
            setBusy(true)
            const res = await actions.installUpdate()
            setBusy(false)
            if (!res.ok) setProgress(null)
          }}
        >
          {result.installable ? 'Instalar ahora' : 'Descargar'}
        </button>
      ) : (
        <button
          className="btn"
          disabled={busy || !!progress}
          onClick={async () => {
            setBusy(true)
            setResult(await window.astra.app.checkForUpdates())
            setBusy(false)
          }}
        >
          {busy ? 'Buscando…' : 'Buscar ahora'}
        </button>
      )}
    </div>
  )
}

export function SettingsDialog() {
  const { state, actions } = useStore()
  const s = state.settings
  if (!s) return null
  const custom = !ACCENTS.some((a) => a.color === s.accent)
  return (
    <Modal onClose={() => actions.setDialog(null)} label="Ajustes">
      <div className="settings">
        <h2>Ajustes</h2>

        <h2 className="settings-group">Apariencia</h2>

        <div className="setting">
          <div>
            <h3>Tema</h3>
            <p>«Como Windows» sigue el modo claro u oscuro del sistema.</p>
          </div>
          <div className="segmented" role="group" aria-label="Tema">
            {THEMES.map((t) => (
              <button key={t.id} aria-pressed={s.theme === t.id} onClick={() => void actions.updateSettings({ theme: t.id })}>
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="setting">
          <div>
            <h3>Color de acento</h3>
            <p>Botones principales, selección y elementos activos.</p>
          </div>
          <div className="swatches" role="group" aria-label="Color de acento">
            {ACCENTS.map((a) => (
              <button
                key={a.color}
                className="swatch"
                style={{ ['--c' as string]: a.color }}
                aria-pressed={s.accent === a.color}
                aria-label={a.name}
                title={a.name}
                onClick={() => void actions.updateSettings({ accent: a.color })}
              />
            ))}
            <label
              className="swatch swatch-custom"
              title="Elegir otro color"
              style={{ ['--c' as string]: s.accent }}
              data-active={custom}
            >
              <span className="sr-only">Elegir otro color</span>
              <input
                type="color"
                value={s.accent}
                onChange={(e) => void actions.updateSettings({ accent: e.target.value })}
              />
            </label>
          </div>
        </div>

        <h2 className="settings-group">Guardado</h2>

        <div className="setting">
          <div>
            <h3>Copias de recuperación</h3>
            <p>Mientras tengas cambios sin guardar, se guarda una copia por si la aplicación se cierra de golpe.</p>
          </div>
          <select
            className="field settings-select"
            aria-label="Frecuencia de las copias de recuperación"
            value={s.autosaveSeconds}
            onChange={(e) => void actions.updateSettings({ autosaveSeconds: Number(e.target.value) })}
          >
            {AUTOSAVE.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        <div className="setting">
          <div>
            <h3>Versiones anteriores</h3>
            <p>Al guardar encima de un archivo se conserva una copia de la versión anterior.</p>
          </div>
          <select
            className="field settings-select"
            aria-label="Número de versiones anteriores que se conservan"
            value={s.versionsToKeep}
            onChange={(e) => void actions.updateSettings({ versionsToKeep: Number(e.target.value) })}
          >
            {[5, 10, 20, 50].map((n) => (
              <option key={n} value={n}>
                Las {n} últimas
              </option>
            ))}
          </select>
        </div>

        <Associations />

        <h2 className="settings-group">Privacidad y actualizaciones</h2>

        <div className="setting">
          <div>
            <h3>Privacidad</h3>
            <p>
              Tus archivos se abren y se procesan en este equipo, incluido el reconocimiento de texto (OCR). Astra
              Archives no sube documentos a ningún servidor ni envía datos de uso.
            </p>
          </div>
        </div>

        <Updates />

        <div className="setting">
          <div>
            <h3>Diagnóstico</h3>
            <p>Los errores se anotan en un registro que solo está en tu equipo y nunca incluye el contenido de tus archivos.</p>
          </div>
          <button className="btn" onClick={() => void window.astra.app.openLogs()}>
            Abrir registros
          </button>
        </div>

        <div className="setting">
          <div>
            <h3>Acerca de</h3>
            <p>Astra Archives {state.info?.version}. Documentos, hojas de cálculo, presentaciones y PDF en una sola aplicación.</p>
          </div>
        </div>

        <div className="dialog-actions">
          <button className="btn btn-primary" onClick={() => actions.setDialog(null)}>
            Listo
          </button>
        </div>
      </div>
    </Modal>
  )
}
