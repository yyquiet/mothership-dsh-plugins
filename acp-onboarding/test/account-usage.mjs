// Run against the compiled, patched adapter inside scripts/build.mjs.
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import test, { after } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = await mkdtemp(join(tmpdir(), 'acp-usage-'))
Object.assign(process.env, { HOME: root, USERPROFILE: root, LOCALAPPDATA: root })
after(() => rm(root, { recursive: true, force: true }))
const { AccountUsageService } = await import('./lib/remote/account/service.js')

function fixture({ stallFirst = false, agy = false, plan = 'plus', platform = 'linux' } = {}) {
  const profiles = new Map([['x', {
    name: 'Example', command: agy ? 'agy' : 'codex-acp', args: agy ? ['acp'] : [], env: { SSL_CERT_FILE: '/roots' },
  }]])
  const calls = []
  const seam = {
    localExecution: true,
    spawnTerminal() { calls.push('terminal'); throw new Error('unexpected terminal') },
    spawn({ argv, env }) {
      const stdin = new PassThrough()
      const stdout = new PassThrough()
      calls.push({ argv, env })
      if (stallFirst && calls.length === 1) {
        // The first app-server never answers initialize.
      } else if (agy) {
        stdout.end(JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: {
          groups: [{ name: 'Gemini Models', buckets: [
            { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.71, reset_time: '2030-01-01T00:00:00Z' },
            { id: 'bad', remaining_fraction: 2 },
          ] }],
        } }, response: 'private-data' }))
      } else {
        stdin.on('data', data => {
          const { method, id } = JSON.parse(data)
          calls.push(method)
          if (!id) return
          const result = method === 'account/rateLimits/read'
            ? { rateLimits: { planType: plan, primary: { usedPercent: 40 } } }
            : method === 'account/read' ? { account: null, requiresOpenaiAuth: true } : {}
          stdout.write(JSON.stringify({ id, result }) + '\n')
        })
      }
      return { stdin, stdout, done: Promise.resolve({ exitCode: 0 }), waitForExit: async () => true }
    },
  }
  return { service: new AccountUsageService({ ok: true, seam }, () => profiles, platform), calls, profiles }
}

test('prefetch and popover share one Codex limits request, with bounded stale results and forced refresh', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  const { service, calls } = fixture()
  const read = (force = false) => service.read('x', force)
  const [initial, concurrent] = await Promise.all([read(), read()])
  assert.equal(initial.plan, 'plus')
  assert.equal(initial.windows[0].remainingPercent, 60)
  assert.deepEqual(concurrent, initial)
  t.mock.timers.tick(59_999)
  assert.deepEqual(await read(), initial)
  t.mock.timers.tick(1)
  assert.deepEqual(await read(), { ...initial, stale: true })
  assert.deepEqual(calls.slice(1), ['initialize', 'initialized', 'account/rateLimits/read'])
  assert.equal((await read(true)).stale, undefined)
  t.mock.timers.tick(300_000)
  assert.equal((await read()).stale, undefined)
  assert.equal(calls.filter(x => x === 'initialize').length, 3)
  await service.close()
})

test('no plan falls back to account status, and sign-in failures are not cached', async () => {
  const { service, calls } = fixture({ plan: null })
  for (let i = 0; i < 2; i++) assert.equal((await service.read('x', false)).status, 'signin-required')
  assert.equal(calls.filter(x => x === 'account/read').length, 2)
  await service.close()
})

test('login and profile changes invalidate both cached and in-flight account reads', async () => {
  const { service, calls, profiles } = fixture()
  const first = service.read('x', false)
  service.invalidate('x')
  assert.notEqual((await first).status, 'ready')
  assert.equal((await service.read('x', false)).status, 'ready')
  profiles.get('x').env.CODEX_HOME = '/other'
  await service.read('x', false)
  service.invalidate('x')
  await service.read('x', false)
  assert.equal(calls.filter(x => x === 'initialize').length, 4)
  await service.close()
})

test('Linux agy uses read-only JSON usage with the profile CA and only exposes validated quota fields', async () => {
  const { service, calls } = fixture({ agy: true })
  const result = await service.read('x', false)
  assert.deepEqual(calls, [{ argv: ['agy', 'usage', '--json'], env: { SSL_CERT_FILE: '/roots', BROWSER: '/bin/false' } }])
  assert.equal(result.status, 'ready')
  assert.equal(result.windows.length, 1)
  assert.equal(result.windows[0].remainingPercent, 71)
  assert.equal(result.windows[0].minutes, 10080)
  assert.equal(result.windows[0].resetsAt, Date.UTC(2030, 0, 1))
  assert.ok(!JSON.stringify(result).includes('private-data'))
  await service.close()
})

test('Windows quota reads use the selected native executable or ACP JS entry', async () => {
  const codex = fixture({ platform: 'win32' })
  const agy = fixture({ agy: true, platform: 'win32' })
  const node = 'C:\\Node\\node.exe'
  const adapter = 'C:\\Local AppData\\node_modules\\@agentclientprotocol\\codex-acp\\dist\\index.js'
  const binary = 'C:\\Local AppData\\agy.exe'
  Object.assign(codex.profiles.get('x'), { command: node, args: [adapter] })
  Object.assign(agy.profiles.get('x'), { command: binary })
  assert.equal((await codex.service.read('x', false)).status, 'ready')
  assert.deepEqual(codex.calls[0].argv, [node, adapter, 'cli', 'app-server'])
  assert.equal((await agy.service.read('x', false)).status, 'ready')
  assert.deepEqual(agy.calls[0], { argv: [binary, 'usage', '--json'], env: { SSL_CERT_FILE: '/roots' } })
  await Promise.all([codex.service.close(), agy.service.close()])
})

test('only a stalled Codex read retries, and only within its Host deadline', async t => {
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  const first = new AbortController()
  t.mock.method(AbortSignal, 'timeout', ms => ms === 3500 ? first.signal : timeout(ms))
  const { service, calls } = fixture({ stallFirst: true })
  const pending = service.read('x', false)
  first.abort()
  assert.equal((await pending).status, 'ready')
  assert.equal(calls.filter(x => x.argv).length, 2)
  await service.close()
})

test('an automatic Antigravity read never launches a private terminal on macOS', async () => {
  const { service, calls } = fixture({ agy: true, platform: 'darwin' })
  assert.equal((await service.read('x', false)).status, 'available')
  assert.equal(calls.length, 0)
  await service.close()
})

test('a private gateway must not show the terminal account plan or usage links', async () => {
  const { accountUsageProvider, accountUsageLinks } = await import('./lib/contract/account-usage.js')
  const env = { MOTHERSHIP_ACP_CONNECTION: 'gateway-' + '0'.repeat(32) }
  assert.equal(accountUsageProvider('codex-acp', { command: 'codex-acp', args: [], env, runtime: 'codex' }), undefined)
  assert.deepEqual(accountUsageLinks('claude-acp', { command: 'claude-agent-acp', args: [], env, runtime: 'claude' }), [])
})

test('private Codex quota uses its own CLI home and never falls back to the default', async () => {
  const { createConnection, removeConnection } = await import('./lib/onboarding/connections.js')
  const { profileEnv, connectionId, CONNECTION_REF } = await import('./lib/onboarding/contract.js')
  const { service, calls, profiles } = fixture()
  const { profile, env } = await createConnection('codex', {
    command: 'codex-acp', args: [], path: '/bin',
  }, new AbortController().signal)
  const id = connectionId('codex', profile.ref)
  const config = { name: 'Account', runtime: 'codex', command: profile.command, args: [], env: profileEnv(profile) }
  try {
    profiles.set(id, config)
    assert.equal((await service.read(id, true)).status, 'ready')
    assert.equal(calls[0].env.CODEX_HOME, env.CODEX_HOME)
    const n = calls.length
    for (const ref of [undefined, 'gateway-' + '1'.repeat(32), 'account-' + '2'.repeat(32)]) {
      profiles.set(id, { ...config, env: ref ? { [CONNECTION_REF]: ref } : {} })
      assert.equal((await service.read(id, true)).status, 'unsupported')
    }
    profiles.set(id, { ...config, env: { ...config.env, PATH: '/other' } })
    assert.notEqual((await service.read(id, true)).status, 'ready')
    assert.equal(calls.length, n)
  } finally {
    await service.close()
    await removeConnection(profile.ref)
  }
})
