import { constants, promises as fs } from 'node:fs'
import path from 'node:path'
import type { DocKind, OpenedFile } from '@shared/types'
import { AstraError, toAstraError } from '../errors'
import { createBlank } from '../formats/blank'
import { inspectFile } from '../formats/inspect'
import { DEFAULT_FORMAT, FORMATS, extensionOf } from '../formats/registry'
import { atomicWrite, stampOf } from './atomic'
import { uniqueSibling, validateFileName } from './names'

/** Lee, valida y resume un archivo. No modifica nada en disco. */
export async function openDocument(filePath: string): Promise<{ file: OpenedFile; bytes: Uint8Array }> {
  let bytes: Uint8Array
  try {
    const st = await fs.stat(filePath)
    if (!st.isFile()) throw new AstraError('unsupported', 'La ruta indicada no es un archivo.')
    bytes = new Uint8Array(await fs.readFile(filePath))
  } catch (err) {
    throw toAstraError(err)
  }
  const stamp = await stampOf(filePath)
  const inspection = await inspectFile(bytes, path.basename(filePath))
  return {
    bytes,
    file: {
      path: filePath,
      name: path.basename(filePath),
      format: inspection.format,
      stamp,
      summary: inspection.summary,
      warnings: inspection.warnings
    }
  }
}

/** Crea un documento vacío en la ruta indicada. Nunca sobrescribe un archivo existente. */
export async function createDocument(kind: DocKind, targetPath: string): Promise<OpenedFile> {
  const expected = FORMATS[DEFAULT_FORMAT[kind]].extension
  if (extensionOf(targetPath) !== expected) targetPath = `${targetPath}.${expected}`
  const title = path.basename(targetPath, `.${expected}`)
  const data = await createBlank(kind, title)
  await atomicWrite(targetPath, data, { overwrite: false })
  return (await openDocument(targetPath)).file
}

/**
 * Crea un archivo nuevo con un contenido ya generado (p. ej. una plantilla) y lo valida abriéndolo.
 * Nunca sobrescribe. Si el contenido no es válido, borra lo escrito y falla.
 */
export async function createDocumentFrom(kind: DocKind, targetPath: string, data: Uint8Array): Promise<OpenedFile> {
  const expected = FORMATS[DEFAULT_FORMAT[kind]].extension
  if (extensionOf(targetPath) !== expected) targetPath = `${targetPath}.${expected}`
  await atomicWrite(targetPath, data, { overwrite: false })
  try {
    const { file } = await openDocument(targetPath)
    if (file.format.kind !== kind) throw new AstraError('corrupt', 'La plantilla no ha generado el tipo de archivo esperado.')
    return file
  } catch (err) {
    await fs.rm(targetPath, { force: true })
    throw toAstraError(err)
  }
}

/** Copia junto al original con un nombre libre. Usa COPYFILE_EXCL: nunca pisa nada. */
export async function duplicateDocument(filePath: string): Promise<string> {
  const target = await uniqueSibling(filePath)
  try {
    await fs.copyFile(filePath, target, constants.COPYFILE_EXCL)
  } catch (err) {
    throw toAstraError(err)
  }
  return target
}

/** Renombra dentro de la misma carpeta. Conserva la extensión si el usuario no la escribe. */
export async function renameDocument(filePath: string, newName: string): Promise<string> {
  let clean = validateFileName(newName)
  const ext = path.extname(filePath)
  if (ext && !clean.toLowerCase().endsWith(ext.toLowerCase())) clean += ext
  const target = path.join(path.dirname(filePath), clean)
  if (target === filePath) return filePath
  const caseOnly = target.toLowerCase() === filePath.toLowerCase()
  if (!caseOnly) {
    const taken = await fs.access(target).then(
      () => true,
      () => false
    )
    if (taken) throw new AstraError('exists', `Ya existe «${clean}» en esta carpeta.`)
  }
  try {
    await fs.rename(filePath, target)
  } catch (err) {
    throw toAstraError(err)
  }
  return target
}
