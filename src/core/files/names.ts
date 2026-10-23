import { promises as fs } from 'node:fs'
import path from 'node:path'
import { AstraError } from '../errors'

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i
const INVALID_CHARS = /[<>:"/\\|?*\u0000-\u001f]/

/** Valida un nombre de archivo según las reglas de Windows. Devuelve el nombre limpio. */
export function validateFileName(name: string): string {
  const trimmed = name.trim().replace(/[. ]+$/, '')
  if (!trimmed) throw new AstraError('invalid-name', 'El nombre no puede estar vacío.')
  if (INVALID_CHARS.test(trimmed)) {
    throw new AstraError('invalid-name', 'El nombre no puede contener estos caracteres: < > : " / \\ | ? *')
  }
  const stem = trimmed.split('.')[0] ?? ''
  if (RESERVED.test(stem)) throw new AstraError('invalid-name', `«${stem}» es un nombre reservado por Windows.`)
  if (trimmed.length > 200) throw new AstraError('invalid-name', 'El nombre es demasiado largo.')
  return trimmed
}

async function exists(p: string) {
  return fs.access(p).then(
    () => true,
    () => false
  )
}

/** Devuelve una ruta libre en la misma carpeta: «Informe (copia).docx», «Informe (copia 2).docx»… */
export async function uniqueSibling(filePath: string, suffix = 'copia'): Promise<string> {
  const dir = path.dirname(filePath)
  const ext = path.extname(filePath)
  const stem = path.basename(filePath, ext).replace(/ \((?:copia|copy)(?: \d+)?\)$/i, '')
  for (let i = 1; i < 1000; i++) {
    const candidate = path.join(dir, `${stem} (${suffix}${i === 1 ? '' : ` ${i}`})${ext}`)
    if (!(await exists(candidate))) return candidate
  }
  throw new AstraError('exists', 'No se ha encontrado un nombre libre para la copia.')
}

/** Primer nombre libre del tipo «Documento sin título.docx», «Documento sin título 2.docx»… */
export async function firstFreeName(dir: string, stem: string, ext: string): Promise<string> {
  for (let i = 1; i < 1000; i++) {
    const candidate = path.join(dir, `${stem}${i === 1 ? '' : ` ${i}`}.${ext}`)
    if (!(await exists(candidate))) return candidate
  }
  throw new AstraError('exists', 'No se ha encontrado un nombre libre.')
}
