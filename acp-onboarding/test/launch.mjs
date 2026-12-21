// Exercise the actual patched adapter and executable plan, without vendor calls.
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = await mkdtemp(join(tmpdir(), 'acp-launch-'))
Object.assign(process.env, { HOME: root, USERPROFILE: root, LOCALAPPDATA: root })
after(() => rm(root, { recursive: true, force: true }))
const { installRoot } = await import('./lib/onboarding/install.js')
const { profileEnv } = await import('./lib/onboarding/contract.js')
const { prepareAgentLaunch } = await import('./lib/host/composition/agent-launch.js')
const { acpLaunchFingerprint, acpLaunchFingerprintsCompatible: compatible } =
  await import('./lib/domain/session/launch-fingerprint.js')

test('a private key reaches only the adapter spawn plan, never the Host tool subprocess', async () => {
  for (const [agent, bearer, key] of [['codex', false, 'MOTHERSHIP_PROVIDER_KEY'],
    ['claude', false, 'ANTHROPIC_API_KEY'], ['claude', true, 'ANTHROPIC_AUTH_TOKEN']]) {
    const ref = 'gateway-' + (bearer ? '1' : agent === 'codex' ? '2' : '3').repeat(32)
    const profile = { ref, command: '/test', args: [], path: '/bin' }
    const config = { runtime: agent, command: profile.command, args: [], env: profileEnv(profile) }
    const api = { mode: 'gateway', model: 'fixture', key: 'fixture-only', base: 'https://example.org', bearer }
    const dir = join(installRoot, 'connections', ref)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'connection.json'), JSON.stringify({ agent, profile, api }))
    await assert.rejects(prepareAgentLaunch(agent, config, false), /local subprocess/)
    const launch = await prepareAgentLaunch(agent, config, true)
    assert.equal(launch.spawnPlan.env[key], api.key)
    assert.deepEqual(launch.env, { PATH: profile.path })
    const child = execFileSync(process.execPath, ['-p', 'JSON.stringify(process.env)'], { env: launch.env, encoding: 'utf8' })
    assert(!child.includes(api.key))
  }
})

test('non-local onboarding rejects prepare, status and authentication before Host access', async () => {
  const { AcpRemoteService } = await import('./lib/remote/service.js')
  const target = Object.create(AcpRemoteService.prototype)
  Object.defineProperties(target, {
    ctx: { value: { invocation: { peer: { principal: { kind: 'owner' } } }, get: () => ({ decide: () => ({ kind: 'allow' }) }) } },
    onboarding: { value: { execute: () => assert.fail('Host accessed') } },
    sessionActionAllowed: { value: () => true },
  })
  const before = await readdir(root)
  for (const action of ['prepare', 'login', 'api', 'status'])
    await assert.rejects(target.onboardAgent('session-id', 'codex', action), /local subprocess/)
  assert.deepEqual(await readdir(root), before)
})

test('resume resolves the same state directory but blocks a changed target, arguments, or account', async () => {
  const a = join(root, 'first')
  const b = join(root, 'second')
  const alias = join(root, 'alias')
  await mkdir(a)
  await mkdir(b)
  await symlink(a, alias, 'junction')
  for (const explicit of [true, false]) {
    const fingerprint = (path, account = 'account1', args = []) => acpLaunchFingerprint({
      profileId: 'codex-acp', env: { CODEX_HOME: path },
      config: { runtime: 'codex', command: '/test', args, env: { account, ...(explicit && { CODEX_HOME: path }) } },
    })
    const saved = JSON.parse(JSON.stringify(fingerprint(alias)))
    assert(!JSON.stringify(saved).includes(root))
    assert(compatible(saved, fingerprint(a)))
    assert(compatible(saved, fingerprint(a + '/')))
    assert(!compatible(saved, fingerprint(b)))
    assert(!compatible(saved, fingerprint(a, 'account2')))
    assert(!compatible(saved, fingerprint(a, 'account1', ['--other'])))
    const old = structuredClone(saved)
    for (const field of old.nativeStateEnv) delete field.resolvedHash16
    assert(compatible(old, fingerprint(alias)))
    assert(!compatible(old, fingerprint(b)))
    await rm(alias)
    await symlink(b, alias, 'junction')
    assert(!compatible(saved, fingerprint(alias)))
    await rm(alias)
    await symlink(a, alias, 'junction')
    assert(!compatible(fingerprint(a + '/missing'), fingerprint(a + '/MISSING')))
  }
})

test('late session publication still requires the current open step and logged message IDs', async () => {
  const { admitCurrentStep } = await import('./lib/domain/session/current-step-admission.js')
  const { awaitLiveSession } = await import('./lib/onboarding/runtime-guards.js')
  const current = { role: 'user', id: 'new', source: { kind: 'user' } }
  const old = { ...current, id: 'old' }
  const request = { messages: [old, current] }
  const step = { turn: 2, step: 1, startSeq: 12, messageIds: ['new'] }
  const live = await awaitLiveSession(() => ({ facts: { openSteps: [step] } }))
  assert.deepEqual(admitCurrentStep(request, live), [current])
  assert.throws(() => admitCurrentStep({ messages: [old] }, live), { code: 'ACP_NO_CURRENT_INPUT' })
  live.facts.openSteps.pop()
  assert.throws(() => admitCurrentStep(request, live), { code: 'ACP_NO_OPEN_STEP' })
  assert.throws(() => admitCurrentStep(request, undefined), { code: 'ACP_SESSION_UNAVAILABLE' })
})
