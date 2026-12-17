import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join, win32 } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tempWriteSid, workspaceWriteSid } from '@deepseek-ai/dsh-sandbox-windows-acl'
import { confinePeri } from '../dist/0.3.3/sandbox.js'
import * as runtime from '../dist/0.3.3/runtime.js'
import * as installer from '../dist/0.3.3/installer.js'

const fixture = realpathSync.native(mkdtempSync(join(tmpdir(), 'peri-acl-')))
test.after(() => rmSync(fixture, { recursive: true, force: true }))
const cwd = mkdtempSync(join(fixture, 'project-'))
const home = mkdtempSync(join(fixture, 'private home-'))
const temp = join(tmpdir(), 'dsh-abc123')
const argv = [join(tmpdir(), 'peri.exe'), 'acp', '--cwd', cwd, '--settings-stdin']
const host = { platform: 'win32', release: '10.0.26100' }
const runner = fileURLToPath(import.meta.resolve('@deepseek-ai/dsh-sandbox-windows-acl/runner'))
const policy = mode => runtime.filePolicy({id:'s', snapshotEvents:()=>[{type:'sandbox/mode',data:{mode}}]}, cwd, home)
const wrap = root => [process.execPath, runner, '--workspace', root, '--temp', temp, '--mode', 'workspace-write',
  '--write-sid', workspaceWriteSid(root), '--temp-write-sid', tempWriteSid(temp), '--', ...argv]
const check = (command, mode = 'workspace-write', strict = false) => confinePeri({
  async confine() { return { enforcement: 'partial', argv: command } },
}, argv, policy(mode), undefined, { ...host, requireFull: strict })

test('Windows ACL keeps the native wrapper and grants only the private HOME as an extra root', async () => {
  const cmd = wrap(cwd)
  const result = await check(cmd)
  assert.equal(result.argv, cmd)
  assert.match(result.warning, /Windows ACL/)
  const actions = []
  const grant = result.grantHome({ create(sid) {
    assert.equal(sid, tempWriteSid(temp))
    return { add(path) { actions.push(path) }, dispose() { actions.push('dispose') } }
  } })
  grant.dispose()
  assert.deepEqual(actions,[home,'dispose'])
  const failure = new Error('ACL preparation failed')
  let revoked = false
  assert.throws(() => result.grantHome({ create() {
    return { add() { throw failure }, dispose() { revoked = true } }
  } }), failure)
  assert.equal(revoked, true)
  assert.equal((await check(wrap(home), 'read-only')).grantHome, undefined)
})

test('Windows ACL rejects tampered commands, mismatched grants and strict mode', async () => {
  const cmd = wrap(cwd)
  for (const index of [0,1,3,5,7,9,11,13,16]) {
    await assert.rejects(check(cmd.with(index, cmd[index] + 'x')), /partial/)
  }
  await assert.rejects(check(cmd.with(5, cwd).with(11, tempWriteSid(cwd))), /partial/)
  await assert.rejects(check([...cmd,'extra']), /partial/)
  await assert.rejects(check(cmd, 'read-only'), /partial/)
  await assert.rejects(check(cmd, 'workspace-write', true), /full/)
})

test('Windows child uses private state, trusted tools and PowerShell without inheriting host secrets', () => {
  const dir = 'C:\\Peri Home'
  const env = runtime.windowsEnvironment('C:\\Peri\\peri.exe', dir, 'C:\\ca.pem', {SystemRoot:'C:\\Windows', SECRET:'no'})
  assert.equal(env.PERI_MACHINE_ID,win32.basename(dir))
  assert.equal(env.USERPROFILE,dir)
  assert.equal(env.HOME,dir)
  assert.equal(env.GIT_DIR,'NUL')
  assert.equal(env.SECRET,undefined)
  assert.equal(win32.dirname(env.RUST_LOG_FILE),dir)
  assert.ok(env.PATH.split(';').includes('C:\\Windows\\System32\\WindowsPowerShell\\v1.0'))
  if (process.platform === 'win32') {
    assert.match(runtime.FOREGROUND_GIT, /\$env:GIT_DIR/)
    assert.equal(runtime.displayShellCommand(runtime.FOREGROUND_GIT+'dir'),'dir')
  }
})

test('only the pinned Windows x64 ZIP is eligible for automatic installation', () => {
  assert.deepEqual(installer.releaseAsset('win32','x64'), {
    name:'peri-windows-x86_64.zip', digest:'149c41600a5361ccfe1478f0c2abe031196ba2c176849b01bc10a77180f0e821'
  })
  assert.equal(installer.releaseAsset('win32','arm64'),undefined)
})

const dll = 'VCRUNTIME140.dll'
const dllDigest = '79fff492268d30dd8a9b0d36ad40f9fb1128fe9c94f3b1fb5059f31a38584055'
const sha256 = data => createHash('sha256').update(data).digest('hex')
test('plugin bundles the original Microsoft x64 runtime and leaves explicit installations alone', async () => {
  const bytes = await readFile(new URL('../vendor/win32-x64/' + dll, import.meta.url))
  assert.equal(sha256(bytes), dllDigest)
  assert.equal(bytes.readUInt16LE(bytes.readUInt32LE(0x3c) + 4), 0x8664)
  const executable = join(fixture, 'custom.exe')
  assert.equal(await installer.periExecutable({ executable }), executable)
  await assert.rejects(stat(join(fixture, dll)), { code: 'ENOENT' })
})

test('verified Windows ZIP installs once, keeps resources and rejects a changed executable', {
  skip: !process.env.DSH_PERI_TEST_ZIP && 'Set DSH_PERI_TEST_ZIP to the official Windows ZIP'
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'peri zip-'))
  t.after(() => rm(root, {recursive:true,force:true}))
  const asset = installer.releaseAsset('win32','x64')
  const install = download => installer.installPeriRelease(root,asset,download)
  const exe = await install(async () => new Response(await readFile(process.env.DSH_PERI_TEST_ZIP)))
  const dir = dirname(exe)
  const runtime = join(dir, dll)
  assert.equal(exe, join(dir, 'peri.exe'))
  assert.equal(sha256(await readFile(runtime)), dllDigest)
  assert.ok((await stat(join(dir, 'peri-resources'))).isDirectory())
  assert.equal(await install(assert.fail), exe)
  // Old versions allowed a manually installed DLL next to the cached exe.
  const legacy = join(root, 'peri-windows-x86_64')
  await rename(dir, legacy)
  await writeFile(join(legacy, dll), 'manual')
  assert.equal(await install(assert.fail), exe)
  assert.equal(await readFile(join(legacy, dll), 'utf8'), 'manual')
  assert.equal(sha256(await readFile(runtime)), dllDigest)
  const original = await readFile(runtime)
  await writeFile(runtime, 'tampered')
  await assert.rejects(install(assert.fail), /VCRUNTIME140/)
  await writeFile(runtime, original)
  await writeFile(exe,'bad')
  await assert.rejects(install(assert.fail),/不完整/)
})

test('missing Windows DLL reports runtime guidance for signed and unsigned status codes only', () => {
  for (const code of [0xc0000135, 0xc0000135 | 0]) {
    const error = installer.versionCheckError({code}, 'win32')
    assert.match(error.message, /0xC0000135/)
    assert.match(error.message, /Visual C\+\+.*x64/)
  }
  assert.doesNotMatch(installer.versionCheckError({code:'EPERM'}, 'win32').message, /Visual C/)
  assert.doesNotMatch(installer.versionCheckError({code:0xc0000135}, 'linux').message, /Visual C/)
})
