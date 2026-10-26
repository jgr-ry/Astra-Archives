import { useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import type { Book, Tx } from '@core/sheets/book'
import * as ops from '@core/sheets/ops'
import { ContextMenu, type MenuItem } from './ContextMenu'

const TAB_COLORS = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#6d4c41', '#757575']

/** Pestañas de hojas: cambiar, añadir, renombrar (doble clic), mover, color, ocultar, eliminar. */
export function SheetTabs({
  book,
  active,
  onSwitch,
  onAdd,
  run,
  onChanged
}: {
  book: Book
  active: number
  onSwitch(i: number): void
  onAdd(): void
  run<T>(label: string, fn: (tx: Tx) => T): T | undefined
  onChanged(): void
}) {
  const wb = book.wb
  const [renaming, setRenaming] = useState<{ id: number; value: string } | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; id: number } | null>(null)
  const strip = useRef<HTMLDivElement>(null)
  const dragFrom = useRef<number | null>(null)

  const rename = () => {
    if (!renaming) return
    const r = run('Cambiar nombre de hoja', (tx) => ops.renameSheet(tx, renaming.id, renaming.value))
    void r
    setRenaming(null)
    onChanged()
  }

  const menuItems = (id: number): MenuItem[] => {
    const idx = wb.sheets.findIndex((s) => s.id === id)
    const sheet = wb.sheets[idx]!
    const hidden = wb.sheets.filter((s) => s.state !== 'visible')
    return [
      { label: 'Insertar hoja', run: onAdd },
      { label: 'Cambiar nombre', run: () => setRenaming({ id, value: sheet.name }) },
      {
        label: 'Duplicar',
        run: () => {
          run('Duplicar hoja', (tx) => ops.duplicateSheet(tx, id))
          onChanged()
        }
      },
      {
        label: 'Eliminar',
        run: () => {
          run('Eliminar hoja', (tx) => ops.deleteSheet(tx, id))
          onChanged()
        }
      },
      'sep',
      { label: 'Mover a la izquierda', disabled: idx === 0, run: () => (run('Mover hoja', (tx) => ops.moveSheet(tx, id, idx - 1)), onChanged()) },
      { label: 'Mover a la derecha', disabled: idx === wb.sheets.length - 1, run: () => (run('Mover hoja', (tx) => ops.moveSheet(tx, id, idx + 1)), onChanged()) },
      {
        label: 'Color de la pestaña',
        sub: [
          ...TAB_COLORS.map((c) => ({ label: `● ${colorName(c)}`, run: () => run('Color de pestaña', (tx) => ops.setTabColor(tx, id, c)) })),
          'sep' as const,
          { label: 'Sin color', run: () => run('Color de pestaña', (tx) => ops.setTabColor(tx, id, undefined)) }
        ]
      },
      'sep',
      { label: 'Ocultar', run: () => (run('Ocultar hoja', (tx) => ops.setSheetState(tx, id, 'hidden')), onChanged()) },
      {
        label: 'Mostrar…',
        disabled: !hidden.length,
        sub: hidden.map((h) => ({ label: h.name, run: () => (run('Mostrar hoja', (tx) => ops.setSheetState(tx, h.id, 'visible')), onChanged()) }))
      }
    ]
  }

  return (
    <div className="ss-tabs" role="tablist" aria-label="Hojas">
      <button className="icon-btn" aria-label="Hoja anterior" onClick={() => strip.current?.scrollBy({ left: -160, behavior: 'smooth' })}>
        <ChevronLeft size={14} />
      </button>
      <button className="icon-btn" aria-label="Hoja siguiente" onClick={() => strip.current?.scrollBy({ left: 160, behavior: 'smooth' })}>
        <ChevronRight size={14} />
      </button>
      <div className="ss-tabs-strip" ref={strip}>
        {wb.sheets.map((s, i) =>
          s.state !== 'visible' ? null : renaming?.id === s.id ? (
            <input
              key={s.id}
              className="ss-tab-rename"
              autoFocus
              aria-label="Nombre de la hoja"
              value={renaming.value}
              maxLength={31}
              onChange={(e) => setRenaming({ id: s.id, value: e.target.value })}
              onBlur={rename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') rename()
                if (e.key === 'Escape') setRenaming(null)
              }}
              onFocus={(e) => e.currentTarget.select()}
            />
          ) : (
            <button
              key={s.id}
              role="tab"
              aria-selected={i === active}
              className="ss-tab"
              style={s.tabColor ? ({ '--tab-color': s.tabColor } as React.CSSProperties) : undefined}
              draggable
              onDragStart={() => (dragFrom.current = s.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                const from = dragFrom.current
                dragFrom.current = null
                if (from === null || from === s.id) return
                run('Mover hoja', (tx) => ops.moveSheet(tx, from, i))
                onChanged()
              }}
              onClick={() => onSwitch(i)}
              onDoubleClick={() => setRenaming({ id: s.id, value: s.name })}
              onContextMenu={(e) => {
                e.preventDefault()
                onSwitch(i)
                setMenu({ x: e.clientX, y: e.clientY, id: s.id })
              }}
            >
              {s.name}
            </button>
          )
        )}
      </div>
      <button className="icon-btn" aria-label="Nueva hoja" title="Nueva hoja (Mayús F11)" onClick={onAdd}>
        <Plus size={15} />
      </button>
      {menu && <ContextMenu x={menu.x} y={menu.y - 10} items={menuItems(menu.id)} onClose={() => setMenu(null)} />}
    </div>
  )
}

function colorName(c: string) {
  return { '#e53935': 'Rojo', '#fb8c00': 'Naranja', '#fdd835': 'Amarillo', '#43a047': 'Verde', '#1e88e5': 'Azul', '#8e24aa': 'Morado', '#6d4c41': 'Marrón', '#757575': 'Gris' }[c] ?? c
}
