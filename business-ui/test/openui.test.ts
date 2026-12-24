import test from 'node:test'
import assert from 'node:assert/strict'
import { OPENUI_LIMITS, parseModelOpenUI } from '../src/openui-model'
import { fenceSource, validateFenceSource } from '../src/openui-fence'
import { readBoundValue, resolveTrustedFields, validateTrustedConfiguration } from '../src/openui-trusted'
import { checkConfiguredFields } from '../src/validation'
import type { Configuration, Data } from '../src/contract'

const example = `root = Card("Monthly report", [t, b, l, f])
t = Table("Orders", ["Item","Count"], [["Desk", 4], ["Chair", null]])
b = BarChart("Change", ["Jan", "Feb"], [5, -2.5])
l = LineChart("Trend", ["Jan", "Feb"], [1.25, 3e1])
f = Form("Local filter", [Select("Region", ["North", "South"]), Checkbox("Include archived")])`

test('registered openui-views describes the local fence contract and supplies usable examples', async () => {
  // Load the untyped JS entry by URL as the host does; it has no static TS module declaration.
  const { apply } = await import(new URL('../index.js', import.meta.url).href)
  const skills: { name: string; description: string; content: string }[] = []
  apply({ skills: { register: (skill: typeof skills[number]) => skills.push(skill) } })
  const skill = skills.find(s => s.name === 'openui-views')
  assert.ok(skill)
  const { description, content } = skill
  assert.match(content, /## Decide first[\s\S]*Use real data only[\s\S]*Name what is measured/)
  assert.doesNotMatch(`${description}\n${content}`, /\btabs?\b|silently dropped|fills in progressively|output_iframe|EmptyState|readablePaths|````/i)
  assert.match(content, /未使用的语句[^。]*拒绝整个围栏/)
  assert.match(content, /围栏必须显式闭合[^。]*。[^。]*未闭合/)
  assert.match(content, /通过校验后才显示卡片/)
  const examples = [...content.matchAll(/^```openui\r?\n([\s\S]*?)^```\r?$/gm)]
  assert.ok(examples.some(([, code]) => code.includes('FilterTable(')))
  assert.ok(examples.some(([, code]) => code.includes('Form(')))
  for (const [, code] of examples) {
    const result = parseModelOpenUI(code)
    if (!result.ok) assert.fail(result.reason)
    assert.doesNotMatch(JSON.stringify(result.root), /"type":"fallback"/)
  }
})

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

test('historical horizontal bars normalize; bad known children are inert and cannot bypass source validation', () => {
  const historical = parseModelOpenUI('root = BarChart("采购", ["纸"], [12], "horizontal")')
  assert.deepEqual(historical, parseModelOpenUI('root = BarChart("采购", ["纸"], [12])'))
  assert.equal(historical.ok, true)
  const result = parseModelOpenUI(`root = Stack([bad, Status("可用", "success"), Form("选择", [Select("地区", []), Checkbox("启用")])])
    bad = BarChart("invalid marker", ["one"], [1], "vertical")`)
  if (!result.ok) assert.fail(result.reason)
  const source = fenceSource('block', 0, 'session', { root: result.root, streaming: false })!
  assert.equal(validateFenceSource(source), true)
  assert.doesNotMatch(JSON.stringify(source), /invalid marker|vertical/)
  const children: Data[] = [
    { type: 'fallback', typeName: 'Action', props: {} },
    { type: 'fallback', typeName: 'Text', props: { action: 'send' } },
    { type: 'element', typeName: 'Status', props: { text: 'ok', tone: 'unknown' } },
    { type: 'element', typeName: 'Metric', props: { label: 'total', value: 3, tone: 'neutral', onClick: 'send' } },
    { type: 'element', typeName: 'Text', props: { text: 'ok' }, hasDynamicProps: true },
  ]
  for (const child of children) {
    const root: Data = { ...result.root, props: { children: [child] } }
    assert.equal(validateFenceSource({ ...source, reference: { root, streaming: false } }), false)
  }
})

test('FilterTable requires explicit unambiguous labels and numeric data, including on source revalidation', () => {
  const result = parseModelOpenUI('root = FilterTable("订单", ["区域", "状态", "产品", "金额"], [["华南", "异常", "甲", -1]], "区域", "状态", "异常", "产品", "金额")')
  if (!result.ok) assert.fail(result.reason)
  const source = fenceSource('block', 0, 'session', { root: result.root, streaming: false })!
  assert.equal(validateFenceSource(source), true)
  const patches: Data[] = [
    { filterColumn: 0 }, { flagColumn: '不存在' }, { flagValue: true }, { labelColumn: '' }, { valueColumn: '产品' },
    { columns: ['区域', '状态', '产品', '金额', '产品'], rows: [] }, { rows: [['华南', '正常', '乙', '12']] },
  ]
  for (const patch of patches) {
    const root: Data = { ...result.root, props: { ...result.root.props, ...patch } }
    assert.equal(validateFenceSource({ ...source, reference: { root, streaming: false } }), false)
  }
})

test('malformed arguments never conceal forbidden calls or resource exhaustion', () => {
  const lim = OPENUI_LIMITS
  const rows = (n: number, unique = false) => JSON.stringify(Array.from({ length: n }, (_, i) => [unique ? String(i) : 'A', i]))
  for (const bad of [
    'Text("extra", Action("send"))', 'Table("bad", ["A"], [[Input("Password")]])', 'Metric("count", missing, "neutral")',
    `Table("bad", ["A", "B"], ${rows(lim.rows + 1)}, true)`,
    `BarChart("bad", [], ${JSON.stringify(Array(lim.points + 1).fill(1))}, "up")`,
    `Form("bad", [Select("P", ${JSON.stringify(Array(lim.options + 1).fill('x'))})])`,
    `FilterTable("bad", ["A", "B"], ${rows(lim.points + 1)}, "A", "A", "A", "A", "B")`,
    `FilterTable("bad", ["A", "B"], ${rows(lim.options + 1, true)}, "A", "A", "A", "A", "B")`,
    `Form("fields", [${Array(lim.fields - 1).fill('Checkbox("C")').join(',')}]), FilterTable("T", ["A", "B"], [], "A", "A", "A", "A", "B")`,
  ]) assert.equal(parseModelOpenUI(`root = Card("test", [Text("ok"), ${bad}])`).ok, false, bad)
})

test('malformed linked fields cannot mask a FilterTable option overflow', () => {
  for (const fields of ['"A", true, "A", "B"', '"missing", "A", "A", "B"', '"A", "A", "A", null']) {
    const parse = (count: number) => {
      const rows = Array.from({ length: count }, (_, i) => [String(i), i])
      rows.push(['0', 0])
      return parseModelOpenUI(`root = Card("T", [Text("ok"), FilterTable("T", ["A", "B"], ${JSON.stringify(rows)}, "A", ${fields})])`)
    }
    assert.equal(parse(40).ok, true)
    assert.deepEqual(parse(41), { ok: false, reason: '筛选选项超过限制' })
  }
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
    'root = BarChart("Bad", ["A"], [1], "vertical")', 'root = LineChart("Bad", [], [], "horizontal")',
    'root = Metric("A", true, "success")', 'root = Status("A", "green")',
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

test('model bindings survive remount and isolate equal programs by block, ordinal and session', () => {
  const parsed = parseModelOpenUI('root = Text("same")')
  if (!parsed.ok) assert.fail(parsed.reason)
  const reference = { root: parsed.root, streaming: true }
  const source = fenceSource('turn:4:0', 0, 'session1', reference)!
  assert.equal(validateFenceSource(source), true)
  assert.equal(fenceSource('turn:4:0', 0, 'session1', { ...reference, streaming: false })!.id, source.id)
  assert.notEqual(fenceSource('turn:4:0', 1, 'session1', reference)!.id, source.id)
  assert.notEqual(fenceSource('turn:4:1', 0, 'session1', reference)!.id, source.id)
  assert.notDeepEqual(fenceSource('turn:4:0', 0, 'session2', reference)!.context, source.context)
  assert.equal(fenceSource('turn:4:0', 0, '', reference), null)
  assert.equal(fenceSource('', 0, 'session1', reference), null)
  assert.equal(validateFenceSource({ ...source, writable: true }), false)
  assert.equal(validateFenceSource({ ...source, id: 'ticket-1' }), false)
  assert.equal(validateFenceSource({ ...source, reference: { ...reference, root: { type: 'element', typeName: 'Button', props: { action: 'transfer' } } } }), false)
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
  const valid = (draft: Data) => checkConfiguredFields(config, ['assigneeId', 'reason'], draft, snapshot)
  assert.equal(valid({ assigneeId: 'b', reason: 'Reassignment' }), true)
  assert.equal(valid({ assigneeId: 'forged', reason: 'Reassignment' }), false)
  assert.equal(valid({ assigneeId: 'b', reason: '  ' }), false)
  assert.equal(valid({ assigneeId: 'b' }), false)
  assert.equal(valid({ assigneeId: 'b', reason: 'x'.repeat(8001) }), false)
  const reordered = { ...config, fields: [...config.fields].reverse() }
  assert.equal(resolveTrustedFields(reordered, snapshot)?.[0].component, 'Textarea')
})

test('trusted fields may omit labels but explicit field, action and option labels must be readable', () => {
  const implicit: Configuration = { ...config, fields: [{ component: 'Text', bind: 'ticket.currentAssignee' }, ...config.fields.slice(1)] }
  assert.deepEqual(resolveTrustedFields(implicit, snapshot)?.map(f => f.label), ['currentAssignee', 'assigneeId', 'reason'])
  for (const label of ['', ' \t\n　']) {
    for (const field of config.fields) assert.equal(validateTrustedConfiguration({ ...config, fields: [{ ...field, label }] }), false)
    assert.equal(validateTrustedConfiguration({ ...config, actions: [{ action: 'ticket.transfer', label }] }), false)
    assert.equal(resolveTrustedFields(config, { ticket: { currentAssignee: 'A', availableAssignees: [{ value: 'b', label }] } }), null)
  }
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
