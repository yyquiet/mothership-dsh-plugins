import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { AgentOnboarding, loginDetails } from '../src/host-onboarding.ts'
import { UnsupportedHost } from '../src/install.ts'

async function phase(manager, session, agent, id, wanted) {
  for (let count = 0; count < 150; count++) {
    const view = manager.execute(session, agent, 'status', id)
    if (view?.phase === wanted) return view
    await wait(10)
  }
  assert.fail(`Did not reach ${wanted}: ${manager.execute(session, agent, 'status', id)?.phase}`)
}

const isolated = async (_agent, profile) => ({ profile: { ...profile, ref: 'mock' }, env: {} })
const prepared = { cli: '/bin/example', profile: { command: '/bin/example-acp', args: [], path: '/bin' } }

test('only official vendor links survive parsing, with vendor-specific code handling', () => {
  assert.equal(loginDetails('codex', 'https://auth.openai.com.evil.example/codex/device\n1234-ABCDE\n').url, undefined)
  assert.equal(loginDetails('codex', 'https://auth.openai.com/codex/device\n1234-ABCDE\n').deviceCode, '1234-ABCDE')
  assert.equal(loginDetails('claude', 'https://claude.ai/oauth/authorize?state=short\nPaste code here if prompted > ').acceptsCode, true)
  assert.equal(loginDetails('antigravity', 'https://accounts.google.com/o/oauth2/auth\nThen paste the authorization code').acceptsCode, true)
  assert.equal(loginDetails('codex', 'https://auth.openai.com/codex/device\nPaste code here').acceptsCode, false)
})

test('concurrent callers share one install only within the originating session; cancellation fences late completion', async () => {
  let finish
  const agents = []
  const manager = new AgentOnboarding((agent) => {
    agents.push(agent)
    return new Promise(resolve => { finish = resolve })
  })
  const attempt = manager.execute('session-a', 'codex', 'prepare')
  assert.equal(manager.execute('session-a', 'codex', 'prepare').id, attempt.id)
  assert.equal(manager.execute('session-b', 'codex', 'prepare'), null)
  assert.equal(manager.execute('session-b', 'codex', 'status', attempt.id), null)
  assert.deepEqual(agents, ['codex'])
  manager.execute('session-a', 'codex', 'cancel', attempt.id)
  finish(prepared)
  await wait(0)
  assert.equal(manager.execute('session-a', 'codex', 'status', attempt.id).phase, 'cancelled')
  const retry = manager.execute('session-a', 'codex', 'prepare')
  assert.notEqual(retry.id, attempt.id)
  finish(prepared)
  await phase(manager, 'session-a', 'codex', retry.id, 'prepared')
  manager.dispose()
})

test('only the owning attempt can submit a code; raw vendor output never crosses the result boundary', async () => {
  const manager = new AgentOnboarding(async () => prepared, () =>
    spawn(process.execPath, ['-e', `
      console.log('keep-this-private')
      console.log('https://claude.ai/oauth/authorize?state=fixture')
      console.log('Paste code here if prompted >')
      process.stdin.once('data', bytes => process.exit(bytes.toString().trim() === 'fixture-code' ? 0 : 9))
    `]),
    undefined,
    async () => true, isolated,
  )
  try {
    const { id } = manager.execute('owner', 'claude', 'prepare')
    await phase(manager, 'owner', 'claude', id, 'prepared')
    manager.execute('owner', 'claude', 'login', id)
    const challenge = await phase(manager, 'owner', 'claude', id, 'authorize')
    assert.ok(challenge.acceptsCode)
    assert.ok(!JSON.stringify(challenge).includes('keep-this-private'))
    assert.equal(manager.execute('other', 'claude', 'code', id, 'fixture-code'), null)
    assert.equal(manager.execute('owner', 'claude', 'code', id, 'fixture-code\nextra'), null)
    assert.equal(manager.execute('owner', 'claude', 'code', id, 'fixture-code').phase, 'verifying')
    const result = await phase(manager, 'owner', 'claude', id, 'logged-in')
    assert.deepEqual(result, { id, phase: 'logged-in', profile: { ...prepared.profile, ref: 'mock' } })
  } finally {
    manager.dispose()
  }
})

test('expired attempts and unsupported hosts report distinct statuses', async () => {
  const unsupported = new AgentOnboarding(async () => { throw new UnsupportedHost() })
  const left = unsupported.execute('session-a', 'codex', 'prepare')
  const failed = await phase(unsupported, 'session-a', 'codex', left.id, 'failed')
  assert.equal(failed.error, 'unsupported-host')
  unsupported.dispose()

  const frozen = new AgentOnboarding(() => new Promise(() => {}), undefined, 30)
  const right = frozen.execute('session-a', 'antigravity', 'prepare')
  await phase(frozen, 'session-a', 'antigravity', right.id, 'expired')
  frozen.dispose()
})

test('vendor HTTP 403 produces a stable error without exposing login command output', async () => {
  const manager = new AgentOnboarding(async () => prepared, () =>
    spawn(process.execPath, ['-e', 'console.error("device code request failed: 403 Forbidden private-data");process.exitCode=1']),
    undefined, undefined, isolated,
  )
  try {
    const { id } = manager.execute('owner', 'codex', 'prepare')
    await phase(manager, 'owner', 'codex', id, 'prepared')
    manager.execute('owner', 'codex', 'login', id)
    assert.deepEqual(await phase(manager, 'owner', 'codex', id, 'failed'), { id, phase: 'failed', error: 'login-rejected' })
  } finally {
    manager.dispose()
  }
})

test('cancelling a resumed Claude authorization clears the prompt and rejects stale codes', async () => {
  const manager = new AgentOnboarding(async () => prepared, () =>
    spawn(process.execPath, ['-e', `
      console.log('https://claude.ai/oauth/authorize?state=fixture')
      console.log('Paste code here if prompted >')
      process.stdin.resume()
    `]),
    undefined, undefined, isolated,
  )
  try {
    const { id } = manager.execute('owner', 'claude', 'prepare')
    await phase(manager, 'owner', 'claude', id, 'prepared')
    manager.execute('owner', 'claude', 'login', id)
    const prompt = await phase(manager, 'owner', 'claude', id, 'authorize')
    assert.ok(prompt.expiresAt > Date.now())
    assert.equal(manager.execute('owner', 'claude', 'prepare').id, id)
    manager.execute('owner', 'claude', 'cancel', id)
    assert.deepEqual(manager.execute('owner', 'claude', 'status', id), { id, phase: 'cancelled' })
    assert.equal(manager.execute('owner', 'claude', 'code', id, 'stale'), null)
  } finally {
    manager.dispose()
  }
})

test('login checks distinguish absent CLI, signed-out Claude, and the adapter-bundled Codex CLI', {
  skip: process.platform === 'win32',
}, async () => {
  const home = await mkdtemp(join(tmpdir(), 'acp-status-'))
  try {
    const bin = join(home, '.local/bin')
    const bundled = join(home, '.local/share/mothership-acp/codex-acp@2.12.1/node_modules/.bin')
    await mkdir(bin, { recursive: true })
    await mkdir(bundled, { recursive: true })
    const install = new URL('../src/install.ts', import.meta.url).href
    const inspect = agent => execFileSync(process.execPath, ['--input-type=module', '-e',
      `import {inspectLogin} from ${JSON.stringify(install)};console.log(await inspectLogin(${JSON.stringify(agent)}))`],
      { cwd: home, env: { HOME: home, PATH: bin }, encoding: 'utf8' }).trim()
    assert.equal(inspect('claude'), 'not-installed')
    await writeFile(join(bin, 'claude'), `#!/bin/sh
if [ "$3" = "--help" ]; then exit 2; fi
echo '{"loggedIn":false}'
exit 1
`, { mode: 0o700 })
    assert.equal(inspect('claude'), 'signed-out')
    await writeFile(join(bundled, 'codex'), `#!/bin/sh
if [ "$2" = "--help" ]; then echo --device-auth; exit 0; fi
[ "$1 $2" = "login status" ]
`, { mode: 0o700 })
    assert.equal(inspect('codex'), 'signed-in')
    await writeFile(join(bundled, 'codex'), `#!/bin/sh
if [ "$2" = "--help" ]; then echo --device-auth; exit 0; fi
exit 2
`)
    assert.equal(inspect('codex'), 'unknown')
    await mkdir(join(home, '.codex'))
    await writeFile(join(home, '.codex/config.toml'), 'model_provider = "cc-switch"\n[model_providers.cc-switch]\n')
    assert.equal(inspect('codex'), 'provider')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('download progress is session scoped and cannot resurrect cancelled or completed installs', async () => {
  let update, resolve
  const host = new AgentOnboarding((_agent, _signal, report) => new Promise(done => { update = report; resolve = done }))
  const first = host.execute('a', 'antigravity', 'prepare')
  update({ stage: 'download', bytes: 4096, total: 8192 })
  assert.deepEqual(host.execute('a', 'antigravity', 'status', first.id).progress, { stage: 'download', bytes: 4096, total: 8192 })
  assert.equal(host.execute('b', 'antigravity', 'status', first.id), null)
  host.execute('a', 'antigravity', 'cancel', first.id)
  update({ stage: 'verify' })
  resolve(prepared)
  await wait(1)
  assert.deepEqual(host.execute('a', 'antigravity', 'status', first.id), { id: first.id, phase: 'cancelled' })
  const second = host.execute('b', 'antigravity', 'prepare')
  resolve(prepared)
  await phase(host, 'b', 'antigravity', second.id, 'prepared')
  update({ stage: 'check' })
  assert.equal(host.execute('b', 'antigravity', 'status', second.id).progress, undefined)
  host.dispose()
})

test('a CLI exchange failure never marks the session connected or leaks vendor output', async () => {
  for (const [message, error] of [
    ['request timed out', 'login-network'],
    ['invalid_grant', 'login-code'],
    ['unspecified', 'login-exchange'],
  ]) {
    const manager = new AgentOnboarding(async () => prepared, () =>
      spawn(process.execPath, ['-e', `
        console.log('https://accounts.google.com/o/oauth2/auth?state=private')
        console.log('Paste the authorization code')
        process.stdin.once('data', () => { console.error('${message} private-data'); process.exitCode = 1 })
      `]))
    try {
      const { id } = manager.execute('owner', 'antigravity', 'prepare')
      await phase(manager, 'owner', 'antigravity', id, 'prepared')
      manager.execute('owner', 'antigravity', 'login', id)
      await phase(manager, 'owner', 'antigravity', id, 'authorize')
      manager.execute('owner', 'antigravity', 'code', id, 'test-only')
      assert.deepEqual(await phase(manager, 'owner', 'antigravity', id, 'failed'), { id, phase: 'failed', error })
    } finally { manager.dispose() }
  }
})

test('a prepared connection picker expires and cannot start a stale authorization', async () => {
  const manager = new AgentOnboarding(async () => ({
    cli: 'codex', profile: { command: 'codex-acp', args: [], path: '/bin', loginState: 'signed-out' },
  }), () => assert.fail('expired picker must not sign in'), 100)
  try {
    const { id } = manager.execute('session', 'codex', 'prepare')
    const view = await phase(manager, 'session', 'codex', id, 'prepared')
    assert.ok(view.expiresAt > Date.now())
    await phase(manager, 'session', 'codex', id, 'expired')
    assert.equal(manager.execute('session', 'codex', 'login', id), null)
    assert.notEqual(manager.execute('session', 'codex', 'prepare').id, id)
  } finally { manager.dispose() }
})
