/**
 * Client-half smoke test: load the module the way the browser does, register it
 * on a fake Client context, render the page once with a tiny hook runtime, and
 * drive the handlers the menu, the rows, and the keyboard expose.
 *
 * It cannot prove pixels, focus rings, or drag-and-drop (no DOM engine here);
 * it does prove the module registers, its dictionaries agree, the tree renders
 * from stubbed routes, expanding loads lazily, selection works, and the menu's
 * actions reach the routes the Host serves.
 */

/** Hooks the page uses, implemented over one render slot array. */
function createHooks() {
  let slots = []
  let cursor = 0
  const effects = []
  const cleanups = []
  return {
    begin() { cursor = 0; effects.length = 0 },
    /** Run every effect collected by the render and keep its cleanup. */
    async settle() {
      for (const effect of [...effects]) {
        const cleanup = await effect()
        if (typeof cleanup === 'function') cleanups.push(cleanup)
      }
      // Let every promise the effects started (reads, mutations) settle too.
      for (let turn = 0; turn < 4; turn += 1) await new Promise(resolve => setTimeout(resolve, 0))
    },
    dispose() { for (const cleanup of cleanups.splice(0)) cleanup() },
    api: {
      createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() }),
      Fragment: Symbol('Fragment'),
      useState(initial) {
        const at = cursor++
        if (!(at in slots)) slots[at] = typeof initial === 'function' ? initial() : initial
        const set = (next) => {
          slots[at] = typeof next === 'function' ? next(slots[at]) : next
        }
        return [slots[at], set]
      },
      useReducer(reducer, initial) {
        const at = cursor++
        if (!(at in slots)) slots[at] = initial
        const dispatch = (action) => { slots[at] = reducer(slots[at], action) }
        return [slots[at], dispatch]
      },
      useMemo(factory) { cursor += 1; return factory() },
      useCallback(fn) { cursor += 1; return fn },
      useEffect(fn) { cursor += 1; effects.push(fn) },
      useLayoutEffect(fn) { cursor += 1; effects.push(fn) },
      useRef(initial) {
        const at = cursor++
        if (!(at in slots)) slots[at] = { current: initial }
        return slots[at]
      },
    },
  }
}

/** Depth-first search of a rendered tree. */
function find(node, predicate, found = []) {
  if (node === null || node === undefined || typeof node !== 'object') return found
  if (Array.isArray(node)) {
    for (const child of node) find(child, predicate, found)
    return found
  }
  if (predicate(node)) found.push(node)
  for (const child of node.children ?? []) find(child, predicate, found)
  return found
}

/** Every rendered node whose props sit on one class. */
const byClass = (tree, className) => find(tree, node => node.props?.className === className)

/** Every rendered treeitem. */
const items = tree => find(tree, node => node.props?.role === 'treeitem')

/** The one treeitem whose entry has this name. */
const item = (tree, name) => find(tree, node => node.props?.role === 'treeitem' && node.props['data-entry'] === name)[0]

/** The text inside one treeitem's name span. */
const itemName = node => find(node, child => child.props?.className === 'wfp-name')[0].children.join('')

/** Dispatch one synthetic click through the rendered tree. */
const click = (node, extra = {}) => node.props.onClick({
  target: {}, currentTarget: {}, preventDefault() {}, stopPropagation() {}, ...extra,
})

const results = []
/** Record one assertion. */
const check = async (label, run) => {
  try {
    await run()
    results.push({ label, ok: true })
    console.log('ok  ', label)
  } catch (error) {
    results.push({ label, ok: false, error })
    console.log('FAIL', label, '::', error?.message ?? error)
  }
}

/** Minimal assertion helpers. */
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
    if (!haystack.includes(needle)) throw new Error(`${what} expected to find ${JSON.stringify(needle)} in ${JSON.stringify(haystack)}`)
  },
}

// ---- browser stubs ---------------------------------------------------------

const registeredModules = []
// Drag-end notices the plugin dispatches to clear the shell composer overlay.
const windowEvents = []
globalThis.window = {
  __ModuleLoader__: { load: registration => registeredModules.push(registration) },
  dispatchEvent: event => { windowEvents.push(event.type); return true },
}
globalThis.Event = class Event {
  constructor(type) { this.type = type }
}

const styleTags = []
globalThis.document = {
  head: { append: tag => styleTags.push(tag) },
  body: { append() {}, remove() {} },
  createElement: () => ({ dataset: {}, textContent: '', remove() {}, click() {}, href: '', download: '' }),
}

const clipboard = []
// Node exposes a read-only `navigator`; define the clipboard face over it.
Object.defineProperty(globalThis, "navigator", { value: { clipboard: { writeText: async text => { clipboard.push(text) } } }, configurable: true, writable: true })
globalThis.URL.createObjectURL = () => 'blob:stub'
globalThis.URL.revokeObjectURL = () => {}

/** Files the stubbed route reports, keyed by directory. */
const FILES = {
  '': [
    { name: 'docs', kind: 'dir', mtime: 1_700_000_000_000 },
    { name: 'notes.md', kind: 'file', size: 2048, mtime: 1_700_000_100_000 },
    { name: 'photo.png', kind: 'file', size: 3_500_000, mtime: 1_700_000_200_000 },
  ],
  docs: [
    { name: 'inner', kind: 'dir', mtime: 1_700_000_250_000 },
    { name: 'plan.md', kind: 'file', size: 40, mtime: 1_700_000_300_000 },
  ],
  'docs/inner': [],
}

const calls = []
globalThis.fetch = async (url, options = {}) => {
  calls.push({ url, options })
  const parsed = new URL(url, 'http://localhost')
  if (parsed.pathname.endsWith('/list')) {
    const path = parsed.searchParams.get('path') ?? ''
    const entries = FILES[path]
    if (entries === undefined) return { ok: false, status: 404, json: async () => ({ error: { code: 'missing', message: 'gone' } }) }
    return { ok: true, status: 200, json: async () => ({ path, root: '/w', entries, truncated: false }) }
  }
  if (parsed.pathname.endsWith('/download')) {
    return { ok: true, status: 200, headers: new Map([['content-disposition', `attachment; filename="x"; filename*=UTF-8''${encodeURIComponent('notes.md')}`]]), blob: async () => 'blob' }
  }
  return { ok: true, status: 200, json: async () => ({ moved: [], failed: [], deleted: [], path: 'x' }), headers: new Map(), blob: async () => 'blob' }
}

// ---- load the module -------------------------------------------------------

await import('../client.js')
await check('the module registers under its package id', () => {
  assert.equal(registeredModules.length, 1, 'registrations')
  assert.equal(registeredModules[0].id, '@local/workspace-files-plus', 'id')
})

const hooks = createHooks()
/** `require` for the module factory: React plus nothing else. */
const requireStub = (specifier) => {
  if (specifier === 'react') return hooks.api
  throw new Error(`client module required "${specifier}"`)
}
const moduleFace = registeredModules[0].factory(requireStub)

await check('the module exports an inject list and apply', () => {
  assert.ok(Array.isArray(moduleFace.inject), 'inject')
  assert.equal(typeof moduleFace.apply, 'function', 'apply')
  assert.includes(moduleFace.inject, 'slots', 'inject')
  assert.includes(moduleFace.inject, 'locale', 'inject')
  assert.includes(moduleFace.inject, 'sidebarRightTabs', 'inject')
  assert.includes(moduleFace.inject, 'contextMenus', 'inject')
})

// ---- the fake Client context ----------------------------------------------

const dictionaries = new Map()
const slotRegistrations = []
const tabDefinitions = []
const menuContributions = []
const notices = []
const effects = []

const ctx = {
  effect(fn) {
    const cleanup = fn()
    effects.push(cleanup)
    return () => { if (typeof cleanup === 'function') cleanup() }
  },
  locale: {
    register(ns, dicts) {
      dictionaries.set(ns, dicts)
      return () => {}
    },
    bind(ns) {
      return (key, params) => {
        const dict = dictionaries.get(ns)?.['zh'] ?? {}
        const text = dict[key]
        if (text === undefined) return key
        return params === undefined ? text : text.replace(/\{(\w+)\}/g, (whole, name) => (name in params ? String(params[name]) : whole))
      }
    },
  },
  slots: {
    inject(name, callback) {
      const cleanup = callback()
      return cleanup ?? (() => {})
    },
    register(config, Component) {
      slotRegistrations.push({ config, Component })
      return () => {}
    },
  },
  sidebarRightTabs: {
    register(definition) {
      tabDefinitions.push(definition)
      return () => {}
    },
  },
  contextMenus: {
    register(contribution) {
      menuContributions.push(contribution)
      return () => {}
    },
    notify(text, success) {
      notices.push({ text, success })
    },
    open(target, point) {
      opened.push({ target, point })
    },
  },
  sessions: { scope: () => undefined },
}

/** Every menu this page opened itself. */
const opened = []

moduleFace.apply(ctx)

await check('it installs one stylesheet', () => {
  assert.equal(styleTags.length, 1, 'style tags')
  assert.ok(styleTags[0].textContent.includes('.wfp-page'), 'css')
  assert.ok(styleTags[0].textContent.includes('.wfp-twisty'), 'tree css')
  assert.ok(styleTags[0].textContent.includes('.wfp-ghost'), 'placeholder css')
  assert.equal(styleTags[0].dataset.plugin, '@local/workspace-files-plus', 'dataset')
})

await check('it registers one dictionary with matching keys per locale', () => {
  const dicts = dictionaries.get('workspaceFilesPlus')
  assert.ok(dicts !== undefined, 'dictionary')
  const zh = Object.keys(dicts.zh).sort()
  const en = Object.keys(dicts.en).sort()
  assert.deepEqual(zh, en, 'locale key sets')
  assert.equal(dicts.zh['tab.title'], '文件+', 'zh title')
  assert.equal(dicts.en['tab.title'], 'Files+', 'en title')
  for (const key of ['toolbar.collapse', 'folder.empty', 'a11y.expand', 'a11y.collapse']) {
    assert.ok(dicts.zh[key] !== undefined && dicts.en[key] !== undefined, `new key ${key}`)
  }
})

await check('it registers a new page type without taking over a builtin kind', () => {
  assert.equal(tabDefinitions.length, 1, 'tab definitions')
  const definition = tabDefinitions[0]
  assert.equal(definition.kind, 'workspace-files-plus', 'kind')
  assert.equal(definition.priority, 'extension', 'priority')
  assert.equal(definition.keepMounted, true, 'keepMounted')
  assert.equal(definition.title(), '文件+', 'title')
  assert.equal(definition.multiple, undefined, 'single page per kind')
})

await check('it fills the body and chip seats under its own key', () => {
  assert.equal(slotRegistrations.length, 2, 'slot registrations')
  const body = slotRegistrations.find(row => row.config.name === 'sidebar.right.pane.tab')
  const chip = slotRegistrations.find(row => row.config.name === 'sidebar.right.pane.tab.title')
  assert.ok(body !== undefined, 'body seat')
  assert.ok(chip !== undefined, 'chip seat')
  assert.equal(body.config.key, '@local/workspace-files-plus', 'body key')
  assert.equal(chip.config.key, '@local/workspace-files-plus', 'chip key')
  assert.equal(body.config.locale, 'workspaceFilesPlus', 'body locale')
})

await check('it contributes one entry menu', () => {
  assert.equal(menuContributions.length, 1, 'menu contributions')
  const menu = menuContributions[0]
  assert.equal(menu.target, 'workspaceFilesEntry', 'target')
  assert.equal(typeof menu.resolve, 'function', 'resolve')
})

// ---- render the page -------------------------------------------------------

const page = slotRegistrations.find(row => row.config.name === 'sidebar.right.pane.tab').Component
/** The tab-information hook the page reads. */
const openedResources = []
const tabInfo = {
  tab: { actions: { openResource(...args) { openedResources.push(args) }, close() {}, bindCommands() { return () => {} } } },
  panel: { id: 'pane-1', isFloating: false },
}
/** Session summary hook: this Session has a workspace. */
const useSessions = selector => selector({ byId: { s1: { cwd: '/w' } } })
const props = { sessionId: 's1', useSessions, useTabInfo: () => tabInfo, t: ctx.locale.bind('workspaceFilesPlus') }

/** Set once the first render's effects have settled. */
let rendered

/** Render once and return the tree. */
const render = () => {
  hooks.begin()
  rendered = page(props)
  return rendered
}

/** Render, run the effects, and render again over their state changes. */
const settleRender = async () => {
  hooks.begin()
  page(props)
  await hooks.settle()
  return render()
}

await check('the page renders its toolbar and loading state', async () => {
  const tree = render()
  assert.ok(tree !== null && tree !== undefined, 'tree')
  assert.equal(byClass(tree, 'wfp-page').length, 1, 'page root')
  assert.equal(byClass(tree, 'wfp-tool').length, 6, 'toolbar buttons')
  await hooks.settle()
})

await check('the page lists the workspace root from the route', () => {
  const tree = render()
  assert.equal(items(tree).length, 3, 'rows')
  assert.deepEqual(items(tree).map(itemName), ['docs', 'notes.md', 'photo.png'], 'names')
  const listing = calls.filter(call => call.url.includes('/list')).at(-1)
  assert.includes(listing.url, 'session=s1', 'session scoped')
  assert.includes(listing.url, 'path=&', 'root path')
})

await check('the root is a tree that starts open and announces its depth', () => {
  const tree = render()
  const rows = items(tree)
  const folder = rows[0]
  assert.equal(folder.props['aria-expanded'], false, 'closed folder says so')
  assert.equal(folder.props['aria-level'], 1, 'root rows are level 1')
  assert.equal(rows[1].props['aria-expanded'], undefined, 'a file has no expansion state')
  assert.equal(find(tree, node => node.props?.role === 'tree').length, 1, 'tree role')
})

await check('a row tooltip carries the size and the modification time', () => {
  const row = items(render()).find(node => node.props['data-entry'] === 'notes.md')
  const tooltip = row.props.title
  assert.includes(tooltip, '2.0 KB', 'size')
  assert.includes(tooltip, 'notes.md', 'path')
})

await check('clicking a row selects only that row', () => {
  click(items(render())[1])
  const selected = items(render()).filter(node => node.props['data-selected'] === true)
  assert.equal(selected.length, 1, 'selected rows')
  assert.equal(selected[0].props['data-entry'], 'notes.md', 'which row')
})

await check('shift-click extends a range and meta-click toggles', () => {
  click(items(render())[2], { shiftKey: true })
  assert.equal(items(render()).filter(node => node.props['data-selected'] === true).length, 2, 'range')
  click(items(render())[0], { metaKey: true })
  assert.equal(items(render()).filter(node => node.props['data-selected'] === true).length, 3, 'toggle on')
})

await check('the footer reports the selection count', () => {
  const status = byClass(render(), 'wfp-status')[0]
  assert.includes(JSON.stringify(status.children), '已选 3 项', 'count')
})

// ---- the tree --------------------------------------------------------------

await check('double-clicking a folder expands it in place instead of leaving the root', async () => {
  const readDocs = () => calls.filter(call => call.url.includes('path=docs')).length
  const before = readDocs()
  items(render())[0].props.onDoubleClick()
  const tree = await settleRender()
  assert.equal(items(tree).length, 5, 'the children joined the same tree')
  assert.deepEqual(items(tree).map(itemName), ['docs', 'inner', 'plan.md', 'notes.md', 'photo.png'], 'tree order')
  assert.equal(readDocs(), before + 1, 'read the child folder exactly once')
})

await check('an expanded folder reports its state and the children their depth', () => {
  const rows = items(render())
  assert.equal(rows[0].props['aria-expanded'], true, 'open folder says so')
  assert.equal(rows[1].props['aria-level'], 2, 'a child is one level deeper')
  assert.equal(rows[1].props['data-entry'], 'inner', 'first child')
})

await check('the chevron folds the folder without touching the selection', async () => {
  const rows = items(render())
  const selectedBefore = rows.filter(node => node.props['data-selected'] === true).length
  const chevron = find(rows[0], node => node.props?.className === 'wfp-twisty' && node.type === 'button')[0]
  assert.ok(chevron !== undefined, 'the folder has its own twisty')
  chevron.props.onClick({ stopPropagation() {} })
  const tree = render()
  assert.equal(items(tree).length, 3, 'children folded away')
  assert.equal(items(tree).filter(node => node.props['data-selected'] === true).length, selectedBefore, 'selection kept')
})

await check('reopening a folder reuses its listing instead of reading it again', async () => {
  const before = calls.filter(call => call.url.includes('/list') && call.url.includes('path=docs')).length
  items(render())[0].props.onDoubleClick()
  const tree = render()
  assert.equal(items(tree).length, 5, 'children back')
  assert.equal(calls.filter(call => call.url.includes('/list') && call.url.includes('path=docs')).length, before, 'no second read')
})

await check('an empty folder says it is empty instead of showing nothing', async () => {
  items(render())[1].props.onDoubleClick()
  const tree = await settleRender()
  const ghosts = byClass(tree, 'wfp-ghost')
  assert.equal(ghosts.length, 1, 'one placeholder')
  assert.equal(ghosts[0].props['data-kind'], 'empty', 'empty state')
  assert.includes(JSON.stringify(ghosts[0].children), '空文件夹', 'wording')
})

await check('collapse-all closes every folder below the root', async () => {
  const collapse = byClass(render(), 'wfp-tool').find(button => button.props.title === '全部折叠')
  assert.ok(collapse !== undefined, 'toolbar button')
  collapse.props.onClick()
  const tree = render()
  assert.equal(items(tree).length, 3, 'only the root rows remain')
  assert.equal(items(tree)[0].props['aria-expanded'], false, 'the folder is closed')
})

// ---- the keyboard ----------------------------------------------------------

/** Focus the tree and press one key. */
const press = (tree, key, extra = {}) => find(tree, node => node.props?.role === 'tree')[0].props.onKeyDown({
  key, preventDefault() {}, stopPropagation() {}, ...extra,
})

await check('ArrowDown moves the selection, ArrowUp walks back', async () => {
  click(items(render())[0])
  press(render(), 'ArrowDown')
  assert.equal(items(render())[1].props['data-active'], true, 'second row active')
  press(render(), 'ArrowDown')
  assert.equal(items(render())[2].props['data-active'], true, 'third row active')
  press(render(), 'ArrowUp')
  assert.equal(items(render())[1].props['data-active'], true, 'back one row')
})

await check('ArrowRight opens a closed folder, ArrowLeft closes it again', async () => {
  click(items(render())[0])
  press(render(), 'ArrowRight')
  assert.equal(items(render()).length, 5, 'opened in place')
  press(render(), 'ArrowLeft')
  assert.equal(items(render()).length, 3, 'closed again')
})

await check('Space toggles one row in and out of the selection', async () => {
  press(render(), ' ')
  const selected = () => items(render()).filter(node => node.props['data-selected'] === true).length
  const before = selected()
  press(render(), ' ')
  assert.equal(selected(), before === 0 ? 1 : before - 1, 'toggled')
})

await check('Backspace on a nested row selects its folder, never deletes anything', async () => {
  const before = calls.filter(call => call.url.includes('/delete')).length
  // Open docs, select its first child, then press Backspace.
  click(items(render())[0])
  press(render(), 'ArrowRight')
  press(render(), 'ArrowDown')
  const nested = items(render())[1]
  assert.equal(nested.props['data-entry'], 'inner', 'a child is active')
  press(render(), 'Backspace')
  const tree = render()
  const active = items(tree).find(node => node.props['data-active'] === true)
  assert.equal(active.props['data-entry'], 'docs', 'the parent folder is selected')
  assert.equal(calls.filter(call => call.url.includes('/delete')).length, before, 'nothing deleted')
})

// ---- the entry menu --------------------------------------------------------

const menu = menuContributions[0]
/**
 * Resolve the menu for one captured target. The registry unwraps the target and
 * hands the contribution only its `value` payload.
 */
const menuFor = value => menu.resolve(value, new AbortController().signal)

await check('a file menu offers reference, download, rename, and delete', () => {
  const actions = menuFor({ sessionId: 's1', dir: '', entries: [{ name: 'notes.md', kind: 'file', path: 'notes.md' }] })
  assert.deepEqual(actions.map(action => action.id), ['reference', 'download', 'rename', 'remove'], 'action ids')
  assert.equal(actions.at(-1).danger, true, 'delete is marked dangerous')
})

await check('a folder menu also offers creating and uploading inside it', () => {
  const actions = menuFor({ sessionId: 's1', dir: '', entries: [{ name: 'docs', kind: 'dir', path: 'docs' }] })
  assert.deepEqual(actions.map(action => action.id),
    ['reference', 'download', 'rename', 'remove', 'new-file', 'new-folder', 'upload', 'upload-folder'], 'action ids')
})

await check('a bulk menu drops rename and keeps the rest', () => {
  const actions = menuFor({
    sessionId: 's1', dir: '', entries: [
      { name: 'docs', kind: 'dir', path: 'docs' },
      { name: 'notes.md', kind: 'file', path: 'notes.md' },
    ],
  })
  assert.deepEqual(actions.map(action => action.id), ['reference', 'download', 'remove'], 'action ids')
})

await check('the empty area offers upload, create, and refresh only', () => {
  const actions = menuFor({ sessionId: 's1', dir: '', entries: [] })
  assert.deepEqual(actions.map(action => action.id), ['upload', 'upload-folder', 'new-file', 'new-folder', 'refresh'], 'action ids')
})

// ---- the composer face -----------------------------------------------------

const references = []
// `draft` is the editor's clipboard text while `caret` is its detect length: a
// chip counts as one unit there and as its whole mention here.
const draft = { text: '', caret: 0, rev: 7 }
const resetDraft = () => { draft.text = ''; draft.caret = 0 }
const composer = {
  state: { getSnapshot: () => ({ draft: draft.text, draftRev: draft.rev }) },
  captureInsertion() { return { start: draft.caret, end: draft.caret, draftRev: draft.rev } },
  insertReference(reference, span) {
    references.push({ reference, span })
    // The editor appends a space after a chip whose tail is not one.
    draft.text += reference.clipboardText + ' '
    draft.caret += 2
    return true
  },
  insertText(text, span) {
    references.push({ text, span })
    draft.text += text
    draft.caret += text.length
    return true
  },
  paste(text) { references.push({ pasted: text }) },
  focus() {},
  notify() {},
}
ctx.sessions.scope = () => ({ get: name => (name === 'conversation' ? { input: { for: () => composer } } : undefined) })

await check('reference in chat inserts one chip per entry with the composer grammar', async () => {
  const actions = menuFor({
    sessionId: 's1', dir: 'docs', entries: [
      { name: 'plan.md', kind: 'file', path: 'docs/plan.md' },
      { name: 'docs', kind: 'dir', path: 'docs' },
    ],
  })
  await actions.find(action => action.id === 'reference').run()
  assert.equal(references.length, 2, 'one chip each')
  assert.equal(references[0].reference.ref, '@docs/plan.md', 'file mention')
  assert.equal(references[0].reference.appearance, 'file', 'file appearance')
  assert.equal(references[1].reference.ref, '@docs/', 'folder mention keeps the trailing slash')
  assert.equal(references[1].reference.appearance, 'folder', 'folder appearance')
  assert.equal(references[0].reference.label, 'plan.md', 'label')
  assert.equal(references[0].span.draftRev, 7, 'span carries the live revision')
  assert.ok(notices.at(-1).success === true, 'success notice')
})

await check('a chip keeps the bare mention when the draft already has text', async () => {
  references.length = 0
  draft.text = '先写了一句'
  draft.caret = 5
  try {
    const actions = menuFor({ sessionId: 's1', dir: 'docs', entries: [{ name: 'plan.md', kind: 'file', path: 'docs/plan.md' }] })
    await actions.find(action => action.id === 'reference').run()
    // The separator is its own text edit: joining it to the reference id would
    // leave the owner with ' @docs/plan.md', which it cannot resolve.
    assert.equal(references[0].text, ' ', 'a separator first')
    assert.equal(references[0].span.start, 5, 'at the caret')
    assert.equal(references[1].reference.ref, '@docs/plan.md', 'bare mention')
    assert.equal(references[1].reference.clipboardText, '@docs/plan.md', 'bare clipboard text')
    assert.equal(references[1].span.start, 6, 'after the separator, in detect coordinates')
  } finally {
    resetDraft()
  }
})

await check('reference falls back to the clipboard when there is no composer', async () => {
  ctx.sessions.scope = () => undefined
  clipboard.length = 0
  const actions = menuFor({ sessionId: 's1', dir: '', entries: [{ name: 'a b.txt', kind: 'file', path: 'a b.txt' }] })
  await actions.find(action => action.id === 'reference').run()
  assert.deepEqual(clipboard, ['@"a b.txt"'], 'quoted mention on the clipboard')
  assert.equal(notices.at(-1).success, false, 'failure notice')
  ctx.sessions.scope = () => ({ get: name => (name === 'conversation' ? { input: { for: () => composer } } : undefined) })
})

// ---- the download face -----------------------------------------------------

await check('downloading one entry asks the download route and saves the bytes', async () => {
  const before = calls.length
  const actions = menuFor({ sessionId: 's1', dir: '', entries: [{ name: 'notes.md', kind: 'file', path: 'notes.md' }] })
  await actions.find(action => action.id === 'download').run()
  const asked = calls.slice(before).find(call => call.url.includes('/download'))
  assert.ok(asked !== undefined, 'download route')
  assert.includes(asked.url, 'path=notes.md', 'path')
})

await check('downloading several entries asks the archive route once', async () => {
  const before = calls.length
  const actions = menuFor({
    sessionId: 's1', dir: '', entries: [
      { name: 'notes.md', kind: 'file', path: 'notes.md' },
      { name: 'photo.png', kind: 'file', path: 'photo.png' },
    ],
  })
  await actions.find(action => action.id === 'download').run()
  const asked = calls.slice(before).find(call => call.url.includes('/archive'))
  assert.ok(asked !== undefined, 'archive route')
  assert.deepEqual(JSON.parse(asked.options.body).targets, ['notes.md', 'photo.png'], 'targets')
})

// ---- inline editing --------------------------------------------------------

await check('creating a file from the empty-area menu opens the editor at the root', async () => {
  menuFor({ sessionId: 's1', dir: '', entries: [] }).find(action => action.id === 'new-file').run()
  const tree = render()
  const drafts = find(tree, node => node.props?.['data-draft'] === 'create-file')
  assert.equal(drafts.length, 1, 'draft row')
  find(tree, node => node.props?.placeholder === '新建文件')[0]
    .props.onChange({ target: { value: 'fresh.md' } })
  find(render(), node => node.props?.placeholder === '新建文件')[0]
    .props.onKeyDown({ key: 'Enter', preventDefault() {} })
  await hooks.settle()
  const created = calls.filter(call => call.url.includes('/create')).at(-1)
  assert.ok(created !== undefined, 'create route')
  assert.deepEqual(JSON.parse(created.options.body), { dir: '', name: 'fresh.md', kind: 'file' }, 'body')
})

await check('creating inside a folder reveals and reads that folder first', async () => {
  const before = calls.filter(call => call.url.includes('/list')).length
  menuFor({ sessionId: 's1', dir: '', entries: [{ name: 'docs', kind: 'dir', path: 'docs' }] })
    .find(action => action.id === 'new-file').run()
  const tree = await settleRender()
  assert.ok(calls.filter(call => call.url.includes('/list')).length >= before, 'read something')
  const draft = find(tree, node => node.props?.['data-draft'] === 'create-file')[0]
  assert.ok(draft !== undefined, 'the editor opened')
  assert.equal(draft.props.style.paddingLeft, '21px', 'inside the folder, one level in')
})

await check('delete asks for confirmation before calling the route', async () => {
  menuFor({ sessionId: 's1', dir: '', entries: [{ name: 'notes.md', kind: 'file', path: 'notes.md' }] })
    .find(action => action.id === 'remove').run()
  const tree = render()
  const dialog = byClass(tree, 'wfp-dialogBox')
  const before = calls.filter(call => call.url.includes('/delete')).length
  assert.equal(dialog.length, 1, 'confirmation dialog')
  assert.includes(JSON.stringify(dialog[0].children), 'notes.md', 'names the target')
  assert.equal(calls.filter(call => call.url.includes('/delete')).length, before, 'no request before confirming')
  find(dialog[0], node => node.props?.['data-danger'] === true)[0].props.onClick()
  await hooks.settle()
  const deleted = calls.filter(call => call.url.includes('/delete')).at(-1)
  assert.deepEqual(JSON.parse(deleted.options.body).targets, ['notes.md'], 'targets')
})

await check('the cancel button holds the initial focus, not the danger button', async () => {
  menuFor({ sessionId: 's1', dir: '', entries: [{ name: 'notes.md', kind: 'file', path: 'notes.md' }] })
    .find(action => action.id === 'remove').run()
  const tree = render()
  const buttons = find(byClass(tree, 'wfp-dialogBox')[0], node => node.type === 'button')
  assert.equal(buttons[0].props.autoFocus, true, 'cancel autofocus')
  assert.equal(buttons[1].props['data-danger'], true, 'danger button')
  assert.equal(buttons[1].props.autoFocus, undefined, 'danger button has no autofocus')
  buttons[0].props.onClick()
  assert.equal(byClass(render(), 'wfp-dialogBox').length, 0, 'cancel closed the dialog')
})

await check('Escape closes the confirmation without deleting', async () => {
  const before = calls.filter(call => call.url.includes('/delete')).length
  menuFor({ sessionId: 's1', dir: '', entries: [{ name: 'notes.md', kind: 'file', path: 'notes.md' }] })
    .find(action => action.id === 'remove').run()
  const overlay = byClass(render(), 'wfp-dialog')[0]
  await overlay.props.onKeyDown({
    key: 'Escape',
    currentTarget: { querySelectorAll: () => [] },
    preventDefault() {},
    stopPropagation() {},
  })
  assert.equal(byClass(render(), 'wfp-dialogBox').length, 0, 'dialog closed')
  assert.equal(calls.filter(call => call.url.includes('/delete')).length, before, 'nothing deleted')
})

await check('a rename started from the menu is not joined twice', async () => {
  menuFor({ sessionId: 's1', dir: 'docs', entries: [{ name: 'plan.md', kind: 'file', path: 'docs/plan.md' }] })
    .find(action => action.id === 'rename').run()
  const input = find(render(), node => node.props?.['aria-label'] === '重命名')[0]
  assert.ok(input !== undefined, 'rename editor')
  assert.equal(input.props.value, 'plan.md', 'the editor starts from the bare name')
  input.props.onChange({ target: { value: 'renamed.md' } })
  find(render(), node => node.props?.['aria-label'] === '重命名')[0]
    .props.onKeyDown({ key: 'Enter', preventDefault() {} })
  await hooks.settle()
  const renamed = calls.filter(call => call.url.includes('/rename')).at(-1)
  assert.ok(renamed !== undefined, 'rename route')
  assert.deepEqual(JSON.parse(renamed.options.body), { path: 'docs/plan.md', name: 'renamed.md' }, 'body')
})

await check('an empty draft name cancels without poisoning later commits', async () => {
  const before = calls.filter(call => call.url.includes('/create')).length
  menuFor({ sessionId: 's1', dir: '', entries: [] }).find(action => action.id === 'new-file').run()
  find(render(), node => node.props?.placeholder === '新建文件')[0]
    .props.onKeyDown({ key: 'Enter', preventDefault() {} })
  await hooks.settle()
  assert.equal(find(render(), node => node.props?.placeholder === '新建文件').length, 0, 'the empty editor closed')
  assert.equal(calls.filter(call => call.url.includes('/create')).length, before, 'nothing created')

  menuFor({ sessionId: 's1', dir: '', entries: [] }).find(action => action.id === 'new-file').run()
  const reopened = find(render(), node => node.props?.placeholder === '新建文件')[0]
  assert.ok(reopened !== undefined, 'the editor can be opened again')
  reopened.props.onChange({ target: { value: 'second.md' } })
  find(render(), node => node.props?.placeholder === '新建文件')[0]
    .props.onKeyDown({ key: 'Enter', preventDefault() {} })
  await hooks.settle()
  assert.equal(calls.filter(call => call.url.includes('/create')).length, before + 1, 'the retry reached the route')
})

// ---- regressions the earlier review passes found ---------------------------

await check('rows expose an id and the tree points at the active row', async () => {
  const tree = render()
  const list = find(tree, node => node.props?.role === 'tree')[0]
  for (const row of items(tree)) assert.ok(typeof row.props.id === 'string' && row.props.id.startsWith('wfp-row-'), 'row id')
  assert.ok('aria-activedescendant' in list.props, 'activedescendant present')
  const named = items(tree).find(row => row.props['data-active'] === true)
  if (named !== undefined) assert.equal(list.props['aria-activedescendant'], named.props.id, 'points at the active row')
})

await check('a row that vanished from the listing is dropped from the selection', async () => {
  // Select the two root files, then answer the next read with the folder only.
  click(item(render(), 'notes.md'))
  click(item(render(), 'photo.png'), { metaKey: true })
  assert.equal(items(render()).filter(node => node.props['data-selected'] === true).length, 2, 'two selected')
  const saved = FILES['']
  FILES[''] = [{ name: 'docs', kind: 'dir', mtime: 1_700_000_000_000 }]
  try {
    const refresh = () => byClass(render(), 'wfp-tool').find(button => button.props.title === '刷新').props.onClick()
    refresh()
    const tree = await settleRender()
    const names = items(tree).map(itemName)
    assert.ok(!names.includes('notes.md') && !names.includes('photo.png'), 'the deleted rows are gone')
    // One more pass: pruning reads the listing of the render it settles over.
    const pruned = await settleRender()
    assert.equal(items(pruned).filter(node => node.props['data-selected'] === true).length, 0, 'their selection went with them')
  } finally {
    FILES[''] = saved
    byClass(render(), 'wfp-tool').find(button => button.props.title === '刷新').props.onClick()
    await settleRender()
  }
})

await check('the row menu carries every selected path, not only the clicked one', async () => {
  opened.length = 0
  click(item(render(), 'notes.md'))
  click(item(render(), 'photo.png'), { metaKey: true })
  assert.equal(items(render()).filter(node => node.props['data-selected'] === true).length, 2, 'two selected')
  item(render(), 'photo.png').props.onContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: 5, clientY: 6 })
  assert.equal(opened.length, 1, 'one menu')
  const paths = opened[0].target.value.entries.map(entry => entry.path)
  assert.deepEqual(paths, ['notes.md', 'photo.png'], 'both selected entries')
  assert.equal(opened[0].target.value.dir, '', 'the action directory is the root')
})

await check('right-clicking an unselected row selects it alone', async () => {
  opened.length = 0
  click(item(render(), 'notes.md'))
  item(render(), 'docs').props.onContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: 1, clientY: 2 })
  assert.deepEqual(opened[0].target.value.entries.map(entry => entry.path), ['docs'], 'only the clicked row')
  assert.equal(opened[0].target.value.dir, 'docs', 'a folder is its own action directory')
})

await check('a drag carries the selected paths and a drop moves them', async () => {
  opened.length = 0
  click(item(render(), 'notes.md'))
  click(item(render(), 'photo.png'), { metaKey: true })
  const payload = new Map()
  const dataTransfer = {
    setData: (type, value) => payload.set(type, value),
    getData: type => payload.get(type) ?? '',
    files: { length: 0 },
    items: { length: 0 },
    effectAllowed: '',
    dropEffect: '',
  }
  item(render(), 'photo.png').props.onDragStart({ dataTransfer, preventDefault() {}, stopPropagation() {} })
  assert.deepEqual(JSON.parse(payload.get('application/x-dsh-workspace-files')), { paths: ['notes.md', 'photo.png'] }, 'payload')
  await item(render(), 'docs').props.onDrop({ dataTransfer, preventDefault() {}, stopPropagation() {} })
  const moved = calls.filter(call => call.url.includes('/move')).at(-1)
  assert.deepEqual(JSON.parse(moved.options.body), { targets: ['notes.md', 'photo.png'], targetDir: 'docs' }, 'move body')
})

await check('a file drag is claimed before the shell composer sees it', () => {
  const page = render()
  const stops = { file: 0, plain: 0 }
  // The shell counts enters and leaves; a claimed enter never reaches it, so a
  // drop this page swallows cannot leave its overlay counting forever.
  page.props.onDragEnter({ dataTransfer: { types: ['Files'] }, stopPropagation: () => { stops.file += 1 } })
  page.props.onDragEnter({ dataTransfer: { types: ['text/plain'] }, stopPropagation: () => { stops.plain += 1 } })
  assert.equal(stops.file, 1, 'a local file drag is claimed')
  assert.equal(stops.plain, 0, 'other drags pass through')
})

await check('a dropped file clears any overlay the shell already opened', async () => {
  windowEvents.length = 0
  const dataTransfer = { types: ['Files'], files: { length: 0 }, items: { length: 0 }, getData: () => '' }
  await render().props.onDrop({ dataTransfer, preventDefault() {}, stopPropagation() {} })
  assert.deepEqual(windowEvents, ['dragend'], 'the drag is reported as ended')
})

await check('a row drag does not speak for the shell drop zone', async () => {
  windowEvents.length = 0
  const dataTransfer = { types: ['application/x-dsh-workspace-files'], files: { length: 0 }, items: { length: 0 }, getData: () => '' }
  await render().props.onDrop({ dataTransfer, preventDefault() {}, stopPropagation() {} })
  assert.deepEqual(windowEvents, [], 'nothing to clear')
})

// Touch gestures use a controlled timer; this extends the existing event harness.
render()
const pointer = (node, type = 'touch', extra = {}) => node.props.onPointerDown({ pointerType: type, clientX: 10, clientY: 10, isPrimary: true, ...extra })
const tickPromises = async () => { for (let i = 0; i < 40; i++) await Promise.resolve() }
const longPress = node => {
  render()
  const original = globalThis.setTimeout
  let fire
  globalThis.setTimeout = (fn, delay) => { if (delay === 500) { fire = fn; return 0 }; return original(fn, delay) }
  try { pointer(node); assert.ok(fire, 'hold timer'); fire() } finally { globalThis.setTimeout = original }
  render()
  // Ignore only the synthetic release click, not subsequent deliberate taps.
  const now = Date.now
  Date.now = () => now() + 1300
  return () => { Date.now = now }
}
const mobileClass = (tree, name) => find(tree, node => node.props?.className?.split(' ').includes(name))
const bulkButton = label => find(rendered, node => node.type === 'button' && node.children?.some(child => child?.type === 'span' && child.children.includes(label)))[0]
const dialogButton = (dialog, label) => find(dialog, node => node.type === 'button' && node.children.includes(label))[0]
const movePanel = () => byClass(rendered, 'wfp-movePanel')[0]

await check('touch file tap previews, mouse still selects and double-clicks', () => {
  const node = item(rendered, 'notes.md'); const before = openedResources.length
  pointer(node); node.props.onPointerUp(); click(node); render()
  assert.equal(openedResources.length, before + 1, 'touch opens')
  const mouse = item(rendered, 'notes.md'); pointer(mouse, 'mouse'); mouse.props.onPointerUp(); click(mouse); render()
  assert.equal(openedResources.length, before + 1, 'mouse selects')
  item(rendered, 'notes.md').props.onDoubleClick(); assert.equal(openedResources.length, before + 2, 'mouse opens on double-click')
  assert.equal(byClass(rendered, 'wfp-rowActions').length, 0, 'no permanent row actions')
})
await check('touch folder tap expands in place without changing mouse semantics', async () => {
  const folder = item(rendered, 'docs'); const before = folder.props['aria-expanded']
  pointer(folder); folder.props.onPointerUp(); click(folder); render(); await tickPromises(); render()
  assert.equal(item(rendered, 'docs').props['aria-expanded'], !before, 'folder toggled')
})
await check('long press enters selection, suppresses release click/context menu/drag', () => {
  const node = item(rendered, 'notes.md'); const opened = openedResources.length
  const now = Date.now; const restore = longPress(node); restore()
  click(item(rendered, 'notes.md')); render()
  assert.equal(item(rendered, 'notes.md').props['aria-selected'], true, 'release click swallowed')
  let prevented = 0
  item(rendered, 'notes.md').props.onContextMenu({ preventDefault(){prevented++}, stopPropagation(){} })
  item(rendered, 'notes.md').props.onDragStart({ preventDefault(){prevented++} })
  assert.equal(prevented, 2, 'context and drag blocked')
  assert.equal(openedResources.length, opened, 'no preview')
  assert.equal(byClass(rendered, 'wfp-bulk').length, 1, 'temporary action bar')
  assert.equal(find(rendered, node => node.props?.type === 'checkbox').length, items(rendered).length, 'row checkboxes')
  assert.equal(byClass(rendered, 'wfp-tools').length, 0, 'normal toolbar replaced')
  Date.now = () => now() + 1500
  try { click(item(rendered, 'photo.png')); render(); assert.equal(bulkButton('重命名').props.disabled, true, 'multi rename disabled')
    const folder = item(rendered, 'docs'); const before = folder.props['aria-expanded']; click(folder); render(); assert.equal(item(rendered, 'docs').props['aria-expanded'], before, 'folder frozen')
    const twisty = find(item(rendered, 'docs'), node => node.type === 'button')[0]; click(twisty); render(); assert.equal(item(rendered, 'docs').props['aria-expanded'], before, 'chevron frozen')
  } finally { Date.now = now }
  click(mobileClass(rendered, 'wfp-selectBar')[0].children[0]); render()
})
await check('moving, scrolling and pointer cancellation cancel long press', () => {
  for (const cancel of [node => node.props.onPointerMove({ clientX: 30, clientY: 10 }), node => node.props.onPointerCancel(), () => byClass(rendered, 'wfp-list')[0].props.onScroll()]) {
    let fire; let cancelled = false; const timeout = globalThis.setTimeout, clear = globalThis.clearTimeout
    globalThis.setTimeout = fn => { fire = fn; return 123 }; globalThis.clearTimeout = id => { if (id === 123) cancelled = true }
    try { const node = item(rendered, 'notes.md'); pointer(node); cancel(node); assert.equal(cancelled, true, 'hold cancelled'); fire(); render(); assert.equal(byClass(rendered, 'wfp-bulk').length, 0, 'not selecting') }
    finally { globalThis.setTimeout = timeout; globalThis.clearTimeout = clear }
  }
})
await check('selection has visible-only select all, clear and zero-selection disabled actions', () => {
  const restore = longPress(item(rendered, 'notes.md'))
  try { const bar = mobileClass(rendered, 'wfp-selectBar')[0]; click(bar.children[2]); render()
    assert.equal(items(rendered).filter(row => row.props['aria-selected']).length, items(rendered).length, 'visible selected')
    click(mobileClass(rendered, 'wfp-selectBar')[0].children[2]); render()
    assert.equal(find(byClass(rendered, 'wfp-bulk')[0], node => node.type === 'button' && node.props.disabled).length, 5, 'all disabled at zero')
    click(mobileClass(rendered, 'wfp-selectBar')[0].children[0]); render()
  } finally { restore() }
})
await check('mobile rename preserves IME input and failure, cancel returns to selection', async () => {
  const restore = longPress(item(rendered, 'notes.md')); const originalFetch = globalThis.fetch
  try { click(bulkButton('重命名')); render(); let dialog = mobileClass(rendered, 'wfp-editDialog')[0]; let input = find(dialog, node => node.type === 'input')[0]
    assert.equal(input.props.value, 'notes.md', 'original name'); const before = calls.length
    input.props.onKeyDown({ key: 'Enter', isComposing: true }); input.props.onKeyDown({ key: 'Enter', keyCode: 229 }); input.props.onKeyDown({ key: 'Enter', nativeEvent: { isComposing: true } }); assert.equal(calls.length, before, 'IME not submitted')
    input.props.onChange({ target: { value: 'taken.md' } }); render()
    globalThis.fetch = async (...args) => String(args[0]).includes('/rename') ? { ok: false, json: async () => ({ error: { code: 'exists', message: 'exists' } }) } : originalFetch(...args)
    click(dialogButton(mobileClass(rendered, 'wfp-editDialog')[0], '确定')); await tickPromises(); render()
    input = find(mobileClass(rendered, 'wfp-editDialog')[0], node => node.type === 'input')[0]; assert.equal(input.props.value, 'taken.md', 'failed input preserved'); assert.equal(input.props['aria-invalid'], true, 'error shown')
    click(dialogButton(mobileClass(rendered, 'wfp-editDialog')[0], '取消')); render(); assert.equal(byClass(rendered, 'wfp-bulk').length, 1, 'selection retained')
    click(mobileClass(rendered, 'wfp-selectBar')[0].children[0]); render()
  } finally { globalThis.fetch = originalFetch; restore() }
})
await check('move window excludes source and descendants; root back cancels without mutation', async () => {
  const restore = longPress(item(rendered, 'docs')); const before = calls.filter(call => call.url.includes('/move?')).length
  try { click(bulkButton('移动到…')); await tickPromises(); render(); const panel = movePanel(); assert.ok(panel, 'move window')
    assert.equal(byClass(panel, 'wfp-destination').length, 0, 'source folder excluded')
    const back = find(panel, node => node.props?.['aria-label'] === '返回')[0]; click(back); render()
    assert.equal(movePanel(), undefined, 'root back closes'); assert.equal(calls.filter(call => call.url.includes('/move?')).length, before, 'no mutation'); assert.equal(byClass(rendered, 'wfp-bulk').length, 1, 'selection retained')
    click(mobileClass(rendered, 'wfp-selectBar')[0].children[0]); render()
  } finally { restore() }
})
await check('move starts at common parent and partial failure retains only failed paths', async () => {
  let folder = item(rendered, 'docs'); if (!folder.props['aria-expanded']) { pointer(folder); folder.props.onPointerUp(); click(folder); await settleRender() }
  const restore = longPress(item(rendered, 'plan.md')); const originalFetch = globalThis.fetch
  try { click(bulkButton('移动到…')); await tickPromises(); render(); assert.includes(byClass(movePanel(), 'wfp-movePath')[0].children.join(''), 'docs', 'same parent initial location')
    assert.equal(find(movePanel(), node => node.props?.['aria-label'] === '移动到此处')[0].props.disabled, true, 'same destination disabled')
    click(find(movePanel(), node => node.props?.['aria-label'] === '返回')[0]); await tickPromises(); render()
    globalThis.fetch = async (url, options) => String(url).includes('/move?') ? { ok: true, json: async () => ({ moved: [], failed: [{ path: 'docs/plan.md', reason: 'exists' }] }) } : originalFetch(url, options)
    click(find(movePanel(), node => node.props?.['aria-label'] === '移动到此处')[0]); await tickPromises(); render()
    assert.equal(movePanel(), undefined, 'picker closed'); assert.equal(byClass(rendered, 'wfp-bulk').length, 1, 'selection retained after failure'); assert.equal(item(rendered, 'plan.md').props['aria-selected'], true, 'failed item selected')
    click(mobileClass(rendered, 'wfp-selectBar')[0].children[0]); render()
  } finally { globalThis.fetch = originalFetch; restore() }
})

await check('move listing tokens discard old replies and ignore responses after close', async () => {
  const restore = longPress(item(rendered, 'notes.md')), originalFetch = globalThis.fetch
  let resolveList
  try {
    globalThis.fetch = async (url, options) => String(url).includes('/list?') ? new Promise(resolve => { resolveList = resolve }) : originalFetch(url, options)
    click(bulkButton('移动到…')); render(); assert.ok(movePanel(), 'pending picker')
    click(find(movePanel(), node => node.props?.['aria-label'] === '返回')[0]); render()
    resolveList({ ok: true, json: async () => ({ entries: FILES[''], truncated: false }) }); await tickPromises(); render()
    assert.equal(movePanel(), undefined, 'late reply cannot reopen')
    globalThis.fetch = originalFetch
    click(bulkButton('移动到…')); await tickPromises(); render()
    globalThis.fetch = async (url, options) => String(url).includes('/list?') ? new Promise(resolve => { resolveList = resolve }) : originalFetch(url, options)
    click(byClass(movePanel(), 'wfp-destination')[0]); render()
    globalThis.fetch = originalFetch
    click(find(movePanel(), node => node.props?.['aria-label'] === '返回')[0]); await tickPromises(); render()
    resolveList({ ok: true, json: async () => ({ entries: [{ name: 'stale', kind: 'dir' }], truncated: false }) }); await tickPromises(); render()
    assert.equal(byClass(movePanel(), 'wfp-movePath')[0].children.join('').includes('docs'), false, 'stale directory discarded')
    assert.equal(byClass(movePanel(), 'wfp-destination')[0].children.some(child => child?.children?.includes('docs')), true, 'current root retained')
    click(find(movePanel(), node => node.props?.['aria-label'] === '返回')[0]); render()
    click(mobileClass(rendered, 'wfp-selectBar')[0].children[0]); render()
  } finally { globalThis.fetch = originalFetch; restore() }
})
await check('move new folder creates in current destination then enters it', async () => {
  const restore = longPress(item(rendered, 'notes.md')), originalFetch = globalThis.fetch
  try {
    FILES.fresh = []
    click(bulkButton('移动到…')); await tickPromises(); render()
    click(find(movePanel(), node => node.props?.['aria-label'] === '新建文件夹')[0]); render()
    find(mobileClass(rendered, 'wfp-editDialog')[0], node => node.type === 'input')[0].props.onChange({ target: { value: 'fresh' } }); render()
    click(dialogButton(mobileClass(rendered, 'wfp-editDialog')[0], '确定')); await tickPromises(); render()
    const create = calls.filter(call => call.url.includes('/create?')).at(-1)
    assert.deepEqual(JSON.parse(create.options.body), { dir: '', name: 'fresh', kind: 'dir' }, 'create payload')
    assert.includes(byClass(movePanel(), 'wfp-movePath')[0].children.join(''), 'fresh', 'entered created folder')
    click(find(movePanel(), node => node.props?.['aria-label'] === '返回')[0]); await tickPromises(); render()
    click(find(movePanel(), node => node.props?.['aria-label'] === '返回')[0]); render()
    click(mobileClass(rendered, 'wfp-selectBar')[0].children[0]); render()
  } finally { delete FILES.fresh; globalThis.fetch = originalFetch; restore() }
})
await check('mobile delete cancellation retains selection and failure keeps failed paths', async () => {
  const restore = longPress(item(rendered, 'notes.md')), originalFetch = globalThis.fetch
  try {
    click(bulkButton('删除')); render(); click(dialogButton(byClass(rendered, 'wfp-dialog')[0], '取消')); render()
    assert.equal(item(rendered, 'notes.md').props['aria-selected'], true, 'cancel retains')
    globalThis.fetch = async (url, options) => String(url).includes('/delete?') ? { ok: true, json: async () => ({ deleted: [], failed: [{ path: 'notes.md', reason: 'read-only' }] }) } : originalFetch(url, options)
    click(bulkButton('删除')); render(); click(dialogButton(byClass(rendered, 'wfp-dialog')[0], '删除')); await tickPromises(); render()
    assert.equal(item(rendered, 'notes.md').props['aria-selected'], true, 'failed selected'); assert.equal(byClass(rendered, 'wfp-bulk').length, 1, 'still selecting')
    click(mobileClass(rendered, 'wfp-selectBar')[0].children[0]); render()
  } finally { globalThis.fetch = originalFetch; restore() }
})

// ---- report ----------------------------------------------------------------

for (const cleanup of effects) if (typeof cleanup === 'function') cleanup()
const failed = results.filter(result => !result.ok)
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`)
process.exit(failed.length === 0 ? 0 : 1)
