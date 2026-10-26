import { readDocx } from '@core/documents/docx-read'
import { writeDocx } from '@core/documents/docx-write'
import { compareDocs } from '@core/documents/compare'
import type { PMNode } from '@core/documents/model'

/**
 * Lectura, escritura y comparación de DOCX fuera del hilo de la interfaz: un documento grande
 * no congela el editor mientras se abre o se guarda.
 */
type Request =
  | { id: number; op: 'read'; bytes: Uint8Array }
  | { id: number; op: 'write'; doc: PMNode }
  | { id: number; op: 'compare'; original: PMNode; revised: Uint8Array; author: string }

// Tipado mínimo del ámbito del worker (la configuración de TypeScript de la interfaz usa la librería DOM).
const scope = self as unknown as {
  postMessage(message: unknown, transfer?: Transferable[]): void
  onmessage: ((e: MessageEvent<Request>) => void) | null
}

scope.onmessage = async (e: MessageEvent<Request>) => {
  const req = e.data
  try {
    if (req.op === 'read') {
      const result = await readDocx(req.bytes)
      scope.postMessage({ id: req.id, ok: true, result })
    } else if (req.op === 'write') {
      const bytes = await writeDocx(req.doc)
      scope.postMessage({ id: req.id, ok: true, result: bytes }, [bytes.buffer])
    } else {
      const revised = (await readDocx(req.revised)).doc
      scope.postMessage({ id: req.id, ok: true, result: compareDocs(req.original, revised, req.author) })
    }
  } catch (err) {
    scope.postMessage({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
