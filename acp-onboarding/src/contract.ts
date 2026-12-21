export type LoginState = 'not-installed' | 'signed-out' | 'signed-in' | 'provider' | 'unknown'

export type OnboardingAgent = 'codex' | 'claude' | 'antigravity'

export const ONBOARDING_AGENTS: Readonly<Record<OnboardingAgent, string>> = {
  codex: 'Codex',
  claude: 'Claude Code',
  antigravity: 'Antigravity',
}

export const ONBOARDING_CATALOG_IDS: Readonly<Record<OnboardingAgent, string>> = {
  codex: 'codex-acp',
  claude: 'claude-acp',
  antigravity: 'antigravity-acp',
}

export function isOnboardingCatalogId(value: string): boolean {
  return Object.values(ONBOARDING_CATALOG_IDS).includes(value)
}

export function isOnboardingAgent(value: string): value is OnboardingAgent {
  return Object.hasOwn(ONBOARDING_AGENTS, value)
}

export interface OnboardingProfile {
  command: string
  args: string[]
  path: string
  caFile?: string
  codexPath?: string
  claudePath?: string
  ref?: string
  source?: string
  model?: string
  loginState?: LoginState
}

/** Each picker shares in-flight reads only within one session. A completed
 * installation supersedes any earlier inspection, including a slow one. */
export class LoginChecks {
  private records = new Map<OnboardingAgent, { read: Promise<LoginState>; until: number; state?: LoginState }>()

  delete(agent: OnboardingAgent) {
    this.records.delete(agent)
  }

  remember(agent: OnboardingAgent, state: LoginState) {
    this.records.set(agent, { state, read: Promise.resolve(state), until: state === 'unknown' ? 0 : Date.now() + 10000 })
  }

  cached(agent: OnboardingAgent) {
    const record = this.records.get(agent)
    return record && record.until > Date.now() ? record.state : undefined
  }

  read(agent: OnboardingAgent, inspect: () => Promise<LoginState>) {
    const previous = this.records.get(agent)
    if (previous && previous.until > Date.now()) return previous.read
    const read: Promise<LoginState> = inspect().catch(() => 'unknown' as const).then(state => {
      const current = this.records.get(agent)
      if (current?.read !== read) return current?.read ?? 'unknown'
      this.remember(agent, state)
      return state
    })
    this.records.set(agent, { read, until: Infinity })
    return read
  }
}

export interface InstallProgress {
  stage: 'adapter' | 'cli' | 'download' | 'verify' | 'check'
  bytes?: number
  total?: number
}

export interface OnboardingView {
  progress?: InstallProgress
  id: string
  phase: 'installing' | 'prepared' | 'testing' | 'configured' | 'starting-login' | 'authorize' | 'verifying' | 'logged-in' | 'failed' | 'cancelled' | 'expired'
  profile?: OnboardingProfile
  url?: string
  expiresAt?: number
  deviceCode?: string
  acceptsCode?: boolean
  error?: ApiFailure | 'unsupported-host' | 'install-failed' | 'login-failed' | 'login-rejected' | 'login-network' | 'login-code' | 'login-exchange' | 'auth-check-failed'
}

export type OnboardingAction = 'prepare' | 'api' | 'status' | 'login' | 'code' | 'cancel'

export type ApiFailure = 'invalid-api' | 'invalid-key' | 'forbidden' | 'rate-limit' | 'quota' |
  'model-denied' | 'protocol' | 'network' | 'timeout' | 'storage'

export interface ApiInput {
  mode: 'api' | 'gateway'
  key: string
  model: string
  base?: string
  bearer?: boolean
}

export const CONNECTION_REF = 'MOTHERSHIP_ACP_CONNECTION'
export function connectionId(agent: OnboardingAgent, ref?: string) {
  return ONBOARDING_CATALOG_IDS[agent] + (ref ? '-' + ref : '')
}

export function validReference(ref: string) {
  return /^(api|gateway|account)-[a-f0-9]{32}$/.test(ref)
}

export function matchesConnection(agent: OnboardingAgent, id: string) {
  const base = connectionId(agent)
  return id === base || (agent !== 'antigravity' && id.startsWith(base + '-') && validReference(id.slice(base.length + 1)))
}

/** A historical selection can outlive its account. Never match a sibling profile by Agent name. */
export function selectionState(id: string | undefined, scope: {
  status: 'loading' | 'ready' | 'unavailable'
  value?: { agents: Record<string, unknown> } | undefined
}) {
  if (!id) return 'none'
  if (scope.status !== 'ready') return scope.status
  if (!scope.value) return 'unavailable'
  return Object.hasOwn(scope.value.agents, id) ? 'selected' : 'missing'
}

export function canReuse(state?: LoginState) {
  return state === 'signed-in' || state === 'provider'
}

export function profileEnv(profile: OnboardingProfile): Record<string, string> {
  return {
    PATH: profile.path,
    ...(profile.caFile ? { SSL_CERT_FILE: profile.caFile } : {}),
    ...(profile.codexPath ? { CODEX_PATH: profile.codexPath } : {}),
    ...(profile.claudePath ? { CLAUDE_CODE_EXECUTABLE: profile.claudePath } : {}),
    ...(profile.ref ? { [CONNECTION_REF]: profile.ref } : {}),
    ...(!profile.ref && profile.loginState === 'provider' ? { MOTHERSHIP_CLI_PROVIDER: 'custom' } : {}),
  }
}

export type InvalidField = 'address' | 'path' | 'model' | 'key'

// Shared by the form and the Host. Never infer another origin from a pasted
// endpoint or silently send a key after stripping a user-supplied URL suffix.
export function invalidField({ mode, base, model, key }: ApiInput): InvalidField | undefined {
  if (mode === 'gateway') {
    try {
      if (typeof base !== 'string' || base.length > 1024 || /[?#\\\s]/.test(base)) return 'address'
      const url = new URL(base)
      const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
      if (url.username || url.password || !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) return 'address'
      if (/\/(?:responses|chat\/completions|messages)\/*$/i.test(url.pathname)) return 'path'
    } catch { return 'address' }
  }
  if (typeof model !== 'string' || !/^[\w][\w.:/+@-]{0,191}$/.test(model)) return 'model'
  if (typeof key !== 'string' || !/^[!-~]{1,4096}$/.test(key)) return 'key'
}

/** Owner-only metadata. Never put identities into shared settings or model labels. */
export interface ConnectionInfo {
  state: LoginState | 'saved' | 'verified' | 'missing' | 'timeout' | 'failed'
  email?: string
  plan?: string
  source?: string
  model?: string
  error?: ApiFailure
}

export function connectionKind(agent: OnboardingAgent, id: string) {
  if (!matchesConnection(agent, id)) return undefined
  const ref = id.slice(connectionId(agent).length + 1)
  return !ref ? 'cli' : ref.startsWith('account-') ? 'account' : ref.startsWith('gateway-') ? 'gateway' : 'api'
}

// Older profiles included the last four characters of a private reference.
// Keep shared labels deterministic and never persist a CLI email as a name.
export function connectionName(id: string, name: string, ids: readonly string[]) {
  const agent = id.startsWith('codex-acp-') ? 'codex' : 'claude'
  const kind = connectionKind(agent, id)
  const prefix = ONBOARDING_AGENTS[agent] + ' · '
  if (!kind || kind === 'cli' || !name.startsWith(prefix) || !name.endsWith(' · ' + id.slice(-4))) return name
  const parts = name.slice(prefix.length).split(' · ')
  if (kind === 'account' && !['官方账号', 'Account'].includes(parts[0]!)) return name
  const provider = kind === 'account' ? (agent === 'codex' ? 'ChatGPT' : 'Claude') : parts[0]
  const siblings = ids.filter(candidate => connectionKind(agent, candidate) === kind)
  return prefix + provider + (siblings.length > 1 ? ' #' + (siblings.indexOf(id) + 1) : '')
}

// A saved key can be selected without an additional billable request. Account
// profiles need positive authentication, not just a successful ACP handshake.
export function canSelectConnection(agent: OnboardingAgent, id: string, state: ConnectionInfo['state']) {
  switch (connectionKind(agent, id)) {
    case 'account': return state === 'signed-in'
    case 'gateway':
    case 'api': return state === 'saved' || state === 'verified'
    case 'cli': return state === 'signed-in' || state === 'provider'
    default: return false
  }
}

interface LaunchSettings {
  command: string
  args: readonly string[]
  env: Record<string, string>
  runtime?: string
  catalogId?: string
  loginHint?: string
}

// Recognize only unmodified default CLI launch shapes produced by installAgent.
// Custom arguments, login hints, providers and private profiles stay untouched.
export function managedCli(agent: OnboardingAgent, value: LaunchSettings) {
  if (value.catalogId !== connectionId(agent) || value.loginHint || !value.env.PATH) return false
  if (value.runtime && value.runtime !== agent) return false
  const cli = agent === 'codex' ? 'CODEX_PATH' : agent === 'claude' ? 'CLAUDE_CODE_EXECUTABLE' : undefined
  if (cli && !value.env[cli]) return false
  if (Object.keys(value.env).some(k => k !== cli && !['PATH', 'SSL_CERT_FILE', 'MOTHERSHIP_CLI_PROVIDER'].includes(k)))
    return false
  const command = value.command.replaceAll('\\', '/')
  const executable = (cli ? value.env[cli]! : value.command).replaceAll('\\', '/')
  const entry = (agent === 'antigravity' ? command : value.args[0] ?? command).replaceAll('\\', '/')
  const separator = /^[A-Za-z]:\//.test(executable) ? ';' : ':'
  const dirs = [executable, entry].map(file => file.slice(0, file.lastIndexOf('/')))
  const prefix = [...new Set(dirs)].join(separator) + separator
  if (!value.env.PATH.replaceAll('\\', '/').startsWith(prefix)) return false
  if (agent === 'antigravity') return /\/agy(?:\.exe)?$/i.test(command) && value.args.length === 1 && value.args[0] === 'acp'
  const adapter = agent === 'codex' ? 'codex-acp' : 'claude-agent-acp'
  if (!value.args.length) return command.endsWith('/' + adapter) || command.endsWith('/' + adapter + '.exe')
  return /\/node\.exe$/i.test(command) && value.args.length === 1 &&
    value.args[0]!.replaceAll('\\', '/').endsWith('/@agentclientprotocol/' + adapter + '/dist/index.js')
}

export function cliLaunchChanged(previous: LaunchSettings, profile: OnboardingProfile) {
  const next = profileEnv(profile)
  return previous.command !== profile.command || JSON.stringify(previous.args) !== JSON.stringify(profile.args)
    || Object.keys(previous.env).length !== Object.keys(next).length
    || Object.entries(next).some(([k, v]) => previous.env[k] !== v)
}
