import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { atomicWrite, cleanupStaleTemps, listVersions, moveVersions, readVersion, stampOf, versionFolderFor } from '@core/files/atomic'
import { createDocument, duplicateDocument, openDocument, renameDocument } from '@core/files/documents'
import {
  addFolder,
  emptyLibrary,
  isPathGranted,
  renamePath,
  sanitizeLibrary,
  setFavorite,
  touchRecent,
  MAX_RECENTS
} from '@core/files/library'
import { firstFreeName, validateFileName } from '@core/files/names'
import { discardSnapshot, listSnapshots, readSnapshot, saveSnapshot } from '@core/files/recovery'
import { scanFolder } from '@core/files/scan'
import { sanitizeSettings, DEFAULT_SETTINGS } from '@core/settings'

let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'astra-'))
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('guardado atómico', () => {
  it('crea, sobrescribe y no deja temporales', async () => {
    const f = path.join(dir, 'a.txt')
    await atomicWrite(f, 'uno')
    await atomicWrite(f, 'dos')
    expect(await fs.readFile(f, 'utf8')).toBe('dos')
    expect(await fs.readdir(dir)).toEqual(['a.txt'])
  })

  it('con overwrite:false nunca pisa un archivo existente', async () => {
    const f = path.join(dir, 'a.txt')
    await atomicWrite(f, 'original')
    await expect(atomicWrite(f, 'nuevo', { overwrite: false })).rejects.toMatchObject({ code: 'exists' })
    expect(await fs.readFile(f, 'utf8')).toBe('original')
  })

  it('detecta un conflicto si el archivo cambió fuera desde que se abrió', async () => {
    const f = path.join(dir, 'a.txt')
    const stamp = await atomicWrite(f, 'v1')
    await new Promise((r) => setTimeout(r, 20))
    await fs.writeFile(f, 'cambio externo más largo')
    await expect(atomicWrite(f, 'v2', { expectedStamp: stamp })).rejects.toMatchObject({ code: 'conflict' })
    expect(await fs.readFile(f, 'utf8')).toBe('cambio externo más largo')
    const fresh = await stampOf(f)
    await atomicWrite(f, 'v2', { expectedStamp: fresh })
    expect(await fs.readFile(f, 'utf8')).toBe('v2')
  })

  it('guarda la versión anterior y conserva solo las N más recientes', async () => {
    const f = path.join(dir, 'doc.docx')
    const versions = path.join(dir, 'versiones')
    for (let i = 0; i < 5; i++) {
      await atomicWrite(f, `v${i}`, { versionsDir: versions, versionsToKeep: 2 })
      await new Promise((r) => setTimeout(r, 5))
    }
    const folder = versionFolderFor(versions, f)
    const kept = (await fs.readdir(folder)).filter((n) => n !== 'origen.txt').sort()
    expect(kept).toHaveLength(2)
    expect(await fs.readFile(path.join(folder, kept[1]!), 'utf8')).toBe('v3')
    expect(await fs.readFile(path.join(folder, 'origen.txt'), 'utf8')).toBe(path.resolve(f))
  })

  it('lista las versiones de la más reciente a la más antigua, las lee y las mueve al renombrar', async () => {
    const f = path.join(dir, 'informe.docx')
    const versions = path.join(dir, 'versiones')
    expect(await listVersions(versions, f)).toEqual([])
    for (const v of ['uno', 'dos', 'tres']) {
      await atomicWrite(f, v, { versionsDir: versions })
      await new Promise((r) => setTimeout(r, 5))
    }
    const list = await listVersions(versions, f)
    expect(list).toHaveLength(2)
    expect(new Date(list[0]!.savedAt).getTime()).toBeGreaterThan(new Date(list[1]!.savedAt).getTime())
    expect(Buffer.from(await readVersion(versions, f, list[0]!.id)).toString()).toBe('dos')
    expect(list[1]!.size).toBe(3)
    // Un identificador que no es una versión (p. ej. un intento de salir de la carpeta) no se lee.
    await expect(readVersion(versions, f, '../../secreto.txt')).rejects.toMatchObject({ code: 'not-found' })
    await expect(readVersion(versions, f, 'origen.txt')).rejects.toMatchObject({ code: 'not-found' })
    const renamed = path.join(dir, 'informe final.docx')
    await moveVersions(versions, f, renamed)
    expect(await listVersions(versions, f)).toEqual([])
    expect(await listVersions(versions, renamed)).toHaveLength(2)
  })

  it('si la carpeta destino no existe, falla con un error claro y no deja nada', async () => {
    await expect(atomicWrite(path.join(dir, 'no', 'existe.txt'), 'x')).rejects.toMatchObject({ code: 'not-found' })
  })

  it('limpia temporales huérfanos antiguos y respeta los recientes', async () => {
    const old = path.join(dir, '.~a.docx.0123abcd.tmp')
    const recent = path.join(dir, '.~b.docx.89abcdef.tmp')
    await fs.writeFile(old, 'x')
    await fs.writeFile(recent, 'x')
    const past = new Date(Date.now() - 2 * 3600_000)
    await fs.utimes(old, past, past)
    expect(await cleanupStaleTemps(dir)).toBe(1)
    expect(await fs.readdir(dir)).toEqual(['.~b.docx.89abcdef.tmp'])
  })
})

describe('operaciones de documentos', () => {
  it('crear → cerrar → volver a abrir los cuatro tipos', async () => {
    for (const kind of ['document', 'spreadsheet', 'presentation', 'pdf'] as const) {
      const created = await createDocument(kind, path.join(dir, `nuevo-${kind}`))
      expect(created.summary.kind).toBe(kind)
      const reopened = await openDocument(created.path)
      expect(reopened.file.format.id).toBe(created.format.id)
      expect(reopened.file.stamp).toEqual(created.stamp)
    }
    expect((await fs.readdir(dir)).sort()).toEqual([
      'nuevo-document.docx',
      'nuevo-pdf.pdf',
      'nuevo-presentation.pptx',
      'nuevo-spreadsheet.xlsx'
    ])
  })

  it('crear nunca sobrescribe un archivo existente', async () => {
    const f = path.join(dir, 'existe.docx')
    await fs.writeFile(f, 'mío')
    await expect(createDocument('document', f)).rejects.toMatchObject({ code: 'exists' })
    expect(await fs.readFile(f, 'utf8')).toBe('mío')
  })

  it('abrir un archivo inexistente da not-found', async () => {
    await expect(openDocument(path.join(dir, 'nada.pdf'))).rejects.toMatchObject({ code: 'not-found' })
  })

  it('duplicar genera nombres libres sin pisar', async () => {
    const f = (await createDocument('pdf', path.join(dir, 'Informe.pdf'))).path
    const c1 = await duplicateDocument(f)
    const c2 = await duplicateDocument(f)
    const c3 = await duplicateDocument(c1)
    expect([c1, c2, c3].map((p) => path.basename(p))).toEqual([
      'Informe (copia).pdf',
      'Informe (copia 2).pdf',
      'Informe (copia 3).pdf'
    ])
  })

  it('renombrar conserva la extensión y no pisa otro archivo', async () => {
    const a = (await createDocument('pdf', path.join(dir, 'a.pdf'))).path
    await createDocument('pdf', path.join(dir, 'b.pdf'))
    const renamed = await renameDocument(a, 'Contrato final')
    expect(path.basename(renamed)).toBe('Contrato final.pdf')
    await expect(renameDocument(renamed, 'b')).rejects.toMatchObject({ code: 'exists' })
  })

  it('valida nombres según Windows', () => {
    expect(() => validateFileName('a/b')).toThrow(/caracteres/)
    expect(() => validateFileName('CON.docx')).toThrow(/reservado/)
    expect(() => validateFileName('   ')).toThrow(/vacío/)
    expect(validateFileName(' informe. ')).toBe('informe')
  })

  it('primer nombre libre', async () => {
    await fs.writeFile(path.join(dir, 'Documento sin título.docx'), '')
    expect(path.basename(await firstFreeName(dir, 'Documento sin título', 'docx'))).toBe('Documento sin título 2.docx')
  })
})

describe('biblioteca: recientes, favoritos y carpetas', () => {
  it('el más reciente va primero y no se duplica (sin distinguir mayúsculas)', () => {
    let lib = emptyLibrary()
    lib = touchRecent(lib, '/docs/A.docx', 'document')
    lib = touchRecent(lib, '/docs/b.xlsx', 'spreadsheet')
    lib = touchRecent(lib, '/DOCS/a.docx', 'document')
    expect(lib.recents.map((r) => r.name)).toEqual(['a.docx', 'b.xlsx'])
  })

  it('limita el número de recientes', () => {
    let lib = emptyLibrary()
    for (let i = 0; i < MAX_RECENTS + 10; i++) lib = touchRecent(lib, `/d/${i}.pdf`, 'pdf')
    expect(lib.recents).toHaveLength(MAX_RECENTS)
  })

  it('favoritos se reflejan en recientes y siguen al renombrar', () => {
    let lib = touchRecent(emptyLibrary(), '/d/a.pdf', 'pdf')
    lib = setFavorite(lib, '/d/a.pdf', true)
    expect(lib.recents[0]!.favorite).toBe(true)
    lib = renamePath(lib, '/d/a.pdf', '/d/b.pdf')
    expect(lib.favorites).toEqual(['/d/b.pdf'])
    expect(lib.recents[0]!.name).toBe('b.pdf')
  })

  it('repara un archivo de biblioteca dañado', () => {
    expect(sanitizeLibrary('basura')).toEqual(emptyLibrary())
    const lib = sanitizeLibrary({ recents: [{ path: 1 }, { path: '/a.pdf', kind: 'pdf', lastOpenedAt: 'x' }], folders: [3] })
    expect(lib.recents).toHaveLength(1)
    expect(lib.folders).toEqual([])
  })

  it('solo se concede acceso a rutas abiertas o dentro de carpetas añadidas', () => {
    let lib = addFolder(emptyLibrary(), '/home/u/Trabajo')
    lib = touchRecent(lib, '/otra/x.pdf', 'pdf')
    expect(isPathGranted(lib, [], '/home/u/Trabajo/sub/a.docx')).toBe(true)
    expect(isPathGranted(lib, [], '/otra/x.pdf')).toBe(true)
    expect(isPathGranted(lib, [], '/home/u/Trabajo/../Secreto/a.docx')).toBe(false)
    expect(isPathGranted(lib, [], '/home/u/TrabajoFalso/a.docx')).toBe(false)
    expect(isPathGranted(lib, ['/tmp/elegido.pdf'], '/tmp/elegido.pdf')).toBe(true)
  })
})

describe('recuperación tras cierre inesperado', () => {
  it('guarda, lista, lee y descarta instantáneas', async () => {
    const rec = path.join(dir, 'recovery')
    await saveSnapshot(rec, { id: 'doc-12345678', originalPath: null, title: 'Borrador', kind: 'document', format: 'docx' }, new Uint8Array([1, 2, 3]))
    const list = await listSnapshots(rec)
    expect(list).toMatchObject([{ id: 'doc-12345678', title: 'Borrador', size: 3 }])
    expect(Array.from(await readSnapshot(rec, 'doc-12345678'))).toEqual([1, 2, 3])
    await discardSnapshot(rec, 'doc-12345678')
    expect(await listSnapshots(rec)).toEqual([])
  })

  it('ignora instantáneas a medias o con metadatos dañados', async () => {
    const rec = path.join(dir, 'recovery')
    await fs.mkdir(rec)
    await fs.writeFile(path.join(rec, 'aaaaaaaa.bin'), 'x') // sin metadatos
    await fs.writeFile(path.join(rec, 'bbbbbbbb.json'), '{roto')
    expect(await listSnapshots(rec)).toEqual([])
  })

  it('rechaza identificadores que intenten salir de la carpeta', async () => {
    await expect(readSnapshot(dir, '../../etc/passwd')).rejects.toThrow(/no válido/)
  })
})

describe('escaneo de carpetas', () => {
  it('encuentra documentos compatibles e ignora ocultos y temporales de Office', async () => {
    await fs.mkdir(path.join(dir, 'sub'))
    await fs.writeFile(path.join(dir, 'a.docx'), 'x')
    await fs.writeFile(path.join(dir, 'sub', 'b.xlsx'), 'x')
    await fs.writeFile(path.join(dir, '~$a.docx'), 'x')
    await fs.writeFile(path.join(dir, '.oculto.pdf'), 'x')
    await fs.writeFile(path.join(dir, 'notas.txt'), 'x')
    const files = await scanFolder(dir)
    expect(files.map((f) => f.relativePath).sort()).toEqual(['a.docx', path.join('sub', 'b.xlsx')])
    expect(files.find((f) => f.name === 'b.xlsx')?.kind).toBe('spreadsheet')
  })

  it('respeta la profundidad máxima', async () => {
    await fs.mkdir(path.join(dir, 'a', 'b'), { recursive: true })
    await fs.writeFile(path.join(dir, 'a', 'b', 'hondo.pdf'), 'x')
    expect(await scanFolder(dir, { maxDepth: 1 })).toEqual([])
  })
})

describe('ajustes', () => {
  it('valores dañados vuelven a los predeterminados', () => {
    expect(sanitizeSettings({ theme: 'neón', accent: 'rojo', autosaveSeconds: -4, versionsToKeep: 1e9 })).toEqual({
      ...DEFAULT_SETTINGS,
      autosaveSeconds: 0,
      versionsToKeep: 100
    })
  })
})
