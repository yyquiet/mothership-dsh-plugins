import { controls } from '../src/controls'
import test from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { registerOpenUI, openuiAdapter } from '../src/openui'
import { ModelOpenUI, updateTableState } from '../src/openui-view'
import { parseModelOpenUI } from '../src/openui-model'
import type { CardProps, Data, EngineAPI, Source, ViewDefinition, ViewProps } from '../src/contract'

const sample = `root = Card("Chart and form", [Table("Items", ["Item", "Count"], [["Lamp", 7]]), BarChart("Sales", ["Jan"], [7]), Form("Local", [Select("Region", ["North", "South"]), Checkbox("Archived")]), Text("<img src=\\"https://example.invalid/p.png\\">")])`

test('model rendering uses real table/chart and bounded local inputs, never interprets HTML or remote assets', () => {
  const parsed = parseModelOpenUI(sample)
  if (!parsed.ok) assert.fail(parsed.reason)
  const html = renderToStaticMarkup(<ModelOpenUI controls={controls} reference={{ root: parsed.root, streaming: false }}
    state={{ modelValues: { 'root/2/0': 'South', 'root/2/1': true } }} setState={() => { throw Error('render must be inert') }} />)
  assert.match(html, /<table/)
  assert.match(html, /<figure/)
  assert.match(html, /<fieldset/)
  assert.match(html, /role="combobox"[^>]*>.*>South</)
  assert.match(html, /role="checkbox"[^>]*aria-checked="true"/)
  assert.match(html, /&lt;img src=/)
  assert.doesNotMatch(html, /<img\b|<script\b|<form\b|<a\b|<iframe\b/)
  const streaming = renderToStaticMarkup(<ModelOpenUI controls={controls} reference={{ root: parsed.root, streaming: true }} state={{}} setState={inert} />)
  assert.match(streaming, /<fieldset[^>]*disabled/)
  assert.match(streaming, /role="combobox"[^>]*disabled/)
})

test('malformed children stay local; metrics and status have text and historical bars remain visible', () => {
  const result = parseModelOpenUI(`root = Card("运营", [Metric("库存", 0, "neutral"), Metric("完成率", "98%", "success"),
    Status("到期", "warning"), Status("逾期", "danger"), Table("private marker", ["A"], [[1, 2]]),
    Text("ignored", false), BarChart("销量", ["书"], [18], "horizontal"), Form("选项", [Select("秘密", []), Checkbox("归档")])])`)
  if (!result.ok) assert.fail(result.reason)
  const html = renderToStaticMarkup(<ModelOpenUI controls={controls} reference={{ root: result.root, streaming: false }} state={{ modelValues: { 'root/7/1': true } }} setState={inert} />)
  assert.match(html, /库存.*>0<.*完成率.*98%/)
  assert.match(html, /注意.*到期.*风险.*逾期/)
  assert.match(html, /无法显示 Table.*无法显示 Text/)
  assert.match(html, /aria-label="书: 18"/)
  assert.match(html, /无法显示 Select.*aria-checked="true".*归档/)
  assert.doesNotMatch(html, /private marker|ignored|秘密/)
})

test('blank model labels fall back locally instead of rendering unnamed controls', () => {
  for (const label of ['', ' \t\n　']) {
    const literal = JSON.stringify(label)
    const result = parseModelOpenUI(`root = Form("选项", [Select(${literal}, ["地区"]), Checkbox(${literal}), Checkbox("归档")])`)
    if (!result.ok) assert.fail(result.reason)
    const html = renderToStaticMarkup(<ModelOpenUI controls={controls} reference={{ root: result.root, streaming: false }} state={{}} setState={inert} />)
    assert.match(html, /无法显示 Select.*无法显示 Checkbox.*归档/)
    assert.doesNotMatch(html, /role="combobox"/)
    assert.equal(html.match(/role="checkbox"/g)?.length, 1)
  }
})

test('FilterTable scopes both predicates to its rows and shares state across surfaces, independent of Form', () => {
  const parsed = parseModelOpenUI(`root = Stack([Form("偏好", [Select("区域", ["南", "北"]), Checkbox("异常")]),
    FilterTable("库存", ["产品", "数量", "状态", "区域"], [["书", 3, "正常", "北"], ["纸", -1, "异常", "北"], ["笔", 9, "正常", "南"]], "区域", "状态", "异常", "产品", "数量")])`)
  if (!parsed.ok) assert.fail(parsed.reason)
  const reference = { root: parsed.root, streaming: false }
  function render(values: Data, position: 'inline' | 'sidebar' | 'fullscreen') {
    return renderToStaticMarkup(<ModelOpenUI controls={controls} reference={reference} position={position} state={{ modelValues: values }} setState={inert} />)
  }
  const initial = { 'root/0/0': '南', 'root/0/1': true }
  const all = render(initial, 'inline')
  assert.match(all, /aria-label="书: 3"/)
  assert.match(all, /aria-label="笔: 9"/)
  const north = updateTableState({ ...initial, 'root/1/chart/point': 0 }, 'root/1/filter', '北')
  const two = render(north, 'sidebar')
  assert.match(two, /<td[^>]*>书<.*<td[^>]*>纸</)
  assert.match(two, /aria-label="纸: -1"/)
  assert.doesNotMatch(two, />笔<|aria-label="笔:|aria-pressed="true"/)
  const flagged = updateTableState(north, 'root/1/flag', true)
  for (const position of ['inline', 'sidebar', 'fullscreen'] as const) {
    const one = render(flagged, position)
    assert.match(one, /<td[^>]*>纸</)
    assert.match(one, /aria-label="纸: -1"/)
    assert.doesNotMatch(one, />书<|>笔<|aria-label="[书笔]:/)
  }
  const empty = render(updateTableState(flagged, 'root/1/filter', '南'), 'fullscreen')
  assert.match(empty, /没有符合条件的记录/)
  assert.doesNotMatch(empty, /<table|<figure/)
  const restored = render(updateTableState(flagged, 'root/1/filter', ''), 'inline')
  assert.match(restored, /role="combobox"[^>]*>.*>南</)
  assert.match(restored, /aria-label="纸: -1"/)
  assert.doesNotMatch(restored, /aria-label="[书笔]:/)
})

test('sort and filter reset stale pages while preserving sort', () => {
  const rows = Array.from({ length: 12 }, (_, i) => ['A', i])
  const result = parseModelOpenUI(`root = FilterTable("T", ["类别", "数"], ${JSON.stringify(rows)}, "类别", "类别", "A", "数", "数")`)
  if (!result.ok) assert.fail(result.reason)
  const sorted = updateTableState({ 'root/page': 1 }, 'root/sortChoice', [1, 'desc'])
  const filtered = updateTableState({ ...sorted, 'root/page': 2, 'root/chart/page': 2, 'root/chart/table': true }, 'root/filter', 'A')
  for (const modelValues of [sorted, filtered]) {
    const html = renderToStaticMarkup(<ModelOpenUI controls={controls} reference={{ root: result.root, streaming: false }} state={{ modelValues }} setState={inert} />)
    assert.match(html, /模型生成内容/)
    assert.match(html, /aria-sort="descending".*<td[^>]*>11<.*<td[^>]*>10</s)
    assert.doesNotMatch(html, /第 [23] \/ 3 页/)
  }
})

test('flow-local fences use read-only sources; a bad program never mounts a card or discloses source', async () => {
  const sources: Source[] = []
  let registered: ViewDefinition | undefined
  let rendererDisposed = 0, viewDisposed = 0
  const api: EngineAPI = {
    version: '2.0', controls, registerContent: inert,
    registerRenderer(adapter) { assert.equal(adapter.id, 'openui'); return () => { rendererDisposed++ } },
    registerView(definition) {
      registered = definition
      return { Card({ source }: CardProps) { sources.push(source); return <div>Model card</div> }, dispose() { viewDisposed++ }, invalidate() {}, release() {} }
    },
  }
  const extension = registerOpenUI(api)
  assert.ok(extension)
  assert.equal(registered?.actions, undefined)
  const { Fence } = extension
  const props = { code: 'root = Text("same")', streaming: false, sessionId: 'session-1', blockKey: 'node:4', index: 0 }
  renderToStaticMarkup(<><Fence {...props} /><Fence {...props} index={1} /></>)
  assert.equal(sources.length, 2)
  assert.notEqual(sources[0].id, sources[1].id)
  assert.deepEqual(sources[0].context, { sessionId: 'session-1' })
  assert.equal(sources[0].writable, false)
  assert.equal(registered?.validateSource(sources[0]), true)
  assert.deepEqual(await registered?.load({ source: sources[0], signal: AbortSignal.abort(), state: {} }), { data: {} })
  assert.match(renderToStaticMarkup(<Fence {...props} sessionId="" />), /same/)
  for (const code of ['root = Image("https://example.invalid/p.png")', 'root = Action("ticket.transfer")', 'root = Text("private marker")' + ' '.repeat(24_000)]) {
    const fallback = renderToStaticMarkup(<Fence {...props} code={code} />)
    assert.match(fallback, /无法显示/)
    assert.doesNotMatch(fallback, /<pre|<button|<img|example.invalid|ticket.transfer|private marker|root =/)
  }
  assert.equal(sources.length, 2)
  extension.dispose(); extension.dispose()
  assert.deepEqual([rendererDisposed, viewDisposed], [1, 1])
  assert.equal(registerOpenUI({ ...api, registerView: () => null }), null)
  assert.equal(rendererDisposed, 2)
  assert.equal(registerOpenUI({ ...api, registerView: () => { throw Error('view registration failed') } }), null)
  assert.equal(rendererDisposed, 3)
})

const inert = () => { throw Error('render cannot perform an operation') }
const viewProps: ViewProps = {
  controls,
  source: { kind: 'ticket.reference', id: 'call', context: { sessionId: 's' }, reference: 'public-ref', writable: true },
  snapshot: { data: { ticket: { currentAssignee: 'Current', availableAssignees: [{ value: 'b', label: 'Next' }] } }, identity: { accountId: 'a', customerId: 'c' }, target: 'target', version: 1, expiresAt: Date.now() + 45_000, allowedActions: ['ticket.transfer'] },
  status: 'ready', message: '', state: {}, draft: { assigneeId: 'b', reason: 'Change' }, setField: inert, setState: inert, refresh: inert, requestAction: inert,
  configuration: { schemaVersion: '1.0', view: 'ticket.detail', renderer: 'openui', source: 'ticket.reference', fields: [
    { component: 'Text', bind: 'ticket.currentAssignee', label: 'Current assignee' },
    { component: 'Select', field: 'assigneeId', options: 'ticket.availableAssignees', required: true, label: 'Recipient' },
    { component: 'Textarea', field: 'reason', required: true, label: 'Reason' },
  ], actions: [{ action: 'ticket.transfer', label: 'Confirm transfer' }] },
}

test('trusted renderer renders configured ticket fields and only enabled actions from authorized snapshot', () => {
  const View = openuiAdapter.component
  const html = renderToStaticMarkup(<View {...viewProps} />)
  assert.match(html, /Current assignee/)
  assert.match(html, /role="combobox"[^>]*>.*>Next</)
  assert.match(html, /<textarea[^>]*>Change<\/textarea>/)
  assert.match(html, /<button[^>]*>Confirm transfer<\/button>/)
  assert.doesNotMatch(html, /<button[^>]*disabled/)
  const confirming = renderToStaticMarkup(<View {...viewProps} status="confirming" />)
  assert.doesNotMatch(confirming, /role="combobox"[^>]*disabled|<textarea[^>]*disabled/)
  assert.match(confirming, /<button[^>]*disabled/)
  assert.match(renderToStaticMarkup(<View {...viewProps} draft={{ assigneeId: 'forged', reason: 'Change' }} />), /<button[^>]*disabled/)
  assert.match(renderToStaticMarkup(<View {...viewProps} source={{ ...viewProps.source, writable: false }} />), /role="combobox"[^>]*disabled/)
  const expired = renderToStaticMarkup(<View {...viewProps} snapshot={{ ...viewProps.snapshot!, expiresAt: 1 }} />)
  assert.doesNotMatch(expired, /Current assignee|Confirm transfer/)
  assert.doesNotMatch(renderToStaticMarkup(<View {...viewProps} snapshot={{ ...viewProps.snapshot!, allowedActions: [] }} />), /Confirm transfer/)
})

test('a blank rejection reason or stale recipient only disables the action that uses it', () => {
  const View = openuiAdapter.component
  const fields: Record<string, string[]> = { approve: [], reject: ['reason'], transfer: ['assigneeId'] }
  const ids = Object.keys(fields)
  const render = (draft: Data) => renderToStaticMarkup(<View {...viewProps} draft={draft}
    snapshot={{ ...viewProps.snapshot!, allowedActions: ids }} actionFields={id => fields[id]}
    configuration={{ ...viewProps.configuration!, actions: ids.map(action => ({ action, label: action })) }} />)
  const disabled = (draft: Data) => Array.from(render(draft).matchAll(/data-business-action="(\w+)"[^>]*disabled/g), match => match[1])
  assert.deepEqual(disabled({}), ['reject', 'transfer'])
  assert.deepEqual(disabled({ reason: '  ', assigneeId: 'b' }), ['reject'])
  assert.deepEqual(disabled({ reason: 'Invalid order', assigneeId: 'removed' }), ['transfer'])
  assert.deepEqual(disabled({ reason: 'Invalid order', assigneeId: 'b' }), [])
})

test('trusted field layout receives only declared leading text and preserves engine-owned form controls', () => {
  const View = openuiAdapter.component
  const layout: ViewProps['fieldLayout'] = ({ values, children, readOnly }) => {
    assert.deepEqual(Object.keys(values), ['ticket.currentAssignee'])
    return <div><strong>{values['ticket.currentAssignee']}</strong>{readOnly ? '只读' : children}</div>
  }
  const html = renderToStaticMarkup(<View {...viewProps} fieldLayout={layout} />)
  assert.match(html, /<strong>Current<\/strong>/)
  assert.doesNotMatch(html, /Current assignee/)
  assert.match(html, /role="combobox"/)
  assert.match(html, /data-business-action="ticket.transfer"/)
  const readOnly = renderToStaticMarkup(<View {...viewProps} fieldLayout={layout} snapshot={{ ...viewProps.snapshot!, allowedActions: [] }} />)
  assert.match(readOnly, /只读/)
  assert.doesNotMatch(readOnly, /Confirm transfer|textarea/)
  const expired = renderToStaticMarkup(<View {...viewProps} fieldLayout={layout} snapshot={{ ...viewProps.snapshot!, expiresAt: 1 }} />)
  assert.doesNotMatch(expired, /Current|Confirm transfer/)
})
