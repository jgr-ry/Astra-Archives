import type { ImportResult, PMNode } from '@core/documents/model'
import type { CompareResult } from '@core/documents/compare'

let worker: Worker | null = null
let seq = 0
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./docx.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
      const p = pending.get(e.data.id)
      if (!p) return
      pending.delete(e.data.id)
      if (e.data.ok) p.resolve(e.data.result)
      else p.reject(new Error(e.data.error))
    }
    worker.onerror = (e) => {
      for (const p of pending.values()) p.reject(new Error(e.message || 'Fallo del proceso de documentos'))
      pending.clear()
      worker = null
    }
  }
  return worker
}

function call<T>(msg: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
  const id = ++seq
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
    getWorker().postMessage({ ...msg, id }, transfer)
  })
}

export const docxClient = {
  read: (bytes: Uint8Array) => call<ImportResult>({ op: 'read', bytes: bytes.slice() }),
  write: (doc: PMNode) => call<Uint8Array>({ op: 'write', doc }),
  compare: (original: PMNode, revised: Uint8Array, author: string) =>
    call<CompareResult>({ op: 'compare', original, revised: revised.slice(), author })
}
