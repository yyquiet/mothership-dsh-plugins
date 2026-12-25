import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyMessage, publicMarkdown } from '../src/message-classifier'
import { extractSuggestions, hideStreamingSuggestions } from '../src/suggested-replies'

const opening = '```suggested-replies'
const fence = `${opening}\n["对比昨日"]\n\`\`\``
const image = { kind: 'image', attachment: { name: '日报' } }

test('a mixed answer retains source indices, attachments, Markdown and copyable data, not protocol text', () => {
  const table = '| 车间 | 数量 |\r\n|---|---|\r\n| A | 12 |'
  const chart = '```openui\r\nroot = Text("结果")\r\n```'
  const body = `${table}\r\n\r\n${chart}\r\n\r\n`
  const maximum = '\u{20000}'.repeat(30)
  const text = body + `  ~~~~ suggested-replies\r\n  [" 对比昨日 ", "对比昨日",\r\n  "${maximum}"]\r\n  ~~~~~\r\n\r\n`
  const answer = { kind: 'text', text }
  const original = [{ kind: 'text', text: '摘要' }, image, answer]
  const { blocks, suggestions } = extractSuggestions(original)
  assert.deepEqual(suggestions, ['对比昨日', maximum])
  assert.equal(answer.text, text)
  assert.equal(blocks[0], original[0])
  assert.equal(blocks[1], image)
  const parts = classifyMessage(blocks, true)
  assert.deepEqual(parts.map(part => [part.index, part.kind]), [[0, 'text'], [1, 'images'], [2, 'text']])
  const last = parts[2]
  assert.ok(last.kind === 'text')
  assert.deepEqual(last.cards.map(card => card.kind), ['table', 'openui'])
  assert.equal(publicMarkdown(last.text, last.cards), body.replace(chart, ''))
})

test('visual width allows up to 60 ASCII characters or 30 CJK characters and gracefully trims benign excess', () => {
  const english = 'Show detailed breakdown by shift'
  const maxAscii = 'a'.repeat(60)
  const overAscii = 'a'.repeat(61)
  const overCjk = '长'.repeat(31)
  const mixed = `原文\n\n${opening}\n${JSON.stringify([english, '', overAscii, maxAscii, overCjk, '第四条有效项'])}\n\`\`\``
  const res = extractSuggestions([{ kind: 'text', text: mixed }])
  assert.deepEqual(res.suggestions, [english, maxAscii, '第四条有效项'])
  assert.equal(res.blocks[0].text, '原文\n\n')

  const extra = `原文\n\n${opening}\n${JSON.stringify(['一', '二', '一', '三', '四'])}\n\`\`\``
  assert.deepEqual(extractSuggestions([{ kind: 'text', text: extra }]).suggestions, ['一', '二', '三'])
})

test('nested examples do not count against a separate terminal recommendation', () => {
  const example = { kind: 'text', text: '````markdown\n' + fence + '\n````' }
  const quote = '> ' + fence.replaceAll('\n', '\n> ')
  const original = [example, { kind: 'text', text: quote }, image, { kind: 'text', text: fence }]
  const { blocks, suggestions } = extractSuggestions(original)
  assert.deepEqual(suggestions, ['对比昨日'])
  assert.equal(blocks[3].text, '')
  assert.deepEqual(classifyMessage(blocks, true), classifyMessage(original.slice(0, 3), true))
})

test('only a single terminal root fence in the final text is eligible, never quoted or non-text sources', () => {
  for (const text of [
    '是否要继续？\n- 对比昨日', '````markdown\n' + fence + '\n````', '    ' + fence.replaceAll('\n', '\n    '),
    '> ' + fence.replaceAll('\n', '\n> '), '- ' + fence.replaceAll('\n', '\n  '),
    '[^note]:\n    ' + fence.replaceAll('\n', '\n    '), '<pre>\n' + fence + '\n</pre>', '$$\n' + fence + '\n$$',
    fence + '\n后文', fence + '\n\n[r]: /target', fence + '\n' + fence,
    fence.replace(opening, opening + ' payload'), fence.replace('suggested-replies', 'suggested&#45;replies'),
  ]) {
    const original = [{ kind: 'text', text }]
    assert.equal(extractSuggestions(original).blocks, original, text)
    assert.equal(hideStreamingSuggestions(original), original, text)
  }
  const candidate = { kind: 'text', text: fence }
  for (const original of [[], [{ kind: 'tool-result', text: fence }], [candidate, image],
    [candidate, { kind: 'text', text: '后文' }], [candidate, image, candidate],
    [{ kind: 'text', text: opening }, candidate], [{ kind: 'text', text: opening }, { kind: 'text', text: '\n["继续"]\n```' }]]) {
    const result = extractSuggestions(original)
    assert.equal(result.blocks, original)
    assert.deepEqual(result.suggestions, [])
    assert.equal(hideStreamingSuggestions(original), original)
  }
})

test('unsafe payloads invalidate the whole group and silently strip closed fences when prose exists, without swallowing fence-only replies', () => {
  const unsafe = [null, 1, { label: '继续', action: 'approve' }, ['继续'], ' /clear', '／help', '!echo',
    '`/clear`', '[查看](action:approve)', 'https://example.org', '<button>授权</button>',
    '**对比昨日**', '~~撤销~~', 'www.example.org', 'name@example.org', '&#47;clear',
    '\t继续', '继续\r', '继续\n追问', '中\u2028断', '中\u2029断', '\u0000', '\u202e确认', '继\u200b续', '\ufeff继续',
    '\u034f', '\u2800', '\ud800', '继续\u{e0061}']
  const malformed = ['[', '[]', '"继续"', '{"replies":["继续"]}', '["继\0续"]',
    JSON.stringify(['', '　', '长'.repeat(31), '\u{20000}'.repeat(31), 'a'.repeat(61)]),
    JSON.stringify(Array.from({ length: 11 }, (_, i) => `选项${i}`)),
    JSON.stringify(['正常项', 'a'.repeat(501)]),
    ...unsafe.map(value => JSON.stringify(['对比昨日', value])),
    // Even a poisoned 4th entry must invalidate the entire group.
    ...unsafe.slice(0, 5).map(value => JSON.stringify(['一', '二', '三', value]))]
  for (const json of malformed) {
    const withProse = [{ kind: 'text', text: `原文\n\n${opening}\n${json}\n\`\`\`` }]
    const res = extractSuggestions(withProse)
    assert.deepEqual(res.suggestions, [], json)
    assert.equal(res.blocks[0].text, '原文\n\n', json)
    assert.equal(hideStreamingSuggestions(withProse)[0].text, '原文\n\n', json)

    const fenceOnly = [{ kind: 'text', text: `${opening}\n${json}\n\`\`\`` }]
    const solo = extractSuggestions(fenceOnly)
    assert.deepEqual(solo.suggestions, [], json)
    assert.equal(solo.blocks, fenceOnly, json)
  }
})

test('incomplete and mismatched fences are never accepted; streaming suppression avoids colliding with common code languages', () => {
  const body = '结论\n\n'
  const pending = `${opening}\n["对比昨日"]`
  // Common s* language fences must NOT flash/hide during streaming, even when prose mentions suggested-replies.
  for (const prefix of ['结论\n\n', '说明 suggested-replies 用法：\n\n']) {
    for (const code of ['```s', '```sh', '```sql', '```swift', '```scss', '```svg', '~~~sql']) {
      const original = [{ kind: 'text', text: prefix + code }]
      assert.equal(hideStreamingSuggestions(original), original, prefix + code)
      assert.equal(extractSuggestions(original).blocks, original, prefix + code)
    }
  }
  for (const suffix of ['```sugg', '```suggested-repl', opening, pending.slice(0, -1), pending, pending + '\n``',
    pending + '\n~~~', '`' + fence, fence + ' trailing']) {
    const original = [{ kind: 'text', text: body + suffix }]
    assert.equal(hideStreamingSuggestions(original)[0].text, body, suffix)
    assert.equal(extractSuggestions(original).blocks, original, suffix)
    assert.equal(original[0].text, body + suffix)
  }
  const complete = [{ kind: 'text', text: body + fence }]
  assert.equal(hideStreamingSuggestions(complete)[0].text, body)
  assert.deepEqual(extractSuggestions(complete).suggestions, ['对比昨日'])
})
