import { readPptx } from '@core/slides/pptx-read'
import { writePptx } from '@core/slides/pptx-write'
import type { Presentation } from '@core/slides/model'

/**
 * Lectura y escritura de PPTX fuera del hilo de la interfaz: una presentación grande (muchas
 * imágenes) no congela el editor mientras se abre o se guarda.
 */
type Request =
  | { id: number; op: 'read'; bytes: Uint8Array }
  | { id: number; op: 'write'; pres: Presentation; fallbackPng: Record<string, Uint8Array> }

// Tipado mínimo del ámbito del worker (la configuración de TypeScript de la interfaz usa la librería DOM).
const scope = self as unknown as {
  postMessage(message: unknown, transfer?: Transferable[]): void
  onmessage: ((e: MessageEvent<Request>) => void) | null
}

scope.onmessage = async (e: MessageEvent<Request>) => {
  const req = e.data
  try {
    if (req.op === 'read') {
      const result = await readPptx(req.bytes)
      scope.postMessage({ id: req.id, ok: true, result })
    } else {
      const bytes = await writePptx(req.pres, { fallbackPng: req.fallbackPng })
      scope.postMessage({ id: req.id, ok: true, result: bytes }, [bytes.buffer])
    }
  } catch (err) {
    scope.postMessage({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
