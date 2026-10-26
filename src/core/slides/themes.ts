import { newId, para, slideHeight, slideWidth, textBody, type LayoutId, type Presentation, type ShapeElement, type Slide, type Theme } from './model'

/**
 * Temas profesionales (paleta + fuentes) y diseños de diapositiva.
 * Las fuentes son de Windows (instaladas con el sistema o con Office) para que PowerPoint
 * muestre lo mismo que Astra Archives.
 */
export const THEMES: Theme[] = [
  {
    id: 'astra',
    name: 'Astra',
    fonts: { heading: 'Segoe UI Semibold', body: 'Segoe UI' },
    colors: {
      dk1: '1D2130', lt1: 'FFFFFF', dk2: '2E3A59', lt2: 'F1F3F8',
      accent1: '5B5BD6', accent2: 'D6409F', accent3: '12A594', accent4: 'F5A524', accent5: '3E63DD', accent6: 'E5484D',
      hlink: '3E63DD', folHlink: '8E4EC6'
    }
  },
  {
    id: 'medianoche',
    name: 'Medianoche',
    fonts: { heading: 'Segoe UI Semibold', body: 'Segoe UI' },
    colors: {
      dk1: 'F4F5F8', lt1: '141725', dk2: 'C9CEE0', lt2: '20253A',
      accent1: '7C83FF', accent2: '36C2B4', accent3: 'FFB547', accent4: 'FF6B8B', accent5: '5AA9FF', accent6: 'B48CFF',
      hlink: '8AB4FF', folHlink: 'C3A6FF'
    }
  },
  {
    id: 'terracota',
    name: 'Terracota',
    fonts: { heading: 'Georgia', body: 'Segoe UI' },
    colors: {
      dk1: '2B211C', lt1: 'FBF7F2', dk2: '5A3E31', lt2: 'F1E7DC',
      accent1: 'C2593A', accent2: 'E09F3E', accent3: '6B8F71', accent4: '8C5E58', accent5: '3E6A8A', accent6: 'B7A389',
      hlink: 'A64B2A', folHlink: '7A5C61'
    }
  },
  {
    id: 'bosque',
    name: 'Bosque',
    fonts: { heading: 'Bahnschrift', body: 'Segoe UI' },
    colors: {
      dk1: '17271F', lt1: 'FFFFFF', dk2: '24493A', lt2: 'EEF4EF',
      accent1: '2F7D5B', accent2: '8BBF3F', accent3: 'D9A441', accent4: '4E8FA3', accent5: '8A6F4D', accent6: 'C65D4A',
      hlink: '2F7D5B', folHlink: '6D597A'
    }
  },
  {
    id: 'oceano',
    name: 'Océano',
    fonts: { heading: 'Calibri Light', body: 'Calibri' },
    colors: {
      dk1: '0F2537', lt1: 'FFFFFF', dk2: '15476B', lt2: 'EAF3FA',
      accent1: '0E7AC4', accent2: '18B5C9', accent3: '3BC48F', accent4: 'F2B134', accent5: '6C63D9', accent6: 'EF6F5E',
      hlink: '0E7AC4', folHlink: '6C63D9'
    }
  },
  {
    id: 'editorial',
    name: 'Editorial',
    fonts: { heading: 'Cambria', body: 'Calibri' },
    colors: {
      dk1: '111111', lt1: 'FFFFFF', dk2: '3A3A3A', lt2: 'F3F1EE',
      accent1: 'D7263D', accent2: '1B1B1B', accent3: '8F8F8F', accent4: 'F4B942', accent5: '2E86AB', accent6: '6A4C93',
      hlink: 'D7263D', folHlink: '6A4C93'
    }
  },
  {
    id: 'corporativo',
    name: 'Corporativo',
    fonts: { heading: 'Arial', body: 'Arial' },
    colors: {
      dk1: '1B2A41', lt1: 'FFFFFF', dk2: '0C1B33', lt2: 'EDF0F5',
      accent1: '1F4E89', accent2: 'C9A227', accent3: '4F86C6', accent4: '7A8BA6', accent5: '2A9D8F', accent6: 'D1495B',
      hlink: '1F4E89', folHlink: '7A8BA6'
    }
  },
  {
    id: 'pastel',
    name: 'Pastel',
    fonts: { heading: 'Trebuchet MS', body: 'Segoe UI' },
    colors: {
      dk1: '33313B', lt1: 'FFFDF9', dk2: '55506A', lt2: 'F6F1FA',
      accent1: '9B8AFB', accent2: 'F59EB5', accent3: '7DD3B0', accent4: 'FCC97A', accent5: '7FB7F5', accent6: 'F28C76',
      hlink: '6F5BEA', folHlink: 'B0679A'
    }
  }
]

export const DEFAULT_THEME = THEMES[0]!

export function themeById(id: string): Theme | undefined {
  return THEMES.find((t) => t.id === id)
}

/** Nombres visibles de los diseños (los mismos que se escriben en el PPTX). */
export const LAYOUT_NAMES: Record<LayoutId, string> = {
  title: 'Título',
  'title-content': 'Título y contenido',
  'two-content': 'Dos columnas',
  'title-only': 'Solo título',
  section: 'Encabezado de sección',
  picture: 'Imagen con título',
  blank: 'En blanco',
  custom: 'Personalizado'
}

/** Diseños que se ofrecen al crear una diapositiva. */
export const PICKABLE_LAYOUTS: LayoutId[] = ['title', 'title-content', 'two-content', 'title-only', 'section', 'picture', 'blank']

function ph(role: ShapeElement['placeholder'], x: number, y: number, w: number, h: number, body: ShapeElement['text']): ShapeElement {
  return {
    id: newId(),
    kind: 'shape',
    geom: 'rect',
    x,
    y,
    w,
    h,
    rot: 0,
    fill: { type: 'none' },
    line: { type: 'none' },
    textBox: true,
    placeholder: role,
    text: body
  }
}

const titleBody = (size: number, align: 'left' | 'center', anchor: 'top' | 'middle' | 'bottom', prompt = '') =>
  textBody([para(prompt, { align })], {
    anchor,
    autofit: 'none',
    defaults: { size, font: '+mj-lt', color: 'tx1' }
  })

const contentBody = (size: number, bullets = true) =>
  textBody([para('', { bullet: bullets ? 'bullet' : 'none' })], {
    anchor: 'top',
    autofit: 'none',
    defaults: { size, font: '+mn-lt', color: 'tx1' }
  })

/**
 * Marcadores de posición de un diseño, colocados según el tamaño de la diapositiva.
 * Las medidas se calculan en proporción para que funcionen en 16:9 y 4:3.
 */
export function layoutPlaceholders(layout: LayoutId, size: Presentation['size']): ShapeElement[] {
  const W = slideWidth({ size })
  const H = slideHeight({ size })
  const mx = W * 0.07
  const cw = W - mx * 2
  switch (layout) {
    case 'title':
      return [
        ph('title', mx, H * 0.27, cw, H * 0.26, titleBody(48, 'center', 'bottom')),
        { ...ph('subTitle', mx, H * 0.56, cw, H * 0.14, textBody([para('', { align: 'center' })], { anchor: 'top', autofit: 'none', defaults: { size: 22, font: '+mn-lt', color: 'tx2' } })) }
      ]
    case 'title-content':
      return [ph('title', mx, H * 0.07, cw, H * 0.16, titleBody(34, 'left', 'bottom')), ph('body', mx, H * 0.27, cw, H * 0.64, contentBody(22))]
    case 'two-content': {
      const gap = W * 0.04
      const col = (cw - gap) / 2
      return [
        ph('title', mx, H * 0.07, cw, H * 0.16, titleBody(34, 'left', 'bottom')),
        ph('body', mx, H * 0.27, col, H * 0.64, contentBody(20)),
        ph('body', mx + col + gap, H * 0.27, col, H * 0.64, contentBody(20))
      ]
    }
    case 'title-only':
      return [ph('title', mx, H * 0.07, cw, H * 0.16, titleBody(34, 'left', 'bottom'))]
    case 'section':
      return [
        ph('title', mx, H * 0.36, cw, H * 0.2, titleBody(44, 'left', 'bottom')),
        ph('body', mx, H * 0.58, cw, H * 0.12, textBody([para('')], { anchor: 'top', autofit: 'none', defaults: { size: 20, font: '+mn-lt', color: 'tx2' } }))
      ]
    case 'picture':
      return [
        ph('title', mx, H * 0.07, cw, H * 0.14, titleBody(30, 'left', 'bottom')),
        ph('pic', mx, H * 0.25, cw, H * 0.58, undefined),
        ph('body', mx, H * 0.85, cw, H * 0.09, textBody([para('')], { anchor: 'top', autofit: 'none', defaults: { size: 16, font: '+mn-lt', color: 'tx2' } }))
      ].map((e) => (e.placeholder === 'pic' ? { ...e, textBox: false, text: undefined } : e))
    default:
      return []
  }
}

/** Diapositiva nueva con los marcadores de su diseño. */
export function newSlide(layout: LayoutId, size: Presentation['size']): Slide {
  return { id: newId('s'), layout, elements: layoutPlaceholders(layout, size), notes: '' }
}

/** Texto de ayuda que se muestra (solo al editar) en un marcador vacío. */
export function placeholderPrompt(role: ShapeElement['placeholder']): string {
  switch (role) {
    case 'title':
      return 'Haz clic para añadir un título'
    case 'subTitle':
      return 'Haz clic para añadir un subtítulo'
    case 'body':
      return 'Haz clic para añadir texto'
    case 'pic':
      return 'Haz doble clic para insertar una imagen'
    default:
      return ''
  }
}
