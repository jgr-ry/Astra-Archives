import type { Presentation } from '@core/slides/model'
import type { ReadResult } from '@core/slides/pptx-read'

let worker: Worker | null = null
let seq = 0
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./pptx.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
      const p = pending.get(e.data.id)
      if (!p) return
      pending.delete(e.data.id)
      if (e.data.ok) p.resolve(e.data.result)
      else p.reject(new Error(e.data.error))
    }
    worker.onerror = (e) => {
      for (const p of pending.values()) p.reject(new Error(e.message || 'Fallo del proceso de presentaciones'))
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

export const pptxClient = {
  read: (bytes: Uint8Array) => call<ReadResult>({ op: 'read', bytes: bytes.slice() }),
  /** La presentación se copia al worker (structured clone); el modelo de la interfaz no cambia. */
  write: (pres: Presentation, fallbackPng: Record<string, Uint8Array> = {}) => call<Uint8Array>({ op: 'write', pres, fallbackPng })
}
