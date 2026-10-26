import { readXlsx } from '@core/sheets/xlsx-read'
import { writeXlsx } from '@core/sheets/xlsx-write'
import { readCsv, writeCsv, type CsvDialect } from '@core/sheets/csv'
import type { Workbook } from '@core/sheets/model'

/**
 * Lectura y escritura de XLSX y CSV fuera del hilo de la interfaz: un libro grande no congela
 * la aplicación mientras se abre o se guarda.
 */
type Request =
  | { id: number; op: 'readXlsx'; bytes: Uint8Array }
  | { id: number; op: 'readCsv'; bytes: Uint8Array; name: string }
  | { id: number; op: 'writeXlsx'; wb: Workbook }
  | { id: number; op: 'writeCsv'; wb: Workbook; sheet: number; dialect: CsvDialect }

const scope = self as unknown as {
  postMessage(message: unknown, transfer?: Transferable[]): void
  onmessage: ((e: MessageEvent<Request>) => void) | null
}

scope.onmessage = async (e: MessageEvent<Request>) => {
  const req = e.data
  try {
    switch (req.op) {
      case 'readXlsx':
        scope.postMessage({ id: req.id, ok: true, result: { wb: await readXlsx(req.bytes) } })
        break
      case 'readCsv':
        scope.postMessage({ id: req.id, ok: true, result: readCsv(req.bytes, req.name) })
        break
      case 'writeXlsx': {
        const bytes = await writeXlsx(req.wb)
        scope.postMessage({ id: req.id, ok: true, result: bytes }, [bytes.buffer])
        break
      }
      case 'writeCsv': {
        const bytes = writeCsv(req.wb, req.sheet, req.dialect)
        scope.postMessage({ id: req.id, ok: true, result: bytes }, [bytes.buffer])
        break
      }
    }
  } catch (err) {
    scope.postMessage({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
