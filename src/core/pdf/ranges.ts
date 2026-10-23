/**
 * Intervalos de páginas escritos por el usuario: «1-3, 5, 8-» (1-based, «8-» = hasta el final,
 * «-3» = desde el principio). Devuelve índices 0-based o un mensaje de error en español.
 */

export type RangeResult = { ok: true; groups: number[][] } | { ok: false; error: string }

/** Cada parte separada por comas o punto y coma es un grupo (un archivo al dividir). */
export function parseRanges(input: string, total: number): RangeResult {
  const text = input.trim()
  if (!text) return { ok: false, error: 'Escribe al menos una página o un intervalo, por ejemplo «1-3, 5».' }
  const groups: number[][] = []
  for (const raw of text.split(/[;,]/)) {
    const part = raw.trim()
    if (!part) continue
    const m = part.match(/^(\d*)\s*(?:[-–]\s*(\d*))?$/)
    if (!m || (m[1] === '' && m[2] === undefined)) return { ok: false, error: `«${part}» no es una página ni un intervalo válido.` }
    const isRange = part.includes('-') || part.includes('–')
    const from = m[1] === '' ? 1 : Number(m[1])
    const to = isRange ? (m[2] === '' || m[2] === undefined ? total : Number(m[2])) : from
    if (from < 1 || to < 1) return { ok: false, error: 'Las páginas empiezan en 1.' }
    if (from > total || to > total)
      return { ok: false, error: `El documento tiene ${total} ${total === 1 ? 'página' : 'páginas'}; «${part}» se sale.` }
    if (from > to) return { ok: false, error: `En «${part}» el principio es mayor que el final.` }
    const g: number[] = []
    for (let i = from; i <= to; i++) g.push(i - 1)
    groups.push(g)
  }
  if (!groups.length) return { ok: false, error: 'Escribe al menos una página o un intervalo, por ejemplo «1-3, 5».' }
  return { ok: true, groups }
}

/** Todas las páginas de los grupos, sin repetir y en el orden en que aparecen. */
export function flattenRanges(groups: number[][]): number[] {
  const seen = new Set<number>()
  const out: number[] = []
  for (const g of groups)
    for (const i of g)
      if (!seen.has(i)) {
        seen.add(i)
        out.push(i)
      }
  return out
}

/** Divide en bloques de `n` páginas: 10 páginas cada 3 → [0,1,2] [3,4,5] [6,7,8] [9]. */
export function chunks(total: number, n: number): number[][] {
  const size = Math.max(1, Math.floor(n))
  const out: number[][] = []
  for (let i = 0; i < total; i += size) out.push(Array.from({ length: Math.min(size, total - i) }, (_, k) => i + k))
  return out
}

/** «1-3», «5» o «1-2, 4» para nombrar archivos y describir grupos. */
export function describePages(indices: number[]): string {
  const sorted = [...indices].sort((a, b) => a - b)
  const parts: string[] = []
  let start = -1
  let prev = -2
  for (const i of [...sorted, Infinity]) {
    if (i === prev + 1) {
      prev = i
      continue
    }
    if (start >= 0) parts.push(start === prev ? `${start + 1}` : `${start + 1}-${prev + 1}`)
    start = i
    prev = i
  }
  return parts.join(', ')
}
