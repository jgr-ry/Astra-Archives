import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RELEASES_REPO, deviceInUse, notesFrom, staleFiles, updateFrom, type Update } from '@core/updates'
import { DEFAULT_SETTINGS, sanitizeSettings } from '@core/settings'

vi.mock('electron', () => ({ app: {}, net: {}, powerMonitor: {}, ipcMain: {}, dialog: {}, shell: {}, BrowserWindow: class {} }))
const { saveInstaller, stillGood } = await import('../../src/main/updates')

const bytes = Buffer.from('un instalador de mentira')
const digest = createHash('sha256').update(bytes).digest('hex')
const asset = (over: object = {}) => ({
  name: 'Astra-Archives-0.2.0-instalador.exe',
  state: 'uploaded',
  size: bytes.length,
  digest: `sha256:${digest}`,
  browser_download_url: `https://github.com/${RELEASES_REPO}/releases/download/v0.2.0/Astra-Archives-0.2.0-instalador.exe`,
  ...over
})
const release = (assets: object[], tag = 'v0.2.0') => ({ tag_name: tag, body: '## Novedades\n\n- **Una** cosa\n', assets })

describe('versión nueva', () => {
  it('solo ofrece versiones más nuevas con un instalador que se pueda comprobar', () => {
    const u = updateFrom(release([asset({ name: 'latest.yml' }), asset()]), '0.1.2')
    expect(u).toMatchObject({ version: '0.2.0', notes: ['Una cosa'], asset: { sha256: digest } })
    expect(updateFrom(release([asset()]), '0.2.0')).toBeNull()
    expect(updateFrom(release([asset()]), '0.3.0')).toBeNull()
    for (const bad of [
      { digest: null },
      { digest: 'sha256:123' },
      { size: 0 },
      { size: 1e12 },
      { state: 'starter' },
      { browser_download_url: 'https://example.com/Astra-Archives-0.2.0-instalador.exe' },
      { browser_download_url: `http://github.com/${RELEASES_REPO}/releases/download/v0.2.0/x-instalador.exe` }
    ]) {
      expect(() => updateFrom(release([asset(bad)]), '0.1.2')).toThrow('noBuild')
    }
    expect(() => updateFrom(release([asset()], '../../otra'), '0.1.2')).toThrow('server')
    expect(() => updateFrom(null, '0.1.2')).toThrow('server')
  })

  it('las novedades salen en español y sin marcas', () => {
    expect(notesFrom('## Novedades\r\n- Una\r\n- `Dos`\r\n\r\n## What\'s new\r\n- One\r\n---\r\nResto')).toEqual(['Una', 'Dos'])
  })

  it('la carpeta de descargas se queda solo con lo que aún sirve', () => {
    expect(staleFiles(['0.1.2-instalador.exe', '0.2.0-instalador.exe', 'descarga.part', '0.3.0-instalador.exe'], '0.2.0')).toEqual([
      '0.1.2-instalador.exe',
      '0.2.0-instalador.exe',
      'descarga.part'
    ])
  })
})

describe('descarga', () => {
  let dir: string
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'astra-upd-'))
  })
  afterEach(() => fs.rm(dir, { recursive: true, force: true }))

  const update = (over: object = {}): Update => ({
    version: '0.2.0',
    notes: [],
    asset: { url: '', size: bytes.length, sha256: digest, ...over }
  })
  async function* from(...parts: Buffer[]) {
    yield* parts
  }
  async function* cut() {
    yield bytes.subarray(0, 4)
    throw new Error('ECONNRESET')
  }

  it('solo se queda con el archivo exacto que anuncia GitHub', async () => {
    const seen: number[] = []
    const file = await saveInstaller(update(), dir, from(bytes.subarray(0, 5), bytes.subarray(5)), (d) => seen.push(d))
    expect(await fs.readFile(file)).toEqual(bytes)
    expect(seen).toEqual([5, bytes.length])
    expect(await stillGood(update(), file)).toBe(true)
    // Alguien lo cambia después de descargarlo.
    await fs.writeFile(file, Buffer.from('otra cosa del mismo peso'))
    expect(await stillGood(update(), file)).toBe(false)
  })

  it('una descarga dañada, larga, corta o cortada no deja nada', async () => {
    await expect(saveInstaller(update({ sha256: '0'.repeat(64) }), dir, from(bytes))).rejects.toThrow('corrupt')
    await expect(saveInstaller(update({ size: 5 }), dir, from(bytes))).rejects.toThrow('corrupt')
    await expect(saveInstaller(update({ size: 500 }), dir, from(bytes))).rejects.toThrow('corrupt')
    await expect(saveInstaller(update(), dir, cut())).rejects.toThrow('network')
    expect(await fs.readdir(dir)).toEqual([])
  })
})

describe('momento tranquilo', () => {
  const block = (key: string, start: string, stop: string) =>
    `HKEY_CURRENT_USER\\Software\\ConsentStore\\microphone\\NonPackaged\\${key}\r\n    LastUsedTimeStart    REG_QWORD    ${start}\r\n    LastUsedTimeStop    REG_QWORD    ${stop}\r\n\r\n`

  it('sabe si un programa usa la cámara o el micrófono, sin contar a Astra', () => {
    expect(deviceInUse(block('C:#zoom.exe', '0x1dc1', '0x1dc2'))).toBe(false)
    expect(deviceInUse(block('C:#a.exe', '0x1dc1', '0x1dc2') + block('C:#zoom.exe', '0x1dc1', '0x0'))).toBe(true)
    expect(deviceInUse(block('C:#Astra#astra.exe', '0x1dc1', '0x0'))).toBe(false)
    expect(deviceInUse('')).toBe(false)
  })
})

describe('ajustes', () => {
  it('el «desactivado» de fábrica de antes no cuenta como una elección', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ checkUpdates: true, autoUpdate: true })
    expect(sanitizeSettings({ checkUpdates: false })).toMatchObject({ checkUpdates: true, autoUpdate: true })
    expect(sanitizeSettings({ checkUpdates: false, autoUpdate: true })).toMatchObject({ checkUpdates: false, autoUpdate: true })
    expect(sanitizeSettings({ checkUpdates: true, autoUpdate: false })).toMatchObject({ checkUpdates: true, autoUpdate: false })
  })
})
