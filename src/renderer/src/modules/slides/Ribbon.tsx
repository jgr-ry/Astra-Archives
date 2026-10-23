import type { ReactNode } from 'react'
import {
  AArrowDown,
  AArrowUp,
  AlignCenter,
  AlignHorizontalDistributeCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  AlignVerticalDistributeCenter,
  Baseline,
  Bold,
  BringToFront,
  ChartColumn,
  Copy,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  Group,
  ImageDown,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Italic,
  LayoutTemplate,
  List,
  ListOrdered,
  MonitorPlay,
  PaintBucket,
  PenLine,
  Play,
  Plus,
  Presentation as PresentationIcon,
  Redo2,
  RotateCw,
  SendToBack,
  Shapes,
  Strikethrough,
  Table2,
  Trash2,
  Type,
  Underline,
  Undo2,
  Ungroup
} from 'lucide-react'
import { THEME_COLOR_NAMES, cssColor, type Animation, type Color, type DashStyle, type LayoutId, type Presentation, type Slide, type SlideElement, type Theme, type TransitionType, type Direction, type Background } from '@core/slides/model'
import { LAYOUT_NAMES, PICKABLE_LAYOUTS, THEMES, layoutPlaceholders } from '@core/slides/themes'
import { SHAPES, shapePath } from '@core/slides/geometry'
import { cssGradient } from '@core/slides/render'
import type { AlignMode, ZOrder } from '@core/slides/ops'
import type { RunProps } from '@core/slides/edit'
import { ColorGrid, Dropdown, GridPicker, MenuList, ToolButton, ToolGroup, ToolSelect, ToolSeparator } from '../common/ui'

export const FONTS = ['Calibri', 'Calibri Light', 'Segoe UI', 'Segoe UI Semibold', 'Arial', 'Georgia', 'Cambria', 'Bahnschrift', 'Trebuchet MS', 'Verdana', 'Times New Roman', 'Courier New']
export const SIZES = ['10', '12', '14', '16', '18', '20', '24', '28', '32', '36', '40', '44', '54', '60', '72', '96']

export type RibbonTab = 'inicio' | 'insertar' | 'diseno' | 'transiciones' | 'animaciones' | 'presentacion' | 'tabla'

/** Formato que se muestra en la barra (del texto en edición o del primer elemento elegido). */
export interface CurrentFormat {
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  size: string
  font: string
  color: string | null
  align: string
  bullet: string
}

export interface RibbonOps {
  undo(): void
  redo(): void
  newSlide(layout: LayoutId): void
  duplicateSlide(): void
  deleteSlide(): void
  toggleHidden(): void
  setLayout(layout: LayoutId): void
  insertTextBox(): void
  insertShape(geom: string): void
  insertImage(): void
  insertTable(rows: number, cols: number): void
  insertChart(): void
  toggle(mark: 'bold' | 'italic' | 'underline' | 'strike'): void
  run(props: RunProps): void
  growFont(dir: 1 | -1): void
  align(a: 'left' | 'center' | 'right' | 'justify'): void
  bullet(kind: 'bullet' | 'number'): void
  level(d: 1 | -1): void
  fill(color: Color | null): void
  line(props: { color?: Color | null; width?: number; dash?: DashStyle; tail?: 'none' | 'triangle' }): void
  zorder(z: ZOrder): void
  alignEls(m: AlignMode): void
  distribute(axis: 'h' | 'v'): void
  group(): void
  ungroup(): void
  rotate(): void
  flip(axis: 'h' | 'v'): void
  remove(): void
  duplicate(): void
  setTheme(t: Theme): void
  setBackground(bg: Background | undefined, all: boolean): void
  pickBackgroundImage(): void
  setSize(kind: '16:9' | '4:3'): void
  setTransition(type: TransitionType, dir?: Direction): void
  setTransitionDuration(ms: number): void
  transitionToAll(): void
  setAnimation(a: Omit<Animation, 'order'> | null): void
  present(fromCurrent: boolean, presenter: boolean): void
  exportPng(): void
  tableRow(where: 'above' | 'below' | 'delete'): void
  tableCol(where: 'left' | 'right' | 'delete'): void
  cellFill(color: Color | null): void
  editChart(): void
}

const THEME_LABELS: Record<string, string> = {
  tx1: 'Texto',
  bg1: 'Fondo',
  tx2: 'Texto 2',
  bg2: 'Fondo 2',
  accent1: 'Énfasis 1',
  accent2: 'Énfasis 2',
  accent3: 'Énfasis 3',
  accent4: 'Énfasis 4',
  accent5: 'Énfasis 5',
  accent6: 'Énfasis 6',
  hlink: 'Hipervínculo'
}

/** Selector de color: colores del tema (siguen al tema si se cambia) y colores fijos. */
export function ThemeColors({ theme, value, onPick, noneLabel }: { theme: Theme; value: string | null; onPick: (c: Color | null) => void; noneLabel?: string }) {
  return (
    <div className="sx-colors">
      <div className="sx-colors-title">Colores del tema</div>
      <div className="tb-swatches">
        {THEME_COLOR_NAMES.filter((c) => c !== 'hlink').map((c) => (
          <button
            key={c}
            type="button"
            className="tb-swatch"
            style={{ background: cssColor(c, theme) }}
            aria-label={`Color del tema: ${THEME_LABELS[c]}`}
            aria-pressed={value === c}
            title={THEME_LABELS[c]}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(c)}
          />
        ))}
      </div>
      <div className="sx-colors-title">Colores estándar</div>
      <ColorGrid value={value && /^[0-9a-f]{6}$/i.test(value) ? `#${value.toLowerCase()}` : null} noneLabel={noneLabel} onPick={(c) => onPick(c ? c.replace('#', '').toUpperCase() : null)} />
    </div>
  )
}

function ShapeIcon({ geom }: { geom: string }) {
  const line = geom === 'line'
  return (
    <svg width="22" height="18" viewBox="-1 -1 24 20" aria-hidden="true">
      <path d={shapePath(geom, 22, line ? 18 : 18)} fill={line ? 'none' : 'currentColor'} fillOpacity={0.18} stroke="currentColor" strokeWidth="1.3" />
    </svg>
  )
}

function LayoutThumb({ id, pres }: { id: LayoutId; pres: Presentation }) {
  const W = pres.size.cx / 12700
  const H = pres.size.cy / 12700
  const k = 60 / W
  return (
    <svg width="60" height={Math.round(H * k)} viewBox={`0 0 ${W} ${H}`} className="sx-layout-thumb" aria-hidden="true">
      <rect x="0" y="0" width={W} height={H} fill="var(--surface)" stroke="var(--line-strong)" strokeWidth={W / 60} />
      {layoutPlaceholders(id, pres.size).map((ph, i) => (
        <rect key={i} x={ph.x} y={ph.y} width={ph.w} height={ph.h} fill={ph.placeholder === 'title' ? 'var(--text-3)' : 'var(--line-strong)'} opacity={ph.placeholder === 'title' ? 0.7 : 0.6} rx={W / 200} />
      ))}
    </svg>
  )
}

export function LayoutMenu({ pres, current, onPick }: { pres: Presentation; current?: LayoutId; onPick: (l: LayoutId) => void }) {
  return (
    <div className="sx-layouts" role="menu">
      {PICKABLE_LAYOUTS.map((l) => (
        <button key={l} type="button" role="menuitem" className={current === l ? 'is-active' : undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(l)}>
          <LayoutThumb id={l} pres={pres} />
          <span>{LAYOUT_NAMES[l]}</span>
        </button>
      ))}
    </div>
  )
}

const TRANSITIONS: { type: TransitionType; label: string }[] = [
  { type: 'none', label: 'Ninguna' },
  { type: 'fade', label: 'Desvanecer' },
  { type: 'push', label: 'Empujar' },
  { type: 'wipe', label: 'Barrido' },
  { type: 'zoom', label: 'Zoom' }
]
const DIRS: { dir: Direction; label: string }[] = [
  { dir: 'bottom', label: 'Desde abajo' },
  { dir: 'top', label: 'Desde arriba' },
  { dir: 'left', label: 'Desde la izquierda' },
  { dir: 'right', label: 'Desde la derecha' }
]
const DURATIONS = ['300', '500', '700', '1000', '1500', '2000']

const BG_LIST: { label: string; bg: Background }[] = [
  { label: 'Color del tema', bg: { type: 'solid', color: 'bg1' } },
  { label: 'Fondo 2', bg: { type: 'solid', color: 'bg2' } },
  { label: 'Texto 2', bg: { type: 'solid', color: 'tx2' } },
  { label: 'Énfasis 1', bg: { type: 'solid', color: 'accent1' } },
  { label: 'Degradado suave', bg: { type: 'gradient', angle: 90, stops: [{ pos: 0, color: 'bg1' }, { pos: 1, color: 'bg2' }] } },
  { label: 'Degradado de énfasis', bg: { type: 'gradient', angle: 45, stops: [{ pos: 0, color: 'accent1' }, { pos: 1, color: 'accent5' }] } },
  { label: 'Degradado oscuro', bg: { type: 'gradient', angle: 90, stops: [{ pos: 0, color: 'tx2' }, { pos: 1, color: 'tx1' }] } }
]
const bgPreview = (bg: Background, theme: Theme) => (bg.type === 'solid' ? cssColor(bg.color, theme) : bg.type === 'gradient' ? cssGradient(bg.angle, bg.stops, theme) : 'none')

export interface RibbonProps {
  tab: RibbonTab
  setTab: (t: RibbonTab) => void
  pres: Presentation
  slide: Slide | undefined
  selected: SlideElement[]
  canUndo: boolean
  canRedo: boolean
  fmt: CurrentFormat | null
  textActive: boolean
  tableCellActive: boolean
  ops: RibbonOps
}

function Group_({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ToolGroup label={label}>
      {children}
    </ToolGroup>
  )
}

export function Ribbon(p: RibbonProps) {
  const { ops, fmt, selected, pres, slide } = p
  const any = selected.length > 0
  const shapeSel = selected.filter((e) => e.kind === 'shape' || e.kind === 'image')
  const textSel = p.textActive || selected.some((e) => (e.kind === 'shape' && !!e.text) || e.kind === 'table')
  const table = selected.length === 1 && selected[0]!.kind === 'table'
  const chart = selected.length === 1 && selected[0]!.kind === 'chart'
  const tabs: { id: RibbonTab; label: string }[] = [
    { id: 'inicio', label: 'Inicio' },
    { id: 'insertar', label: 'Insertar' },
    { id: 'diseno', label: 'Diseño' },
    { id: 'transiciones', label: 'Transiciones' },
    { id: 'animaciones', label: 'Animaciones' },
    { id: 'presentacion', label: 'Presentación' },
    ...(table ? [{ id: 'tabla' as const, label: 'Tabla' }] : [])
  ]
  const tab = p.tab === 'tabla' && !table ? 'inicio' : p.tab
  const anim = selected.length ? selected[0]!.anim : undefined
  const tr = slide?.transition

  return (
    <div className="sx-ribbon">
      <div className="sx-tabs" role="tablist" aria-label="Pestañas de la cinta">
        {tabs.map((t) => (
          <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} className={`sx-tab${t.id === 'tabla' ? ' sx-tab-ctx' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={() => p.setTab(t.id)}>
            {t.label}
          </button>
        ))}
        <span className="sx-tabs-grow" />
        <button type="button" className="btn btn-primary sx-present" onMouseDown={(e) => e.preventDefault()} onClick={() => ops.present(false, false)} title="Presentar desde el principio (F5)">
          <Play size={14} /> Presentar
        </button>
      </div>
      <div className="tb sx-tb" role="toolbar" aria-label={`Herramientas: ${tabs.find((t) => t.id === tab)?.label}`}>
        <ToolGroup label="Historial">
          <ToolButton label="Deshacer" shortcut="Ctrl Z" disabled={!p.canUndo} onClick={ops.undo}>
            <Undo2 size={16} />
          </ToolButton>
          <ToolButton label="Rehacer" shortcut="Ctrl Y" disabled={!p.canRedo} onClick={ops.redo}>
            <Redo2 size={16} />
          </ToolButton>
        </ToolGroup>
        <ToolSeparator />

        {tab === 'inicio' && (
          <>
            <Group_ label="Diapositivas">
              <Dropdown label="Nueva diapositiva" trigger={<><Plus size={16} /> <span className="sx-btn-text">Nueva</span></>}>
                {(close) => <LayoutMenu pres={pres} onPick={(l) => (close(), ops.newSlide(l))} />}
              </Dropdown>
              <Dropdown label="Diseño de la diapositiva" disabled={!slide} trigger={<LayoutTemplate size={16} />}>
                {(close) => <LayoutMenu pres={pres} current={slide?.layout} onPick={(l) => (close(), ops.setLayout(l))} />}
              </Dropdown>
            </Group_>
            <ToolSeparator />
            <Group_ label="Fuente">
              <ToolSelect
                label="Fuente"
                value={fmt && FONTS.includes(fmt.font) ? fmt.font : fmt?.font ? fmt.font : ''}
                width={128}
                options={[...(fmt?.font && !FONTS.includes(fmt.font) ? [fmt.font] : []), ...FONTS].map((f) => ({ value: f, label: f, style: { fontFamily: f } }))}
                onChange={(v) => ops.run({ font: v })}
              />
              <ToolSelect
                label="Tamaño de fuente"
                value={fmt?.size ?? ''}
                width={58}
                options={[...(fmt?.size && !SIZES.includes(fmt.size) ? [fmt.size] : []), ...SIZES].map((s) => ({ value: s, label: s }))}
                onChange={(v) => ops.run({ size: Number(v) })}
              />
              <ToolButton label="Aumentar tamaño" shortcut="Ctrl Mayús >" disabled={!textSel} onClick={() => ops.growFont(1)}>
                <AArrowUp size={16} />
              </ToolButton>
              <ToolButton label="Reducir tamaño" shortcut="Ctrl Mayús <" disabled={!textSel} onClick={() => ops.growFont(-1)}>
                <AArrowDown size={16} />
              </ToolButton>
              <ToolButton label="Negrita" shortcut="Ctrl B" active={!!fmt?.bold} disabled={!textSel} onClick={() => ops.toggle('bold')}>
                <Bold size={16} />
              </ToolButton>
              <ToolButton label="Cursiva" shortcut="Ctrl I" active={!!fmt?.italic} disabled={!textSel} onClick={() => ops.toggle('italic')}>
                <Italic size={16} />
              </ToolButton>
              <ToolButton label="Subrayado" shortcut="Ctrl U" active={!!fmt?.underline} disabled={!textSel} onClick={() => ops.toggle('underline')}>
                <Underline size={16} />
              </ToolButton>
              <ToolButton label="Tachado" active={!!fmt?.strike} disabled={!textSel} onClick={() => ops.toggle('strike')}>
                <Strikethrough size={16} />
              </ToolButton>
              <Dropdown label="Color del texto" disabled={!textSel} trigger={<Baseline size={16} style={{ color: fmt?.color ? cssColor(fmt.color, pres.theme) : undefined }} />}>
                {(close) => <ThemeColors theme={pres.theme} value={fmt?.color ?? null} onPick={(c) => (close(), ops.run({ color: c ?? undefined }))} noneLabel="Automático" />}
              </Dropdown>
            </Group_>
            <ToolSeparator />
            <Group_ label="Párrafo">
              <ToolButton label="Viñetas" active={fmt?.bullet === 'bullet'} disabled={!textSel} onClick={() => ops.bullet('bullet')}>
                <List size={16} />
              </ToolButton>
              <ToolButton label="Numeración" active={fmt?.bullet === 'number'} disabled={!textSel} onClick={() => ops.bullet('number')}>
                <ListOrdered size={16} />
              </ToolButton>
              <ToolButton label="Reducir nivel" shortcut="Mayús Tab" disabled={!textSel} onClick={() => ops.level(-1)}>
                <IndentDecrease size={16} />
              </ToolButton>
              <ToolButton label="Aumentar nivel" shortcut="Tab" disabled={!textSel} onClick={() => ops.level(1)}>
                <IndentIncrease size={16} />
              </ToolButton>
              <ToolButton label="Alinear a la izquierda" active={fmt?.align === 'left'} disabled={!textSel} onClick={() => ops.align('left')}>
                <AlignLeft size={16} />
              </ToolButton>
              <ToolButton label="Centrar" active={fmt?.align === 'center'} disabled={!textSel} onClick={() => ops.align('center')}>
                <AlignCenter size={16} />
              </ToolButton>
              <ToolButton label="Alinear a la derecha" active={fmt?.align === 'right'} disabled={!textSel} onClick={() => ops.align('right')}>
                <AlignRight size={16} />
              </ToolButton>
              <ToolButton label="Justificar" active={fmt?.align === 'justify'} disabled={!textSel} onClick={() => ops.align('justify')}>
                <AlignJustify size={16} />
              </ToolButton>
            </Group_>
            <ToolSeparator />
            <Group_ label="Forma">
              <Dropdown label="Relleno de forma" disabled={!shapeSel.some((e) => e.kind === 'shape')} trigger={<PaintBucket size={16} />}>
                {(close) => <ThemeColors theme={pres.theme} value={null} onPick={(c) => (close(), ops.fill(c))} noneLabel="Sin relleno" />}
              </Dropdown>
              <Dropdown label="Contorno de forma" disabled={!shapeSel.length} trigger={<PenLine size={16} />}>
                {(close) => (
                  <div className="sx-outline-menu">
                    <ThemeColors theme={pres.theme} value={null} onPick={(c) => (close(), ops.line({ color: c }))} noneLabel="Sin contorno" />
                    <div className="sx-colors-title">Grosor</div>
                    <div className="sx-chips">
                      {[0.75, 1.5, 2.25, 3, 4.5, 6].map((w) => (
                        <button key={w} type="button" className="sx-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => (close(), ops.line({ width: w }))}>
                          {String(w).replace('.', ',')} pt
                        </button>
                      ))}
                    </div>
                    <div className="sx-colors-title">Trazo</div>
                    <div className="sx-chips">
                      {(
                        [
                          ['solid', 'Continuo'],
                          ['dash', 'Guiones'],
                          ['dot', 'Puntos'],
                          ['dashDot', 'Guion y punto']
                        ] as [DashStyle, string][]
                      ).map(([d, l]) => (
                        <button key={d} type="button" className="sx-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => (close(), ops.line({ dash: d }))}>
                          {l}
                        </button>
                      ))}
                      <button type="button" className="sx-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => (close(), ops.line({ tail: 'triangle' }))}>
                        Con flecha
                      </button>
                      <button type="button" className="sx-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => (close(), ops.line({ tail: 'none' }))}>
                        Sin flecha
                      </button>
                    </div>
                  </div>
                )}
              </Dropdown>
              <Dropdown label="Organizar" disabled={!any} trigger={<BringToFront size={16} />}>
                {(close) => (
                  <MenuList
                    items={[
                      { label: 'Traer al frente', icon: <BringToFront size={15} />, onSelect: () => (close(), ops.zorder('front')) },
                      { label: 'Traer adelante', onSelect: () => (close(), ops.zorder('forward')) },
                      { label: 'Enviar atrás', onSelect: () => (close(), ops.zorder('backward')) },
                      { label: 'Enviar al fondo', icon: <SendToBack size={15} />, onSelect: () => (close(), ops.zorder('back')) },
                      'sep',
                      { label: 'Alinear a la izquierda', onSelect: () => (close(), ops.alignEls('left')) },
                      { label: 'Centrar horizontalmente', onSelect: () => (close(), ops.alignEls('center')) },
                      { label: 'Alinear a la derecha', onSelect: () => (close(), ops.alignEls('right')) },
                      { label: 'Alinear arriba', onSelect: () => (close(), ops.alignEls('top')) },
                      { label: 'Centrar verticalmente', onSelect: () => (close(), ops.alignEls('middle')) },
                      { label: 'Alinear abajo', onSelect: () => (close(), ops.alignEls('bottom')) },
                      'sep',
                      { label: 'Distribuir horizontalmente', icon: <AlignHorizontalDistributeCenter size={15} />, disabled: selected.length < 3, onSelect: () => (close(), ops.distribute('h')) },
                      { label: 'Distribuir verticalmente', icon: <AlignVerticalDistributeCenter size={15} />, disabled: selected.length < 3, onSelect: () => (close(), ops.distribute('v')) },
                      'sep',
                      { label: 'Agrupar', icon: <Group size={15} />, hint: 'Ctrl G', disabled: selected.length < 2, onSelect: () => (close(), ops.group()) },
                      { label: 'Desagrupar', icon: <Ungroup size={15} />, hint: 'Ctrl Mayús G', disabled: !selected.some((e) => e.groupId), onSelect: () => (close(), ops.ungroup()) },
                      'sep',
                      { label: 'Girar 90° a la derecha', icon: <RotateCw size={15} />, onSelect: () => (close(), ops.rotate()) },
                      { label: 'Voltear horizontalmente', icon: <FlipHorizontal2 size={15} />, onSelect: () => (close(), ops.flip('h')) },
                      { label: 'Voltear verticalmente', icon: <FlipVertical2 size={15} />, onSelect: () => (close(), ops.flip('v')) }
                    ]}
                  />
                )}
              </Dropdown>
              <ToolButton label="Duplicar" shortcut="Ctrl D" disabled={!any} onClick={ops.duplicate}>
                <Copy size={16} />
              </ToolButton>
              <ToolButton label="Eliminar" shortcut="Supr" disabled={!any} onClick={ops.remove}>
                <Trash2 size={16} />
              </ToolButton>
            </Group_>
          </>
        )}

        {tab === 'insertar' && (
          <>
            <Group_ label="Diapositivas">
              <Dropdown label="Nueva diapositiva" trigger={<><Plus size={16} /> <span className="sx-btn-text">Nueva diapositiva</span></>}>
                {(close) => <LayoutMenu pres={pres} onPick={(l) => (close(), ops.newSlide(l))} />}
              </Dropdown>
            </Group_>
            <ToolSeparator />
            <Group_ label="Insertar">
              <ToolButton label="Cuadro de texto" wide onClick={ops.insertTextBox} disabled={!slide}>
                <Type size={16} /> <span className="sx-btn-text">Cuadro de texto</span>
              </ToolButton>
              <Dropdown label="Formas" disabled={!slide} trigger={<><Shapes size={16} /> <span className="sx-btn-text">Formas</span></>}>
                {(close) => (
                  <div className="sx-shapes" role="menu">
                    {SHAPES.filter((x) => x.gallery).map((x) => (
                      <button key={x.id} type="button" role="menuitem" aria-label={x.name} title={x.name} onMouseDown={(e) => e.preventDefault()} onClick={() => (close(), ops.insertShape(x.id))}>
                        <ShapeIcon geom={x.id} />
                      </button>
                    ))}
                  </div>
                )}
              </Dropdown>
              <ToolButton label="Insertar imagen" wide onClick={ops.insertImage} disabled={!slide}>
                <ImagePlus size={16} /> <span className="sx-btn-text">Imagen</span>
              </ToolButton>
              <Dropdown label="Insertar tabla" disabled={!slide} trigger={<><Table2 size={16} /> <span className="sx-btn-text">Tabla</span></>}>
                {(close) => <GridPicker onPick={(r, c) => (close(), ops.insertTable(r, c))} />}
              </Dropdown>
              <ToolButton label="Insertar gráfico" wide onClick={ops.insertChart} disabled={!slide}>
                <ChartColumn size={16} /> <span className="sx-btn-text">Gráfico</span>
              </ToolButton>
            </Group_>
            {chart && (
              <>
                <ToolSeparator />
                <ToolButton label="Editar datos del gráfico" wide onClick={ops.editChart}>
                  <ChartColumn size={16} /> <span className="sx-btn-text">Editar datos</span>
                </ToolButton>
              </>
            )}
          </>
        )}

        {tab === 'diseno' && (
          <>
            <Group_ label="Temas">
              <div className="sx-themes" role="radiogroup" aria-label="Tema">
                {THEMES.map((t) => {
                  const active = t.name === pres.theme.name && t.colors.accent1 === pres.theme.colors.accent1
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`sx-theme${active ? ' is-active' : ''}`}
                      title={`Tema ${t.name}`}
                      aria-label={`Tema ${t.name}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => ops.setTheme(t)}
                      style={{ background: `#${t.colors.lt1}`, color: `#${t.colors.dk1}`, fontFamily: `'${t.fonts.heading}', sans-serif` }}
                    >
                      <span className="sx-theme-aa">Aa</span>
                      <span className="sx-theme-bar">
                        {(['accent1', 'accent2', 'accent3', 'accent4'] as const).map((c) => (
                          <i key={c} style={{ background: `#${t.colors[c]}` }} />
                        ))}
                      </span>
                    </button>
                  )
                })}
              </div>
            </Group_>
            <ToolSeparator />
            <Group_ label="Fondo">
              <Dropdown label="Fondo de la diapositiva" disabled={!slide} trigger={<><PaintBucket size={16} /> <span className="sx-btn-text">Fondo</span></>}>
                {(close) => (
                  <div className="sx-bg-menu">
                    <div className="sx-bg-presets">
                      {BG_LIST.map((b) => (
                        <button
                          key={b.label}
                          type="button"
                          title={b.label}
                          aria-label={`Fondo: ${b.label}`}
                          style={{ background: bgPreview(b.bg, pres.theme) }}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => (close(), ops.setBackground(b.bg.type === 'solid' && b.bg.color === 'bg1' ? undefined : b.bg, false))}
                        />
                      ))}
                    </div>
                    <ThemeColors theme={pres.theme} value={null} onPick={(c) => (close(), ops.setBackground(c ? { type: 'solid', color: c } : undefined, false))} noneLabel="Fondo del tema" />
                    <MenuList
                      items={[
                        { label: 'Imagen de fondo…', icon: <ImagePlus size={15} />, onSelect: () => (close(), ops.pickBackgroundImage()) },
                        { label: 'Aplicar este fondo a todas', onSelect: () => (close(), ops.setBackground(slide?.background, true)) }
                      ]}
                    />
                  </div>
                )}
              </Dropdown>
              <ToolSelect
                label="Tamaño de diapositiva"
                value={Math.abs(pres.size.cx / pres.size.cy - 16 / 9) < 0.02 ? '16:9' : Math.abs(pres.size.cx / pres.size.cy - 4 / 3) < 0.02 ? '4:3' : ''}
                width={128}
                options={[
                  { value: '16:9', label: 'Panorámica 16:9' },
                  { value: '4:3', label: 'Estándar 4:3' }
                ]}
                onChange={(v) => ops.setSize(v)}
              />
            </Group_>
          </>
        )}

        {tab === 'transiciones' && (
          <>
            <Group_ label="Transición">
              <div className="sx-chips" role="radiogroup" aria-label="Transición de la diapositiva">
                {TRANSITIONS.map((t) => (
                  <button
                    key={t.type}
                    type="button"
                    role="radio"
                    aria-checked={(tr?.type ?? 'none') === t.type}
                    className={`sx-chip${(tr?.type ?? 'none') === t.type ? ' is-active' : ''}`}
                    disabled={!slide}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => ops.setTransition(t.type)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </Group_>
            <ToolSeparator />
            <Group_ label="Opciones de la transición">
              <ToolSelect
                label="Dirección"
                value={tr && (tr.type === 'push' || tr.type === 'wipe') ? (tr.dir ?? 'bottom') : ''}
                width={150}
                options={DIRS.map((d) => ({ value: d.dir, label: d.label }))}
                onChange={(v) => tr && ops.setTransition(tr.type, v)}
              />
              <ToolSelect
                label="Duración"
                value={tr && tr.type !== 'none' ? String(tr.duration) : ''}
                width={92}
                options={DURATIONS.map((d) => ({ value: d, label: `${(Number(d) / 1000).toLocaleString('es-ES')} s` }))}
                onChange={(v) => ops.setTransitionDuration(Number(v))}
              />
              <ToolButton label="Aplicar a todas las diapositivas" wide disabled={!slide} onClick={ops.transitionToAll}>
                <span className="sx-btn-text">Aplicar a todas</span>
              </ToolButton>
            </Group_>
          </>
        )}

        {tab === 'animaciones' && (
          <>
            <Group_ label="Animación de entrada">
              <div className="sx-chips" role="radiogroup" aria-label="Animación de entrada">
                {(
                  [
                    ['none', 'Ninguna'],
                    ['appear', 'Aparecer'],
                    ['fade', 'Desvanecer'],
                    ['fly', 'Desplazar hacia dentro'],
                    ['zoom', 'Zoom']
                  ] as const
                ).map(([type, label]) => (
                  <button
                    key={type}
                    type="button"
                    role="radio"
                    aria-checked={(anim?.type ?? 'none') === type}
                    className={`sx-chip${(anim?.type ?? 'none') === type ? ' is-active' : ''}`}
                    disabled={!any}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => ops.setAnimation(type === 'none' ? null : { type, duration: type === 'appear' ? 0 : 500, ...(type === 'fly' ? { dir: 'bottom' as const } : {}) })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </Group_>
            <ToolSeparator />
            <Group_ label="Opciones de animación">
              <ToolSelect
                label="Dirección de entrada"
                value={anim?.type === 'fly' ? (anim.dir ?? 'bottom') : ''}
                width={150}
                options={DIRS.map((d) => ({ value: d.dir, label: d.label }))}
                onChange={(v) => anim && ops.setAnimation({ type: 'fly', dir: v, duration: anim.duration || 500 })}
              />
              <ToolSelect
                label="Duración de la animación"
                value={anim && anim.type !== 'appear' ? String(anim.duration) : ''}
                width={92}
                options={DURATIONS.map((d) => ({ value: d, label: `${(Number(d) / 1000).toLocaleString('es-ES')} s` }))}
                onChange={(v) => anim && ops.setAnimation({ type: anim.type, dir: anim.dir, duration: Number(v) })}
              />
              <span className="sx-hint">{any ? (anim ? `Aparece con el clic ${anim.order}` : 'Sin animación') : 'Elige un elemento de la diapositiva'}</span>
            </Group_>
          </>
        )}

        {tab === 'presentacion' && (
          <>
            <Group_ label="Iniciar presentación">
              <ToolButton label="Desde el principio" shortcut="F5" wide onClick={() => ops.present(false, false)}>
                <Play size={16} /> <span className="sx-btn-text">Desde el principio</span>
              </ToolButton>
              <ToolButton label="Desde la diapositiva actual" shortcut="Mayús F5" wide onClick={() => ops.present(true, false)}>
                <PresentationIcon size={16} /> <span className="sx-btn-text">Desde la actual</span>
              </ToolButton>
              <ToolButton label="Vista del moderador" shortcut="Alt F5" wide onClick={() => ops.present(true, true)}>
                <MonitorPlay size={16} /> <span className="sx-btn-text">Vista del moderador</span>
              </ToolButton>
            </Group_>
            <ToolSeparator />
            <Group_ label="Configurar">
              <ToolButton label={slide?.hidden ? 'Mostrar la diapositiva' : 'Ocultar la diapositiva'} wide active={!!slide?.hidden} disabled={!slide} onClick={ops.toggleHidden}>
                <EyeOff size={16} /> <span className="sx-btn-text">Ocultar diapositiva</span>
              </ToolButton>
            </Group_>
            <ToolSeparator />
            <Group_ label="Exportar">
              <ToolButton label="Exportar las diapositivas como imágenes PNG" wide disabled={!pres.slides.length} onClick={ops.exportPng}>
                <ImageDown size={16} /> <span className="sx-btn-text">Exportar PNG</span>
              </ToolButton>
            </Group_>
          </>
        )}

        {tab === 'tabla' && table && (
          <>
            <Group_ label="Filas">
              <ToolButton label="Insertar fila encima" wide disabled={!p.tableCellActive} onClick={() => ops.tableRow('above')}>
                <span className="sx-btn-text">Fila encima</span>
              </ToolButton>
              <ToolButton label="Insertar fila debajo" wide disabled={!p.tableCellActive} onClick={() => ops.tableRow('below')}>
                <span className="sx-btn-text">Fila debajo</span>
              </ToolButton>
              <ToolButton label="Eliminar fila" wide disabled={!p.tableCellActive} onClick={() => ops.tableRow('delete')}>
                <span className="sx-btn-text">Eliminar fila</span>
              </ToolButton>
            </Group_>
            <ToolSeparator />
            <Group_ label="Columnas">
              <ToolButton label="Insertar columna a la izquierda" wide disabled={!p.tableCellActive} onClick={() => ops.tableCol('left')}>
                <span className="sx-btn-text">Columna izquierda</span>
              </ToolButton>
              <ToolButton label="Insertar columna a la derecha" wide disabled={!p.tableCellActive} onClick={() => ops.tableCol('right')}>
                <span className="sx-btn-text">Columna derecha</span>
              </ToolButton>
              <ToolButton label="Eliminar columna" wide disabled={!p.tableCellActive} onClick={() => ops.tableCol('delete')}>
                <span className="sx-btn-text">Eliminar columna</span>
              </ToolButton>
            </Group_>
            <ToolSeparator />
            <Dropdown label="Sombreado de la celda" disabled={!p.tableCellActive} trigger={<><PaintBucket size={16} /> <span className="sx-btn-text">Sombreado</span></>}>
              {(close) => <ThemeColors theme={pres.theme} value={null} onPick={(c) => (close(), ops.cellFill(c))} noneLabel="Sin relleno" />}
            </Dropdown>
            {!p.tableCellActive && <span className="sx-hint">Haz doble clic en una celda para editarla</span>}
          </>
        )}
      </div>
    </div>
  )
}
