import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createConnection, type PendingApiKeys, removeConnection } from './connections.ts'
import { homedir } from 'node:os'
import { AuthCheckFailed, claudeLoggedIn, installAgent, UnsupportedHost, vendorEnvironment } from './install.ts'
import type { OnboardingAction, OnboardingAgent, OnboardingProfile, OnboardingView } from './contract.ts'

const TIMEOUT = 10 * 60_000
const VENDOR_LOGIN: Record<OnboardingAgent, string[]> = {
  codex: ['login', '--device-auth'],
  claude: ['auth', 'login', '--claudeai'],
  antigravity: ['acp', '--login'],
}
const AUTH_ENDPOINTS: Record<OnboardingAgent, readonly string[]> = {
  codex: ['https://auth.openai.com/codex/device'],
  claude: ['https://claude.ai/oauth/authorize', 'https://platform.claude.com/oauth/authorize'],
  antigravity: ['https://accounts.google.com/o/oauth2/auth', 'https://accounts.google.com/o/oauth2/v2/auth'],
}

export function loginDetails(agent: OnboardingAgent, text: string) {
  const plain = text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
  const urls = plain.match(/https:\/\/[^\s<>"'\x00-\x1f]+(?=\s)/g) ?? []
  const url = urls.find((raw) => {
    try {
      const parsed = new URL(raw)
      return !parsed.username && !parsed.password && !parsed.hash
        && AUTH_ENDPOINTS[agent].includes(parsed.origin + parsed.pathname)
    } catch {
      return false
    }
  })
  const deviceCode = agent === 'codex' ? plain.match(/\b[A-Z0-9]{4,6}-[A-Z0-9]{4,6}\b/)?.[0] : undefined
  const acceptsCode = agent !== 'codex' && /paste (?:the )?(?:authorization )?code/i.test(plain)
  return { url, deviceCode, acceptsCode }
}

type Install = typeof installAgent
type Login = (agent: OnboardingAgent, cli: string, profile: OnboardingProfile, env: NodeJS.ProcessEnv) => ChildProcessWithoutNullStreams

function launchVendorLogin(agent: OnboardingAgent, cli: string, profile: OnboardingProfile, env: NodeJS.ProcessEnv) {
  return spawn(cli, VENDOR_LOGIN[agent], {
    cwd: homedir(),
    env: {
      ...env,
      PATH: profile.path,
      ...(profile.caFile === undefined ? {} : { SSL_CERT_FILE: profile.caFile }),
      ...(process.platform === 'win32' ? {} : { BROWSER: '/bin/false' }),
      NO_COLOR: '1',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
}

interface Attempt {
  agent: OnboardingAgent
  session: string
  controller: AbortController
  timer: ReturnType<typeof setTimeout>
  child?: ChildProcessWithoutNullStreams
  cli?: string
  pendingRef?: string
  view: OnboardingView
}

function stop(child: ChildProcessWithoutNullStreams | undefined) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  child.stdin.destroy()
  child.kill()
  const timer = setTimeout(() => child.kill('SIGKILL'), 2000)
  timer.unref()
  child.once('close', () => clearTimeout(timer))
}

export class AgentOnboarding {
  keys?: PendingApiKeys
  private readonly jobs = new Set<Promise<unknown>>()
  private installTail?: Promise<void>

  private track(job: Promise<unknown>) {
    this.jobs.add(job)
    void job.then(() => this.jobs.delete(job), () => this.jobs.delete(job))
  }

  private settle(agent: OnboardingAgent, ref: string) {
    if (this.keys) this.track(this.keys.settle(agent, ref))
  }

  registered?: (agent: OnboardingAgent, ref: string) => boolean
  onLoggedIn?: (agent: OnboardingAgent) => void
  private readonly attempts = new Map<string, Attempt>()

  private readonly install: Install
  private readonly login: Login
  private readonly duration: number
  private readonly connect: typeof createConnection
  private readonly checkClaude: typeof claudeLoggedIn

  constructor(
    install: Install = installAgent,
    login: Login = launchVendorLogin,
    duration = TIMEOUT,
    checkClaude: typeof claudeLoggedIn = claudeLoggedIn,
    connect: typeof createConnection = createConnection,
  ) {
    this.connect = connect
    this.install = install
    this.login = login
    this.duration = duration
    this.checkClaude = checkClaude
  }

  execute(session: string, agent: OnboardingAgent, action: OnboardingAction, id?: string, code?: string) {
    const key = agent + '/' + session
    const attempt = this.attempts.get(key)
    // An idle picker is private to its session, not an exclusive lock on the CLI.
    const busyElsewhere = () => [...this.attempts.values()].some(other =>
      other.agent === agent && other !== attempt && (['installing', 'testing', 'starting-login', 'authorize', 'verifying'].includes(other.view.phase)
        || (other.view.profile?.ref && !this.registered?.(agent, other.view.profile.ref))))
    if (action === 'prepare') {
      const ref = attempt?.view.profile?.ref
      if (attempt && ((ref && !this.registered?.(agent, ref)) ||
          ['installing', 'prepared', 'testing', 'starting-login', 'authorize', 'verifying'].includes(attempt.view.phase)))
        return { ...attempt.view }
      if (busyElsewhere()) return null
      if (attempt) clearTimeout(attempt.timer)
      return this.prepare(session, agent)
    }
    if (!attempt || attempt.view.id !== id) return null
    if ((action === 'login' || action === 'api') && busyElsewhere()) return null
    if (action === 'cancel') {
      const ref = attempt.view.profile?.ref
      if (ref) this.settle(agent, ref)
      this.finish(attempt, 'cancelled')
    }
    if (action === 'login' || action === 'api') {
      if (attempt.view.phase !== 'prepared' || !attempt.view.profile || !attempt.cli) return null
      if (action === 'api' && (!code || agent === 'antigravity')) return null
      const { profile } = attempt.view
      attempt.view = { id: attempt.view.id, phase: action === 'api' ? 'testing' : 'starting-login' }
      this.track(this.authenticate(agent, attempt, attempt.cli, profile, action === 'api' ? code : undefined))
    }
    if (action === 'code') {
      if (attempt.view.phase !== 'authorize' || !attempt.view.acceptsCode || !attempt.child ||
          !code || code.length > 4096 || /[\x00-\x20\x7f]/.test(code)) return null
      attempt.view = { id: attempt.view.id, phase: 'verifying' }
      attempt.child.stdin.end(code + '\n')
    }
    return { ...attempt.view }
  }

  acknowledge(agent: OnboardingAgent, ref: string) {
    for (const [key, attempt] of this.attempts) {
      if (attempt.agent !== agent || attempt.view.profile?.ref !== ref || !this.registered?.(agent, ref)) continue
      clearTimeout(attempt.timer)
      this.attempts.delete(key)
      this.settle(agent, ref)
    }
  }

  async dispose() {
    for (const attempt of this.attempts.values()) {
      const ref = attempt.view.profile?.ref
      if (ref) this.settle(attempt.agent, ref)
      this.finish(attempt, 'cancelled')
      clearTimeout(attempt.timer)
    }
    this.attempts.clear()
    await Promise.allSettled(this.jobs)
  }

  private prepare(session: string, agent: OnboardingAgent): OnboardingView {
    const controller = new AbortController()
    const attempt: Attempt = {
      agent, session, controller,
      timer: setTimeout(() => this.finish(attempt, 'expired'), this.duration),
      view: { id: randomUUID(), phase: 'installing' },
    }
    attempt.timer.unref()
    this.attempts.set(agent + '/' + session, attempt)
    // One shared installation slot per Host, including different Agents.
    // A cancelled waiter skips its work without releasing the preceding job.
    const install = async () => {
      controller.signal.throwIfAborted()
      attempt.timer.refresh()
      return this.install(agent, controller.signal, progress => {
        if (controller.signal.aborted || attempt.view.phase !== 'installing') return
        // Extend the installation deadline only when the installer advances.
        // Polling by itself must never keep a stalled or abandoned attempt alive.
        attempt.timer.refresh()
        attempt.view = { id: attempt.view.id, phase: 'installing', progress }
      })
    }
    const job = this.installTail ? this.installTail.then(install) : install()
    const tail = job.then(() => {}, () => {})
    this.installTail = tail
    void tail.then(() => { if (this.installTail === tail) delete this.installTail })
    this.track(job.then(
      ({ cli, profile }) => {
        if (controller.signal.aborted) return
        attempt.cli = cli
        attempt.timer.refresh()
        attempt.view = { id: attempt.view.id, phase: 'prepared', profile, expiresAt: Date.now() + this.duration }
      },
      (error: unknown) => {
        if (controller.signal.aborted) return
        const kind = error instanceof UnsupportedHost ? 'unsupported-host'
          : error instanceof AuthCheckFailed ? 'auth-check-failed' : 'install-failed'
        this.finish(attempt, 'failed', kind)
      },
    ))
    return { ...attempt.view }
  }

  private async authenticate(agent: OnboardingAgent, attempt: Attempt, cli: string, original: OnboardingProfile, data?: string) {
    let profile = original
    const env = vendorEnvironment()
    if (agent !== 'antigravity') {
      const result = await this.connect(agent, original, attempt.controller.signal, data, this.keys).catch(() => 'storage' as const)
      if (attempt.controller.signal.aborted) {
        if (typeof result !== 'string') await removeConnection(result.profile.ref)
        return
      }
      if (typeof result === 'string') {
        if (data !== undefined && result !== 'storage') {
          // Keep the CLI and session lock. Retrying only tests the edited form.
          attempt.timer.refresh()
          attempt.view = { id: attempt.view.id, phase: 'prepared', profile: original, error: result, expiresAt: Date.now() + this.duration }
        } else this.finish(attempt, 'failed', result)
        return
      }
      profile = result.profile
      Object.assign(env, result.env)
      if (data !== undefined) {
        this.ready(agent, attempt, 'configured', profile)
        return
      }
      attempt.pendingRef = result.profile.ref
    }
    clearTimeout(attempt.timer)
    const expiresAt = Date.now() + this.duration
    attempt.timer = setTimeout(() => this.finish(attempt, 'expired'), this.duration)
    attempt.timer.unref()
    attempt.view = { id: attempt.view.id, phase: 'starting-login' }
    let child: ChildProcessWithoutNullStreams
    try {
      child = this.login(agent, cli, profile, env)
    } catch {
      this.finish(attempt, 'failed', 'login-failed')
      return
    }
    attempt.child = child
    // The process output may contain credentials. Extract only allowlisted values, never relay or log the raw text.
    let url: string | undefined, deviceCode: string | undefined, acceptsCode = false
    let rejected = false, network = false, invalidCode = false
    for (const stream of [child.stdout, child.stderr]) {
      let buffer = ''
      stream.setEncoding('utf8').on('data', (chunk: string) => {
        buffer = (buffer + chunk).slice(-16_384)
        rejected ||= /\b403\s+forbidden\b|\b(?:http|status(?: code)?)\s*[:=]?\s*403\b/i.test(buffer)
        network ||= /\b(?:ETIMEDOUT|ECONNRESET|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|timed out|timeout|deadline exceeded|no such host|network is unreachable|connection refused|TLS handshake failed)\b/i.test(buffer)
        invalidCode ||= /\b(?:invalid_grant|expired_token|invalid authorization code|authorization code expired)\b/i.test(buffer)
        if (attempt.view.phase !== 'starting-login') return
        const details = loginDetails(agent, buffer)
        url ??= details.url
        deviceCode ??= details.deviceCode
        acceptsCode ||= details.acceptsCode
        if (url && (acceptsCode || deviceCode)) {
          attempt.view = {
            id: attempt.view.id,
            phase: 'authorize',
            expiresAt,
            url,
            ...(deviceCode ? { deviceCode } : {}),
            ...(acceptsCode ? { acceptsCode: true } : {}),
          }
        }
      })
      stream.on('error', () => {})
    }
    child.stdin.on('error', () => {})
    child.once('error', () => {
      if (!attempt.controller.signal.aborted) this.finish(attempt, 'failed', 'login-failed')
    })
    child.once('close', (code) => {
      if (attempt.controller.signal.aborted) return
      if (code !== 0) {
        const reason = rejected ? 'login-rejected' : invalidCode ? 'login-code' : network ? 'login-network'
          : attempt.view.phase === 'verifying' ? 'login-exchange' : 'login-failed'
        this.finish(attempt, 'failed', reason)
        return
      }
      if (agent !== 'claude') {
        this.onLoggedIn?.(agent)
        this.ready(agent, attempt, 'logged-in', profile)
        return
      }
      attempt.view = { id: attempt.view.id, phase: 'verifying' }
      void this.confirmClaude(agent, attempt, cli, profile, env)
    })
  }

  private async confirmClaude(agent: OnboardingAgent, attempt: Attempt, cli: string, profile: OnboardingProfile, env: NodeJS.ProcessEnv) {
    try {
      const loggedIn = await this.checkClaude(cli, profile, attempt.controller.signal, env)
      if (!attempt.controller.signal.aborted)
        loggedIn ? this.ready(agent, attempt, 'logged-in', profile) : this.finish(attempt, 'failed', 'login-failed')
    } catch {
      if (!attempt.controller.signal.aborted) this.finish(attempt, 'failed', 'auth-check-failed')
    }
  }

  // Retain the result over reloads until the settings write is visible.
  // An abandoned result must not leave a private key on disk indefinitely.
  private ready(agent: OnboardingAgent, attempt: Attempt, phase: 'configured' | 'logged-in', profile: OnboardingProfile) {
    this.finish(attempt, phase, undefined, profile)
    const ref = profile.ref
    attempt.timer = setTimeout(() => {
      if (ref) this.settle(agent, ref)
      this.finish(attempt, 'expired')
    }, this.duration)
    attempt.timer.unref()
  }

  private finish(attempt: Attempt, phase: OnboardingView['phase'], error?: OnboardingView['error'], profile?: OnboardingProfile) {
    clearTimeout(attempt.timer)
    attempt.controller.abort()
    stop(attempt.child)
    if (attempt.pendingRef && phase !== 'logged-in') this.track(removeConnection(attempt.pendingRef))
    delete attempt.pendingRef
    delete attempt.child
    delete attempt.cli
    const key = attempt.agent + '/' + attempt.session
    if (phase === 'expired' || phase === 'cancelled' || phase === 'failed') {
      attempt.timer = setTimeout(() => {
        if (this.attempts.get(key) === attempt) this.attempts.delete(key)
      }, this.duration)
      attempt.timer.unref()
    }
    attempt.view = { id: attempt.view.id, phase, ...(profile ? { profile } : {}), ...(error ? { error } : {}) }
  }
}
