/** Tamaño y posición de la ventana principal, para abrirla como se dejó. */
export interface WindowState {
  width: number
  height: number
  x?: number
  y?: number
  maximized: boolean
}

export interface Area {
  x: number
  y: number
  width: number
  height: number
}

export const DEFAULT_WINDOW: WindowState = { width: 1360, height: 860, maximized: false }
export const MIN_WINDOW = { width: 900, height: 600 }

const int = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : undefined)

/**
 * Valida lo leído del disco. La posición solo se conserva si la ventana sigue viéndose en alguna
 * pantalla (al desconectar un monitor podría quedar fuera de la vista).
 */
export function sanitizeWindowState(raw: unknown, screens: Area[] = []): WindowState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const width = Math.min(Math.max(int(r['width']) ?? DEFAULT_WINDOW.width, MIN_WINDOW.width), 10000)
  const height = Math.min(Math.max(int(r['height']) ?? DEFAULT_WINDOW.height, MIN_WINDOW.height), 10000)
  const out: WindowState = { width, height, maximized: r['maximized'] === true }
  const x = int(r['x'])
  const y = int(r['y'])
  if (x !== undefined && y !== undefined) {
    // Al menos 100 × 50 px de la barra de título deben quedar dentro de una pantalla.
    const visible = screens.some(
      (s) => x + width - 100 >= s.x && x + 100 <= s.x + s.width && y >= s.y - 10 && y + 50 <= s.y + s.height
    )
    if (visible) {
      out.x = x
      out.y = y
    }
  }
  return out
}
