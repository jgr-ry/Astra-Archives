import { useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Lock, Trash2, X } from 'lucide-react'
import type { BatchOptions, CompressReport } from '@core/pdf/ops'
import { chunks, describePages, parseRanges } from '@core/pdf/ranges'
import { comparePages, diffReport, pageText, type PageDiff, type TextItem } from '@core/pdf/text'
import type { PdfEditState } from '@core/pdf/types'
import { colorOf } from '@core/pdf/annotations'
import { fileSize as formatSize } from '../../lib/format'
import type { EditorServices } from '../types'
import { Dialog, Field, ProgressBar, usePagePicker } from './dialogs'
import { IMAGE_EXTENSIONS, imageToPngOrJpeg } from './images'
import { PasswordNeeded, pdfOps, type ImageOptions } from './opsClient'
import { Cancelled, exportPngs } from './raster'
import { openSource, PdfSession } from './session'

const PDF_FILTER = [{ name: 'Documento PDF', extensions: ['pdf'] }]

interface Common {
  services: EditorServices
  /** El documento actual con todas las ediciones (lo que se guardaría). */
  build: () => Promise<Uint8Array>
  baseName: string
  onClose: () => void
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

function Saved({ path, name, services, onClose }: { path: string; name: string; services: EditorServices; onClose: () => void }) {
  return (
    <div className="pe-done">
      <p className="pe-status">Se ha guardado «{name}». El documento abierto no ha cambiado.</p>
      <div className="dialog-actions">
        <button className="btn" onClick={onClose}>
          Cerrar
        </button>
        <button
          className="btn btn-primary"
          onClick={() => {
            void services.openPaths([path])
            onClose()
          }}
        >
          Abrir «{name}»
        </button>
      </div>
    </div>
  )
}

/* ── Unir ─────────────────────────────────────────────────────────────── */

interface MergeEntry {
  id: string
  name: string
  current?: boolean
  bytes?: Uint8Array
  password?: string
  pages?: number
  locked?: boolean
  error?: string
}

export function MergeDialog({ services, build, baseName, onClose, currentPages }: Common & { currentPages: number }) {
  const [entries, setEntries] = useState<MergeEntry[]>([{ id: 'cur', name: `${baseName}.pdf (este documento)`, current: true, pages: currentPages }])
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ path: string; name: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const inspect = async (e: MergeEntry): Promise<MergeEntry> => {
    try {
      const info = await pdfOps.inspect({ bytes: e.bytes!, password: e.password })
      return { ...e, pages: info.pages, locked: false, error: undefined }
    } catch (err) {
      if (err instanceof PasswordNeeded) return { ...e, locked: true, error: err.retry ? 'La contraseña no es correcta.' : undefined }
      return { ...e, error: errText(err) }
    }
  }

  const add = async () => {
    const files = await services.pickFiles({ title: 'Elegir PDF para unir', filters: PDF_FILTER, multiple: true })
    const fresh = await Promise.all(files.map((f, i) => inspect({ id: `f${Date.now()}${i}`, name: f.name, bytes: f.bytes })))
    setEntries((list) => [...list, ...fresh])
  }

  const move = (i: number, d: -1 | 1) =>
    setEntries((list) => {
      const next = [...list]
      const j = i + d
      if (j < 0 || j >= next.length) return list
      ;[next[i], next[j]] = [next[j]!, next[i]!]
      return next
    })

  const ready = entries.length >= 2 && entries.every((e) => e.current || (e.pages && !e.locked && !e.error))

  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      const current = entries.some((e) => e.current) ? await build() : null
      const files = entries.map((e) => (e.current ? { name: e.name, bytes: current! } : { name: e.name, bytes: e.bytes!, password: e.password }))
      const out = await pdfOps.merge(files)
      const saved = await services.saveFile({ title: 'Guardar el PDF unido', defaultName: `${baseName} (unido).pdf`, filters: PDF_FILTER }, out)
      if (saved) setDone({ path: saved.path, name: saved.name })
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      title="Unir PDF"
      onClose={onClose}
      width={560}
      actions={
        done ? null : (
          <>
            <button className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button className="btn btn-primary" disabled={!ready || busy} onClick={() => void run()}>
              {busy ? 'Uniendo…' : 'Unir y guardar…'}
            </button>
          </>
        )
      }
    >
      {done ? (
        <Saved {...done} services={services} onClose={onClose} />
      ) : (
        <>
          <p className="pe-status">Los archivos se unen en este orden en un PDF nuevo. Los originales no se modifican.</p>
          <ul className="pe-files" aria-label="Archivos que se unen">
            {entries.map((e, i) => (
              <li key={e.id}>
                <span className="pe-file-name" title={e.name}>
                  {e.locked && <Lock size={13} />} {e.name}
                </span>
                <span className="pe-file-meta">{e.error ? <span className="field-error">{e.error}</span> : e.locked ? '' : `${e.pages} ${e.pages === 1 ? 'pág.' : 'págs.'}`}</span>
                {e.locked && (
                  <form
                    className="pe-inline"
                    onSubmit={async (ev) => {
                      ev.preventDefault()
                      const pw = String(new FormData(ev.currentTarget).get('pw') ?? '')
                      const upd = await inspect({ ...e, password: pw })
                      setEntries((list) => list.map((x) => (x.id === e.id ? upd : x)))
                    }}
                  >
                    <input name="pw" type="password" className="field pe-small" placeholder="Contraseña" aria-label={`Contraseña de ${e.name}`} />
                    <button className="btn" type="submit">
                      Abrir
                    </button>
                  </form>
                )}
                <button type="button" className="tb-btn" aria-label="Subir" disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp size={14} />
                </button>
                <button type="button" className="tb-btn" aria-label="Bajar" disabled={i === entries.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDown size={14} />
                </button>
                <button type="button" className="tb-btn" aria-label={`Quitar ${e.name}`} onClick={() => setEntries((l) => l.filter((x) => x.id !== e.id))}>
                  <X size={14} />
                </button>
              </li>
            ))}
          </ul>
          <button className="btn" onClick={() => void add()}>
            Añadir PDF…
          </button>
          {error && <div className="field-error">{error}</div>}
          <p className="de-note">Se conservan páginas, anotaciones e imágenes. Los formularios rellenables de los archivos unidos pasan a ser contenido fijo de la página.</p>
        </>
      )}
    </Dialog>
  )
}

/* ── Dividir y extraer ────────────────────────────────────────────────── */

export function SplitDialog({ services, build, baseName, onClose, total }: Common & { total: number }) {
  const [mode, setMode] = useState<'ranges' | 'every'>('ranges')
  const [ranges, setRanges] = useState(total > 1 ? `1-${Math.ceil(total / 2)}, ${Math.ceil(total / 2) + 1}-${total}` : '1')
  const [every, setEvery] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string[] | null>(null)
  const parsed = mode === 'ranges' ? parseRanges(ranges, total) : { ok: true as const, groups: chunks(total, every) }
  const groups = parsed.ok ? parsed.groups : []
  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      const parts = await pdfOps.split(await build(), groups)
      const files = parts.map((data, i) => ({ name: `${baseName} (págs. ${describePages(groups[i]!).replace(/, /g, ' y ')}).pdf`, data }))
      const paths = await services.saveMany({ title: 'Elige la carpeta para los archivos' }, files)
      if (paths) setSaved(paths)
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      title="Dividir el PDF"
      onClose={onClose}
      actions={
        saved ? (
          <button className="btn btn-primary" onClick={onClose}>
            Cerrar
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button className="btn btn-primary" disabled={!groups.length || busy} onClick={() => void run()}>
              {busy ? 'Dividiendo…' : `Crear ${groups.length} ${groups.length === 1 ? 'archivo' : 'archivos'}…`}
            </button>
          </>
        )
      }
    >
      {saved ? (
        <p className="pe-status">
          Se han creado {saved.length} {saved.length === 1 ? 'archivo' : 'archivos'} en la carpeta elegida. El documento abierto no ha cambiado.
        </p>
      ) : (
        <>
          <div className="segmented" role="group" aria-label="Cómo dividir">
            <button type="button" aria-pressed={mode === 'ranges'} onClick={() => setMode('ranges')}>
              Por intervalos
            </button>
            <button type="button" aria-pressed={mode === 'every'} onClick={() => setMode('every')}>
              Cada N páginas
            </button>
          </div>
          <div className="pe-form">
            {mode === 'ranges' ? (
              <Field label="Un archivo por cada intervalo (separados por comas)" wide>
                <input className="field" aria-label="Intervalos" value={ranges} onChange={(e) => setRanges(e.target.value)} />
              </Field>
            ) : (
              <Field label="Páginas por archivo" wide>
                <input className="field" type="number" min={1} max={total} aria-label="Páginas por archivo" value={every} onChange={(e) => setEvery(Math.max(1, Number(e.target.value) || 1))} />
              </Field>
            )}
          </div>
          {!parsed.ok && <div className="field-error">{parsed.error}</div>}
          {groups.length > 0 && (
            <p className="pe-status">
              Se crearán {groups.length} {groups.length === 1 ? 'archivo' : 'archivos'}: {groups.slice(0, 8).map((g) => describePages(g)).join(' · ')}
              {groups.length > 8 ? ' …' : ''}
            </p>
          )}
          {error && <div className="field-error">{error}</div>}
        </>
      )}
    </Dialog>
  )
}

/* ── Imágenes a PDF ───────────────────────────────────────────────────── */

export function ImagesDialog({ services, onClose }: Omit<Common, 'build' | 'baseName'>) {
  const [images, setImages] = useState<{ id: string; name: string; bytes: Uint8Array; url: string }[]>([])
  const [paper, setPaper] = useState<'a4' | 'letter' | 'fit'>('a4')
  const [margin, setMargin] = useState(24)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ path: string; name: string } | null>(null)
  const add = async () => {
    const files = await services.pickFiles({ title: 'Elegir imágenes', filters: [{ name: 'Imágenes', extensions: IMAGE_EXTENSIONS }], multiple: true })
    const out: { id: string; name: string; bytes: Uint8Array; url: string }[] = []
    for (const f of files) {
      try {
        const img = await imageToPngOrJpeg(f.name, f.bytes)
        out.push({ id: `${Date.now()}${out.length}`, name: f.name, bytes: img.bytes, url: URL.createObjectURL(new Blob([img.bytes as BlobPart])) })
      } catch (err) {
        setError(errText(err))
      }
    }
    setImages((l) => [...l, ...out])
  }
  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      const out = await pdfOps.images(
        images.map((i) => ({ name: i.name, bytes: i.bytes })),
        paper,
        paper === 'fit' ? 0 : margin
      )
      const first = images[0]!.name.replace(/\.[^.]+$/, '')
      const saved = await services.saveFile({ title: 'Guardar el PDF', defaultName: `${images.length > 1 ? 'Imágenes' : first}.pdf`, filters: PDF_FILTER }, out)
      if (saved) setDone({ path: saved.path, name: saved.name })
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      title="Crear un PDF con imágenes"
      onClose={onClose}
      width={560}
      actions={
        done ? null : (
          <>
            <button className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button className="btn btn-primary" disabled={!images.length || busy} onClick={() => void run()}>
              {busy ? 'Creando…' : 'Crear y guardar…'}
            </button>
          </>
        )
      }
    >
      {done ? (
        <Saved {...done} services={services} onClose={onClose} />
      ) : (
        <>
          <div className="pe-image-grid">
            {images.map((im, i) => (
              <figure key={im.id}>
                <img src={im.url} alt={im.name} />
                <figcaption title={im.name}>
                  {i + 1}. {im.name}
                </figcaption>
                <div>
                  <button type="button" className="tb-btn" aria-label="Antes" disabled={i === 0} onClick={() => setImages((l) => swap(l, i, i - 1))}>
                    <ArrowUp size={13} />
                  </button>
                  <button type="button" className="tb-btn" aria-label="Después" disabled={i === images.length - 1} onClick={() => setImages((l) => swap(l, i, i + 1))}>
                    <ArrowDown size={13} />
                  </button>
                  <button type="button" className="tb-btn" aria-label={`Quitar ${im.name}`} onClick={() => setImages((l) => l.filter((x) => x.id !== im.id))}>
                    <Trash2 size={13} />
                  </button>
                </div>
              </figure>
            ))}
          </div>
          <button className="btn" onClick={() => void add()}>
            Añadir imágenes…
          </button>
          <div className="pe-form">
            <Field label="Tamaño de página">
              <select className="field" value={paper} onChange={(e) => setPaper(e.target.value as typeof paper)}>
                <option value="a4">A4</option>
                <option value="letter">Carta</option>
                <option value="fit">El de cada imagen</option>
              </select>
            </Field>
            {paper !== 'fit' && (
              <Field label="Margen (pt)">
                <input className="field" type="number" min={0} max={144} value={margin} onChange={(e) => setMargin(Number(e.target.value) || 0)} />
              </Field>
            )}
          </div>
          {error && <div className="field-error">{error}</div>}
        </>
      )}
    </Dialog>
  )
}

function swap<T>(l: T[], i: number, j: number): T[] {
  const n = [...l]
  ;[n[i], n[j]] = [n[j]!, n[i]!]
  return n
}

/* ── Exportar como imágenes ───────────────────────────────────────────── */

export function ExportPngDialog({ services, build, baseName, onClose, total, current }: Common & { total: number; current: number }) {
  const picker = usePagePicker(total, current)
  const [dpi, setDpi] = useState(150)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const cancel = useRef({ cancelled: false })
  const run = async () => {
    cancel.current = { cancelled: false }
    setProgress(0)
    setError(null)
    try {
      const bytes = await build()
      const pngs = await exportPngs(bytes, picker.pages, dpi, (d, t) => setProgress(d / t), cancel.current)
      const width = String(total).length
      const files = pngs.map((data, k) => ({ name: `${baseName} - página ${String(picker.pages[k]! + 1).padStart(width, '0')}.png`, data }))
      const paths = await services.saveMany({ title: 'Elige la carpeta para las imágenes' }, files)
      if (paths) onClose()
    } catch (err) {
      if (!(err instanceof Cancelled)) setError(errText(err))
    } finally {
      setProgress(null)
    }
  }
  return (
    <Dialog
      title="Exportar páginas como imágenes PNG"
      onClose={() => {
        cancel.current.cancelled = true
        onClose()
      }}
      actions={
        progress !== null ? (
          <button className="btn" onClick={() => (cancel.current.cancelled = true)}>
            Cancelar
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Cerrar
            </button>
            <button className="btn btn-primary" disabled={!picker.pages.length} onClick={() => void run()}>
              Exportar {picker.pages.length} {picker.pages.length === 1 ? 'imagen' : 'imágenes'}…
            </button>
          </>
        )
      }
    >
      <div className="pe-form">
        {picker.ui}
        <Field label="Resolución" wide>
          <select className="field" value={dpi} onChange={(e) => setDpi(Number(e.target.value))}>
            <option value={72}>72 ppp (pantalla, archivos pequeños)</option>
            <option value={150}>150 ppp (recomendado)</option>
            <option value={300}>300 ppp (impresión)</option>
          </select>
        </Field>
      </div>
      {progress !== null && <ProgressBar value={progress} label="Generando imágenes…" />}
      {error && <div className="field-error">{error}</div>}
    </Dialog>
  )
}

/* ── Comprimir ────────────────────────────────────────────────────────── */

const DPI_SIDE: Record<string, number> = { '150': 1800, '110': 1300, '72': 850 }

export function CompressDialog({ services, build, baseName, onClose }: Common) {
  const [images, setImages] = useState(true)
  const [level, setLevel] = useState<'150' | '110' | '72'>('150')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ bytes: Uint8Array; report: CompressReport } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      const opts: ImageOptions | null = images ? { maxSide: DPI_SIDE[level]!, quality: level === '72' ? 0.6 : 0.75 } : null
      setResult(await pdfOps.compress(await build(), opts))
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }
  const save = async () => {
    if (!result) return
    const saved = await services.saveFile({ title: 'Guardar copia comprimida', defaultName: `${baseName} (comprimido).pdf`, filters: PDF_FILTER }, result.bytes)
    if (saved) onClose()
  }
  const r = result?.report
  const change = r ? Math.round((1 - r.after / r.before) * 100) : 0
  return (
    <Dialog
      title="Comprimir el PDF"
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          {result ? (
            <button className="btn btn-primary" onClick={() => void save()} disabled={!r || r.after >= r.before}>
              Guardar copia comprimida…
            </button>
          ) : (
            <button className="btn btn-primary" onClick={() => void run()} disabled={busy}>
              {busy ? 'Comprimiendo…' : 'Comprimir'}
            </button>
          )}
        </>
      }
    >
      {!result && (
        <>
          <p className="pe-status">Siempre se reescribe la estructura del archivo (flujos de objetos y sin objetos sobrantes), sin perder calidad.</p>
          <label className="settings-check">
            <input type="checkbox" checked={images} onChange={(e) => setImages(e.target.checked)} /> Reducir también las imágenes grandes (con pérdida de calidad)
          </label>
          {images && (
            <div className="pe-form">
              <Field label="Calidad de las imágenes" wide>
                <select className="field" value={level} onChange={(e) => setLevel(e.target.value as typeof level)}>
                  <option value="150">Alta: hasta unos 150 ppp en A4</option>
                  <option value="110">Media: hasta unos 110 ppp</option>
                  <option value="72">Baja: hasta unos 72 ppp (solo pantalla)</option>
                </select>
              </Field>
            </div>
          )}
          <p className="de-note">
            Solo se reducen las fotos en JPEG y las imágenes RGB o en grises sin transparencia; las demás se dejan como están. Si el PDF es casi todo texto, apenas cambiará.
          </p>
        </>
      )}
      {r && (
        <div className="pe-report">
          <p className="pe-status">
            {r.after < r.before ? (
              <>
                Pasa de <strong>{formatSize(r.before)}</strong> a <strong>{formatSize(r.after)}</strong> ({change} % menos).
              </>
            ) : (
              <>
                No se ha conseguido reducirlo: ocupa {formatSize(r.after)} frente a {formatSize(r.before)}. El archivo ya estaba optimizado; no hace falta guardar una copia.
              </>
            )}
          </p>
          {images && (
            <p className="de-note">
              {r.imagesFound === 0
                ? 'El documento no tiene imágenes.'
                : `Imágenes: ${r.imagesFound}; reducidas: ${r.imagesReduced}.${r.imagesReduced < r.imagesFound ? ' El resto ya era pequeño o no se puede recodificar sin riesgo.' : ''}`}
            </p>
          )}
        </div>
      )}
      {error && <div className="field-error">{error}</div>}
    </Dialog>
  )
}

/* ── Lotes ────────────────────────────────────────────────────────────── */

export function BatchDialog({ services, onClose }: Omit<Common, 'build' | 'baseName'>) {
  const [files, setFiles] = useState<{ name: string; bytes: Uint8Array }[]>([])
  const [rotate, setRotate] = useState(0)
  const [wm, setWm] = useState('')
  const [numbers, setNumbers] = useState(false)
  const [password, setPassword] = useState('')
  const [inputPw, setInputPw] = useState('')
  const [compress, setCompress] = useState(false)
  const [images, setImages] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [result, setResult] = useState<{ ok: string[]; failed: { name: string; error: string }[]; saved: boolean } | null>(null)
  const cancel = useRef(false)
  const nothing = !rotate && !wm.trim() && !numbers && !password && !compress
  const add = async () => {
    const picked = await services.pickFiles({ title: 'Elegir PDF', filters: PDF_FILTER, multiple: true })
    setFiles((l) => [...l, ...picked.map((p) => ({ name: p.name, bytes: p.bytes }))])
  }
  const run = async () => {
    cancel.current = false
    setProgress(0)
    const options: BatchOptions = {
      rotate,
      watermark: wm.trim() ? { text: wm.trim(), size: 60, color: colorOf('#c00000'), opacity: 0.22, diagonal: true } : null,
      stamp: numbers ? { text: '{n} / {total}', position: 'bottom-center', size: 9, color: [0.2, 0.2, 0.2], margin: 24 } : null,
      security: password ? { userPassword: password, ownerPassword: password, permissions: { print: true, copy: true, modify: true, annotate: true, fillForms: true, assemble: true } } : null,
      compress
    }
    const ok: { name: string; data: Uint8Array }[] = []
    const failed: { name: string; error: string }[] = []
    for (const [i, f] of files.entries()) {
      if (cancel.current) break
      setProgress(i / files.length)
      try {
        const data = await pdfOps.batch({ name: f.name, bytes: f.bytes, password: inputPw || undefined }, options, compress && images ? { maxSide: 1800, quality: 0.75 } : null)
        ok.push({ name: f.name.replace(/\.pdf$/i, '') + ' (procesado).pdf', data })
      } catch (err) {
        failed.push({ name: f.name, error: err instanceof PasswordNeeded ? 'Está protegido con contraseña (escribe la de los archivos de entrada).' : errText(err) })
      }
    }
    setProgress(null)
    let saved = false
    if (ok.length) saved = !!(await services.saveMany({ title: 'Elige la carpeta de salida' }, ok))
    setResult({ ok: ok.map((o) => o.name), failed, saved })
  }
  return (
    <Dialog
      title="Procesar varios PDF a la vez"
      onClose={() => {
        cancel.current = true
        onClose()
      }}
      width={580}
      actions={
        result ? (
          <button className="btn btn-primary" onClick={onClose}>
            Cerrar
          </button>
        ) : progress !== null ? (
          <button className="btn" onClick={() => (cancel.current = true)}>
            Detener
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button className="btn btn-primary" disabled={!files.length || nothing} onClick={() => void run()}>
              Procesar {files.length} {files.length === 1 ? 'archivo' : 'archivos'}…
            </button>
          </>
        )
      }
    >
      {result ? (
        <div className="pe-report">
          <p className="pe-status">
            {result.ok.length
              ? result.saved
                ? `Se han guardado ${result.ok.length} ${result.ok.length === 1 ? 'archivo' : 'archivos'} en la carpeta elegida.`
                : 'No se ha elegido carpeta: no se ha guardado nada.'
              : 'No se ha podido procesar ningún archivo.'}{' '}
            Los originales no se han modificado.
          </p>
          {result.failed.length > 0 && (
            <ul className="pe-list">
              {result.failed.map((f) => (
                <li key={f.name}>
                  <span>
                    <strong>{f.name}</strong>: {f.error}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <>
          <ul className="pe-files" aria-label="Archivos del lote">
            {files.map((f, i) => (
              <li key={`${f.name}${i}`}>
                <span className="pe-file-name">{f.name}</span>
                <span className="pe-file-meta">{formatSize(f.bytes.length)}</span>
                <button type="button" className="tb-btn" aria-label={`Quitar ${f.name}`} onClick={() => setFiles((l) => l.filter((_, k) => k !== i))}>
                  <X size={14} />
                </button>
              </li>
            ))}
          </ul>
          <button className="btn" onClick={() => void add()}>
            Añadir PDF…
          </button>
          <div className="pe-form">
            <Field label="Girar todas las páginas">
              <select className="field" value={rotate} onChange={(e) => setRotate(Number(e.target.value))}>
                <option value={0}>No girar</option>
                <option value={90}>90° a la derecha</option>
                <option value={180}>180°</option>
                <option value={270}>90° a la izquierda</option>
              </select>
            </Field>
            <Field label="Marca de agua (vacío = ninguna)">
              <input className="field" value={wm} onChange={(e) => setWm(e.target.value)} aria-label="Marca de agua del lote" />
            </Field>
            <Field label="Proteger con contraseña (vacío = no)">
              <input className="field" type="password" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Contraseña de salida" />
            </Field>
            <Field label="Contraseña de los archivos de entrada (si la tienen)">
              <input className="field" type="password" value={inputPw} onChange={(e) => setInputPw(e.target.value)} aria-label="Contraseña de entrada" />
            </Field>
            <label className="settings-check pe-wide">
              <input type="checkbox" checked={numbers} onChange={(e) => setNumbers(e.target.checked)} /> Numerar las páginas (abajo, «1 / N»)
            </label>
            <label className="settings-check pe-wide">
              <input type="checkbox" checked={compress} onChange={(e) => setCompress(e.target.checked)} /> Comprimir
            </label>
            {compress && (
              <label className="settings-check pe-wide">
                <input type="checkbox" checked={images} onChange={(e) => setImages(e.target.checked)} /> Reducir también las imágenes grandes
              </label>
            )}
          </div>
          {progress !== null && <ProgressBar value={progress} label="Procesando…" />}
          <p className="de-note">Cada resultado se guarda como «nombre (procesado).pdf» en la carpeta que elijas. Nunca se sobrescriben los originales.</p>
        </>
      )}
    </Dialog>
  )
}

/* ── Comparar ─────────────────────────────────────────────────────────── */

export interface CompareResult {
  name: string
  diffs: PageDiff[]
  report: string
}

async function textsOf(session: PdfSession, state: PdfEditState): Promise<string[]> {
  const out: string[] = []
  for (const inst of state.pages) {
    const items: TextItem[] = [...(await session.textItems(inst))]
    for (const w of state.ocr[inst.id]?.words ?? []) items.push({ str: w.text, x: w.rect[0], y: w.rect[1], w: w.rect[2] - w.rect[0], h: w.rect[3] - w.rect[1] })
    out.push(pageText(items))
  }
  return out
}

export function CompareDialog({ services, session, state, baseName, onResult, onClose }: Omit<Common, 'build'> & { session: PdfSession; state: PdfEditState; onResult: (r: CompareResult) => void }) {
  const [picked, setPicked] = useState<{ name: string; bytes: Uint8Array } | null>(null)
  const [needPw, setNeedPw] = useState(false)
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (file: { name: string; bytes: Uint8Array }, password?: string) => {
    setBusy(true)
    setError(null)
    let other: PdfSession | null = null
    try {
      const src = await openSource(file.bytes, password)
      other = new PdfSession(src)
      const b: string[] = []
      for (let i = 0; i < src.doc.numPages; i++) b.push(pageText(await other.textItems({ id: 'x', src: 0, index: i, rotate: 0 })))
      const a = await textsOf(session, state)
      const diffs = comparePages(a, b)
      onResult({ name: file.name, diffs, report: diffReport(diffs, `${baseName}.pdf`, file.name) })
    } catch (err) {
      if ((err as { name?: string })?.name === 'PasswordException') {
        setNeedPw(true)
        if (password) setError('La contraseña no es correcta.')
      } else setError(errText(err))
    } finally {
      setBusy(false)
      void other?.destroy()
    }
  }
  const pick = async () => {
    const [f] = await services.pickFiles({ title: 'Comparar con otro PDF', filters: PDF_FILTER })
    if (!f) return
    setPicked(f)
    setNeedPw(false)
    await run(f)
  }
  return (
    <Dialog
      title="Comparar con otro PDF"
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          {needPw && picked ? (
            <button className="btn btn-primary" disabled={!pw || busy} onClick={() => void run(picked, pw)}>
              Comparar
            </button>
          ) : (
            <button className="btn btn-primary" disabled={busy} onClick={() => void pick()}>
              {busy ? 'Comparando…' : 'Elegir PDF…'}
            </button>
          )}
        </>
      }
    >
      <p className="pe-status">Compara el texto página a página (la 1 con la 1, la 2 con la 2…) y marca las palabras añadidas y quitadas.</p>
      {needPw && <input className="field" type="password" placeholder={`Contraseña de «${picked?.name}»`} aria-label="Contraseña del otro PDF" value={pw} onChange={(e) => setPw(e.target.value)} />}
      {error && <div className="field-error">{error}</div>}
      <p className="de-note">Solo se compara el texto: no detecta cambios en imágenes, colores o posiciones. Si se insertó una página, las siguientes aparecen todas como distintas.</p>
    </Dialog>
  )
}

export function ComparePanel({ result, services, onClose }: { result: CompareResult; services: EditorServices; onClose: () => void }) {
  const changed = result.diffs.filter((d) => d.changes > 0)
  return (
    <aside className="pe-compare" aria-label="Resultado de la comparación">
      <header>
        <strong>Comparación con «{result.name}»</strong>
        <button type="button" className="tb-btn" onClick={onClose} aria-label="Cerrar la comparación">
          <X size={15} />
        </button>
      </header>
      <p className="pe-status">{changed.length ? `${changed.length} de ${result.diffs.length} páginas con diferencias.` : 'El texto es idéntico en todas las páginas.'}</p>
      <div className="pe-compare-list">
        {result.diffs.map((d) => (
          <section key={d.page} className={d.changes ? 'has-changes' : ''}>
            <h4>
              Página {d.page} · {d.only ? `solo en ${d.only === 'a' ? 'este documento' : 'el otro'}` : d.changes ? `${d.changes} ${d.changes === 1 ? 'cambio' : 'cambios'}` : 'sin cambios'}
            </h4>
            {d.changes > 0 && (
              <p className="pe-diff">
                {d.parts.map((p, i) =>
                  p.type === 'same' ? (
                    <span key={i}>{p.text.length > 160 ? `${p.text.slice(0, 70)} … ${p.text.slice(-70)}` : p.text}</span>
                  ) : p.type === 'added' ? (
                    <ins key={i}>{p.text}</ins>
                  ) : (
                    <del key={i}>{p.text}</del>
                  )
                )}
              </p>
            )}
          </section>
        ))}
      </div>
      <footer>
        <button
          className="btn"
          onClick={() =>
            void services.saveFile(
              { title: 'Guardar el informe', defaultName: `Comparación con ${result.name.replace(/\.pdf$/i, '')}.txt`, filters: [{ name: 'Texto', extensions: ['txt'] }] },
              new TextEncoder().encode(result.report)
            )
          }
        >
          Guardar informe…
        </button>
      </footer>
    </aside>
  )
}
