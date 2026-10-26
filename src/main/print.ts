import { BrowserWindow, session } from 'electron'
import { randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { PrintOptions } from '@shared/types'

const PARTITION = 'astra-impresion'
let sessionReady = false

/**
 * Sesión aislada para convertir HTML en PDF: sin JavaScript, sin red y sin permisos.
 * Solo se permiten el propio archivo temporal y recursos incrustados (data:, blob:).
 */
function printSession() {
  const s = session.fromPartition(PARTITION)
  if (!sessionReady) {
    s.webRequest.onBeforeRequest((details, callback) => {
      const ok = /^(file|data|blob):/i.test(details.url)
      callback({ cancel: !ok })
    })
    s.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
    sessionReady = true
  }
  return s
}

/**
 * Convierte un documento HTML autocontenido en PDF con el mismo motor que pinta la interfaz,
 * así el PDF exportado coincide con lo que se ve en pantalla. Las páginas se definen con
 * `@page` en el CSS del HTML (preferCSSPageSize).
 */
async function loadInHiddenWindow(html: string) {
  if (typeof html !== 'string' || html.length === 0) throw new Error('HTML vacío')
  if (html.length > 200 * 1024 * 1024) throw new Error('El documento es demasiado grande')
  const tmp = path.join(os.tmpdir(), `astra-print-${randomBytes(6).toString('hex')}.html`)
  await fs.writeFile(tmp, html, 'utf8')
  const win = new BrowserWindow({
    show: false,
    webPreferences: { session: printSession(), javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  await win.loadURL(pathToFileURL(tmp).toString())
  return {
    win,
    dispose: async () => {
      if (!win.isDestroyed()) win.destroy()
      await fs.rm(tmp, { force: true }).catch(() => undefined)
    }
  }
}

/** Abre el diálogo de impresión del sistema con el documento. Resuelve al cerrar el diálogo. */
export async function printHtml(html: string, options: PrintOptions = {}): Promise<void> {
  const { win, dispose } = await loadInHiddenWindow(html)
  try {
    await new Promise<void>((resolve, reject) => {
      win.webContents.print(
        {
          silent: false,
          printBackground: true,
          landscape: options.landscape ?? false,
          margins: { marginType: 'none' }
        },
        (success, reason) => (success || reason === 'cancelled' ? resolve() : reject(new Error(reason)))
      )
    })
  } finally {
    await dispose()
  }
}

export async function printHtmlToPdf(html: string, options: PrintOptions = {}): Promise<Uint8Array> {
  if (typeof html !== 'string' || html.length === 0) throw new Error('HTML vacío')
  if (html.length > 200 * 1024 * 1024) throw new Error('El documento es demasiado grande para exportarlo')
  const tmp = path.join(os.tmpdir(), `astra-print-${randomBytes(6).toString('hex')}.html`)
  await fs.writeFile(tmp, html, 'utf8')
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      session: printSession(),
      javascript: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      offscreen: false
    }
  })
  try {
    await win.loadURL(pathToFileURL(tmp).toString())
    const pdf = await win.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: options.preferCSSPageSize ?? true,
      landscape: options.landscape ?? false,
      pageSize: options.pageSize ?? 'A4',
      // Márgenes a cero: los define el CSS de cada documento con @page.
      margins: options.margins ?? { top: 0, bottom: 0, left: 0, right: 0 },
      displayHeaderFooter: false,
      generateTaggedPDF: true,
      generateDocumentOutline: true
    })
    return new Uint8Array(pdf)
  } finally {
    win.destroy()
    await fs.rm(tmp, { force: true }).catch(() => undefined)
  }
}
