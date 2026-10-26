import { useMemo, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { cssColor, type ChartElement, type ChartType, type Theme } from '@core/slides/model'
import { chartSvg } from '@core/slides/render'
import { parseChartNumber } from '@core/slides/edit'
import { Modal } from '../../components/Dialogs'

const TYPES: { value: ChartType; label: string }[] = [
  { value: 'column', label: 'Columnas' },
  { value: 'bar', label: 'Barras' },
  { value: 'line', label: 'Líneas' },
  { value: 'pie', label: 'Circular' }
]

const toNumber = parseChartNumber

/** Datos y opciones de un gráfico (tabla editable con vista previa). */
export function ChartDialog({ chart, theme, onApply, onClose }: { chart: ChartElement; theme: Theme; onApply: (c: ChartElement) => void; onClose: () => void }) {
  const [type, setType] = useState<ChartType>(chart.chartType)
  const [title, setTitle] = useState(chart.title ?? '')
  const [legend, setLegend] = useState(chart.showLegend)
  const [values, setValues] = useState(chart.showValues)
  const [cats, setCats] = useState<string[]>(chart.categories)
  const [series, setSeries] = useState(chart.series.map((s) => ({ ...s, raw: s.values.map((v) => String(v).replace('.', ',')) })))

  const parse = (v: string) => {
    const n = toNumber(v)
    return Number.isFinite(n) ? n : 0
  }
  const result: ChartElement = useMemo(
    () => ({
      ...chart,
      chartType: type,
      title: title.trim() || undefined,
      showLegend: legend,
      showValues: values,
      categories: cats,
      series: series.map(({ raw, ...s }) => ({ ...s, values: cats.map((_, i) => parse(raw[i] ?? '0')) }))
    }),
    [chart, type, title, legend, values, cats, series]
  )
  const preview = useMemo(() => chartSvg({ ...result, w: 340, h: 220 }, theme), [result, theme])
  const invalid = series.some((s) => s.raw.slice(0, cats.length).some((v) => v.trim() !== '' && !Number.isFinite(toNumber(v))))

  return (
    <Modal onClose={onClose} label="Datos del gráfico">
      <div className="settings sx-chart-dialog">
        <h2>Datos del gráfico</h2>
        <div className="sx-chart-top">
          <label className="sx-field">
            Tipo
            <select className="field" value={type} onChange={(e) => setType(e.target.value as ChartType)}>
              {TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label className="sx-field sx-grow">
            Título
            <input className="field" value={title} placeholder="Sin título" onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="sx-check">
            <input type="checkbox" checked={legend} onChange={(e) => setLegend(e.target.checked)} /> Leyenda
          </label>
          <label className="sx-check">
            <input type="checkbox" checked={values} onChange={(e) => setValues(e.target.checked)} /> Valores
          </label>
        </div>
        <div className="sx-chart-body">
          <div className="sx-chart-grid-wrap">
            <table className="sx-chart-grid">
              <thead>
                <tr>
                  <th />
                  {series.map((s, si) => (
                    <th key={si}>
                      <input
                        className="field"
                        aria-label={`Nombre de la serie ${si + 1}`}
                        value={s.name}
                        onChange={(e) => setSeries(series.map((x, i) => (i === si ? { ...x, name: e.target.value } : x)))}
                      />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {cats.map((c, ci) => (
                  <tr key={ci}>
                    <th>
                      <input className="field" aria-label={`Categoría ${ci + 1}`} value={c} onChange={(e) => setCats(cats.map((x, i) => (i === ci ? e.target.value : x)))} />
                    </th>
                    {series.map((s, si) => (
                      <td key={si}>
                        <input
                          className="field sx-num"
                          inputMode="decimal"
                          aria-label={`Valor de ${s.name || `serie ${si + 1}`} en ${c || `categoría ${ci + 1}`}`}
                          value={s.raw[ci] ?? ''}
                          onChange={(e) => setSeries(series.map((x, i) => (i === si ? { ...x, raw: cats.map((_, k) => (k === ci ? e.target.value : (x.raw[k] ?? ''))) } : x)))}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="sx-chart-tools">
              <button type="button" className="btn btn-ghost" onClick={() => setCats([...cats, `Categoría ${cats.length + 1}`])}>
                <Plus size={14} /> Categoría
              </button>
              <button type="button" className="btn btn-ghost" disabled={cats.length <= 1} onClick={() => setCats(cats.slice(0, -1))}>
                <Minus size={14} /> Categoría
              </button>
              <button type="button" className="btn btn-ghost" disabled={type === 'pie'} onClick={() => setSeries([...series, { name: `Serie ${series.length + 1}`, values: [], raw: cats.map(() => '0') }])}>
                <Plus size={14} /> Serie
              </button>
              <button type="button" className="btn btn-ghost" disabled={series.length <= 1} onClick={() => setSeries(series.slice(0, -1))}>
                <Minus size={14} /> Serie
              </button>
            </div>
            {type === 'pie' && series.length > 1 && <p className="sx-note">El gráfico circular solo muestra la primera serie.</p>}
            {invalid && <p className="sx-note sx-note-error">Hay valores que no son números; se guardarán como 0.</p>}
          </div>
          {/* Con el fondo del tema, como en la diapositiva (con un tema oscuro el texto es claro). */}
          <div className="sx-chart-preview" aria-label="Vista previa" style={{ background: cssColor('bg1', theme) }} dangerouslySetInnerHTML={{ __html: preview }} />
        </div>
        <div className="dialog-actions">
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" onClick={() => onApply(result)}>
            Aplicar
          </button>
        </div>
      </div>
    </Modal>
  )
}
