import { useMemo, useState } from 'react'
import { Modal } from '../../components/Dialogs'
import {
  PAPER_SIZES,
  PARAGRAPH_DEFAULTS,
  cmToTwips,
  paperOf,
  twipsToCm,
  type PMNode,
  type PageSetup,
  type PaperId
} from '@core/documents/model'
import { blocksHtml } from '@core/documents/render'

/* ── Configurar página ─────────────────────────────────────────────────── */

/** Ancho y alto mínimos del área de texto que dejan los márgenes. */
const MIN_TEXT_CM = 2

const MARGIN_PRESETS: { id: string; label: string; cm: [number, number, number, number] }[] = [
  { id: 'normal', label: 'Normales (2,5 cm)', cm: [2.5, 2.5, 2.5, 2.5] },
  { id: 'narrow', label: 'Estrechos (1,27 cm)', cm: [1.27, 1.27, 1.27, 1.27] },
  { id: 'moderate', label: 'Moderados (2,54 / 1,91 cm)', cm: [2.54, 1.91, 2.54, 1.91] },
  { id: 'wide', label: 'Anchos (2,54 / 5,08 cm)', cm: [2.54, 5.08, 2.54, 5.08] }
]

export function PageSetupDialog({ page, onApply, onClose }: { page: PageSetup; onApply: (p: PageSetup) => void; onClose: () => void }) {
  const [paper, setPaper] = useState<PaperId | 'custom'>(paperOf(page) ?? 'custom')
  const [orientation, setOrientation] = useState(page.orientation)
  const [m, setM] = useState({
    top: twipsToCm(page.margins.top),
    right: twipsToCm(page.margins.right),
    bottom: twipsToCm(page.margins.bottom),
    left: twipsToCm(page.margins.left)
  })
  const [columns, setColumns] = useState(page.columns)
  const size = paper === 'custom' ? { width: Math.min(page.width, page.height), height: Math.max(page.width, page.height) } : PAPER_SIZES[paper]
  const short = Math.min(size.width, size.height)
  const long = Math.max(size.width, size.height)
  const width = orientation === 'landscape' ? long : short
  const height = orientation === 'landscape' ? short : long
  const clamp = (v: number) => cmToTwips(Math.max(0, Math.min(10, v || 0)))
  // Los márgenes tienen que dejar sitio para el texto (antes, con márgenes mayores que el papel,
  // la aplicación se quedaba colgada al paginar).
  const minText = cmToTwips(MIN_TEXT_CM)
  const tooBig = width - clamp(m.left) - clamp(m.right) < minText || height - clamp(m.top) - clamp(m.bottom) < minText
  const field = (k: keyof typeof m, label: string) => (
    <label className="de-field">
      <span>{label}</span>
      <input
        className="field"
        type="number"
        min={0}
        max={10}
        step={0.1}
        value={m[k]}
        aria-invalid={tooBig || undefined}
        onChange={(e) => setM({ ...m, [k]: Number(e.target.value) })}
      />
      <span className="de-unit">cm</span>
    </label>
  )
  return (
    <Modal onClose={onClose} label="Configurar página">
      <div className="settings" style={{ width: 'min(480px, calc(100vw - 32px))' }}>
        <h2>Configurar página</h2>
        <div className="de-form">
          <label className="de-field de-field-wide">
            <span>Tamaño del papel</span>
            <select className="field" value={paper} onChange={(e) => setPaper(e.target.value as PaperId)}>
              {Object.entries(PAPER_SIZES).map(([id, p]) => (
                <option key={id} value={id}>
                  {p.label}
                </option>
              ))}
              {paper === 'custom' && <option value="custom">Personalizado</option>}
            </select>
          </label>
          <div className="de-field de-field-wide">
            <span>Orientación</span>
            <div className="segmented" role="group" aria-label="Orientación">
              <button type="button" aria-pressed={orientation === 'portrait'} onClick={() => setOrientation('portrait')}>
                Vertical
              </button>
              <button type="button" aria-pressed={orientation === 'landscape'} onClick={() => setOrientation('landscape')}>
                Horizontal
              </button>
            </div>
          </div>
          <div className="de-field de-field-wide">
            <span>Márgenes</span>
            <select
              className="field"
              value=""
              onChange={(e) => {
                const p = MARGIN_PRESETS.find((x) => x.id === e.target.value)
                if (p) setM({ top: p.cm[0], right: p.cm[1], bottom: p.cm[2], left: p.cm[3] })
              }}
            >
              <option value="">Elegir un ajuste…</option>
              {MARGIN_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          {field('top', 'Superior')}
          {field('bottom', 'Inferior')}
          {field('left', 'Izquierdo')}
          {field('right', 'Derecho')}
          <div className="de-field de-field-wide">
            <span>Columnas</span>
            <div className="segmented" role="group" aria-label="Columnas">
              {[1, 2, 3].map((n) => (
                <button key={n} type="button" aria-pressed={columns === n} onClick={() => setColumns(n)}>
                  {n}
                </button>
              ))}
            </div>
          </div>
          {columns > 1 && <p className="de-note">Las columnas se aplican al imprimir, al exportar a PDF y en Word; en pantalla el texto se muestra en una columna.</p>}
          {tooBig && (
            <p className="field-error de-field-wide" role="alert">
              Los márgenes no dejan sitio para el texto: el área de escritura debe medir al menos {MIN_TEXT_CM} cm de ancho y de alto.
            </p>
          )}
        </div>
        <div className="dialog-actions">
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            className="btn btn-primary"
            disabled={tooBig}
            onClick={() => {
              onApply({
                ...page,
                width,
                height,
                orientation,
                margins: { ...page.margins, top: clamp(m.top), right: clamp(m.right), bottom: clamp(m.bottom), left: clamp(m.left) },
                columns
              })
            }}
          >
            Aplicar
          </button>
        </div>
      </div>
    </Modal>
  )
}

/* ── Encabezado y pie ──────────────────────────────────────────────────── */

type Align = 'left' | 'center' | 'right'

/** Texto plano con marcadores {página} y {total} ↔ párrafos con campos. */
function toEditable(paras: PMNode[]): { text: string; align: Align } {
  const align = ((paras[0]?.attrs?.['textAlign'] as Align | null) ?? 'left') as Align
  const text = paras
    .map((p) =>
      (p.content ?? [])
        .map((n) => (n.type === 'text' ? n.text : n.type === 'field' ? (n.attrs?.['kind'] === 'pages' ? '{total}' : '{página}') : n.type === 'hardBreak' ? '\n' : ''))
        .join('')
    )
    .join('\n')
  return { text, align }
}

function fromEditable(text: string, align: Align): PMNode[] {
  if (!text.trim()) return []
  return text.split('\n').map((line) => {
    const content: PMNode[] = []
    for (const part of line.split(/(\{página\}|\{total\})/)) {
      if (!part) continue
      if (part === '{página}') content.push({ type: 'field', attrs: { kind: 'page' } })
      else if (part === '{total}') content.push({ type: 'field', attrs: { kind: 'pages' } })
      else content.push({ type: 'text', text: part })
    }
    return { type: 'paragraph', attrs: { ...PARAGRAPH_DEFAULTS, textAlign: align === 'left' ? null : align }, content: content.length ? content : undefined }
  })
}

function HFEditor({ label, value, onChange }: { label: string; value: { text: string; align: Align }; onChange: (v: { text: string; align: Align }) => void }) {
  const insert = (token: string) => onChange({ ...value, text: value.text + token })
  const preview = useMemo(() => {
    const html = blocksHtml(fromEditable(value.text, value.align), true)
    return html.replace(/<span class="de-field-page"><\/span>/g, '3').replace(/<span class="de-field-pages"><\/span>/g, '10')
  }, [value])
  return (
    <section className="de-hf-edit">
      <div className="de-hf-edit-head">
        <h3>{label}</h3>
        <div className="segmented" role="group" aria-label={`Alineación del ${label.toLowerCase()}`}>
          {(['left', 'center', 'right'] as const).map((a) => (
            <button key={a} type="button" aria-pressed={value.align === a} onClick={() => onChange({ ...value, align: a })}>
              {a === 'left' ? 'Izquierda' : a === 'center' ? 'Centro' : 'Derecha'}
            </button>
          ))}
        </div>
      </div>
      <textarea
        className="field de-hf-text"
        aria-label={label}
        rows={2}
        placeholder="Sin texto"
        value={value.text}
        onChange={(e) => onChange({ ...value, text: e.target.value })}
      />
      <div className="de-hf-tools">
        <button type="button" className="btn btn-ghost" onClick={() => insert('{página}')}>
          Insertar número de página
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => insert('{total}')}>
          Insertar total de páginas
        </button>
      </div>
      {value.text.trim() && (
        <div className="de-hf-preview" aria-label="Vista previa">
          <span>Vista previa (página 3 de 10)</span>
          <div className="de-doc" dangerouslySetInnerHTML={{ __html: preview }} />
        </div>
      )}
    </section>
  )
}

export function HeaderFooterDialog({
  header,
  footer,
  onApply,
  onClose
}: {
  header: PMNode[]
  footer: PMNode[]
  onApply: (h: PMNode[], f: PMNode[]) => void
  onClose: () => void
}) {
  const [h, setH] = useState(() => toEditable(header))
  const [f, setF] = useState(() => toEditable(footer))
  const formatted = [...header, ...footer].some((p) => (p.content ?? []).some((n) => (n.marks ?? []).length > 0 || n.type === 'image'))
  return (
    <Modal onClose={onClose} label="Encabezado y pie de página">
      <div className="settings" style={{ width: 'min(560px, calc(100vw - 32px))' }}>
        <h2>Encabezado y pie de página</h2>
        <p className="de-note">Se repiten en todas las páginas. Usa {'{página}'} y {'{total}'} para los números de página.</p>
        {formatted && <p className="de-note">Al guardar estos cambios, el encabezado y el pie quedan como texto sin formato especial.</p>}
        <HFEditor label="Encabezado" value={h} onChange={setH} />
        <HFEditor label="Pie de página" value={f} onChange={setF} />
        <div className="dialog-actions">
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" onClick={() => onApply(fromEditable(h.text, h.align), fromEditable(f.text, f.align))}>
            Aplicar
          </button>
        </div>
      </div>
    </Modal>
  )
}

/* ── Enlace ────────────────────────────────────────────────────────────── */

export function LinkDialog({
  initial,
  hasSelection,
  onApply,
  onRemove,
  onClose
}: {
  initial: string
  hasSelection: boolean
  onApply: (href: string, text: string | null) => void
  onRemove: () => void
  onClose: () => void
}) {
  const [href, setHref] = useState(initial)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  return (
    <Modal onClose={onClose} label="Enlace">
      <form
        className="dialog"
        onSubmit={(e) => {
          e.preventDefault()
          let url = href.trim()
          if (!url) return setError('Escribe una dirección.')
          if (/^www\./i.test(url)) url = `https://${url}`
          if (!/^(https?:\/\/|mailto:|#)/i.test(url)) {
            if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(url)) url = `mailto:${url}`
            else return setError('La dirección debe empezar por https:// o ser un correo electrónico.')
          }
          onApply(url, hasSelection ? null : text.trim() || url)
        }}
      >
        <h2>{initial ? 'Editar enlace' : 'Insertar enlace'}</h2>
        <input className="field" autoFocus placeholder="https://… o correo@ejemplo.com" aria-label="Dirección" value={href} onChange={(e) => setHref(e.target.value)} />
        {!hasSelection && <input className="field" placeholder="Texto que se mostrará" aria-label="Texto" value={text} onChange={(e) => setText(e.target.value)} />}
        {error && <div className="field-error">{error}</div>}
        <div className="dialog-actions">
          {initial && (
            <button type="button" className="btn btn-ghost" onClick={onRemove}>
              Quitar enlace
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary">
            Aplicar
          </button>
        </div>
      </form>
    </Modal>
  )
}

/* ── Comentario nuevo ──────────────────────────────────────────────────── */

export function CommentDialog({ quote, onAdd, onClose }: { quote: string; onAdd: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  return (
    <Modal onClose={onClose} label="Nuevo comentario">
      <form
        className="dialog"
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim()) onAdd(text.trim())
        }}
      >
        <h2>Nuevo comentario</h2>
        <p className="de-quote">«{quote.length > 120 ? `${quote.slice(0, 120)}…` : quote}»</p>
        <textarea className="field de-hf-text" rows={4} autoFocus aria-label="Comentario" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary" disabled={!text.trim()}>
            Comentar
          </button>
        </div>
      </form>
    </Modal>
  )
}

/* ── Resultado de comparar ─────────────────────────────────────────────── */

export function CompareDialog({
  result,
  otherName,
  onCreate,
  onClose
}: {
  result: { doc: PMNode; insertions: number; deletions: number }
  otherName: string
  onCreate: () => void
  onClose: () => void
}) {
  const html = useMemo(() => blocksHtml(result.doc.content?.flatMap((s) => s.content ?? []) ?? [], false), [result])
  return (
    <Modal onClose={onClose} label="Comparación de documentos">
      <div className="settings" style={{ width: 'min(760px, calc(100vw - 32px))' }}>
        <h2>Comparación con «{otherName}»</h2>
        <p className="de-note">
          {result.insertions === 0 && result.deletions === 0
            ? 'Los dos documentos tienen el mismo texto.'
            : `${result.insertions} inserciones y ${result.deletions} eliminaciones. En verde lo que aparece en «${otherName}» y en rojo lo que solo está en este documento.`}
        </p>
        <div className="de-compare de-doc" dangerouslySetInnerHTML={{ __html: html }} />
        <div className="dialog-actions">
          <button className="btn" onClick={onClose}>
            Cerrar
          </button>
          <button className="btn btn-primary" onClick={onCreate} disabled={result.insertions === 0 && result.deletions === 0}>
            Crear documento con los cambios marcados…
          </button>
        </div>
      </div>
    </Modal>
  )
}
