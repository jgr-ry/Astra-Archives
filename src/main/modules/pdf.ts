import type { MainContext } from '../ipc'

/**
 * Operaciones del proceso principal propias del módulo «pdf».
 * Registra aquí canales con el prefijo 'mod:pdf:' (ipcMain.handle). La interfaz los llama con
 * window.astra.invoke('mod:pdf:<operación>', ...args). Valida todos los argumentos: llegan de la interfaz.
 */
export function register(_ctx: MainContext) {
  // Sin operaciones propias por ahora.
}
