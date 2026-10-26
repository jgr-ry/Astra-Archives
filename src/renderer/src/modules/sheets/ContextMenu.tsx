import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'

export type MenuItem =
  | 'sep'
  | {
      label: string
      hint?: string
      disabled?: boolean
      run?: () => void
      sub?: MenuItem[]
    }

/** Menú contextual flotante (con submenús y teclado). */
export function ContextMenu({ x, y, items, onClose, minWidth = 220 }: { x: number; y: number; items: MenuItem[]; onClose: () => void; minWidth?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })
  const [open, setOpen] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    setPos({ left: Math.max(4, Math.min(x, window.innerWidth - w - 6)), top: Math.max(4, Math.min(y, window.innerHeight - h - 6)) })
    el.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
  }, [x, y])

  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('mousedown', down, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', onClose)
    return () => {
      window.removeEventListener('mousedown', down, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])

  const onKeyDown = (e: React.KeyboardEvent) => {
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>(':scope > .ss-menu-list > .ss-menu-item > button:not(:disabled)') ?? [])]
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const n = buttons.length
      buttons[(i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n]?.focus()
    }
  }

  return (
    <div ref={ref} className="ss-menu" style={{ left: pos.left, top: pos.top, minWidth }} role="menu" onKeyDown={onKeyDown}>
      <div className="ss-menu-list">
        {items.map((it, i) =>
          it === 'sep' ? (
            <hr key={`s${i}`} />
          ) : (
            <div key={i} className="ss-menu-item" onMouseEnter={() => setOpen(it.sub ? i : null)}>
              <button
                type="button"
                role="menuitem"
                disabled={it.disabled}
                aria-haspopup={it.sub ? 'menu' : undefined}
                aria-expanded={it.sub ? open === i : undefined}
                onClick={() => {
                  if (it.sub) {
                    setOpen(open === i ? null : i)
                    return
                  }
                  onClose()
                  it.run?.()
                }}
                onKeyDown={(e) => {
                  if (it.sub && e.key === 'ArrowRight') {
                    e.preventDefault()
                    setOpen(i)
                    requestAnimationFrame(() => (e.currentTarget.parentElement?.querySelector('.ss-submenu button:not(:disabled)') as HTMLButtonElement | null)?.focus())
                  }
                }}
              >
                <span className="ss-menu-label">{it.label}</span>
                {it.hint && <span className="ss-menu-hint">{it.hint}</span>}
                {it.sub && <ChevronRight size={13} />}
              </button>
              {it.sub && open === i && !it.disabled && (
                <div className="ss-menu ss-submenu" role="menu" onKeyDown={(e) => e.key === 'ArrowLeft' && (e.stopPropagation(), setOpen(null))}>
                  <div className="ss-menu-list">
                    {it.sub.map((s, j) =>
                      s === 'sep' ? (
                        <hr key={`ss${j}`} />
                      ) : (
                        <button
                          key={j}
                          type="button"
                          role="menuitem"
                          disabled={s.disabled}
                          onClick={() => {
                            onClose()
                            s.run?.()
                          }}
                        >
                          <span className="ss-menu-label">{s.label}</span>
                          {s.hint && <span className="ss-menu-hint">{s.hint}</span>}
                        </button>
                      )
                    )}
                  </div>
                </div>
              )}
            </div>
          )
        )}
      </div>
    </div>
  )
}
