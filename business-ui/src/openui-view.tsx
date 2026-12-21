import * as React from 'react'
import type { CSSProperties } from 'react'
import { OPENUI_LIMITS, parseModelOpenUI, type ModelNode } from './openui-model'
import type { FenceReference } from './openui-fence'
import type { Data, JSONValue } from './contract'

const border = '1px solid var(--dsw-alias-border-l3, color-mix(in srgb, currentColor 22%, transparent))'
export const stackStyle: CSSProperties = { display: 'grid', gap: 12, minWidth: 0, overflowWrap: 'anywhere', lineHeight: 1.5 }
export const controlStyle: CSSProperties = {
  maxWidth: '100%', minWidth: 0, width: '100%', boxSizing: 'border-box', minHeight: 36,
  padding: '6px 10px', font: 'inherit', color: 'inherit', background: 'var(--dsw-alias-bg-layer-1, Canvas)',
  border, borderRadius: 6,
}
export const buttonStyle: CSSProperties = { ...controlStyle, cursor: 'pointer', width: 'auto' }
const heading: CSSProperties = { fontWeight: 600, fontSize: '1em', margin: 0 }
const section: CSSProperties = { ...stackStyle, border, borderRadius: 8, padding: 12 }
const tableWrapper: CSSProperties = { maxWidth: '100%', overflowX: 'auto' }
const tableStyle: CSSProperties = { width: '100%', borderCollapse: 'collapse', fontVariantNumeric: 'tabular-nums', textAlign: 'left' }
const cellStyle: CSSProperties = { padding: '7px 10px', borderBottom: border, verticalAlign: 'top', textAlign: 'left' }
const fmt = (value: JSONValue): string => value === null ? '—' : typeof value === 'boolean' ? (value ? '是' : '否') : String(value)

export function SafeSource({ code, reason }: { code: string; reason: string }) {
  return <section style={section} aria-label="OpenUI 源文本">
    <p role="status" style={{ margin: 0 }}>{reason}</p>
    <pre style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 320, overflow: 'auto' }}>{code.slice(0, OPENUI_LIMITS.source)}{code.length > OPENUI_LIMITS.source ? '\n…' : ''}</pre>
  </section>
}

type LocalState = { values: Data; update(key: string, value: JSONValue): void; disabled: boolean }
function Table({ title, columns, rows, path, local }: { title: string; columns: string[]; rows: JSONValue[][]; path: string; local: LocalState }) {
  const sort = local.values[`${path}/sort`]
  const direction = local.values[`${path}/direction`] === 'desc' ? 'desc' : 'asc'
  const column = typeof sort === 'number' && Number.isInteger(sort) && sort >= 0 && sort < columns.length ? sort : -1
  const sorted = React.useMemo(() => column < 0 ? rows : [...rows].sort((a, b) => {
    const av = a[column], bv = b[column]
    const delta = typeof av === 'number' && typeof bv === 'number' ? av - bv : fmt(av).localeCompare(fmt(bv), undefined, { numeric: true })
    return direction === 'asc' ? delta : -delta
  }), [rows, column, direction])
  const size = 15, lastPage = Math.max(0, Math.ceil(rows.length / size) - 1)
  const requestedPage = local.values[`${path}/page`]
  const page = typeof requestedPage === 'number' && Number.isInteger(requestedPage) ? Math.min(lastPage, Math.max(0, requestedPage)) : 0
  return <section style={stackStyle} aria-label={title}>
    <h3 style={heading}>{title}</h3>
    {rows.length ? <>
      <div style={tableWrapper} tabIndex={0} role="region" aria-label={`${title}（横向可滚动）`}>
        <table style={tableStyle}>
          <thead><tr>{columns.map((label, i) => <th key={i} scope="col" style={cellStyle} aria-sort={i === column ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
            <button type="button" style={buttonStyle} disabled={local.disabled} onClick={() => {
              // One state update carries both sort choices so neither is lost.
              local.update(`${path}/sortChoice`, [i, i === column && direction === 'asc' ? 'desc' : 'asc'])
            }}>{label}{i === column ? direction === 'asc' ? ' ↑' : ' ↓' : ''}</button>
          </th>)}</tr></thead>
          <tbody>{sorted.slice(page * size, (page + 1) * size).map((row, i) => <tr key={i}>{row.map((value, j) => <td key={j} style={cellStyle}>{fmt(value)}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {lastPage > 0 && <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <button type="button" style={buttonStyle} disabled={local.disabled || page === 0} onClick={() => local.update(`${path}/page`, page - 1)}>上一页</button>
        <span role="status">第 {page + 1} / {lastPage + 1} 页，共 {rows.length} 行</span>
        <button type="button" style={buttonStyle} disabled={local.disabled || page >= lastPage} onClick={() => local.update(`${path}/page`, page + 1)}>下一页</button>
      </div>}
    </> : <p style={{ margin: 0 }}>暂无数据</p>}
  </section>
}

// Single series: category/value are printed, so no identity depends on hue.
const mark = 'light-dark(#257de0, #338ced)'
const numberLabel = (n: number) => n.toLocaleString(undefined, { maximumSignificantDigits: 17 })
function Chart({ title, labels, values, line }: { title: string; labels: string[]; values: number[]; line: boolean }) {
  const [active, setActive] = React.useState<number | null>(null)
  const min = Math.min(0, ...values), max = Math.max(0, ...values)
  const span = max - min || 1
  const pos = (v: number) => (v - min) / span
  const zero = pos(0) * 100
  const width = 540, height = 180, left = 42, right = 18, top = 16, bottom = 27
  const x = (i: number) => left + (values.length === 1 ? 0.5 : i / Math.max(1, values.length - 1)) * (width - left - right)
  const y = (value: number) => top + (1 - pos(value)) * (height - top - bottom)
  const ticks = min === max ? [0] : min < 0 && max > 0 ? [max, 0, min] : [max, min]
  const activeValue = active !== null && active >= 0 && active < values.length ? active : null
  return <figure style={{ ...stackStyle, margin: 0 }}>
    <figcaption style={heading}>{title}</figcaption>
    {!values.length ? <p style={{ margin: 0 }}>暂无数据</p> : <>
      {line ? <>
        <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="group" aria-label={`${title} 趋势图`} style={{ display: 'block', maxHeight: 320 }}>
          {ticks.map((v, i) => <g key={i}>
            <line x1={left} x2={width - right} y1={y(v)} y2={y(v)} stroke="currentColor" strokeOpacity={v === 0 ? 0.45 : 0.15} />
            <text x={left - 5} y={y(v)} textAnchor="end" dominantBaseline="central" fontSize={11} fill="currentColor">{Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(v)}</text>
          </g>)}
          {activeValue !== null && <line x1={x(activeValue)} x2={x(activeValue)} y1={top} y2={height - bottom} stroke="currentColor" strokeDasharray="3 3" strokeOpacity={0.6} />}
          <polyline points={values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke={mark} strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          {values.map((v, i) => <g key={i} tabIndex={0} role="button" aria-label={`${labels[i]}: ${numberLabel(v)}`} onFocus={() => setActive(i)} onPointerEnter={() => setActive(i)} onClick={() => setActive(i)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setActive(i) } }}>
            <circle cx={x(i)} cy={y(v)} r={14} fill="transparent" />
            <circle cx={x(i)} cy={y(v)} r={activeValue === i ? 5 : 4} fill={mark} stroke="Canvas" strokeWidth={2} />
            <title>{labels[i]}: {numberLabel(v)}</title>
          </g>)}
          <text x={left} y={height - 6} fontSize={11} fill="currentColor">{labels[0].slice(0, 16)}</text>
          {labels.length > 1 && <text x={width - right} y={height - 6} textAnchor="end" fontSize={11} fill="currentColor">{labels[labels.length - 1].slice(0, 16)}</text>}
        </svg>
        <div role="status" style={{ minHeight: '1.5em', fontVariantNumeric: 'tabular-nums' }}>{activeValue === null ? '选择数据点查看数值' : `${labels[activeValue]}: ${numberLabel(values[activeValue])}`}</div>
      </> : <div style={{ display: 'grid', gap: 6 }} role="list" aria-label={`${title} 条形图`}>
        <div aria-hidden="true" style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85em' }}><span>{numberLabel(min)}</span><span>{numberLabel(max)}</span></div>
        {values.map((v, i) => <div key={i} role="listitem" title={`${labels[i]}: ${numberLabel(v)}`} style={{ display: 'grid', gap: 4 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><span>{labels[i]}</span><span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{numberLabel(v)}</span></div>
          <div aria-hidden="true" style={{ position: 'relative', height: 9, background: 'var(--dsw-alias-bg-layer-1, Canvas)' }}>
            <div style={{ position: 'absolute', background: 'currentColor', opacity: 0.45, left: `${zero}%`, height: '100%', width: 1 }} />
            <div style={{ position: 'absolute', left: `${Math.min(pos(v) * 100, zero)}%`, width: `${Math.abs(pos(v) * 100 - zero)}%`, height: '100%', background: mark, borderRadius: v < 0 ? '4px 0 0 4px' : '0 4px 4px 0' }} />
          </div>
        </div>)}
      </div>}
      <details><summary>查看数据表</summary><div style={tableWrapper}><table style={tableStyle}><thead><tr><th scope="col" style={cellStyle}>项目</th><th scope="col" style={cellStyle}>数值</th></tr></thead><tbody>{values.map((v, i) => <tr key={i}><td style={cellStyle}>{labels[i]}</td><td style={cellStyle}>{numberLabel(v)}</td></tr>)}</tbody></table></div></details>
    </>}
  </figure>
}

function Node({ node, path, local }: { node: ModelNode; path: string; local: LocalState }): React.ReactNode {
  const { props: p, typeName } = node
  const childList = (children: unknown) => (children as ModelNode[]).map((item, i) => <Node key={i} node={item} path={`${path}/${i}`} local={local} />)
  switch (typeName) {
    case 'Card': return <section style={section}><h3 style={heading}>{p.title as string}</h3>{childList(p.children)}</section>
    case 'Stack': return <div style={stackStyle}>{childList(p.children)}</div>
    case 'Heading': return <h3 style={heading}>{p.text as string}</h3>
    case 'Text': return <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{p.text as string}</p>
    case 'Table': return <Table title={p.title as string} columns={p.columns as string[]} rows={p.rows as JSONValue[][]} path={path} local={local} />
    case 'BarChart': case 'LineChart': return <Chart title={p.title as string} labels={p.labels as string[]} values={p.values as number[]} line={typeName === 'LineChart'} />
    case 'Form': return <fieldset style={{ ...section, minWidth: 0, margin: 0 }} disabled={local.disabled}><legend>{p.title as string}</legend><small>仅当前卡片本地选择，不发送数据。</small>{childList(p.fields)}</fieldset>
    case 'Select': {
      const options = p.options as string[]
      const value = local.values[path]
      return <label style={stackStyle}>{p.label as string}<select aria-label={p.label as string} disabled={local.disabled} style={controlStyle} value={typeof value === 'string' && options.includes(value) ? value : ''} onChange={e => local.update(path, e.target.value)}>
        <option value="">请选择</option>{options.map(o => <option key={o} value={o}>{o}</option>)}
      </select></label>
    }
    case 'Checkbox': return <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 36 }}><input type="checkbox" disabled={local.disabled} checked={local.values[path] === true} onChange={e => local.update(path, e.target.checked)} />{p.label as string}</label>
  }
}

export function ModelOpenUI({ reference, state, setState }: { reference: FenceReference; state: Data; setState(patch: Data): void }) {
  const parsed = React.useMemo(() => reference.limited ? { ok: false as const, reason: '内容超过长度限制' } : parseModelOpenUI(reference.code), [reference.code, reference.limited])
  const stored = state.modelValues
  const values = state.modelRevision === reference.revision && stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}
  const local: LocalState = { values, disabled: reference.streaming, update(key, value) {
    if (reference.streaming) return
    const next = { ...values }
    if (key.endsWith('/sortChoice') && Array.isArray(value)) {
      const base = key.slice(0, -'/sortChoice'.length)
      next[`${base}/sort`] = value[0]
      next[`${base}/direction`] = value[1]
      next[`${base}/page`] = 0
    } else next[key] = value
    setState({ modelRevision: reference.revision, modelValues: next })
  } }
  return <section style={stackStyle} aria-label="模型生成的 OpenUI">
    <small>模型生成内容 · 只读数据与本地交互，不执行任何业务操作</small>
    {parsed.ok ? <Node node={parsed.root} path="root" local={local} /> : <SafeSource code={reference.code} reason={reference.streaming && !reference.limited ? '正在生成 OpenUI…' : `无法渲染：${parsed.reason}`} />}
  </section>
}
