import { useEffect, useState } from 'react'
import type { DocKind } from '@shared/types'
import { useStore } from '../state/store'
import { KIND_TEXT } from '../lib/kinds'

interface Template {
  id: string
  kind: DocKind
  name: string
  description: string
  build(): Promise<Uint8Array>
}

/**
 * Galería de plantillas del inicio. El código de las plantillas (y de las librerías que generan
 * los archivos) se carga solo cuando se muestra la galería.
 */
async function loadTemplates(): Promise<Template[]> {
  const [docs, sheets, slides] = await Promise.all([
    import('@core/documents/templates').then((m) => m.DOCUMENT_TEMPLATES),
    import('@core/sheets/templates').then((m) => m.SHEET_TEMPLATES),
    import('@core/slides/templates').then((m) => m.SLIDE_TEMPLATES)
  ])
  return [
    ...docs.map((t) => ({ ...t, kind: 'document' as const })),
    ...sheets.map((t) => ({ ...t, kind: 'spreadsheet' as const })),
    ...slides.map((t) => ({ ...t, kind: 'presentation' as const }))
  ]
}

export function Templates() {
  const { actions } = useStore()
  const [list, setList] = useState<Template[] | null>(null)
  const [kind, setKind] = useState<DocKind | 'all'>('all')
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    void loadTemplates().then((l) => alive && setList(l))
    return () => {
      alive = false
    }
  }, [])
  const kinds = [...new Set((list ?? []).map((t) => t.kind))]
  const shown = (list ?? []).filter((t) => kind === 'all' || t.kind === kind)
  return (
    <section aria-label="Plantillas">
      <div className="section-head">
        <h2 className="section-title">Plantillas</h2>
        {kinds.length > 1 && (
          <div className="segmented" role="group" aria-label="Filtrar plantillas">
            <button aria-pressed={kind === 'all'} onClick={() => setKind('all')}>
              Todas
            </button>
            {kinds.map((k) => (
              <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>
                {KIND_TEXT[k].many}
              </button>
            ))}
          </div>
        )}
      </div>
      {!list ? (
        <p className="templates-loading">Cargando plantillas…</p>
      ) : (
        <div className="templates">
          {shown.map((t) => (
            <button
              key={`${t.kind}:${t.id}`}
              className="template-card"
              style={{ ['--kind' as string]: KIND_TEXT[t.kind].color }}
              disabled={busy !== null}
              aria-busy={busy === `${t.kind}:${t.id}`}
              onClick={async () => {
                setBusy(`${t.kind}:${t.id}`)
                try {
                  await actions.createFromTemplate(t.kind, t.name, t.build)
                } finally {
                  setBusy(null)
                }
              }}
            >
              <span className="template-kind">{KIND_TEXT[t.kind].one}</span>
              <strong>{t.name}</strong>
              <span className="template-desc">{t.description}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
