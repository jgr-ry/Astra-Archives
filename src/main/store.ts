import { promises as fs } from 'node:fs'
import { atomicWrite } from '@core/files/atomic'

/**
 * Estado persistente en JSON (biblioteca, ajustes). Lee con reparación y escribe
 * de forma atómica y serializada: dos cambios seguidos nunca se pisan entre sí.
 */
export class JsonStore<T> {
  private value: T
  private queue: Promise<unknown> = Promise.resolve()

  private constructor(
    private readonly file: string,
    initial: T
  ) {
    this.value = initial
  }

  static async load<T>(file: string, sanitize: (raw: unknown) => T): Promise<JsonStore<T>> {
    let raw: unknown = undefined
    try {
      raw = JSON.parse(await fs.readFile(file, 'utf8'))
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code !== 'ENOENT') {
        // Archivo dañado: se conserva aparte para diagnóstico y se empieza limpio.
        await fs.rename(file, `${file}.dañado-${Date.now()}`).catch(() => undefined)
        console.warn(`[astra] ${file} no se pudo leer y se ha reiniciado`, err)
      }
    }
    return new JsonStore(file, sanitize(raw))
  }

  get(): T {
    return this.value
  }

  async update(fn: (current: T) => T): Promise<T> {
    this.value = fn(this.value)
    const snapshot = JSON.stringify(this.value, null, 2)
    const write = this.queue.then(() => atomicWrite(this.file, snapshot))
    this.queue = write.catch((err) => console.error(`[astra] no se pudo guardar ${this.file}`, err))
    await write
    return this.value
  }
}
