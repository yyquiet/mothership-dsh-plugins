import test from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { registerOpenUI, openuiAdapter } from '../src/openui'
import { ModelOpenUI } from '../src/openui-view'
import type { CardProps, EngineAPI, Source, ViewDefinition, ViewProps } from '../src/contract'

const sample = `root = Card("Chart and form", [Table("Items", ["Item", "Count"], [["Lamp", 7]]), BarChart("Sales", ["Jan"], [7]), Form("Local", [Select("Region", ["North", "South"]), Checkbox("Archived")]), Text("<img src=\\"https://example.invalid/p.png\\">")])`

test('model rendering uses real table/chart and bounded local inputs, never interprets HTML or remote assets', () => {
  const html = renderToStaticMarkup(<ModelOpenUI reference={{ code: sample, limited: false, streaming: false, revision: 2 }}
    state={{ modelRevision: 2, modelValues: { 'root/2/0': 'South', 'root/2/1': true } }} setState={() => { throw Error('render must be inert') }} />)
  assert.match(html, /<table/)
  assert.match(html, /<figure/)
  assert.match(html, /<fieldset/)
  assert.match(html, /<option value="South" selected="">South/)
  assert.match(html, /type="checkbox"[^>]*checked=""|checked=""[^>]*type="checkbox"/)
  assert.match(html, /&lt;img src=/)
  assert.doesNotMatch(html, /<img\b|<script\b|<form\b|<a\b|<iframe\b/)
  const fallback = renderToStaticMarkup(<ModelOpenUI reference={{ code: 'root = Image("https://example.invalid/p.png")', streaming: false, limited: false, revision: 1 }} state={{}} setState={() => {}} />)
  assert.match(fallback, /<pre/)
  assert.doesNotMatch(fallback, /<img\b/)
})

test('host registration is language-keyed, model source is per mount, session scoped, and never writable', async () => {
  const sources: Source[] = []
  let registered: ViewDefinition | undefined, slot: any, Layer: React.ComponentType<any> | undefined
  let rendererDisposed = 0, viewDisposed = 0, slotDisposed = 0
  const api: EngineAPI = {
    version: '1.0',
    registerRenderer(adapter) { assert.equal(adapter.id, 'openui'); return () => { rendererDisposed++ } },
    registerView(definition) {
      registered = definition
      return { Card({ source }: CardProps) { sources.push(source); return <div>Model card</div> }, dispose() { viewDisposed++ }, invalidate() {}, release() {} }
    },
  }
  const ctx = { slots: {
    inject(name: string, setup: () => () => void) { assert.equal(name, 'conversation.chat.markdown.fence'); return setup() },
    register(options: unknown, component: React.ComponentType<any>) { slot = options; Layer = component; return () => { slotDisposed++ } },
  } }
  const stop = registerOpenUI(ctx, api)
  assert.equal(slot.name, 'conversation.chat.markdown.fence')
  assert.equal(slot.key, 'openui')
  assert.deepEqual(slot.inject('session-1'), { sessionId: 'session-1' })
  assert.equal(registered?.actions, undefined)
  assert.ok(Layer)
  const Fence = Layer
  const props = { lang: 'openui', code: 'root = Text("same")', streaming: false, sessionId: 'session-1' }
  renderToStaticMarkup(<><Fence {...props} /><Fence {...props} /></>)
  assert.equal(sources.length, 2)
  assert.notEqual(sources[0].id, sources[1].id)
  assert.deepEqual(sources[0].context, { sessionId: 'session-1' })
  assert.equal(sources[0].writable, false)
  assert.equal(registered?.validateSource(sources[0]), true)
  assert.deepEqual(await registered?.load({ source: sources[0], signal: AbortSignal.abort(), state: {} }), { data: {} })
  const missingSession = renderToStaticMarkup(<Fence {...props} sessionId={undefined} />)
  assert.match(missingSession, /same/)
  assert.equal(sources.length, 2)
  assert.match(renderToStaticMarkup(<Fence {...props} lang="js"><code>normal</code></Fence>), /<code>normal<\/code>/)
  stop(); stop()
  assert.deepEqual([rendererDisposed, viewDisposed, slotDisposed], [1, 1, 1])
})

const inert = () => { throw Error('render cannot perform an operation') }
const viewProps: ViewProps = {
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
  assert.match(html, /<option value="b" selected="">Next/)
  assert.match(html, /<textarea[^>]*>Change<\/textarea>/)
  assert.match(html, /<button[^>]*>Confirm transfer<\/button>/)
  assert.doesNotMatch(html, /<button[^>]*disabled/)
  const confirming = renderToStaticMarkup(<View {...viewProps} status="confirming" />)
  assert.doesNotMatch(confirming, /<select[^>]*disabled|<textarea[^>]*disabled/)
  assert.match(confirming, /<button[^>]*disabled/)
  assert.match(renderToStaticMarkup(<View {...viewProps} draft={{ assigneeId: 'forged', reason: 'Change' }} />), /<button[^>]*disabled/)
  assert.match(renderToStaticMarkup(<View {...viewProps} source={{ ...viewProps.source, writable: false }} />), /<select[^>]*disabled/)
  const expired = renderToStaticMarkup(<View {...viewProps} snapshot={{ ...viewProps.snapshot!, expiresAt: 1 }} />)
  assert.doesNotMatch(expired, /Current assignee|Confirm transfer/)
  assert.doesNotMatch(renderToStaticMarkup(<View {...viewProps} snapshot={{ ...viewProps.snapshot!, allowedActions: [] }} />), /Confirm transfer/)
})
