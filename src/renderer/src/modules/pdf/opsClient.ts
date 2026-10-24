import type { BuildInput } from '@core/pdf/build'
import type { BatchOptions, CompressReport, ImageInput, Inspection, NamedPdf, PaperSize } from '@core/pdf/ops'
import type { SourceDoc } from '@core/pdf/types'
import type { TextItem } from '@core/pdf/text'
import type { ImageOptions, Request } from './ops.worker'

/** Error del worker por contraseña: `retry` = se dio una y no era la buena. */
export class PasswordNeeded extends Error {
  constructor(readonly retry: boolean, message: string) {
    super(message)
    this.name = 'PasswordNeeded'
  }
}

let worker: Worker | null = null
let seq = 0
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./ops.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string; password?: { retry: boolean } }>) => {
      const p = pending.get(e.data.id)
      if (!p) return
      pending.delete(e.data.id)
      if (e.data.ok) p.resolve(e.data.result)
      else if (e.data.password) p.reject(new PasswordNeeded(e.data.password.retry, e.data.error ?? ''))
      else p.reject(new Error(e.data.error))
    }
    worker.onerror = (e) => {
      for (const p of pending.values()) p.reject(new Error(e.message || 'Fallo del proceso de PDF'))
      pending.clear()
      worker = null
    }
  }
  return worker
}

function call<T>(msg: Request): Promise<T> {
  const id = ++seq
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
    getWorker().postMessage({ ...msg, id })
  })
}

/** Las copias evitan que el worker se quede con los bytes que sigue usando la interfaz. */
const copy = (s: SourceDoc): SourceDoc => ({ bytes: s.bytes.slice(), password: s.password })

export const pdfOps = {
  inspect: (source: SourceDoc) => call<Inspection>({ op: 'inspect', source: copy(source) }),
  build: (input: BuildInput) => call<Uint8Array>({ op: 'build', input: { ...input, sources: input.sources.map(copy) } }),
  merge: (files: NamedPdf[]) => call<Uint8Array>({ op: 'merge', files: files.map((f) => ({ ...f, bytes: f.bytes.slice() })) }),
  split: (bytes: Uint8Array, groups: number[][]) => call<Uint8Array[]>({ op: 'split', bytes: bytes.slice(), groups }),
  images: (images: ImageInput[], paper: PaperSize, margin: number) => call<Uint8Array>({ op: 'images', images, paper, margin }),
  compress: (bytes: Uint8Array, images: ImageOptions | null) =>
    call<{ bytes: Uint8Array; report: CompressReport }>({ op: 'compress', bytes: bytes.slice(), images }),
  batch: (file: NamedPdf, options: BatchOptions, images: ImageOptions | null) =>
    call<Uint8Array>({ op: 'batch', file: { ...file, bytes: file.bytes.slice() }, options, images }),
  chunks: (bytes: Uint8Array) => call<TextItem[][]>({ op: 'chunks', bytes: bytes.slice() })
}

export type { ImageOptions }
