import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import { access, chmod, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, extname, isAbsolute, join, win32 } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { getCACertificates } from 'node:tls'
import { promisify } from 'node:util'
import type { ConnectionInfo, InstallProgress, LoginState, OnboardingAgent, OnboardingProfile } from './contract.ts'

export class UnsupportedHost extends Error {}
export class AuthCheckFailed extends Error {}

const COMPONENTS = {
  codex: { bin: 'codex', package: '@openai/codex@0.178.0' },
  'codex-acp': { bin: 'codex-acp', package: '@agentclientprotocol/codex-acp@2.12.1' },
  claude: { bin: 'claude', package: '@anthropic-ai/claude-code@2.1.348' },
  'claude-agent-acp': { bin: 'claude-agent-acp', package: '@agentclientprotocol/claude-agent-acp@0.113.0' },
} as const

const GOOGLE_MANIFEST = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app'
const REGISTRY = 'https://registry.npmjs.org/'
const MAX_RELEASE_BYTES = 250 * 1024 * 1024
const MAX_WINDOWS_RELEASE_BYTES = 384 * 1024 * 1024
const commandOutput = promisify(execFile)
const windows = process.platform === 'win32'

async function executable(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK)
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

export async function findExecutable(bin: string, path: string): Promise<string | undefined> {
  for (const entry of path.split(delimiter)) {
    // Empty and relative PATH entries depend on the current project directory.
    if (windows ? !windowsAbsolute(entry) : !isAbsolute(entry)) continue
    const file = join(entry, windows && !extname(bin) ? bin + '.exe' : bin)
    if (await executable(file)) return file
  }
}

function windowsAbsolute(file: string): boolean {
  return /^(?:[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/i.test(file)
}

/** Keep host credentials out of vendor installer and login processes. */
export function vendorEnvironment(source = process.env, onWindows = windows): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(source)) {
    // Windows treats Path and PATH as one key. Canonicalize before applying overrides.
    const key = onWindows ? name.toUpperCase() : name
    if (/^(HOME|USER|LOGNAME|LANG|LC_.*|PATH|XDG_(?:CONFIG|DATA|STATE|CACHE)_HOME|HTTPS?_PROXY|ALL_PROXY|NO_PROXY|https?_proxy|all_proxy|no_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_(?:FILE|DIR))$/.test(key) ||
      (onWindows && /^(APPDATA|LOCALAPPDATA|USERPROFILE|USERNAME|SYSTEMROOT|SYSTEMDRIVE|WINDIR|HOMEDRIVE|HOMEPATH|TEMP|TMP|PATHEXT|COMSPEC|PROGRAMFILES(?:\(X86\))?|PROGRAMW6432)$/.test(key))) env[key] = value
  }
  return env
}

function run(file: string, args: string[], signal: AbortSignal, output?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd: homedir(),
      env: vendorEnvironment(),
      signal,
      windowsHide: true,
      stdio: ['ignore', output ? 'pipe' : 'ignore', 'ignore'],
    })
    child.once('error', reject)
    const finish = output && child.stdout
      ? pipeline(child.stdout, createWriteStream(output, { flags: 'wx', mode: 0o700 }), { signal })
      : Promise.resolve()
    const exit = new Promise<void>((done, fail) => {
      child.once('close', (code) => code === 0 ? done() : fail(new Error('Vendor command failed')))
    })
    void Promise.all([finish, exit]).then(() => resolve(), reject)
  })
}

export function hostTarget(platform = process.platform, architecture = process.arch): string {
  if (!['linux', 'darwin', 'win32'].includes(platform) || !['x64', 'arm64'].includes(architecture))
    throw new UnsupportedHost()
  const arch = architecture === 'x64' ? 'amd64' : 'arm64'
  if (platform !== 'linux') return `${platform === 'win32' ? 'windows' : platform}_${arch}`
  const report = process.report.getReport() as { header?: { glibcVersionRuntime?: string } }
  const glibc = report.header?.glibcVersionRuntime !== undefined
  return `linux_${arch}${glibc ? '' : '_musl'}`
}

// Only retry transient transport or gateway errors, never integrity or origin failures.
async function fetchOk(url: URL, signal: AbortSignal) {
  for (let retry = 0; ; retry++) {
    const response = await fetch(url, { signal, redirect: 'manual' }).catch(() => undefined)
    signal.throwIfAborted()
    if (response?.ok && response.body) return response
    await response?.body?.cancel()
    if (retry >= 2 || (response && ![408, 429, 500, 502, 503, 504].includes(response.status)))
      throw new Error('Release download failed')
    await delay(750 * 2 ** retry, undefined, { signal })
  }
}

export function agyReleaseFormat(target: string, manifest: { url?: string; sha512?: string }) {
  const nativeWindows = target.startsWith('windows_')
  const suffix = target === 'windows_amd64' ? '/cli_windows_x64.exe' : target === 'windows_arm64' ? '/cli_windows_arm64.exe' : '.tar.gz'
  const url = new URL(manifest.url ?? '')
  if (url.origin !== 'https://storage.googleapis.com' || url.username || url.password ||
    !url.pathname.startsWith('/antigravity-public/antigravity-cli/') ||
    !url.pathname.endsWith(suffix) || !/^[a-f0-9]{128}$/i.test(manifest.sha512 ?? ''))
    throw new Error('Unrecognized Google release')
  return {
    url,
    name: nativeWindows ? 'agy.exe' : 'dist.tar.gz',
    sha512: manifest.sha512!.toLowerCase(),
    // Google publishes a compressed archive on Unix and an uncompressed EXE on Windows.
    maxBytes: nativeWindows ? MAX_WINDOWS_RELEASE_BYTES : MAX_RELEASE_BYTES,
  }
}

type Report = (progress: InstallProgress) => void

async function installAgy(directory: string, target: string, signal: AbortSignal, report: Report) {
  const manifest = await (await fetchOk(new URL(`/manifests/${target}.json`, GOOGLE_MANIFEST), signal)).json() as {
    url?: string
    sha512?: string
  }
  const release = agyReleaseFormat(target, manifest)
  const archive = join(directory, release.name)
  const response = await fetchOk(release.url, signal)
  const body = response.body
  const total = Number(response.headers.get('content-length'))
  const size = !response.headers.has('content-encoding') && Number.isSafeInteger(total) &&
    total > 0 && total <= release.maxBytes ? { total } : {}
  let last = 0
  report({ stage: 'download', bytes: 0, ...size })
  let bytes = 0
  const hash = createHash('sha512')
  await pipeline(
    // Undici supplies a standard Web stream. Node and DOM define different BYOB generic types.
    Readable.fromWeb(body as unknown as import('node:stream/web').ReadableStream<Uint8Array>),
    new Transform({
      transform(data: Buffer, _encoding, callback) {
        bytes += data.length
        if (bytes > release.maxBytes) return callback(new Error('Release download exceeds size limit'))
        if (bytes - last >= 256 * 1024) {
          report({ stage: 'download', bytes, ...size })
          last = bytes
        }
        hash.update(data)
        callback(null, data)
      },
    }),
    createWriteStream(archive, { flags: 'wx', mode: 0o600 }),
    { signal },
  )
  report({ stage: 'verify' })
  if (hash.digest('hex') !== release.sha512) throw new Error('Release checksum mismatch')
  if (release.name === 'agy.exe') {
    await run(archive, ['--version'], signal)
    return
  }
  const file = join(directory, 'agy')
  await run('tar', ['-xOzf', archive, 'antigravity'], signal, file)
  await chmod(file, 0o700)
  await run(file, ['--version'], signal)
  await rm(archive)
}

const home = homedir()
const localAppData = process.env.LOCALAPPDATA
export const installRoot = windows
  ? join(localAppData && windowsAbsolute(localAppData) ? localAppData : join(home, 'AppData', 'Local'), 'Mothership', 'ACP')
  : join(home, '.local', 'share', 'mothership-acp')
const hostPathEntries = [process.env.PATH ?? '', join(home, '.local', 'bin')]
if (windows && process.env.APPDATA && windowsAbsolute(process.env.APPDATA))
  hostPathEntries.push(join(process.env.APPDATA, 'npm'))
const hostPath = hostPathEntries.join(delimiter)
type ComponentName = keyof typeof COMPONENTS | 'agy'

/** npm's .cmd shims require a shell on Windows. Resolve the package entry instead. */
export function windowsPackageFiles(name: Exclude<ComponentName, 'agy'>, prefix: string, arch: string): string[] {
  if (!['x64', 'arm64'].includes(arch)) throw new UnsupportedHost()
  const modules = win32.join(prefix, 'node_modules')
  if (name === 'codex') {
    const triple = arch === 'x64' ? 'x86_64-pc-windows-msvc' : 'aarch64-pc-windows-msvc'
    const alias = ['@openai', 'codex-win32-' + arch, 'vendor', triple, 'bin', 'codex.exe']
    return [modules, win32.join(modules, '@openai', 'codex', 'node_modules')].map(root => win32.join(root, ...alias))
  }
  if (name === 'claude') return [win32.join(modules, '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')]
  return [win32.join(modules, '@agentclientprotocol', name, 'dist', 'index.js')]
}

async function installedComponent(name: ComponentName, prefix: string): Promise<string | undefined> {
  const paths = windows && name !== 'agy'
    ? windowsPackageFiles(name, prefix, process.arch)
    : [join(prefix, name === 'agy' ? (windows ? 'agy.exe' : 'agy') : join('node_modules', '.bin', COMPONENTS[name].bin))]
  for (const file of paths) if (await executable(file)) return file
}

function componentPaths(name: ComponentName) {
  const entry = name === 'agy' ? undefined : COMPONENTS[name]
  const bin = entry?.bin ?? 'agy'
  const destination = join(installRoot, entry?.package.split('/').at(-1) ?? 'agy')
  return { entry, bin, destination }
}

async function existingComponent(name: ComponentName, signal: AbortSignal, inspectOnly = false) {
  // Reading login status never needs to exercise an interactive-login flag.
  // A slow help command used to show an installed CLI as missing.
  const supported = (file: string) => inspectOnly || supportsVendorFlags(file, name, signal)
  const { bin, destination } = componentPaths(name)
  const found = await findExecutable(bin, hostPath)
  if (found && await supported(found)) return found
  if (windows && name !== 'agy') {
    for (const entry of hostPath.split(delimiter)) {
      if (!windowsAbsolute(entry)) continue
      const prefix = basename(entry).toLowerCase() === '.bin' ? dirname(dirname(entry)) : entry
      const file = await installedComponent(name, prefix)
      if (file && await supported(file)) return file
    }
  }
  const installed = await installedComponent(name, destination)
  if (installed) return installed
  if (name === 'codex') {
    // The pinned codex-acp package already installs its compatible official CLI.
    // Only consider the plugin's own tree, never a workspace node_modules directory.
    const bundled = await installedComponent('codex', componentPaths('codex-acp').destination)
    if (bundled && await supported(bundled)) return bundled
  }
}

async function installNpmPackage(staging: string, name: string, signal: AbortSignal) {
  const global = join(staging, 'global.npmrc')
  const user = windows ? join(staging, 'user.npmrc') : '/dev/null'
  const args = ['install', '--prefix', staging, '--registry', REGISTRY, '--no-audit', '--no-fund',
    `--userconfig=${user}`, `--globalconfig=${global}`, '--save-exact', name]
  if (!windows) return run('npm', args, signal)
  // The Mothership launcher ships npm beside its node.exe. Also support a standard Node installation on PATH.
  for (const dir of [dirname(process.execPath), ...hostPath.split(delimiter)]) {
    if (!windowsAbsolute(dir)) continue
    const npm = join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js')
    if (await executable(npm)) return run(process.execPath, [npm, ...args], signal)
  }
  throw new Error('npm CLI is missing')
}

async function component(name: ComponentName, target: string, signal: AbortSignal, report: Report) {
  const existing = await existingComponent(name, signal)
  if (existing) return existing
  report({ stage: name.endsWith('-acp') ? 'adapter' : 'cli' })
  const { entry, destination } = componentPaths(name)
  await mkdir(installRoot, { mode: 0o700, recursive: true })
  const staging = await mkdtemp(join(installRoot, '.install-'))
  try {
    if (entry) {
      await installNpmPackage(staging, entry.package, signal)
    } else {
      await installAgy(staging, target, signal, report)
    }
    if (!await installedComponent(name, staging)) throw new Error('Installed CLI is missing')
    signal.throwIfAborted()
    await rename(staging, destination).catch(async (error: unknown) => {
      // Another Host process using the same HOME may have published this version first.
      if (!await installedComponent(name, destination)) throw error
    })
    const installed = await installedComponent(name, destination)
    if (!installed) throw new Error('Installed CLI is missing')
    return installed
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

async function supportsVendorFlags(file: string, name: string, signal: AbortSignal) {
  const checks = {
    codex: { args: ['login', '--help'], option: '--device-auth' },
    claude: { args: ['auth', 'login', '--help'], option: '--claudeai' },
    agy: { args: ['acp', '--help'], option: '--login' },
  }
  const check = checks[name as keyof typeof checks]
  if (!check) return true
  try {
    const { stdout } = await commandOutput(file, check.args, {
      cwd: homedir(), env: vendorEnvironment(), signal, timeout: 5000, maxBuffer: 64 * 1024,
      windowsHide: true,
    })
    return stdout.includes(check.option)
  } catch (error) {
    signal.throwIfAborted()
    if (error && typeof error === 'object' && 'killed' in error && error.killed) throw new AuthCheckFailed()
    return false
  }
}

export function cliEnvironment(agent: OnboardingAgent) {
  const env = vendorEnvironment()
  const homeKey = agent === 'codex' ? 'CODEX_HOME' : agent === 'claude' ? 'CLAUDE_CONFIG_DIR' : undefined
  if (homeKey && process.env[homeKey]) env[homeKey] = process.env[homeKey]
  return env
}

/** Claude's ACP adapter can create a session before it has an authenticated provider. */
export async function claudeLoggedIn(cli: string, profile: OnboardingProfile, signal: AbortSignal, env: NodeJS.ProcessEnv = cliEnvironment('claude')) {
  return (await claudeIdentity(cli, profile, signal, env)).state === 'signed-in'
}

async function claudeIdentity(cli: string, profile: OnboardingProfile, signal: AbortSignal, env: NodeJS.ProcessEnv): Promise<ConnectionInfo> {
  let output: string
  try {
    const { stdout } = await commandOutput(cli, ['auth', 'status', '--json'], {
      cwd: homedir(), env: { ...env, PATH: profile.path,
        ...(profile.caFile ? { SSL_CERT_FILE: profile.caFile } : {}) },
      timeout: 10000, maxBuffer: 64 * 1024, signal,
      windowsHide: true,
    })
    output = stdout
  } catch (error) {
    signal.throwIfAborted()
    if (error && typeof error === 'object' && 'killed' in error && error.killed) throw error
    if (!error || typeof error !== 'object' || !('stdout' in error) || typeof error.stdout !== 'string')
      throw new AuthCheckFailed()
    // The official CLI returns JSON and status 1 when it has no login.
    output = error.stdout
  }
  try {
    const state: unknown = JSON.parse(output)
    if (typeof state === 'object' && state !== null && 'loggedIn' in state && typeof state.loggedIn === 'boolean')
      return state.loggedIn ? { state: 'signed-in', ...publicEmail('email' in state ? state.email : undefined) } : { state: 'signed-out' }
  } catch {
    // Do not pass raw CLI diagnostics through RPC.
  }
  throw new AuthCheckFailed()
}

// CLI status is distinct from the ACP handshake. Keep all raw account details on the Host.
async function signedIn(agent: OnboardingAgent, cli: string, profile: OnboardingProfile, signal: AbortSignal) {
  if (agent === 'claude') return claudeLoggedIn(cli, profile, signal)
  const args = agent === 'codex' ? ['login', 'status'] : ['login', '--status']
  try {
    await commandOutput(cli, args, {
      cwd: homedir(), env: { ...cliEnvironment(agent), PATH: profile.path,
        ...(profile.caFile ? { SSL_CERT_FILE: profile.caFile } : {}) },
      timeout: 10000, maxBuffer: 64 * 1024, signal,
      windowsHide: true,
    })
    return true
  } catch (cause) {
    signal.throwIfAborted()
    const error = cause as { code?: number; stdout?: string; stderr?: string }
    if (error.code === 1 && /not (?:logged|signed) in/i.test([error.stdout, error.stderr].join(' '))) return false
    throw new AuthCheckFailed()
  }
}

// A configured Codex provider (including CC Switch) can be used without
// an OpenAI account. Only the top-level provider declaration is a hint.
// No config values or credentials are sent to the browser.
async function cliState(agent: OnboardingAgent, cli: string, profile: OnboardingProfile, signal: AbortSignal): Promise<LoginState> {
  if (agent === 'codex') {
    const file = join(process.env.CODEX_HOME || join(home, '.codex'), 'config.toml')
    try {
      if ((await stat(file)).size < 1024 * 1024) {
        const top = (await readFile(file, { encoding: 'utf8', signal })).split(/^\s*\[/m)[0] ?? ''
        const provider = top.match(/^\s*model_provider\s*=\s*["']([\w.-]+)["']\s*(?:#.*)?$/m)?.[1]
        if (provider && provider !== 'openai') return 'provider'
      }
    } catch { signal.throwIfAborted() }
  }
  return await signedIn(agent, cli, profile, signal) ? 'signed-in' : 'signed-out'
}

export async function inspectLogin(agent: OnboardingAgent): Promise<LoginState> {
  try {
    hostTarget()
    const signal = AbortSignal.timeout(12000)
    const cli = await existingComponent(agent === 'antigravity' ? 'agy' : agent, signal, true)
    if (!cli) return 'not-installed'
    const caFile = agent === 'antigravity' ? await certificateFile() : undefined
    const profile = { command: cli, args: [], path: [dirname(cli), hostPath].join(delimiter),
      ...(caFile ? { caFile } : {}) }
    return await cliState(agent, cli, profile, signal)
  } catch {
    return 'unknown'
  }
}

/** Node's official roots also support native vendor CLIs on slim images lacking a system bundle. */
let ca: Promise<string | undefined> | undefined
function certificateFile() {
  return ca ??= resolveCertificateFile().catch(error => {
    ca = undefined
    throw error
  })
}

async function resolveCertificateFile() {
  if (process.env.SSL_CERT_FILE) return process.env.SSL_CERT_FILE
  // Windows vendor CLIs can use their native/system trust store.
  if (windows) return
  for (const standardPath of ['/etc/ssl/certs/ca-certificates.crt', '/etc/ssl/cert.pem']) {
    try {
      await access(standardPath, constants.R_OK)
      return
    } catch {
      // Probe the next standard CA location.
    }
  }
  const path = join(installRoot, 'node-ca.pem')
  await mkdir(installRoot, { recursive: true, mode: 0o700 })
  const staging = await mkdtemp(join(installRoot, '.ca-'))
  try {
    await writeFile(join(staging, 'ca.pem'), getCACertificates('bundled').join('\n'), { mode: 0o600 })
    await rename(join(staging, 'ca.pem'), path)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
  return path
}

export async function installAgent(agent: OnboardingAgent, signal: AbortSignal, report: Report = () => {}): Promise<{
  cli: string
  profile: OnboardingProfile
}> {
  const target = hostTarget()
  // Install the adapter first so its CLI can be reused. Large npm extractions
  // must not overlap on a 1 GiB Mothership workbench.
  const command = await component(agent === 'antigravity' ? 'agy'
    : agent === 'codex' ? 'codex-acp' : 'claude-agent-acp', target, signal, report)
  const cli = agent === 'antigravity' ? command : await component(agent, target, signal, report)
  const caFile = await certificateFile()
  signal.throwIfAborted()
  const profile: OnboardingProfile = {
    command: windows && extname(command) === '.js' ? process.execPath : command,
    args: agent === 'antigravity' ? ['acp'] : windows && extname(command) === '.js' ? [command] : [],
    path: [...new Set([dirname(cli), dirname(command), hostPath])].join(delimiter),
    ...(agent === 'codex' ? { codexPath: cli } : {}),
    ...(agent === 'claude' ? { claudePath: cli } : {}),
    ...(caFile === undefined ? {} : { caFile }),
  }
  // A status command can be unavailable even when a custom provider works.
  // Preparation never launches an interactive flow or fails on a login check.
  try {
    report({ stage: 'check' })
    profile.loginState = await cliState(agent, cli, profile, signal)
  } catch {
    signal.throwIfAborted()
    profile.loginState = 'unknown'
  }
  return { cli, profile }
}

// This identity is shown only to the owner, never stored in the shared profile name.
function publicEmail(value: unknown): { email?: string } {
  return typeof value === 'string' && value.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)
    ? { email: value } : {}
}

async function codexIdentity(cli: string, env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<ConnectionInfo> {
  const child = spawn(cli, ['app-server'], {
    cwd: homedir(), env, signal, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  })
  child.on('error', () => {})
  child.stdin.on('error', () => {})
  const lines = createInterface({ input: child.stdout })
  const send = (method: string, id?: number, params?: object) =>
    child.stdin.write(JSON.stringify({ method, id, params }) + '\n')
  try {
    send('initialize', 1, { clientInfo: { name: 'dsh_acp_adapter', version: '1' } })
    let bytes = 0
    for await (const line of lines) {
      bytes += line.length
      if (bytes > 512 * 1024) break
      if (!line.trim()) continue
      const msg = JSON.parse(line)
      if (msg.method) continue
      if (msg.id === 1 && msg.result) {
        send('initialized')
        send('account/read', 2, { refreshToken: false })
      }
      if (msg.id !== 2) continue
      const account = msg.result?.account
      if (account === null) return { state: 'signed-out' }
      if (account?.type === 'apiKey') return { state: 'provider' }
      if (account?.type !== 'chatgpt') break
      const plan = account.planType
      return { state: 'signed-in', ...publicEmail(account.email),
        ...(typeof plan === 'string' && /^[a-z0-9_-]{1,40}$/i.test(plan) && plan !== 'unknown' ? { plan } : {}) }
    }
    return { state: signal.aborted ? 'timeout' : 'unknown' }
  } finally {
    lines.close()
    child.stdin.destroy()
    if (child.exitCode === null) child.kill()
  }
}

export async function inspectIdentity(agent: OnboardingAgent, profile: OnboardingProfile, isolated?: Record<string, string>): Promise<ConnectionInfo> {
  const signal = AbortSignal.timeout(12000)
  try {
    const cli = agent === 'codex' ? profile.codexPath : agent === 'claude' ? profile.claudePath : profile.command
    if (!cli || !await executable(cli)) return { state: 'not-installed' }
    if (!isolated && agent === 'codex') {
      const state = await cliState(agent, cli, profile, signal)
      if (state !== 'signed-in') return { state }
    }
    const env = { ...cliEnvironment(agent), PATH: profile.path, ...isolated,
      ...(profile.caFile ? { SSL_CERT_FILE: profile.caFile } : {}) }
    if (agent === 'codex') return await codexIdentity(cli, env, signal)
    if (agent === 'claude') return await claudeIdentity(cli, profile, signal, env)
    const { stdout, stderr } = await commandOutput(cli, ['login', '--status'], {
      cwd: homedir(), env, signal, windowsHide: true, maxBuffer: 64 * 1024,
    })
    return { state: 'signed-in', ...publicEmail((stdout + ' ' + stderr).match(/[\w.+-]+@[\w.-]+\.[A-Za-z]+/)?.[0]) }
  } catch (error) {
    if (signal.aborted || (error && typeof error === 'object' && 'killed' in error && error.killed)) return { state: 'timeout' }
    const e = error as { code?: number; stdout?: string; stderr?: string }
    if (e.code === 1 && /not (?:logged|signed) in/i.test([e.stdout, e.stderr].join(' '))) return { state: 'signed-out' }
    return { state: 'unknown' }
  }
}

export async function inspectDefault(agent: OnboardingAgent): Promise<ConnectionInfo> {
  const signal = AbortSignal.timeout(12000)
  try {
    const cli = await existingComponent(agent === 'antigravity' ? 'agy' : agent, signal, true)
    if (!cli) return { state: 'not-installed' }
    const caFile = await certificateFile()
    return await inspectIdentity(agent, { command: cli, path: [dirname(cli), hostPath].join(delimiter), args: [],
      ...(caFile ? { caFile } : {}), ...(agent === 'codex' ? { codexPath: cli } : { claudePath: cli }) })
  } catch { return { state: signal.aborted ? 'timeout' : 'unknown' } }
}
