import assert from 'node:assert/strict'
import test from 'node:test'
import { agyReleaseFormat, hostTarget, UnsupportedHost, vendorEnvironment, windowsPackageFiles } from '../src/install.ts'

test('Windows x64 and ARM64 select the published targets; x86 and unsupported hosts are rejected', () => {
  assert.equal(hostTarget('win32', 'x64'), 'windows_amd64')
  assert.equal(hostTarget('win32', 'arm64'), 'windows_arm64')
  assert.equal(hostTarget('darwin', 'arm64'), 'darwin_arm64')
  assert.throws(() => hostTarget('win32', 'ia32'), UnsupportedHost)
  assert.throws(() => hostTarget('freebsd', 'x64'), UnsupportedHost)
})

test('Windows resolves the pinned native binaries and ACP JS entry without a .cmd shell', () => {
  const prefix = 'C:\\Users\\Test User\\AppData\\Local\\Mothership'
  const [codex, nested] = windowsPackageFiles('codex', prefix, 'x64')
  assert.equal(codex, prefix + '\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe')
  assert.match(nested, /\\codex\\node_modules\\@openai\\codex-win32-x64\\/)
  assert.match(windowsPackageFiles('codex', prefix, 'arm64')[0], /\\aarch64-pc-windows-msvc\\bin\\codex\.exe$/)
  assert.deepEqual(windowsPackageFiles('claude', prefix, 'arm64'),
    [prefix + '\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe'])
  assert.deepEqual(windowsPackageFiles('claude-agent-acp', prefix, 'x64'),
    [prefix + '\\node_modules\\@agentclientprotocol\\claude-agent-acp\\dist\\index.js'])
  assert.match(windowsPackageFiles('codex-acp', prefix, 'x64')[0], /codex-acp\\dist\\index\.js$/)
})

test('Windows login gets its profile and system paths without unrelated credentials', () => {
  const env = vendorEnvironment({
    Path: 'C:\\Windows\\System32', SystemRoot: 'C:\\Windows', USERPROFILE: 'C:\\Users\\Test User',
    LOCALAPPDATA: 'C:\\Users\\Test User\\AppData\\Local', ComSpec: 'C:\\Windows\\System32\\cmd.exe',
    TEMP: 'C:\\Temp', OPENAI_API_KEY: 'private', MOTHERSHIP_TOKEN: 'private',
  }, true)
  assert.equal(env.PATH, 'C:\\Windows\\System32')
  assert.equal(env.SYSTEMROOT, 'C:\\Windows')
  assert.equal(env.USERPROFILE, 'C:\\Users\\Test User')
  assert.equal(env.LOCALAPPDATA, 'C:\\Users\\Test User\\AppData\\Local')
  assert.equal(env.COMSPEC, 'C:\\Windows\\System32\\cmd.exe')
  assert.equal(env.TEMP, 'C:\\Temp')
  assert.ok(!Object.values(env).includes('private'))
})

test('Antigravity accepts the matching Windows executable and requires the official origin and a digest', () => {
  const base = 'https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.32/'
  const sha512 = 'A'.repeat(128)
  for (const [arch, asset] of [['amd64', 'x64'], ['arm64', 'arm64']]) {
    const url = base + 'cli_windows_' + asset + '.exe'
    const result = agyReleaseFormat('windows_' + arch, { url, sha512 })
    assert.equal(result.url.href, url)
    assert.equal(result.name, 'agy.exe')
    assert.equal(result.sha512, sha512.toLowerCase())
    assert.ok(result.maxBytes > 310_732_544)
  }
  const bad = (url, digest = sha512) => agyReleaseFormat('windows_amd64', { url, sha512: digest })
  assert.throws(() => bad(base + 'cli_windows_arm64.exe'))
  assert.throws(() => bad(base + 'cli_windows_x64.tar.gz'))
  assert.throws(() => bad('https://example.com/cli_windows_x64.exe'))
  assert.throws(() => bad(base + 'cli_windows_x64.exe', 'not-a-digest'))
  assert.equal(agyReleaseFormat('linux_amd64', { url: base + 'cli_linux_x64.tar.gz', sha512 }).name, 'dist.tar.gz')
})
