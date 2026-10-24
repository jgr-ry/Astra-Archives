import { CHART_COLORS, chartData } from '@core/sheets/charts'
import type { Chart, Sheet, Workbook } from '@core/sheets/model'

/**
 * Dibujo de gráficos en SVG (el mismo para la hoja, la exportación a PDF y la impresión).
 */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const nf = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2, useGrouping: 'always' })
const fmt = (n: number) => {
  const a = Math.abs(n)
  if (a >= 1e9) return `${nf.format(n / 1e9)} mil M`
  if (a >= 1e6) return `${nf.format(n / 1e6)} M`
  return nf.format(n)
}

function niceScale(min: number, max: number, ticks = 5): { lo: number; hi: number; step: number } {
  if (min === max) {
    if (min === 0) return { lo: 0, hi: 1, step: 0.2 }
    min = Math.min(0, min)
    max = Math.max(0, max)
  }
  const span = max - min
  const raw = span / ticks
  const mag = 10 ** Math.floor(Math.log10(raw))
  const norm = raw / mag
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag
  return { lo: Math.floor(min / step) * step, hi: Math.ceil(max / step) * step, step }
}

function truncate(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
}

export function chartSvg(wb: Workbook, sheet: Sheet, chart: Chart, w: number, h: number): string {
  const data = chartData(wb, chart, sheet)
  const font = 'font-family="Calibri, Carlito, \'Segoe UI\', Arial, sans-serif"'
  const parts: string[] = []
  parts.push(`<rect x="0" y="0" width="${w}" height="${h}" fill="#ffffff" stroke="#d9d9d9"/>`)
  let top = 10
  if (chart.title) {
    parts.push(`<text x="${w / 2}" y="${top + 16}" text-anchor="middle" font-size="15" fill="#404040" ${font}>${esc(truncate(chart.title, 60))}</text>`)
    top += 28
  }
  const color = (i: number) => data.series[i]?.color ?? CHART_COLORS[i % CHART_COLORS.length]!
  const isPie = chart.type === 'pie'
  const legendItems = isPie ? data.categories.map((c, i) => ({ name: c, color: CHART_COLORS[i % CHART_COLORS.length]! })) : data.series.map((s, i) => ({ name: s.name, color: color(i) }))
  let left = 12
  let right = w - 12
  let bottom = h - 10
  const legend = chart.legend
  if (legend !== 'none' && legendItems.length) {
    if (legend === 'r' || legend === 'l') {
      const lw = Math.min(150, Math.max(...legendItems.map((l) => l.name.length)) * 6.5 + 26)
      const x0 = legend === 'r' ? w - lw - 6 : 8
      const y0 = top + Math.max(0, (h - top - legendItems.length * 18) / 2)
      legendItems.slice(0, 20).forEach((l, i) => {
        parts.push(`<rect x="${x0}" y="${y0 + i * 18}" width="10" height="10" fill="${l.color}"/>`)
        parts.push(`<text x="${x0 + 15}" y="${y0 + i * 18 + 9}" font-size="11" fill="#595959" ${font}>${esc(truncate(l.name, 20))}</text>`)
      })
      if (legend === 'r') right = x0 - 8
      else left = x0 + lw + 4
    } else {
      const y0 = legend === 't' ? top + 2 : h - 18
      let x = 0
      const items = legendItems.slice(0, 12).map((l) => {
        const width = Math.min(130, l.name.length * 6.5 + 22)
        const it = { ...l, x, width }
        x += width + 8
        return it
      })
      const offset = Math.max(8, (w - x) / 2)
      for (const it of items) {
        parts.push(`<rect x="${offset + it.x}" y="${y0}" width="10" height="10" fill="${it.color}"/>`)
        parts.push(`<text x="${offset + it.x + 14}" y="${y0 + 9}" font-size="11" fill="#595959" ${font}>${esc(truncate(it.name, 18))}</text>`)
      }
      if (legend === 't') top += 20
      else bottom = h - 26
    }
  }

  if (isPie) {
    const values = (data.series[0]?.values ?? []).map((v) => Math.max(0, v ?? 0))
    const total = values.reduce((a, b) => a + b, 0)
    const cx = (left + right) / 2
    const cy = (top + bottom) / 2
    const r = Math.max(10, Math.min(right - left, bottom - top) / 2 - 6)
    if (!total) {
      parts.push(`<text x="${cx}" y="${cy}" text-anchor="middle" font-size="12" fill="#808080" ${font}>Sin datos</text>`)
    } else {
      let a0 = -Math.PI / 2
      values.forEach((v, i) => {
        if (!v) return
        const a1 = a0 + (v / total) * Math.PI * 2
        const large = a1 - a0 > Math.PI ? 1 : 0
        const p0 = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)]
        const p1 = [cx + r * Math.cos(a1), cy + r * Math.sin(a1)]
        const path = values.filter((x) => x > 0).length === 1 ? `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0` : `M ${cx} ${cy} L ${p0[0]} ${p0[1]} A ${r} ${r} 0 ${large} 1 ${p1[0]} ${p1[1]} Z`
        parts.push(`<path d="${path}" fill="${CHART_COLORS[i % CHART_COLORS.length]}" stroke="#ffffff" stroke-width="1.5"/>`)
        if (chart.dataLabels || v / total > 0.06) {
          const am = (a0 + a1) / 2
          const lx = cx + r * 0.62 * Math.cos(am)
          const ly = cy + r * 0.62 * Math.sin(am)
          const label = chart.dataLabels ? fmt(v) : `${Math.round((v / total) * 100)} %`
          parts.push(`<text x="${lx}" y="${ly + 4}" text-anchor="middle" font-size="11" fill="#ffffff" ${font}>${esc(label)}</text>`)
        }
        a0 = a1
      })
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join('')}</svg>`
  }

  // Ejes
  const horizontal = chart.type === 'bar'
  const scatter = chart.type === 'scatter'
  const n = Math.max(data.categories.length, ...data.series.map((s) => s.values.length), scatter ? data.xValues.length : 0)
  let vmin = 0
  let vmax = 0
  if (chart.stacked && (chart.type === 'column' || chart.type === 'bar' || chart.type === 'area')) {
    for (let i = 0; i < n; i++) {
      let pos = 0
      let neg = 0
      for (const s of data.series) {
        const v = s.values[i] ?? 0
        if (v >= 0) pos += v
        else neg += v
      }
      vmax = Math.max(vmax, pos)
      vmin = Math.min(vmin, neg)
    }
  } else {
    const all = data.series.flatMap((s) => s.values.filter((v): v is number => v !== null))
    if (all.length) {
      vmin = Math.min(0, ...all)
      vmax = Math.max(0, ...all)
      if (chart.type === 'line' || scatter) {
        vmin = Math.min(...all)
        vmax = Math.max(...all)
        if (vmin > 0 && vmin < vmax * 0.6) vmin = 0
      }
    }
  }
  const sc = niceScale(vmin, vmax)
  const labelW = Math.max(...[sc.lo, sc.hi].map((v) => fmt(v).length)) * 6.5 + 10
  if (chart.yTitle) left += 16
  if (chart.xTitle) bottom -= 16
  const plotL = left + (horizontal ? 70 : labelW)
  const plotR = right - 6
  const plotT = top + 4
  const plotB = bottom - (horizontal ? 18 : 20)
  if (plotR <= plotL + 10 || plotB <= plotT + 10) return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${parts.join('')}</svg>`
  const vToPos = (v: number) => (horizontal ? plotL + ((v - sc.lo) / (sc.hi - sc.lo)) * (plotR - plotL) : plotB - ((v - sc.lo) / (sc.hi - sc.lo)) * (plotB - plotT))

  for (let v = sc.lo; v <= sc.hi + sc.step / 2; v += sc.step) {
    const p = vToPos(v)
    if (chart.gridlines !== false) parts.push(horizontal ? `<line x1="${p}" y1="${plotT}" x2="${p}" y2="${plotB}" stroke="#e6e6e6"/>` : `<line x1="${plotL}" y1="${p}" x2="${plotR}" y2="${p}" stroke="#e6e6e6"/>`)
    parts.push(
      horizontal
        ? `<text x="${p}" y="${plotB + 14}" text-anchor="middle" font-size="10" fill="#595959" ${font}>${esc(fmt(v))}</text>`
        : `<text x="${plotL - 5}" y="${p + 3.5}" text-anchor="end" font-size="10" fill="#595959" ${font}>${esc(fmt(v))}</text>`
    )
  }
  const zero = vToPos(Math.max(sc.lo, Math.min(sc.hi, 0)))
  parts.push(horizontal ? `<line x1="${zero}" y1="${plotT}" x2="${zero}" y2="${plotB}" stroke="#bfbfbf"/>` : `<line x1="${plotL}" y1="${zero}" x2="${plotR}" y2="${zero}" stroke="#bfbfbf"/>`)

  if (chart.yTitle) parts.push(`<text transform="translate(${left - 4} ${(plotT + plotB) / 2}) rotate(-90)" text-anchor="middle" font-size="11" fill="#595959" ${font}>${esc(chart.yTitle)}</text>`)
  if (chart.xTitle) parts.push(`<text x="${(plotL + plotR) / 2}" y="${bottom + 12}" text-anchor="middle" font-size="11" fill="#595959" ${font}>${esc(chart.xTitle)}</text>`)

  if (scatter) {
    const xs = data.xValues.length ? data.xValues : Array.from({ length: n }, (_, i) => i + 1)
    const xsc = niceScale(Math.min(...xs), Math.max(...xs))
    const xToPos = (x: number) => plotL + ((x - xsc.lo) / (xsc.hi - xsc.lo)) * (plotR - plotL)
    for (let v = xsc.lo; v <= xsc.hi + xsc.step / 2; v += xsc.step) parts.push(`<text x="${xToPos(v)}" y="${plotB + 14}" text-anchor="middle" font-size="10" fill="#595959" ${font}>${esc(fmt(v))}</text>`)
    data.series.forEach((s, si) => {
      s.values.forEach((v, i) => {
        if (v === null || xs[i] === undefined) return
        parts.push(`<circle cx="${xToPos(xs[i]!)}" cy="${vToPos(v)}" r="3.5" fill="${color(si)}"/>`)
      })
    })
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join('')}</svg>`
  }

  const band = (horizontal ? plotB - plotT : plotR - plotL) / Math.max(1, n)
  const catPos = (i: number) => (horizontal ? plotT + band * (i + 0.5) : plotL + band * (i + 0.5))
  const step = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((horizontal ? plotB - plotT : plotR - plotL) / (horizontal ? 16 : 52)))))
  data.categories.forEach((c, i) => {
    if (i % step) return
    parts.push(
      horizontal
        ? `<text x="${plotL - 5}" y="${catPos(i) + 3.5}" text-anchor="end" font-size="10" fill="#595959" ${font}>${esc(truncate(c, 12))}</text>`
        : `<text x="${catPos(i)}" y="${plotB + 14}" text-anchor="middle" font-size="10" fill="#595959" ${font}>${esc(truncate(c, 12))}</text>`
    )
  })

  if (chart.type === 'column' || chart.type === 'bar') {
    const k = data.series.length
    const inner = band * 0.7
    const bw = chart.stacked ? inner : inner / Math.max(1, k)
    const pos = new Array(n).fill(0)
    const neg = new Array(n).fill(0)
    data.series.forEach((s, si) => {
      s.values.forEach((v, i) => {
        if (v === null) return
        let a: number
        let b: number
        if (chart.stacked) {
          if (v >= 0) {
            a = pos[i]
            pos[i] += v
            b = pos[i]
          } else {
            a = neg[i]
            neg[i] += v
            b = neg[i]
          }
        } else {
          a = 0
          b = v
        }
        const p1 = vToPos(a)
        const p2 = vToPos(b)
        const off = catPos(i) - inner / 2 + (chart.stacked ? 0 : si * bw)
        const rect = horizontal
          ? { x: Math.min(p1, p2), y: off, w: Math.abs(p2 - p1), h: bw }
          : { x: off, y: Math.min(p1, p2), w: bw, h: Math.abs(p2 - p1) }
        parts.push(`<rect x="${rect.x}" y="${rect.y}" width="${Math.max(0, rect.w - (horizontal ? 0 : 1))}" height="${Math.max(0, rect.h - (horizontal ? 1 : 0))}" fill="${color(si)}"/>`)
        if (chart.dataLabels) {
          parts.push(
            horizontal
              ? `<text x="${rect.x + rect.w + 3}" y="${rect.y + rect.h / 2 + 3.5}" font-size="10" fill="#404040" ${font}>${esc(fmt(v))}</text>`
              : `<text x="${rect.x + rect.w / 2}" y="${rect.y - 3}" text-anchor="middle" font-size="10" fill="#404040" ${font}>${esc(fmt(v))}</text>`
          )
        }
      })
    })
  } else {
    const acc = new Array(n).fill(0)
    data.series.forEach((s, si) => {
      const pts: [number, number][] = []
      s.values.forEach((v, i) => {
        if (v === null) return
        const val = chart.stacked ? (acc[i] += v) : v
        pts.push([catPos(i), vToPos(val)])
      })
      if (!pts.length) return
      const d = pts.map((p, i) => `${i ? 'L' : 'M'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ')
      if (chart.type === 'area') parts.push(`<path d="${d} L ${pts[pts.length - 1]![0]} ${zero} L ${pts[0]![0]} ${zero} Z" fill="${color(si)}" fill-opacity="0.55" stroke="${color(si)}" stroke-width="1.5"/>`)
      else {
        parts.push(`<path d="${d}" fill="none" stroke="${color(si)}" stroke-width="2.25" stroke-linejoin="round" stroke-linecap="round"/>`)
        if (pts.length <= 40) for (const p of pts) parts.push(`<circle cx="${p[0]}" cy="${p[1]}" r="2.5" fill="${color(si)}"/>`)
      }
      if (chart.dataLabels) s.values.forEach((v, i) => v !== null && parts.push(`<text x="${catPos(i)}" y="${vToPos(v) - 6}" text-anchor="middle" font-size="10" fill="#404040" ${font}>${esc(fmt(v))}</text>`))
    })
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join('')}</svg>`
}
