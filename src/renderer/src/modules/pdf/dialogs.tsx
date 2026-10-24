import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { Modal } from '../../components/Dialogs'
import { colorOf } from '@core/pdf/annotations'
import { parseRanges } from '@core/pdf/ranges'
import { FULL_PERMISSIONS, type PdfEditState, type Permissions, type Stamp, type StampPosition, type Watermark } from '@core/pdf/types'
import type { History } from './history'
import { uid } from './history'
import { OcrRunner } from './ocr'
import { Cancelled } from './raster'
import type { PdfSession } from './session'
import type { EditorServices } from '../types'

/* ── Piezas comunes ────────────────────────────────────────────────────── */

export function Dialog({ title, onClose, children, width = 480, actions }: { title: string; onClose: () => void; children: ReactNode; width?: number; actions: ReactNode }) {
  return (
    <Modal onClose={onClose} label={title}>
      <div className="settings pe-dialog" style={{ width: `min(${width}px, calc(100vw - 32px))` }}>
        <h2>{title}</h2>
        {children}
        <div className="dialog-actions">{actions}</div>
      </div>
    </Modal>
  )
}

export function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`pe-field-row${wide ? ' is-wide' : ''}`}>
      <span>{label}</span>
      {children}
    </label>
  )
}

export function ProgressBar({ value, label }: { value: number; label: string }) {
  return (
    <div className="pe-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} aria-label={label}>
      <div className="pe-progress-track">
        <div className="pe-progress-fill" style={{ width: `${Math.round(value * 100)}%` }} />
      </div>
      <span>{label}</span>
    </div>
  )
}

/** Páginas: todas, la actual o un intervalo. Devuelve índices 0-based o un error. */
export function usePagePicker(total: number, current: number) {
  const [mode, setMode] = useState<'all' | 'current' | 'range'>('all')
  const [range, setRange] = useState('')
  const parsed = mode === 'range' ? parseRanges(range, total) : null
  const pages =
    mode === 'all' ? Array.from({ length: total }, (_, i) => i) : mode === 'current' ? [current - 1] : parsed?.ok ? [...new Set(parsed.groups.flat())].sort((a, b) => a - b) : []
  const error = parsed && !parsed.ok ? parsed.error : null
  const ui = (
    <div className="pe-field-row is-wide">
      <span>Páginas</span>
      <div className="pe-inline">
        <select className="field pe-select" aria-label="Qué páginas" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
          <option value="all">Todas ({total})</option>
          <option value="current">La actual ({current})</option>
          <option value="range">Intervalo…</option>
        </select>
        {mode === 'range' && <input className="field" aria-label="Intervalo de páginas" placeholder="p. ej. 1-3, 5" value={range} onChange={(e) => setRange(e.target.value)} />}
      </div>
      {error && <div className="field-error">{error}</div>}
    </div>
  )
  return { pages, error, ui, mode }
}

/* ── Numeración, encabezado y pie ─────────────────────────────────────── */

const POSITIONS: { id: StampPosition; label: string }[] = [
  { id: 'bottom-center', label: 'Abajo, centrado' },
  { id: 'bottom-right', label: 'Abajo, a la derecha' },
  { id: 'bottom-left', label: 'Abajo, a la izquierda' },
  { id: 'top-center', label: 'Arriba, centrado' },
  { id: 'top-right', label: 'Arriba, a la derecha' },
  { id: 'top-left', label: 'Arriba, a la izquierda' }
]

export function StampDialog({ history, total, onClose }: { history: History; total: number; onClose: () => void }) {
  const { state, commit } = history
  const [text, setText] = useState('Página {n} de {total}')
  const [position, setPosition] = useState<StampPosition>('bottom-center')
  const [size, setSize] = useState(10)
  const [color, setColor] = useState('#333333')
  const [margin, setMargin] = useState(28)
  const [from, setFrom] = useState(1)
  const [to, setTo] = useState('')
  const [startAt, setStartAt] = useState(1)
  const add = () => {
    const stamp: Stamp = { id: uid('s'), text, position, size, color: colorOf(color), margin, from: Math.max(1, from), to: to ? Math.max(from, Number(to)) : null, startAt }
    commit((s) => ({ ...s, stamps: [...s.stamps, stamp] }))
    onClose()
  }
  return (
    <Dialog
      title="Numerar páginas, encabezado o pie"
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" onClick={add} disabled={!text.trim()}>
            Añadir
          </button>
        </>
      }
    >
      <div className="pe-form">
        <Field label="Texto ({n} = número, {total} = total)" wide>
          <input className="field" value={text} onChange={(e) => setText(e.target.value)} aria-label="Texto del sello" />
        </Field>
        <Field label="Posición">
          <select className="field" value={position} onChange={(e) => setPosition(e.target.value as StampPosition)}>
            {POSITIONS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tamaño (pt)">
          <input className="field" type="number" min={5} max={72} value={size} onChange={(e) => setSize(Number(e.target.value) || 10)} />
        </Field>
        <Field label="Color">
          <input className="field pe-color" type="color" value={color} onChange={(e) => setColor(e.target.value)} />
        </Field>
        <Field label="Margen (pt)">
          <input className="field" type="number" min={0} max={200} value={margin} onChange={(e) => setMargin(Number(e.target.value) || 0)} />
        </Field>
        <Field label="Desde la página">
          <input className="field" type="number" min={1} max={total} value={from} onChange={(e) => setFrom(Number(e.target.value) || 1)} />
        </Field>
        <Field label="Hasta (vacío = el final)">
          <input className="field" type="number" min={1} max={total} value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label="Primer número">
          <input className="field" type="number" min={0} value={startAt} onChange={(e) => setStartAt(Number(e.target.value) || 0)} />
        </Field>
      </div>
      <ExistingList
        title="Ya añadidos"
        items={state.stamps.map((s) => ({ id: s.id, label: `«${s.text}» · ${POSITIONS.find((p) => p.id === s.position)?.label.toLowerCase()}` }))}
        onRemove={(id) => commit((s) => ({ ...s, stamps: s.stamps.filter((x) => x.id !== id) }))}
      />
      <p className="de-note">Se ve como vista previa y se escribe en las páginas al guardar.</p>
    </Dialog>
  )
}

function ExistingList({ title, items, onRemove }: { title: string; items: { id: string; label: string }[]; onRemove: (id: string) => void }) {
  if (!items.length) return null
  return (
    <>
      <h3 className="pe-sub">{title}</h3>
      <ul className="pe-list">
        {items.map((it) => (
          <li key={it.id}>
            <span>{it.label}</span>
            <button type="button" className="tb-btn" aria-label={`Quitar ${it.label}`} onClick={() => onRemove(it.id)}>
              <Trash2 size={14} />
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

export function WatermarkDialog({ history, total, onClose }: { history: History; total: number; onClose: () => void }) {
  const { state, commit } = history
  const [text, setText] = useState('CONFIDENCIAL')
  const [size, setSize] = useState(64)
  const [color, setColor] = useState('#c00000')
  const [opacity, setOpacity] = useState(25)
  const [diagonal, setDiagonal] = useState(true)
  const [from, setFrom] = useState(1)
  const [to, setTo] = useState('')
  const add = () => {
    const w: Watermark = { id: uid('w'), text, size, color: colorOf(color), opacity: opacity / 100, diagonal, from: Math.max(1, from), to: to ? Number(to) : null }
    commit((s) => ({ ...s, watermarks: [...s.watermarks, w] }))
    onClose()
  }
  return (
    <Dialog
      title="Marca de agua"
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" onClick={add} disabled={!text.trim()}>
            Añadir
          </button>
        </>
      }
    >
      <div className="pe-form">
        <Field label="Texto" wide>
          <input className="field" value={text} onChange={(e) => setText(e.target.value)} aria-label="Texto de la marca de agua" />
        </Field>
        <Field label="Tamaño (pt)">
          <input className="field" type="number" min={8} max={200} value={size} onChange={(e) => setSize(Number(e.target.value) || 48)} />
        </Field>
        <Field label="Color">
          <input className="field pe-color" type="color" value={color} onChange={(e) => setColor(e.target.value)} />
        </Field>
        <Field label={`Opacidad (${opacity} %)`}>
          <input type="range" min={5} max={100} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} />
        </Field>
        <Field label="Orientación">
          <select className="field" value={diagonal ? 'd' : 'h'} onChange={(e) => setDiagonal(e.target.value === 'd')}>
            <option value="d">En diagonal</option>
            <option value="h">Horizontal</option>
          </select>
        </Field>
        <Field label="Desde la página">
          <input className="field" type="number" min={1} max={total} value={from} onChange={(e) => setFrom(Number(e.target.value) || 1)} />
        </Field>
        <Field label="Hasta (vacío = el final)">
          <input className="field" type="number" min={1} max={total} value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      <ExistingList title="Ya añadidas" items={state.watermarks.map((w) => ({ id: w.id, label: `«${w.text}»` }))} onRemove={(id) => commit((s) => ({ ...s, watermarks: s.watermarks.filter((x) => x.id !== id) }))} />
      <p className="de-note">Es texto real en la página (se puede seleccionar); no impide copiar el contenido.</p>
    </Dialog>
  )
}

/* ── Contraseña y permisos ────────────────────────────────────────────── */

const PERMS: { key: keyof Permissions; label: string }[] = [
  { key: 'print', label: 'Imprimir' },
  { key: 'copy', label: 'Copiar texto e imágenes' },
  { key: 'modify', label: 'Modificar el contenido' },
  { key: 'annotate', label: 'Añadir comentarios' },
  { key: 'fillForms', label: 'Rellenar formularios' },
  { key: 'assemble', label: 'Organizar páginas' }
]

export function SecurityDialog({ history, wasEncrypted, onClose }: { history: History; wasEncrypted: boolean; onClose: () => void }) {
  const { state, commit } = history
  const cur = state.security
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [owner, setOwner] = useState('')
  const [perms, setPerms] = useState<Permissions>(cur?.permissions ?? FULL_PERMISSIONS)
  const mismatch = pw2 !== '' && pw !== pw2
  const restricted = PERMS.some((p) => !perms[p.key])
  const canApply = (pw.length > 0 && pw === pw2) || (pw === '' && pw2 === '' && restricted && owner.length > 0)
  const apply = () => {
    commit((s) => ({ ...s, security: { userPassword: pw, ownerPassword: owner || pw, permissions: perms } }))
    onClose()
  }
  return (
    <Dialog
      title="Proteger con contraseña"
      onClose={onClose}
      actions={
        <>
          {cur && (
            <button
              className="btn btn-danger"
              style={{ marginRight: 'auto' }}
              onClick={() => {
                commit((s) => ({ ...s, security: null }))
                onClose()
              }}
            >
              Quitar la protección
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" onClick={apply} disabled={!canApply}>
            Proteger
          </button>
        </>
      }
    >
      {cur ? (
        <p className="pe-status">
          {cur.userPassword ? 'Este documento se guardará protegido con contraseña para abrirlo.' : 'Este documento se guardará con restricciones de uso (sin contraseña para abrirlo).'}
          {wasEncrypted && ' Ya lo estaba al abrirlo: se conserva la contraseña con la que lo abriste.'}
        </p>
      ) : (
        <p className="pe-status">El documento no tiene contraseña.</p>
      )}
      <div className="pe-form">
        <Field label="Contraseña para abrir">
          <input className="field" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Contraseña para abrir" />
        </Field>
        <Field label="Repite la contraseña">
          <input className="field" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} aria-label="Repite la contraseña" />
        </Field>
        {mismatch && <div className="field-error pe-wide">Las contraseñas no coinciden.</div>}
        <Field label="Contraseña de permisos (opcional)" wide>
          <input className="field" type="password" autoComplete="new-password" value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Contraseña de permisos" placeholder="Si la dejas vacía, es la misma" />
        </Field>
      </div>
      <h3 className="pe-sub">Quien abra el documento con la contraseña puede…</h3>
      <div className="pe-checks">
        {PERMS.map((p) => (
          <label key={p.key} className="settings-check">
            <input type="checkbox" checked={perms[p.key]} onChange={(e) => setPerms({ ...perms, [p.key]: e.target.checked })} /> {p.label}
          </label>
        ))}
      </div>
      <p className="de-note">
        Cifrado AES de 256 bits. La contraseña no se guarda en ningún sitio: si la olvidas no se puede recuperar el documento. Los permisos los respetan los lectores de PDF
        habituales, pero no son una protección fuerte por sí solos. Se aplica al guardar.
      </p>
    </Dialog>
  )
}

/* ── Propiedades ──────────────────────────────────────────────────────── */

export function PropertiesDialog({ history, current, onClose }: { history: History; current: { title?: string; author?: string; subject?: string; keywords?: string }; onClose: () => void }) {
  const { state, commit } = history
  const m = state.meta
  const [title, setTitle] = useState(m.title ?? current.title ?? '')
  const [author, setAuthor] = useState(m.author ?? current.author ?? '')
  const [subject, setSubject] = useState(m.subject ?? current.subject ?? '')
  const [keywords, setKeywords] = useState(m.keywords ?? current.keywords ?? '')
  const [strip, setStrip] = useState(m.strip)
  const apply = () => {
    commit((s) => ({
      ...s,
      meta: strip
        ? { strip: true }
        : {
            strip: false,
            title: title !== (current.title ?? '') ? title : undefined,
            author: author !== (current.author ?? '') ? author : undefined,
            subject: subject !== (current.subject ?? '') ? subject : undefined,
            keywords: keywords !== (current.keywords ?? '') ? keywords : undefined
          }
    }))
    onClose()
  }
  return (
    <Dialog
      title="Propiedades del documento"
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" onClick={apply}>
            Aplicar
          </button>
        </>
      }
    >
      <div className="pe-form">
        <Field label="Título" wide>
          <input className="field" value={title} disabled={strip} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Autor">
          <input className="field" value={author} disabled={strip} onChange={(e) => setAuthor(e.target.value)} />
        </Field>
        <Field label="Asunto">
          <input className="field" value={subject} disabled={strip} onChange={(e) => setSubject(e.target.value)} />
        </Field>
        <Field label="Palabras clave (separadas por comas)" wide>
          <input className="field" value={keywords} disabled={strip} onChange={(e) => setKeywords(e.target.value)} />
        </Field>
      </div>
      <label className="settings-check">
        <input type="checkbox" checked={strip} onChange={(e) => setStrip(e.target.checked)} /> Quitar todos los metadatos al guardar (autor, programa, fechas, XMP)
      </label>
    </Dialog>
  )
}

/* ── Redacción ────────────────────────────────────────────────────────── */

export function RedactDialog({ count, pages, onApply, onClose }: { count: number; pages: number; onApply: (progress: (p: number) => void) => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState<number | null>(null)
  return (
    <Dialog
      title="Aplicar la redacción"
      onClose={() => busy === null && onClose()}
      actions={
        <>
          <button className="btn" onClick={onClose} disabled={busy !== null}>
            Cancelar
          </button>
          <button
            className="btn btn-danger"
            disabled={busy !== null}
            onClick={async () => {
              setBusy(0)
              try {
                await onApply((p) => setBusy(p))
                onClose()
              } finally {
                setBusy(null)
              }
            }}
          >
            Redactar {pages === 1 ? '1 página' : `${pages} páginas`}
          </button>
        </>
      }
    >
      <p className="pe-status">
        Hay {count} {count === 1 ? 'zona marcada' : 'zonas marcadas'} en {pages === 1 ? '1 página' : `${pages} páginas`}.
      </p>
      <ul className="pe-bullets">
        <li>Cada página afectada se convierte en una imagen con las zonas tapadas en negro. Lo que había debajo (texto, imágenes, anotaciones) se elimina del archivo, no se oculta.</li>
        <li>En esas páginas el texto deja de poder seleccionarse y buscarse. Puedes volver a hacerlas buscables con «Reconocer texto (OCR)».</li>
        <li>Los campos de formulario de esas páginas se quitan; los marcadores y los metadatos del documento no se revisan (usa «Propiedades» para quitar metadatos).</li>
        <li>Se puede deshacer mientras no guardes.</li>
      </ul>
      {busy !== null && <ProgressBar value={busy} label="Convirtiendo páginas…" />}
    </Dialog>
  )
}

/* ── OCR ──────────────────────────────────────────────────────────────── */

export function OcrDialog({
  session,
  state,
  current,
  commit,
  services,
  onClose
}: {
  session: PdfSession
  state: PdfEditState
  current: number
  commit: History['commit']
  services: EditorServices
  onClose: () => void
}) {
  const picker = usePagePicker(state.pages.length, current)
  const [langs, setLangs] = useState<'spa+eng' | 'spa' | 'eng'>('spa+eng')
  const [skip, setSkip] = useState(true)
  const [progress, setProgress] = useState<{ value: number; label: string } | null>(null)
  const runner = useRef<OcrRunner | null>(null)
  useEffect(() => () => void runner.current?.cancel(), [])

  const start = async () => {
    const r = new OcrRunner()
    runner.current = r
    setProgress({ value: 0, label: 'Cargando el motor de OCR…' })
    try {
      let targets = picker.pages.map((i) => state.pages[i]!)
      if (skip) {
        const withText = await Promise.all(targets.map(async (p) => (await session.textItems(p)).some((t) => t.str.trim()) || !!state.ocr[p.id]))
        targets = targets.filter((_, k) => !withText[k])
      }
      if (!targets.length) {
        services.toast('info', 'No hay páginas que reconocer', 'Las páginas elegidas ya tienen texto. Desmarca «Omitir las páginas que ya tienen texto» para reconocerlas igualmente.')
        setProgress(null)
        return
      }
      const job = { onProgress: (value: number, label: string) => setProgress({ value, label }) }
      await r.start(langs.split('+'), job)
      const result = await r.run(session, targets, job)
      await r.stop()
      const words = Object.values(result).reduce((n, p) => n + p.words.length, 0)
      commit((s) => ({ ...s, ocr: { ...s.ocr, ...result } }))
      services.toast(
        words ? 'success' : 'info',
        words ? `Texto reconocido en ${targets.length} ${targets.length === 1 ? 'página' : 'páginas'}` : 'No se ha reconocido texto',
        words ? `${words} palabras. Ya se pueden buscar; se guardan como capa invisible al guardar.` : 'La imagen quizá tiene poca calidad o no contiene texto.'
      )
      onClose()
    } catch (err) {
      if (err instanceof Cancelled) services.toast('info', 'Reconocimiento cancelado', 'No se ha cambiado nada.')
      else services.toast('error', 'No se ha podido reconocer el texto', err instanceof Error ? err.message : String(err))
      setProgress(null)
    } finally {
      runner.current = null
    }
  }

  return (
    <Dialog
      title="Reconocer texto (OCR)"
      onClose={() => {
        void runner.current?.cancel()
        onClose()
      }}
      actions={
        progress ? (
          <button className="btn" onClick={() => void runner.current?.cancel()}>
            Cancelar
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Cerrar
            </button>
            <button className="btn btn-primary" onClick={() => void start()} disabled={!picker.pages.length}>
              Reconocer
            </button>
          </>
        )
      }
    >
      {!progress && (
        <div className="pe-form">
          {picker.ui}
          <Field label="Idioma del texto" wide>
            <select className="field" value={langs} onChange={(e) => setLangs(e.target.value as typeof langs)}>
              <option value="spa+eng">Español e inglés</option>
              <option value="spa">Español</option>
              <option value="eng">Inglés</option>
            </select>
          </Field>
          <label className="settings-check pe-wide">
            <input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} /> Omitir las páginas que ya tienen texto
          </label>
        </div>
      )}
      {progress && <ProgressBar value={progress.value} label={progress.label} />}
      <p className="de-note">
        Se hace en este equipo, sin Internet. Añade una capa de texto invisible encima de la imagen: el aspecto de la página no cambia, pero se puede buscar, seleccionar y copiar.
        La precisión depende de la calidad del escaneo.
      </p>
    </Dialog>
  )
}

