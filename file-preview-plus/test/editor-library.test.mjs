import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { EditorState } from '@codemirror/state'
import { registerHooks } from 'node:module'

// Only stylesheet imports are ignored. Parsing below uses the actual installed
// unified/remark parser, never a mocked browser, context, parser, or AST.
const cssHook = registerHooks({ resolve(specifier, context, nextResolve) {
  return specifier.endsWith('.css')
    ? { url: 'data:text/javascript,export {}', shortCircuit: true }
    : nextResolve(specifier, context)
} })
let markdownPreviewTree, safeMarkdownLink, createMarkdownPreview
try { ({ markdownPreviewTree, safeMarkdownLink, createMarkdownPreview } = await import('../src/editor-markdown.js')) }
finally { cssHook.deregister() }

let passed = 0
const test = (name, fn) => { fn(); passed++; console.log('ok  ', name) }
const chunk = readFileSync(new URL('../client.editor.js', import.meta.url), 'utf8')
const css = readFileSync(new URL('../vendor/editor.css', import.meta.url), 'utf8')
const flatten = tree => tree.flatMap(node => typeof node === 'string' ? [] : [node, ...flatten(node.children)])
const textOf = tree => tree.map(node => typeof node === 'string' ? node : textOf(node.children)).join('')

test('CodeMirror preserves BOM and CRLF through real Text serialization', () => {
  const raw = '\uFEFFfirst\r\nsecond\r\n'
  const state = EditorState.create({ doc: raw })
  assert.equal(state.doc.sliceString(0, state.doc.length, '\r\n'), raw)
  const edited = state.update({ changes: { from: 1, to: 6, insert: 'changed' } }).state
  assert.equal(edited.doc.sliceString(0, edited.doc.length, '\r\n'), '\uFEFFchanged\r\nsecond\r\n')
})
test('CodeMirror handles LF and CR serialization without a DOM', () => {
  for (const eol of ['\n', '\r']) {
    const raw = ['alpha', 'beta', ''].join(eol)
    const state = EditorState.create({ doc: raw })
    assert.equal(state.doc.sliceString(0, state.doc.length, eol), raw)
  }
})
test('editor chunk parses and registers as a lazy classic DSH factory', () => {
  new vm.Script(chunk, { filename: 'client.editor.js' })
  let registered
  vm.runInNewContext(chunk, { window: { __ModuleLoader__: { load(value) { assert.equal(registered, undefined); registered = value } } } })
  assert.equal(registered.id, '@local/file-preview-plus')
  assert.equal(registered.chunk, 'client.editor.js')
  assert.equal(typeof registered.factory, 'function')
  // The real editor factory legitimately requires a browser DOM, so do not
  // fabricate one here or claim to have verified visual/browser interaction.
})
test('editor chunk contains no native imports or runtime loader references', () => {
  assert.doesNotMatch(chunk, /\bimport\s*\(|\bimport\.meta|\brequire\b/u)
})
test('editor CSS is self-contained with no external imports or asset URLs', () => {
  assert.doesNotMatch(css, /@import\b/u)
  for (const match of css.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gu)) assert.ok(match[2].startsWith('data:'), 'external CSS asset: ' + match[2].slice(0, 120))
})
test('real remark parser projects headings, formatting, lists, quotes, code and GFM tables', () => {
  const tree = markdownPreviewTree('# Heading\n\n**bold** and *italic* and ~~removed~~ and `inline`\n\n> quote\n\n3. ordered\n4. next\n\n- [x] done\n- [ ] todo\n\n```js\nalert("literal")\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n---\n')
  const nodes = flatten(tree), tags = nodes.map(node => node.tag)
  for (const tag of ['h1','p','strong','em','del','code','blockquote','ol','ul','li','pre','table','thead','tbody','tr','th','td','hr']) assert.ok(tags.includes(tag), tag)
  assert.equal(nodes.find(node => node.tag === 'ol').attrs.start, '3')
  assert.ok(textOf(tree).includes('☑ done'))
  assert.ok(textOf(tree).includes('☐ todo'))
  assert.ok(textOf(tree).includes('alert("literal")'))
})
test('raw HTML, script and remote images project only inert text with no URL elements', () => {
  const hostile = '<script>alert(1)</script>\n\n<img src="https://invalid.example/no.png" onerror="alert(1)">\n\n![alt](https://invalid.example/remote.png)\n\n![ref][image]\n\n[image]: https://invalid.example/reference.png\n'
  const tree = markdownPreviewTree(hostile), nodes = flatten(tree)
  assert.ok(textOf(tree).includes('<script>alert(1)</script>'))
  assert.ok(textOf(tree).includes('<img src="https://invalid.example/no.png" onerror="alert(1)">'))
  assert.ok(textOf(tree).includes('![alt](https://invalid.example/remote.png)'))
  assert.ok(textOf(tree).includes('![ref](https://invalid.example/reference.png)'))
  const tags = new Set(['p','span'])
  for (const node of nodes) {
    assert.ok(tags.has(node.tag), node.tag)
    for (const attr of Object.keys(node.attrs)) assert.ok(['class','title','start'].includes(attr), attr)
  }
})
test('links including references are non-navigable spans and dangerous schemes are not exposed', () => {
  const tree = markdownPreviewTree('[safe](https://example.test) [relative](../file.md) [email](mailto:a@example.test) [bad](javascript:alert%281%29) [ref][id]\n\n[id]: https://example.test/reference\n')
  const nodes = flatten(tree)
  assert.equal(nodes.filter(node => node.tag === 'a').length, 0)
  const titles = nodes.map(node => node.attrs.title).filter(Boolean)
  assert.deepEqual(titles, ['https://example.test','../file.md','mailto:a@example.test','https://example.test/reference'])
  assert.ok(textOf(tree).includes('bad'))
  for (const url of ['javascript:alert(1)','data:text/html,hi','vbscript:run','//evil.test','https:\\evil.test','java\nscript:run','file:///etc/passwd']) assert.equal(safeMarkdownLink(url), undefined, url)
  for (const url of ['https://example.test','http://example.test','mailto:a@example.test','/relative','#anchor','../file.md']) assert.equal(safeMarkdownLink(url), url)
})
test('empty source stays empty, raw source is not changed and preview rejects absent browser host', () => {
  const raw = '\uFEFF# Heading\r\n\r\n<svg onload="alert(1)"></svg>\r\n'
  markdownPreviewTree(raw)
  assert.equal(raw, '\uFEFF# Heading\r\n\r\n<svg onload="alert(1)"></svg>\r\n')
  assert.deepEqual(markdownPreviewTree(''), [])
  assert.throws(() => createMarkdownPreview({ host: null }), /preview host/u)
})
console.log(`\n${passed} passed, 0 failed`)
