import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownAZ, ArrowUpZA } from 'lucide-react'
import type { FilterColumn, Sheet } from '@core/sheets/model'
import { filterTargetAt, filterValues } from '@core/sheets/ops'

type Op = NonNullable<FilterColumn['custom']>['conds'][number]['op']
const OPS: { id: Op; label: string }[] = [
  { id: 'equal', label: 'es igual a' },
  { id: 'notEqual', label: 'no es igual a' },
  { id: 'greaterThan', label: 'es mayor que' },
  { id: 'greaterThanOrEqual', label: 'es mayor o igual que' },
  { id: 'lessThan', label: 'es menor que' },
  { id: 'lessThanOrEqual', label: 'es menor o igual que' }
]

/** Menú del botón de filtro: ordenar, buscar, casillas de valores y condición personalizada. */
export function FilterMenu({
  sh,
  row,
  col,
  x,
  y,
  onClose,
  onSort,
  onApply
}: {
  sh: Sheet
  row: number
  col: number
  x: number
  y: number
  onClose(): void
  onSort(desc: boolean): void
  onApply(fc: Omit<FilterColumn, 'col'> | null): void
}) {
  const target = filterTargetAt(sh, row, col)!
  const current = target.columns.find((c) => c.col === col - target.rect.c1)
  const { values, blanks } = useMemo(() => filterValues(sh, col, target.rect), [sh, col, target.rect])
  const [checked, setChecked] = useState<Set<string>>(() => new Set(current?.values ?? values))
  const [blankOn, setBlankOn] = useState(current?.values ? !!current.blanks : true)
  const [search, setSearch] = useState('')
  const [cond, setCond] = useState<{ op: Op; val: string }>(() => current?.custom?.conds[0] ?? { op: 'greaterThan', val: '' })
  const [useCond, setUseCond] = useState(!!current?.custom)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setPos({ left: Math.max(4, Math.min(x, window.innerWidth - el.offsetWidth - 6)), top: Math.max(4, Math.min(y, window.innerHeight - el.offsetHeight - 6)) })
  }, [x, y])
  useEffect(() => {
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose()
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('mousedown', down, true)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('mousedown', down, true)
      window.removeEventListener('keydown', key)
    }
  }, [onClose])

  const shown = values.filter((v) => v.toLowerCase().includes(search.toLowerCase()))
  const all = shown.every((v) => checked.has(v)) && (!blanks || blankOn)

  const apply = () => {
    if (useCond && cond.val.trim() !== '') {
      onApply({ custom: { and: true, conds: [cond] } })
      return
    }
    const allChecked = values.every((v) => checked.has(v)) && (!blanks || blankOn)
    onApply(allChecked ? null : { values: values.filter((v) => checked.has(v)), blanks: blankOn })
  }

  return (
    <div ref={ref} className="ss-filter" style={pos} role="dialog" aria-label="Filtro">
      <button className="ss-filter-row" onClick={() => onSort(false)}>
        <ArrowDownAZ size={15} /> Ordenar de A a Z
      </button>
      <button className="ss-filter-row" onClick={() => onSort(true)}>
        <ArrowUpZA size={15} /> Ordenar de Z a A
      </button>
      <hr />
      <label className="ss-filter-check">
        <input type="checkbox" checked={useCond} onChange={(e) => setUseCond(e.target.checked)} /> Filtrar por condición
      </label>
      {useCond ? (
        <div className="ss-filter-cond">
          <select className="field" aria-label="Condición" value={cond.op} onChange={(e) => setCond({ ...cond, op: e.target.value as Op })}>
            {OPS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
          <input className="field" aria-label="Valor" placeholder="Valor (admite * y ?)" value={cond.val} onChange={(e) => setCond({ ...cond, val: e.target.value })} autoFocus />
        </div>
      ) : (
        <>
          <input className="field" placeholder="Buscar" aria-label="Buscar valores" value={search} onChange={(e) => setSearch(e.target.value)} autoFocus />
          <div className="ss-filter-list">
            <label className="ss-filter-check">
              <input
                type="checkbox"
                checked={all}
                onChange={(e) => {
                  const next = new Set(checked)
                  for (const v of shown) e.target.checked ? next.add(v) : next.delete(v)
                  setChecked(next)
                  if (blanks) setBlankOn(e.target.checked)
                }}
              />
              (Seleccionar todo)
            </label>
            {shown.slice(0, 1000).map((v) => (
              <label key={v} className="ss-filter-check">
                <input
                  type="checkbox"
                  checked={checked.has(v)}
                  onChange={(e) => {
                    const next = new Set(checked)
                    if (e.target.checked) next.add(v)
                    else next.delete(v)
                    setChecked(next)
                  }}
                />
                {v}
              </label>
            ))}
            {shown.length > 1000 && <p className="ss-filter-more">Hay {shown.length - 1000} valores más: usa la búsqueda.</p>}
            {blanks && !search && (
              <label className="ss-filter-check">
                <input type="checkbox" checked={blankOn} onChange={(e) => setBlankOn(e.target.checked)} />
                (Vacías)
              </label>
            )}
          </div>
        </>
      )}
      <div className="ss-filter-actions">
        {current && (
          <button className="btn btn-ghost" onClick={() => onApply(null)}>
            Quitar filtro
          </button>
        )}
        <button className="btn" onClick={onClose}>
          Cancelar
        </button>
        <button className="btn btn-primary" onClick={apply}>
          Aceptar
        </button>
      </div>
    </div>
  )
}
