import { lazy, Suspense } from 'react'
import { AlertTriangle, FolderOpen, Info, RefreshCw, Star, X } from 'lucide-react'
import type { FileSummary } from '@shared/types'
import { useIsFavorite, useStore, type Tab } from '../state/store'
import { number } from '../lib/format'
import { KindIcon } from '../components/art'
// pdf.js pesa bastante: se carga solo la primera vez que se abre un PDF, no al arrancar.
const PdfViewer = lazy(() => import('../modules/pdf/PdfViewer').then((m) => ({ default: m.PdfViewer })))

/** Fase en la que llega el editor de cada tipo, para decirlo con claridad. */
const EDITOR_PENDING: Record<Exclude<FileSummary['kind'], 'pdf'>, string> = {
  document: 'El editor de documentos llega en la siguiente fase del proyecto.',
  spreadsheet: 'El editor de hojas de cálculo llega en la fase 3 del proyecto.',
  presentation: 'El editor de presentaciones llega en la fase 4 del proyecto.'
}

function ExternalBanner({ tab }: { tab: Tab }) {
  const { actions } = useStore()
  if (!tab.external) return null
  return (
    <div className="notice" role="status" style={{ margin: '0 28px 14px' }}>
      <AlertTriangle size={16} style={{ flex: 'none', marginTop: 2 }} />
      <p>
        {tab.external === 'deleted'
          ? 'El archivo se ha borrado o movido fuera de Astra Archives.'
          : 'El archivo ha cambiado fuera de Astra Archives. Lo que ves puede estar desactualizado.'}
      </p>
      {tab.external === 'deleted' ? (
        <button className="btn" onClick={() => actions.closeTab(tab.id)}>
          <X size={14} /> Cerrar pestaña
        </button>
      ) : (
        <button className="btn" onClick={() => void actions.reloadTab(tab.id)}>
          <RefreshCw size={14} /> Recargar
        </button>
      )}
    </div>
  )
}

function Header({ tab }: { tab: Tab }) {
  const { actions } = useStore()
  const isFavorite = useIsFavorite()
  const fav = isFavorite(tab.file.path)
  return (
    <div className="doc-head">
      <KindIcon kind={tab.file.format.kind} size={32} />
      <div className="grow">
        <h1>{tab.file.name}</h1>
        <div className="path">
          {tab.file.format.label} — {tab.file.path}
        </div>
      </div>
      <button className="btn btn-ghost" onClick={() => actions.toggleFavorite(tab.file.path, !fav)} aria-pressed={fav}>
        <Star size={15} fill={fav ? 'currentColor' : 'none'} />
        {fav ? 'En favoritos' : 'Favorito'}
      </button>
      <button className="btn btn-ghost" onClick={() => actions.showInFolder(tab.file.path)}>
        <FolderOpen size={15} />
        Mostrar en la carpeta
      </button>
    </div>
  )
}

function Summary({ summary }: { summary: Exclude<FileSummary, { kind: 'pdf' }> }) {
  switch (summary.kind) {
    case 'document':
      return (
        <>
          <dl className="facts">
            <div>
              <dt>Párrafos</dt>
              <dd>{number(summary.paragraphs)}</dd>
            </div>
            <div>
              <dt>Palabras</dt>
              <dd>{number(summary.words)}</dd>
            </div>
            {summary.pageSize && (
              <div>
                <dt>Tamaño de página</dt>
                <dd>
                  {summary.pageSize.widthMm} × {summary.pageSize.heightMm} mm
                </dd>
              </div>
            )}
          </dl>
          <h2 className="section-title" style={{ marginBottom: 10 }}>
            Texto del documento
          </h2>
          <div className={`paper-preview${summary.preview ? '' : ' empty-text'}`}>
            {summary.preview || 'El documento no contiene texto.'}
            {summary.preview.length >= 600 ? '…' : ''}
          </div>
        </>
      )
    case 'spreadsheet':
      return (
        <>
          <dl className="facts">
            <div>
              <dt>Hojas</dt>
              <dd>{summary.sheets.length}</dd>
            </div>
          </dl>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Hoja</th>
                <th scope="col" style={{ textAlign: 'right' }}>
                  Filas con datos
                </th>
                <th scope="col" style={{ textAlign: 'right' }}>
                  Columnas con datos
                </th>
              </tr>
            </thead>
            <tbody>
              {summary.sheets.map((s) => (
                <tr key={s.name}>
                  <td>{s.name}</td>
                  <td className="num">{number(s.rows)}</td>
                  <td className="num">{number(s.columns)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )
    case 'presentation':
      return (
        <dl className="facts">
          <div>
            <dt>Diapositivas</dt>
            <dd>{number(summary.slides)}</dd>
          </div>
          {summary.widthIn && summary.heightIn && (
            <div>
              <dt>Formato</dt>
              <dd>{Math.abs(summary.widthIn / summary.heightIn - 16 / 9) < 0.02 ? '16:9' : Math.abs(summary.widthIn / summary.heightIn - 4 / 3) < 0.02 ? '4:3' : `${summary.widthIn} × ${summary.heightIn} in`}</dd>
            </div>
          )}
        </dl>
      )
  }
}

export function DocumentView({ tab }: { tab: Tab }) {
  const summary = tab.file.summary
  if (summary.kind === 'pdf') {
    return (
      <div className="doc-view">
        <ExternalBanner tab={tab} />
        <div style={{ flex: 1, minHeight: 0 }}>
          <Suspense fallback={<div className="pdf-message">Abriendo el PDF…</div>}>
            <PdfViewer key={tab.revision} tab={tab} />
          </Suspense>
        </div>
      </div>
    )
  }
  return (
    <div className="doc-view">
      <Header tab={tab} />
      <ExternalBanner tab={tab} />
      <div className="overview">
        <div className="notice notice-info">
          <Info size={16} style={{ flex: 'none', marginTop: 2 }} />
          <p>
            {EDITOR_PENDING[summary.kind]} Por ahora Astra Archives abre el archivo, comprueba que no está dañado y te
            muestra lo que contiene, sin modificarlo.
          </p>
        </div>
        <Summary summary={summary} />
      </div>
    </div>
  )
}
