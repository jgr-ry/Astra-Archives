import type { MainContext } from '../ipc'

/**
 * Operaciones del proceso principal propias del módulo «sheets».
 * Registra aquí canales con el prefijo 'mod:sheets:' (ipcMain.handle). La interfaz los llama con
 * window.astra.invoke('mod:sheets:<operación>', ...args). Valida todos los argumentos: llegan de la interfaz.
 */
export function register(_ctx: MainContext) {
  // Sin operaciones propias por ahora.
}
