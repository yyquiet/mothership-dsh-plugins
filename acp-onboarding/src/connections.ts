import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CONNECTION_REF, connectionId, invalidField, profileEnv, validReference } from './contract.ts'
import type { ApiFailure, ApiInput, ConnectionInfo, OnboardingAgent, OnboardingProfile } from './contract.ts'
import { inspectIdentity, installRoot } from './install.ts'

type ApiAgent = Exclude<OnboardingAgent, 'antigravity'>
type Api = ApiInput & { base: string }
const official = { codex: 'https://api.openai.com/v1', claude: 'https://api.anthropic.com' }
const directory = (ref: string) => join(installRoot, 'connections', ref)
const home = (agent: ApiAgent, ref: string) =>
  ({ [agent === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR']: join(directory(ref), 'cli') })

function parseApi(agent: ApiAgent, data: string): Api | undefined {
  if (data.length > 8192) return
  try {
    const input: ApiInput = JSON.parse(data)
    const { key, mode, model, bearer } = input
    if ((mode !== 'api' && mode !== 'gateway') || invalidField(input)) return
    if (mode === 'api' && (input.base || bearer)) return
    if (bearer && (agent !== 'claude' || bearer !== true)) return
    const base = mode === 'api' ? official[agent] : new URL(input.base!).href.replace(/\/+$/, '')
    return { key, mode, model, base, bearer: !!bearer }
  } catch { return }
}

// Some Responses relays always send SSE, including for a JSON test request.
// Require both output text and a terminal success. A partial delta, a billing
// notification or a finished handshake alone cannot establish model access.
function streamResult(body: string, codex: boolean): ApiFailure | undefined {
  let hasText = false
  let completed = false
  try {
    for (const part of body.split(/\r?\n\r?\n/)) {
      const data = part.split(/\r?\n/).filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trimStart()).join('\n')
      if (!data || data === '[DONE]') continue
      const event = JSON.parse(data)
      if (['error', 'response.failed', 'response.incomplete'].includes(event.type)) {
        const category = event.error?.code ?? event.error?.type ?? event.response?.error?.code
        if (category === 'insufficient_quota') return 'quota'
        if (category === 'rate_limit_error' || category === 'rate_limit_exceeded') return 'rate-limit'
        if (category === 'invalid_api_key' || category === 'authentication_error') return 'invalid-key'
        if (category === 'model_not_found') return 'model-denied'
        return 'protocol'
      }
      if (codex) {
        if (event.type === 'response.output_text.delta' && typeof event.delta === 'string' && event.delta.trim()) hasText = true
        if (event.type === 'response.completed' && event.response?.status === 'completed') {
          completed = true
          hasText ||= event.response.output?.some((item: { content?: { type: string; text?: string }[] }) =>
            item.content?.some(c => c.type === 'output_text' && c.text?.trim())) === true
        }
      } else {
        if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta' && event.delta.text?.trim()) hasText = true
        if (event.type === 'message_stop') completed = true
      }
    }
  } catch { return 'protocol' }
  return completed && hasText ? undefined : 'protocol'
}

// Never relay the server's diagnostic body. Some proxies reflect request headers.
async function testApi(agent: ApiAgent, api: Api, signal: AbortSignal): Promise<ApiFailure | undefined> {
  const timeout = AbortSignal.timeout(30_000)
  const codex = agent === 'codex'
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (!codex) headers['anthropic-version'] = '2023-06-01'
  if (codex || api.bearer) headers.authorization = 'Bearer ' + api.key
  else headers['x-api-key'] = api.key
  const input = 'Reply with OK.'
  try {
    const response = await fetch(api.base + (codex ? '/responses' : '/v1/messages'), {
      signal: AbortSignal.any([signal, timeout]), redirect: 'manual', method: 'POST', headers,
      body: JSON.stringify(codex
        ? { input, model: api.model, max_output_tokens: 64, store: false }
        : { messages: [{ role: 'user', content: input }], model: api.model, max_tokens: 12 }),
    })
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel()
      return response.status === 401 ? 'invalid-key' : 'forbidden'
    }
    const reader = response.body?.getReader()
    if (!reader) return 'protocol'
    const decoder = new TextDecoder()
    let body = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      body += decoder.decode(value, { stream: true })
      if (body.length > 65536) { await reader.cancel(); return 'protocol' }
    }
    body += decoder.decode()
    if (response.status === 429 || response.status === 402)
      return response.status === 402 || /insufficient_quota|credit.balance|billing|quota.exceeded/i.test(body) ? 'quota' : 'rate-limit'
    if (!response.ok) return /model[_ -]?(not[_ -]?found|denied|unavailable|unsupported)|unknown model/i.test(body)
      ? 'model-denied' : response.status >= 500 ? 'network' : 'protocol'
    if (/^(?:event|data):/m.test(body)) return streamResult(body, codex)
    try {
      const result = JSON.parse(body)
      const content = codex ? result.output?.flatMap((item: { content?: unknown[] }) => item.content ?? []) : result.content
      if ((codex ? result.object !== 'response' || result.status !== 'completed' : result.type !== 'message') ||
          !Array.isArray(content) || !content.some(item => item?.type === (codex ? 'output_text' : 'text') && item.text?.trim()))
        return 'protocol'
    } catch { return 'protocol' }
  } catch { return timeout.aborted ? 'timeout' : 'network' }
}

interface SavedConnection {
  agent: ApiAgent
  profile: OnboardingProfile
  api?: Api
  owner?: string
}

export async function createConnection(agent: ApiAgent, original: OnboardingProfile, signal: AbortSignal, data?: string, keys?: PendingApiKeys) {
  const api = data === undefined ? undefined : parseApi(agent, data)
  if (data !== undefined && !api) return 'invalid-api' as const
  if (api) {
    const error = await testApi(agent, api, signal)
    if (error) return error
  }
  signal.throwIfAborted()
  const ref = (api?.mode ?? 'account') + '-' + randomUUID().replaceAll('-', '')
  const profile = { ...original, ref, ...(api ? { source: new URL(api.base).host, model: api.model } : {}) }
  try {
    if (api && keys) await keys.mark(agent, ref)
    await mkdir(join(directory(ref), 'cli'), { mode: 0o700, recursive: true })
    await writeFile(join(directory(ref), 'connection.json'), JSON.stringify({ agent, profile, api, owner: api && keys?.owner }), {
      mode: 0o600, flag: 'wx', signal,
    })
    signal.throwIfAborted()
    return { profile, env: home(agent, ref) }
  } catch {
    await removeConnection(ref)
    return 'storage' as const
  }
}

export async function removeConnection(ref: string) {
  if (validReference(ref)) await rm(directory(ref), { recursive: true, force: true }).catch(() => {})
}

interface Launch {
  command: string
  args: readonly string[]
  runtime?: string
  env: Record<string, string>
}

// Resolve only at the two native ACP launch sites. The settings, terminal tools,
// fingerprints, and browser never need the credential or the private CLI home.
async function boundConnection(config: Launch, ref: string): Promise<SavedConnection> {
  if (!validReference(ref)) throw Error()
  const { agent, profile, api }: SavedConnection = JSON.parse(await readFile(join(directory(ref), 'connection.json'), 'utf8'))
  const expected = profileEnv(profile)
  if (profile.ref !== ref || agent !== config.runtime || profile.command !== config.command ||
      JSON.stringify(config.args) !== JSON.stringify(profile.args) ||
      Object.keys(expected).length !== Object.keys(config.env).length ||
      Object.entries(expected).some(([key, value]) => config.env[key] !== value)) throw Error()
  if (agent !== 'codex' && agent !== 'claude') throw Error()
  if (api ? !ref.startsWith(api.mode + '-') || !api.key : !ref.startsWith('account-')) throw Error()
  return { agent, profile, ...(api ? { api } : {}) }
}

export async function inspectSaved(config: Launch, test: boolean): Promise<ConnectionInfo> {
  const ref = config.env[CONNECTION_REF]
  if (!ref) return { state: 'missing' }
  try {
    const { agent, profile, api } = await boundConnection(config, ref)
    if (!api) return await inspectIdentity(agent, profile, home(agent, ref))
    const metadata = { source: new URL(api.base).host, model: api.model }
    // Reading a picker never triggers billed requests.
    if (!test) return { state: 'saved', ...metadata }
    const error = await testApi(agent, api, AbortSignal.timeout(31000))
    return error ? { state: 'failed', error, ...metadata } : { state: 'verified', ...metadata }
  } catch { return { state: 'missing' } }
}

export async function connectionEnvironment(config: Launch, localExecution: boolean): Promise<Record<string, string>> {
  const ref = config.env[CONNECTION_REF]
  if (ref === undefined) return { ...config.env }
  if (!localExecution) throw new Error('Private connections require a local subprocess provider.')
  try {
    const { agent, profile, api } = await boundConnection(config, ref)
    const expected = profileEnv(profile)
    const env = { ...expected, ...home(agent, ref) }
    delete env[CONNECTION_REF]
    if (!api) return env
    if (agent === 'codex') return {
      ...env, MODEL_PROVIDER: 'mothership', MOTHERSHIP_PROVIDER_KEY: api.key,
      DEFAULT_AUTH_REQUEST: '', OPENAI_API_KEY: '', CODEX_API_KEY: '',
      CODEX_CONFIG: JSON.stringify({
        model: api.model, model_provider: 'mothership',
        model_providers: { mothership: {
          name: 'Mothership', base_url: api.base, wire_api: 'responses', env_key: 'MOTHERSHIP_PROVIDER_KEY',
        } },
      }),
    }
    return {
      ...env, ANTHROPIC_BASE_URL: api.base, ANTHROPIC_MODEL: api.model,
      ANTHROPIC_API_KEY: api.bearer ? '' : api.key, ANTHROPIC_AUTH_TOKEN: api.bearer ? api.key : '',
      CLAUDE_CODE_OAUTH_TOKEN: '', CLAUDE_CODE_USE_VERTEX: '0', CLAUDE_CODE_USE_BEDROCK: '0',
      CLAUDE_CODE_USE_FOUNDRY: '0', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    }
  } catch { throw new Error('Agent connection missing or changed. Reconnect this profile.') }
}

// The installation directory can be shared by several workbenches. Only
// reconcile references recorded under this workbench's own persistent home.
type Registered = () => ReadonlyMap<string, { env: Readonly<Record<string, string>> }>
function apiRef(agent: OnboardingAgent, ref: string): agent is ApiAgent {
  return (agent === 'codex' || agent === 'claude') && validReference(ref) && !ref.startsWith('account-')
}

async function ownsKey(agent: ApiAgent, ref: string, owner?: string) {
  try {
    if (!(await lstat(directory(ref))).isDirectory()) return false
    const path = join(directory(ref), 'connection.json')
    if (!(await lstat(path)).isFile()) return false
    const saved: SavedConnection = JSON.parse(await readFile(path, 'utf8'))
    return saved.agent === agent && saved.profile.ref === ref && !!saved.api &&
      ref.startsWith(saved.api.mode + '-') && (!saved.owner || saved.owner === owner)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
  }
}

export class PendingApiKeys {
  readonly owner: string
  private readonly root: string
  private readonly registered: Registered

  constructor(root: string, registered: Registered) {
    this.root = root
    this.registered = registered
    this.owner = createHash('sha256').update(root).digest('hex')
  }

  // No key material in the journal. Write before either creating a key or
  // unsetting a profile, so a process exit between those writes is recoverable.
  async mark(agent: ApiAgent, ref: string, removing = false) {
    if (!apiRef(agent, ref)) throw Error('Invalid connection')
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    await writeFile(join(this.root, (removing ? 'remove-' : '') + connectionId(agent, ref)), '', { mode: 0o600, flag: 'a' })
  }

  private referenced(ref: string, except?: string) {
    for (const [id, profile] of this.registered()) {
      if (id !== except && (profile.env[CONNECTION_REF] === ref || id === connectionId('codex', ref) ||
          id === connectionId('claude', ref))) return true
    }
    return false
  }

  async remove(id: string, unset: () => Promise<void>) {
    const agent = id.startsWith('codex-') ? 'codex' : 'claude'
    const profile = this.registered().get(id)
    const ref = profile?.env[CONNECTION_REF]
    if (!ref || !apiRef(agent, ref) || id !== connectionId(agent, ref) ||
        this.referenced(ref, id) || !await ownsKey(agent, ref, this.owner)) return false
    await this.mark(agent, ref, true)
    await unset()
    return this.settle(agent, ref, true)
  }

  async settle(agent: OnboardingAgent, ref: string, removing = false) {
    if (!apiRef(agent, ref)) return false
    try {
      const marker = join(this.root, (removing ? 'remove-' : '') + connectionId(agent, ref))
      if (!(await lstat(marker)).isFile() || !await ownsKey(agent, ref, this.owner)) return false
      // Always re-read the live registry after disk IO, including during unload.
      const active = this.referenced(ref)
      if (!active) await rm(join(directory(ref), 'connection.json'), { force: true })
      if (!active || (!removing && this.registered().get(connectionId(agent, ref))?.env[CONNECTION_REF] === ref))
        await rm(marker, { force: true })
      return !active
    } catch { return false } // retain the marker for the next startup
  }

  async recover() {
    const files = await readdir(this.root).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    for (const id of files) {
      const match = /^(remove-)?(codex|claude)-acp-((?:api|gateway)-[a-f0-9]{32})$/.exec(id)
      if (match) await this.settle(match[2] as ApiAgent, match[3]!, !!match[1])
    }
  }
}
