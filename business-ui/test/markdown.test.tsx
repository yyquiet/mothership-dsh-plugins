import test from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFootnoteFromMarkdown } from 'mdast-util-gfm-footnote'
import { gfmFootnote } from 'micromark-extension-gfm-footnote'
import type { RootContent } from 'mdast'
import { BodyMarkdown, MarkdownHostContext, type MarkdownHost } from '../src/markdown'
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

// Parse exactly what crosses the host boundary. Only code nodes are delegated;
// inspect the parser's own reference and list nodes rather than matching indentation.
function delegatedMarkdown(text: string, streaming = false) {
  const nodes: RootContent[] = []
  const documents: string[] = []
  const delegate = React.createContext<{ renderCode?: (info: { lang: string; code: string; streaming: boolean }) => React.ReactNode }>({})
  const host: MarkdownHost = {
    MarkdownDelegateProvider: ({ renderCode, children }) => <delegate.Provider value={{ renderCode }}>{children}</delegate.Provider>,
    useMarkdownDelegate: () => React.useContext(delegate),
    FenceCodeBlock: ({ code }) => <pre>{code}</pre>,
    FenceMathBlock: ({ code }) => <i>{code}</i>,
  }
  function MarkdownText({ text }: { text: string }) {
    const { renderCode } = React.useContext(delegate)
    documents.push(text)
    assert.doesNotMatch(text, /root =|```openui/)
    function visit(node: RootContent): React.ReactNode {
      nodes.push(node)
      if ('children' in node) return node.children.map(visit)
      if (node.type === 'code') return <React.Fragment key={node.position!.start.offset}>
        {renderCode?.({ lang: node.lang ?? '', code: node.value, streaming })}
      </React.Fragment>
    }
    return fromMarkdown(text, { extensions: [gfmFootnote()], mdastExtensions: [gfmFootnoteFromMarkdown()] }).children.map(visit)
  }
  const html = renderToStaticMarkup(<MarkdownHostContext.Provider value={host}>
    <BodyMarkdown {...base} streaming={streaming} text={text} cards={classifyMarkdown(text, !streaming)} MarkdownText={MarkdownText}
      Fence={({ index, code }) => {
        assert.equal(code, 'root = Text("literal")')
        return <aside>卡片 {index}</aside>
      }} />
  </MarkdownHostContext.Provider>)
  return { html, nodes, documents }
}

test('references across OpenUI use the original document including nested definitions and competing code blocks', () => {
  const table = '| 区域 | 数量 |\n|---|---|\n| 东 | 10 |'
  for (const prefix of ['', '> ', '- ', '> - ']) {
    const text = ['[前文][r]', example, table, '```bui-card\nbui:0\n```', prefix + '[r]: https://example.org/ref', example, '![后文][r]'].join('\n\n')
    const { html, nodes } = delegatedMarkdown(text)
    assert.deepEqual(nodes.filter(node => node.type === 'linkReference' || node.type === 'imageReference').map(node => node.identifier), ['r', 'r'])
    assert.match(html, /卡片 0.*<pre>bui:0<\/pre>.*卡片 1/s)
    assert.equal(html.match(/<aside>/g)?.length, 2)
    assert.equal(publicMarkdown(text), text.replaceAll(example, ''))
    assert.deepEqual(classifyMarkdown(text.replaceAll(example, ''), true), [])
  }
})

test('the host receives footnote references and nested definitions in one document across cards', () => {
  for (const prefix of ['> ', '- ', '1. ', '> - ']) {
    const text = ['说明[^a]', example, prefix + '[^a]: foot note'].join('\n\n')
    const {html, documents} = delegatedMarkdown(text)
    assert.match(html, /卡片 0/)
    assert.equal(documents.length, 1)
    assert.ok(documents[0].startsWith('说明[^a]') && documents[0].endsWith(prefix + '[^a]: foot note'))
  }
})

test('GFM footnote fences render in place and never expose even an unfinished program on copy', () => {
  for (const [opening, indent] of [
    ['[^detail]: Note\n\n    ', '    '],
    ['  [^detail]: ', '    '],
    ['> [^detail]: ', '>     '],
    ['>   [^detail]: ', '>     '],
    ['- [^detail]: Note\n\n      ', '      '],
    ['- Note\n\n    [^detail]: ', '      '],
  ]) {
    const before = '说明[^detail] 与 [链接][r]\n\n' + opening
    const complete = example.replaceAll('\n', '\n' + indent)
    const after = `\n${indent}**更多**\n\n[r]: /notes`
    for (const streaming of [true, false]) {
      const text = before + complete + after
      const { html, nodes, documents } = delegatedMarkdown(text, streaming)
      assert.equal(documents.length, 1)
      assert.ok(nodes.some(node => node.type === 'footnoteReference' && node.identifier === 'detail'))
      assert.ok(nodes.some(node => node.type === 'linkReference' && node.identifier === 'r'))
      const definition = nodes.find(node => node.type === 'footnoteDefinition')
      assert.deepEqual(definition?.children.slice(-2).map(child => child.type), ['code', 'paragraph'])
      assert.match(html, /卡片 0/)
      assert.equal(publicMarkdown(text), before + after)

      const partial = before + '```openui\n' + indent + 'root = Text("private")'
      const pending = delegatedMarkdown(partial, streaming)
      assert.match(pending.html, streaming ? /正在生成/ : /不完整/)
      assert.equal(publicMarkdown(partial), before)
    }
  }
})

test('multiple footnote labels on the opening line each contribute one continuation indent', () => {
  const before = '说明[^outer] 和 [^inner]\n\n[^outer]: [^inner]: '
  const text = before + '~~~openui\n        root = Text("literal")\n        ~~~'
  const {html,nodes} = delegatedMarkdown(text)
  assert.deepEqual(nodes.filter(n => n.type === 'footnoteDefinition').map(n => n.identifier), ['outer','inner'])
  assert.match(html,/卡片 0/)
  assert.doesNotMatch(html,/bui:|root =/)
  assert.equal(publicMarkdown(text),before)
  assert.match(delegatedMarkdown(before + '~~~openui\n        root = Text("private")',true).html,/正在生成/)
})

test('outer Markdown fences and indented code examples inside footnotes stay public', () => {
  for (const sample of ['````markdown\n' + example + '\n````', '    ' + example.replaceAll('\n', '\n    ')]) {
    const text = '说明[^a]\n\n[^a]: 示例\n\n    ' + sample.replaceAll('\n', '\n    ')
    assert.deepEqual(classifyMarkdown(text, true), [])
    assert.equal(publicMarkdown(text), text)
  }
})

test('nested OpenUI and the following strong paragraph stay in the same ordered list item', () => {
  const fence = example.replaceAll('\n', '\r\n    ')
  const text = `10. 步骤\r\n    ${fence}\r\n    **继续操作**\r\n11. 完成`
  for (const streaming of [true, false]) {
    const { html, nodes } = delegatedMarkdown(text, streaming)
    const list = nodes.find(node => node.type === 'list')
    assert.equal(list?.start, 10)
    const item = list!.children[0].children
    assert.deepEqual(item.map(node => node.type), ['paragraph', 'code', 'paragraph'])
    assert.equal(item[2].type === 'paragraph' && item[2].children[0].type, 'strong')
    assert.match(html, /卡片 0/)
    assert.equal(publicMarkdown(text), text.replace(fence, ''))
  }
})

test('a fence opening on a nested marker and an incomplete quote never leak program text', () => {
  const text = ['> 10. ```openui', '>     root = Text("literal")', '>     ```', '>     **下一步**', '', '> ```openui', '> root = Text("private")', '', '结束'].join('\n')
  for (const streaming of [true, false]) {
    const { html, nodes } = delegatedMarkdown(text, streaming)
    assert.match(html, streaming ? /卡片 0.*正在生成/s : /卡片 0.*不完整/s)
    assert.ok(nodes.some(node => node.type === 'strong'))
    assert.ok(nodes.some(node => node.type === 'text' && node.value === '结束'))
    assert.doesNotMatch(html + publicMarkdown(text), /root =|literal|private/)
  }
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
