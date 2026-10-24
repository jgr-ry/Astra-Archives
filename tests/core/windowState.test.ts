import { describe, expect, it } from 'vitest'
import { DEFAULT_WINDOW, sanitizeWindowState } from '@core/windowState'

const screen = { x: 0, y: 0, width: 1920, height: 1040 }

describe('estado de la ventana', () => {
  it('sin datos usa el tamaño por defecto', () => {
    expect(sanitizeWindowState(undefined)).toEqual(DEFAULT_WINDOW)
    expect(sanitizeWindowState('basura')).toEqual(DEFAULT_WINDOW)
  })

  it('respeta el tamaño mínimo y conserva la posición si se ve en una pantalla', () => {
    expect(sanitizeWindowState({ width: 300, height: 200, x: 10, y: 20, maximized: true }, [screen])).toEqual({
      width: 900,
      height: 600,
      x: 10,
      y: 20,
      maximized: true
    })
  })

  it('descarta la posición si la ventana quedaría fuera de todas las pantallas', () => {
    const s = sanitizeWindowState({ width: 1200, height: 800, x: 4000, y: 100 }, [screen])
    expect(s.x).toBeUndefined()
    expect(s.y).toBeUndefined()
    expect(s.width).toBe(1200)
    // En un segundo monitor a la derecha sí se ve.
    const two = sanitizeWindowState({ width: 1200, height: 800, x: 4000, y: 100 }, [screen, { x: 1920, y: 0, width: 2560, height: 1400 }])
    expect(two.x).toBe(4000)
  })
})
