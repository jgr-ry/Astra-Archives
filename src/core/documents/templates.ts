import { writeDocx } from './docx-write'
import { PARAGRAPH_DEFAULTS, defaultDocAttrs, defaultPage, defaultStyles, type PMMark, type PMNode, type StyleSheet } from './model'

/**
 * Plantillas de documento. Cada una genera un DOCX real con estilos coherentes y textos de ejemplo
 * claros («Escribe aquí…») que el usuario sustituye.
 */

type Inline = string | { t: string; b?: boolean; i?: boolean; color?: string }

const run = (x: Inline): PMNode => {
  if (typeof x === 'string') return { type: 'text', text: x }
  const marks: PMMark[] = []
  if (x.b) marks.push({ type: 'bold' })
  if (x.i) marks.push({ type: 'italic' })
  if (x.color) marks.push({ type: 'textStyle', attrs: { color: x.color, fontFamily: null, fontSize: null } })
  return { type: 'text', text: x.t, ...(marks.length ? { marks } : {}) }
}

const p = (style: string, content: Inline[] = [], extra: Record<string, unknown> = {}): PMNode => ({
  type: 'paragraph',
  attrs: { ...PARAGRAPH_DEFAULTS, styleId: style, ...extra },
  content: content.length ? content.map(run) : undefined
})
const text = (...c: Inline[]) => p('Normal', c)
const right = (...c: Inline[]) => p('Normal', c, { textAlign: 'right' })
const bullets = (...items: string[]): PMNode => ({ type: 'bulletList', content: items.map((t) => ({ type: 'listItem', content: [text(t)] })) })
const numbered = (...items: string[]): PMNode => ({ type: 'orderedList', content: items.map((t) => ({ type: 'listItem', content: [text(t)] })) })

function table(rows: string[][], header = true, widths?: number[]): PMNode {
  return {
    type: 'table',
    content: rows.map((r, ri) => ({
      type: 'tableRow',
      content: r.map((cell, ci) => ({
        type: header && ri === 0 ? 'tableHeader' : 'tableCell',
        attrs: { colspan: 1, rowspan: 1, colwidth: widths ? [widths[ci]!] : null, background: header && ri === 0 ? '#eef0fb' : null },
        content: [header && ri === 0 ? p('Normal', [{ t: cell, b: true }]) : text(cell)]
      }))
    }))
  }
}

function makeDoc(blocks: PMNode[], opts: { title: string; styles?: StyleSheet; header?: PMNode[]; footer?: PMNode[] }): PMNode {
  const attrs = {
    ...defaultDocAttrs(),
    styles: opts.styles ?? defaultStyles(),
    header: opts.header ?? [],
    footer: opts.footer ?? [{ type: 'paragraph', attrs: { ...PARAGRAPH_DEFAULTS, textAlign: 'center' }, content: [{ type: 'text', text: 'Página ' }, { type: 'field', attrs: { kind: 'page' } }, { type: 'text', text: ' de ' }, { type: 'field', attrs: { kind: 'pages' } }] }],
    meta: { title: opts.title, creator: 'Astra Archives' }
  }
  return { type: 'doc', attrs: attrs as unknown as Record<string, unknown>, content: [{ type: 'section', attrs: { page: defaultPage() }, content: blocks }] }
}

/** Estilos con una paleta propia para las plantillas (índigo sobrio, títulos en Cambria). */
function brandStyles(accent: string): StyleSheet {
  const s = defaultStyles({ font: 'Calibri', size: 11 })
  s.Normal = { ...s.Normal, spaceAfter: 6, lineHeight: '1.15' }
  s.Title = { ...s.Normal, font: 'Cambria', size: 26, color: '1d1d2e', spaceAfter: 4, keepNext: true }
  s.Subtitle = { ...s.Normal, size: 13, color: '6e6e80', spaceAfter: 14 }
  s.Heading1 = { ...s.Normal, font: 'Cambria', size: 15, color: accent, spaceBefore: 16, spaceAfter: 6, keepNext: true }
  s.Heading2 = { ...s.Normal, size: 12, bold: true, color: '2c2c3a', spaceBefore: 10, spaceAfter: 4, keepNext: true }
  s.Heading3 = { ...s.Normal, size: 11, bold: true, color: '4a4a5a', spaceBefore: 8, spaceAfter: 2, keepNext: true }
  s.Quote = { ...s.Normal, italic: true, color: '4a4a5a', indentLeft: 24, indentRight: 24, spaceBefore: 8, spaceAfter: 8 }
  return s
}

const today = () => new Date().toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })

export interface DocumentTemplate {
  id: string
  name: string
  description: string
  build(): Promise<Uint8Array>
}

export const DOCUMENT_TEMPLATES: DocumentTemplate[] = [
  {
    id: 'carta',
    name: 'Carta formal',
    description: 'Remitente, destinatario, asunto y despedida con el formato habitual.',
    build: () =>
      writeDocx(
        makeDoc(
          [
            p('Normal', [{ t: 'Tu nombre o empresa', b: true }]),
            text('Dirección · Código postal · Localidad'),
            text('Teléfono · correo@ejemplo.com'),
            p('Normal', [], { spaceAfter: 18 }),
            right(`Localidad, ${today()}`),
            p('Normal', [], { spaceAfter: 12 }),
            p('Normal', [{ t: 'Nombre del destinatario', b: true }]),
            text('Cargo · Empresa'),
            text('Dirección del destinatario'),
            p('Normal', [], { spaceAfter: 12 }),
            p('Normal', [{ t: 'Asunto: ', b: true }, 'escribe aquí el motivo de la carta']),
            p('Normal', [], { spaceAfter: 6 }),
            text('Estimado/a señor/a:'),
            p('Normal', ['Escribe aquí el primer párrafo: presenta el motivo de la carta de forma directa.'], { textAlign: 'justify' }),
            p('Normal', ['Desarrolla en este párrafo los detalles: hechos, fechas, importes o lo que necesites explicar.'], { textAlign: 'justify' }),
            p('Normal', ['Cierra indicando qué esperas del destinatario y cómo puede contactarte.'], { textAlign: 'justify' }),
            p('Normal', [], { spaceAfter: 12 }),
            text('Atentamente,'),
            p('Normal', [], { spaceAfter: 36 }),
            p('Normal', [{ t: 'Tu nombre', b: true }])
          ],
          { title: 'Carta formal', styles: brandStyles('3e4fb3'), footer: [] }
        )
      )
  },
  {
    id: 'informe',
    name: 'Informe',
    description: 'Portada, resumen, apartados numerados, tabla de datos y conclusiones.',
    build: () =>
      writeDocx(
        makeDoc(
          [
            p('Title', ['Título del informe']),
            p('Subtitle', [`Departamento o autor · ${today()}`]),
            p('Heading1', ['Resumen']),
            p('Normal', ['Escribe aquí en tres o cuatro frases las conclusiones principales del informe, para quien solo vaya a leer esta parte.'], { textAlign: 'justify' }),
            p('Heading1', ['1. Contexto']),
            p('Normal', ['Explica la situación de partida y por qué se elabora este informe.'], { textAlign: 'justify' }),
            p('Heading1', ['2. Análisis']),
            p('Heading2', ['2.1 Datos principales']),
            table(
              [
                ['Indicador', 'Periodo anterior', 'Periodo actual', 'Variación'],
                ['Ventas', '0 €', '0 €', '0 %'],
                ['Clientes', '0', '0', '0 %'],
                ['Satisfacción', '0', '0', '0 %']
              ],
              true,
              [170, 140, 140, 120]
            ),
            p('Heading2', ['2.2 Observaciones']),
            bullets('Primera observación relevante.', 'Segunda observación relevante.', 'Tercera observación relevante.'),
            p('Heading1', ['3. Conclusiones y próximos pasos']),
            numbered('Primera acción recomendada.', 'Segunda acción recomendada.', 'Tercera acción recomendada.')
          ],
          {
            title: 'Informe',
            styles: brandStyles('3e4fb3'),
            header: [{ type: 'paragraph', attrs: { ...PARAGRAPH_DEFAULTS, textAlign: 'right' }, content: [{ type: 'text', text: 'Título del informe' }] }]
          }
        )
      )
  },
  {
    id: 'cv',
    name: 'Currículum',
    description: 'Perfil, experiencia, formación y competencias en una página limpia.',
    build: () =>
      writeDocx(
        makeDoc(
          [
            p('Title', ['Nombre Apellido']),
            p('Subtitle', ['Puesto o profesión · Localidad · correo@ejemplo.com · 600 000 000']),
            p('Heading1', ['Perfil']),
            p('Normal', ['Dos o tres frases sobre tu experiencia, lo que sabes hacer bien y lo que buscas.'], { textAlign: 'justify' }),
            p('Heading1', ['Experiencia']),
            p('Heading2', ['Puesto · Empresa']),
            p('Normal', [{ t: 'Mes año – actualidad', i: true, color: '#6e6e80' }]),
            bullets('Logro o responsabilidad principal, con un dato si es posible.', 'Otro logro relevante.'),
            p('Heading2', ['Puesto anterior · Empresa']),
            p('Normal', [{ t: 'Mes año – mes año', i: true, color: '#6e6e80' }]),
            bullets('Logro o responsabilidad principal.', 'Otro logro relevante.'),
            p('Heading1', ['Formación']),
            p('Heading2', ['Titulación · Centro']),
            p('Normal', [{ t: 'Año', i: true, color: '#6e6e80' }]),
            p('Heading1', ['Competencias']),
            table(
              [
                ['Idiomas', 'Español (nativo), inglés (nivel)'],
                ['Herramientas', 'Las que domines'],
                ['Otras', 'Carné de conducir, disponibilidad…']
              ],
              false,
              [150, 450]
            )
          ],
          { title: 'Currículum', styles: brandStyles('3e4fb3'), footer: [] }
        )
      )
  },
  {
    id: 'acta',
    name: 'Acta de reunión',
    description: 'Datos de la reunión, asistentes, orden del día, acuerdos y tareas.',
    build: () =>
      writeDocx(
        makeDoc(
          [
            p('Title', ['Acta de reunión']),
            table(
              [
                ['Fecha', today()],
                ['Hora', '00:00 – 00:00'],
                ['Lugar', 'Sala o videollamada'],
                ['Redacta', 'Nombre']
              ],
              false,
              [140, 460]
            ),
            p('Heading1', ['Asistentes']),
            bullets('Nombre (cargo)', 'Nombre (cargo)', 'Nombre (cargo)'),
            p('Heading1', ['Orden del día']),
            numbered('Primer punto a tratar.', 'Segundo punto a tratar.', 'Ruegos y preguntas.'),
            p('Heading1', ['Acuerdos']),
            numbered('Primer acuerdo alcanzado.', 'Segundo acuerdo alcanzado.'),
            p('Heading1', ['Tareas']),
            table(
              [
                ['Tarea', 'Responsable', 'Fecha límite'],
                ['Describe la tarea', 'Nombre', 'dd/mm/aaaa'],
                ['Describe la tarea', 'Nombre', 'dd/mm/aaaa']
              ],
              true,
              [300, 160, 140]
            ),
            p('Heading1', ['Próxima reunión']),
            text('Fecha, hora y lugar de la próxima reunión.')
          ],
          { title: 'Acta de reunión', styles: brandStyles('12806f') }
        )
      )
  },
  {
    id: 'propuesta',
    name: 'Propuesta comercial',
    description: 'Necesidad del cliente, solución, alcance, presupuesto y condiciones.',
    build: () =>
      writeDocx(
        makeDoc(
          [
            p('Title', ['Propuesta para Nombre del cliente']),
            p('Subtitle', [`Preparada por Tu empresa · ${today()}`]),
            p('Heading1', ['Lo que necesitas']),
            p('Normal', ['Resume con las palabras del cliente el problema o la oportunidad que quiere resolver.'], { textAlign: 'justify' }),
            p('Heading1', ['Nuestra propuesta']),
            p('Normal', ['Explica la solución y por qué encaja con lo que necesita.'], { textAlign: 'justify' }),
            p('Heading2', ['Qué incluye']),
            bullets('Entregable o servicio incluido.', 'Entregable o servicio incluido.', 'Entregable o servicio incluido.'),
            p('Heading2', ['Qué no incluye']),
            bullets('Lo que queda fuera, para evitar malentendidos.'),
            p('Heading1', ['Calendario']),
            table(
              [
                ['Fase', 'Descripción', 'Duración'],
                ['1', 'Análisis', '1 semana'],
                ['2', 'Desarrollo', '3 semanas'],
                ['3', 'Entrega y ajustes', '1 semana']
              ],
              true,
              [60, 380, 160]
            ),
            p('Heading1', ['Presupuesto']),
            table(
              [
                ['Concepto', 'Importe'],
                ['Concepto 1', '0,00 €'],
                ['Concepto 2', '0,00 €'],
                ['Total (IVA no incluido)', '0,00 €']
              ],
              true,
              [440, 160]
            ),
            p('Heading1', ['Condiciones']),
            text('Validez de la propuesta, forma de pago y otras condiciones.'),
            p('Normal', [], { spaceAfter: 18 }),
            p('Normal', [{ t: 'Aceptación: ', b: true }, 'firma y fecha del cliente.'])
          ],
          { title: 'Propuesta comercial', styles: brandStyles('b4235a') }
        )
      )
  }
]
