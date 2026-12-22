import * as React from 'react'
import type { CSSProperties } from 'react'
import type { ModelNode, ModelTone } from './openui-model'
import type { FenceReference } from './openui-fence'
import type { Data, JSONValue } from './contract'
import { Table, Chart, MultiSeriesChart, type LocalState, type SingleChartKind } from './data-cards'

const border = '1px solid var(--dsw-alias-border-l2, light-dark(#e2e6ee, #2a3344))'
export const stackStyle: CSSProperties = {
  display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12, minWidth: 0, overflowWrap: 'anywhere', lineHeight: 1.55,
}
export const controlStyle: CSSProperties = {
  maxWidth: '100%', minWidth: 0, width: '100%', boxSizing: 'border-box', minHeight: 34,
  padding: '5px 10px', font: 'inherit', fontSize: 13, color: 'inherit',
  background: 'var(--dsw-alias-bg-base, light-dark(#ffffff, #171c26))',
  border, borderRadius: 6,
}
export const buttonStyle: CSSProperties = { ...controlStyle, cursor: 'pointer', width: 'auto', fontWeight: 500 }
const heading: CSSProperties = { fontWeight: 600, fontSize: '0.95em', margin: 0, padding: 0, maxWidth: '100%', letterSpacing: '-0.01em' }
const secondary: CSSProperties = { color: 'var(--dsw-alias-label-secondary, light-dark(#566175, #98a4b8))', fontSize: 'max(12px, 0.86em)' }
const fields: CSSProperties = { ...stackStyle, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 12rem), 1fr))', gap: '8px 12px', alignItems: 'end' }
const group: CSSProperties = { minWidth: 0, margin: 0, padding: 0, border: 0 }
const toneLabels: Record<ModelTone, string> = {
  neutral: '', success: '正常', warning: '注意', danger: '风险',
}

type ControlProps = { label: string; path: string; local: LocalState }
function Select({ label, options, value, empty, path, local }: ControlProps & { options: string[]; value: string; empty: string }) {
  return <label className="oui-ctrl-field">
    <span className="oui-ctrl-label">{label}</span>
    <select className="oui-select" aria-label={label} disabled={local.disabled} value={value} onChange={e => local.update(path, e.target.value)}>
      <option value="">{empty}</option>{options.map(o => <option key={o} value={o}>{o}</option>)}
    </select>
  </label>
}

function Checkbox({ label, path, local }: ControlProps) {
  const checked = local.values[path] === true
  return <label className={`oui-check${checked ? ' is-checked' : ''}`} data-disabled={local.disabled || undefined}>
    <input type="checkbox" disabled={local.disabled} checked={checked} onChange={e => local.update(path, e.target.checked)} />
    <span>{label}</span>
  </label>
}

type NodeProps = { node: ModelNode; path: string; local: LocalState }
function FilterTable({ node, path, local }: NodeProps) {
  const p = node.props
  const columns = p.columns as string[], rows = p.rows as JSONValue[][]
  const filter = columns.indexOf(p.filterColumn as string), flag = columns.indexOf(p.flagColumn as string)
  const category = columns.indexOf(p.labelColumn as string), value = columns.indexOf(p.valueColumn as string)
  const options = React.useMemo(() => {
    const choices = new Set<string>()
    for (const row of rows) choices.add(row[filter] as string)
    return [...choices]
  }, [rows, filter])
  const selected = local.values[`${path}/filter`]
  const choice = typeof selected === 'string' && options.includes(selected) ? selected : ''
  const flagged = local.values[`${path}/flag`] === true
  const visible = React.useMemo(() => !choice && !flagged ? rows : rows.filter(row =>
    (!choice || row[filter] === choice) && (!flagged || row[flag] === p.flagValue)
  ), [rows, choice, flagged, filter, flag, p.flagValue])
  const labels = React.useMemo(() => visible.map(row => String(row[category])), [visible, category])
  const values = React.useMemo(() => visible.map(row => row[value] as number), [visible, value])
  return <section className="oui-filter-table" style={stackStyle} aria-label={p.title as string}>
    <fieldset disabled={local.disabled || !rows.length} style={group}>
      <legend style={heading}>{p.title as string}</legend>
      <div className="oui-controls" style={{ marginTop: 8 }}>
        <Select label={columns[filter]} options={options} value={choice} empty="全部" path={`${path}/filter`} local={local} />
        <Checkbox label={`只看${columns[flag]}为“${p.flagValue}”的记录`} path={`${path}/flag`} local={local} />
      </div>
    </fieldset>
    <span role="status" style={secondary}>{!rows.length ? '暂无数据' : !visible.length ? '没有符合条件的记录，请调整筛选条件。' : `符合条件 ${visible.length} 条，共 ${rows.length} 条`}</span>
    {visible.length > 0 && <div className="oui-split" data-fullscreen={local.position === 'fullscreen' || undefined}>
      <Table title="明细" columns={columns} rows={visible} path={path} local={local} />
      <Chart title={`${columns[category]} · ${columns[value]}`} labels={labels} values={values} kind="bar" path={`${path}/chart`} local={local} />
    </div>}
  </section>
}

// Group adjacent metrics or statuses without changing the paths of later controls.
function Children({ nodes, path, local }: { nodes: ModelNode[]; path: string; local: LocalState }) {
  const parts: React.ReactNode[] = []
  for (let i = 0; i < nodes.length;) {
    const start = i, kind = nodes[i].typeName
    const grouped = kind === 'Metric' || kind === 'Status'
    const target: React.ReactNode[] = grouped ? [] : parts
    do {
      target.push(<Node key={i} node={nodes[i]} path={`${path}/${i}`} local={local} />)
      i++
    } while (grouped && nodes[i]?.typeName === kind)
    if (kind === 'Metric') parts.push(<div key={start} className="oui-metrics">{target}</div>)
    else if (kind === 'Status') parts.push(<div key={start} className="oui-statuses">{target}</div>)
  }
  return parts
}

const singleChartMap: Partial<Record<ModelNode['typeName'], SingleChartKind>> = {
  BarChart: 'bar',
  ColumnChart: 'column',
  LineChart: 'line',
  AreaChart: 'area',
  PieChart: 'pie',
  DonutChart: 'donut',
}

function Node({ node, path, local }: NodeProps): React.ReactNode {
  const { props: p, typeName } = node
  if (node.type === 'fallback') return <span role="status" className="oui-fallback">无法显示 {typeName}：组件参数不匹配。</span>
  switch (typeName) {
    case 'Card': return <section className="oui-card-section" style={stackStyle}><h3 className="oui-card-title">{p.title as string}</h3><Children nodes={p.children as ModelNode[]} path={path} local={local} /></section>
    case 'Stack': return <div style={stackStyle}><Children nodes={p.children as ModelNode[]} path={path} local={local} /></div>
    case 'Heading': return <h3 style={heading}>{p.text as string}</h3>
    case 'Text': return <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{p.text as string}</p>
    case 'Metric': case 'Status': {
      const tone = p.tone as ModelTone
      const label = toneLabels[tone]
      const showHint = Boolean(label && label !== p.text)
      if (typeName === 'Status') return <span className="oui-badge" data-tone={tone}>
        <i className="oui-badge-dot" aria-hidden="true" />
        {showHint && <span className="oui-badge-hint">{label}</span>}
        <span>{p.text as string}</span>
      </span>
      return <dl className="oui-metric" data-tone={tone}>
        <dt><span>{p.label as string}</span>{showHint && <span className="oui-badge" data-tone={tone}>{label}</span>}</dt>
        <dd>{p.value as string | number}</dd>
      </dl>
    }
    case 'Table': return <Table title={p.title as string} columns={p.columns as string[]} rows={p.rows as JSONValue[][]} path={path} local={local} />
    case 'FilterTable': return <FilterTable node={node} path={path} local={local} />
    case 'BarChart': case 'ColumnChart': case 'LineChart': case 'AreaChart': case 'PieChart': case 'DonutChart':
      return <Chart title={p.title as string} labels={p.labels as string[]} values={p.values as number[]}
        kind={singleChartMap[typeName]} path={path} local={local} />
    case 'StackedBarChart': case 'MultiLineChart':
      return <MultiSeriesChart title={p.title as string} labels={p.labels as string[]} series={p.series as string[]}
        rows={p.rows as number[][]} kind={typeName === 'StackedBarChart' ? 'stacked-bar' : 'multi-line'} path={path} local={local} />
    case 'Form': return <fieldset className="oui-form" style={group} disabled={local.disabled}>
      <legend style={heading}>{p.title as string}</legend>
      <div style={{ ...fields, margin: '8px 0 6px' }}><Children nodes={p.fields as ModelNode[]} path={path} local={local} /></div>
      <small style={secondary}>仅记录本地选择，不筛选其他数据，也不发送。</small>
    </fieldset>
    case 'Select': {
      const options = p.options as string[], value = local.values[path]
      return <Select label={p.label as string} options={options} value={typeof value === 'string' && options.includes(value) ? value : ''} empty="请选择" path={path} local={local} />
    }
    case 'Checkbox': return <Checkbox label={p.label as string} path={path} local={local} />
  }
}

export function updateTableState(values: Data, key: string, value: JSONValue): Data {
  const next = { ...values }
  if (key.endsWith('/sortChoice') && Array.isArray(value)) {
    const base = key.slice(0, -'/sortChoice'.length)
    next[`${base}/sort`] = value[0]
    next[`${base}/direction`] = value[1]
    next[`${base}/page`] = 0
  } else {
    next[key] = value
    if ((key.endsWith('/hiddenSlices') || key.endsWith('/hiddenSeries')) && Array.isArray(value)) {
      const base = key.slice(0, key.lastIndexOf('/'))
      next[`${base}/page`] = 0
      if (key.endsWith('/hiddenSlices') && value.includes(next[`${base}/point`])) delete next[`${base}/point`]
    } else if (key.endsWith('/filter') || key.endsWith('/flag')) {
      const base = key.slice(0, key.lastIndexOf('/'))
      next[`${base}/page`] = 0
      next[`${base}/chart/page`] = 0
      delete next[`${base}/chart/point`]
    }
  }
  return next
}

export function ModelOpenUI({ reference, state, setState, position }: {
  reference: FenceReference; state: Data; setState(patch: Data): void; position?: LocalState['position']
}) {
  const stored = state.modelValues
  const values = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}
  const local: LocalState = { values, position, disabled: reference.streaming, update(key, value) {
    if (!reference.streaming) setState({ modelValues: updateTableState(values, key, value) })
  } }
  return <section className="bui-model" style={stackStyle} aria-label="模型生成的卡片">
    <small className="bui-model-hint">{!position && '模型生成内容 · '}仅供查看，卡片内的操作不会提交到业务系统。</small>
    <Node node={reference.root} path="root" local={local} />
  </section>
}
