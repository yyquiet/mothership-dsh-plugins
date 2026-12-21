import test from 'node:test'
import assert from 'node:assert/strict'
import { OPENUI_LIMITS, parseModelOpenUI } from '../src/openui-model'
import { advanceFence, boundFence, fenceSource, nextFenceId, readFenceReference, validateFenceSource } from '../src/openui-fence'
import { readBoundValue, resolveTrustedFields, validTrustedDraft, validateTrustedConfiguration } from '../src/openui-trusted'
import type { Configuration, Data } from '../src/contract'

const example = `root = Card("Monthly report", [t, b, l, f])
t = Table("Orders", ["Item","Count"], [["Desk", 4], ["Chair", null]])
b = BarChart("Change", ["Jan", "Feb"], [5, -2.5])
l = LineChart("Trend", ["Jan", "Feb"], [1.25, 3e1])
f = Form("Local filter", [Select("Region", ["North", "South"]), Checkbox("Include archived")])`

test('literal OpenUI Lang card supports nested components, forward refs, data and local fields', () => {
  const result = parseModelOpenUI(example)
  if (!result.ok) assert.fail(result.reason)
  assert.equal(result.root.typeName, 'Card')
  const children = result.root.props.children as { typeName: string; props: Record<string, unknown> }[]
  assert.deepEqual(children.map(n => n.typeName), ['Table', 'BarChart', 'LineChart', 'Form'])
  assert.deepEqual(children[0].props.rows, [['Desk', 4], ['Chair', null]])
  assert.deepEqual(children[1].props.values, [5, -2.5])
  assert.deepEqual(children[2].props.values, [1.25, 30])
})

test('strings remain inert data even when they look like HTML, URLs, or syntax', () => {
  const text = '<img src="https://example.invalid/p.png" onerror="alert(1)">\n@Run($x)'
  const result = parseModelOpenUI(`root = Text(${JSON.stringify(text)})`)
  assert.equal(result.ok, true)
  if (result.ok) assert.equal(result.root.props.text, text)
})

test('model grammar denies action, tool, network, credential inputs, state, eval, unknown components', () => {
  for (const program of [
    'root = Image("https://example.invalid/x")', 'root = Link("https://example.invalid")',
    'root = Button("Transfer", Action("ticket.transfer"))', 'root = Query("ticket.lookup", [])',
    'root = Mutation("ticket.transfer", [])', 'root = Text(@Run(task))', 'root = Text($secret)',
    'root = Text("a" + "b")', 'root = Text(user.password)', 'root = Text({"credential":"x"})',
    'root = Text("ok")\n$state = "x"', 'root = Form("Login", [Input("Password")])',
    'root = Textarea("Reason")', 'root = constructor("x")', 'root = Text(__proto__)',
    'root = Select("Outside Form", ["A"])', 'root = Form("Bad", [Text("not a field")])',
    'root = Text("ok")\nroot = Text("second")', 'root = Text("ok") garbage',
    'root = Text("ok")\nunused = Text("orphan")', 'root = Text("ok", "extra")',
    'root = Table("Bad", ["A"], [[1, 2]])', 'root = BarChart("Bad", ["A"], [1, 2])',
    'root = Text("unterminated)', 'root = Text("bad\\q")', 'root = Text(missing)',
    'root = x\nx = root', 'root = Text(1e999)', 'root = Text()', 'root = Card("t", [Text("partial")',
  ]) assert.equal(parseModelOpenUI(program).ok, false, program)
})

test('bounds reject excess text, dimensions, fields, points, depth, and reference expansion', () => {
  const lim = OPENUI_LIMITS
  assert.equal(parseModelOpenUI(`root = Text("${'a'.repeat(lim.text)}")`).ok, true)
  assert.equal(parseModelOpenUI(`root = Text("${'a'.repeat(lim.text + 1)}")`).ok, false)
  assert.equal(parseModelOpenUI(' '.repeat(lim.source + 1)).ok, false)
  const rows = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => [i]))
  assert.equal(parseModelOpenUI(`root = Table("T", ["A"], ${rows(lim.rows)})`).ok, true)
  assert.equal(parseModelOpenUI(`root = Table("T", ["A"], ${rows(lim.rows + 1)})`).ok, false)
  assert.equal(parseModelOpenUI(`root = Table("T", ${JSON.stringify(Array(lim.columns + 1).fill('A'))}, [])`).ok, false)
  const chart = (n: number) => `BarChart("T", ${JSON.stringify(Array(n).fill('A'))}, ${JSON.stringify(Array(n).fill(2))})`
  assert.equal(parseModelOpenUI(`root = ${chart(lim.points)}`).ok, true)
  assert.equal(parseModelOpenUI(`root = ${chart(lim.points + 1)}`).ok, false)
  assert.equal(parseModelOpenUI(`root = Stack([${Array(3).fill(chart(lim.points)).join(',')}])`).ok, false)
  assert.equal(parseModelOpenUI(`root = Form("F", [${Array(lim.fields + 1).fill('Checkbox("x")').join(',')}])`).ok, false)
  assert.equal(parseModelOpenUI(`root = Stack([${Array(lim.components).fill('Text("x")').join(',')}])`).ok, false)
  assert.equal(parseModelOpenUI(`root = ${'Stack(['.repeat(lim.depth)}Text("x")${'])'.repeat(lim.depth)}`).ok, false)
  const fanout = ['root = Stack([a,a,a,a])', 'a = Stack([b,b,b,b])', 'b = Stack([c,c,c,c])', 'c = Stack([d,d,d,d])', 'd = Text("x")'].join('\n')
  assert.equal(parseModelOpenUI(fanout).ok, false)
})

test('mount identifiers are independent of content and retained across a stream update only within the mount', () => {
  const first = nextFenceId(), second = nextFenceId()
  const initial = { ...boundFence('root = Text("same")', true), revision: 1 }
  const changed = advanceFence(initial, boundFence('root = Text("updated")', true))
  assert.equal(initial.revision, changed.revision)
  const a = fenceSource(first, 'session1', initial)!, b = fenceSource(second, 'session1', initial)!
  assert.notEqual(a.id, b.id)
  assert.equal(fenceSource(first, 'session1', changed)!.id, a.id)
  assert.notDeepEqual(fenceSource(first, 'session2', changed)!.context, a.context)
  assert.equal(fenceSource(first, undefined, changed), null)
  assert.equal(validateFenceSource(a), true)
  assert.equal(validateFenceSource({ ...a, writable: true }), false)
  assert.equal(validateFenceSource({ ...a, id: 'ticket-1' }), false)
  const finished = advanceFence(changed, boundFence(changed.code, false))
  assert.equal(finished.revision, changed.revision + 1)
  assert.equal(advanceFence(finished, finished), finished)
  assert.notEqual(nextFenceId(), first, 'a remount must not infer a previous source')
  const limited = boundFence('x'.repeat(OPENUI_LIMITS.source + 1), false)
  assert.equal(limited.limited, true)
  assert.equal(limited.code.length, OPENUI_LIMITS.source)
  assert.equal(readFenceReference({ ...limited, revision: 0 }), null)
})

const config: Configuration = {
  schemaVersion: '1.0', view: 'ticket.detail', renderer: 'openui', source: 'ticket.reference',
  fields: [
    { component: 'Text', bind: 'ticket.currentAssignee', label: 'Current assignee' },
    { component: 'Select', field: 'assigneeId', options: 'ticket.availableAssignees', required: true },
    { component: 'Textarea', field: 'reason', required: true },
  ], actions: [{ action: 'ticket.transfer', label: 'Confirm transfer' }],
}
const snapshot: Data = { ticket: { currentAssignee: 'A', availableAssignees: [{ value: 'b', label: 'B' }] } }

test('trusted template resolves only explicit paths and validates required fields', () => {
  assert.equal(validateTrustedConfiguration(config), true)
  const fields = resolveTrustedFields(config, snapshot)!
  assert.equal(fields[0].component, 'Text')
  assert.deepEqual(fields[1], { component: 'Select', field: 'assigneeId', label: 'assigneeId', options: [{ value: 'b', label: 'B' }], required: true })
  assert.equal(validTrustedDraft(fields, { assigneeId: 'b', reason: 'Reassignment' }), true)
  assert.equal(validTrustedDraft(fields, { assigneeId: 'forged', reason: 'Reassignment' }), false)
  assert.equal(validTrustedDraft(fields, { assigneeId: 'b', reason: '  ' }), false)
  assert.equal(validTrustedDraft(fields, { assigneeId: 'b' }), false)
  const reordered = { ...config, fields: [...config.fields].reverse() }
  assert.equal(resolveTrustedFields(reordered, snapshot)?.[0].component, 'Textarea')
})

test('trusted configuration cannot include script, dynamic path, request URL, or prototype traversal', () => {
  for (const bad of [
    { ...config, renderer: 'native' }, { ...config, schemaVersion: '2.0' },
    { ...config, endpoint: 'https://example.invalid' },
    { ...config, fields: [{ component: 'Script', code: 'alert(1)' }] },
    { ...config, fields: [{ component: 'Text', bind: 'ticket.__proto__.secret' }] },
    { ...config, fields: [{ component: 'Select', field: 'constructor', options: 'ticket.availableAssignees' }] },
    { ...config, fields: [{ component: 'Textarea', field: 'reason', required: 'true' }] },
    { ...config, actions: [{ action: 'ticket.transfer', label: 'Confirm', url: 'https://example.invalid' }] },
  ]) assert.equal(validateTrustedConfiguration(bad), false)
  assert.equal(readBoundValue(snapshot, 'ticket.constructor'), undefined)
  assert.equal(readBoundValue(snapshot, 'ticket.missing'), undefined)
  assert.equal(resolveTrustedFields(config, { ticket: { currentAssignee: 'A', availableAssignees: [{ value: 'b', label: 'B' }, { value: 'b', label: 'duplicate' }] } }), null)
  assert.equal(resolveTrustedFields(config, {}), null)
})
