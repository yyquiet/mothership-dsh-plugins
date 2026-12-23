import test from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BodyMarkdown } from '../src/markdown'
import { classifyMarkdown, publicMarkdown } from '../src/message-classifier'
import { registerOpenUI } from '../src/openui'
import { createAPI } from '../src/ui'
import { Engine } from '../src/core'
import { Contents } from '../src/contents'

function Prose({ text, textInteractionSource }: { text: string; textInteractionSource: boolean }) {
  return <div data-selectable={textInteractionSource}>{text}</div>
}
const base = { sessionId: 'session', blockKey: 'turn:3:5', streaming: false, MarkdownText: Prose }
const example = '```openui\nroot = Text("literal")\n```'

test('GFM, labels and fences retain source order, copyable rows and independent fence ordinals', () => {
  const table = '| 区域 | 数量 |\n|---|---:|\n| 南\\|北 | 002 |\n| 东 | 10 |'
  const text = ['开头', example, '- **产线**：一线\n- 编号：`A03`', table, example, '结尾'].join('\n\n')
  const html = renderToStaticMarkup(<BodyMarkdown {...base} text={text} cards={classifyMarkdown(text, true)} TableCard={({source}) => {
    assert.equal(source.writable, false)
    assert.deepEqual(source.reference, {columns:['区域','数量'], rows:[['南|北','002'],['东','10']]})
    return <aside>区域数据</aside>
  }} Fence={({index}) => <aside>图 {index}</aside>} />)
  assert.match(html, /开头.*图 0.*aria-label="复制产线".*aria-label="复制编号".*<code>A03<\/code>.*区域数据.*图 1.*结尾/s)
  assert.equal(publicMarkdown(text), text.replaceAll(example, ''))
  assert.deepEqual(classifyMarkdown(text, false).map(p => p.kind), ['openui', 'openui'])
})

test('formatted cells, nested lists, references, code examples and incomplete rows keep original Markdown', () => {
  const table = '区域 | 数量\n---|---\n南 | 1'
  for (const text of [table + '\n东', table + '\n东 | [详情](./notes)', '```md\n' + table + '\n```',
    table + '\n\n[ref]: /here', '- 批次：A\n- 批次：B', '- 状态：合格\n  - 批次：B', '- 上午 10:30 开始\n- 下午 12:30 结束',
    '- 甲：明细\n- 乙：[说明](./notes)', table + '\n东 | 2'.repeat(500)]) {
    assert.deepEqual(classifyMarkdown(text, true), [], text.slice(0, 65))
  }
})

test('ordinary Markdown, code examples, math and raw HTML stay in the host document', () => {
  const text = [
    '[notes](./notes.md) and $x$\n\n| A | B |\n|---|---|\n| a | b |',
    '````markdown\n' + example + '\n````',
    '~~~js\n' + example + '\n~~~',
    '    ```openui\n    root = Text("indented")\n    ```',
    '```` ```openui ````',
    '<pre>\n' + example + '\n</pre>',
    '$$\n' + example + '\n$$',
    '```diff\n-one\n+two\n```',
  ].join('\n\n')
  const html = renderToStaticMarkup(<BodyMarkdown {...base} text={text} cards={classifyMarkdown(text, true)} />)
  assert.equal(html, renderToStaticMarkup(<Prose text={text} textInteractionSource={false} />))
  assert.equal(publicMarkdown(text), text)
})

test('mixed boundaries preserve order, CRLF, example text and distinct ordinals for identical payloads', () => {
  const text = ['Intro', '````markdown', example, '````', '  ~~~ OpenUI', '  root = Text("same")', '  ~~~~~', 'Between', '```openui', 'root = Text("same")', '```', 'Final'].join('\r\n')
  function Fence({ code, blockKey, index }: { code: string; blockKey: string; index: number }) {
    assert.equal(code, 'root = Text("same")')
    return <aside>{blockKey}/{index}</aside>
  }
  const html = renderToStaticMarkup(<BodyMarkdown {...base} text={text} cards={classifyMarkdown(text, true)} Fence={Fence} />)
  assert.match(html, /Intro.*literal.*<aside>turn:3:5\/0<\/aside>.*Between.*<aside>turn:3:5\/1<\/aside>.*Final/s)
  const copy = publicMarkdown(text)
  assert.match(copy, /Intro.*literal.*Between.*Final/s)
  assert.doesNotMatch(copy, /same/)
})

test('EOF, a mismatched fence and an implicit quote boundary never authorize an otherwise valid program', () => {
  for (const text of [
    'Intro\n```openui\nroot = Text("private")',
    'Intro\n````openui\nroot = Text("private")\n```',
    'Intro\n~~~openui\nroot = Text("private")\n```',
    'Intro\n```openui\nroot = Text("private")\n``` trailing',
    'Intro\n> ```openui\n> root = Text("private")\n\nAfter',
  ]) {
    for (const streaming of [true, false]) {
      const html = renderToStaticMarkup(<BodyMarkdown {...base} text={text} cards={classifyMarkdown(text, !streaming)} streaming={streaming}
        Fence={() => { throw Error('unterminated code must not mount') }} />)
      assert.match(html, /data-selectable="false".*Intro/s)
      assert.match(html, streaming ? /正在生成/ : /不完整/)
      assert.doesNotMatch(html + publicMarkdown(text), /root =|private/)
      if (text.endsWith('After')) assert.match(html, /After/)
    }
  }
})

test('bad and unavailable cards expose no protocol and do not suppress the next valid card', () => {
  const engine = new Engine()
  const extension = registerOpenUI(createAPI(engine, new Contents()))
  assert.ok(extension)
  const text = ['Before', '```openui', 'root = Button("forbidden", Action("ticket.transfer"))', '```', 'Next', example, 'End'].join('\n')
  const html = renderToStaticMarkup(<BodyMarkdown {...base} text={text} cards={classifyMarkdown(text, true)} sessionId="" Fence={extension.Fence} />)
  assert.match(html, /Before.*无法显示.*Next.*literal.*End/s)
  const unavailable = renderToStaticMarkup(<BodyMarkdown {...base} text={text} cards={classifyMarkdown(text, true)} />)
  assert.match(unavailable, /Before.*无法显示.*Next.*无法显示.*End/s)
  assert.doesNotMatch(html + unavailable + publicMarkdown(text), /root =|forbidden|ticket.transfer|Action\(|<button/)
  extension.dispose()
})

test('GFM literal links and deletions remain native in table headings, cells and field values', () => {
  for (const rich of ['https://example.org/abc', 'www.example.org', 'team@example.org', '~~作废~~', '地址：www.example.org']) {
    for (const text of [
      '| 工单 | 状态 |\n|---|---|\n| A | ' + rich + ' |',
      '| ' + rich + ' | 状态 |\n|---|---|\n| A | B |',
      '- 工单：A\n- 状态：' + rich,
    ]) {
      assert.deepEqual(classifyMarkdown(text, true), [], text)
      assert.equal(publicMarkdown(text), text)
    }
  }
  for (const value of ['3~5 人，6~8 人', '~撤销~', '/home/team@example.org/files']) {
    assert.deepEqual(classifyMarkdown('| 工单 | 状态 |\n|---|---|\n| A | ' + value + ' |', true).map(card => card.kind), ['table'])
    assert.deepEqual(classifyMarkdown('- 工单：A\n- 状态：' + value, true).map(card => card.kind), ['fields'])
  }
  const plain = '| 工单 | 状态 |\n|---|---|\n| A | 1~2 天 |'
  const mixed = plain + '\n\n' + plain.replace('1~2 天', '~~作废~~') + '\n\n' + example
  assert.deepEqual(classifyMarkdown(mixed, true).map(card => card.kind), ['table', 'openui'])
  assert.equal(publicMarkdown(mixed), mixed.replace(example, ''))
})
