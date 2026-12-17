import { mkdirSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, sep, win32 } from 'node:path'
import { DEFAULT_DOWNLOAD_BASE } from './installer.js'

const aliases = ['opus', 'sonnet', 'haiku', 'fable']
export const FOREGROUND_GIT = process.platform === 'win32' ? '$env:GIT_DIR = $null\n' : 'unset GIT_DIR\n'

export function windowsEnvironment(program, home, caFile, host = process.env) {
  const root = host.SystemRoot
  if (!root || !win32.isAbsolute(root)) throw new Error('Windows SystemRoot 无效，无法启动 Peri。')
  const system = win32.join(root, 'System32')
  return {
    SystemRoot: root, WINDIR: root, ComSpec: win32.join(system, 'cmd.exe'),
    PATH: [win32.dirname(program), system, win32.join(system, 'WindowsPowerShell', 'v1.0'), root].join(';'),
    HOME: home, USERPROFILE: home, APPDATA: win32.join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: win32.join(home, 'AppData', 'Local'), TEMP: home, TMP: home,
    PERI_MACHINE_ID: win32.basename(home), // persistent home_owner UUID, scoped to this session database
    RUST_LOG_FILE: win32.join(home, 'peri-acp.log'), SSL_CERT_FILE: caFile, GIT_DIR: 'NUL',
  }
}

/** Disable automatic repository discovery in Peri and its native workflow subprocesses. */
export function periEnvironment(program, home, caFile) {
  if (process.platform === 'win32') return windowsEnvironment(program, home, caFile)
  return {
    HOME: home, PATH: dirname(program) + ':/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8',
    SSL_CERT_FILE: caFile, GIT_DIR: '/dev/null',
  }
}

/** Strip the bridge's environment setup from the user-visible shell command. */
export function displayShellCommand(command) {
  return command.startsWith(FOREGROUND_GIT) ? command.slice(FOREGROUND_GIT.length) : command
}

function absolutePath(value) {
  return typeof value === 'string' && isAbsolute(value)
}

/** Scope Peri-owned state to the home configured by the DSH launcher. */
export function profileStateDir(home) {
  return absolutePath(home) ? join(home, 'mothership', 'peri-bridge') : undefined
}

/** Read Host installation settings. A workspace is optional until a session starts. */
export function readRuntimeConfig(env = process.env, defaults = {}) {
  const executable = env.DSH_PERI_EXECUTABLE || undefined
  const stateDir = env.DSH_PERI_STATE_DIR ?? defaults.stateDir
  const workspaceRoot = env.DSH_PERI_WORKSPACE_ROOT ?? defaults.workspaceRoot
  if (!absolutePath(stateDir)) throw new Error('Peri 需要 DSH 主目录或绝对路径 DSH_PERI_STATE_DIR。')
  if (workspaceRoot !== undefined && !absolutePath(workspaceRoot)) throw new Error('Peri 工作区必须使用绝对路径。')
  if (executable && !absolutePath(executable)) throw new Error('DSH_PERI_EXECUTABLE 必须使用绝对路径。')
  let downloadBase = DEFAULT_DOWNLOAD_BASE
  if (!executable && env.DSH_PERI_DOWNLOAD_BASE_URL) {
    try {
      const url = new URL(env.DSH_PERI_DOWNLOAD_BASE_URL)
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error()
      downloadBase = url.href.replace(/\/+$/, '')
    } catch {
      throw new Error('DSH_PERI_DOWNLOAD_BASE_URL 必须是无凭据的 HTTPS URL。')
    }
  }
  return { executable, stateDir, workspaceRoot, downloadBase }
}

/** Resolve existing ancestors before making directories across possible symbolic links. */
function resolveStatePath(path) {
  try {
    return realpathSync(path)
  } catch (error) {
    const parent = dirname(path)
    if (error.code !== 'ENOENT' || parent === path) throw error
    return join(resolveStatePath(parent), basename(path))
  }
}

function containsPath(root, path) {
  const location = relative(root, path)
  return !isAbsolute(location) && location !== '..' && !location.startsWith(`..${sep}`)
}

function requireDisjointPaths(stateDir, workspaceRoot) {
  if (workspaceRoot !== undefined && (containsPath(workspaceRoot, stateDir) || containsPath(stateDir, workspaceRoot))) {
    throw new Error('Peri 状态目录必须在工作区之外，且不能包含工作区。')
  }
}

/** Prepare state disjoint from the configured workspace and the actual working directory. */
export function prepareRuntimeDirectory(config, cwd = config.workspaceRoot) {
  const workspaceRoot = config.workspaceRoot === undefined ? undefined : realpathSync(config.workspaceRoot)
  const workingDir = cwd === config.workspaceRoot ? workspaceRoot : realpathSync(cwd)
  const stateDir = resolveStatePath(config.stateDir)
  requireDisjointPaths(stateDir, workspaceRoot)
  if (workingDir !== workspaceRoot) requireDisjointPaths(stateDir, workingDir)
  mkdirSync(stateDir, { recursive: true, mode: 0o700 })
  return { ...config, stateDir, workspaceRoot }
}

/** Read session settings and any optional operator-supplied model routes. */
export function readConfig(env = process.env, defaults = {}) {
  const runtime = readRuntimeConfig(env, defaults)
  if (runtime.workspaceRoot === undefined) throw new Error('Peri 需要当前会话的工作区。')
  return { ...runtime, caFile: env.DSH_PERI_CA_FILE, routes: readRoutes(env.DSH_PERI_ROUTES), env }
}

function readRoutes(value) {
  if (value === undefined) return undefined
  try {
    const routes = JSON.parse(value)
    if (!Array.isArray(routes) || routes.length < 1 || routes.length > aliases.length) throw new Error()
    const keys = new Set()
    const models = new Set()
    for (const route of routes) {
      const { provider, model, baseUrl, tokenEnv, maxTokens } = route
      if (typeof provider !== 'string' || !provider || typeof model !== 'string' || !model || keys.has(JSON.stringify([provider, model])) || models.has(model)) throw new Error()
      const url = new URL(baseUrl)
      const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
      if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) ||
          url.username || url.password || url.search || url.hash) throw new Error()
      if (tokenEnv !== undefined && (typeof tokenEnv !== 'string' || !/^[A-Z][A-Z0-9_]*$/.test(tokenEnv))) throw new Error()
      if (maxTokens !== undefined && (!Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > 32000)) throw new Error()
      keys.add(JSON.stringify([provider, model]))
      models.add(model)
    }
    return routes
  } catch {
    throw new Error('Peri 模型路由配置无效。请检查 DSH_PERI_ROUTES。')
  }
}

/** Map the exact DSH route, including a deliberately configured single-model default. */
export function resolveModel(routes, selection) {
  if (!selection?.provider && !selection?.model && routes.length === 1) return aliases[0]
  const index = routes.findIndex(route => route.provider === selection?.provider && route.model === selection?.model)
  if (index < 0) throw new Error('所选 DSH 模型没有已配置的 Peri 路由。')
  return aliases[index]
}

/** Configure Peri's native engines. The relay admits their tools only in the owning turn. */
export function periSettings(routes, alias, baseUrl, searchToken) {
  const profiles = Object.fromEntries(aliases.map((name, index) => {
    const route = routes[index] ?? routes[0]
    return [name, { provider: 'dsh', model: route.model, max_tokens: route.maxTokens ?? 8192,
      ...(Number.isSafeInteger(route.contextWindow) && route.contextWindow > 0 &&
        route.contextWindow <= 0xffffffff && { contextWindow: route.contextWindow }) }]
  }))
  return { config: {
    active_alias: alias,
    providers: [{ id: 'dsh', type: 'openai', apiKey: 'local-bridge', baseUrl, models: Object.fromEntries(
      Object.entries(profiles).map(([name, profile]) => [name, profile.model])) }],
    profiles,
    meta_harness: {
      PluginMiddleware: false, HookMiddleware: false, cron: false, monitor: false, web: Boolean(searchToken), artifact: false,
    },
    ...(searchToken && { mcpServers: { peri: { env: {
      PERI_WEB_SEARCH_URL: baseUrl, PERI_WEB_SEARCH_TOKEN: searchToken, PERI_WEB_FETCH_URL: baseUrl,
    } } } }),
  } }
}

/** Read the native session's last file mode; the Peri HOME stays writable in either mode. */
export function accessMode(session) {
  const mode = session.snapshotEvents().findLast(event => event.type === 'sandbox/mode')?.data.mode ?? 'workspace-write'
  if (!['workspace-write', 'read-only', 'danger-full-access'].includes(mode)) {
    throw new Error('当前 DSH 文件访问模式不受 Peri 支持。请切换为只读、工作区内修改或完整访问。')
  }
  // Peri's own process boundary never inherits DSH's unrestricted mode.
  // Map it to the strongest confined policy Peri supports.
  return mode === 'danger-full-access' ? 'workspace-write' : mode
}

/** Translate a DSH mode into the enforcing host policy for the entire Peri process. */
export function filePolicy(session, cwd, periHome) {
  const readOnly = accessMode(session) === 'read-only'
  return {
    mode: 'workspace-write', workspaceRoot: readOnly ? periHome : cwd,
    additionalWritableRoots: readOnly ? [] : [periHome], sessionId: session.id,
  }
}
