import { Extension, Mark, Node, mergeAttributes, type Extensions } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import { TextStyle, Color, FontFamily, FontSize } from '@tiptap/extension-text-style'
import Highlight from '@tiptap/extension-highlight'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import Image from '@tiptap/extension-image'
import { Table, TableRow, TableCell, TableHeader } from '@tiptap/extension-table'
import type { DOMOutputSpec } from '@tiptap/pm/model'
import { Gapcursor } from '@tiptap/extensions'
import { PARAGRAPH_DEFAULTS, defaultDocAttrs, defaultPage, type PageSetup } from '@core/documents/model'
import { paragraphInlineStyle, twipsToPx } from '@core/documents/render'

/**
 * Esquema del editor de documentos. Los nombres de nodos, marcas y atributos coinciden con el modelo
 * de `src/core/documents/model.ts`, de modo que el JSON del editor ES el modelo que leen y escriben
 * el lector/escritor de DOCX y la exportación a PDF.
 */

const docDefaults = defaultDocAttrs()

/** Raíz: secciones. Los datos del documento (estilos, encabezado, pie, comentarios…) van en sus atributos. */
export const Doc = Node.create({
  name: 'doc',
  topNode: true,
  content: 'section+',
  addAttributes() {
    return {
      styles: { default: docDefaults.styles },
      header: { default: [] },
      footer: { default: [] },
      comments: { default: [] },
      meta: { default: {} },
      trackChanges: { default: false }
    }
  }
})

export function sectionStyle(page: PageSetup): string {
  const w = page.orientation === 'landscape' ? Math.max(page.width, page.height) : Math.min(page.width, page.height)
  const m = page.margins
  return [
    `width:${twipsToPx(w)}px`,
    `padding:${twipsToPx(m.top)}px ${twipsToPx(m.right)}px ${twipsToPx(m.bottom)}px ${twipsToPx(m.left)}px`
  ].join(';')
}

/** Sección: un bloque de páginas con la misma configuración de papel y márgenes. */
export const Section = Node.create({
  name: 'section',
  content: 'block+',
  isolating: true,
  defining: true,
  addAttributes() {
    return { page: { default: defaultPage(), rendered: false } }
  },
  parseHTML() {
    return [{ tag: 'section.de-section' }]
  },
  renderHTML({ node }) {
    return ['section', { class: 'de-section', style: sectionStyle(node.attrs['page'] as PageSetup) }, 0]
  }
})

/** Párrafo con estilo y formato directo (sangrías, espaciado, interlineado, alineación, marcador). */
export const Paragraph = Node.create({
  name: 'paragraph',
  group: 'block',
  content: 'inline*',
  priority: 1000,
  addAttributes() {
    const attr = (key: keyof typeof PARAGRAPH_DEFAULTS) => ({ default: PARAGRAPH_DEFAULTS[key], rendered: false })
    return {
      styleId: {
        default: 'Normal',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-style') ?? headingStyleFromTag(el.tagName),
        rendered: false
      },
      textAlign: {
        default: null,
        parseHTML: (el: HTMLElement) => {
          const v = el.style.textAlign
          return v === 'center' || v === 'right' || v === 'justify' ? v : null
        },
        rendered: false
      },
      indentLeft: attr('indentLeft'),
      indentRight: attr('indentRight'),
      firstLine: attr('firstLine'),
      lineHeight: attr('lineHeight'),
      spaceBefore: attr('spaceBefore'),
      spaceAfter: attr('spaceAfter'),
      bid: attr('bid')
    }
  },
  parseHTML() {
    return [{ tag: 'p' }, { tag: 'h1' }, { tag: 'h2' }, { tag: 'h3' }, { tag: 'h4' }, { tag: 'h5' }, { tag: 'h6' }]
  },
  renderHTML({ node }) {
    const style = paragraphInlineStyle(node.attrs)
    return [
      'p',
      {
        'data-style': node.attrs['styleId'],
        ...(node.attrs['bid'] ? { id: node.attrs['bid'] } : {}),
        ...(style ? { style } : {})
      },
      0
    ]
  }
})

function headingStyleFromTag(tag: string): string {
  const t = tag.toLowerCase()
  if (t === 'h1') return 'Heading1'
  if (t === 'h2') return 'Heading2'
  if (t === 'h3' || t === 'h4' || t === 'h5' || t === 'h6') return 'Heading3'
  return 'Normal'
}

export const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  selectable: true,
  parseHTML() {
    return [{ tag: 'div.de-pagebreak' }]
  },
  renderHTML() {
    return ['div', { class: 'de-pagebreak', 'data-label': 'Salto de página', contenteditable: 'false' }]
  }
})

/** Nota al pie: un número volado; su texto se edita en la lista de notas. */
export const Footnote = Node.create({
  name: 'footnote',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { text: { default: '' } }
  },
  parseHTML() {
    return [{ tag: 'sup.de-fn', getAttrs: (el: HTMLElement) => ({ text: el.getAttribute('title') ?? '' }) }]
  },
  renderHTML({ node }) {
    return ['sup', { class: 'de-fn de-fn-live', title: node.attrs['text'] || 'Nota al pie' }]
  }
})

/** Campo de número de página / total (en encabezados y pies). */
export const Field = Node.create({
  name: 'field',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() {
    return { kind: { default: 'page' } }
  },
  renderHTML({ node }) {
    return ['span', { class: `de-field de-field-${node.attrs['kind']}` }, node.attrs['kind'] === 'pages' ? '#' : '#']
  }
})

/** Índice generado a partir de los títulos. */
export const Toc = Node.create({
  name: 'toc',
  group: 'block',
  atom: true,
  selectable: true,
  addAttributes() {
    return { entries: { default: [] } }
  },
  parseHTML() {
    return [{ tag: 'div.de-toc' }]
  },
  renderHTML({ node }) {
    const entries = (node.attrs['entries'] as { text: string; level: number; bid: string; page?: number }[]) ?? []
    return [
      'div',
      { class: 'de-toc', contenteditable: 'false' },
      ['div', { class: 'de-toc-title' }, 'Índice'],
      ...(entries.length
        ? entries.map((e) => [
            'a',
            { href: `#${e.bid}`, style: `padding-left:${(e.level - 1) * 14}pt` },
            ['span', {}, e.text],
            ['span', { class: 'de-toc-leader' }],
            ['span', {}, e.page ? String(e.page) : '']
          ])
        : [['div', { class: 'de-toc-empty' }, 'Añade títulos (Título 1, 2 o 3) y pulsa «Actualizar índice».']])
    ] as unknown as DOMOutputSpec
  }
})

/* ── Marcas de revisión ────────────────────────────────────────────────── */

export const CommentMark = Mark.create({
  name: 'comment',
  inclusive: false,
  excludes: '',
  addAttributes() {
    return { id: { default: null } }
  },
  parseHTML() {
    return [{ tag: 'span[data-comment]', getAttrs: (el: HTMLElement) => ({ id: el.getAttribute('data-comment') }) }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', { class: 'de-comment', 'data-comment': HTMLAttributes['id'] }, 0]
  }
})

const changeAttrs = () => ({ id: { default: null }, author: { default: 'Usuario' }, date: { default: '' } })

export const InsertionMark = Mark.create({
  name: 'insertion',
  inclusive: true,
  addAttributes: changeAttrs,
  parseHTML() {
    return [{ tag: 'ins.de-ins' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['ins', { class: 'de-ins', title: `Insertado por ${HTMLAttributes['author']}` }, 0]
  }
})

export const DeletionMark = Mark.create({
  name: 'deletion',
  inclusive: false,
  addAttributes: changeAttrs,
  parseHTML() {
    return [{ tag: 'del.de-del' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['del', { class: 'de-del', title: `Eliminado por ${HTMLAttributes['author']}` }, 0]
  }
})

/* ── Tablas con color de fondo en celdas ───────────────────────────────── */

const cellBackground = {
  background: {
    default: null,
    parseHTML: (el: HTMLElement) => el.style.backgroundColor || null,
    renderHTML: (attrs: Record<string, unknown>) => (attrs['background'] ? { style: `background:${String(attrs['background'])}` } : {})
  }
}

const Cell = TableCell.extend({
  addAttributes() {
    return { ...this.parent?.(), ...cellBackground }
  }
})
const HeaderCell = TableHeader.extend({
  addAttributes() {
    return { ...this.parent?.(), ...cellBackground }
  }
})

/** Imagen en línea redimensionable, con datos incrustados (data:). */
const InlineImage = Image.extend({
  renderHTML({ HTMLAttributes }) {
    return ['img', mergeAttributes(HTMLAttributes, { draggable: 'true' })]
  }
}).configure({
  inline: true,
  allowBase64: true,
  resize: { enabled: true, alwaysPreserveAspectRatio: true, minWidth: 24, minHeight: 24 }
})

/**
 * Como en Word, cada sección termina en un párrafo: si acaba en una tabla, un índice o un salto
 * de página (no en una lista), se añade uno vacío para poder seguir escribiendo debajo.
 */
export const TrailingParagraph = Extension.create({
  name: 'trailingParagraph',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('astra-trailing-paragraph'),
        appendTransaction: (trs, _old, state) => {
          if (!trs.some((t) => t.docChanged)) return null
          const para = state.schema.nodes['paragraph']!
          const tr = state.tr
          state.doc.forEach((section, offset) => {
            const last = section.lastChild
            if (last && last.type !== para && !/List$/.test(last.type.name)) tr.insert(tr.mapping.map(offset + section.nodeSize - 1), para.create())
          })
          return tr.docChanged ? tr.setMeta('addToHistory', false).setMeta('astraInternal', true) : null
        }
      })
    ]
  }
})

export function documentExtensions(extra: Extensions = []): Extensions {
  return [
    Doc,
    Section,
    Paragraph,
    StarterKit.configure({
      document: false,
      paragraph: false,
      heading: false,
      blockquote: false,
      codeBlock: false,
      code: false,
      horizontalRule: false,
      trailingNode: false,
      gapcursor: false,
      link: { openOnClick: false, autolink: true, protocols: ['http', 'https', 'mailto'], HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer' } }
    }),
    Gapcursor,
    TextStyle,
    Color,
    FontFamily,
    FontSize,
    Highlight.configure({ multicolor: true }),
    Subscript,
    Superscript,
    InlineImage,
    Table.configure({ resizable: true, allowTableNodeSelection: true }),
    TableRow,
    Cell,
    HeaderCell,
    PageBreak,
    Footnote,
    Field,
    Toc,
    CommentMark,
    InsertionMark,
    DeletionMark,
    TrailingParagraph,
    ...extra
  ]
}
