import { useSyncExternalStore } from 'react'

/**
 * Barra lateral visible u oculta. Es una preferencia de esta ventana (se recuerda en el navegador
 * interno); si el almacenamiento no está disponible, simplemente empieza visible.
 */
const KEY = 'astra.sidebarHidden'
const listeners = new Set<() => void>()

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

let hidden = read()

export function setSidebarHidden(value: boolean) {
  hidden = value
  try {
    localStorage.setItem(KEY, value ? '1' : '0')
  } catch {
    // Sin almacenamiento: dura hasta cerrar la aplicación.
  }
  for (const l of listeners) l()
}

export function useSidebarHidden(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => hidden
  )
}
