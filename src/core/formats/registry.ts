import type { DocKind, FormatId, FormatInfo } from '@shared/types'

/**
 * Tabla única de formatos. `support` refleja lo que la aplicación hace HOY;
 * se actualiza a medida que cada módulo se completa, nunca antes.
 */
export const FORMATS: Record<FormatId, FormatInfo> = {
  docx: { id: 'docx', kind: 'document', extension: 'docx', label: 'Documento de Word', support: 'readonly' },
  xlsx: { id: 'xlsx', kind: 'spreadsheet', extension: 'xlsx', label: 'Libro de Excel', support: 'readonly' },
  pptx: { id: 'pptx', kind: 'presentation', extension: 'pptx', label: 'Presentación de PowerPoint', support: 'readonly' },
  pdf: { id: 'pdf', kind: 'pdf', extension: 'pdf', label: 'Documento PDF', support: 'readonly' },
  csv: { id: 'csv', kind: 'spreadsheet', extension: 'csv', label: 'Valores separados por comas', support: 'unsupported' },
  odt: { id: 'odt', kind: 'document', extension: 'odt', label: 'Texto OpenDocument', support: 'unsupported' },
  ods: { id: 'ods', kind: 'spreadsheet', extension: 'ods', label: 'Hoja de cálculo OpenDocument', support: 'unsupported' },
  odp: { id: 'odp', kind: 'presentation', extension: 'odp', label: 'Presentación OpenDocument', support: 'unsupported' },
  'legacy-ole': {
    id: 'legacy-ole',
    kind: 'document',
    extension: 'doc',
    label: 'Formato de Office antiguo (97-2003)',
    support: 'unsupported'
  }
}

const BY_EXTENSION: Record<string, FormatId> = {
  docx: 'docx',
  xlsx: 'xlsx',
  pptx: 'pptx',
  pdf: 'pdf',
  csv: 'csv',
  odt: 'odt',
  ods: 'ods',
  odp: 'odp',
  doc: 'legacy-ole',
  xls: 'legacy-ole',
  ppt: 'legacy-ole'
}

/** Extensión en minúsculas sin punto ('' si no hay). */
export function extensionOf(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : ''
}

export function formatFromExtension(fileName: string): FormatInfo | null {
  const ext = extensionOf(fileName)
  const id = BY_EXTENSION[ext]
  if (!id) return null
  if (id === 'legacy-ole') {
    const kind: DocKind = ext === 'xls' ? 'spreadsheet' : ext === 'ppt' ? 'presentation' : 'document'
    return { ...FORMATS[id], kind, extension: ext }
  }
  return FORMATS[id]
}

/** Extensiones que aparecen en los diálogos de apertura y en el escaneo de carpetas. */
export const OPENABLE_EXTENSIONS = Object.keys(BY_EXTENSION)

/** Formato nativo con el que se crea un documento nuevo de cada familia. */
export const DEFAULT_FORMAT: Record<DocKind, FormatId> = {
  document: 'docx',
  spreadsheet: 'xlsx',
  presentation: 'pptx',
  pdf: 'pdf'
}
