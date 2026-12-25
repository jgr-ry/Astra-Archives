import { app, net, powerMonitor } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, rmSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { IPC } from '@shared/api'
import type { UpdateInfo, UpdateProgress } from '@shared/types'
import { QUIET_SECONDS, RELEASES_REPO, deviceInUse, installerName, staleFiles, updateFrom, type Update } from '@core/updates'
import type { MainContext } from './ipc'
import { log } from './log'

/**
 * Actualizaciones, como las de Astra. Es la ÚNICA función de la aplicación que usa Internet.
 *
 * Pregunta a GitHub cuál es la última versión publicada en el repositorio de la aplicación, descarga su
 * instalador de fondo, comprueba su tamaño y su SHA-256 y lo instala en el primer momento tranquilo o
 * cuando el usuario lo pide. La aplicación se cierra, el instalador la vuelve a abrir en la versión
 * nueva y aparecen los archivos que estaban abiertos. Nunca con cambios sin guardar.
 */

const API = `https://api.github.com/repos/${RELEASES_REPO}/releases/latest`
const FIRST_LOOK = 45_000
const EVERY = 6 * 3600_000
const run = promisify(execFile)

const MESSAGES: Record<string, string> = {
  network: 'No se ha podido conectar. Comprueba tu conexión a Internet.',
  server: 'GitHub no responde bien ahora mismo. Inténtalo más tarde.',
  noRelease: 'Todavía no hay versiones publicadas.',
  noBuild: 'La última versión aún no tiene instalador. Vuelve a mirar en un rato.',
  corrupt: 'La descarga llegó dañada y no se ha instalado. Tu versión sigue intacta.',
  disk: 'No hay espacio o permiso para guardar la descarga.',
  install: 'No se ha podido abrir el instalador. Tu versión sigue intacta.',
  noUpdate: 'Ya no hay ninguna actualización pendiente.',
  busy: 'Ya se está instalando una actualización.',
  unsaved: 'Tienes cambios sin guardar. Guárdalos y vuelve a intentarlo.',
  unsupported: 'Esta copia no se puede actualizar sola. Descarga la versión nueva desde GitHub.'
}
const codeOf = (err: unknown) => (err instanceof Error && err.message in MESSAGES ? err.message : 'server')
export const updateMessage = (err: unknown) => MESSAGES[codeOf(err)]!

/** Lo que hay que recordar mientras el instalador trabaja. */
interface Handover {
  version: string
  files: string[]
}

const data = (name: string) => path.join(app.getPath('userData'), name)
const folder = () => data('actualizaciones')
const triedNote = () => data('actualizacion-intentada.txt')
const handoverNote = () => data('actualizacion-en-curso.json')

/** Solo la copia instalada se actualiza sola (su desinstalador está al lado). */
function installed(): boolean {
  return process.platform === 'win32' && app.isPackaged && existsSync(path.join(path.dirname(process.execPath), 'Uninstall Astra Archives.exe'))
}

let updatedTo: string | null = null

/** Al arrancar: archivos que estaban abiertos antes de actualizarse. La nota se lee una sola vez. */
export function filesAfterUpdate(): string[] {
  try {
    const h = JSON.parse(readFileSync(handoverNote(), 'utf8')) as Partial<Handover>
    rmSync(handoverNote(), { force: true })
    if (h.version === app.getVersion()) updatedTo = h.version
    return (Array.isArray(h.files) ? h.files : []).filter((f) => typeof f === 'string' && path.isAbsolute(f) && existsSync(f))
  } catch {
    return []
  }
}

/** Versión a la que se acaba de actualizar; se cuenta una vez. */
export function takeUpdatedTo(): string | null {
  const v = updatedTo
  updatedTo = null
  return v
}

async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** El archivo del disco es el que tiene GitHub. */
export async function stillGood(update: Update, file: string): Promise<boolean> {
  try {
    return (await fs.stat(file)).size === update.asset.size && (await sha256(file)) === update.asset.sha256
  } catch {
    return false
  }
}

/** Escribe la descarga y solo la da por buena si es exactamente la que anuncia GitHub. */
export async function saveInstaller(
  update: Update,
  dir: string,
  chunks: AsyncIterable<Uint8Array>,
  progress: (done: number, total: number) => void = () => undefined
): Promise<string> {
  const part = path.join(dir, 'descarga.part')
  const file = path.join(dir, installerName(update.version))
  const { size } = update.asset
  try {
    await fs.mkdir(dir, { recursive: true })
    const out = await fs.open(part, 'w').catch(() => Promise.reject(new Error('disk')))
    const hash = createHash('sha256')
    let done = 0
    try {
      const it = chunks[Symbol.asyncIterator]()
      for (;;) {
        const next = await it.next().catch(() => Promise.reject(new Error('network')))
        if (next.done) break
        done += next.value.length
        if (done > size) throw new Error('corrupt')
        hash.update(next.value)
        await out.writeFile(next.value).catch(() => Promise.reject(new Error('disk')))
        progress(done, size)
      }
      await out.sync()
    } finally {
      await out.close()
    }
    if (done !== size || hash.digest('hex') !== update.asset.sha256) throw new Error('corrupt')
    await fs.rm(file, { force: true })
    await fs.rename(part, file)
    return file
  } catch (err) {
    await fs.rm(part, { force: true }).catch(() => undefined)
    throw err instanceof Error && err.message in MESSAGES ? err : new Error('disk')
  }
}

/** Un programa a pantalla completa (juego, película, presentación) o no poder saberlo cuentan como «sí». */
async function fullscreenElsewhere(): Promise<boolean> {
  const script =
    "$t = Add-Type -PassThru -Name U -Namespace A -MemberDefinition '[DllImport(\"shell32.dll\")] public static extern int SHQueryUserNotificationState(out int s);'; $s = 0; [void]$t::SHQueryUserNotificationState([ref]$s); $s"
  const ps = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  try {
    const { stdout } = await run(ps, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 20_000 })
    const state = Number(stdout.trim())
    // 2: pantalla completa, 3: juego en Direct3D, 4: modo presentación.
    return !Number.isInteger(state) || state < 1 || [2, 3, 4].includes(state)
  } catch {
    return true
  }
}

async function cameraOrMic(): Promise<boolean> {
  const store = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore'
  const reg = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'reg.exe')
  const looks = await Promise.all(
    ['webcam', 'microphone'].map((d) =>
      run(reg, ['query', `${store}\\${d}`, '/s'], { windowsHide: true, timeout: 10_000, maxBuffer: 8 << 20 }).then(
        (r) => deviceInUse(r.stdout),
        () => false
      )
    )
  )
  return looks.includes(true)
}

export class Updater {
  private found: Update | null = null
  /** Descargada y comprobada, a la espera de un momento tranquilo. */
  private ready: { update: Update; file: string } | null = null
  private downloading: Promise<string> | null = null
  private installing = false
  private lastLook = 0
  private told: string | null = null
  private timer: NodeJS.Timeout | undefined

  constructor(private readonly ctx: MainContext) {}

  private send(channel: string, payload: unknown) {
    this.ctx.window()?.webContents.send(channel, payload)
  }

  private async look(): Promise<Update | null> {
    const current = app.getVersion()
    const res = await net
      .fetch(API, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': `AstraArchives/${current}` } })
      .catch(() => Promise.reject(new Error('network')))
    if (res.status === 404) throw new Error('noRelease')
    if (!res.ok) throw new Error('server')
    const release: unknown = await res.json().catch(() => Promise.reject(new Error('server')))
    this.found = updateFrom(release, current)
    return this.found
  }

  /** Ajustes › «Buscar ahora». */
  async check(): Promise<UpdateInfo> {
    const current = app.getVersion()
    try {
      const found = await this.look()
      if (!found) return { status: 'current', current }
      return { status: 'available', current, latest: found.version, notes: found.notes, installable: installed() }
    } catch (err) {
      log('warn', 'actualizaciones', 'No se pudo comprobar si hay actualizaciones', err)
      return { status: 'error', current, message: updateMessage(err) }
    }
  }

  /** El instalador de `update`: el que ya estaba descargado o uno nuevo. Una sola descarga a la vez. */
  private async installerOf(update: Update, progress?: (done: number, total: number) => void): Promise<string> {
    if (this.downloading) await this.downloading.catch(() => undefined)
    const kept = path.join(folder(), installerName(update.version))
    if (await stillGood(update, kept)) return kept
    this.downloading = (async () => {
      const res = await net
        .fetch(update.asset.url, { headers: { 'User-Agent': `AstraArchives/${app.getVersion()}` } })
        .catch(() => Promise.reject(new Error('network')))
      if (!res.ok || !res.body) throw new Error('server')
      return saveInstaller(update, folder(), res.body as unknown as AsyncIterable<Uint8Array>, progress)
    })()
    try {
      return await this.downloading
    } finally {
      this.downloading = null
    }
  }

  /** Ajustes › «Instalar ahora». Si sale bien, la aplicación se cierra; si no, lanza el motivo. */
  async install(): Promise<void> {
    if (!installed()) throw new Error('unsupported')
    if (this.installing) throw new Error('busy')
    if (this.ctx.unsaved) throw new Error('unsaved')
    const update = this.found
    if (!update) throw new Error('noUpdate')
    this.installing = true
    try {
      let told = 0
      const file = await this.installerOf(update, (done, total) => {
        if (done < total && Date.now() - told < 120) return
        told = Date.now()
        this.send(IPC.updateProgress, { kind: 'downloading', done, total } satisfies UpdateProgress)
      })
      await this.handOver(update, file)
    } finally {
      this.installing = false
    }
  }

  /** Comprueba el instalador una vez más, lo arranca y cierra la aplicación. */
  private async handOver(update: Update, file: string): Promise<void> {
    this.send(IPC.updateProgress, { kind: 'installing' } satisfies UpdateProgress)
    if (!(await stillGood(update, file))) throw new Error('corrupt')
    // La descarga tarda: puede que mientras tanto se haya escrito algo.
    if (this.ctx.unsaved) throw new Error('unsaved')
    const note: Handover = { version: update.version, files: this.ctx.openFiles }
    await fs.writeFile(handoverNote(), JSON.stringify(note)).catch(() => undefined)
    // En silencio, encima de esta copia, y vuelve a abrir la aplicación.
    const child = spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore', cwd: app.getPath('temp') })
    try {
      await new Promise<void>((resolve, reject) => {
        child.once('spawn', resolve)
        child.once('error', reject)
      })
    } catch (err) {
      log('error', 'actualizaciones', 'No se pudo abrir el instalador', err)
      await fs.rm(handoverNote(), { force: true })
      throw new Error('install')
    }
    child.unref()
    log('info', 'actualizaciones', `Actualizando a ${update.version}`)
    this.ctx.allowClose = true
    app.quit()
  }

  /** Nadie usa el equipo y aquí no hay nada a medias. Lo barato, primero. */
  private async quietMoment(): Promise<boolean> {
    const calm = () => !this.ctx.unsaved && !this.ctx.updateHold && powerMonitor.getSystemIdleTime() >= QUIET_SECONDS
    if (!calm() || this.ctx.window()?.isFullScreen()) return false
    if ((await cameraOrMic()) || (await fullscreenElsewhere())) return false
    // Las dos preguntas tardan un instante: puede que alguien haya vuelto.
    return calm()
  }

  /**
   * Si el usuario quiere (Ajustes, activado por defecto): una mirada poco después de arrancar y cada 6
   * horas. Una versión nueva se anuncia una vez y, con «Instalar solas», se descarga y se instala en el
   * primer momento tranquilo.
   */
  start(): void {
    void this.sweep()
    const next = (ms: number) => {
      this.timer = setTimeout(() => {
        void this.tick()
          .catch((err) => log('warn', 'actualizaciones', 'La búsqueda automática falló', err))
          // Siestas cortas: manda el reloj, así cuenta el tiempo suspendido.
          .finally(() => next(this.ready ? 60_000 : 600_000))
      }, ms)
    }
    next(FIRST_LOOK)
  }

  stop(): void {
    clearTimeout(this.timer)
  }

  private async tick(): Promise<void> {
    if (this.installing) return
    const s = this.ctx.settings.get()
    const auto = s.checkUpdates && s.autoUpdate && installed()
    if (auto && this.ready && (await this.quietMoment())) {
      const { update, file } = this.ready
      this.ready = null
      this.installing = true
      try {
        // Si la versión sigue ofreciéndose después, es que no se instaló: repetirlo cerraría la aplicación
        // una y otra vez. Sin poder dejar la nota, no se intenta.
        await fs.writeFile(triedNote(), update.version)
        await this.handOver(update, file)
      } finally {
        this.installing = false
      }
      return
    }
    if (!s.checkUpdates || Date.now() - this.lastLook < EVERY) return
    try {
      const found = await this.look()
      if (found) await this.offer(found, auto)
      this.lastLook = Date.now()
    } catch (err) {
      // Sin conexión todavía: se vuelve a mirar en la siguiente siesta, no dentro de seis horas.
      if (codeOf(err) !== 'network') this.lastLook = Date.now()
    }
  }

  private async offer(update: Update, auto: boolean): Promise<void> {
    const tried = await fs.readFile(triedNote(), 'utf8').catch(() => '')
    const alone = auto && tried !== update.version
    if (this.told !== update.version) {
      this.told = update.version
      this.send(IPC.updateAvailable, { version: update.version, auto: alone, installable: installed() })
    }
    if (alone && this.ready?.update.version !== update.version) {
      this.ready = { update, file: await this.installerOf(update) }
      log('info', 'actualizaciones', `${update.version} descargada; se instalará cuando nadie use el equipo`)
    }
  }

  private async sweep(): Promise<void> {
    const names = await fs.readdir(folder()).catch(() => [])
    for (const n of staleFiles(names, app.getVersion())) await fs.rm(path.join(folder(), n), { force: true }).catch(() => undefined)
  }
}
