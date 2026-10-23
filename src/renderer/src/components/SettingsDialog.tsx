import type { ThemePreference } from '@shared/types'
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

export function SettingsDialog() {
  const { state, actions } = useStore()
  const s = state.settings
  if (!s) return null
  const custom = !ACCENTS.some((a) => a.color === s.accent)
  return (
    <Modal onClose={() => actions.setDialog(null)} label="Ajustes">
      <div className="settings">
        <h2>Ajustes</h2>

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

        <div className="setting">
          <div>
            <h3>Privacidad</h3>
            <p>
              Tus archivos se abren y se procesan en este equipo. Astra Archives no sube documentos a ningún servidor ni
              envía datos de uso.
            </p>
          </div>
        </div>

        <div className="setting">
          <div>
            <h3>Acerca de</h3>
            <p>
              Astra Archives {state.info?.version}. Fase 1: gestión de archivos y visor PDF. Los editores llegan en las
              próximas fases.
            </p>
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
