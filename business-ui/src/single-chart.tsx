import { Button } from './basic'
import * as React from 'react'
import { DownloadIcon, inline, type CardProps } from './data-card-common'
import { Grid } from './data-table'
import { AxisLabels, horizontalBarScale, lineAxis, lineHitArea, minBand, numberLabel, SERIES_PALETTE, svgKeyDown, useContainerWidth, useLegend } from './chart-common'
import { downloadBarsChartPng, downloadSvgChartPng, type ChartLegendKey } from './chart-export'

export type SingleChartKind = 'bar' | 'column' | 'line' | 'area' | 'pie' | 'donut'
type ChartProps = CardProps & { labels: string[]; values: number[]; line?: boolean; kind?: SingleChartKind }

type PlotProps = Pick<ChartProps, 'title' | 'labels' | 'values' | 'local'> & {
  active: number | null; selected: number | null; select(index: number): void; preview(index: number | null): void
  filled?: boolean
}

const abnormal = /^(?:异常|告警|故障|超时|逾期|超限|超标|失败|不合格|未通过|高风险|error|failed|critical|overdue)$/i
function ink(label: string, value: number) {
  if (abnormal.test(label.trim())) return 'var(--dsw-alias-state-error-primary,light-dark(#c32e39,#f37079))'
  return value < 0 ? 'var(--dsw-alias-state-warn-label,light-dark(#a25d08,#ebb555))' : 'var(--ink)'
}

function Trend({ title, labels, values, local, active, selected, select, preview, filled }: PlotProps) {
  const { ref: container, width: available } = useContainerWidth(480)
  const gradId = React.useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const axis = React.useMemo(() => lineAxis(values, filled), [values, filled])
  const left = 14 + 8 * Math.max(...axis.ticks.map(t => t.label.length))
  const count = values.length, intervals = Math.max(1, count - 1)
  const width = Math.max(available, left + intervals * minBand + 18), right = width - 18
  const height = inline(local) ? 182 : local.position === 'fullscreen' ? 300 : 226
  const y = (ratio: number) => 14 + (1 - ratio) * (height - 28)
  const step = (right - left) / intervals
  const x = (i: number) => count === 1 ? (left + right) / 2 : left + i * step
  // Area plots include zero; a zoomed line's decorative tint stops at the nearest edge.
  const baseLineY = y(Math.max(0, Math.min(1, axis.ratio(0))))
  const pointsStr = values.map((v, i) => `${x(i)},${y(axis.ratio(v))}`).join(' ')
  const areaPath = count > 1 ? `M ${pointsStr} L ${x(count - 1)} ${baseLineY} L ${x(0)} ${baseLineY} Z` : ''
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
        return <g key={i} role="button" aria-label={description} aria-pressed={i === selected} aria-disabled={local.disabled}
          tabIndex={!local.disabled && i === (selected ?? 0) ? 0 : -1} onFocus={() => preview(i)} onBlur={() => preview(null)}
          onPointerEnter={() => preview(i)} onKeyDown={e => svgKeyDown(e, i, count, local.disabled, select)} onClick={() => select(i)}>
          <title>{description}</title>
          <circle cx={x(i)} cy={y(axis.ratio(v))} r={i === active ? 5.5 : 4}
            fill={i === active ? ink(labels[i], v) : 'var(--surface)'} stroke={ink(labels[i], v)} strokeWidth={2} />
          <rect {...lineHitArea(x(i), step, i, count)} y={0} height={height} fill="transparent" />
        </g>
      })}
    </svg>
    <AxisLabels {...{ labels, x, width, left, right }} spacing={76} />
  </div>
}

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
        const h = Math.abs(valY - zeroY)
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
  const scale = React.useMemo(() => horizontalBarScale(values), [values])
  const formatted = React.useMemo(() => values.map(numberLabel), [values])
  const style = { '--value-width': `${Math.max(4, ...formatted.map(text => text.length + 1))}ch`, maxHeight: inline(local) ? 320 : '62vh' } as React.CSSProperties
  return <div className="bd-bars" style={style} role="list" aria-label={`${title} 条形图`} onPointerLeave={() => preview(null)}>
    {values.map((v, i) => <div key={i} role="listitem">
      <Button type="button" className="bd-bar" disabled={local.disabled} aria-pressed={i === selected} aria-label={`${labels[i]}: ${formatted[i]}`}
        onFocus={() => preview(i)} onBlur={() => preview(null)} onPointerEnter={() => preview(i)} onClick={() => select(i)}>
        <span className="bd-bar-label">{labels[i]}</span>
        <span className="bd-track" aria-hidden="true">
          <span className="bd-fill" style={{ position: 'absolute', height: '100%', left: `${scale.left(v) * 100}%`, width: `${scale.width(v) * 100}%`, background: ink(labels[i], v) }} />
          {scale.mixed && <span className="bd-zero" style={{ position: 'absolute', top: -3, bottom: -3, left: `${scale.zero * 100}%`, transform: 'translateX(-50%)', width: 1, background: 'currentColor', opacity: .48 }} />}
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

  function stepTo(i: number) {
    select(i)
    const wrap = figureRef.current?.querySelector<HTMLElement>('.bd-plot-wrap')
    const dot = wrap?.querySelectorAll('circle')[i]
    if (!wrap || !dot) return
    const viewport = wrap.getBoundingClientRect(), point = dot.getBoundingClientRect()
    if (point.left < viewport.left + 6 || point.right > viewport.right - 6) {
      wrap.scrollLeft += point.x + point.width / 2 - viewport.x - viewport.width / 2
    }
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
          <Button type="button" className="bd-ctrl" disabled={local.disabled || selected === 0} onClick={() => stepTo((selected ?? values.length) - 1)}>上一点</Button>
          <Button type="button" className="bd-ctrl" disabled={local.disabled || selected === values.length - 1} onClick={() => stepTo((selected ?? -1) + 1)}>下一点</Button>
        </div>}
      </div>
      {rows && <div className="bd-subtable"><Grid compactLayout="table" title={`${title} 数据表`} columns={chartColumns} rows={rows} path={path} local={local} /></div>}
    </>}
  </figure>
}
