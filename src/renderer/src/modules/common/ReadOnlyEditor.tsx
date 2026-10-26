import { useEffect } from 'react'
import { Info } from 'lucide-react'
import type { EditorProps } from '../types'
import { Summary } from './Summary'

/**
 * Vista provisional mientras un editor no está disponible: muestra el resumen real del archivo
 * y guarda exactamente el mismo contenido que se abrió (no modifica nada).
 */
export function ReadOnlyEditor({ tab, bytes, register, message }: EditorProps & { message: string }) {
  useEffect(() => {
    register({ serialize: async () => bytes })
    return () => register(null)
  }, [bytes, register])
  const summary = tab.file.summary
  return (
    <div className="overview">
      <div className="notice notice-info">
        <Info size={16} style={{ flex: 'none', marginTop: 2 }} />
        <p>{message}</p>
      </div>
      {summary.kind !== 'pdf' && <Summary summary={summary} />}
    </div>
  )
}
