import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isNewer } from '@core/version'
import { createDocumentFrom } from '@core/files/documents'
import { createBlank } from '@core/formats/blank'

describe('comparación de versiones', () => {
  it('detecta versiones más nuevas', () => {
    expect(isNewer('1.2.10', '1.2.9')).toBe(true)
    expect(isNewer('v2.0.0', '1.9.9')).toBe(true)
    expect(isNewer('1.0.0', '1.0.0')).toBe(false)
    expect(isNewer('0.9.0', '1.0.0')).toBe(false)
  })
})

describe('crear desde plantilla', () => {
  let dir: string
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'astra-tpl-'))
  })
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('escribe y valida el contenido, añadiendo la extensión', async () => {
    const file = await createDocumentFrom('spreadsheet', path.join(dir, 'Presupuesto'), await createBlank('spreadsheet', 'x'))
    expect(file.name).toBe('Presupuesto.xlsx')
    expect(file.summary.kind).toBe('spreadsheet')
  })

  it('si el contenido no es del tipo esperado, falla y no deja el archivo', async () => {
    const target = path.join(dir, 'Mal.docx')
    await expect(createDocumentFrom('document', target, await createBlank('pdf', 'x'))).rejects.toMatchObject({ code: 'corrupt' })
    await expect(fs.access(target)).rejects.toThrow()
  })

  it('nunca sobrescribe', async () => {
    const target = path.join(dir, 'Existe.pdf')
    await fs.writeFile(target, 'mío')
    await expect(createDocumentFrom('pdf', target, await createBlank('pdf', 'x'))).rejects.toMatchObject({ code: 'exists' })
    expect(await fs.readFile(target, 'utf8')).toBe('mío')
  })
})
