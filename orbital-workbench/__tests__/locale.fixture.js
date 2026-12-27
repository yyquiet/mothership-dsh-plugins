import React, { createElement as h } from 'react'
import ReactDOM from 'react-dom'
import { createRoot } from 'react-dom/client'
import { zh, en } from '../src/locale'

function check(condition, message) {
  if (!condition) throw new Error(message)
}
async function until(test, message) {
  for (let i = 0; i < 100; i++) {
    if (test()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error(message)
}
function store(value) {
  const listeners = new Set()
  return {
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    getSnapshot: () => value,
    set(next) { value = next; for (const fn of listeners) fn() },
  }
}

// Supply DSH services and slot anchors only. The shipped client renders all plugin UI.
const resources = [1, 2, 3, 4].map(i => ({
  name: 'Agent ' + i, description: 'Description ' + i, kind: 'agent', current: true, access: 'direct',
  versionId: '12345678-0000-4000-8000-123456789ab' + i,
}))
const presets = resources.map(({ name, versionId }) => ({ id: 'enterprise-' + versionId, name }))
const list = store({ byId: { current: { blank: true, projectionValues: {} } } })
const language = store({ active: 'zh' })
const logo = store(null)
const views = new Map()
const cleanup = []
const calls = []
let catalogReads = 0, rosterReads = 0, finishSelection
let messages, changeMode, mode = 'light'
const catalog = items => Response.json({ requestId: 'trace', data: { resources: items, leaseMs: 30000 } })
let readCatalog = () => catalog(resources)
window.fetch = async (url, options) => {
  check(url === '/api/v1/workbench/resources/catalog' && options.credentials === 'same-origin', 'unexpected request')
  catalogReads++
  return readCatalog(options.signal)
}
const ctx = {
  locale: {
    ...language,
    register(namespace, locales) {
      check(namespace === 'mothership.orbital', 'unexpected locale namespace')
      messages = locales
      return () => { messages = undefined }
    },
    bind: () => (key, values) => messages[language.getSnapshot().active][key].replace(/\{(\w+)\}/g, (_, k) => values[k]),
  },
  effect(fn) { cleanup.push(fn()) },
  on(event, fn) { if (event === 'theme/change') changeMode = fn },
  inject: (_, fn) => fn(ctx),
  theme: {
    getTheme: () => ({ active: { id: mode } }),
    setTheme(next) { mode = next; changeMode() },
  },
  connection: { generation: store({ id: 'generation' }) },
  sidebarRight: { mounted: store('current') },
  sessions: { list },
  remote: { agentPresets: {
    async list() { rosterReads++; return { ok: true, value: { presets } } },
    async select(session, id) {
      calls.push([session, id])
      await new Promise(resolve => { finishSelection = resolve })
      list.set({ byId: { [session]: { blank: true, projectionValues: { agentPreset: id } } } })
      return { ok: true, value: id }
    },
  } },
  modelDirectories: { directoryFor: () => ({ store: store({ groups: [{ id: 'provider', models: [{ id: 'model', name: 'Model A' }] }] }) }) },
  slots: {
    inject: (_, fn) => fn(),
    register({ name, inject }, view) {
      views.set(name, { view, inject })
      cleanup.push(() => views.delete(name))
    },
  },
}
const root = createRoot(document.querySelector('#root'))
const turn = { turn: 5, data: new Map([['turn-tail', { tokenUsage: { routes: [{ provider: 'provider', model: 'model' }] } }]]) }
const useStore = source => select => select(React.useSyncExternalStore(source.subscribe, source.getSnapshot))
// The appearance plugin, not the Orbital client, owns these two outlets.
function NativeMark({ slot }) {
  const src = React.useSyncExternalStore(logo.subscribe, logo.getSnapshot)
  return h('span', { 'data-slot': slot }, src ? h('img', { src, alt: '', width: 34, height: 34 }) : h('svg'))
}

function composer(hero) {
  const heading = h('div', null,
    h('span', null, h(NativeMark, { slot: 'conversation.hero.brand.mark' })),
    h('span', { id: 'native-title' }, 'Native title'))
  return h('div', { 'data-chain-overlay-fallback': 'conversation.composer' },
    h('div', null, hero && h('div', null, h('div', null, heading)), h('textarea')))
}

function render(hero) {
  const tail = views.get('conversation.chat.turnTail')
  const { orbitalModels } = tail.inject('current').hooks
  const view = name => views.get(name).view
  ReactDOM.flushSync(() => root.render(h('div', { 'data-slot': 'root' },
    h('div', { 'data-slot': 'sidebar' },
      h('div', { 'data-window-drag': '' }, h(NativeMark, { slot: 'sidebar.brand.mark' })),
      h(view('sidebar.footer.action'), { wide: true })),
    h('div', { 'data-slot': 'main.conversation' },
      h('div', { 'data-phase': hero ? 'hero' : 'active' },
        h('div', { 'data-slot': 'conversation.header' }, h('header', null, !hero && h(view('conversation.session.header.utilities')))),
        h('div', { 'data-content-phase': hero ? 'hero' : 'active' },
          h(view('conversation.hero.frame'), { hero }, composer(hero)),
          !hero && h('div', { 'data-chat-turn': 5, 'data-chat-flow-kind': 'turn-process' }, h('button', null, 'Process')),
          !hero && h('div', { 'data-chat-turn': 5, 'data-chat-flow-kind': 'turn-tail' },
            h(tail.view, { turn, sessionId: 'current', useSessions: useStore(list), useOrbitalModels: useStore(orbitalModels) })),
        ),
      ),
    ),
  )))
}

const find = selector => document.querySelector(selector)
const html = document.documentElement
const identity = { name: 'Ada', device: 'Cloud' }
const orbital = { ...identity, themeKey: 'orbital-theme', visualTheme: {
  themeApiVersion: 1, scene: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
} }
const forest = { ...identity, brand: { name: 'Forest' } }
const other = { ...identity, themeKey: 'other', visualTheme: { themeApiVersion: 1 } }
function present(detail) {
  ReactDOM.flushSync(() => window.dispatchEvent(new CustomEvent('mothership:presentation', { detail })))
}
function setLanguage(active) {
  html.lang = active
  ReactDOM.flushSync(() => language.set({ active }))
}

async function checkLogo(tools, checkPaint) {
  const link = tools.querySelector('a')
  const png = orbital.visualTheme.scene
  const brand = { name: 'Company', logo: png }
  const hero = find('[data-slot="conversation.hero.brand.mark"]')
  const remote = { name: 'Untrusted', logo: 'https://example.invalid/logo.png' }
  present({ brand: remote })
  check(!link.querySelector('img') && !find('img[src^="https:"]'), 'event supplied a remote logo')
  // Publish separately to cover both orders of the host and plugin listeners.
  present({ ...identity, brand, visualTheme: null })
  ReactDOM.flushSync(() => logo.set(png))
  await until(() => link.querySelector('img')?.getAttribute('src') === png, 'missing deployed logo on console link')
  if (checkPaint) await link.querySelector('img').decode()
  const native = hero?.querySelector('img')
  for (const detail of [{ brand }, { ...orbital, brand }, { ...forest, brand }, { brand: remote }]) {
    present(detail)
    check(link.querySelector('img')?.getAttribute('src') === png && !link.querySelector('svg'), 'host logo replaced')
    if (!checkPaint) continue
    check(link.querySelector('img').getClientRects().length, 'console logo hidden on narrow screen')
    if (hero) {
      check(native.isConnected && native.getClientRects().length, 'native hero logo hidden or replaced')
      check(!find('#native-title').getClientRects().length, 'duplicate hero heading')
    }
  }
  const replacement = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGNQOGHw/6wOAAoyAxEYsvcWAAAAAElFTkSuQmCC'
  ReactDOM.flushSync(() => logo.set(replacement))
  await until(() => link.querySelector('img')?.getAttribute('src') === replacement, 'ignored in-place logo change')
  ReactDOM.flushSync(() => logo.set(null))
  present(forest)
  await until(() => link.querySelector('svg') && !link.querySelector('img'), 'stale deployed logo')
  if (hero && checkPaint) check(!hero.getClientRects().length, 'duplicate default hero mark')
}

function visibility(hidden) {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' })
  document.dispatchEvent(new Event('visibilitychange'))
}

async function checkTargetRevocation() {
  const before = calls.length
  const stale = Promise.withResolvers()
  let signal
  readCatalog = current => { signal = current; return stale.promise }
  find('.orb-label button').click()
  const target = find('dialog').querySelectorAll('.orb-card')[3]
  ReactDOM.flushSync(() => target.click())
  check(signal && target.disabled, 'missing in-flight selection check')
  readCatalog = () => catalog(resources.slice(1))
  window.dispatchEvent(new Event('focus'))
  await until(() => !find('.orb-fleet').textContent.includes('Agent 1'), 'missing unrelated revocation')
  check(!signal.aborted && target.isConnected && target.disabled, 'unrelated change cancelled the target check')
  readCatalog = () => catalog(resources.slice(1, 3))
  window.dispatchEvent(new Event('focus'))
  await until(() => !target.isConnected, 'target was not removed by the newer catalog')
  check(signal.aborted && !find('dialog').open, 'target check survived revocation')
  check(find('.orb-grid .orb-card')?.disabled === false, 'target cancellation left other Agents disabled')
  stale.resolve(catalog(resources))
  await new Promise(resolve => setTimeout(resolve, 0))
  check(calls.length === before, 'stale response selected a revoked target')
}

async function checkSelectionDenial(status) {
  const before = calls.length
  const older = Promise.withResolvers()
  const retry = Promise.withResolvers()
  let signal, clearedAtRetry
  readCatalog = current => { signal = current; return older.promise }
  window.dispatchEvent(new Event('focus'))
  find('.orb-label button').click()
  const picker = find('dialog')
  const target = picker.querySelector('.orb-card')
  const denied = target.dataset.agentId
  readCatalog = () => new Response(null, { status })
  ReactDOM.flushSync(() => target.click())
  readCatalog = () => {
    clearedAtRetry = !picker.open && !find('.orb-card')
    return retry.promise
  }
  await until(() => clearedAtRetry !== undefined, 'missing fresh read after selection denial')
  check(clearedAtRetry && signal.aborted, status + ' left stale cards or an older catalog active')
  older.resolve(catalog(resources))
  await new Promise(resolve => setTimeout(resolve, 0))
  check(!picker.open && !find('.orb-card') && calls.length === before, 'older response restored denied access')
  retry.resolve(catalog(resources.filter((_, index) => presets[index].id !== denied)))
  await until(() => find('.orb-grid .orb-card')?.disabled === false, 'fresh catalog did not restore valid grants')
  check(!find('[data-agent-id="' + denied + '"]') && !find('dialog').open && calls.length === before, 'denied selection was replayed')
}

async function checkVisibility(picker, fourth) {
  const redacted = () => {
    check(find('dialog') === picker && picker.open, 'tab switch unmounted or closed the picker')
    check(!find('.orb-card') && !find('.orb-fleet').textContent.includes('Description'), 'stale Agent data during recheck')
  }
  fourth.focus()
  visibility(true)
  redacted()
  present(orbital)
  const obsolete = Promise.withResolvers()
  readCatalog = () => obsolete.promise
  visibility(false)
  visibility(true)
  const delayed = Promise.withResolvers()
  readCatalog = () => delayed.promise
  visibility(false)
  present(forest)
  obsolete.resolve(catalog(resources))
  await new Promise(resolve => setTimeout(resolve, 0))
  redacted()
  for (const active of ['en', 'zh']) {
    setLanguage(active)
    check(picker.querySelector('[role="status"]').textContent === (active === 'en' ? en : zh).checking, 'stale recheck message')
  }
  delayed.resolve(catalog([...resources].reverse()))
  await until(() => picker.querySelector('.orb-card'), 'revalidated cards never appeared')
  const restored = picker.querySelector('.orb-card')
  check(document.activeElement === restored && restored.textContent.includes('Agent 4') &&
    restored.getAttribute('aria-pressed') === 'true', 'focus or selection followed the old position instead of the Agent')
  const dismissed = Promise.withResolvers()
  readCatalog = () => dismissed.promise
  visibility(true)
  visibility(false)
  picker.querySelector('[aria-label]').click()
  const input = find('textarea')
  input.focus()
  dismissed.resolve(catalog(resources))
  await until(() => find('.orb-grid .orb-card'), 'catalog did not recover after dismissal')
  check(!picker.open && document.activeElement === input, 'late response reopened picker or stole focus')
  find('.orb-label button').click()
  picker.querySelectorAll('.orb-card')[3].focus()
  visibility(true)
  redacted()
  readCatalog = () => catalog(resources.slice(0, 3))
  visibility(false)
  await until(() => !picker.open && find('.orb-card'), 'picker stayed open after the focused grant was revoked')
  check(!find('.orb-fleet').textContent.includes('Agent 4'), 'revoked card retained')
  find('.orb-label button').click()
  const staleSelection = Promise.withResolvers()
  readCatalog = () => staleSelection.promise
  const first = picker.querySelector('.orb-card')
  first.focus()
  ReactDOM.flushSync(() => first.click())
  check(first.disabled, 'selection preflight did not start')
  visibility(true)
  redacted()
  readCatalog = () => new Response(null, { status: 403 })
  visibility(false)
  await until(() => !picker.open && !find('.orb-card'), 'denied catalog did not close the dialog')
  staleSelection.resolve(catalog(resources))
  await new Promise(resolve => setTimeout(resolve, 0))
  check(calls.length === 1 && !find('.orb-card'), 'stale authorization completed a selection after denial')
  delete document.hidden
  delete document.visibilityState
}

window.__ModuleLoader__ = {
  load({ factory }) {
    const client = factory(id => ({ react: React, 'react-dom': ReactDOM })[id])
    if (location.pathname !== '/standalone') window.__MOTHERSHIP_WORKBENCH__ = { consoleUrl: location.origin }
    client.apply(ctx)
    render(true)
  },
}

window.exerciseStandalone = async () => {
  const input = find('textarea')
  check(input && find('.orb-window') && html.hasAttribute('data-orbital'), 'missing standalone UI')
  check(getComputedStyle(html).getPropertyValue('--orb-deck').includes('data:image/webp;base64,'), 'missing standalone artwork')
  present(orbital)
  window.dispatchEvent(new Event('focus'))
  check(find('.orb-welcome span').textContent === zh.hello, 'unmanaged identity used')
  check(!find('.orb-berth, .orb-tools a, .orb-fleet') && !catalogReads && !rosterReads, 'enterprise services used without handoff')
  ReactDOM.flushSync(() => find('.orb-tools [aria-pressed]').click())
  check(!find('.orb-window') && input === find('textarea'), 'standalone toggle replaced composer')
  render(false)
  check(find('header .orb-tools button') && !find('.orb-tools a'), 'wrong standalone header')
  root.unmount()
  for (const dispose of cleanup.reverse()) dispose()
  check(!html.hasAttribute('data-orbital') && !find('style[data-plugin="mothership.orbital"]'), 'standalone styles leaked')
  return 'passed'
}

// Chromium's actual blur / visibility / focus ordering is separate from
// the deterministic delayed and denied responses in checkVisibility.
window.prepareTabSwitch = () => {
  present(orbital)
  find('.orb-label button').click()
  const picker = find('dialog')
  picker.querySelectorAll('.orb-card')[3].focus()
  const channel = new BroadcastChannel('fixture-theme')
  channel.onmessage = () => {
    present(forest)
    channel.postMessage(document.hidden && picker.open && picker.isConnected && !find('.orb-card'))
    channel.close()
  }
  window.checkTabReturn = async () => {
    await until(() => picker.querySelector('.orb-card'), 'missing Agent after tab switch')
    check(html.hasAttribute('data-orbital') && picker.open && picker === find('dialog'), 'lost dialog after console change')
    check(document.activeElement === picker.querySelectorAll('.orb-card')[3], 'lost fourth Agent on tab return')
    check(catalogReads > 1 && !calls.length, 'tab switch skipped revalidation or selected an Agent')
    return 'passed'
  }
}

window.exercise = async ({ checkPaint = false } = {}) => {
  const input = find('textarea')
  const welcome = find('.orb-welcome span')
  const tools = find('.orb-tools')
  const berth = find('.orb-berth')
  const style = find('style[data-plugin="mothership.orbital"]')
  check(style && welcome?.textContent === zh.hello && tools && berth, 'missing UI before first presentation')
  await until(() => find('.orb-grid .orb-card'), 'missing cards before first presentation')
  check(document.querySelectorAll('.orb-grid .orb-card').length === 3, 'expected three shortcuts')
  input.value = 'draft'
  input.focus()
  input.setSelectionRange(1, 4)
  const scene = getComputedStyle(html).getPropertyValue('--orb-deck')
  check(html.hasAttribute('data-orbital') && scene.includes('data:image/webp;base64,'), 'no built-in panorama before presentation')
  if (checkPaint) {
    const pad = getComputedStyle(html).getPropertyValue('--orb-pad').trim()
    check(pad === (innerWidth <= 720 ? '16px' : innerWidth <= 1150 ? '22px' : '32px'), 'wrong responsive gutter')
    const image = new Image()
    image.src = scene.match(/data:image\/webp;base64,[A-Za-z0-9+/=]+/)[0]
    await image.decode()
    check(image.naturalWidth === 1920 && getComputedStyle(find('.orb-window')).backgroundImage.includes(image.src), 'panorama did not render')
    document.body.style.setProperty('--dsw-alias-bg-base', '#f8f9f5')
    document.body.style.backgroundColor = 'var(--dsw-alias-bg-base)'
    check(getComputedStyle(document.body).backgroundColor === 'rgb(238, 242, 247)', 'native canvas did not adopt Orbital')
  }
  present(orbital)
  check(document.activeElement === input && input.selectionStart === 1 && input.selectionEnd === 4, 'lost composer focus or selection')
  const toggle = tools.querySelector('[aria-pressed]')
  ReactDOM.flushSync(() => toggle.click())
  find('.orb-label button').click()
  const picker = find('dialog')
  const fourth = picker.querySelectorAll('.orb-card')[3]
  fourth.focus()
  const stable = () => {
    check(find('textarea') === input && input.value === 'draft', 'composer remounted or draft lost')
    check(find('.orb-tools') === tools && find('.orb-berth') === berth && find('.orb-welcome span') === welcome, 'toolbar, return link or greeting remounted')
    check(find('dialog') === picker && picker.open && fourth.isConnected, 'open picker or card remounted')
    check(toggle.getAttribute('aria-pressed') === 'false' && !find('.orb-window'), 'scene preference lost')
    check(style.isConnected && tools.querySelector('a').origin === location.origin, 'plugin style or console origin changed')
  }
  const wrongVersion = { ...orbital, visualTheme: { ...orbital.visualTheme, themeApiVersion: 2 } }
  const remote = { ...other, visualTheme: { themeApiVersion: 1, scene: 'https://example.invalid/scene.png' } }
  for (const detail of [forest, other, { brand: {} }, null, wrongVersion, remote, orbital]) {
    present(detail)
    stable()
    const palette = getComputedStyle(html)
    check(html.hasAttribute('data-orbital') && palette.getPropertyValue('--orb-deck') === scene, 'presentation replaced the built-in scene')
    check(palette.getPropertyValue('--ms-orbit-dot').trim() === '#ffa464', 'lost Orbital palette')
    check(palette.getPropertyValue('--orb-agent').includes('data:image/webp;base64,'), 'missing Agent artwork')
    check(!!palette.getPropertyValue('--orb-mark'), 'missing mark color')
    check(welcome.textContent === (detail?.name ? zh.welcome.replace('{name}', 'Ada') : zh.hello), 'incorrect native greeting')
    check(document.activeElement === fourth, 'lost picker focus')
    if (checkPaint && detail === forest) {
      check(getComputedStyle(welcome).color === 'rgb(23, 35, 58)', 'missing Orbital ink')
      check(getComputedStyle(fourth).backgroundColor === 'rgb(255, 255, 255)', 'missing Orbital surface')
      check(getComputedStyle(tools).color === 'rgb(241, 247, 255)', 'missing Orbital toolbar foreground')
      check(tools.querySelector('a').getClientRects().length && toggle.getClientRects().length, 'hero control hidden')
    }
  }
  if (checkPaint) {
    html.style.colorScheme = 'dark'
    check(getComputedStyle(document.body).backgroundColor === 'rgb(9, 17, 30)', 'wrong dark canvas')
    check(getComputedStyle(welcome).color === 'rgb(237, 243, 252)', 'wrong dark greeting')
    check(getComputedStyle(fourth).backgroundColor === 'rgb(16, 28, 44)', 'wrong dark card')
    html.style.colorScheme = 'light'
  }
  setLanguage('en')
  stable()
  check(welcome.textContent === en.welcome.replace('{name}', 'Ada') && find('.orb-label button').textContent === en.more, 'English not applied')
  check(picker.querySelector('[aria-label]').getAttribute('aria-label') === en.close, 'dialog not translated')
  check(catalogReads === 1 && rosterReads === 1, 'presentation reloaded the inventory')
  fourth.click()
  await until(() => finishSelection, 'selection did not recheck the catalog')
  present(forest)
  stable()
  check(fourth.disabled && calls.length === 1 && calls[0][0] === 'current' && calls[0][1] === presets[3].id, 'lost pending selection')
  finishSelection()
  await until(() => !picker.open && fourth.getAttribute('aria-pressed') === 'true', 'lost confirmed selection')
  find('.orb-label button').click()
  present(orbital)
  present(forest)
  setLanguage('zh')
  stable()
  check(fourth.getAttribute('aria-pressed') === 'true' && catalogReads === 2 && rosterReads === 2, 'selection reset or extra request')
  await checkVisibility(picker, fourth)
  check(find('textarea') === input && input.value === 'draft' && calls.length === 1, 'tab change lost draft or replayed selection')
  readCatalog = () => catalog(resources)
  window.dispatchEvent(new Event('focus'))
  await until(() => find('.orb-card'), 'missing grants after fresh focus')
  await checkTargetRevocation()
  for (const status of [401, 403]) await checkSelectionDenial(status)
  await checkLogo(tools, checkPaint)
  const catalogBeforeSession = catalogReads
  render(false)
  await until(() => find('.orb-reply strong')?.textContent === presets[3].name, 'missing turn byline')
  const reply = find('.orb-reply')
  const sessionTools = find('header .orb-tools')
  check(reply.querySelector('small').textContent === 'Model A' && sessionTools, 'missing session controls or recorded model')
  await checkLogo(sessionTools, checkPaint)
  const reads = rosterReads
  for (const detail of [forest, other, null, orbital]) {
    present(detail)
    check(find('.orb-reply') === reply && find('header .orb-tools') === sessionTools, 'session UI remounted')
    check(find('textarea') === input && input.value === 'draft' && find('.orb-berth') === berth, 'lost session state')
    check(reply.querySelector('strong').textContent === presets[3].name && reply.querySelector('small').textContent === 'Model A', 'session or model changed')
    if (checkPaint) check(sessionTools.querySelector('a').getClientRects().length, 'session return link hidden')
  }
  ReactDOM.flushSync(() => sessionTools.querySelector('button').click())
  setLanguage('en')
  check(mode === 'dark' && sessionTools.querySelector('button').title === en.light && sessionTools.querySelector('a').title === en.home, 'native mode or language change failed')
  check(calls.length === 1 && catalogReads === catalogBeforeSession && rosterReads === reads, 'presentation replayed a request')
  root.unmount()
  for (const dispose of cleanup.reverse()) dispose()
  present(orbital)
  check(!style.isConnected && !html.hasAttribute('data-orbital') && !getComputedStyle(html).getPropertyValue('--orb-deck') && !views.size && !messages, 'plugin did not release effects on disable')
  if (checkPaint) {
    check(getComputedStyle(document.body).backgroundColor === 'rgb(248, 249, 245)', 'native canvas not restored')
    check(getComputedStyle(html).getPropertyValue('--ms-ink').trim() === '#143d2e', 'host palette not restored')
  }
  return 'passed'
}
