import { useEffect, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Modal } from '../../components/Dialogs'
import type { EditorServices } from '../types'
import { imageToPngOrJpeg } from './images'

/**
 * Firma visual: dibujada, escrita o importada como imagen. Se coloca como imagen en la página;
 * no es una firma digital (certificado). Solo se guarda en este equipo si el usuario lo pide.
 */

const KEY = 'astra.pdf.signatures'

export interface StoredSignature {
  id: string
  /** PNG en base64 (data URL). */
  url: string
  aspect: number
}

export function loadSignatures(): StoredSignature[] {
  try {
    const raw = localStorage.getItem(KEY)
    const list = raw ? (JSON.parse(raw) as StoredSignature[]) : []
    return Array.isArray(list) ? list.filter((s) => typeof s.url === 'string' && s.url.startsWith('data:image/png;base64,')) : []
  } catch {
    return []
  }
}

function storeSignatures(list: StoredSignature[]) {
  try {
    if (list.length) localStorage.setItem(KEY, JSON.stringify(list))
    else localStorage.removeItem(KEY)
  } catch {
    /* sin almacenamiento disponible */
  }
}

function dataUrlBytes(url: string): Uint8Array {
  const b64 = url.slice(url.indexOf(',') + 1)
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}

/** Recorta el lienzo a lo dibujado (con un pequeño margen) y lo devuelve como PNG transparente. */
function trimCanvas(src: HTMLCanvasElement): { url: string; aspect: number } | null {
  const ctx = src.getContext('2d')!
  const { width, height } = src
  const data = ctx.getImageData(0, 0, width, height).data
  let x0 = width
  let y0 = height
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3]! > 10) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  if (x1 < 0) return null
  const pad = 6
  x0 = Math.max(0, x0 - pad)
  y0 = Math.max(0, y0 - pad)
  x1 = Math.min(width - 1, x1 + pad)
  y1 = Math.min(height - 1, y1 + pad)
  const out = document.createElement('canvas')
  out.width = x1 - x0 + 1
  out.height = y1 - y0 + 1
  out.getContext('2d')!.drawImage(src, x0, y0, out.width, out.height, 0, 0, out.width, out.height)
  return { url: out.toDataURL('image/png'), aspect: out.width / out.height }
}

const INKS = [
  { label: 'Azul', value: '#1f3a93' },
  { label: 'Negro', value: '#111111' }
]

export function SignatureDialog({
  services,
  onPick,
  onClose
}: {
  services: EditorServices
  onPick: (sig: { bytes: Uint8Array; aspect: number }) => void
  onClose: () => void
}) {
  const [tab, setTab] = useState<'draw' | 'type' | 'image'>('draw')
  const [saved, setSaved] = useState(loadSignatures)
  const [remember, setRemember] = useState(false)
  const [ink, setInk] = useState(INKS[0]!.value)
  const [name, setName] = useState('')
  const [imported, setImported] = useState<{ url: string; aspect: number } | null>(null)
  const [removeWhite, setRemoveWhite] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const pad = useRef<HTMLCanvasElement>(null)
  const drawn = useRef(false)

  useEffect(() => {
    const c = pad.current
    if (!c || tab !== 'draw') return
    const ratio = window.devicePixelRatio || 1
    c.width = c.clientWidth * ratio
    c.height = c.clientHeight * ratio
    const ctx = c.getContext('2d')!
    ctx.scale(ratio, ratio)
    drawn.current = false
  }, [tab])

  const onPadDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget
    c.setPointerCapture(e.pointerId)
    const ctx = c.getContext('2d')!
    const r = c.getBoundingClientRect()
    ctx.strokeStyle = ink
    ctx.lineWidth = 2.6
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(e.clientX - r.left, e.clientY - r.top)
    let last = [e.clientX - r.left, e.clientY - r.top]
    const move = (ev: PointerEvent) => {
      const p = [ev.clientX - r.left, ev.clientY - r.top]
      const mid = [(last[0]! + p[0]!) / 2, (last[1]! + p[1]!) / 2]
      ctx.quadraticCurveTo(last[0]!, last[1]!, mid[0]!, mid[1]!)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(mid[0]!, mid[1]!)
      last = p
      drawn.current = true
    }
    const up = () => {
      c.removeEventListener('pointermove', move)
      c.removeEventListener('pointerup', up)
    }
    c.addEventListener('pointermove', move)
    c.addEventListener('pointerup', up)
  }

  const clearPad = () => {
    const c = pad.current
    if (!c) return
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height)
    drawn.current = false
  }

  const importImage = async () => {
    const [f] = await services.pickFiles({ title: 'Importar firma', filters: [{ name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }] })
    if (!f) return
    try {
      const { bytes } = await imageToPngOrJpeg(f.name, f.bytes)
      const bmp = await createImageBitmap(new Blob([bytes as BlobPart]))
      const c = document.createElement('canvas')
      const k = Math.min(1, 1200 / Math.max(bmp.width, bmp.height))
      c.width = Math.round(bmp.width * k)
      c.height = Math.round(bmp.height * k)
      const ctx = c.getContext('2d')!
      ctx.drawImage(bmp, 0, 0, c.width, c.height)
      setImported({ url: c.toDataURL('image/png'), aspect: c.width / c.height })
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const produce = async (): Promise<{ url: string; aspect: number } | null> => {
    if (tab === 'draw') {
      if (!drawn.current || !pad.current) return null
      return trimCanvas(pad.current)
    }
    if (tab === 'type') {
      if (!name.trim()) return null
      const c = document.createElement('canvas')
      c.width = 1400
      c.height = 300
      const ctx = c.getContext('2d')!
      ctx.fillStyle = ink
      ctx.font = 'italic 150px "Segoe Script", "Brush Script MT", "Lucida Handwriting", cursive'
      ctx.textBaseline = 'middle'
      ctx.fillText(name.trim(), 20, 150, 1360)
      return trimCanvas(c)
    }
    if (!imported) return null
    if (!removeWhite) return imported
    // Fondo blanco → transparente (fotos o escaneos de una firma en papel).
    const img = new Image()
    img.src = imported.url
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = img.naturalHeight
    const ctx = c.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    const d = ctx.getImageData(0, 0, c.width, c.height)
    for (let i = 0; i < d.data.length; i += 4) {
      const lum = 0.299 * d.data[i]! + 0.587 * d.data[i + 1]! + 0.114 * d.data[i + 2]!
      if (lum > 215) d.data[i + 3] = 0
      else if (lum > 170) d.data[i + 3] = Math.round(((215 - lum) / 45) * d.data[i + 3]!)
    }
    ctx.putImageData(d, 0, 0)
    return trimCanvas(c) ?? imported
  }

  const use = async () => {
    const sig = await produce()
    if (!sig) {
      setError(tab === 'draw' ? 'Dibuja la firma en el recuadro.' : tab === 'type' ? 'Escribe tu nombre.' : 'Importa una imagen.')
      return
    }
    if (remember) {
      const next = [{ id: `s${Date.now()}`, ...sig }, ...saved].slice(0, 6)
      storeSignatures(next)
    }
    onPick({ bytes: dataUrlBytes(sig.url), aspect: sig.aspect })
  }

  return (
    <Modal onClose={onClose} label="Firma">
      <div className="settings pe-dialog" style={{ width: 'min(560px, calc(100vw - 32px))' }}>
        <h2>Añadir firma</h2>
        {saved.length > 0 && (
          <>
            <h3 className="pe-sub">Firmas guardadas en este equipo</h3>
            <div className="pe-sigs">
              {saved.map((s) => (
                <div key={s.id} className="pe-sig">
                  <button type="button" className="pe-sig-use" onClick={() => onPick({ bytes: dataUrlBytes(s.url), aspect: s.aspect })} aria-label="Usar esta firma">
                    <img src={s.url} alt="Firma guardada" />
                  </button>
                  <button
                    type="button"
                    className="tb-btn"
                    aria-label="Borrar esta firma del equipo"
                    title="Borrar del equipo"
                    onClick={() => {
                      const next = saved.filter((x) => x.id !== s.id)
                      setSaved(next)
                      storeSignatures(next)
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
        <div className="segmented" role="tablist" aria-label="Tipo de firma" style={{ marginTop: 6 }}>
          {(
            [
              ['draw', 'Dibujar'],
              ['type', 'Escribir'],
              ['image', 'Importar imagen']
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} aria-pressed={tab === id} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        {tab !== 'image' && (
          <div className="pe-inks" role="radiogroup" aria-label="Color de la tinta">
            {INKS.map((c) => (
              <button key={c.value} type="button" role="radio" aria-checked={ink === c.value} aria-label={c.label} className="pe-ink" style={{ background: c.value }} onClick={() => setInk(c.value)} />
            ))}
          </div>
        )}
        {tab === 'draw' && (
          <div className="pe-pad-wrap">
            <canvas ref={pad} className="pe-pad" aria-label="Recuadro para dibujar la firma" onPointerDown={onPadDown} />
            <button type="button" className="btn btn-ghost pe-pad-clear" onClick={clearPad}>
              Borrar
            </button>
          </div>
        )}
        {tab === 'type' && (
          <>
            <input className="field" aria-label="Tu nombre" placeholder="Tu nombre" value={name} onChange={(e) => setName(e.target.value)} />
            <div className="pe-typed" style={{ color: ink }}>
              {name || 'Vista previa'}
            </div>
          </>
        )}
        {tab === 'image' && (
          <div className="pe-import">
            <button type="button" className="btn" onClick={() => void importImage()}>
              Elegir imagen…
            </button>
            <label className="settings-check">
              <input type="checkbox" checked={removeWhite} onChange={(e) => setRemoveWhite(e.target.checked)} /> Quitar el fondo blanco
            </label>
            {imported && <img className="pe-import-preview" src={imported.url} alt="Imagen importada" />}
          </div>
        )}
        <label className="settings-check" style={{ marginTop: 14 }}>
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Guardar esta firma en este equipo para reutilizarla
        </label>
        <p className="de-note">
          Es una firma visual (una imagen sobre la página), no una firma digital con certificado. Al guardar el PDF queda incrustada en la página.
        </p>
        {error && <div className="field-error">{error}</div>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void use()}>
            Colocar en la página
          </button>
        </div>
      </div>
    </Modal>
  )
}
