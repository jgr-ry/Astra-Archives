import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import './ui.css'

/**
 * Piezas de barra de herramientas compartidas por los editores: botones de icono, grupos,
 * desplegables anclados, selector de color y selector de tamaño de tabla.
 */

export function ToolButton({
  label,
  shortcut,
  active,
  disabled,
  onClick,
  children,
  wide
}: {
  label: string
  shortcut?: string
  active?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
  wide?: boolean
}) {
  return (
    <button
      type="button"
      className={`tb-btn${active ? ' is-active' : ''}${wide ? ' tb-wide' : ''}`}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      title={shortcut ? `${label} (${shortcut})` : label}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

export function ToolGroup({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="tb-group" role="group" aria-label={label}>
      {children}
    </div>
  )
}

export function ToolSeparator() {
  return <span className="tb-sep" aria-hidden="true" />
}

/** Botón que abre un panel flotante anclado debajo. */
export function Dropdown({
  label,
  trigger,
  children,
  width,
  disabled,
  showChevron = true,
  active
}: {
  label: string
  trigger: ReactNode
  children: (close: () => void) => ReactNode
  width?: number
  disabled?: boolean
  showChevron?: boolean
  active?: boolean
}) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: 0, top: 0 })

  useLayoutEffect(() => {
    if (!open || !btn.current) return
    const r = btn.current.getBoundingClientRect()
    const w = panel.current?.offsetWidth ?? width ?? 220
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)), top: r.bottom + 4 })
  }, [open, width])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!panel.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        btn.current?.focus()
      }
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`tb-btn tb-dropdown${open || active ? ' is-active' : ''}`}
        aria-label={label}
        title={label}
        aria-haspopup="true"
        aria-expanded={open}
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((v) => !v)}
      >
        {trigger}
        {showChevron && <ChevronDown size={12} className="tb-chevron" />}
      </button>
      {open && (
        <div ref={panel} className="tb-popover" style={{ left: pos.left, top: pos.top, width }} role="dialog" aria-label={label}>
          {children(() => setOpen(false))}
        </div>
      )}
    </>
  )
}

/** Lista de opciones dentro de un Dropdown. */
export function MenuList({ items }: { items: ({ label: ReactNode; onSelect: () => void; active?: boolean; icon?: ReactNode; hint?: string; disabled?: boolean } | 'sep')[] }) {
  return (
    <div className="tb-menu" role="menu">
      {items.map((it, i) =>
        it === 'sep' ? (
          <hr key={`s${i}`} />
        ) : (
          <button
            key={i}
            type="button"
            role="menuitemradio"
            aria-checked={!!it.active}
            className={it.active ? 'is-active' : undefined}
            disabled={it.disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={it.onSelect}
          >
            {it.icon}
            <span className="tb-menu-label">{it.label}</span>
            {it.hint && <span className="tb-menu-hint">{it.hint}</span>}
          </button>
        )
      )}
    </div>
  )
}

const SWATCHES = [
  '#000000', '#434343', '#666666', '#999999', '#b7b7b7', '#d9d9d9', '#efefef', '#ffffff',
  '#c00000', '#e5484d', '#f76b15', '#ffc53d', '#30a46c', '#12a594', '#0a84ff', '#5b5bd6',
  '#8e4ec6', '#d6409f', '#7a2e0e', '#3e63dd', '#1f6f43', '#0e4d6e', '#2f2f6f', '#5a1f3d'
]

export const HIGHLIGHTS = ['#ffff00', '#a6f4a0', '#9de6ff', '#ffc4e6', '#ffd59a', '#d6c8ff', '#e1e1e1']

/** Rejilla de colores con opción de quitar y color personalizado. */
export function ColorGrid({
  colors = SWATCHES,
  value,
  onPick,
  noneLabel
}: {
  colors?: string[]
  value?: string | null
  onPick: (color: string | null) => void
  noneLabel?: string
}) {
  return (
    <div className="tb-colors">
      {noneLabel && (
        <button type="button" className="tb-none" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(null)}>
          {noneLabel}
        </button>
      )}
      <div className="tb-swatches">
        {colors.map((c) => (
          <button
            key={c}
            type="button"
            className="tb-swatch"
            style={{ background: c }}
            aria-label={`Color ${c}`}
            aria-pressed={value?.toLowerCase() === c}
            title={c}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(c)}
          />
        ))}
      </div>
      <label className="tb-custom">
        <input type="color" value={value && /^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'} onChange={(e) => onPick(e.target.value)} />
        Otro color…
      </label>
    </div>
  )
}

/** Selector de filas × columnas para insertar una tabla. */
export function GridPicker({ onPick, max = 8 }: { onPick: (rows: number, cols: number) => void; max?: number }) {
  const [hover, setHover] = useState({ r: 0, c: 0 })
  return (
    <div className="tb-grid">
      <div className="tb-grid-cells" style={{ gridTemplateColumns: `repeat(${max}, 18px)` }} onMouseLeave={() => setHover({ r: 0, c: 0 })}>
        {Array.from({ length: max * max }, (_, i) => {
          const r = Math.floor(i / max) + 1
          const c = (i % max) + 1
          return (
            <button
              key={i}
              type="button"
              aria-label={`${r} × ${c}`}
              className={r <= hover.r && c <= hover.c ? 'on' : undefined}
              onMouseEnter={() => setHover({ r, c })}
              onFocus={() => setHover({ r, c })}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(r, c)}
            />
          )
        })}
      </div>
      <div className="tb-grid-label">{hover.r ? `${hover.r} × ${hover.c}` : 'Elige el tamaño'}</div>
    </div>
  )
}

/** Desplegable nativo compacto para listas largas (fuentes, tamaños, estilos). */
export function ToolSelect<T extends string>({
  label,
  value,
  options,
  onChange,
  width,
  disabled
}: {
  label: string
  value: T | ''
  options: { value: T; label: string; style?: React.CSSProperties }[]
  onChange: (v: T) => void
  width?: number
  disabled?: boolean
}) {
  return (
    <select
      className="tb-select"
      aria-label={label}
      title={label}
      value={value}
      disabled={disabled}
      style={{ width }}
      onChange={(e) => onChange(e.target.value as T)}
    >
      {/* «—» solo si ninguna opción representa ya el valor vacío (p. ej. «Fuente del estilo»). */}
      {value === '' && !options.some((o) => o.value === '') && <option value="">—</option>}
      {/* Un valor del archivo que no está en la lista (tamaño 22, una fuente poco común) se muestra tal cual. */}
      {value !== '' && !options.some((o) => o.value === value) && <option value={value}>{value}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value} style={o.style}>
          {o.label}
        </option>
      ))}
    </select>
  )
}
