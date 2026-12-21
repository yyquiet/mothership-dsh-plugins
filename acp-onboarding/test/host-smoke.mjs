import { stat } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

const archive = process.argv[2]
const agent = process.argv[3] ?? 'codex'
const profileIds = { codex: 'codex-acp', claude: 'claude-acp', antigravity: 'antigravity-acp' }
const loginHosts = { codex: ['auth.openai.com'], claude: ['claude.ai', 'platform.claude.com'], antigravity: ['accounts.google.com'] }
const profileId = profileIds[agent]
assert(profileId, 'Pass codex, claude or antigravity')
assert(archive, 'Pass the plugin archive path inside the test container')
const install = spawnSync('dsh', ['plugin', '--profile', 'web', 'add', archive], { encoding: 'utf8' })
assert.equal(install.status, 0, 'DSH could not load the plugin archive')
const origin = 'http://127.0.0.1:3081'
const host = spawn('dsh', ['web', '--no-open', '--host', '127.0.0.1', '--port', '3081'], {
  stdio: ['ignore', 'pipe', 'pipe'],
})
let cookie
const state = new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(Error('DSH web did not start')), 45000)
  for (const stream of [host.stdout, host.stderr]) {
    createInterface({ input: stream }).on('line', line => {
      if (!line.startsWith('dsh web: http')) return
      const address = new URL(line.slice(9))
      if (address.searchParams.has('token')) {
        clearTimeout(timeout)
        resolve(address)
      }
    })
  }
  host.once('exit', () => { clearTimeout(timeout); reject(Error('DSH web exited')) })
})

async function rpc(method, args = {}, allowFailure = false) {
  const res = await fetch(origin + '/api/' + method, {
    method: 'POST',
    headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method, payload: { args } }),
    signal: AbortSignal.timeout(20000),
  })
  assert.equal(res.status, 200, method)
  const { result } = await res.json()
  if (!allowFailure) assert(result?.ok, method + ': ' + (result?.error?.code ?? 'no result'))
  return allowFailure ? result : result.value
}

try {
  const address = await state
  assert.equal(address.origin, origin)
  const auth = await fetch(address, { redirect: 'manual' })
  assert.equal(auth.status, 303)
  cookie = auth.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  assert(cookie.startsWith('dsh-auth-'))
  const bundles = await rpc('pluginManager/listBundles')
  assert(bundles.some(bundle => bundle.name === '@mothership/dsh-acp-onboarding'), 'bundle visible in the DSH inventory')
  const page = await fetch(origin, { headers: { Cookie: cookie } })
  assert.equal(page.status, 200)
  assert((await page.text()).includes('@mothership/dsh-acp-onboarding'), 'client bundle is in the web boot graph')
  const remote = 'dshAcp/onboardAgent'
  const { sessionId } = await rpc('session/create', { request: { cwd: '/data/workspace', agentPreset: 'standard' } })
  assert.equal((await rpc(remote, { sessionId, agent: 'devin', action: 'prepare' }, true)).ok, false)
  const loginState = () => rpc('dshAcp/agentLoginState', { sessionId, agent })
  if (process.argv[4] === '--gateway') {
    const { gatewaySmoke } = await import('./gateway-smoke.mjs')
    await gatewaySmoke(agent, sessionId, rpc)
  } else {
    await loginSmoke()
  }
  async function loginSmoke() {
    assert.equal(await loginState(), 'not-installed')
    const { id, phase } = await rpc(remote, { sessionId, agent, action: 'prepare' })
    assert.equal(phase, 'installing')
    const command = (action, attemptId = id) => rpc(remote, { sessionId, agent, id: attemptId, action })
    async function until(wanted, maxMs, attemptId = id) {
      const deadline = Date.now() + maxMs
      while (Date.now() < deadline) {
        const progress = await command('status', attemptId)
        if (progress?.phase === wanted) return progress
        if (progress?.phase === 'failed') throw Error(progress.error)
        await delay(800)
      }
      throw Error('Timed out waiting for ' + wanted)
    }
    const { profile } = await until('prepared', 180000)
    assert.equal(await loginState(), 'signed-out')
    assert.equal(profile.loginState, 'signed-out')
    await rpc('settings/mutate', {
      ns: 'mothership-acp-onboarding',
      ops: [{ op: 'set', path: ['agents', profileId], value: {
        name: agent, command: profile.command, args: profile.args, runtime: agent, catalogId: profileId,
        env: { PATH: profile.path, ...(profile.caFile ? { SSL_CERT_FILE: profile.caFile } : {}) },
      } }],
    })
    const health = await rpc('dshAcp/health', { request: { recheck: true, agentId: profileId } })
    if (agent === 'claude') {
      assert.equal(profile.loginState, 'signed-out', 'Claude CLI status takes precedence over the ACP handshake')
    } else {
      assert.equal(health.providers[0]?.state, 'auth-required', 'Initial real ACP handshake requests authentication')
    }
    await command('login')
    const challenge = await until('authorize', 25000)
    const url = new URL(challenge.url)
    assert(url.protocol === 'https:' && loginHosts[agent].includes(url.hostname))
    assert(agent === 'codex' ? challenge.deviceCode : challenge.acceptsCode)
    assert.equal((await command('cancel')).phase, 'cancelled')
    assert.equal(await loginState(), 'signed-out', 'A saved profile is not a successful sign-in')
    const beforeRetry = await stat(profile.command)
    const started = Date.now()
    const previous = await rpc(remote, { sessionId, agent, action: 'prepare' })
    const retry = await until('prepared', 25000, previous.id)
    assert.equal(retry.profile.command, profile.command)
    const afterRetry = await stat(retry.profile.command)
    assert.equal(afterRetry.ino, beforeRetry.ino)
    assert.equal(afterRetry.mtimeMs, beforeRetry.mtimeMs)
    console.log('Reused original executable in ' + (Date.now() - started) + ' ms')
    console.log('Native DSH verified installation, ACP auth detection, authorization prompt, cancellation, dependency reuse, and the three-Agent allowlist for ' + agent + '.')
  }
} finally {
  host.kill()
}
