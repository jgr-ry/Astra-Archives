/**
 * Coincidencia difusa sencilla: las letras de la consulta deben aparecer en orden.
 * Puntúa más los aciertos al inicio de palabra y los consecutivos. Ignora acentos.
 */
export interface Match {
  score: number
  /** Índices de los caracteres coincidentes, para resaltarlos. */
  indices: number[]
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function fuzzyMatch(query: string, text: string): Match | null {
  const q = fold(query.trim())
  if (!q) return { score: 0, indices: [] }
  const t = fold(text)
  const direct = t.indexOf(q)
  if (direct >= 0) {
    const atWord = direct === 0 || /[\s._\-()]/.test(t[direct - 1]!)
    return {
      score: 1000 - direct + (atWord ? 200 : 0) - t.length * 0.1,
      indices: Array.from({ length: q.length }, (_, i) => direct + i)
    }
  }
  const indices: number[] = []
  let score = 0
  let ti = 0
  for (const ch of q) {
    if (ch === ' ') continue
    const found = t.indexOf(ch, ti)
    if (found < 0) return null
    if (found === 0 || /[\s._\-()]/.test(t[found - 1]!)) score += 12
    if (indices.length && found === indices[indices.length - 1]! + 1) score += 8
    score -= found - ti
    indices.push(found)
    ti = found + 1
  }
  return { score, indices }
}
