import type { MainContext } from '../ipc'

/**
 * Operaciones del proceso principal propias del módulo «slides».
 * Registra aquí canales con el prefijo 'mod:slides:' (ipcMain.handle). La interfaz los llama con
 * window.astra.invoke('mod:slides:<operación>', ...args). Valida todos los argumentos: llegan de la interfaz.
 */
export function register(_ctx: MainContext) {
  // Sin operaciones propias por ahora.
}
