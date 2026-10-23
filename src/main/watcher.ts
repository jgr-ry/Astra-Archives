import { watch, type FSWatcher } from 'node:fs'
import path from 'node:path'
import type { FileStamp } from '@shared/types'
import { sameStamp, stampOf } from '@core/files/atomic'

interface Watched {
  watcher: FSWatcher
  stamp: FileStamp
  timer?: NodeJS.Timeout
}

/**
 * Vigila los archivos abiertos y avisa cuando otra aplicación los modifica o los borra.
 * Se vigila la CARPETA y no el archivo, porque muchos programas (y nuestro propio
 * guardado atómico) reemplazan el archivo renombrando, y eso rompe la vigilancia directa.
 */
export class FileWatcher {
  private readonly watched = new Map<string, Watched>()

  constructor(private readonly onChange: (event: { path: string; deleted: boolean }) => void) {}

  watch(filePath: string, stamp: FileStamp) {
    const key = path.resolve(filePath)
    const existing = this.watched.get(key)
    if (existing) {
      existing.stamp = stamp
      return
    }
    const base = path.basename(key)
    let watcher: FSWatcher
    try {
      watcher = watch(path.dirname(key), { persistent: false }, (_event, name) => {
        if (name && name.toString().toLowerCase() !== base.toLowerCase()) return
        this.schedule(key)
      })
    } catch (err) {
      console.warn('[astra] no se puede vigilar', key, err)
      return
    }
    watcher.on('error', () => this.unwatch(key))
    this.watched.set(key, { watcher, stamp })
  }

  /** Nuestro propio guardado actualiza la huella para no avisarnos a nosotros mismos. */
  acknowledge(filePath: string, stamp: FileStamp) {
    const w = this.watched.get(path.resolve(filePath))
    if (w) w.stamp = stamp
  }

  unwatch(filePath: string) {
    const key = path.resolve(filePath)
    const w = this.watched.get(key)
    if (!w) return
    clearTimeout(w.timer)
    w.watcher.close()
    this.watched.delete(key)
  }

  dispose() {
    for (const key of [...this.watched.keys()]) this.unwatch(key)
  }

  private schedule(key: string) {
    const w = this.watched.get(key)
    if (!w) return
    clearTimeout(w.timer)
    // Los programas guardan en varias escrituras: se espera a que el archivo se asiente.
    w.timer = setTimeout(async () => {
      const current = this.watched.get(key)
      if (!current) return
      try {
        const stamp = await stampOf(key)
        if (sameStamp(stamp, current.stamp)) return
        current.stamp = stamp
        this.onChange({ path: key, deleted: false })
      } catch {
        this.onChange({ path: key, deleted: true })
      }
    }, 400)
  }
}
