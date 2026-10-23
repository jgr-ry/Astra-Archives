import {
  SIZE_16_9,
  emptyPresentation,
  newId,
  para,
  slideHeight,
  slideWidth,
  textBody,
  type ChartElement,
  type Color,
  type LayoutId,
  type Paragraph,
  type Presentation,
  type Run,
  type ShapeElement,
  type Slide,
  type TableElement
} from './model'
import { newSlide, themeById } from './themes'
import { writePptx } from './pptx-write'

/**
 * Plantillas de presentación. Cada una genera un PPTX real con un tema, diseños coherentes y
 * textos de ejemplo claros que el usuario sustituye.
 */

export interface SlideTemplate {
  id: string
  name: string
  description: string
  build(): Promise<Uint8Array>
}

// ── Utilidades de construcción ─────────────────────────────────────────────

type Line = string | Run[]

function makeDeck(themeId: string, title: string) {
  const pres: Presentation = emptyPresentation(themeById(themeId)!, SIZE_16_9)
  pres.title = title
  const W = slideWidth(pres)
  const H = slideHeight(pres)

  const toPara = (l: Line, over: Partial<Paragraph> = {}): Paragraph => (typeof l === 'string' ? para(l, over) : { runs: l, ...over })

  const add = (layout: LayoutId, opts: { title?: string; subtitle?: string; body?: Line[]; body2?: Line[]; notes?: string; bullets?: boolean } = {}): Slide => {
    const s = newSlide(layout, pres.size)
    let bodyIndex = 0
    for (const el of s.elements) {
      if (el.kind !== 'shape' || !el.text) continue
      const p0 = el.text.paragraphs[0]
      const keep = { align: p0?.align, bullet: p0?.bullet }
      if (el.placeholder === 'title' && opts.title !== undefined) el.text.paragraphs = [para(opts.title, { align: keep.align })]
      if (el.placeholder === 'subTitle' && opts.subtitle !== undefined) el.text.paragraphs = [para(opts.subtitle, { align: keep.align })]
      if (el.placeholder === 'body') {
        const lines = bodyIndex === 0 ? (opts.body ?? (layout === 'section' && opts.subtitle ? [opts.subtitle] : undefined)) : opts.body2
        bodyIndex++
        if (lines) {
          const bullet = opts.bullets === false ? 'none' : keep.bullet
          el.text.paragraphs = lines.map((l) => toPara(l, { bullet, ...(bullet && bullet !== 'none' ? { spaceBefore: 6 } : {}) }))
        }
      }
    }
    s.notes = opts.notes ?? ''
    pres.slides.push(s)
    return s
  }

  const rect = (s: Slide, x: number, y: number, w: number, h: number, color: Color, geom = 'rect', back = true): ShapeElement => {
    const el: ShapeElement = { id: newId(), kind: 'shape', geom, x, y, w, h, rot: 0, fill: { type: 'solid', color }, line: { type: 'none' } }
    if (back) s.elements.unshift(el)
    else s.elements.push(el)
    return el
  }

  const label = (
    s: Slide,
    x: number,
    y: number,
    w: number,
    h: number,
    lines: Line[],
    style: { size?: number; color?: Color; bold?: boolean; align?: 'left' | 'center' | 'right'; anchor?: 'top' | 'middle' | 'bottom'; font?: string; fill?: Color; geom?: string } = {}
  ): ShapeElement => {
    const el: ShapeElement = {
      id: newId(),
      kind: 'shape',
      geom: style.geom ?? 'rect',
      x,
      y,
      w,
      h,
      rot: 0,
      fill: style.fill ? { type: 'solid', color: style.fill } : { type: 'none' },
      line: { type: 'none' },
      textBox: !style.fill,
      text: textBody(
        lines.map((l) => toPara(l, { align: style.align })),
        {
          anchor: style.anchor ?? 'top',
          autofit: 'none',
          defaults: { size: style.size ?? 18, color: style.color ?? 'tx1', font: style.font ?? '+mn-lt', ...(style.bold ? { bold: true } : {}) }
        }
      )
    }
    s.elements.push(el)
    return el
  }

  const table = (s: Slide, x: number, y: number, w: number, rows: string[][], opts: { rowH?: number; size?: number } = {}): TableElement => {
    const cols = rows[0]!.length
    const rowH = opts.rowH ?? 34
    const size = opts.size ?? 15
    const border = { type: 'solid' as const, color: 'bg2', width: 1 }
    const el: TableElement = {
      id: newId(),
      kind: 'table',
      x,
      y,
      w,
      h: rowH * rows.length,
      rot: 0,
      cols: Array.from({ length: cols }, () => w / cols),
      rows: rows.map((r, ri) => ({
        h: rowH,
        cells: r.map((text) => ({
          paragraphs: [para(text, {}, ri === 0 ? { bold: true, color: 'bg1', size } : { size, color: 'tx1' })],
          anchor: 'middle' as const,
          fill: ri === 0 ? { type: 'solid' as const, color: 'accent1' } : ri % 2 === 0 ? { type: 'solid' as const, color: 'bg2' } : { type: 'solid' as const, color: 'bg1' },
          borders: { b: border }
        }))
      }))
    }
    s.elements.push(el)
    return el
  }

  const chart = (s: Slide, x: number, y: number, w: number, h: number, c: Pick<ChartElement, 'chartType' | 'categories' | 'series' | 'title' | 'showLegend' | 'showValues'>) => {
    const el: ChartElement = { id: newId(), kind: 'chart', x, y, w, h, rot: 0, ...c }
    s.elements.push(el)
    return el
  }

  const placeholder = (s: Slide, role: ShapeElement['placeholder'], i = 0) => s.elements.filter((e) => e.kind === 'shape' && e.placeholder === role)[i] as ShapeElement

  return { pres, W, H, add, rect, label, table, chart, placeholder }
}

// ── Plantillas ─────────────────────────────────────────────────────────────

async function corporativa(): Promise<Uint8Array> {
  const d = makeDeck('corporativo', 'Presentación corporativa')
  const { W, H } = d
  const s1 = d.add('title', { title: 'Nombre de la empresa', subtitle: 'Presentación corporativa · 2026', notes: 'Saluda y presenta el objetivo de la reunión en una frase.' })
  d.rect(s1, 0, 0, W, H, 'tx2')
  d.rect(s1, W * 0.07, H * 0.55, W * 0.12, 4, 'accent2', 'rect', false)
  d.placeholder(s1, 'title').text!.defaults = { size: 48, font: '+mj-lt', color: 'bg1', bold: true }
  d.placeholder(s1, 'title').text!.paragraphs[0]!.align = 'left'
  d.placeholder(s1, 'subTitle').text!.defaults = { size: 22, font: '+mn-lt', color: 'bg2' }
  d.placeholder(s1, 'subTitle').text!.paragraphs[0]!.align = 'left'
  d.placeholder(s1, 'subTitle').y = H * 0.6

  const s2 = d.add('title-content', {
    title: 'Agenda',
    body: ['Quiénes somos', 'Resultados del año', 'Objetivos y estrategia', 'Equipo y próximos pasos'],
    notes: 'Repasa los cuatro bloques. Duración total: 20 minutos.'
  })
  d.rect(s2, 0, 0, 14, H, 'accent1')

  const s3 = d.add('two-content', {
    title: 'Quiénes somos',
    body: ['Fundada en 2010 en Barcelona', 'Más de 120 profesionales', 'Clientes en 14 países'],
    body2: ['Misión: escribe aquí vuestra misión', 'Visión: escribe aquí vuestra visión', 'Valores: compromiso, calidad y cercanía']
  })
  d.rect(s3, 0, 0, 14, H, 'accent1')

  const s4 = d.add('title-only', { title: 'Resultados del año' })
  d.rect(s4, 0, 0, 14, H, 'accent1')
  d.chart(s4, W * 0.07, H * 0.27, W * 0.55, H * 0.64, {
    chartType: 'column',
    categories: ['T1', 'T2', 'T3', 'T4'],
    series: [
      { name: '2025', values: [32, 38, 41, 47], color: 'accent3' },
      { name: '2026', values: [40, 46, 52, 61], color: 'accent1' }
    ],
    title: 'Ingresos (millones de €)',
    showLegend: true,
    showValues: false
  })
  const kpi = (y: number, value: string, text: string) => {
    d.label(s4, W * 0.67, y, W * 0.26, H * 0.18, [[{ text: value, size: 36, bold: true, color: 'accent1' }], [{ text, size: 15, color: 'tx2' }]], { fill: 'bg2', anchor: 'middle' })
  }
  kpi(H * 0.27, '+30 %', 'Crecimiento de ingresos')
  kpi(H * 0.5, '94 %', 'Clientes satisfechos')
  kpi(H * 0.73, '18', 'Nuevos mercados')

  const s5 = d.add('title-content', {
    title: 'Objetivos para el próximo año',
    body: ['Crecer un 25 % en el mercado nacional', 'Lanzar dos líneas de producto nuevas', 'Reducir los plazos de entrega a 48 horas', 'Certificación de sostenibilidad ISO 14001']
  })
  d.rect(s5, 0, 0, 14, H, 'accent1')

  const s6 = d.add('section', { title: 'Gracias', subtitle: 'nombre@empresa.com · www.empresa.com' })
  d.rect(s6, 0, 0, W, H, 'tx2')
  d.placeholder(s6, 'title').text!.defaults = { size: 54, font: '+mj-lt', color: 'bg1', bold: true }
  d.placeholder(s6, 'body').text!.defaults = { size: 20, font: '+mn-lt', color: 'accent2' }
  return writePptx(d.pres)
}

async function proyecto(): Promise<Uint8Array> {
  const d = makeDeck('oceano', 'Informe de proyecto')
  const { W, H } = d
  const s1 = d.add('title', { title: 'Nombre del proyecto', subtitle: 'Informe de seguimiento · Semana 12' })
  d.rect(s1, 0, H * 0.78, W, H * 0.22, 'accent1')
  d.rect(s1, 0, H * 0.76, W, H * 0.02, 'accent2')

  const s2 = d.add('title-content', {
    title: 'Resumen',
    body: [
      [{ text: 'Estado general: ', bold: true }, { text: 'en plazo' }],
      [{ text: 'Presupuesto: ', bold: true }, { text: '62 % consumido para un 58 % de avance' }],
      [{ text: 'Riesgo principal: ', bold: true }, { text: 'retraso en el proveedor de hardware' }],
      [{ text: 'Decisión necesaria: ', bold: true }, { text: 'aprobar la segunda fase' }]
    ],
    notes: 'Empieza por la conclusión: el proyecto va en plazo.'
  })
  d.rect(s2, 0, 0, W, 8, 'accent1')

  const s3 = d.add('title-only', { title: 'Cronograma' })
  d.rect(s3, 0, 0, W, 8, 'accent1')
  const phases = ['Análisis', 'Diseño', 'Desarrollo', 'Pruebas', 'Despliegue']
  const pw = (W * 0.86) / phases.length
  phases.forEach((p, i) => {
    const done = i < 2
    d.label(s3, W * 0.07 + i * pw, H * 0.36, pw + 6, H * 0.16, [p], {
      geom: i === 0 ? 'homePlate' : 'chevron',
      fill: done ? 'accent1' : i === 2 ? 'accent2' : 'bg2',
      color: done || i === 2 ? 'bg1' : 'tx2',
      bold: true,
      size: 14,
      align: 'center',
      anchor: 'middle'
    })
    d.label(s3, W * 0.07 + i * pw, H * 0.56, pw, H * 0.2, [done ? 'Completado' : i === 2 ? 'En curso (60 %)' : 'Pendiente', `Semanas ${i * 4 + 1}–${i * 4 + 4}`], {
      size: 13,
      color: 'tx2',
      align: 'center'
    })
  })

  const s4 = d.add('title-only', { title: 'Estado de los entregables' })
  d.rect(s4, 0, 0, W, 8, 'accent1')
  d.table(
    s4,
    W * 0.07,
    H * 0.27,
    W * 0.86,
    [
      ['Entregable', 'Responsable', 'Fecha', 'Estado'],
      ['Documento de requisitos', 'Ana García', '15/02', 'Hecho'],
      ['Prototipo navegable', 'Luis Pérez', '10/03', 'Hecho'],
      ['Versión beta', 'Marta Ruiz', '28/04', 'En curso'],
      ['Plan de pruebas', 'Jordi Vidal', '12/05', 'Pendiente']
    ],
    { rowH: 40, size: 16 }
  )

  const s5 = d.add('title-only', { title: 'Avance por área' })
  d.rect(s5, 0, 0, W, 8, 'accent1')
  d.chart(s5, W * 0.07, H * 0.26, W * 0.86, H * 0.66, {
    chartType: 'bar',
    categories: ['Backend', 'Frontend', 'Datos', 'Infraestructura'],
    series: [{ name: 'Avance (%)', values: [70, 55, 80, 35], color: 'accent1' }],
    showLegend: false,
    showValues: true
  })

  const s6 = d.add('two-content', {
    title: 'Riesgos y próximos pasos',
    body: ['Retraso del proveedor (alto)', 'Rotación en el equipo (medio)', 'Cambios de alcance (medio)'],
    body2: ['Firmar la segunda fase antes del día 30', 'Contratar un perfil de QA', 'Revisión con dirección el día 15']
  })
  d.rect(s6, 0, 0, W, 8, 'accent1')
  return writePptx(d.pres)
}

async function formacion(): Promise<Uint8Array> {
  const d = makeDeck('bosque', 'Sesión de formación')
  const { W, H } = d
  const s1 = d.add('title', { title: 'Título de la sesión', subtitle: 'Formación interna · Nombre del ponente' })
  d.rect(s1, 0, 0, W * 0.035, H, 'accent1')
  d.rect(s1, W * 0.035, 0, W * 0.012, H, 'accent2')

  d.add('title-content', {
    title: 'Objetivos de aprendizaje',
    body: ['Comprender los conceptos básicos del tema', 'Aplicarlos en un caso práctico real', 'Conocer las herramientas recomendadas', 'Resolver dudas frecuentes'],
    notes: 'Pregunta al grupo qué esperan aprender hoy.'
  })

  const s3 = d.add('section', { title: 'Parte 1 · Conceptos básicos', subtitle: '15 minutos' })
  d.rect(s3, 0, 0, W, H, 'tx2')
  d.placeholder(s3, 'title').text!.defaults = { size: 44, font: '+mj-lt', color: 'bg1' }
  d.placeholder(s3, 'body').text!.defaults = { size: 20, font: '+mn-lt', color: 'accent2' }

  const s4 = d.add('title-only', { title: 'Tres ideas clave' })
  const cw = W * 0.27
  ;['Idea uno', 'Idea dos', 'Idea tres'].forEach((t, i) => {
    const x = W * 0.07 + i * (cw + W * 0.025)
    d.rect(s4, x, H * 0.3, cw, H * 0.56, 'bg2', 'roundRect', false).adj = { adj: 6000 }
    d.label(s4, x + 16, H * 0.33, 56, 56, [String(i + 1)], { geom: 'ellipse', fill: 'accent1', color: 'bg1', bold: true, size: 24, align: 'center', anchor: 'middle' })
    d.label(s4, x + 12, H * 0.47, cw - 24, H * 0.36, [[{ text: t, bold: true, size: 20 }], [{ text: 'Explica la idea en una o dos frases sencillas.', size: 15, color: 'tx2' }]], {})
  })

  d.add('title-content', {
    title: 'Actividad práctica',
    body: ['Formad grupos de tres personas', 'Leed el caso que os entregamos (5 min)', 'Proponed una solución (10 min)', 'Compartidla con el resto (2 min por grupo)'],
    bullets: true
  }).elements.forEach((e) => {
    if (e.kind === 'shape' && e.placeholder === 'body') for (const p of e.text!.paragraphs) p.bullet = 'number'
  })

  const s6 = d.add('title-content', { title: 'Resumen y preguntas', body: ['Lo más importante de hoy en una frase', 'Material de consulta: enlace o carpeta compartida', '¿Preguntas?'] })
  d.rect(s6, 0, H - 10, W, 10, 'accent1')
  return writePptx(d.pres)
}

async function propuesta(): Promise<Uint8Array> {
  const d = makeDeck('terracota', 'Propuesta comercial')
  const { W, H } = d
  const s1 = d.add('title', { title: 'Propuesta para Nombre del cliente', subtitle: 'Preparada por Tu empresa · Fecha' })
  d.rect(s1, W * 0.62, 0, W * 0.38, H, 'accent1')
  const t = d.placeholder(s1, 'title')
  t.w = W * 0.5
  t.text!.paragraphs[0]!.align = 'left'
  const st = d.placeholder(s1, 'subTitle')
  st.w = W * 0.5
  st.text!.paragraphs[0]!.align = 'left'

  d.add('two-content', {
    title: 'El reto',
    body: ['Describe la situación actual del cliente', 'Qué le cuesta hoy (tiempo, dinero, clientes)', 'Por qué es el momento de actuar'],
    body2: ['Lo que hemos entendido de la reunión', 'Requisitos imprescindibles', 'Plazos y restricciones']
  })

  const s3 = d.add('title-only', { title: 'Nuestra solución' })
  const steps = ['Diagnóstico', 'Implantación', 'Acompañamiento']
  const sw = W * 0.27
  steps.forEach((name, i) => {
    const x = W * 0.07 + i * (sw + W * 0.025)
    d.label(s3, x, H * 0.3, sw, H * 0.12, [name], { fill: i === 1 ? 'accent1' : 'accent2', color: 'bg1', bold: true, size: 20, align: 'center', anchor: 'middle', geom: 'roundRect' })
    d.label(s3, x, H * 0.46, sw, H * 0.4, ['Qué incluye esta fase', 'Resultado que obtiene el cliente', 'Duración estimada'], { size: 15, color: 'tx2' })
  })

  const s4 = d.add('title-only', { title: 'Inversión' })
  d.table(
    s4,
    W * 0.07,
    H * 0.27,
    W * 0.86,
    [
      ['Concepto', 'Alcance', 'Importe'],
      ['Diagnóstico', '2 semanas', '3.500 €'],
      ['Implantación', '8 semanas', '18.000 €'],
      ['Acompañamiento', '6 meses', '600 €/mes'],
      ['Total primer año', '', '25.100 €']
    ],
    { rowH: 42, size: 16 }
  )

  const s5 = d.add('title-content', {
    title: 'Próximos pasos',
    body: ['Validar el alcance con vuestro equipo', 'Firmar la propuesta antes del día 30', 'Reunión de arranque la semana siguiente'],
    notes: 'Cierra pidiendo una fecha concreta para la decisión.'
  })
  d.rect(s5, 0, 0, W, 8, 'accent1')
  return writePptx(d.pres)
}

async function lanzamiento(): Promise<Uint8Array> {
  const d = makeDeck('medianoche', 'Lanzamiento de producto')
  const { W, H } = d
  const s1 = d.add('title', { title: 'Nombre del producto', subtitle: 'La frase que lo resume en ocho palabras' })
  s1.background = { type: 'gradient', angle: 45, stops: [{ pos: 0, color: 'bg1' }, { pos: 1, color: 'bg2' }] }
  d.rect(s1, W * 0.44, H * 0.75, W * 0.12, 4, 'accent1', 'rect', false)
  s1.transition = { type: 'fade', duration: 700 }

  const s2 = d.add('title-content', { title: 'El problema', body: ['A quién le pasa', 'Qué le cuesta hoy', 'Por qué las soluciones actuales no bastan'] })
  s2.transition = { type: 'push', duration: 600, dir: 'right' }

  const s3 = d.add('title-only', { title: 'Cómo funciona' })
  s3.transition = { type: 'push', duration: 600, dir: 'right' }
  ;['Conecta', 'Configura', 'Disfruta'].forEach((name, i) => {
    const x = W * 0.07 + i * W * 0.3
    const circle = d.label(s3, x, H * 0.32, 72, 72, [String(i + 1)], { geom: 'ellipse', fill: (['accent1', 'accent2', 'accent3'] as const)[i], color: 'bg1', bold: true, size: 28, align: 'center', anchor: 'middle' })
    circle.anim = { type: 'zoom', duration: 500, order: i + 1 }
    const txt = d.label(s3, x, H * 0.5, W * 0.26, H * 0.3, [[{ text: name, bold: true, size: 24 }], [{ text: 'Explica este paso en una frase corta.', size: 16, color: 'tx2' }]])
    txt.anim = { type: 'fade', duration: 500, order: i + 1 }
  })

  const s4 = d.add('title-only', { title: 'Mercado' })
  s4.transition = { type: 'push', duration: 600, dir: 'right' }
  d.chart(s4, W * 0.07, H * 0.26, W * 0.4, H * 0.66, {
    chartType: 'pie',
    categories: ['Empresas', 'Autónomos', 'Particulares'],
    series: [{ name: 'Clientes potenciales', values: [45, 30, 25] }],
    showLegend: true,
    showValues: true
  })
  d.chart(s4, W * 0.52, H * 0.26, W * 0.41, H * 0.66, {
    chartType: 'line',
    categories: ['2024', '2025', '2026', '2027'],
    series: [{ name: 'Tamaño del mercado (M€)', values: [120, 150, 195, 240], color: 'accent2' }],
    showLegend: true,
    showValues: true
  })

  const s5 = d.add('section', { title: 'Disponible a partir del 1 de junio', subtitle: 'www.producto.com' })
  s5.background = { type: 'gradient', angle: 45, stops: [{ pos: 0, color: 'bg2' }, { pos: 1, color: 'bg1' }] }
  s5.transition = { type: 'zoom', duration: 700 }
  d.placeholder(s5, 'body').text!.defaults = { size: 22, font: '+mn-lt', color: 'accent1' }
  return writePptx(d.pres)
}

/**
 * Presentación nueva en blanco: tema Astra, 16:9 y una diapositiva de título con sus marcadores.
 * Pensada para sustituir a la presentación en blanco de pptxgenjs (diapositiva vacía con el tema
 * de Office) en `src/core/formats/blank.ts`.
 */
export async function blankPresentation(title: string): Promise<Uint8Array> {
  const d = makeDeck('astra', title)
  d.add('title')
  return writePptx(d.pres)
}

export const SLIDE_TEMPLATES: SlideTemplate[] = [
  { id: 'corporativa', name: 'Presentación corporativa', description: 'Portada, agenda, resultados con gráfico, objetivos y cierre.', build: corporativa },
  { id: 'proyecto', name: 'Informe de proyecto', description: 'Resumen, cronograma por fases, entregables y riesgos.', build: proyecto },
  { id: 'formacion', name: 'Sesión de formación', description: 'Objetivos, secciones, ideas clave y actividad práctica.', build: formacion },
  { id: 'propuesta', name: 'Propuesta comercial', description: 'El reto, la solución por fases, la inversión y los próximos pasos.', build: propuesta },
  { id: 'lanzamiento', name: 'Lanzamiento de producto', description: 'Tema oscuro con transiciones, animaciones y gráficos de mercado.', build: lanzamiento }
]
