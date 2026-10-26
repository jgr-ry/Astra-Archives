import type { Workbook } from '@core/sheets/model'
import type { CsvDialect } from '@core/sheets/csv'
import { reviveWorkbook, stripCaches } from '@core/sheets/revive'

let worker: Worker | null = null
let seq = 0
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./xlsx.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
      const p = pending.get(e.data.id)
      if (!p) return
      pending.delete(e.data.id)
      if (e.data.ok) p.resolve(e.data.result)
      else p.reject(new Error(e.data.error))
    }
    worker.onerror = (e) => {
      for (const p of pending.values()) p.reject(new Error(e.message || 'Fallo del proceso de hojas de cálculo'))
      pending.clear()
      worker = null
    }
  }
  return worker
}

function call<T>(msg: Record<string, unknown>): Promise<T> {
  const id = ++seq
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
    getWorker().postMessage({ ...msg, id })
  })
}

export const sheetsClient = {
  async readXlsx(bytes: Uint8Array): Promise<Workbook> {
    const r = await call<{ wb: Workbook }>({ op: 'readXlsx', bytes: bytes.slice() })
    return reviveWorkbook(r.wb)
  },
  async readCsv(bytes: Uint8Array, name: string): Promise<{ wb: Workbook; dialect: CsvDialect }> {
    const r = await call<{ wb: Workbook; dialect: CsvDialect }>({ op: 'readCsv', bytes: bytes.slice(), name })
    return { wb: reviveWorkbook(r.wb), dialect: r.dialect }
  },
  writeXlsx: (wb: Workbook) => call<Uint8Array>({ op: 'writeXlsx', wb: stripCaches(wb) }),
  writeCsv: (wb: Workbook, sheet: number, dialect: CsvDialect) => call<Uint8Array>({ op: 'writeCsv', wb: stripCaches(wb), sheet, dialect })
}
