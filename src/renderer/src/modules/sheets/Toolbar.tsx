import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownAZ,
  ArrowDownToLine,
  ArrowDownUp,
  ArrowUpToLine,
  ArrowUpZA,
  Baseline,
  BetweenHorizontalStart,
  Bold,
  ChartArea,
  ChartBar,
  ChartColumn,
  ChartLine,
  ChartPie,
  ChartScatter,
  DecimalsArrowLeft,
  DecimalsArrowRight,
  Euro,
  Filter,
  FoldVertical,
  Grid2x2,
  Grid3x3,
  Highlighter,
  Italic,
  ListChecks,
  Merge,
  PaintBucket,
  Percent,
  Printer,
  Redo2,
  Search,
  Sigma,
  Snowflake,
  Strikethrough,
  Table2,
  Tags,
  Underline,
  Undo2,
  WrapText
} from 'lucide-react'
import type { Book } from '@core/sheets/book'
import { FORMAT_PRESETS } from '@core/sheets/format'
import type { Chart, Sheet, Style, StylePatch } from '@core/sheets/model'
import type { BorderPreset } from '@core/sheets/ops'
import { ColorGrid, Dropdown, MenuList, ToolButton, ToolGroup, ToolSelect, ToolSeparator } from '../common/ui'
import type { DialogState } from './dialogs'

export const SHEET_FONTS = ['Calibri', 'Aptos', 'Arial', 'Cambria', 'Times New Roman', 'Verdana', 'Segoe UI', 'Courier New', 'Georgia', 'Tahoma']
export const SHEET_SIZES = ['8', '9', '10', '11', '12', '14', '16', '18', '20', '24', '28', '36', '48', '72']

const NUMBER_FORMATS: { id: string; label: string; code: string }[] = [
  { id: 'general', label: 'General', code: FORMAT_PRESETS.general },
  { id: 'number', label: 'Número', code: FORMAT_PRESETS.number },
  { id: 'integer', label: 'Número sin decimales', code: FORMAT_PRESETS.integer },
  { id: 'currency', label: 'Moneda', code: FORMAT_PRESETS.currency },
  { id: 'accounting', label: 'Contabilidad', code: FORMAT_PRESETS.accounting },
  { id: 'percent', label: 'Porcentaje', code: FORMAT_PRESETS.percent },
  { id: 'percent2', label: 'Porcentaje con decimales', code: FORMAT_PRESETS.percent2 },
  { id: 'shortDate', label: 'Fecha corta', code: FORMAT_PRESETS.shortDate },
  { id: 'longDate', label: 'Fecha larga', code: FORMAT_PRESETS.longDate },
  { id: 'time', label: 'Hora', code: FORMAT_PRESETS.time },
  { id: 'fraction', label: 'Fracción', code: FORMAT_PRESETS.fraction },
  { id: 'scientific', label: 'Científica', code: FORMAT_PRESETS.scientific },
  { id: 'text', label: 'Texto', code: FORMAT_PRESETS.text }
]

export interface SheetToolbarProps {
  book: Book
  sh: Sheet
  style: Style | undefined
  canUndo: boolean
  canRedo: boolean
  undoLabel?: string
  redoLabel?: string
  onUndo(): void
  onRedo(): void
  onStyle(patch: StylePatch, label?: string): void
  onBorders(preset: BorderPreset, color?: string): void
  onDecimals(d: 1 | -1): void
  onMerge(mode: 'center' | 'merge' | 'across' | 'unmerge'): void
  onSort(desc: boolean): void
  onSortDialog(): void
  onFilter(): void
  filterOn: boolean
  onInsertRows(): void
  onInsertCols(): void
  onDeleteRows(): void
  onDeleteCols(): void
  onFreeze(mode: 'none' | 'row' | 'col' | 'here'): void
  onAutoSum(fn: string): void
  onChart(type: Chart['type']): void
  onDialog(d: DialogState): void
  onFind(replace: boolean): void
  onClearCf(all: boolean): void
  onWrap(): void
  gridlines: boolean
  onGridlines(): void
}

export function Toolbar(p: SheetToolbarProps) {
  const s = p.style
  const fmt = s?.fmt ?? 'General'
  const fmtId = NUMBER_FORMATS.find((f) => f.code === fmt)?.id ?? 'custom'
  const h = s?.h
  const v = s?.v ?? 'bottom'
  return (
    <div className="tb ss-tb" role="toolbar" aria-label="Formato de la hoja">
      <ToolGroup label="Historial">
        <ToolButton label={p.undoLabel ? `Deshacer: ${p.undoLabel}` : 'Deshacer'} shortcut="Ctrl Z" disabled={!p.canUndo} onClick={p.onUndo}>
          <Undo2 size={16} />
        </ToolButton>
        <ToolButton label={p.redoLabel ? `Rehacer: ${p.redoLabel}` : 'Rehacer'} shortcut="Ctrl Y" disabled={!p.canRedo} onClick={p.onRedo}>
          <Redo2 size={16} />
        </ToolButton>
      </ToolGroup>
      <ToolSeparator />
      <ToolGroup label="Fuente">
        <ToolSelect label="Fuente" value={s?.font?.name ?? 'Calibri'} width={112} options={SHEET_FONTS.map((f) => ({ value: f, label: f, style: { fontFamily: f } }))} onChange={(f) => p.onStyle({ font: { name: f === 'Calibri' ? undefined : f } }, 'Fuente')} />
        <ToolSelect label="Tamaño de fuente" value={String(s?.font?.size ?? 11)} width={56} options={SHEET_SIZES.map((z) => ({ value: z, label: z }))} onChange={(z) => p.onStyle({ font: { size: Number(z) === 11 ? undefined : Number(z) } }, 'Tamaño de fuente')} />
        <ToolButton label="Negrita" shortcut="Ctrl B" active={!!s?.font?.b} onClick={() => p.onStyle({ font: { b: !s?.font?.b } }, 'Negrita')}>
          <Bold size={16} />
        </ToolButton>
        <ToolButton label="Cursiva" shortcut="Ctrl I" active={!!s?.font?.i} onClick={() => p.onStyle({ font: { i: !s?.font?.i } }, 'Cursiva')}>
          <Italic size={16} />
        </ToolButton>
        <ToolButton label="Subrayado" shortcut="Ctrl U" active={!!s?.font?.u} onClick={() => p.onStyle({ font: { u: !s?.font?.u } }, 'Subrayado')}>
          <Underline size={16} />
        </ToolButton>
        <ToolButton label="Tachado" shortcut="Ctrl 5" active={!!s?.font?.s} onClick={() => p.onStyle({ font: { s: !s?.font?.s } }, 'Tachado')}>
          <Strikethrough size={16} />
        </ToolButton>
        <Dropdown
          label="Color de fuente"
          trigger={
            <span className="de-color-trigger">
              <Baseline size={16} />
              <i style={{ background: s?.font?.color ?? 'var(--text)' }} />
            </span>
          }
        >
          {(close) => (
            <ColorGrid
              value={s?.font?.color}
              noneLabel="Automático"
              onPick={(c) => {
                p.onStyle({ font: { color: c ?? undefined } }, 'Color de fuente')
                close()
              }}
            />
          )}
        </Dropdown>
        <Dropdown
          label="Color de relleno"
          trigger={
            <span className="de-color-trigger">
              <PaintBucket size={16} />
              <i style={{ background: s?.fill ?? '#ffff00' }} />
            </span>
          }
        >
          {(close) => (
            <ColorGrid
              value={s?.fill}
              noneLabel="Sin relleno"
              colors={['#ffff00', '#fff2cc', '#fce4d6', '#e2efda', '#ddebf7', '#ededed', '#d9d9d9', '#ffffff', '#ffc000', '#f4b183', '#a9d08e', '#9bc2e6', '#c9c9c9', '#808080', '#4472c4', '#70ad47', '#ed7d31', '#ff0000', '#00b050', '#0070c0', '#7030a0', '#c00000', '#203864', '#000000']}
              onPick={(c) => {
                p.onStyle({ fill: c ?? undefined }, 'Relleno')
                close()
              }}
            />
          )}
        </Dropdown>
        <Dropdown label="Bordes" trigger={<Grid3x3 size={16} />}>
          {(close) => (
            <MenuList
              items={(
                [
                  ['all', 'Todos los bordes'],
                  ['outside', 'Bordes exteriores'],
                  ['thickOutside', 'Borde exterior grueso'],
                  ['inside', 'Bordes interiores'],
                  ['top', 'Borde superior'],
                  ['bottom', 'Borde inferior'],
                  ['bottomDouble', 'Borde inferior doble'],
                  ['left', 'Borde izquierdo'],
                  ['right', 'Borde derecho'],
                  ['none', 'Sin bordes']
                ] as [BorderPreset, string][]
              ).map(([id, label]) => ({ label, onSelect: () => (p.onBorders(id), close()) }))}
            />
          )}
        </Dropdown>
      </ToolGroup>
      <ToolSeparator />
      <ToolGroup label="Alineación">
        <ToolButton label="Alinear a la izquierda" active={h === 'left'} onClick={() => p.onStyle({ h: h === 'left' ? undefined : 'left' }, 'Alinear')}>
          <AlignLeft size={16} />
        </ToolButton>
        <ToolButton label="Centrar" active={h === 'center'} onClick={() => p.onStyle({ h: h === 'center' ? undefined : 'center' }, 'Centrar')}>
          <AlignCenter size={16} />
        </ToolButton>
        <ToolButton label="Alinear a la derecha" active={h === 'right'} onClick={() => p.onStyle({ h: h === 'right' ? undefined : 'right' }, 'Alinear')}>
          <AlignRight size={16} />
        </ToolButton>
        <Dropdown label="Alineación vertical" trigger={v === 'top' ? <ArrowUpToLine size={16} /> : v === 'middle' ? <FoldVertical size={16} /> : <ArrowDownToLine size={16} />}>
          {(close) => (
            <MenuList
              items={[
                { label: 'Arriba', icon: <ArrowUpToLine size={15} />, active: v === 'top', onSelect: () => (p.onStyle({ v: 'top' }, 'Alinear'), close()) },
                { label: 'En medio', icon: <FoldVertical size={15} />, active: v === 'middle', onSelect: () => (p.onStyle({ v: 'middle' }, 'Alinear'), close()) },
                { label: 'Abajo', icon: <ArrowDownToLine size={15} />, active: v === 'bottom', onSelect: () => (p.onStyle({ v: undefined }, 'Alinear'), close()) }
              ]}
            />
          )}
        </Dropdown>
        <ToolButton label="Ajustar texto" active={!!s?.wrap} onClick={p.onWrap}>
          <WrapText size={16} />
        </ToolButton>
        <Dropdown label="Combinar celdas" trigger={<Merge size={16} />}>
          {(close) => (
            <MenuList
              items={[
                { label: 'Combinar y centrar', onSelect: () => (p.onMerge('center'), close()) },
                { label: 'Combinar horizontalmente', onSelect: () => (p.onMerge('across'), close()) },
                { label: 'Combinar celdas', onSelect: () => (p.onMerge('merge'), close()) },
                { label: 'Separar celdas', onSelect: () => (p.onMerge('unmerge'), close()) }
              ]}
            />
          )}
        </Dropdown>
      </ToolGroup>
      <ToolSeparator />
      <ToolGroup label="Número">
        <select
          className="tb-select"
          aria-label="Formato de número"
          title="Formato de número"
          style={{ width: 118 }}
          value={fmtId}
          onChange={(e) => {
            if (e.target.value === 'more') p.onDialog({ kind: 'format' })
            else {
              const f = NUMBER_FORMATS.find((x) => x.id === e.target.value)
              if (f) p.onStyle({ fmt: f.code === 'General' ? undefined : f.code }, 'Formato de número')
            }
          }}
        >
          {NUMBER_FORMATS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
          {fmtId === 'custom' && <option value="custom">Personalizado</option>}
          <option value="more">Más formatos…</option>
        </select>
        <ToolButton label="Moneda (€)" onClick={() => p.onStyle({ fmt: FORMAT_PRESETS.currency }, 'Moneda')}>
          <Euro size={16} />
        </ToolButton>
        <ToolButton label="Porcentaje" onClick={() => p.onStyle({ fmt: FORMAT_PRESETS.percent }, 'Porcentaje')}>
          <Percent size={16} />
        </ToolButton>
        <ToolButton label="Separador de miles" onClick={() => p.onStyle({ fmt: FORMAT_PRESETS.number }, 'Separador de miles')}>
          <span className="ss-tb-text">000</span>
        </ToolButton>
        <ToolButton label="Aumentar decimales" onClick={() => p.onDecimals(1)}>
          <DecimalsArrowRight size={16} />
        </ToolButton>
        <ToolButton label="Disminuir decimales" onClick={() => p.onDecimals(-1)}>
          <DecimalsArrowLeft size={16} />
        </ToolButton>
      </ToolGroup>
      <ToolSeparator />
      <ToolGroup label="Celdas">
        <Dropdown label="Insertar o eliminar" trigger={<BetweenHorizontalStart size={16} />}>
          {(close) => (
            <MenuList
              items={[
                { label: 'Insertar filas', hint: 'Ctrl +', onSelect: () => (p.onInsertRows(), close()) },
                { label: 'Insertar columnas', onSelect: () => (p.onInsertCols(), close()) },
                { label: 'Insertar celdas…', onSelect: () => (p.onDialog({ kind: 'insertCells' }), close()) },
                'sep',
                { label: 'Eliminar filas', hint: 'Ctrl -', onSelect: () => (p.onDeleteRows(), close()) },
                { label: 'Eliminar columnas', onSelect: () => (p.onDeleteCols(), close()) },
                { label: 'Eliminar celdas…', onSelect: () => (p.onDialog({ kind: 'deleteCells' }), close()) },
                'sep',
                { label: 'Alto de fila…', onSelect: () => (p.onDialog({ kind: 'size', axis: 'row' }), close()) },
                { label: 'Ancho de columna…', onSelect: () => (p.onDialog({ kind: 'size', axis: 'col' }), close()) }
              ]}
            />
          )}
        </Dropdown>
        <Dropdown label="Autosuma y funciones" trigger={<Sigma size={16} />}>
          {(close) => (
            <MenuList
              items={[
                { label: 'Suma', hint: 'Alt =', onSelect: () => (p.onAutoSum('SUMA'), close()) },
                { label: 'Promedio', onSelect: () => (p.onAutoSum('PROMEDIO'), close()) },
                { label: 'Contar números', onSelect: () => (p.onAutoSum('CONTAR'), close()) },
                { label: 'Máximo', onSelect: () => (p.onAutoSum('MAX'), close()) },
                { label: 'Mínimo', onSelect: () => (p.onAutoSum('MIN'), close()) },
                'sep',
                { label: 'Más funciones…', onSelect: () => (p.onDialog({ kind: 'function' }), close()) }
              ]}
            />
          )}
        </Dropdown>
        <Dropdown label="Insertar gráfico" trigger={<ChartColumn size={16} />}>
          {(close) => (
            <MenuList
              items={[
                { label: 'Columnas', icon: <ChartColumn size={15} />, onSelect: () => (p.onChart('column'), close()) },
                { label: 'Barras', icon: <ChartBar size={15} />, onSelect: () => (p.onChart('bar'), close()) },
                { label: 'Líneas', icon: <ChartLine size={15} />, onSelect: () => (p.onChart('line'), close()) },
                { label: 'Áreas', icon: <ChartArea size={15} />, onSelect: () => (p.onChart('area'), close()) },
                { label: 'Circular', icon: <ChartPie size={15} />, onSelect: () => (p.onChart('pie'), close()) },
                { label: 'Dispersión', icon: <ChartScatter size={15} />, onSelect: () => (p.onChart('scatter'), close()) }
              ]}
            />
          )}
        </Dropdown>
      </ToolGroup>
      <ToolSeparator />
      <ToolGroup label="Datos">
        <ToolButton label="Ordenar de A a Z" onClick={() => p.onSort(false)}>
          <ArrowDownAZ size={16} />
        </ToolButton>
        <ToolButton label="Ordenar de Z a A" onClick={() => p.onSort(true)}>
          <ArrowUpZA size={16} />
        </ToolButton>
        <ToolButton label="Ordenar…" onClick={p.onSortDialog}>
          <ArrowDownUp size={16} />
        </ToolButton>
        <ToolButton label={p.filterOn ? 'Quitar filtro' : 'Filtro'} shortcut="Ctrl Mayús L" active={p.filterOn} onClick={p.onFilter}>
          <Filter size={16} />
        </ToolButton>
        <ToolButton label="Dar formato como tabla" shortcut="Ctrl T" onClick={() => p.onDialog({ kind: 'table' })}>
          <Table2 size={16} />
        </ToolButton>
        <ToolButton label="Validación de datos" onClick={() => p.onDialog({ kind: 'validation' })}>
          <ListChecks size={16} />
        </ToolButton>
        <Dropdown label="Formato condicional" trigger={<Highlighter size={16} />}>
          {(close) => (
            <MenuList
              items={[
                { label: 'Mayor que…', onSelect: () => (p.onDialog({ kind: 'cf', preset: 'greaterThan' }), close()) },
                { label: 'Menor que…', onSelect: () => (p.onDialog({ kind: 'cf', preset: 'lessThan' }), close()) },
                { label: 'Entre…', onSelect: () => (p.onDialog({ kind: 'cf', preset: 'between' }), close()) },
                { label: 'Igual a…', onSelect: () => (p.onDialog({ kind: 'cf', preset: 'equal' }), close()) },
                { label: 'Texto que contiene…', onSelect: () => (p.onDialog({ kind: 'cf', preset: 'containsText' }), close()) },
                { label: 'Valores duplicados', onSelect: () => (p.onDialog({ kind: 'cf', preset: 'duplicateValues' }), close()) },
                { label: '10 mejores…', onSelect: () => (p.onDialog({ kind: 'cf', preset: 'top10' }), close()) },
                { label: 'Por encima del promedio', onSelect: () => (p.onDialog({ kind: 'cf', preset: 'aboveAverage' }), close()) },
                'sep',
                { label: 'Barras de datos', onSelect: () => (p.onDialog({ kind: 'cf', preset: 'dataBar' }), close()) },
                { label: 'Escala de colores', onSelect: () => (p.onDialog({ kind: 'cf', preset: 'colorScale' }), close()) },
                { label: 'Usar una fórmula…', onSelect: () => (p.onDialog({ kind: 'cf', preset: 'expression' }), close()) },
                'sep',
                { label: 'Administrar reglas…', onSelect: () => (p.onDialog({ kind: 'cfManage' }), close()) },
                { label: 'Borrar reglas de la selección', onSelect: () => (p.onClearCf(false), close()) },
                { label: 'Borrar reglas de toda la hoja', onSelect: () => (p.onClearCf(true), close()) }
              ]}
            />
          )}
        </Dropdown>
        <ToolButton label="Administrador de nombres" onClick={() => p.onDialog({ kind: 'names' })}>
          <Tags size={16} />
        </ToolButton>
      </ToolGroup>
      <ToolSeparator />
      <ToolGroup label="Vista">
        <Dropdown label="Inmovilizar" trigger={<Snowflake size={16} />} active={p.sh.freeze.rows > 0 || p.sh.freeze.cols > 0}>
          {(close) => (
            <MenuList
              items={[
                { label: 'Inmovilizar paneles en la celda activa', onSelect: () => (p.onFreeze('here'), close()) },
                { label: 'Inmovilizar fila superior', onSelect: () => (p.onFreeze('row'), close()) },
                { label: 'Inmovilizar primera columna', onSelect: () => (p.onFreeze('col'), close()) },
                { label: 'Movilizar paneles', disabled: !p.sh.freeze.rows && !p.sh.freeze.cols, onSelect: () => (p.onFreeze('none'), close()) }
              ]}
            />
          )}
        </Dropdown>
        <ToolButton label={p.gridlines ? 'Ocultar líneas de cuadrícula' : 'Mostrar líneas de cuadrícula'} active={p.gridlines} onClick={p.onGridlines}>
          <Grid2x2 size={16} />
        </ToolButton>
        <ToolButton label="Buscar y reemplazar" shortcut="Ctrl F" onClick={() => p.onFind(false)}>
          <Search size={16} />
        </ToolButton>
        <ToolButton label="Configurar página e impresión" onClick={() => p.onDialog({ kind: 'pageSetup' })}>
          <Printer size={16} />
        </ToolButton>
      </ToolGroup>
    </div>
  )
}
