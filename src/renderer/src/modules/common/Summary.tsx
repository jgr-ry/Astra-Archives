import type { FileSummary } from '@shared/types'
import { number } from '../../lib/format'

/** Resumen de solo lectura del contenido de un archivo (lo que devuelve la inspección al abrirlo). */
export function Summary({ summary }: { summary: Exclude<FileSummary, { kind: 'pdf' }> }) {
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

