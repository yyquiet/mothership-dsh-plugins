import { Button } from './basic'
import * as React from 'react'
import { DownloadIcon, inline, type CardProps } from './data-card-common'
import { Grid } from './data-table'
import { AxisLabels, lineAxis, lineHitArea, minBand, numberLabel, SERIES_PALETTE, svgKeyDown, useContainerWidth, useLegend } from './chart-common'
import { downloadSvgChartPng } from './chart-export'

export type MultiChartKind = 'stacked-bar' | 'multi-line'
type MultiChartProps = CardProps & { labels: string[]; series: string[]; rows: number[][]; kind: MultiChartKind }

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
  const intervals = kind === 'stacked-bar' ? labels.length : Math.max(1, labels.length - 1)
  const width = Math.max(available, left + intervals * minBand + 16)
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
              <rect {...lineHitArea(xOf(c), lineStep, c, count)} y={0} height={height} fill="transparent" />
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
