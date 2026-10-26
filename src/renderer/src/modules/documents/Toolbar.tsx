import { useEditorState, type Editor } from '@tiptap/react'
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Baseline,
  Bold,
  Columns3,
  FileText,
  Footprints,
  Highlighter,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListTree,
  MessageSquarePlus,
  PanelRight,
  Plus,
  Redo2,
  Rows3,
  Scissors,
  Search,
  SeparatorHorizontal,
  Strikethrough,
  Subscript,
  Superscript,
  Table2,
  Trash2,
  Underline,
  Undo2,
  ArrowUpToLine,
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  Merge,
  Split,
  PaintBucket,
  GitPullRequestArrow
} from 'lucide-react'
import { STYLE_IDS, STYLE_LABELS, docAttrs, type PMNode, type StyleId } from '@core/documents/model'
import { ColorGrid, Dropdown, GridPicker, HIGHLIGHTS, MenuList, ToolButton, ToolGroup, ToolSelect, ToolSeparator } from '../common/ui'

export const FONTS = ['Calibri', 'Cambria', 'Arial', 'Times New Roman', 'Georgia', 'Verdana', 'Segoe UI', 'Courier New']
export const SIZES = ['8', '9', '10', '10.5', '11', '12', '14', '16', '18', '20', '24', '28', '32', '36', '48', '72']

export type DocDialog = 'pageSetup' | 'headerFooter' | 'link' | 'comment' | 'compare'

export interface ToolbarProps {
  editor: Editor
  onDialog: (d: DocDialog) => void
  onInsertImage: () => void
  onInsertToc: () => void
  onInsertFootnote: () => void
  onFind: (replace: boolean) => void
  panelOpen: boolean
  onTogglePanel: () => void
  trackChanges: boolean
  onToggleTrack: () => void
}

export function Toolbar(p: ToolbarProps) {
  const { editor } = p
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const para = e.getAttributes('paragraph')
      const ts = e.getAttributes('textStyle')
      const styleDef = docAttrs({ type: 'doc', attrs: e.state.doc.attrs } as PMNode).styles[String(para['styleId'] ?? 'Normal') as StyleId]
      return {
        canUndo: e.can().undo(),
        canRedo: e.can().redo(),
        bold: e.isActive('bold'),
        italic: e.isActive('italic'),
        underline: e.isActive('underline'),
        strike: e.isActive('strike'),
        sub: e.isActive('subscript'),
        sup: e.isActive('superscript'),
        link: e.isActive('link'),
        bullet: e.isActive('bulletList'),
        ordered: e.isActive('orderedList'),
        inList: e.isActive('listItem'),
        inTable: e.isActive('table'),
        styleId: String(para['styleId'] ?? 'Normal') as StyleId,
        // Alineación efectiva: la del párrafo o, si no tiene, la de su estilo (p. ej. «Cita» va centrada).
        align: (para['textAlign'] as string | null) ?? styleDef?.align ?? 'left',
        styleAlign: styleDef?.align ?? 'left',
        lineHeight: (para['lineHeight'] as string | null) ?? '',
        font: (ts['fontFamily'] as string | undefined) ?? '',
        size: ts['fontSize'] ? String(Number.parseFloat(String(ts['fontSize']))) : '',
        color: (ts['color'] as string | undefined) ?? null,
        highlight: (e.getAttributes('highlight')['color'] as string | undefined) ?? null,
        hasSelection: !e.state.selection.empty
      }
    }
  })
  const chain = () => editor.chain().focus()
  const setPara = (attrs: Record<string, unknown>) => chain().updateAttributes('paragraph', attrs).run()
  // Si la alineación elegida es la del estilo, se quita la directa; si no, se pone (antes «Alinear a la
  // izquierda» quitaba la directa y un párrafo de estilo centrado seguía centrado).
  const setAlign = (a: 'left' | 'center' | 'right' | 'justify') => setPara({ textAlign: a === s.styleAlign ? null : a })

  const indent = (dir: 1 | -1) => {
    if (s.inList) {
      if (dir > 0) chain().sinkListItem('listItem').run()
      else chain().liftListItem('listItem').run()
      return
    }
    const cur = Number(editor.getAttributes('paragraph')['indentLeft'] ?? 0)
    setPara({ indentLeft: Math.max(0, cur + dir * 36) || null })
  }

  return (
    <div className="tb" role="toolbar" aria-label="Formato del documento">
      <ToolGroup label="Historial">
        <ToolButton label="Deshacer" shortcut="Ctrl Z" disabled={!s.canUndo} onClick={() => chain().undo().run()}>
          <Undo2 size={16} />
        </ToolButton>
        <ToolButton label="Rehacer" shortcut="Ctrl Y" disabled={!s.canRedo} onClick={() => chain().redo().run()}>
          <Redo2 size={16} />
        </ToolButton>
      </ToolGroup>
      <ToolSeparator />
      <ToolGroup label="Estilo y fuente">
        <ToolSelect
          label="Estilo de párrafo"
          value={s.styleId}
          width={118}
          options={STYLE_IDS.map((id) => ({ value: id, label: STYLE_LABELS[id] }))}
          onChange={(v) => setPara({ styleId: v })}
        />
        <ToolSelect
          label="Fuente"
          value={s.font}
          width={124}
          options={[{ value: '', label: 'Fuente del estilo' }, ...FONTS.map((f) => ({ value: f, label: f, style: { fontFamily: f } }))]}
          onChange={(v) => (v ? chain().setFontFamily(v).run() : chain().unsetFontFamily().run())}
        />
        <ToolSelect
          label="Tamaño de fuente"
          value={s.size}
          width={62}
          options={[{ value: '', label: 'Auto' }, ...SIZES.map((z) => ({ value: z, label: z }))]}
          onChange={(v) => (v ? chain().setFontSize(`${v}pt`).run() : chain().unsetFontSize().run())}
        />
      </ToolGroup>
      <ToolSeparator />
      <ToolGroup label="Formato de texto">
        <ToolButton label="Negrita" shortcut="Ctrl B" active={s.bold} onClick={() => chain().toggleBold().run()}>
          <Bold size={16} />
        </ToolButton>
        <ToolButton label="Cursiva" shortcut="Ctrl I" active={s.italic} onClick={() => chain().toggleItalic().run()}>
          <Italic size={16} />
        </ToolButton>
        <ToolButton label="Subrayado" shortcut="Ctrl U" active={s.underline} onClick={() => chain().toggleUnderline().run()}>
          <Underline size={16} />
        </ToolButton>
        <ToolButton label="Tachado" active={s.strike} onClick={() => chain().toggleStrike().run()}>
          <Strikethrough size={16} />
        </ToolButton>
        <ToolButton label="Subíndice" active={s.sub} onClick={() => chain().toggleSubscript().run()}>
          <Subscript size={16} />
        </ToolButton>
        <ToolButton label="Superíndice" active={s.sup} onClick={() => chain().toggleSuperscript().run()}>
          <Superscript size={16} />
        </ToolButton>
        <Dropdown
          label="Color del texto"
          trigger={
            <span className="de-color-trigger">
              <Baseline size={16} />
              <i style={{ background: s.color ?? 'var(--text)' }} />
            </span>
          }
        >
          {(close) => (
            <ColorGrid
              value={s.color}
              noneLabel="Automático"
              onPick={(c) => {
                if (c) chain().setColor(c).run()
                else chain().unsetColor().run()
                close()
              }}
            />
          )}
        </Dropdown>
        <Dropdown
          label="Color de resaltado"
          trigger={
            <span className="de-color-trigger">
              <Highlighter size={16} />
              <i style={{ background: s.highlight ?? '#ffff00' }} />
            </span>
          }
        >
          {(close) => (
            <ColorGrid
              colors={HIGHLIGHTS}
              value={s.highlight}
              noneLabel="Sin resaltado"
              onPick={(c) => {
                if (c) chain().setHighlight({ color: c }).run()
                else chain().unsetHighlight().run()
                close()
              }}
            />
          )}
        </Dropdown>
      </ToolGroup>
      <ToolSeparator />
      <ToolGroup label="Párrafo">
        <ToolButton label="Alinear a la izquierda" active={s.align === 'left'} onClick={() => setAlign('left')}>
          <AlignLeft size={16} />
        </ToolButton>
        <ToolButton label="Centrar" active={s.align === 'center'} onClick={() => setAlign('center')}>
          <AlignCenter size={16} />
        </ToolButton>
        <ToolButton label="Alinear a la derecha" active={s.align === 'right'} onClick={() => setAlign('right')}>
          <AlignRight size={16} />
        </ToolButton>
        <ToolButton label="Justificar" active={s.align === 'justify'} onClick={() => setAlign('justify')}>
          <AlignJustify size={16} />
        </ToolButton>
        <Dropdown label="Interlineado y espaciado" trigger={<Rows3 size={16} />}>
          {(close) => (
            <MenuList
              items={[
                ...['1', '1.15', '1.5', '2'].map((v) => ({
                  label: `Interlineado ${v.replace('.', ',')}`,
                  active: s.lineHeight === v,
                  onSelect: () => {
                    setPara({ lineHeight: v })
                    close()
                  }
                })),
                { label: 'Interlineado del estilo', active: !s.lineHeight, onSelect: () => (setPara({ lineHeight: null }), close()) },
                'sep',
                { label: 'Añadir espacio antes', onSelect: () => (setPara({ spaceBefore: 12 }), close()) },
                { label: 'Añadir espacio después', onSelect: () => (setPara({ spaceAfter: 12 }), close()) },
                { label: 'Quitar espacios añadidos', onSelect: () => (setPara({ spaceBefore: null, spaceAfter: null }), close()) },
                'sep',
                { label: 'Sangría de primera línea', onSelect: () => (setPara({ firstLine: 36 }), close()) },
                { label: 'Sin sangría de primera línea', onSelect: () => (setPara({ firstLine: null }), close()) }
              ]}
            />
          )}
        </Dropdown>
        <ToolButton label="Lista con viñetas" active={s.bullet} onClick={() => chain().toggleBulletList().run()}>
          <List size={16} />
        </ToolButton>
        <ToolButton label="Lista numerada" active={s.ordered} onClick={() => chain().toggleOrderedList().run()}>
          <ListOrdered size={16} />
        </ToolButton>
        <ToolButton label="Reducir sangría" shortcut="Mayús Tab" onClick={() => indent(-1)}>
          <IndentDecrease size={16} />
        </ToolButton>
        <ToolButton label="Aumentar sangría" shortcut="Tab" onClick={() => indent(1)}>
          <IndentIncrease size={16} />
        </ToolButton>
      </ToolGroup>
      <ToolSeparator />
      <ToolGroup label="Insertar">
        <Dropdown label="Insertar tabla" trigger={<Table2 size={16} />}>
          {(close) => (
            <GridPicker
              onPick={(rows, cols) => {
                chain().insertTable({ rows, cols, withHeaderRow: false }).run()
                close()
              }}
            />
          )}
        </Dropdown>
        <ToolButton label="Insertar imagen" onClick={p.onInsertImage}>
          <ImagePlus size={16} />
        </ToolButton>
        <ToolButton label={s.link ? 'Editar enlace' : 'Insertar enlace'} active={s.link} onClick={() => p.onDialog('link')}>
          <Link2 size={16} />
        </ToolButton>
        <Dropdown label="Más elementos" trigger={<Plus size={16} />}>
          {(close) => (
            <MenuList
              items={[
                { label: 'Salto de página', hint: 'Ctrl Intro', icon: <SeparatorHorizontal size={15} />, onSelect: () => (chain().insertContent({ type: 'pageBreak' }).run(), close()) },
                { label: 'Nota al pie', icon: <Footprints size={15} />, onSelect: () => (p.onInsertFootnote(), close()) },
                { label: 'Índice', icon: <ListTree size={15} />, onSelect: () => (p.onInsertToc(), close()) },
                { label: 'Comentario', icon: <MessageSquarePlus size={15} />, disabled: !s.hasSelection, onSelect: () => (p.onDialog('comment'), close()) }
              ]}
            />
          )}
        </Dropdown>
      </ToolGroup>
      {s.inTable && (
        <>
          <ToolSeparator />
          <ToolGroup label="Tabla">
            <Dropdown label="Filas y columnas" trigger={<Columns3 size={16} />}>
              {(close) => (
                <MenuList
                  items={[
                    { label: 'Insertar fila encima', icon: <ArrowUpToLine size={15} />, onSelect: () => (chain().addRowBefore().run(), close()) },
                    { label: 'Insertar fila debajo', icon: <ArrowDownToLine size={15} />, onSelect: () => (chain().addRowAfter().run(), close()) },
                    { label: 'Insertar columna a la izquierda', icon: <ArrowLeftToLine size={15} />, onSelect: () => (chain().addColumnBefore().run(), close()) },
                    { label: 'Insertar columna a la derecha', icon: <ArrowRightToLine size={15} />, onSelect: () => (chain().addColumnAfter().run(), close()) },
                    'sep',
                    { label: 'Combinar celdas', icon: <Merge size={15} />, onSelect: () => (chain().mergeCells().run(), close()) },
                    { label: 'Dividir celda', icon: <Split size={15} />, onSelect: () => (chain().splitCell().run(), close()) },
                    { label: 'Fila de encabezado', onSelect: () => (chain().toggleHeaderRow().run(), close()) },
                    'sep',
                    { label: 'Eliminar fila', icon: <Trash2 size={15} />, onSelect: () => (chain().deleteRow().run(), close()) },
                    { label: 'Eliminar columna', icon: <Trash2 size={15} />, onSelect: () => (chain().deleteColumn().run(), close()) },
                    { label: 'Eliminar tabla', icon: <Scissors size={15} />, onSelect: () => (chain().deleteTable().run(), close()) }
                  ]}
                />
              )}
            </Dropdown>
            <Dropdown label="Color de celda" trigger={<PaintBucket size={16} />}>
              {(close) => (
                <ColorGrid
                  noneLabel="Sin relleno"
                  onPick={(c) => {
                    chain().setCellAttribute('background', c).run()
                    close()
                  }}
                />
              )}
            </Dropdown>
          </ToolGroup>
        </>
      )}
      <ToolSeparator />
      <ToolGroup label="Página">
        <Dropdown label="Página" trigger={<FileText size={16} />}>
          {(close) => (
            <MenuList
              items={[
                { label: 'Configurar página…', onSelect: () => (p.onDialog('pageSetup'), close()) },
                { label: 'Encabezado y pie de página…', onSelect: () => (p.onDialog('headerFooter'), close()) }
              ]}
            />
          )}
        </Dropdown>
        <ToolButton label="Buscar y reemplazar" shortcut="Ctrl F" onClick={() => p.onFind(false)}>
          <Search size={16} />
        </ToolButton>
      </ToolGroup>
      <div style={{ flex: 1 }} />
      <ToolGroup label="Revisión">
        <ToolButton label={p.trackChanges ? 'Desactivar el control de cambios' : 'Activar el control de cambios'} active={p.trackChanges} onClick={p.onToggleTrack} wide>
          <GitPullRequestArrow size={16} />
          <span className="de-tb-text">Control de cambios</span>
        </ToolButton>
        <ToolButton label="Panel de revisión" active={p.panelOpen} onClick={p.onTogglePanel}>
          <PanelRight size={16} />
        </ToolButton>
      </ToolGroup>
    </div>
  )
}
