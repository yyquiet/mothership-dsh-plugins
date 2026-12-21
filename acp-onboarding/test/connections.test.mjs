import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { canSelectConnection, managedCli, cliLaunchChanged, connectionName, connectionId, matchesConnection, LoginChecks, selectionState, profileEnv, canReuse } from '../src/contract.ts'

test('removed historical connection stays disconnected even with another saved account for the same CLI', () => {
  const id = connectionId('codex', 'gateway-' + '1'.repeat(32))
  const sibling = connectionId('codex', 'account-' + '2'.repeat(32))
  const agents = { [sibling]: {}, [connectionId('codex')]: {} }
  const scope = { status: 'ready', value: { agents } }
  assert.equal(selectionState(undefined, scope), 'none')
  assert.equal(selectionState(id, { status: 'loading' }), 'loading')
  assert.equal(selectionState(id, { status: 'unavailable' }), 'unavailable')
  assert.equal(selectionState(id, scope), 'missing')
  assert.equal(selectionState(sibling, scope), 'selected')
  agents[id] = {}
  assert.equal(selectionState(id, scope), 'selected')
  delete agents[id]
  assert.equal(selectionState(id, scope), 'missing')
})

test('install replaces stale missing CLI checks even when an earlier inspection finishes late', async () => {
  const cache = new LoginChecks()
  const slow = Promise.withResolvers()
  const first = cache.read('claude', () => slow.promise)
  assert.equal(cache.read('claude', () => assert.fail('duplicate inspection')), first)
  cache.remember('claude', 'signed-out')
  slow.resolve('not-installed')
  assert.equal(await first, 'signed-out')
  assert.equal(cache.cached('claude'), 'signed-out')
  assert.equal(await cache.read('claude', () => assert.fail('lost install result')), 'signed-out')
  cache.delete('claude')
  assert.equal(await cache.read('claude', async () => 'signed-in'), 'signed-in')
  cache.remember('claude', 'unknown')
  assert.equal(cache.cached('claude'), undefined)
})

const root = await mkdtemp(join(tmpdir(), 'acp-connections-'))
Object.assign(process.env, { HOME: root, LOCALAPPDATA: root, USERPROFILE: root })
const { createConnection, connectionEnvironment, inspectSaved, PendingApiKeys, removeConnection } = await import('../src/connections.ts')
const { installRoot } = await import('../src/install.ts')
const { AgentOnboarding } = await import('../src/host-onboarding.ts')
const profile = { command: '/bin/test-acp', args: [], path: '/bin', loginState: 'signed-out' }
const input = { mode: 'gateway', model: 'fixture-model', key: 'fixture-only' }
const requests = []
const server = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  requests.push({ url: req.url, headers: req.headers, body: JSON.parse(body) })
  const route = req.url.split('/')[1]
  if (route === 'redirect') return res.writeHead(307, { location: '/stolen' }).end()
  if (route === 'stall') await wait(80)
  if (Number(route)) return res.writeHead(Number(route)).end('fixture-only')
  if (route === 'quota') return res.writeHead(429).end('insufficient_quota')
  if (route === 'model') return res.writeHead(404).end('model_not_found')
  if (route === 'chat') return res.end('{"choices":[]}')
  res.end(JSON.stringify(req.url.endsWith('/responses')
    ? { object: 'response', status: 'completed', output: [{ content: [{ type: 'output_text', text: 'OK' }] }] }
    : { type: 'message', content: [{ type: 'text', text: 'OK' }] }))
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + server.address().port
after(async () => {
  server.close()
  await rm(root, { recursive: true, force: true })
})

function connect(agent, options) {
  return createConnection(agent, profile, AbortSignal.timeout(2000), JSON.stringify({ ...input, base, ...options }))
}

test('a provider is distinct from an account; handshake alone does not imply authentication', () => {
  for (const state of ['not-installed', 'unknown', 'signed-out', undefined]) assert.equal(canReuse(state), false)
  assert(canReuse('signed-in'))
  assert(canReuse('provider'))
  assert(!matchesConnection('codex', 'codex-acp-../../other'))
  assert(!matchesConnection('antigravity', 'antigravity-acp-api-' + '0'.repeat(32)))
})

test('explicit API tests send only synthetic input, validate protocol, and never follow redirects', async () => {
  for (const [route, expected] of [
    ['401', 'invalid-key'], ['403', 'forbidden'], ['429', 'rate-limit'], ['quota', 'quota'],
    ['model', 'model-denied'], ['chat', 'protocol'], ['redirect', 'protocol'], ['503', 'network'],
  ]) {
    assert.equal(await connect('codex', { base: base + '/' + route }), expected)
  }
  assert(!requests.some(r => r.url === '/stolen'))
  const before = requests.length
  for (const invalid of [
    { base: 'http://example.org' }, { base: base + '/chat/completions' }, { base: base + '?key=private' },
    { base: 'https://user@example.org' }, { mode: 'api' }, { key: 'bad\nheader' }, { model: '' }, { bearer: true },
  ]) assert.equal(await connect('codex', invalid), 'invalid-api')
  assert.equal(requests.length, before)
})

test('per-connection credentials are bound to the approved launch and kept out of settings', async () => {
  for (const [agent, bearer] of [['codex', false], ['claude', true], ['claude', false]]) {
    const { profile: saved } = await connect(agent, { bearer })
    const id = connectionId(agent, saved.ref)
    assert(matchesConnection(agent, id))
    const launch = { runtime: agent, command: saved.command, args: [], env: profileEnv(saved) }
    assert(!JSON.stringify([saved, launch]).includes(input.key))
    const file = await stat(join(installRoot, 'connections', saved.ref, 'connection.json'))
    if (process.platform !== 'win32') assert.equal(file.mode & 0o777, 0o600)
    const env = await connectionEnvironment(launch, true)
    const { headers, url, body } = requests.at(-1)
    assert.equal(body.model, input.model)
    if (agent === 'codex') {
      assert.equal(url, '/responses')
      assert.equal(headers.authorization, 'Bearer ' + input.key)
      assert.equal(env.MOTHERSHIP_PROVIDER_KEY, input.key)
      assert.equal(JSON.parse(env.CODEX_CONFIG).model_providers.mothership.base_url, base)
      assert(!env.CODEX_CONFIG.includes(input.key))
    } else {
      assert.equal(url, '/v1/messages')
      assert.equal(bearer ? headers.authorization : headers['x-api-key'], bearer ? 'Bearer ' + input.key : input.key)
      assert.equal(env[bearer ? 'ANTHROPIC_AUTH_TOKEN' : 'ANTHROPIC_API_KEY'], input.key)
      assert.equal(env.ANTHROPIC_BASE_URL, base)
    }
    await assert.rejects(connectionEnvironment({ ...launch, command: 'other' }, true))
    await assert.rejects(connectionEnvironment({ ...launch, env: { ...launch.env, OTHER: 'value' } }, true))
    await assert.rejects(connectionEnvironment(launch, false), /local subprocess/)
    const registry = new Map([[id, launch]])
    const keys = new PendingApiKeys(join(root, 'journal'), () => registry)
    assert.equal(await keys.remove(id, async () => registry.delete(id)), true)
    await assert.rejects(connectionEnvironment(launch, true))
    assert((await stat(join(installRoot, 'connections', saved.ref, 'cli'))).isDirectory())
    await removeConnection(saved.ref)
  }
})

test('official login uses a separate CLI home per account without touching the default', async () => {
  for (const agent of ['codex', 'claude']) {
    const first = await createConnection(agent, profile, new AbortController().signal)
    const second = await createConnection(agent, profile, new AbortController().signal)
    const key = agent === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'
    assert.notEqual(first.env[key], second.env[key])
    const env = await connectionEnvironment({ ...profile, runtime: agent, env: profileEnv(first.profile) }, true)
    assert.equal(env[key], first.env[key])
    assert.deepEqual(await connectionEnvironment({ ...profile, runtime: agent, env: profileEnv(profile) }, false), { PATH: '/bin' })
  }
})

test('preparation, API verification and cancellation are owned by a single session and attempt', async () => {
  const manager = new AgentOnboarding(async () => ({ profile, cli: '/bin/test' }), () => assert.fail('automatic login'))
  try {
    const { id } = manager.execute('a', 'codex', 'prepare')
    await wait(1)
    assert.equal(manager.execute('a', 'codex', 'status', id).phase, 'prepared')
    const second = manager.execute('b', 'codex', 'prepare')
    assert.notEqual(second.id, id)
    await wait(5)
    assert.equal(manager.execute('b', 'codex', 'status', second.id).phase, 'prepared')
    const data = JSON.stringify({ ...input, base: base + '/stall' })
    assert.equal(manager.execute('b', 'codex', 'api', id, data), null)
    assert.equal(manager.execute('a', 'codex', 'api', id, data).phase, 'testing')
    assert.equal(manager.execute('a', 'codex', 'api', id, data), null)
    assert.equal(manager.execute('b', 'codex', 'api', second.id, data), null)
    assert.equal(manager.execute('c', 'codex', 'prepare'), null)
    manager.execute('a', 'codex', 'cancel', id)
    await wait(100)
    assert.deepEqual(manager.execute('a', 'codex', 'status', id), { id, phase: 'cancelled' })
    const agy = manager.execute('a', 'antigravity', 'prepare')
    await wait(1)
    assert.equal(manager.execute('a', 'antigravity', 'api', agy.id, data), null)
  } finally { manager.dispose() }
})

test('a reload can recover the pending profile until the correct settings entry is acknowledged', async () => {
  const manager = new AgentOnboarding(async () => ({ profile, cli: '/bin/test' }))
  let registered
  manager.registered = (agent, ref) => agent === 'codex' && registered === ref
  try {
    const { id } = manager.execute('owner', 'codex', 'prepare')
    await wait(1)
    manager.execute('owner', 'codex', 'api', id, JSON.stringify({ ...input, base }))
    let result
    for (let i = 0; i < 100; i++) {
      result = manager.execute('owner', 'codex', 'status', id)
      if (result.phase !== 'testing') break
      await wait(10)
    }
    assert.equal(result.phase, 'configured')
    assert(!JSON.stringify(result).includes(input.key))
    assert.equal(manager.execute('other', 'codex', 'prepare'), null)
    assert.deepEqual(manager.execute('owner', 'codex', 'prepare'), result)
    registered = result.profile.ref
    manager.acknowledge('codex', registered)
    assert.equal(manager.execute('owner', 'codex', 'cancel', id), null)
    assert.equal(manager.execute('other', 'codex', 'prepare').phase, 'installing')
  } finally { manager.dispose() }
})

test('official API mode pins the vendor origin and never puts a key in a URL', async (t) => {
  const called = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    called.push(url)
    assert.equal(options.redirect, 'manual')
    assert(!options.body.includes(input.key))
    return new Response('', { status: 401 })
  })
  const data = JSON.stringify({ mode: 'api', model: input.model, key: input.key })
  for (const agent of ['codex', 'claude'])
    assert.equal(await createConnection(agent, profile, AbortSignal.timeout(1000), data), 'invalid-key')
  assert.deepEqual(called, ['https://api.openai.com/v1/responses', 'https://api.anthropic.com/v1/messages'])
})

test('streaming relays require real text and protocol completion, ignoring metadata', async t => {
  const fixtures = [
    ['codex', [{ type: 'codex.rate_limits' }, { type: 'response.output_text.delta', delta: 'OK' },
      { type: 'response.completed', response: { status: 'completed' } }], true],
    ['codex', [{ type: 'response.output_text.delta', delta: 'OK' }], false],
    ['codex', [{ type: 'response.completed', response: { status: 'completed', output: [] } }], false],
    ['claude', [{ type: 'content_block_delta', delta: { type: 'text_delta', text: 'OK' } },
      { type: 'message_stop' }], true],
    ['claude', [{ type: 'message_start' }, { type: 'message_stop' }], false],
  ]
  let stream
  t.mock.method(globalThis, 'fetch', async () => new Response(stream, { headers: { 'content-type': 'text/event-stream' } }))
  for (const [agent, events, success] of fixtures) {
    stream = events.map(event => 'event: ' + event.type + '\r\ndata: ' + JSON.stringify(event) + '\r\n\r\n').join('')
    const result = await connect(agent, {})
    if (success) {
      assert(result.profile.ref)
      await removeConnection(result.profile.ref)
    } else assert.equal(result, 'protocol')
  }
})

test('a rejected key can be corrected on the same prepared CLI without a second install or sign-in', async () => {
  let installs = 0
  const manager = new AgentOnboarding(async () => {
    installs++
    return { profile, cli: '/bin/test' }
  }, () => assert.fail('unexpected login'))
  try {
    const { id } = manager.execute('owner', 'codex', 'prepare')
    await wait(1)
    for (const [path, phase] of [['/401', 'prepared'], ['/ok', 'configured']]) {
      const data = JSON.stringify({ ...input, base: base + path })
      assert.equal(manager.execute('owner', 'codex', 'api', id, data).phase, 'testing')
      let view
      for (let i = 0; i < 100; i++) {
        view = manager.execute('owner', 'codex', 'status', id)
        if (view.phase !== 'testing') break
        await wait(10)
      }
      assert.equal(view.phase, phase)
      assert(!JSON.stringify(view).includes(input.key))
      if (phase === 'prepared') {
        assert.equal(view.error, 'invalid-key')
        assert.equal(manager.execute('other', 'codex', 'status', id), null)
      } else await removeConnection(view.profile.ref)
    }
    assert.equal(installs, 1)
  } finally { manager.dispose() }
})

test('legacy connection names distinguish accounts without exposing opaque reference suffixes', () => {
  const ids = ['1', '2'].map(x => connectionId('codex', 'account-' + x.repeat(32)))
  assert.equal(connectionName(ids[0], 'Codex · 官方账号 · 1111', ids), 'Codex · ChatGPT #1')
  assert.equal(connectionName(ids[1], 'Codex · Account · 2222', ids), 'Codex · ChatGPT #2')
  assert.equal(connectionName(ids[0], 'Codex · Personal', ids), 'Codex · Personal')
  assert.equal(connectionName(ids[1], 'Team', ids), 'Team')
})

test('viewing a saved API sends no message, explicit verification is scoped to the exact launch', async () => {
  const { profile: saved } = await connect('codex')
  const launch = { runtime: 'codex', command: saved.command, args: [], env: profileEnv(saved) }
  const before = requests.length
  const metadata = { source: new URL(base).host, model: input.model }
  assert.deepEqual(await inspectSaved(launch, false), { state: 'saved', ...metadata })
  assert.deepEqual(await inspectSaved({ ...launch, command: 'different' }, true), { state: 'missing' })
  assert.equal(requests.length, before)
  assert.deepEqual(await inspectSaved(launch, true), { state: 'verified', ...metadata })
  assert.equal(requests.length, before + 1)
  await removeConnection(saved.ref)
  assert.deepEqual(await inspectSaved(launch, true), { state: 'missing' })
  assert.equal(requests.length, before + 1)
})

test('restart reconciles orphan keys, never another workbench, another Agent or an active reference', async () => {
  const registry = new Map()
  const journal = join(root, 'recover')
  const restart = () => new PendingApiKeys(journal, () => registry)
  const keys = restart()
  const create = async () => {
    const { profile: saved } = await createConnection('codex', profile, AbortSignal.timeout(2000), JSON.stringify({ ...input, base }), keys)
    return { id: connectionId('codex', saved.ref), ref: saved.ref, env: profileEnv(saved),
      file: join(installRoot, 'connections', saved.ref, 'connection.json') }
  }
  const orphan = await create()
  const active = await create()
  registry.set(active.id, active)
  await restart().recover()
  await assert.rejects(stat(orphan.file), { code: 'ENOENT' })
  assert((await stat(active.file)).isFile())
  const never = async () => assert.fail('incorrect unset')
  const other = new PendingApiKeys(join(root, 'elsewhere'), () => registry)
  assert.equal(await other.remove(active.id, never), false)
  registry.set('custom', active)
  assert.equal(await keys.remove(active.id, never), false)
  registry.clear()
  const forged = connectionId('claude', active.ref)
  registry.set(forged, active)
  assert.equal(await keys.remove(forged, never), false)
  registry.clear()
  registry.set(active.id, active)
  await assert.rejects(keys.remove(active.id, async () => { throw Error('revision') }), /revision/)
  await restart().recover()
  assert((await stat(active.file)).isFile())
  await assert.rejects(keys.remove(active.id, async () => {
    registry.delete(active.id)
    throw Error('interrupted')
  }), /interrupted/)
  assert((await stat(active.file)).isFile())
  await restart().recover()
  await restart().recover()
  await assert.rejects(stat(active.file), { code: 'ENOENT' })
})

test('dispose waits for key cleanup and preserves a committed registration even before acknowledgement', async () => {
  for (const registered of [true, false]) {
    const registry = new Map()
    const manager = new AgentOnboarding(async () => ({ profile, cli: '/bin/test' }))
    manager.keys = new PendingApiKeys(join(root, 'dispose'), () => registry)
    const { id } = manager.execute('owner', 'codex', 'prepare')
    await wait(1)
    manager.execute('owner', 'codex', 'api', id, JSON.stringify({ ...input, base }))
    let view
    for (let i = 0; i < 100; i++) {
      view = manager.execute('owner', 'codex', 'status', id)
      if (view.phase !== 'testing') break
      await wait(10)
    }
    assert.equal(view.phase, 'configured')
    const ref = view.profile.ref
    if (registered) registry.set(connectionId('codex', ref), { env: profileEnv(view.profile) })
    await manager.dispose()
    const file = join(installRoot, 'connections', ref, 'connection.json')
    if (registered) assert((await stat(file)).isFile())
    else await assert.rejects(stat(file), { code: 'ENOENT' })
  }
})

test('queued installs serialize across Agents, skip cancelled waiters and release after a failure', async () => {
  const gate = Promise.withResolvers()
  const starts = []
  const manager = new AgentOnboarding(async agent => {
    starts.push(agent)
    if (agent === 'codex') await gate.promise
    return { profile, cli: '/bin/test' }
  })
  manager.execute('first', 'codex', 'prepare')
  const { id } = manager.execute('second', 'claude', 'prepare')
  manager.execute('third', 'antigravity', 'prepare')
  manager.execute('second', 'claude', 'cancel', id)
  await wait(1)
  assert.deepEqual(starts, ['codex'])
  gate.reject(Error('install failed'))
  await wait(1)
  assert.deepEqual(starts, ['codex', 'antigravity'])
  await manager.dispose()
})

test('CLI recheck updates managed paths and leaves custom launch settings alone', () => {
  const old = { catalogId: 'codex-acp', command: '/bin/codex-acp', args: [], env: { PATH: '/bin:/usr/bin', CODEX_PATH: '/bin/codex' } }
  assert(managedCli('codex', old))
  assert(cliLaunchChanged(old, { ...profile, codexPath: '/new/codex' }))
  for (const change of [{ args: ['custom'] }, { loginHint: 'custom' }, { command: '/custom/codex-acp' },
    { env: { ...old.env, OPENAI_API_KEY: 'fixture' } }, { runtime: 'claude' }])
    assert(!managedCli('codex', { ...old, ...change }))
  const id = connectionId('claude', 'account-' + 'a'.repeat(32))
  for (const state of ['unknown', 'signed-out', 'missing', 'provider']) assert(!canSelectConnection('claude', id, state))
  assert(canSelectConnection('claude', id, 'signed-in'))
  assert(canSelectConnection('codex', connectionId('codex'), 'provider'))
})
