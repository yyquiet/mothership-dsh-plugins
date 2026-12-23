import { Button } from './basic'
import * as React from 'react'
import { Copy } from './copy'
import type { Data, DataTableProps, JSONValue } from './contract'
import { downloadTableXlsx } from './xlsx-export'
import { downloadBarsChartPng, downloadSvgChartPng, type ChartLegendKey } from './chart-export'

export type LocalState = {
  values: Data
  disabled: boolean
  position?: 'inline' | 'sidebar' | 'fullscreen'
  update(key: string, value: JSONValue): void
}

export type SingleChartKind = 'bar' | 'column' | 'line' | 'area' | 'pie' | 'donut'
export type MultiChartKind = 'stacked-bar' | 'multi-line'

type CardProps = { title: string; path: string; local: LocalState }
type TableProps = CardProps & Pick<DataTableProps, 'columns' | 'rows' | 'compactLayout'> & { columnIds?: number[] }
type ChartProps = CardProps & { labels: string[]; values: number[]; line?: boolean; kind?: SingleChartKind }
type MultiChartProps = CardProps & { labels: string[]; series: string[]; rows: number[][]; kind: MultiChartKind }

const inline = (local: LocalState) => !local.position || local.position === 'inline'
const display = (value: JSONValue) => value === null ? '—' : typeof value === 'boolean' ? (value ? '是' : '否') : String(value)
const collator = new Intl.Collator(undefined, { numeric: true })

// High-contrast, light/dark paired series palette (WCAG >= 4.5:1 on both light and dark cards).
const SERIES_PALETTE = [
  'light-dark(#1d55c6, #6397f7)',
  'light-dark(#0e8a6b, #3fd0a5)',
  'light-dark(#c86d06, #f2b44b)',
  'light-dark(#c32e39, #f37079)',
  'light-dark(#6d4aff, #a78bfa)',
  'light-dark(#0881a3, #38bdf8)',
  'light-dark(#be185d, #f472b6)',
  'light-dark(#52860a, #a3e635)',
  'light-dark(#d44b08, #fb923c)',
  'light-dark(#4338ca, #818cf8)',
  'light-dark(#0f766e, #2dd4bf)',
  'light-dark(#86198f, #e879f9)',
]

function svgKeyDown(
  e: React.KeyboardEvent<SVGGElement>,
  index: number,
  count: number,
  disabled: boolean,
  select: (index: number) => void,
) {
  if (disabled || count <= 0) return
  const next = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? Math.min(count - 1, index + 1)
    : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? Math.max(0, index - 1)
    : e.key === 'Home' ? 0
    : e.key === 'End' ? count - 1
    : e.key === 'Enter' || e.key === ' ' ? index
    : null
  if (next === null) return
  e.preventDefault()
  e.currentTarget.ownerSVGElement?.querySelectorAll<SVGGElement>('[role="button"]')[next]?.focus()
  select(next)
}

// Markdown cells are strings. Keep their displayed spelling (including leading
// zeroes), but compare grouped amounts and percentages by numeric value.
function numericValue(value: JSONValue) {
  if (typeof value === 'number') return value
  if (typeof value !== 'string') return
  const text = value.trim()
  if (!/^[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?%?$/i.test(text)) return
  const plain = text.replaceAll(',', '')
  const n = plain.endsWith('%') ? Number(plain.slice(0, -1)) / 100 : Number(plain)
  return Number.isFinite(n) ? n : undefined
}

function tsvCell(value: JSONValue) {
  let text = display(value).replace(/[\t\r\n]+/g, ' ')
  // Pasted model text must not create extra cells or spreadsheet formulas.
  if (typeof value === 'string' && /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]/u.test(text) && !/^-\d+(?:\.\d+)?%?$/.test(text)) text = "'" + text
  return text.includes('"') ? '"' + text.replaceAll('"', '""') + '"' : text
}

export function tableTSV(columns: string[], rows: JSONValue[][]) {
  const rowText = (row: JSONValue[]) => row.map(tsvCell).join('\t')
  return [rowText(columns), ...rows.map(rowText)].join('\n')
}

function DownloadIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 2.5v7.5m0 0-3-3m3 3 3-3M2.5 11.5v1a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1"/>
  </svg>
}

// Classify the entire result, never just the visible (possibly sorted) page.
type ColumnKind = 'number' | 'text' | 'other'
function columnKind(rows: JSONValue[][], index: number): ColumnKind {
  let numeric = false, other = false
  for (const row of rows) {
    const value = row[index]
    if (value === null || value === '') continue
    if (numericValue(value) !== undefined) numeric = true
    else if (typeof value === 'string' && value.trim()) return 'text'
    else other = true
  }
  return numeric && !other ? 'number' : 'other'
}

function recordLayout(kinds: ColumnKind[]) {
  let text = 0, numbers = 0
  for (const kind of kinds) {
    if (kind === 'number' && ++numbers >= 2) return false
    if (kind === 'text') text++
  }
  return text >= 2
}

// A page anchor is always in preview units. Expanding shows the larger page
// containing the same row; returning without navigating restores the preview.
const previewSize = 5
function Grid({ title, columns, rows, path, local, columnIds, compactLayout = 'auto' }: TableProps) {
  const storedSort = local.values[`${path}/sort`]
  const sort = columnIds && typeof storedSort === 'number' ? columnIds.indexOf(storedSort) : storedSort
  const descending = local.values[`${path}/direction`] === 'desc'
  const column = typeof sort === 'number' && Number.isInteger(sort) && sort >= 0 && sort < columns.length ? sort : -1
  const [actionStatus, setActionStatus] = React.useState('')
  React.useEffect(() => {
    if (!actionStatus || actionStatus === '复制中…') return
    const timer = setTimeout(() => setActionStatus(''), 2200)
    return () => clearTimeout(timer)
  }, [actionStatus])
  const kinds = React.useMemo(() => columns.map((_, i) => columnKind(rows, i)), [columns, rows])
  const records = compactLayout === 'list' || (compactLayout === 'auto' && recordLayout(kinds))
  const sorted = React.useMemo(() => column < 0 ? rows : [...rows].sort((a, b) => {
    const av = a[column], bv = b[column]
    const emptyA = av === null || av === '', emptyB = bv === null || bv === ''
    if (emptyA || emptyB) return Number(emptyA) - Number(emptyB)
    const delta = kinds[column] === 'number' ? numericValue(av)! - numericValue(bv)! : collator.compare(display(av), display(bv))
    return descending ? -delta : delta
  }), [rows, column, kinds, descending])
  const pagesPerView = inline(local) ? 1 : 3
  const size = pagesPerView * previewSize, lastPage = Math.ceil(rows.length / size) - 1
  const requested = local.values[`${path}/page`]
  const page = typeof requested === 'number' && Number.isInteger(requested) ? Math.min(lastPage, Math.max(0, Math.floor(requested / pagesPerView))) : 0
  const scroll = React.useRef<HTMLDivElement>(null)
  function turn(to: number) {
    if (scroll.current) scroll.current.scrollTop = 0
    local.update(`${path}/page`, to * pagesPerView)
  }
  function exportExcel() {
    try {
      downloadTableXlsx(columns, sorted, title || '数据表')
      setActionStatus('已导出 Excel')
    } catch {
      setActionStatus('导出失败')
    }
  }
  if (!rows.length) return <span className="bd-empty">暂无数据</span>
  return <>
    <div ref={scroll} className="bd-table-scroll" role="region" tabIndex={0} aria-label={`${title || '表格'}（可滚动）`}
      style={inline(local) ? { maxHeight: 'min(48vh, 340px)' } : undefined}>
      {/* Keep table navigation on browsers that infer accessibility roles from CSS display. */}
      <table className={records ? 'bd-records' : undefined} role={records ? 'table' : undefined} aria-label={title || '数据表'}>
        <thead role={records ? 'rowgroup' : undefined}><tr role={records ? 'row' : undefined}>{columns.map((label, i) =>
          <th key={i} scope="col" role={records ? 'columnheader' : undefined} className={kinds[i] === 'number' ? 'is-num' : undefined}
            aria-sort={column === i ? descending ? 'descending' : 'ascending' : 'none'}>
            <Button type="button" disabled={local.disabled} onClick={() => {
              if (scroll.current) scroll.current.scrollTop = 0
              local.update(`${path}/sortChoice`, [columnIds?.[i] ?? i, i === column && !descending ? 'desc' : 'asc'])
            }}><span>{label || `列 ${i + 1}`}</span><span className="bd-sort-mark" aria-hidden="true">{i === column ? descending ? '↓' : '↑' : '↕'}</span></Button>
          </th>)}</tr></thead>
        <tbody role={records ? 'rowgroup' : undefined}>{sorted.slice(page * size, (page + 1) * size).map((row, i) =>
          <tr key={i} role={records ? 'row' : undefined}>{row.map((value, j) =>
            <td key={j} role={records ? 'cell' : undefined} className={value === null ? 'is-null' : kinds[j] === 'number' ? 'is-num' : undefined}>
              {records && <span aria-hidden="true" className="bd-field-name">{columns[j] || `列 ${j + 1}`}</span>}{display(value)}
            </td>)}</tr>)}</tbody>
      </table>
    </div>
    <div className="bd-tools bd-table-bar">
      {lastPage > 0 ? <div className="bd-tools">
        <Button type="button" className="bd-ctrl" disabled={local.disabled || !page} onClick={() => turn(page - 1)}>上一页</Button>
        <span role="status">第 {page + 1} / {lastPage + 1} 页，共 {rows.length} 行</span>
        <Button type="button" className="bd-ctrl" disabled={local.disabled || page === lastPage} onClick={() => turn(page + 1)}>下一页</Button>
      </div> : <span>共 {rows.length} 行</span>}
      <div className="bd-tools bd-actions-right">
        {actionStatus && <span className="bd-feedback" role="status">{actionStatus}</span>}
        <Button type="button" className="bd-ctrl" disabled={local.disabled} title="按当前排序导出为 Excel (.xlsx)" onClick={exportExcel}>
          <DownloadIcon /><span>导出 Excel</span>
        </Button>
        <Copy label="复制表格" buttonText="复制表格" className="bd-ctrl" title="按当前排序复制全部行（TSV）" disabled={local.disabled}
          text={() => tableTSV(columns, sorted)} success="已复制全部行" failure="请手动选择表格复制" onStatus={setActionStatus} />
      </div>
    </div>
  </>
}

export function Table(props: TableProps) {
  return <section className={`bui-data${props.title ? ' bui-data-framed' : ''}`} aria-label={props.title || '表格'}>
    {props.title && <header className="bd-head"><h3>{props.title}</h3></header>}
    <Grid {...props} />
  </section>
}

export function tableStatePatch(key: string, value: JSONValue): Data {
  if (!key.endsWith('/sortChoice') || !Array.isArray(value)) return { [key]: value }
  const path = key.slice(0, -'/sortChoice'.length)
  return { [`${path}/sort`]: value[0], [`${path}/direction`]: value[1], [`${path}/page`]: 0 }
}

export function DataTable({ title = '', columns, rows, compactLayout, state, setState, position, path, disabled = false }: DataTableProps) {
  return <Table title={title} path={path} columns={columns} rows={rows} compactLayout={compactLayout} local={{
    position, disabled, values: state,
    update: (key, value) => setState(tableStatePatch(key, value)),
  }} />
}

const precise = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 17 })
const numberLabel = (n: number) => n !== 0 && Math.abs(n) < 0.0001 ? String(n) : precise.format(n)
const abnormal = /^(?:异常|告警|故障|超时|逾期|超限|超标|失败|不合格|未通过|高风险|error|failed|critical|overdue)$/i
function ink(label: string, value: number) {
  if (abnormal.test(label.trim())) return 'var(--dsw-alias-state-error-primary,light-dark(#c32e39,#f37079))'
  return value < 0 ? 'var(--dsw-alias-state-warn-label,light-dark(#a25d08,#ebb555))' : 'var(--ink)'
}

// Use integral step indices instead of accumulating decimal steps. A narrow
// range around a large baseline needs an explicit offset to keep ticks distinct.
function lineAxis(values: number[], includeZero = false) {
  let min = Math.min(...values), max = Math.max(...values)
  if (includeZero) {
    min = Math.min(0, min)
    max = Math.max(0, max)
  }
  if (min === max) {
    if (min < 0) max = 0
    else { min = 0; max ||= 1 }
  }
  const offset = !includeZero && max - min < Math.max(Math.abs(min), Math.abs(max)) / 10000 ? min : 0
  const rough = Math.max(Number.MIN_VALUE, (max - min) / 5)
  const unit = Math.max(Number.MIN_VALUE, 10 ** Math.floor(Math.log10(rough)))
  const step = ([1, 2, 2.5, 5].find(n => n * unit >= rough) ?? 10) * unit
  const first = Math.floor((min - offset) / step), last = Math.ceil((max - offset) / step)
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => {
    const value = Number(((first + i) * step).toPrecision(7))
    const label = Math.abs(value) >= 1e7 || (value && Math.abs(value) < 0.001) ? value.toExponential() : String(value)
    return { value, label, ratio: i / (last - first) }
  })
  return { offset, ticks, ratio: (v: number) => ((v - offset) / step - first) / (last - first) }
}

function useContainerWidth(initial = 480) {
  const ref = React.useRef<HTMLDivElement>(null)
  const [width, setWidth] = React.useState(initial)
  React.useLayoutEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(200, Math.floor(entry.contentRect.width))))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  return { ref, width }
}

type PlotProps = Pick<ChartProps, 'title' | 'labels' | 'values' | 'local'> & {
  active: number | null; selected: number | null; select(index: number): void; preview(index: number | null): void
  filled?: boolean
}

function AxisLabels({ labels, x, width, left, right, spacing }: {
  labels: string[]; x(index: number): number; width: number; left: number; right: number; spacing: number
}) {
  const count = labels.length
  const slots = Math.min(count, Math.max(2, Math.floor((right - left) / spacing) + 1))
  const indices = Array.from({ length: slots }, (_, i) => Math.round(i * (count - 1) / Math.max(1, slots - 1)))
  return <div className="bd-axis-labels" aria-hidden="true" style={{ position: 'relative', width, height: '1.6em', fontSize: '.85em', color: 'var(--muted)' }}>
    {indices.map((i, j) => {
      const center = x(i)
      const start = j ? (x(indices[j - 1]) + center) / 2 : 0
      const end = j < slots - 1 ? (center + x(indices[j + 1])) / 2 : width
      const half = Math.min(center - start, end - center)
      return <span key={i} title={labels[i]} style={{ position: 'absolute', left: center - half, width: 2 * half,
        boxSizing: 'border-box', paddingInline: 2, textAlign: 'center', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{labels[i]}</span>
    })}
  </div>
}

function Trend({ title, labels, values, local, active, selected, select, preview, filled }: PlotProps) {
  const { ref: container, width } = useContainerWidth(480)
  const gradId = React.useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const axis = React.useMemo(() => lineAxis(values), [values])
  const left = 14 + 8 * Math.max(...axis.ticks.map(t => t.label.length)), right = width - 18
  const height = inline(local) ? 182 : local.position === 'fullscreen' ? 300 : 226
  const y = (ratio: number) => 14 + (1 - ratio) * (height - 28)
  const count = values.length, step = (right - left) / Math.max(1, count - 1)
  const x = (i: number) => count === 1 ? (left + right) / 2 : left + i * step
  const baseLineY = y(axis.ratio(Math.min(0, ...values) < 0 && Math.max(0, ...values) > 0 ? 0 : Math.min(...values)))
  const pointsStr = values.map((v, i) => `${x(i)},${y(axis.ratio(v))}`).join(' ')
  const areaPath = count > 1
    ? `M ${x(0)} ${y(axis.ratio(values[0]))} ` + values.slice(1).map((v, i) => `L ${x(i + 1)} ${y(axis.ratio(v))}`).join(' ') + ` L ${x(count - 1)} ${baseLineY} L ${x(0)} ${baseLineY} Z`
    : ''
  return <div ref={container} className="bd-plot-wrap">
    {axis.offset !== 0 && <small className="bd-axis-note">纵轴为相对 {numberLabel(axis.offset)} 的差值</small>}
    <svg className="bd-plot" role="group" aria-label={`${title} ${filled ? '面积图' : '趋势图'}`} width={width} height={height} style={{ display: 'block', fontSize: 12 }} onPointerLeave={() => preview(null)}>
      <defs>
        <linearGradient id={`area-${gradId}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--ink)" stopOpacity={filled ? 0.24 : 0.12} />
          <stop offset="100%" stopColor="var(--ink)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {axis.ticks.map(t => <g key={t.ratio} aria-hidden="true">
        <line x1={left} x2={right} y1={y(t.ratio)} y2={y(t.ratio)} stroke="currentColor" strokeOpacity={t.value === 0 ? .38 : .12} />
        <text x={left - 9} y={y(t.ratio)} textAnchor="end" dominantBaseline="central">{t.label}</text>
      </g>)}
      {areaPath && <path d={areaPath} fill={`url(#area-${gradId})`} />}
      <polyline fill="none" stroke="var(--ink)" strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.25} points={pointsStr} />
      {active !== null && <line x1={x(active)} x2={x(active)} y1={8} y2={height - 8} stroke="var(--ink)" strokeOpacity={.55} strokeDasharray="3 3" />}
      {values.map((v, i) => {
        const description = `${labels[i]}: ${numberLabel(v)}`
        const hit = count === 1 ? right - left : step
        return <g key={i} role="button" aria-label={description} aria-pressed={i === selected} aria-disabled={local.disabled}
          tabIndex={!local.disabled && i === (selected ?? 0) ? 0 : -1} onFocus={() => preview(i)} onBlur={() => preview(null)}
          onPointerEnter={() => preview(i)} onKeyDown={e => svgKeyDown(e, i, count, local.disabled, select)} onClick={() => select(i)}>
          <title>{description}</title>
          <circle cx={x(i)} cy={y(axis.ratio(v))} r={i === active ? 5.5 : Math.min(4, Math.max(1.8, step / 3))}
            fill={i === active ? ink(labels[i], v) : 'var(--surface)'}
            stroke={ink(labels[i], v)} strokeWidth={step < 9 && i !== active ? 1.2 : 2} />
          <rect x={x(i) - (i === 0 && count > 1 ? 16 : hit / 2)} y={0} height={height} fill="transparent"
            width={(i === 0 || i === count - 1) && count > 1 ? hit / 2 + 16 : hit} />
        </g>
      })}
    </svg>
    <AxisLabels {...{ labels, x, width, left, right }} spacing={76} />
  </div>
}

// The plot wrapper scrolls horizontally rather than shrinking adjacent hit areas into each other.
const minBand = 24
function Columns({ title, labels, values, local, active, selected, select, preview }: PlotProps) {
  const { ref: container, width: available } = useContainerWidth(480)
  const axis = React.useMemo(() => lineAxis(values, true), [values])
  const left = 14 + 8 * Math.max(...axis.ticks.map(t => t.label.length))
  const width = Math.max(available, left + values.length * minBand + 14), right = width - 14
  const height = inline(local) ? 186 : local.position === 'fullscreen' ? 300 : 228
  const y = (ratio: number) => 14 + (1 - ratio) * (height - 28)
  const zeroY = y(axis.ratio(0))
  const count = values.length
  const band = (right - left) / Math.max(1, count)
  const barW = Math.min(44, band * 0.58)
  const cx = (i: number) => left + band * (i + 0.5)
  return <div ref={container} className="bd-plot-wrap">
    <svg className="bd-plot" role="group" aria-label={`${title} 柱状图`} width={width} height={height} style={{ display: 'block', fontSize: 12 }} onPointerLeave={() => preview(null)}>
      {axis.ticks.map(t => <g key={t.ratio} aria-hidden="true">
        <line x1={left} x2={right} y1={y(t.ratio)} y2={y(t.ratio)} stroke="currentColor" strokeOpacity={t.value === 0 ? .42 : .12} />
        <text x={left - 9} y={y(t.ratio)} textAnchor="end" dominantBaseline="central">{t.label}</text>
      </g>)}
      {values.map((v, i) => {
        const valY = y(axis.ratio(v))
        const top = Math.min(valY, zeroY)
        const h = Math.max(2, Math.abs(valY - zeroY))
        const description = `${labels[i]}: ${numberLabel(v)}`
        return <g key={i} role="button" aria-label={description} aria-pressed={i === selected} aria-disabled={local.disabled}
          tabIndex={!local.disabled && i === (selected ?? 0) ? 0 : -1} onFocus={() => preview(i)} onBlur={() => preview(null)}
          onPointerEnter={() => preview(i)} onKeyDown={e => svgKeyDown(e, i, count, local.disabled, select)} onClick={() => select(i)}>
          <title>{description}</title>
          <rect x={cx(i) - barW / 2} y={top} width={barW} height={h} rx={Math.min(4, barW / 3)}
            fill={ink(labels[i], v)} fillOpacity={active !== null && active !== i ? 0.45 : 0.92} />
          <rect x={left + band * i} y={0} width={band} height={height} fill="transparent" />
        </g>
      })}
    </svg>
    <AxisLabels {...{ labels, width, left, right }} x={cx} spacing={68} />
  </div>
}

function Bars({ title, labels, values, local, selected, select, preview }: PlotProps) {
  const min = Math.min(0, ...values), max = Math.max(0, ...values), span = max - min || 1
  const zero = -min / span * 100
  const formatted = React.useMemo(() => values.map(numberLabel), [values])
  const style = { '--value-width': `${Math.max(4, ...formatted.map(text => text.length + 1))}ch`, maxHeight: inline(local) ? 320 : '62vh' } as React.CSSProperties
  return <div className="bd-bars" style={style} role="list" aria-label={`${title} 条形图`} onPointerLeave={() => preview(null)}>
    {values.map((v, i) => <div key={i} role="listitem">
      <Button type="button" className="bd-bar" disabled={local.disabled} aria-pressed={i === selected} aria-label={`${labels[i]}: ${formatted[i]}`}
        onFocus={() => preview(i)} onBlur={() => preview(null)} onPointerEnter={() => preview(i)} onClick={() => select(i)}>
        <span className="bd-bar-label">{labels[i]}</span>
        <span className="bd-track" aria-hidden="true">
          <span className="bd-fill" style={{ position: 'absolute', height: '100%', left: `${(Math.min(0, v) - min) / span * 100}%`, width: `${Math.abs(v) / span * 100}%`, background: ink(labels[i], v) }} />
          {min < 0 && max > 0 && <span className="bd-zero" style={{ position: 'absolute', top: -3, bottom: -3, left: `clamp(0px, ${zero}%, 100% - 1px)`, width: 1.5, background: 'currentColor', opacity: .48 }} />}
        </span>
        <span className="bd-bar-val" style={{ textAlign: 'right' }}>{formatted[i]}</span>
      </Button>
    </div>)}
  </div>
}

function arcPath(cx: number, cy: number, outerR: number, innerR: number, startAngle: number, endAngle: number): string {
  const full = endAngle - startAngle >= Math.PI * 2 - 1e-5
  if (full) {
    const mid = startAngle + Math.PI
    return arcPath(cx, cy, outerR, innerR, startAngle, mid) + ' ' + arcPath(cx, cy, outerR, innerR, mid, startAngle + Math.PI * 2 - 1e-4)
  }
  const large = endAngle - startAngle > Math.PI ? 1 : 0
  const sx = cx + outerR * Math.cos(startAngle), sy = cy + outerR * Math.sin(startAngle)
  const ex = cx + outerR * Math.cos(endAngle), ey = cy + outerR * Math.sin(endAngle)
  if (innerR <= 0) return `M ${cx} ${cy} L ${sx} ${sy} A ${outerR} ${outerR} 0 ${large} 1 ${ex} ${ey} Z`
  const isx = cx + innerR * Math.cos(endAngle), isy = cy + innerR * Math.sin(endAngle)
  const iex = cx + innerR * Math.cos(startAngle), iey = cy + innerR * Math.sin(startAngle)
  return `M ${sx} ${sy} A ${outerR} ${outerR} 0 ${large} 1 ${ex} ${ey} L ${isx} ${isy} A ${innerR} ${innerR} 0 ${large} 0 ${iex} ${iey} Z`
}

const noHidden: JSONValue[] = []
function useLegend(key: string, local: LocalState) {
  const stored = local.values[key]
  const hidden = Array.isArray(stored) ? stored : noHidden
  function toggle(index: number) {
    local.update(key, hidden.includes(index) ? hidden.filter(i => i !== index) : [...hidden, index])
  }
  return { hidden, toggle }
}

type Slice = { i: number; label: string; value: number; color: string }
function Pie({ title, local, active, selected, select, preview, donut, slices, total }: Omit<PlotProps, 'labels' | 'values'> & {
  donut: boolean; slices: Slice[]; total: number
}) {
  const visible = slices.filter(item => item.value > 0)
  if (total <= 0) return <span className="bd-empty">当前筛选无可绘制的正值切片</span>
  const focusTarget = selected ?? visible[0].i
  const size = inline(local) ? 204 : local.position === 'fullscreen' ? 270 : 232
  const cx = size / 2, cy = size / 2
  const outerR = size / 2 - 12
  const innerR = donut ? outerR * 0.58 : 0
  let angle = -Math.PI / 2
  const activeItem = active !== null ? visible.find(v => v.i === active) : undefined
  return <div className="bd-pie-wrap">
    <svg className="bd-plot bd-pie" role="group" aria-label={`${title} ${donut ? '环图' : '饼图'}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} onPointerLeave={() => preview(null)}>
      {visible.map((item, pos) => {
        const start = angle
        const sweep = (item.value / total) * Math.PI * 2
        angle += sweep
        const pct = ((item.value / total) * 100).toFixed(1)
        const description = `${item.label}: ${numberLabel(item.value)} (${pct}%)`
        const focused = active === item.i
        return <g key={item.i} role="button" aria-label={description} aria-pressed={item.i === selected} aria-disabled={local.disabled}
          tabIndex={!local.disabled && item.i === focusTarget ? 0 : -1}
          onFocus={() => preview(item.i)} onBlur={() => preview(null)}
          onPointerEnter={() => preview(item.i)}
          onKeyDown={e => svgKeyDown(e, pos, visible.length, local.disabled, nextPos => select(visible[nextPos].i))}
          onClick={() => select(item.i)}>
          <title>{description}</title>
          <path d={arcPath(cx, cy, focused ? outerR + 4 : outerR, innerR, start, angle)}
            fill={item.color} stroke="var(--surface)" strokeWidth={visible.length > 1 ? 1.8 : 0}
            fillOpacity={active !== null && !focused ? 0.55 : 1} />
        </g>
      })}
      {donut && <g aria-hidden="true" textAnchor="middle">
        <text x={cx} y={cy - 6} fontSize="11.5" opacity="0.72">{activeItem ? activeItem.label.slice(0, 10) : '合计'}</text>
        <text x={cx} y={cy + 14} fontSize="16" fontWeight="650">{numberLabel(activeItem ? activeItem.value : total)}</text>
      </g>}
    </svg>
  </div>
}

const chartColumns = ['项目', '数值']
export function Chart({ title, labels, values, line, kind, path, local }: ChartProps) {
  const mode: SingleChartKind = kind ?? (line ? 'line' : 'bar')
  const isPie = mode === 'pie' || mode === 'donut'
  const isTrend = mode === 'line' || mode === 'area'
  const [hover, setHover] = React.useState<number | null>(null)
  const { hidden, toggle } = useLegend(`${path}/hiddenSlices`, local)
  const [pngStatus, setPngStatus] = React.useState('')
  const figureRef = React.useRef<HTMLElement>(null)
  React.useEffect(() => {
    if (!pngStatus) return
    const timer = setTimeout(() => setPngStatus(''), 2200)
    return () => clearTimeout(timer)
  }, [pngStatus])

  const stored = local.values[`${path}/point`]
  const slices = React.useMemo(() => isPie ? values.flatMap((value, i) => hidden.includes(i) ? [] :
    [{ i, label: labels[i], value, color: SERIES_PALETTE[i % SERIES_PALETTE.length] }]) : null, [isPie, labels, values, hidden])
  const total = slices?.reduce((sum, item) => sum + item.value, 0) ?? 0
  const selectable = (i: number) => i >= 0 && i < values.length && (!isPie || (!hidden.includes(i) && values[i] > 0))
  const selected = typeof stored === 'number' && Number.isInteger(stored) && selectable(stored) ? stored : null
  const active = hover !== null && selectable(hover) && !local.disabled ? hover : selected
  const table = local.values[`${path}/table`] === true
  const rows = React.useMemo(() => !table ? null : slices ? slices.map(s => [s.label, s.value]) :
    values.map((v, i) => [labels[i], v]), [table, slices, labels, values])

  function select(i: number) {
    if (local.disabled) return
    setHover(null)
    local.update(`${path}/point`, i)
  }

  async function exportPng() {
    if (!figureRef.current) return
    try {
      if (mode === 'bar') {
        await downloadBarsChartPng(figureRef.current, title || '条形图', labels, values, numberLabel, ink)
      } else {
        const legendKeys: ChartLegendKey[] = slices?.map(s => ({ label: `${s.label} (${numberLabel(s.value)})`, color: s.color })) ?? []
        await downloadSvgChartPng(figureRef.current, title || '图表', legendKeys)
      }
      setPngStatus('已导出 PNG')
    } catch {
      setPngStatus('导出失败')
    }
  }

  const chartLabel = mode === 'donut' ? '环图' : mode === 'pie' ? '饼图' : mode === 'area' ? '面积图' : mode === 'column' ? '柱状图' : mode === 'line' ? '趋势图' : '条形图'

  return <figure ref={figureRef} className="bui-data bui-data-framed" data-chart-kind={mode} aria-label={title || chartLabel}>
    <header className="bd-head">
      <figcaption>{title || chartLabel}</figcaption>
      {values.length > 0 && <div className="bd-tools">
        {pngStatus && <span className="bd-feedback" role="status">{pngStatus}</span>}
        <Button type="button" className="bd-ctrl" disabled={local.disabled || (isPie && !total)} title="导出图表为 PNG 图片" onClick={() => void exportPng()}>
          <DownloadIcon /><span>导出图片</span>
        </Button>
        <Button type="button" className="bd-ctrl" disabled={local.disabled} aria-expanded={table} onClick={() => local.update(`${path}/table`, !table)}>
          {table ? '收起数据表' : '查看数据表'}
        </Button>
      </div>}
    </header>
    {!values.length ? <span className="bd-empty">暂无数据</span> : <>
      {slices ? <Pie {...{ title, local, active, selected, select, slices, total }} donut={mode === 'donut'} preview={i => { if (!local.disabled) setHover(i) }} />
        : isTrend ? <Trend {...{ title, labels, values, local, active, selected, select }} filled={mode === 'area'} preview={i => { if (!local.disabled) setHover(i) }} />
        : mode === 'column' ? <Columns {...{ title, labels, values, local, active, selected, select }} preview={i => { if (!local.disabled) setHover(i) }} />
        : <Bars {...{ title, labels, values, local, active, selected, select }} preview={i => { if (!local.disabled) setHover(i) }} />}
      {slices && labels.length > 1 && <div className="bd-legend" role="group" aria-label="图例筛选">
        {labels.map((label, i) => {
          const shown = !hidden.includes(i)
          const disabled = local.disabled || (shown && slices.length <= 1)
          return <Button key={label} type="button" className="bd-legend-item" aria-pressed={shown} disabled={disabled}
            onClick={() => { setHover(null); toggle(i) }}>
            <i style={{ backgroundColor: SERIES_PALETTE[i % SERIES_PALETTE.length] }} aria-hidden="true" />
            <span>{label}</span>
          </Button>
        })}
      </div>}
      <div className="bd-tools bd-table-bar">
        <span role="status" className="bd-status-text">{active !== null || values.length === 1
          ? `${labels[active ?? 0]}: ${numberLabel(values[active ?? 0])}${isPie && total > 0 ? ` (${((values[active ?? 0] / total) * 100).toFixed(1)}%)` : ''}`
          : isPie ? `合计 ${numberLabel(total)}` : `最低 ${numberLabel(Math.min(...values))}　最高 ${numberLabel(Math.max(...values))}`}</span>
        {isTrend && values.length > 1 && <div className="bd-tools">
          <Button type="button" className="bd-ctrl" disabled={local.disabled || selected === 0} onClick={() => select((selected ?? values.length) - 1)}>上一点</Button>
          <Button type="button" className="bd-ctrl" disabled={local.disabled || selected === values.length - 1} onClick={() => select((selected ?? -1) + 1)}>下一点</Button>
        </div>}
      </div>
      {rows && <div className="bd-subtable"><Grid compactLayout="table" title={`${title} 数据表`} columns={chartColumns} rows={rows} path={path} local={local} /></div>}
    </>}
  </figure>
}

export function MultiSeriesChart({ title, labels, series, rows, kind, path, local }: MultiChartProps) {
  const { ref: container, width: available } = useContainerWidth(480)
  const figureRef = React.useRef<HTMLElement>(null)
  const { hidden, toggle } = useLegend(`${path}/hiddenSeries`, local)
  const [hover, setHover] = React.useState<number | null>(null)
  const [pngStatus, setPngStatus] = React.useState('')
  React.useEffect(() => {
    if (!pngStatus) return
    const timer = setTimeout(() => setPngStatus(''), 2200)
    return () => clearTimeout(timer)
  }, [pngStatus])

  const stored = local.values[`${path}/point`]
  const selected = typeof stored === 'number' && Number.isInteger(stored) && stored >= 0 && stored < labels.length ? stored : null
  const active = hover !== null && hover < labels.length && !local.disabled ? hover : selected
  const table = local.values[`${path}/table`] === true

  const activeSeries = React.useMemo(() => series.map((name, i) => ({
    index: i, name, color: SERIES_PALETTE[i % SERIES_PALETTE.length], values: rows[i] ?? [],
  })).filter(s => !hidden.includes(s.index)), [series, rows, hidden])

  const axisValues = React.useMemo(() => {
    if (kind === 'multi-line') return activeSeries.flatMap(s => s.values)
    const totals: number[] = []
    for (let c = 0; c < labels.length; c++) {
      let pos = 0, neg = 0
      for (const s of activeSeries) {
        const v = s.values[c] ?? 0
        if (v >= 0) pos += v; else neg += v
      }
      totals.push(pos, neg)
    }
    return totals
  }, [activeSeries, kind, labels.length])

  const axis = React.useMemo(() => lineAxis(axisValues.length ? axisValues : [0, 1], kind === 'stacked-bar'), [axisValues, kind])
  const left = 14 + 8 * Math.max(...axis.ticks.map(t => t.label.length))
  const width = kind === 'stacked-bar' ? Math.max(available, left + labels.length * minBand + 16) : available
  const right = width - 16
  const height = inline(local) ? 196 : local.position === 'fullscreen' ? 310 : 238
  const y = (ratio: number) => 14 + (1 - ratio) * (height - 28)
  const count = labels.length
  const band = (right - left) / Math.max(1, count)
  const barW = Math.min(42, band * 0.56)
  const lineStep = (right - left) / Math.max(1, count - 1)
  const xOf = (i: number) => kind === 'stacked-bar' ? left + band * (i + 0.5) : (count === 1 ? (left + right) / 2 : left + i * lineStep)

  const tableColumns = React.useMemo(() => ['类别', ...activeSeries.map(s => s.name)], [activeSeries])
  const tableRows = React.useMemo(() => table ? labels.map((l, c) => [l, ...activeSeries.map(s => s.values[c] ?? null)]) : null, [table, labels, activeSeries])

  function select(i: number) {
    if (local.disabled) return
    setHover(null)
    local.update(`${path}/point`, i)
  }

  async function exportPng() {
    if (!figureRef.current) return
    try {
      await downloadSvgChartPng(
        figureRef.current,
        title || (kind === 'stacked-bar' ? '堆叠柱状图' : '多系列折线图'),
        activeSeries.map(s => ({ label: s.name, color: s.color })),
      )
      setPngStatus('已导出 PNG')
    } catch {
      setPngStatus('导出失败')
    }
  }

  const summary = active !== null
    ? `${labels[active]} · ${activeSeries.map(s => `${s.name} ${numberLabel(s.values[active] ?? 0)}`).join(' / ')}`
    : `共 ${activeSeries.length} 个系列 · ${labels.length} 项`

  return <figure ref={figureRef} className="bui-data bui-data-framed" data-chart-kind={kind} aria-label={title || (kind === 'stacked-bar' ? '堆叠柱状图' : '多系列折线图')}>
    <header className="bd-head">
      <figcaption>{title || (kind === 'stacked-bar' ? '堆叠柱状图' : '多系列折线图')}</figcaption>
      {count > 0 && <div className="bd-tools">
        {pngStatus && <span className="bd-feedback" role="status">{pngStatus}</span>}
        <Button type="button" className="bd-ctrl" disabled={local.disabled} title="导出图表为 PNG 图片" onClick={() => void exportPng()}>
          <DownloadIcon /><span>导出图片</span>
        </Button>
        <Button type="button" className="bd-ctrl" disabled={local.disabled} aria-expanded={table} onClick={() => local.update(`${path}/table`, !table)}>
          {table ? '收起数据表' : '查看数据表'}
        </Button>
      </div>}
    </header>
    {!count ? <span className="bd-empty">暂无数据</span> : <>
      <div ref={container} className="bd-plot-wrap">
        {axis.offset !== 0 && <small className="bd-axis-note">纵轴为相对 {numberLabel(axis.offset)} 的差值</small>}
        <svg className="bd-plot" role="group" aria-label={title || '多系列图表'} width={width} height={height} style={{ display: 'block', fontSize: 12 }} onPointerLeave={() => setHover(null)}>
          {axis.ticks.map(t => <g key={t.ratio} aria-hidden="true">
            <line x1={left} x2={right} y1={y(t.ratio)} y2={y(t.ratio)} stroke="currentColor" strokeOpacity={t.value === 0 ? .4 : .12} />
            <text x={left - 9} y={y(t.ratio)} textAnchor="end" dominantBaseline="central">{t.label}</text>
          </g>)}
          {kind === 'stacked-bar' ? labels.map((label, c) => {
            let posAcc = 0, negAcc = 0
            return <g key={c} role="button" aria-label={`${label}: ${activeSeries.map(s => `${s.name} ${numberLabel(s.values[c] ?? 0)}`).join(', ')}`}
              aria-pressed={c === selected} aria-disabled={local.disabled}
              tabIndex={!local.disabled && c === (selected ?? 0) ? 0 : -1}
              onFocus={() => setHover(c)} onBlur={() => setHover(null)}
              onPointerEnter={() => setHover(c)}
              onKeyDown={e => svgKeyDown(e, c, count, local.disabled, select)}
              onClick={() => select(c)}>
              {activeSeries.map(s => {
                const v = s.values[c] ?? 0
                const startVal = v >= 0 ? posAcc : negAcc
                const endVal = startVal + v
                if (v >= 0) posAcc = endVal; else negAcc = endVal
                const y1 = y(axis.ratio(startVal)), y2 = y(axis.ratio(endVal))
                const top = Math.min(y1, y2), h = Math.max(v === 0 ? 0 : 1.5, Math.abs(y2 - y1))
                return h > 0 ? <rect key={s.index} x={xOf(c) - barW / 2} y={top} width={barW} height={h}
                  fill={s.color} fillOpacity={active !== null && active !== c ? 0.45 : 0.92} /> : null
              })}
              <rect x={left + band * c} y={0} width={band} height={height} fill="transparent" />
            </g>
          }) : <>
            {active !== null && <line x1={xOf(active)} x2={xOf(active)} y1={8} y2={height - 8} stroke="currentColor" strokeOpacity={.35} strokeDasharray="3 3" />}
            {activeSeries.map(s => <polyline key={s.index} fill="none" stroke={s.color} strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round"
              points={s.values.map((v, c) => `${xOf(c)},${y(axis.ratio(v))}`).join(' ')} />)}
            {labels.map((label, c) => <g key={c} role="button" aria-label={`${label}: ${activeSeries.map(s => `${s.name} ${numberLabel(s.values[c] ?? 0)}`).join(', ')}`}
              aria-pressed={c === selected} aria-disabled={local.disabled}
              tabIndex={!local.disabled && c === (selected ?? 0) ? 0 : -1}
              onFocus={() => setHover(c)} onBlur={() => setHover(null)}
              onPointerEnter={() => setHover(c)}
              onKeyDown={e => svgKeyDown(e, c, count, local.disabled, select)}
              onClick={() => select(c)}>
              {activeSeries.map(s => <circle key={s.index} cx={xOf(c)} cy={y(axis.ratio(s.values[c] ?? 0))} r={c === active ? 5 : 3.2}
                fill={c === active ? s.color : 'var(--surface)'} stroke={s.color} strokeWidth={2} />)}
              <rect x={xOf(c) - Math.max(12, lineStep / 2)} y={0} width={Math.max(24, lineStep)} height={height} fill="transparent" />
            </g>)}
          </>}
        </svg>
        <AxisLabels {...{ labels, width, left, right }} x={xOf} spacing={72} />
      </div>
      {series.length > 1 && <div className="bd-legend" role="group" aria-label="图例筛选">
        {series.map((name, i) => {
          const shown = !hidden.includes(i)
          const disabled = local.disabled || (shown && activeSeries.length <= 1)
          return <Button key={name} type="button" className="bd-legend-item" aria-pressed={shown} disabled={disabled}
            onClick={() => { setHover(null); toggle(i) }}>
            <i style={{ backgroundColor: SERIES_PALETTE[i % SERIES_PALETTE.length] }} aria-hidden="true" />
            <span>{name}</span>
          </Button>
        })}
      </div>}
      <div className="bd-tools bd-table-bar">
        <span role="status" className="bd-status-text">{summary}</span>
      </div>
      {tableRows && <div className="bd-subtable"><Grid compactLayout="table" title={`${title} 数据表`} columns={tableColumns} columnIds={[0, ...activeSeries.map(s => s.index + 1)]} rows={tableRows} path={path} local={local} /></div>}
    </>}
  </figure>
}
