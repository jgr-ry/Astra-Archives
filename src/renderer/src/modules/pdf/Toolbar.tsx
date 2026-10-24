import { useEffect, useState } from 'react'
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Circle,
  Eraser,
  Highlighter,
  Image as ImageIcon,
  LayoutGrid,
  Lock,
  Maximize2,
  Minus,
  MousePointer2,
  PanelLeft,
  PenLine,
  Pencil,
  Redo2,
  Search,
  Shapes,
  Signature,
  Square,
  StickyNote,
  Strikethrough,
  Type,
  Underline,
  Undo2,
  Wrench,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import { hexOf } from '@core/pdf/annotations'
import type { Color } from '@core/pdf/types'
import { ColorGrid, Dropdown, MenuList, ToolButton, ToolSeparator } from '../common/ui'
import type { Tool, ToolStyle } from './context'

export type Action =
  | 'organize'
  | 'merge'
  | 'split'
  | 'stamp'
  | 'watermark'
  | 'ocr'
  | 'security'
  | 'compress'
  | 'png'
  | 'images'
  | 'compare'
  | 'text'
  | 'tables'
  | 'batch'
  | 'props'
  | 'flatten'

const MARKUP: { tool: Tool; label: string; icon: React.ReactNode }[] = [
  { tool: 'highlight', label: 'Resaltar texto', icon: <Highlighter size={16} /> },
  { tool: 'underline', label: 'Subrayar texto', icon: <Underline size={16} /> },
  { tool: 'strikeout', label: 'Tachar texto', icon: <Strikethrough size={16} /> }
]
const SHAPES: { tool: Tool; label: string; icon: React.ReactNode }[] = [
  { tool: 'rect', label: 'Rectángulo', icon: <Square size={16} /> },
  { tool: 'ellipse', label: 'Elipse', icon: <Circle size={16} /> },
  { tool: 'arrow', label: 'Flecha', icon: <ArrowUpRight size={16} /> },
  { tool: 'line', label: 'Línea', icon: <Minus size={16} /> }
]

const HIGHLIGHT_COLORS = ['#ffeb3b', '#a6f4a0', '#9de6ff', '#ffc4e6', '#ffd59a']

export function Toolbar({
  tool,
  setTool,
  style,
  setStyle,
  readOnly,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  thumbs,
  setThumbs,
  organize,
  current,
  total,
  onGo,
  scale,
  fit,
  onZoom,
  onFit,
  onFind,
  onSignature,
  onImage,
  onAction,
  protectedDoc,
  hasForm,
  flatten
}: {
  tool: Tool
  setTool: (t: Tool) => void
  style: ToolStyle
  setStyle: (s: Partial<ToolStyle>) => void
  readOnly: boolean
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  thumbs: boolean
  setThumbs: (v: boolean) => void
  organize: boolean
  current: number
  total: number
  onGo: (n: number) => void
  scale: number
  fit: boolean
  onZoom: (dir: 1 | -1) => void
  onFit: () => void
  onFind: () => void
  onSignature: () => void
  onImage: () => void
  onAction: (a: Action) => void
  protectedDoc: boolean
  hasForm: boolean
  flatten: boolean
}) {
  const markup = MARKUP.find((m) => m.tool === tool) ?? MARKUP[0]!
  const shape = SHAPES.find((m) => m.tool === tool) ?? SHAPES[0]!
  const isMarkup = MARKUP.some((m) => m.tool === tool)
  const isShape = SHAPES.some((m) => m.tool === tool)
  const t = (id: Tool) => () => setTool(tool === id ? 'select' : id)
  const showStroke = ['ink', 'rect', 'ellipse', 'line', 'arrow'].includes(tool)
  const showColor = !['select', 'redact', 'place'].includes(tool)
  const colors = tool === 'highlight' ? HIGHLIGHT_COLORS : undefined

  return (
    <div className="pdf-toolbar pe-toolbar" role="toolbar" aria-label="Herramientas del PDF">
      <ToolButton label="Mostrar miniaturas" active={thumbs} onClick={() => setThumbs(!thumbs)}>
        <PanelLeft size={16} />
      </ToolButton>
      <ToolButton label="Organizar páginas" active={organize} onClick={() => onAction('organize')}>
        <LayoutGrid size={16} />
      </ToolButton>
      {!readOnly && (
        <>
          <ToolSeparator />
          <ToolButton label="Deshacer" shortcut="Ctrl Z" disabled={!canUndo} onClick={onUndo}>
            <Undo2 size={16} />
          </ToolButton>
          <ToolButton label="Rehacer" shortcut="Ctrl Y" disabled={!canRedo} onClick={onRedo}>
            <Redo2 size={16} />
          </ToolButton>
          <ToolSeparator />
          <ToolButton label="Seleccionar" shortcut="Esc" active={tool === 'select'} onClick={() => setTool('select')}>
            <MousePointer2 size={16} />
          </ToolButton>
          <ToolButton label={markup.label} active={isMarkup} onClick={() => setTool(isMarkup ? 'select' : markup.tool)}>
            {markup.icon}
          </ToolButton>
          <Dropdown label="Más marcas de texto" trigger={<span className="pe-mini" />} showChevron>
            {(close) => <MenuList items={MARKUP.map((m) => ({ label: m.label, icon: m.icon, active: tool === m.tool, onSelect: () => (setTool(m.tool), close()) }))} />}
          </Dropdown>
          <ToolButton label="Dibujar a mano alzada" active={tool === 'ink'} onClick={t('ink')}>
            <Pencil size={16} />
          </ToolButton>
          <ToolButton label="Cuadro de texto" active={tool === 'text'} onClick={t('text')}>
            <Type size={16} />
          </ToolButton>
          <ToolButton label="Nota" active={tool === 'note'} onClick={t('note')}>
            <StickyNote size={16} />
          </ToolButton>
          <ToolButton label={shape.label} active={isShape} onClick={() => setTool(isShape ? 'select' : shape.tool)}>
            {isShape ? shape.icon : <Shapes size={16} />}
          </ToolButton>
          <Dropdown label="Formas" trigger={<span className="pe-mini" />} showChevron>
            {(close) => <MenuList items={SHAPES.map((m) => ({ label: m.label, icon: m.icon, active: tool === m.tool, onSelect: () => (setTool(m.tool), close()) }))} />}
          </Dropdown>
          <ToolButton label="Firmar" active={tool === 'place'} onClick={onSignature}>
            <Signature size={16} />
          </ToolButton>
          <ToolButton label="Insertar imagen" onClick={onImage}>
            <ImageIcon size={16} />
          </ToolButton>
          <ToolButton label="Redactar (eliminar contenido)" active={tool === 'redact'} onClick={t('redact')}>
            <Eraser size={16} />
          </ToolButton>
          {showColor && (
            <Dropdown label="Color" trigger={<span className="pe-swatch" style={{ background: hexOf(style.color) }} />}>
              {(close) => (
                <ColorGrid
                  colors={colors}
                  value={hexOf(style.color)}
                  onPick={(c) => {
                    if (c) setStyle({ color: hexToColor(c) })
                    close()
                  }}
                />
              )}
            </Dropdown>
          )}
          {showStroke && (
            <Dropdown label="Grosor" trigger={<PenLine size={16} />}>
              {(close) => (
                <MenuList
                  items={[1, 2, 3, 5, 8].map((w) => ({
                    label: `${w} pt`,
                    active: style.width === w,
                    icon: <span className="pe-stroke" style={{ height: Math.min(8, w) }} />,
                    onSelect: () => (setStyle({ width: w }), close())
                  }))}
                />
              )}
            </Dropdown>
          )}
          {(tool === 'rect' || tool === 'ellipse') && (
            <Dropdown label="Relleno" trigger={<span className="pe-swatch is-fill" style={{ background: style.fill ? hexOf(style.fill) : 'transparent' }} />}>
              {(close) => (
                <ColorGrid
                  value={style.fill ? hexOf(style.fill) : null}
                  noneLabel="Sin relleno"
                  onPick={(c) => {
                    setStyle({ fill: c ? hexToColor(c) : null })
                    close()
                  }}
                />
              )}
            </Dropdown>
          )}
          {tool === 'text' && (
            <select className="tb-select" aria-label="Tamaño del texto" value={style.size} onChange={(e) => setStyle({ size: Number(e.target.value) })}>
              {[8, 9, 10, 11, 12, 14, 16, 18, 24, 32].map((s) => (
                <option key={s} value={s}>
                  {s} pt
                </option>
              ))}
            </select>
          )}
        </>
      )}
      <ToolSeparator />
      <ToolButton label="Buscar" shortcut="Ctrl F" onClick={onFind}>
        <Search size={16} />
      </ToolButton>
      <span className="title" />
      {protectedDoc && (
        <span className="pe-badge" title="Se guardará protegido con contraseña o con restricciones">
          <Lock size={12} /> Protegido
        </span>
      )}
      <ToolButton label="Página anterior" disabled={current <= 1} onClick={() => onGo(Math.max(1, current - 1))}>
        <ChevronUp size={16} />
      </ToolButton>
      <ToolButton label="Página siguiente" disabled={current >= total} onClick={() => onGo(Math.min(total, current + 1))}>
        <ChevronDown size={16} />
      </ToolButton>
      <PageInput current={current} total={total} onGo={onGo} />
      <span className="pe-of">de {total}</span>
      <ToolSeparator />
      <ToolButton label="Alejar" shortcut="Ctrl −" onClick={() => onZoom(-1)}>
        <ZoomOut size={16} />
      </ToolButton>
      <span className="zoom-label" aria-live="polite">
        {Math.round(scale * 100)} %
      </span>
      <ToolButton label="Acercar" shortcut="Ctrl +" onClick={() => onZoom(1)}>
        <ZoomIn size={16} />
      </ToolButton>
      <ToolButton label="Ajustar al ancho" shortcut="Ctrl 0" active={fit} onClick={onFit}>
        <Maximize2 size={15} />
      </ToolButton>
      <ToolSeparator />
      <Dropdown label="Herramientas de PDF" trigger={<><Wrench size={15} /> <span className="pe-tools-label">Herramientas</span></>} width={300}>
        {(close) => (
          <MenuList
            items={[
              ...(!readOnly
                ? ([
                    { label: 'Organizar páginas', onSelect: () => (onAction('organize'), close()) },
                    { label: 'Numerar páginas, encabezado o pie…', onSelect: () => (onAction('stamp'), close()) },
                    { label: 'Marca de agua…', onSelect: () => (onAction('watermark'), close()) },
                    { label: 'Reconocer texto (OCR)…', onSelect: () => (onAction('ocr'), close()) },
                    { label: 'Proteger con contraseña…', onSelect: () => (onAction('security'), close()) },
                    { label: 'Propiedades del documento…', onSelect: () => (onAction('props'), close()) },
                    ...(hasForm ? [{ label: flatten ? 'No aplanar el formulario al guardar' : 'Aplanar el formulario al guardar', active: flatten, onSelect: () => (onAction('flatten'), close()) }] : []),
                    'sep'
                  ] as const)
                : []),
              { label: 'Unir con otros PDF…', onSelect: () => (onAction('merge'), close()) },
              { label: 'Dividir…', onSelect: () => (onAction('split'), close()) },
              { label: 'Comprimir…', onSelect: () => (onAction('compress'), close()) },
              { label: 'Exportar páginas como PNG…', onSelect: () => (onAction('png'), close()) },
              { label: 'Extraer el texto (.txt)…', onSelect: () => (onAction('text'), close()) },
              { label: 'Extraer tablas (.csv)…', hint: 'aprox.', onSelect: () => (onAction('tables'), close()) },
              { label: 'Comparar con otro PDF…', onSelect: () => (onAction('compare'), close()) },
              'sep',
              { label: 'Crear PDF con imágenes…', onSelect: () => (onAction('images'), close()) },
              { label: 'Procesar varios PDF…', onSelect: () => (onAction('batch'), close()) }
            ]}
          />
        )}
      </Dropdown>
    </div>
  )
}

function hexToColor(hex: string): Color {
  const v = parseInt(hex.replace('#', ''), 16)
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]
}

function PageInput({ current, total, onGo }: { current: number; total: number; onGo: (n: number) => void }) {
  const [value, setValue] = useState(String(current))
  useEffect(() => setValue(String(current)), [current])
  return (
    <input
      className="page-input"
      aria-label="Ir a la página"
      value={value}
      inputMode="numeric"
      onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return
        const n = Math.min(total, Math.max(1, Number(value) || 1))
        onGo(n)
        setValue(String(n))
      }}
      onBlur={() => setValue(String(current))}
    />
  )
}
