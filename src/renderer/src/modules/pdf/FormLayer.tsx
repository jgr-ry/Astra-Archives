import { useEffect, useState } from 'react'
import type { Viewport } from '@core/pdf/geometry'
import type { FieldValue, PageInst } from '@core/pdf/types'
import { pageKey, useEditor, type FieldInfo } from './context'
import type { PDFPageProxy } from './pdfjs'

/** Lee los campos de formulario (widgets) de una página con pdf.js. */
export async function readFields(page: PDFPageProxy): Promise<FieldInfo[]> {
  const annots = (await page.getAnnotations({ intent: 'display' })) as Record<string, unknown>[]
  const out: FieldInfo[] = []
  for (const a of annots) {
    if (a['subtype'] !== 'Widget' || !a['fieldName'] || a['hidden']) continue
    const base = {
      id: String(a['id']),
      name: String(a['fieldName']),
      rect: a['rect'] as [number, number, number, number],
      readOnly: !!a['readOnly']
    }
    const ft = a['fieldType']
    const fv = a['fieldValue']
    if (ft === 'Tx') {
      out.push({ ...base, type: 'text', value: typeof fv === 'string' ? fv : '', multiline: !!a['multiLine'], maxLen: (a['maxLen'] as number) || undefined })
    } else if (ft === 'Btn') {
      if (a['pushButton']) continue
      if (a['radioButton']) {
        out.push({ ...base, type: 'radio', value: typeof fv === 'string' ? fv : '', exportValue: String(a['buttonValue'] ?? '') })
      } else {
        const exp = String(a['exportValue'] ?? 'Yes')
        out.push({ ...base, type: 'checkbox', value: !!fv && fv !== 'Off' && (fv === exp || fv === true), exportValue: exp })
      }
    } else if (ft === 'Ch') {
      const options = ((a['options'] as { exportValue: string; displayValue: string }[]) ?? []).map((o) => ({ value: o.exportValue, label: o.displayValue }))
      const value = Array.isArray(fv) ? (fv as string[]) : typeof fv === 'string' && fv ? [fv] : []
      out.push({ ...base, type: a['combo'] ? 'select' : 'list', value, options, multiSelect: !!a['multiSelect'] })
    }
  }
  return out
}

/** Valor actual (editado o el del archivo) de un campo. */
export function fieldValue(values: Record<string, FieldValue>, f: FieldInfo): FieldValue {
  return values[f.name] ?? f.value
}

/** Controles HTML sobre los campos del formulario. Solo en las páginas originales (con sus campos). */
export function FormLayer({ inst, vp }: { inst: PageInst; vp: Viewport }) {
  const ed = useEditor()
  const [fields, setFields] = useState<FieldInfo[]>([])
  const getFields = ed.fields
  const key = pageKey(inst)
  useEffect(() => {
    let alive = true
    void getFields(key).then((f) => alive && setFields(f))
    return () => {
      alive = false
    }
  }, [getFields, key])
  if (!fields.length) return null
  const values = ed.state.forms.values
  const set = (name: string, value: FieldValue, coalesce?: string) =>
    ed.commit((s) => ({ ...s, forms: { ...s.forms, values: { ...s.forms.values, [name]: value } } }), coalesce)
  const disabled = ed.readOnly || ed.tool !== 'select'
  return (
    <div className={`pe-forms${disabled && !ed.readOnly ? ' is-passive' : ''}`}>
      {fields.map((f) => {
        const v = vp.rectToView(f.rect)
        const style: React.CSSProperties = { left: v[0], top: v[1], width: v[2] - v[0], height: v[3] - v[1] }
        const fontSize = Math.max(8, Math.min((v[3] - v[1]) * 0.62, 14 * vp.scale))
        const value = fieldValue(values, f)
        const common = { 'aria-label': f.name, title: f.name, disabled: f.readOnly || ed.readOnly, 'data-field': f.name }
        if (f.type === 'text') {
          const props = {
            ...common,
            className: 'pe-field',
            style: { ...style, fontSize },
            value: String(value ?? ''),
            maxLength: f.maxLen,
            onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(f.name, e.target.value, `f:${f.name}`)
          }
          return f.multiline ? <textarea key={f.id} {...props} /> : <input key={f.id} type="text" {...props} />
        }
        if (f.type === 'checkbox')
          return (
            <input
              key={f.id}
              {...common}
              type="checkbox"
              className="pe-field pe-check"
              style={style}
              checked={value === true}
              onChange={(e) => set(f.name, e.target.checked)}
            />
          )
        if (f.type === 'radio')
          return (
            <input
              key={f.id}
              {...common}
              aria-label={`${f.name}: ${f.exportValue}`}
              type="radio"
              name={`${inst.id}:${f.name}`}
              className="pe-field pe-check"
              style={style}
              checked={value === f.exportValue}
              onChange={() => set(f.name, f.exportValue ?? '')}
            />
          )
        const list = Array.isArray(value) ? value : [String(value)]
        return (
          <select
            key={f.id}
            {...common}
            className="pe-field"
            style={{ ...style, fontSize }}
            multiple={f.type === 'list' && f.multiSelect}
            size={f.type === 'list' ? Math.max(2, Math.floor((v[3] - v[1]) / (fontSize * 1.3))) : undefined}
            value={f.type === 'list' && f.multiSelect ? list : (list[0] ?? '')}
            onChange={(e) => set(f.name, [...e.target.selectedOptions].map((o) => o.value))}
          >
            {f.type === 'select' && !list[0] && <option value="">—</option>}
            {f.options?.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )
      })}
    </div>
  )
}
