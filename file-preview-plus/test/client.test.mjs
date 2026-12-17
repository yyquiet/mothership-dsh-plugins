/**
 * Client-half test for the preview plugin: load the module the way the
 * browser does, apply it to a fake Client context, and drive the paths that
 * have real logic — the preview registration, the selection menu, the dialog,
 * and the composer insertion.
 *
 * It cannot prove pixels or that `@open-file-viewer` renders a given document
 * (that needs a browser). It does prove the registration band, the dictionary,
 * the menu payload, and that a confirmed selection reaches the composer as a
 * file chip, a quote, and an attributed comment.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// ---- a DOM small enough to reason about ------------------------------------

/** One fake element. */
class Node {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase()
    this.nodeType = 1
    this.children = []
    this.listeners = new Map()
    this.attributes = new Map()
    this.dataset = {}
    this.style = {}
    this.className = ''
    this.textContent = ''
    this.value = ''
    this.rows = 2
    this.type = ''
    this.placeholder = ''
    this.parentElement = null
    this.focused = false
    this.removed = false
  }

  get classList() {
    const list = new Set(this.className.split(/\s+/u).filter(Boolean))
    const owner = this
    return {
      contains: name => list.has(name),
      add: (name) => { list.add(name); owner.className = [...list].join(' ') },
      remove: (name) => { list.delete(name); owner.className = [...list].join(' ') },
    }
  }

  append(...nodes) {
    for (const node of nodes) {
      if (node === null || node === undefined) continue
      const child = typeof node === 'string' ? Object.assign(new Node('#text'), { textContent: node }) : node
      child.parentElement = this
      this.children.push(child)
    }
  }

  appendChild(node) { this.append(node) }

  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? []
    list.push(fn)
    this.listeners.set(type, list)
  }

  removeEventListener(type, fn) {
    const list = this.listeners.get(type) ?? []
    this.listeners.set(type, list.filter(candidate => candidate !== fn))
  }

  /** Fire one listener set with an event object. */
  emit(type, event) {
    for (const fn of this.listeners.get(type) ?? []) fn(event)
  }

  setAttribute(name, value) { this.attributes.set(name, String(value)) }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null
  }

  remove() {
    this.removed = true
    if (this.parentElement !== null) {
      this.parentElement.children = this.parentElement.children.filter(child => child !== this)
    }
  }

  focus() { this.focused = true }

  setSelectionRange() {}

  replaceChildren() { this.children = [] }

  /** Match the `[attr]` selectors this plugin uses. */
  matches(selector) {
    return selector.split(',').map(part => part.trim()).some((part) => {
      if (part === 'input' || part === 'textarea') return this.tagName === part.toUpperCase()
      const attribute = /^\[(.+)\]$/u.exec(part)
      return attribute !== null && this.getAttribute(attribute[1]) !== null
    })
  }

  closest(selector) {
    let node = this
    while (node !== null && node !== undefined) {
      if (node.matches?.(selector)) return node
      node = node.parentElement
    }
    return null
  }
}

const documentListeners = new Map()
const head = new Node('head')
const body = new Node('body')
const documentElement = new Node('html')

globalThis.document = {
  head,
  body,
  documentElement,
  baseURI: 'http://127.0.0.1:3081/',
  createElement: tag => new Node(tag),
  // The confirm glyph is an inline SVG, so the namespace form must exist.
  createElementNS: (namespace, tag) => new Node(tag),
  querySelector: selector => (head.children.some(node => node.matches?.(selector)) ? head.children.find(node => node.matches(selector)) : null),
  addEventListener(type, fn, capture) {
    const list = documentListeners.get(type) ?? []
    list.push(fn)
    documentListeners.set(type, list)
    void capture
  },
  removeEventListener(type, fn) {
    documentListeners.set(type, (documentListeners.get(type) ?? []).filter(candidate => candidate !== fn))
  },
}

let selectionText = ''
let selectionAnchor
globalThis.window = {
  __ModuleLoader__: { load: registration => registered.push(registration) },
  getSelection: () => (selectionText === '' ? null : {
    rangeCount: 1,
    isCollapsed: false,
    anchorNode: selectionAnchor,
    toString: () => selectionText,
  }),
  matchMedia: () => ({ matches: false }),
}

// Node 24 exposes a read-only `navigator`, so replace the property itself.
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { clipboard: { writeText: async text => { clipboard.push(text) } } },
})
const clipboard = []
globalThis.File = class File {
  constructor(parts, name) { this.parts = parts; this.name = name }
}
globalThis.Blob = class Blob { constructor(parts) { this.parts = parts } }

const registered = []

const assert = {
  equal(actual, expected, what = '') {
    if (actual !== expected) throw new Error(`${what} expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  },
  ok(value, what = '') {
    if (!value) throw new Error(`${what} expected a truthy value`)
  },
  deepEqual(actual, expected, what = '') {
    const left = JSON.stringify(actual)
    const right = JSON.stringify(expected)
    if (left !== right) throw new Error(`${what} expected ${right}, got ${left}`)
  },
  includes(haystack, needle, what = '') {
    if (!haystack.includes(needle)) throw new Error(`${what} expected ${JSON.stringify(needle)} in ${JSON.stringify(haystack)}`)
  },
}

const results = []
const check = async (label, run) => {
  try {
    await run()
    results.push({ ok: true })
    console.log('ok  ', label)
  } catch (error) {
    results.push({ ok: false })
    console.log('FAIL', label, '::', error?.message ?? error)
  }
}

// ---- the module ------------------------------------------------------------

await import('../client.js')

await check('the module registers under its package id', () => {
  assert.equal(registered.length, 1, 'registrations')
  assert.equal(registered[0].id, '@local/file-preview-plus', 'id')
})

/** Minimal hook runtime, one render slot array. */
function createHooks() {
  let slots = []
  let cursor = 0
  let queued = [], disposing = []
  return {
    flushEffects() { const work = queued; queued = []; for (const fn of work) fn() },
    unmount() { for (const fn of disposing) fn?.(); disposing = [] },
    begin() { cursor = 0 },
    api: {
      createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() }),
      Fragment: Symbol('Fragment'),
      useState(initial) {
        const at = cursor++
        if (!(at in slots)) slots[at] = typeof initial === 'function' ? initial() : initial
        return [slots[at], (next) => { slots[at] = typeof next === 'function' ? next(slots[at]) : next }]
      },
      useMemo(factory) { cursor += 1; return factory() },
      useEffect(fn, deps) {
        const at = cursor++
        const previous = slots[at]
        if (!previous || deps.some((value, index) => value !== previous.deps[index])) {
          slots[at] = { deps }
          queued.push(() => { previous?.cleanup?.(); const cleanup = fn(); slots[at].cleanup = cleanup; disposing[at] = cleanup })
        }
      },
      useRef(initial) {
        const at = cursor++
        if (!(at in slots)) slots[at] = { current: initial }
        return slots[at]
      },
    },
  }
}

const hooks = createHooks()
const chunkRequests = []
const requireStub = specifier => {
  if (specifier === 'react') return hooks.api
  throw new Error(`unexpected require ${specifier}`)
}
// The viewer is a package-local async chunk; the fake records the request
// instead of materializing 2.6 MB, and the chunk contract has its own check.
requireStub.async = async (specifier) => {
  chunkRequests.push(specifier)
  return { createViewer: () => ({}), officePlugin: () => ({}) }
}
const face = registered[0].factory(requireStub)

const readSource = async name => readFile(new URL(name, import.meta.url), 'utf8')

await check('the viewer is fetched through the module system, not a native import', async () => {
  const source = await readSource('../client.js')
  assert.includes(source, "require.async('./client.viewer.js')", 'chunk request')
  // A browser-native dynamic import is what the distribution check cannot
  // resolve, so the module must carry none at all.
  assert.equal(source.match(/\bimport\s*\(/gu)?.length ?? 0, 0, 'native dynamic imports')
})

await check('the shipped chunk is a classic script the module system can load', async () => {
  const source = await readSource('../client.viewer.js')
  let registration
  const fakeWindow = { __ModuleLoader__: { load: (value) => { registration = value } } }
  // A classic script body rejects the same syntax a function body does, so
  // this parse also proves the chunk carries no import.meta, import, or export.
  new Function('window', source)(fakeWindow)
  assert.equal(registration.id, '@local/file-preview-plus', 'chunk owner')
  assert.equal(registration.chunk, 'client.viewer.js', 'chunk name')
  const viewer = registration.factory()
  assert.equal(typeof viewer.createViewer, 'function', 'createViewer')
  assert.equal(typeof viewer.officePlugin, 'function', 'officePlugin')
})

await check('the chunk loads nothing at runtime', async () => {
  const source = await readSource('../client.viewer.js')
  // A self-contained chunk needs neither a native dynamic import nor a
  // CommonJS loader; a distribution check refuses both, and rightly so.
  assert.equal([...source.matchAll(/\bimport\s*\(/gu)].length, 0, 'native dynamic imports')
  assert.equal([...source.matchAll(/\brequire\b/gu)].length, 0, 'loader references')
  assert.equal([...source.matchAll(/\btypeof Proxy\b/gu)].length, 0, 'Proxy probes')
  // The viewer's optional renderers are unbundled bare specifiers, so their
  // native import could never resolve; they now say so instead.
  for (const optional of ['utif', 'emf-converter', 'pdfjs-dist']) {
    assert.includes(source, `the optional module "${optional}" is not bundled`, optional)
  }
  // The PDF worker is a string, never constructed by this package.
  assert.includes(source, 'the pdf.js renderer is not bundled with this preview', 'the worker refusal')
})

await check('the module exports its injection list and apply', () => {
  assert.ok(Array.isArray(face.inject), 'inject')
  assert.includes(face.inject, 'documentPreviews', 'documentPreviews')
  assert.includes(face.inject, 'contextMenus', 'contextMenus')
  assert.equal(typeof face.apply, 'function', 'apply')
})

// ---- the fake Client context ----------------------------------------------

const dictionaries = new Map()
const previews = []
const slots = []
const menus = []
const notices = []
const opened = []
const effects = []
const cleanups = []

const composerCalls = []
// The fake keeps the draft in step with its edits, because the plugin re-reads
// the draft revision before every insertion.
// `composerDraft` is the editor's clipboard text, `composerDetect` its detect
// length: a chip counts as ONE unit there and as its whole mention here, which
// is exactly why the plugin must not derive spans from the draft length.
let composerDraft = ''
let composerDetect = 0
const composer = {
  state: { getSnapshot: () => ({ draft: composerDraft, draftRev: 3 }) },
  captureInsertion() { return { start: composerDetect, end: composerDetect, draftRev: 3 } },
  insertReference(reference, span) {
    composerCalls.push({ kind: 'reference', reference, span })
    composerDraft += reference.clipboardText
    composerDetect += 1
    return true
  },
  insertQuote(text) {
    composerCalls.push({ kind: 'quote', text })
    composerDraft += `${String.fromCharCode(10)}> ${text}${String.fromCharCode(10)}`
    composerDetect += text.length
    return true
  },
  insertText(text, span) {
    composerCalls.push({ kind: 'text', text, span })
    composerDraft += text
    composerDetect += text.length
    return true
  },
  focus() {},
  notify() {},
}

const ctx = {
  effect(fn) {
    const cleanup = fn()
    effects.push(cleanup)
    if (typeof cleanup === 'function') cleanups.push(cleanup)
    return cleanup ?? (() => {})
  },
  locale: {
    register(ns, dicts) { dictionaries.set(ns, dicts) },
    bind(ns) {
      return (key, params) => {
        const text = dictionaries.get(ns)?.zh?.[key]
        if (text === undefined) return key
        return params === undefined ? text : text.replace(/\{(\w+)\}/g, (whole, name) => (name in params ? String(params[name]) : whole))
      }
    },
  },
  slots: {
    inject(name, callback) { return callback() },
    register(config, Component) { slots.push({ config, Component }); return () => {} },
  },
  documentPreviews: {
    register(definition) { previews.push(definition); return () => {} },
  },
  contextMenus: {
    register(contribution) { menus.push(contribution); return () => {} },
    open(target, point) { opened.push({ target, point }) },
    notify(text, success) { notices.push({ text, success }) },
  },
  sessions: {
    scope: () => ({ get: name => (name === 'conversation' ? { input: { for: () => composer } } : undefined) }),
  },
}

const mutationObservers = []
globalThis.MutationObserver = class {
  constructor(callback) { this.callback = callback; this.disconnected = false; mutationObservers.push(this) }
  observe() {}
  disconnect() { this.disconnected = true }
}
face.apply(ctx)

await check('it installs one stylesheet', () => {
  const styles = head.children.filter(node => node.tagName === 'STYLE')
  assert.equal(styles.length, 1, 'style tags')
  assert.includes(styles[0].textContent, '.wfp-preview-root', 'preview css')
  assert.includes(styles[0].textContent, '.wfp-preview-modal', 'dialog css')
})

await check('its dictionaries agree per locale', () => {
  const dicts = dictionaries.get('filePreviewPlus')
  assert.ok(dicts !== undefined, 'dictionary')
  assert.deepEqual(Object.keys(dicts.zh).sort(), Object.keys(dicts.en).sort(), 'key sets')
})

await check('the Office family outranks the built-in renderer', () => {
  assert.equal(previews.length, 1, 'Office only; editing preserves builtin metadata')
  const definition = previews.find(row => row.id === '@local/file-preview-plus/office')
  assert.equal(definition.id, '@local/file-preview-plus/office', 'id')
  assert.equal(definition.priority, 'extension', 'band')
  assert.equal(definition.loading, 'bytes-complete', 'needs the bytes')
  assert.deepEqual(definition.extensions, definition.binaryExtensions, 'binary extensions')
  for (const extension of ['docx', 'doc', 'pptx', 'ppt', 'rtf', 'odt', 'odp']) {
    assert.ok(definition.extensions.includes(extension), `claims ${extension}`)
  }
  assert.equal(definition.title(), '浏览器文档预览', 'title')
})

await check('it fills the document body and the menu', () => {
  const body = slots.find(row => row.config.name === 'sidebar.right.tab.document' && row.config.key === '@local/file-preview-plus/office')
  assert.ok(body !== undefined, 'body slot')
  assert.equal(body.config.key, '@local/file-preview-plus/office', 'body key')
  assert.equal(body.config.locale, 'filePreviewPlus', 'body locale')
  assert.equal(menus.length, 1, 'menu contributions')
  assert.equal(menus[0].target, 'filePreviewSelection', 'menu target')
})

// ---- the selection menu ----------------------------------------------------

/** Build a preview surface holding one selectable span. */
const surfaceWith = (attribute, value, page) => {
  const surface = new Node('div')
  surface.setAttribute(attribute, value)
  // A page wrapper only exists when the renderer reports pages.
  const host = page === undefined ? surface : new Node('div')
  if (page !== undefined) host.setAttribute('data-pdf-page', String(page))
  const span = new Node('span')
  span.textContent = 'selected words'
  host.append(span)
  if (host !== surface) surface.append(host)
  return { surface, span }
}

/** Fire the capture-phase context menu listener the plugin installed. */
const rightClick = (span) => {
  const event = { target: span, clientX: 12, clientY: 34, preventDefault() {}, stopPropagation() {} }
  for (const fn of documentListeners.get('contextmenu') ?? []) fn(event)
  return event
}

await check('a right-click on a selection inside a preview opens the plugin menu', () => {
  opened.length = 0
  const { span } = surfaceWith('data-document-preview', 'text')
  selectionText = '第一段选中的文字'
  selectionAnchor = span
  rightClick(span)
  assert.equal(opened.length, 1, 'one menu')
  assert.equal(opened[0].target.kind, 'filePreviewSelection', 'kind')
  assert.equal(opened[0].target.value.text, '第一段选中的文字', 'text')
  assert.deepEqual(opened[0].point, { x: 12, y: 34 }, 'pointer')
})

await check('a right-click outside a preview leaves the event alone', () => {
  opened.length = 0
  const span = new Node('span')
  selectionAnchor = span
  const event = rightClick(span)
  assert.equal(opened.length, 0, 'no menu')
  assert.equal(event.defaultPrevented, undefined, 'not intercepted')
})

await check('a collapsed selection leaves the event alone', () => {
  opened.length = 0
  selectionText = ''
  const { span } = surfaceWith('data-document-preview', 'text')
  selectionAnchor = span
  rightClick(span)
  assert.equal(opened.length, 0, 'no menu')
})

await check('a pdf selection reports its page', () => {
  opened.length = 0
  const { span } = surfaceWith('data-pdf-preview', '', 4)
  selectionText = 'page text'
  selectionAnchor = span
  rightClick(span)
  assert.equal(opened[0].target.value.location, '第 4 页', 'page')
})

await check('the menu offers copy and add-to-chat', () => {
  const actions = menus[0].resolve({ text: 'abc', path: 'docs/a.md', sessionId: 's1' }, new AbortController().signal)
  assert.deepEqual(actions.map(action => action.id), ['copy', 'add-to-chat'], 'ids')
  assert.equal(actions[0].label, '复制', 'copy label')
  assert.equal(actions[1].label, '添加到对话', 'add label')
})

await check('copy puts the selection on the clipboard', async () => {
  clipboard.length = 0
  notices.length = 0
  const actions = menus[0].resolve({ text: '复制我', path: 'a.md', sessionId: 's1' }, new AbortController().signal)
  await actions[0].run()
  assert.deepEqual(clipboard, ['复制我'], 'clipboard')
  assert.equal(notices.at(-1).success, true, 'success notice')
})

// ---- the comment prompt and the composer -----------------------------------

/** Depth-first search of the fake DOM. */
const findNode = (node, predicate) => {
  if (predicate(node)) return node
  for (const child of node.children) {
    const hit = findNode(child, predicate)
    if (hit !== undefined) return hit
  }
  return undefined
}

/** Concatenate the text of a subtree. */
const textOf = node => (node.children.length === 0 ? node.textContent : node.children.map(textOf).join(''))

/** The prompt currently in the document, if any. */
const dialogNow = () => body.children.find(node => node.className === 'wfp-preview-modal')

/** The prompt's single field. */
const fieldOf = overlay => findNode(overlay, node => node.className === 'wfp-preview-comment')

/** The prompt's confirm button. */
const checkOf = overlay => findNode(overlay, node => node.className === 'wfp-preview-check')

/** Press Enter in the field the way a browser would. */
const submitWithEnter = overlay => fieldOf(overlay).emit('keydown', {
  key: 'Enter', isComposing: false, preventDefault() {},
})

/** The payload under test: a PDF page with a comment. */
const value = {
  text: '被选中的正文',
  sessionId: 'session-1',
  path: 'docs/report.pdf',
  location: '第 7 页',
}

await check('the prompt is one field and one check, with no file recap', async () => {
  composerDraft = ''
  composerDetect = 0
  const actions = menus[0].resolve(value, new AbortController().signal)
  const pending = actions[1].run()
  const overlay = dialogNow()
  assert.ok(overlay !== undefined, 'the prompt is in the document')
  const box = findNode(overlay, node => node.getAttribute('role') === 'dialog')
  assert.ok(box !== undefined, 'a dialog role')
  assert.equal(box.getAttribute('aria-modal'), 'true', 'modal')
  assert.equal(findNode(overlay, node => node.tagName === 'TEXTAREA'), undefined, 'no textarea')
  assert.equal(fieldOf(overlay).placeholder, '添加可选评论…', 'placeholder')
  assert.equal(fieldOf(overlay).value, '', 'starts empty')
  assert.ok(checkOf(overlay) !== undefined, 'a confirm button')
  assert.equal(overlay.children.length, 1, 'a single bar')
  assert.equal(textOf(overlay).includes('docs/report.pdf'), false, 'no file recap')
  checkOf(overlay).emit('click', {})
  await pending
  assert.equal(dialogNow(), undefined, 'prompt closed')
})

await check('Enter confirms: chip, block break, quote, then the comment', async () => {
  composerCalls.length = 0
  notices.length = 0
  composerDraft = ''
  composerDetect = 0
  const actions = menus[0].resolve(value, new AbortController().signal)
  const pending = actions[1].run()
  const overlay = dialogNow()
  fieldOf(overlay).value = '请解释这段'
  submitWithEnter(overlay)
  await pending
  assert.equal(dialogNow(), undefined, 'prompt closed')
  assert.deepEqual(composerCalls.map(call => call.kind), ['reference', 'text', 'quote', 'text'], 'chip, break, quote, tail')
  assert.equal(composerCalls[0].reference.ref, '@docs/report.pdf', 'mention')
  assert.equal(composerCalls[0].reference.appearance, 'file', 'appearance')
  assert.equal(composerCalls[0].reference.clipboardText, '@docs/report.pdf', 'clipboard')
  assert.equal(composerCalls[1].text, String.fromCharCode(10, 10), 'the quote starts a new block')
  assert.equal(composerCalls[2].text, '被选中的正文', 'quoted text')
  const tail = composerCalls[3].text
  assert.includes(tail, 'docs/report.pdf', 'names the file')
  assert.includes(tail, '第 7 页', 'names the page')
  assert.includes(tail, '评论：请解释这段', 'the comment')
  assert.equal(notices.at(-1).success, true, 'success notice')
})

await check('a comment is optional: confirming without one leaves no comment line', async () => {
  composerCalls.length = 0
  composerDraft = ''
  composerDetect = 0
  const actions = menus[0].resolve({ ...value, location: undefined }, new AbortController().signal)
  const pending = actions[1].run()
  checkOf(dialogNow()).emit('click', {})
  await pending
  assert.equal(composerCalls.filter(call => call.kind === 'text').length, 1, 'only the block break')
  assert.equal(composerDraft.includes('评论：'), false, 'no comment line')
  assert.equal(composerDraft.includes('（文件：'), false, 'no location line without a page')
})

await check('a file chip is separated from existing draft text', async () => {
  composerCalls.length = 0
  composerDraft = '前面已经写好的话'
  composerDetect = 8
  try {
    const actions = menus[0].resolve(value, new AbortController().signal)
    const pending = actions[1].run()
    checkOf(dialogNow()).emit('click', {})
    await pending
    // The separator is text of its own: the chip's reference id must stay the
    // bare mention so its owner can still resolve it when the draft loads.
    assert.equal(composerCalls[0].kind, 'text', 'separator first')
    assert.equal(composerCalls[0].text, ' ', 'one space')
    assert.equal(composerCalls[1].kind, 'reference', 'then the chip')
    assert.equal(composerCalls[1].reference.ref, '@docs/report.pdf', 'bare mention')
    assert.equal(composerCalls[1].reference.clipboardText, '@docs/report.pdf', 'clipboard text')
    assert.equal(composerCalls.length, 5, 'separator, chip, break, quote, tail')
    assert.ok(composerDraft.includes('（文件：'), 'tail inserted')
  } finally {
    composerDraft = ''
    composerDetect = 0
  }
})

await check('a relative path survives spaces as a quoted mention', async () => {
  composerCalls.length = 0
  const actions = menus[0].resolve({ ...value, path: 'my docs/a b.pdf' }, new AbortController().signal)
  const pending = actions[1].run()
  checkOf(dialogNow()).emit('click', {})
  await pending
  assert.equal(composerCalls[0].reference.ref, '@"my docs/a b.pdf"', 'quoted mention')
})

await check('every insertion lands at the live caret, not at the draft length', async () => {
  composerCalls.length = 0
  notices.length = 0
  // A chip is one unit in detect coordinates but a whole mention in the draft.
  // Deriving a span from the draft length would drift past the editor's end
  // after the first chip and every later insertion would be refused.
  composerDraft = '上文'
  composerDetect = 2
  try {
    const actions = menus[0].resolve(value, new AbortController().signal)
    const pending = actions[1].run()
    checkOf(dialogNow()).emit('click', {})
    await pending
    const spanned = composerCalls.filter(call => call.span !== undefined)
    assert.equal(spanned.length, 4, 'separator, chip, and two text runs carry spans')
    for (const call of spanned) {
      assert.equal(call.span.draftRev, 3, 'a live revision')
      assert.equal(call.span.start, call.span.end, 'a caret')
    }
    // Two characters of draft text, then the separator: the chip sits at 3 in
    // detect coordinates even though the draft is already longer than that.
    const reference = composerCalls.find(call => call.kind === 'reference')
    assert.equal(reference.span.start, 3, 'right after the separator')
    assert.equal(notices[notices.length - 1].success, true, 'reported as added')
  } finally {
    composerDraft = ''
    composerDetect = 0
  }
})

await check('Escape closes the prompt without inserting', async () => {
  composerCalls.length = 0
  const actions = menus[0].resolve(value, new AbortController().signal)
  const pending = actions[1].run()
  const overlay = dialogNow()
  for (const fn of documentListeners.get('keydown') ?? []) fn({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  await pending
  assert.equal(composerCalls.length, 0, 'nothing inserted')
  assert.equal(dialogNow(), undefined, 'prompt removed')
  assert.equal(overlay.removed, true, 'detached')
})

await check('clicking the backdrop closes the prompt without inserting', async () => {
  composerCalls.length = 0
  const actions = menus[0].resolve(value, new AbortController().signal)
  const pending = actions[1].run()
  const overlay = dialogNow()
  overlay.emit('mousedown', { target: overlay })
  await pending
  assert.equal(composerCalls.length, 0, 'nothing inserted')
  assert.equal(dialogNow(), undefined, 'prompt removed')
})

await check('the prompt removes its key listener when it closes', async () => {
  const actions = menus[0].resolve(value, new AbortController().signal)
  const pending = actions[1].run()
  checkOf(dialogNow()).emit('click', {})
  await pending
  assert.equal((documentListeners.get('keydown') ?? []).length, 0, 'no leaked listener')
})

await check('without a composer the selection goes to the clipboard', async () => {
  clipboard.length = 0
  notices.length = 0
  const scope = ctx.sessions.scope
  ctx.sessions.scope = () => undefined
  try {
    const actions = menus[0].resolve(value, new AbortController().signal)
    const pending = actions[1].run()
    const overlay = dialogNow()
    fieldOf(overlay).value = '请解释这段'
    checkOf(overlay).emit('click', {})
    await pending
    assert.equal(clipboard.length, 1, 'copied')
    assert.includes(clipboard[0], '被选中的正文', 'the text is kept')
    assert.includes(clipboard[0], '评论：请解释这段', 'the comment is kept')
    assert.equal(notices.at(-1).success, false, 'warns instead of claiming success')
  } finally {
    ctx.sessions.scope = scope
  }
})

await check("the built-in frame's own address is the fallback identity", () => {
  opened.length = 0
  const frame = new Node('div')
  frame.setAttribute('data-textpreview-url', 'dsh-resource://file/session/session-9/notes/plan.md')
  const body = new Node('div')
  body.setAttribute('data-document-preview', 'text')
  const span = new Node('span')
  span.textContent = 'quoted line'
  body.append(span)
  frame.append(body)
  selectionText = 'quoted line'
  selectionAnchor = span
  rightClick(span)
  const value = opened.at(-1).target.value
  assert.equal(value.path, 'notes/plan.md', 'path')
  assert.equal(value.sessionId, 'session-9', 'session')
})

await check('an absolute address keeps its absolute path', () => {
  opened.length = 0
  const frame = new Node('div')
  frame.setAttribute('data-textpreview-url', 'dsh-resource://file/absolute/home/me/a b.docx')
  const body = new Node('div')
  body.setAttribute('data-document-preview', 'text')
  const span = new Node('span')
  span.textContent = 'x'
  body.append(span)
  frame.append(body)
  selectionText = 'x'
  selectionAnchor = span
  rightClick(span)
  assert.equal(opened.at(-1).target.value.path, '/home/me/a b.docx', 'absolute path')
})

await check('a resource address yields the workspace path of the file', () => {
  opened.length = 0
  const surface = new Node('div')
  surface.setAttribute('data-file-preview-plus', 'dsh-resource://file/session/session-1/docs/a.docx')
  const span = new Node('span')
  span.textContent = 'word'
  surface.append(span)
  selectionText = 'word'
  selectionAnchor = span
  rightClick(span)
  assert.equal(opened.at(-1).target.value.path, 'docs/a.docx', 'path')
})

// ---- report ----------------------------------------------------------------

// Additional regressions extend the existing event/hook harness, not a DOM renderer.
const emitDocument = (type, event = {}) => { for (const fn of documentListeners.get(type) || []) fn(event) }
const touchNow = () => body.children.find(node => node.className === 'wfp-preview-touch')
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }

await check('editor actions retain builtin metadata and do not redeclare document body', () => {
  for (const reader of ['markdown','excel','html','code','text']) {
    const action=slots.find(row=>row.config.name==='sidebar.right.tab.document.action' && row.config.key==='@deepseek-ai/dsh-client-ui-sidebar-documentpreview/'+reader)
    assert.ok(action)
    assert.equal(action.config.children,undefined)
  }
  assert.equal(slots.filter(row=>row.config.name==='sidebar.right.tab.document').length,1,'only Office body')
})
await check('actual shipped SlotCore activates all plugin actions beside builtin bodies', async () => {
  const base = process.env.DSH_FRONTEND_ASSETS || '/usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-web-frontend/dist/assets/'
  const { readdir } = await import('node:fs/promises')
  let source
  for (const name of await readdir(base)) {
    if (!/^index-.*\.js\.map$/u.test(name)) continue
    const map = JSON.parse(await readFile(join(base, name), 'utf8'))
    const index = map.sources.findIndex(path => /ui-slots\/lib\/index\.js$/u.test(path))
    if (index !== -1) source = map.sourcesContent[index]
  }
  assert.ok(source, 'use actual installed runtime SlotCore, not permissive mock')
  const { SlotCore } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
  const core = new SlotCore()
  const documentSlot = 'sidebar.right.tab.document', actionSlot = documentSlot + '.action'
  core.register({ name:'root', children: { [documentSlot]:{kind:'keyed',scope:'session'}, [actionSlot]:{kind:'keyed',scope:'session'} } }, () => null)
  for (const reader of ['text','code','markdown','html','excel']) core.register({name:documentSlot,key:'@deepseek-ai/dsh-client-ui-sidebar-documentpreview/'+reader}, () => null)
  let rejected = false
  try { core.register({name:documentSlot,key:'invalid-wrapper',children:{[documentSlot]:{kind:'keyed',scope:'session'}}},()=>null) } catch(error) { rejected = /already declared/u.test(error.message) }
  assert.ok(rejected,'runtime reproduces former activation failure')
  const disposers = []
  face.apply({...ctx, effect: fn => { const cleanup=fn(); if(typeof cleanup==='function') disposers.push(cleanup); return cleanup }, slots:{inject: (_name,fn)=>fn(),register:(config,C)=>core.register(config,C)}})
  assert.equal(core.entries(actionSlot).length,5,'all edit actions remain live')
  assert.equal(core.entries(documentSlot).length,6,'five builtin readers plus Office remain live')
  for (const dispose of disposers.reverse()) dispose()
})
function editingHarness(path, response) {
  const runtime = createHooks(), bodyRuntime = createHooks(), surfaceRuntime = createHooks(), captures = [], options = [], previews = [], writes = []; let currentRuntime = runtime
  const react = Object.fromEntries(Object.keys(runtime.api).map(key => [key, (...args) => currentRuntime.api[key](...args)]))
  const req = spec => { if (spec === 'react') return react; throw Error(spec) }
  req.async = async () => ({ createSourceEditor: opts => { options.push(opts); let value = opts.value; const originalChange = opts.onChange; opts.onChange = v => { value = v; originalChange(v) }; return { getValue: () => value, destroy() {}, focus() {}, setValue(v) { value = v } } }, createMarkdownPreview: opts => { const record={value:opts.value,updates:[],destroyed:false};previews.push(record);return {setValue(value){record.value=value;record.updates.push(value)},destroy(){record.destroyed=true}} } })
  const isolated = registered[0].factory(req)
  isolated.apply({ ...ctx, effect: (fn, label) => { if (label === undefined) fn() }, slots: { inject: (name, fn) => fn(), register: (config, C) => { captures.push({config,C}) } } })
  const id = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/' + (/\.md$/u.test(path) ? 'markdown' : /\.csv$/u.test(path) ? 'excel' : 'text')
  const Action = captures.find(row => row.config.name.endsWith('.action') && row.config.key === id).C
  const address = 'dsh-resource://file/session/s/' + path
  const props = { resourceAddress: address, useTabInfo: () => ({ tab: {contentId:address} }), t: ctx.locale.bind('filePreviewPlus'), content: {kind:'text',text:'old',pages:[],eof:true} }
  globalThis.fetch = async (url, init={}) => { if (init.method === 'POST') { writes.push(JSON.parse(init.body)); return response.post || { ok:true, json:async()=>({revision:'new'}) } }; return response.get || {ok:true,json:async()=>({content:response.raw,revision:'r1',writable:true})} }
  const rawAction = () => { currentRuntime = runtime; runtime.begin(); return Action(props) }
  const action = () => { const result=rawAction(); return result?.type === 'dialog' ? result.children[0].children[0].children[1] : result?.children?.[0] ?? result }
  const body = () => rawAction().children[0].children[1]
  const surface = element => { currentRuntime = surfaceRuntime; surfaceRuntime.begin(); return element.type(element.props) }
  const secondRuntime=createHooks(); const secondSurface=element=>{currentRuntime=secondRuntime;secondRuntime.begin();return element.type(element.props)}
  return {runtime: surfaceRuntime,actionRuntime:runtime,action,body,surface,secondSurface,secondRuntime,props,options,previews,writes,rawAction}
}
function mountSurface(tree) { if (!tree || typeof tree !== 'object') return; if (tree.props?.ref) tree.props.ref.current=new Node(); for(const child of tree.children || []) mountSurface(child) }
await check('edit launch is icon-only with localized hover title and accessible label', () => {
  const test = editingHarness('icon.txt', {raw:'ok'})
  const launch = test.action()
  assert.equal(launch.type, 'button')
  assert.ok(launch.props.title)
  assert.equal(launch.props['aria-label'], launch.props.title)
  assert.equal(launch.children.length, 1)
  assert.equal(launch.children[0].type, 'svg')
  assert.equal(launch.children[0].props['aria-hidden'], true)
  assert.equal(launch.children[0].props.width, 15)
  assert.equal(launch.children[0].props.height, 15)
})
await check('failed edit request replaces loading status with a single error', async () => {
  const test = editingHarness('blocked.txt', {get:{ok:false,status:403,json:async()=>({error:{message:'Access denied'}})}})
  test.action().props.onClick()
  assert.ok(test.surface(test.body()).children.some(child => child?.props.role === 'status'), 'loading before GET completes')
  await settle()
  const surface = test.surface(test.body())
  assert.equal(surface.children.find(child => child?.props.role === 'alert').children[0], 'Access denied')
  assert.ok(!surface.children.some(child => child?.props.role === 'status'), 'loading stops after GET fails')
  assert.equal(test.action().children[0].props.disabled, true)
})
await check('unchanged editor save does not write and absolute files have no edit action', async () => {
  const test = editingHarness('unchanged.txt', {raw:'\uFEFFunchanged\r\n'})
  test.action().props.onClick(); await settle(); let bar = test.action()
  assert.equal(bar.children[0].props.disabled,true,'unchanged save is disabled')
  bar.children[0].props.onClick(); await settle()
  assert.equal(test.rawAction().type,'dialog','no-op save does not close editor')
  assert.equal(test.writes.length,0,'no-op save does not normalize source')
  test.props.resourceAddress = 'dsh-resource://file/absolute/tmp/a.txt'; test.props.useTabInfo = () => ({tab:{contentId:'dsh-resource://file/absolute/tmp/a.txt'}})
  assert.equal(test.action(),null,'absolute read-only')
})
await check('absolute workspace addresses map by strict cwd segment boundary only', async () => {
  const test=editingHarness('mapping.txt',{raw:'ok'})
  test.props.sessionId='s'; test.props.useSessions=selector=>selector({byId:{s:{cwd:'/workspace/project'}}})
  const set=path=>{ const address='dsh-resource://file/absolute'+path; test.props.resourceAddress=address; test.props.useTabInfo=()=>({tab:{contentId:address}}) }
  set('/workspace/project/nested/a.txt'); assert.ok(test.action(),'inside workspace')
  test.action().props.onClick(); await settle(); assert.equal(test.rawAction().type,'dialog')
  set('/workspace/project-other/a.txt'); assert.equal(test.action(),null,'sibling prefix rejected')
  set('/workspace/project/../outside.txt'); assert.equal(test.action(),null,'dot segments rejected')
  set('/elsewhere/a.txt'); assert.equal(test.action(),null,'external absolute rejected')
  set('/workspace/project/book.xlsx'); assert.equal(test.action(),null,'unsupported binary rejected')
})
await check('dialog traps focus and custom discard confirmation never calls window.confirm', async () => {
  const test=editingHarness('escape.txt',{raw:'old'})
  test.action().props.onClick(); await settle()
  let dialog=test.rawAction(), shown=0
  let focused
  const first={getClientRects:()=>[{}],focus(){focused='first'}},last={getClientRects:()=>[{}],focus(){focused='last'}}
  dialog.props.ref.current={showModal(){shown++},close(){},querySelectorAll(){return [first,last]}}
  test.actionRuntime.flushEffects();assert.equal(shown,1)
  const previousActive=document.activeElement;document.activeElement=last
  dialog.props.onKeyDown({key:'Tab',shiftKey:false,preventDefault(){}});assert.equal(focused,'first')
  document.activeElement=first;dialog.props.onKeyDown({key:'Tab',shiftKey:true,preventDefault(){}});assert.equal(focused,'last')
  document.activeElement=previousActive
  dialog.props.onCancel({preventDefault(){}});assert.equal(test.rawAction().type,'div')
  test.action().props.onClick();await settle();const view=test.surface(test.body());mountSurface(view);test.runtime.flushEffects();await settle()
  test.options[0].onChange('dirty')
  const previous=window.confirm;window.confirm=()=>{throw Error('must not call browser confirm')}
  test.rawAction().props.onCancel({preventDefault(){}})
  dialog=test.rawAction();const box=dialog.children[1].children[0]
  assert.equal(box.props.role,'alertdialog');assert.equal(box.props['aria-modal'],true)
  assert.equal(dialog.children[0].props.inert,true,'editor background is actually inert')
  box.children[2].children[0].props.ref.current={focus(){focused='continue'}}
  box.props.ref.current={querySelectorAll:()=>[first,last]}
  test.actionRuntime.flushEffects();assert.equal(focused,'continue','safe default')
  dialog.props.onKeyDown({key:'Escape',preventDefault(){},stopPropagation(){}})
  assert.equal(test.rawAction().type,'dialog');assert.equal(test.rawAction().children[1],null,'Escape dismisses only confirmation')
  test.rawAction().props.onCancel({preventDefault(){}})
  test.rawAction().children[1].children[0].children[2].children[1].props.onClick()
  assert.equal(test.rawAction().type,'div','explicit discard closes editor')
  window.confirm=previous
})
await check('editor header has filename/path and accessible save/cancel icon controls', async () => {
  const test=editingHarness('folder/header.txt',{raw:'old'});test.action().props.onClick();await settle()
  const header=test.rawAction().children[0].children[0]
  assert.equal(header.children[0].children[0].children[0],'header.txt')
  assert.equal(header.children[0].children[1].children[0],'folder/header.txt')
  const tools=test.action();assert.equal(tools.children.length,2)
  for(const button of tools.children){assert.equal(button.type,'button');assert.equal(button.props.title,button.props['aria-label']);assert.equal(button.children[0].type,'svg')}
})
await check('source edits save revision and return to icon-only toolbar without saved text', async () => {
  const test = editingHarness('edited.txt', {raw:'before'})
  test.action().props.onClick(); await settle()
  const element = test.body(); let surface = test.surface(element)
  mountSurface(surface); test.runtime.flushEffects(); await settle()
  test.options[0].onChange('after\r\n')
  // onChange is the editor contract; do not override with a stale test getValue.
  const stateBar = test.action(); stateBar.children[0].props.onClick(); await settle()
  assert.equal(test.writes[0].revision,'r1')
  assert.equal(test.rawAction().children.length,1)
  assert.equal(test.rawAction().children[0].type,'button')
})
await check('409 leaves editor and draft present for retry', async () => {
  const test = editingHarness('conflict.txt', {raw:'before',post:{ok:false,status:409,json:async()=>({})}})
  test.action().props.onClick(); await settle(); const element=test.body();const surface=test.surface(element)
  mountSurface(surface);test.runtime.flushEffects();await settle()
  test.options[0].onChange('changed');const bar=test.action();bar.children[0].props.onClick();await settle()
  assert.equal(test.action().type,'div','still editing')
})

await check('Markdown source remains raw while readonly live preview excludes frontmatter; MDX source only', async () => {
  const prefix='\uFEFF---\r\ntitle: untouched\r\n---\r\n',raw=prefix+'# Original\r\n'
  const test=editingHarness('frontmatter.md',{raw});test.action().props.onClick();await settle()
  const view=test.surface(test.body());mountSurface(view);test.runtime.flushEffects();await settle()
  assert.equal(test.options[0].value,raw,'source has untouched raw document')
  assert.equal(test.previews[0].value,'# Original\r\n')
  test.options[0].onChange(prefix+'# Changed\r\n')
  assert.equal(test.previews[0].value,'# Changed\r\n','preview follows draft')
  test.action().children[0].props.onClick();await settle();assert.equal(test.writes[0].content,prefix+'# Changed\r\n')
  const mdx=editingHarness('component.mdx',{raw:'<Thing />'});mdx.action().props.onClick();await settle()
  const mdxView=mdx.surface(mdx.body());mountSurface(mdxView);mdx.runtime.flushEffects();await settle()
  assert.equal(mdx.previews.length,0);assert.equal(mdx.options[0].value,'<Thing />')
})
await check('empty YAML delimiters and BOM are display-only stripped without source changes', async () => {
  for(const ending of ['\n','\r\n']){
    const raw='\uFEFF---'+ending+'---'+ending+'body'+ending
    const test=editingHarness('empty-'+ending.length+'.md',{raw});test.action().props.onClick();await settle()
    const view=test.surface(test.body());mountSurface(view);test.runtime.flushEffects();await settle()
    assert.equal(test.options[0].value,raw);assert.equal(test.previews[0].value,'body'+ending)
    test.action().children[0].props.onClick();await settle();assert.equal(test.writes.length,0)
  }
})
await check('two mounted editor panes synchronize their handles before save flush', async () => {
  const test=editingHarness('two-panes.txt',{raw:'initial'});test.action().props.onClick();await settle()
  const first=test.surface(test.body());mountSurface(first);test.runtime.flushEffects();await settle()
  const second=test.secondSurface(test.body());mountSurface(second);test.secondRuntime.flushEffects();await settle()
  assert.equal(test.options.length,2)
  test.options[0].onChange('latest first pane');test.action().children[0].props.onClick();await settle()
  assert.equal(test.writes[0].content,'latest first pane','second handle flush never restores stale text')
})
await check('editing during save remains dirty and requires a second save', async () => {
  let resolvePost;const deferred=new Promise(resolve=>{resolvePost=resolve})
  const test=editingHarness('saving.txt',{raw:'old',post:{ok:true,json:()=>deferred}})
  test.action().props.onClick();await settle();const el=test.body(),view=test.surface(el);mountSurface(view);test.runtime.flushEffects();await settle()
  test.options[0].onChange('submitted');test.action().children[0].props.onClick();await settle()
  assert.equal(test.action().children[1].props.disabled,true,'cancel disabled while saving')
  test.rawAction().props.onCancel({preventDefault(){}})
  assert.equal(test.rawAction().type,'dialog','Escape cannot close in-flight save')
  assert.equal(test.rawAction().children[1],null,'no discard confirmation while saving')
  test.options[0].onChange('newer edit');resolvePost({revision:'r2'});await settle()
  assert.equal(test.writes[0].content,'submitted');assert.equal(test.action().type,'div','newer draft stays in editor')
  test.action().children[0].props.onClick();await settle();assert.equal(test.writes[1].content,'newer edit');assert.equal(test.writes[1].revision,'r2')
})
await check('Office failure retains host and retry rebuilds after synchronous or asynchronous error', async () => {
  const runtime = createHooks(); const instances = []; let synchronousFailure = true
  const req = spec => { if (spec === 'react') return runtime.api; throw Error(spec) }
  req.async = async () => ({ officePlugin: () => ({}), createViewer: options => {
    const instance = { options, destroyed: 0, destroy() { this.destroyed++ } }; instances.push(instance)
    if (synchronousFailure) options.onError(Error('bad document'))
    return instance
  } })
  const isolated = registered[0].factory(req); let Body
  isolated.apply({ ...ctx, effect: (fn, label) => { if (label === 'file-preview-plus: office body') fn() }, slots: { inject: (name, fn) => fn(), register: (config, C) => { Body = C } } })
  const props = { content: { kind: 'bytes', data: new Uint8Array([1]) }, resourceAddress: 'dsh-resource://file/session/session-1/a.docx', t: key => key }
  const render = () => { runtime.begin(); return Body(props) }
  let tree = render(); const host = tree.children[0].props.ref; host.current = new Node()
  runtime.flushEffects(); await settle(); tree = render()
  assert.equal(tree.children[0].props.ref, host, 'same mounted host after failure')
  assert.equal(instances[0].destroyed, 1, 'failed synchronous instance destroyed')
  synchronousFailure = false
  tree.children[1].children[2].props.onClick(); render(); runtime.flushEffects(); await settle(); tree = render()
  assert.equal(instances.length, 2, 'retry creates fresh viewer')
  assert.equal(tree.children[1], null, 'retry ready without status overlay')
  instances[1].options.onError(Error('late failure')); tree = render()
  assert.equal(instances[1].destroyed, 1, 'async failed viewer destroyed')
  tree.children[1].children[2].props.onClick(); render(); runtime.flushEffects(); await settle()
  runtime.unmount(); instances[2].options.onError(Error('after unmount'))
  assert.equal(instances[2].destroyed, 1, 'unmounted instance cleaned')
})
await check('touch selection shows temporary action, keeps native context menu and inserts captured snapshot', async () => {
  const { surface, span } = surfaceWith('data-file-preview-plus', 'dsh-resource://file/session/session-1/docs/touch.pdf', 9)
  surface.getBoundingClientRect = () => ({ top: 0, bottom: 600, left: 0, right: 400 })
  selectionAnchor = span; selectionText = 'touch selected words'
  emitDocument('pointerdown', { pointerType: 'touch' }); emitDocument('selectionchange')
  const button = touchNow(); assert.ok(button, 'temporary button')
  assert.ok(button.style.top, 'position bounded by preview')
  let blocked = false; const count = opened.length
  emitDocument('contextmenu', { preventDefault() { blocked = true }, stopPropagation() {} })
  assert.equal(blocked, false, 'native menu untouched'); assert.equal(opened.length, count, 'no custom touch menu')
  let preserved = false; button.emit('pointerdown', { preventDefault() { preserved = true } }); assert.ok(preserved, 'button preserves selection until snapshot click')
  const before = composerCalls.length; button.emit('click', {})
  selectionText = ''; emitDocument('selectionchange')
  assert.equal(touchNow(), undefined, 'action hidden while commenting')
  checkOf(dialogNow()).emit('click', {}); await settle()
  assert.ok(composerCalls.slice(before).some(call => call.kind === 'quote' && call.text === 'touch selected words'), 'saved selection inserted')
})
await check('touch action disappears on collapsed selection, cancellation and mouse use', () => {
  const { span } = surfaceWith('data-file-preview-plus', 'dsh-resource://file/session/session-1/a.pdf')
  selectionAnchor = span; selectionText = 'words'; emitDocument('selectionchange'); assert.ok(touchNow(), 'shown')
  selectionText = ''; emitDocument('selectionchange'); assert.equal(touchNow(), undefined, 'collapsed hides')
  selectionText = 'words'; emitDocument('selectionchange'); emitDocument('touchcancel'); assert.equal(touchNow(), undefined, 'cancel hides')
  emitDocument('selectionchange'); emitDocument('pointerdown', { pointerType: 'mouse' }); assert.equal(touchNow(), undefined, 'mouse hides')
})
await check('touch selection ignores chat and comment inputs; cancel is explicit and IME Enter does not submit', async () => {
  const { surface } = surfaceWith('data-file-preview-plus', 'dsh-resource://file/session/session-1/a.pdf')
  const field = new Node('input'); field.setAttribute('contenteditable', 'true'); surface.append(field)
  selectionAnchor = field; selectionText = 'input text'; emitDocument('pointerdown', { pointerType: 'touch' }); emitDocument('selectionchange'); assert.equal(touchNow(), undefined, 'editable ignored')
  selectionAnchor = new Node('span'); emitDocument('selectionchange'); assert.equal(touchNow(), undefined, 'outside preview ignored')
  const before = composerCalls.length; const pending = menus[0].resolve(value)[1].run()
  fieldOf(dialogNow()).emit('keydown', { key: 'Enter', keyCode: 229, preventDefault() { throw Error('IME intercepted') } })
  assert.ok(dialogNow(), 'IME stays open')
  const cancel = findNode(dialogNow(), node => node.className === 'wfp-preview-cancel'); assert.equal(cancel.getAttribute('aria-label'), '取消', 'labelled cancel')
  cancel.emit('click', {}); await pending; assert.equal(composerCalls.length, before, 'cancel inserts nothing')
  const css = head.children.find(node => node.tagName === 'STYLE').textContent
  assert.includes(css, 'width:44px;height:44px', 'real touch targets'); assert.includes(css, 'width:28px;height:28px', 'compact check backing')
})

await check('touch action and open prompt are cleared when the preview changes or leaves the screen', async () => {
  const { surface, span } = surfaceWith('data-file-preview-plus', 'dsh-resource://file/session/session-1/a.pdf')
  surface.getBoundingClientRect = () => ({ top: 0, bottom: 500, left: 0, right: 400 })
  selectionAnchor = span; selectionText = 'source words'; emitDocument('selectionchange'); assert.ok(touchNow(), 'shown')
  surface.setAttribute('data-file-preview-plus', 'dsh-resource://file/session/session-1/b.pdf')
  for (const observer of mutationObservers) observer.callback()
  assert.equal(touchNow(), undefined, 'changing file hides action')
  emitDocument('selectionchange'); touchNow().emit('click', {}); assert.ok(dialogNow(), 'comment open')
  const before = composerCalls.length; surface.isConnected = false
  for (const observer of mutationObservers) observer.callback()
  await settle(); assert.equal(dialogNow(), undefined, 'detaching source aborts prompt'); assert.equal(composerCalls.length, before, 'no stale insertion')
  surface.isConnected = true; emitDocument('selectionchange'); assert.ok(touchNow(), 'shown again')
  surface.getBoundingClientRect = () => ({ top: -500, bottom: -1, left: 0, right: 400 }); emitDocument('scroll'); assert.equal(touchNow(), undefined, 'offscreen hides')
})
await check('unloading plugin removes temporary action, aborts comment and unregisters selection listeners', async () => {
  const { span } = surfaceWith('data-file-preview-plus', 'dsh-resource://file/session/session-1/a.pdf')
  selectionAnchor = span; selectionText = 'unload words'; emitDocument('selectionchange'); touchNow().emit('click', {})
  for (const cleanup of cleanups) cleanup()
  await settle(); assert.equal(dialogNow(), undefined, 'prompt removed'); assert.equal(touchNow(), undefined, 'action removed')
  assert.equal((documentListeners.get('selectionchange') || []).length, 0, 'listener removed')
  assert.ok(mutationObservers.every(observer => observer.disconnected), 'observers disconnected')
})

for (const cleanup of cleanups) if (typeof cleanup === 'function') cleanup()
const failed = results.filter(result => !result.ok)
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`)
process.exit(failed.length === 0 ? 0 : 1)
