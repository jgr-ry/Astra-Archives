import { colToName, nameToCol, type Rect } from '@core/sheets/address'
import { FUNCTION_NAMES } from '@core/sheets/formula/names'

/** Ayudas para editar fórmulas en español: referencias coloreadas, autocompletar, F4. */

export const REF_COLORS = ['#1a73e8', '#d93025', '#188038', '#9334e6', '#e37400', '#007b83', '#c5221f', '#3c4043']

const REF_RE = /(?:(?:'((?:[^']|'')+)'|([A-Za-zÀ-ÿ_][\w.À-ÿ]*))!)?(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?::(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7}))?(?![\w(])/g

export interface TextRef {
  start: number
  end: number
  sheet?: string
  rect: Rect
}

/** Referencias A1 que aparecen en el texto de una fórmula (fuera de las cadenas). */
export function findRefs(text: string): TextRef[] {
  if (!text.startsWith('=')) return []
  const out: TextRef[] = []
  // Quitar cadenas entre comillas para no colorear texto literal.
  const masked = text.replace(/"[^"]*"?/g, (m) => ' '.repeat(m.length))
  for (const m of masked.matchAll(REF_RE)) {
    const idx = m.index!
    const prev = masked[idx - 1]
    if (prev && /[\w.À-ÿ]/.test(prev)) continue
    const c1 = nameToCol(m[4]!)
    const r1 = Number(m[6]) - 1
    const c2 = m[8] ? nameToCol(m[8]) : c1
    const r2 = m[10] ? Number(m[10]) - 1 : r1
    if (c1 < 0 || c2 < 0 || r1 < 0 || r2 < 0) continue
    out.push({
      start: idx,
      end: idx + m[0].length,
      sheet: m[1]?.replace(/''/g, "'") ?? m[2],
      rect: { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) }
    })
  }
  return out
}

/** ¿Se puede insertar una referencia en la posición del cursor (tras «=», «(», «;», un operador…)? */
export function canPickRef(text: string, caret: number): boolean {
  if (!text.startsWith('=')) return false
  const before = text.slice(0, caret).replace(/\s+$/, '')
  if (!before.length) return false
  const last = before[before.length - 1]!
  if ('=(;,+-*/^&<>:'.includes(last)) return true
  // Justo después de una referencia que se acaba de insertar: se sustituye.
  return false
}

export function refText(rect: Rect, sheet?: string, currentSheet?: string): string {
  const a = `${colToName(rect.c1)}${rect.r1 + 1}`
  const b = `${colToName(rect.c2)}${rect.r2 + 1}`
  const body = rect.r1 === rect.r2 && rect.c1 === rect.c2 ? a : `${a}:${b}`
  if (!sheet || sheet === currentSheet) return body
  const q = /^[A-Za-zÀ-ÿ_][\w.À-ÿ]*$/.test(sheet) ? sheet : `'${sheet.replace(/'/g, "''")}'`
  return `${q}!${body}`
}

/** F4: alterna $A$1 → A$1 → $A1 → A1 en la referencia del cursor. */
export function toggleAbsolute(text: string, caret: number): { text: string; caret: number } | null {
  const refs = findRefs(text)
  const ref = refs.find((r) => caret >= r.start && caret <= r.end)
  if (!ref) return null
  const part = text.slice(ref.start, ref.end)
  const toggled = part.replace(/(\$?)([A-Za-z]{1,3})(\$?)(\d+)/g, (_m, a: string, col: string, b: string, row: string) => {
    const state = (a ? 2 : 0) + (b ? 1 : 0)
    const next = state === 0 ? 3 : state === 3 ? 1 : state === 1 ? 2 : 0
    return `${next & 2 ? '$' : ''}${col}${next & 1 ? '$' : ''}${row}`
  })
  const out = text.slice(0, ref.start) + toggled + text.slice(ref.end)
  return { text: out, caret: ref.start + toggled.length }
}

const ES_NAMES = [...new Set(FUNCTION_NAMES.map((f) => f.es))].sort((a, b) => a.localeCompare(b, 'es'))

/** Nombre de función que se está escribiendo justo antes del cursor. */
export function typingFunction(text: string, caret: number): { start: number; prefix: string } | null {
  if (!text.startsWith('=')) return null
  const before = text.slice(0, caret)
  const masked = before.replace(/"[^"]*"?/g, (m) => ' '.repeat(m.length))
  const m = /([A-Za-zÁÉÍÓÚÜÑáéíóúüñ][A-Za-z0-9.ÁÉÍÓÚÜÑáéíóúüñ]*)$/.exec(masked)
  if (!m) return null
  const start = caret - m[1]!.length
  const prev = masked[start - 1]
  if (prev !== undefined && !'=(;,+-*/^&<>: '.includes(prev)) return null
  return { start, prefix: m[1]!.toUpperCase() }
}

export function suggestFunctions(prefix: string, limit = 8): string[] {
  if (!prefix) return []
  const starts = ES_NAMES.filter((n) => n.startsWith(prefix))
  const contains = prefix.length >= 2 ? ES_NAMES.filter((n) => !n.startsWith(prefix) && n.includes(prefix)) : []
  return [...starts, ...contains].slice(0, limit)
}

/** Función en cuyos paréntesis está el cursor y número de argumento (0-based). */
export function currentCall(text: string, caret: number): { name: string; arg: number } | null {
  if (!text.startsWith('=')) return null
  const before = text.slice(0, caret).replace(/"[^"]*"?/g, (m) => ' '.repeat(m.length))
  let depth = 0
  let arg = 0
  for (let i = before.length - 1; i >= 0; i--) {
    const ch = before[i]!
    if (ch === ')') depth++
    else if (ch === '(') {
      if (depth === 0) {
        const m = /([A-Za-zÁÉÍÓÚÜÑáéíóúüñ][A-Za-z0-9.ÁÉÍÓÚÜÑáéíóúüñ]*)$/.exec(before.slice(0, i))
        return m ? { name: m[1]!.toUpperCase(), arg } : null
      }
      depth--
    } else if (ch === ';' && depth === 0) arg++
  }
  return null
}
