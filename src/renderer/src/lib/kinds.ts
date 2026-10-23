import type { DocKind } from '@shared/types'

export const KINDS: DocKind[] = ['document', 'spreadsheet', 'presentation', 'pdf']

export const KIND_TEXT: Record<DocKind, { one: string; many: string; blank: string; newAction: string; color: string }> = {
  document: {
    one: 'Documento',
    many: 'Documentos',
    blank: 'Documento',
    newAction: 'Nuevo documento',
    color: 'var(--kind-document)'
  },
  spreadsheet: {
    one: 'Hoja de cálculo',
    many: 'Hojas de cálculo',
    blank: 'Hoja de cálculo',
    newAction: 'Nueva hoja de cálculo',
    color: 'var(--kind-spreadsheet)'
  },
  presentation: {
    one: 'Presentación',
    many: 'Presentaciones',
    blank: 'Presentación',
    newAction: 'Nueva presentación',
    color: 'var(--kind-presentation)'
  },
  pdf: { one: 'PDF', many: 'PDF', blank: 'PDF', newAction: 'Nuevo PDF', color: 'var(--kind-pdf)' }
}

/** Formato nativo que se crea, para mostrarlo bajo cada hoja de papel. */
export const KIND_EXT: Record<DocKind, string> = {
  document: '.docx',
  spreadsheet: '.xlsx',
  presentation: '.pptx',
  pdf: '.pdf'
}
