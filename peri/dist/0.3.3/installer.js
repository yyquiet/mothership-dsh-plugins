import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { access, copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { downloadArchive } from './download.js'

export const PERI_VERSION = '5.6.5'
export const DEFAULT_DOWNLOAD_BASE = 'https://github-proxy-5ad00a.netlify.app/konghayao/peri/releases/download'

const releaseTag = 'agent-v' + PERI_VERSION
// Independent of the mirror. Values are from the official GitHub release's per-asset SHA-256 files.
const assets = {
  'win32-x64': { name: 'peri-windows-x86_64.zip', digest: '149c41600a5361ccfe1478f0c2abe031196ba2c176849b01bc10a77180f0e821' },
  'linux-arm64': { name: 'peri-linux-aarch64.tar.gz', digest: 'ceed8200d459924fe3efc8cb251cf0ca3ec92225b946b36a256c3097c467ea1b' },
  'linux-x64': { name: 'peri-linux-x86_64.tar.gz', digest: 'fe852956636e3516b63414238808d5bd6dfa55fe4c58ba2d963444fd7046273f' },
  'darwin-arm64': { name: 'peri-macos-aarch64.tar.gz', digest: '20eb16165a59039257ac98c892ecbb9b830a28074d125ea76518f8c785e53a9e' },
  'darwin-x64': { name: 'peri-macos-x86_64.tar.gz', digest: '8ebd3b80216299a4bcdb2dd73bb4eb087c38072bb3b355aec3bead203dba415d' },
}
export function releaseAsset(platform, arch) {
  return assets[platform + '-' + arch]
}
const windows = process.platform === 'win32'
const pending = new Map()
const execute = promisify(execFile)

/** Resolve, verify and expose Peri on the DSH Host PATH. */
export async function periExecutable(config) {
  if (config.executable) return config.executable
  const managedRoot = join(config.stateDir, 'runtime')
  // POSIX uid/mode checks cannot establish trust in Windows PATH entries.
  const installed = !windows && await findPeriOnPath(process.env.PATH, config.workspaceRoot, managedRoot)
  if (installed) {
    await exposePeriOnPath(installed, process.env, config.workspaceRoot)
    return installed
  }

  const asset = releaseAsset(process.platform, process.arch)
  if (!asset) throw new Error('当前平台不支持自动安装 Peri。请配置 DSH_PERI_EXECUTABLE。')
  const url = config.downloadBase + '/' + releaseTag + '/' + asset.name
  const executable = await installPeriRelease(join(managedRoot, releaseTag), asset, options => fetch(url, options))
  await verifyVersion(executable)
  if (!windows) await exposePeriOnPath(executable, process.env, config.workspaceRoot)
  return executable
}

function pathDirectories(path) {
  return [...new Set((path ?? '').split(delimiter).filter(isAbsolute))]
}

function inside(root, path) {
  if (!root) return false
  const location = relative(root, path)
  return location === '' || (!isAbsolute(location) && location !== '..' && !location.startsWith('..' + sep))
}

function trusted(metadata) {
  const uid = process.getuid?.()
  return (metadata.uid === uid || metadata.uid === 0) && (metadata.mode & 0o022) === 0
}

/** Recognize an existing exact version without running workspace tools or writable symlinks. */
export async function findPeriOnPath(path, workspaceRoot, managedRoot) {
  for (const directory of pathDirectories(path)) {
    const executable = join(directory, 'peri')
    try {
      const resolved = await realpath(executable)
      if (inside(workspaceRoot, executable) || inside(workspaceRoot, resolved) || inside(managedRoot, resolved)) continue
      const metadata = await stat(resolved)
      if (!metadata.isFile() || !trusted(metadata) || !trusted(await stat(dirname(resolved))) ||
          !trusted(await stat(directory))) continue
      await access(resolved, constants.X_OK)
      await verifyVersion(resolved)
      return executable
    } catch {
      // A missing, broken or incompatible command is not a matching installation.
    }
  }
  return undefined
}

/** Preserve existing commands. Use a conventional PATH directory when writable by the DSH Host. */
export async function exposePeriOnPath(executable, env, workspaceRoot) {
  const current = pathDirectories(env.PATH)
  const target = await realpath(executable)
  const home = env.HOME
  const conventional = ['/usr/local/bin']
  if (home && isAbsolute(home)) conventional.push(join(home, '.local', 'bin'), join(home, 'bin'))
  if (await firstPeri(current) !== target) {
    for (const directory of current) {
      if (!conventional.includes(directory)) continue
      try {
        const resolved = await realpath(directory)
        if (inside(workspaceRoot, resolved) || !trusted(await stat(resolved))) continue
        await symlink(target, join(directory, 'peri'))
        break
      } catch {
        // The symlink operation preserves an existing command or a read-only directory.
      }
    }
  }

  // Prefer the verified executable in this Host if another installation comes first.
  if (await firstPeri(current) !== target || (env.PATH ?? '').split(delimiter).some(entry => !isAbsolute(entry))) {
    const directory = dirname(executable)
    env.PATH = [directory, env.PATH].filter(Boolean).join(delimiter)
  }
  const first = await firstPeri(pathDirectories(env.PATH))
  if (first !== target) throw new Error('Peri 未能加入 DSH Host 的 PATH。')
  await verifyVersion('peri', { env: { PATH: env.PATH, LANG: 'C' } })
}

async function firstPeri(directories) {
  for (const directory of directories) {
    const executable = join(directory, 'peri')
    try {
      const candidate = await realpath(executable)
      if (!(await stat(candidate)).isFile()) continue
      await access(candidate, constants.X_OK)
      return candidate
    } catch {
      // PATH lookup proceeds to the next directory.
    }
  }
  return undefined
}

export function versionCheckError(error, platform = process.platform) {
  // STATUS_DLL_NOT_FOUND may be returned as a signed or unsigned exit code.
  if (platform === 'win32' && typeof error.code === 'number' && (error.code >>> 0) === 0xc0000135) {
    return new Error('Peri 缺少依赖的 DLL（0xC0000135）。请先安装或修复 Microsoft Visual C++ 运行库（x64），再重试。', { cause: error })
  }
  return new Error('无法确认 Peri 版本。请检查本地安装或可信启动器。', { cause: error })
}

export async function verifyVersion(executable, options = {}) {
  const env = windows ? { SystemRoot: process.env.SystemRoot, PATH: dirname(executable) }
    : { PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C' }
  const { stdout } = await execute(executable, ['--version'], {
    cwd: windows ? dirname(executable) : '/', env, ...options, windowsHide: true, timeout: 5000, maxBuffer: 4096,
  }).catch(error => { throw versionCheckError(error) })
  if (stdout.trim() !== 'peri ' + PERI_VERSION) throw new Error('此插件要求 Peri ' + PERI_VERSION + '。')
}

const runtimeName = 'VCRUNTIME140.dll'
const runtimeDigest = '79fff492268d30dd8a9b0d36ad40f9fb1128fe9c94f3b1fb5059f31a38584055'
const runtimeSource = new URL('../../vendor/win32-x64/' + runtimeName, import.meta.url)
const needsRuntime = asset => asset.digest === assets['win32-x64'].digest

export async function verifyWindowsRuntime(path = runtimeSource) {
  const info = await lstat(path).catch(error => {
    throw new Error('缺少 VCRUNTIME140.dll，请检查 Peri 插件包或运行时缓存。', { cause: error })
  })
  if (!info.isFile() || await hashFile(path) !== runtimeDigest) {
    throw new Error('VCRUNTIME140.dll 校验失败，已停止启动。请检查 Peri 插件包或运行时缓存。')
  }
}

// Reuse only the three known files from the verified 5.6.5 ZIP, never a DLL
// added by hand. Leave the previous installation intact for rollback.
const legacyFiles = [
  ['peri.exe', 'a0b8ab3610eb5c3653d914738e16313ac056dec3938ca2e401486f85605f180f'],
  ['peri-resources/workflow/31fd86beccaf/package.json', '21658722ce6df79b6f43c3c6dd3c42f0cd4f1128a0fed2553cbbc93f461ba2ce'],
  ['peri-resources/workflow/31fd86beccaf/dist/peri-workflow.js', '31fd86beccaf7d7a9246062dd78361330db76455af66e20d7095b1260c6059ca'],
]

async function reuseWindowsRelease(legacy, unpacked) {
  try {
    if (!(await lstat(legacy)).isDirectory()) return false
    for (const [name, digest] of legacyFiles) {
      const source = join(legacy, name)
      const target = join(unpacked, name)
      if (!(await lstat(source)).isFile()) throw new Error()
      await mkdir(dirname(target), { recursive: true, mode: 0o700 })
      await copyFile(source, target, constants.COPYFILE_EXCL)
      if (await hashFile(target) !== digest) throw new Error()
    }
    return true
  } catch {
    await rm(unpacked, { recursive: true, force: true })
    return false
  }
}

/** Coalesce downloads inside one Host. Atomic publication also handles independent Hosts using the same state. */
export function installPeriRelease(runtimeDir, asset, download) {
  const base = join(runtimeDir, asset.name.replace(/\.(tar\.gz|zip)$/, ''))
  const directory = needsRuntime(asset) ? base + '-vc-' + runtimeDigest.slice(0, 12) : base
  const jobKey = directory + ':' + asset.digest
  let installation = pending.get(jobKey)
  if (!installation) {
    installation = install(runtimeDir, base, directory, asset, download).finally(() => pending.delete(jobKey))
    pending.set(jobKey, installation)
  }
  return installation
}

async function cachedExecutable(directory, asset) {
  let type
  try {
    type = await lstat(directory)
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
  const executable = join(directory, asset.name.endsWith('.zip') ? 'peri.exe' : 'peri')
  try {
    if (!type.isDirectory()) throw new Error()
    const [archiveDigest, binaryDigest] = (await readFile(join(directory, 'release.sha256'), 'utf8')).trim().split('\n')
    if (archiveDigest !== asset.digest ||
        !(await lstat(executable)).isFile() ||
        !(await lstat(join(directory, 'peri-resources'))).isDirectory()) throw new Error()
    // The upstream ZIP carries no POSIX execute bit. Windows checks execution at --version.
    await access(executable, asset.name.endsWith('.zip') ? constants.R_OK : constants.X_OK)
    if (await hashFile(executable) !== binaryDigest) throw new Error()
  } catch {
    throw new Error('Peri 本地安装不完整。请移走状态目录中对应的 runtime 版本目录后重试，或配置 DSH_PERI_EXECUTABLE。')
  }
  if (needsRuntime(asset)) await verifyWindowsRuntime(join(directory, runtimeName))
  return executable
}

async function install(runtimeDir, base, directory, asset, download) {
  const existing = await cachedExecutable(directory, asset)
  if (existing) return existing
  await mkdir(runtimeDir, { recursive: true, mode: 0o700 })
  const stage = await mkdtemp(join(runtimeDir, '.download-'))
  const zip = asset.name.endsWith('.zip')
  const archive = join(stage, zip ? 'release.zip' : 'release.tar.gz')
  const unpacked = join(stage, 'unpacked')
  try {
    if (needsRuntime(asset)) await verifyWindowsRuntime()
    if (!needsRuntime(asset) || !await reuseWindowsRelease(base, unpacked)) {
      await downloadArchive(download, archive)
      const digest = await hashFile(archive)
      if (digest !== asset.digest) throw new Error('Peri 发布包 SHA-256 校验失败。')
      await mkdir(unpacked, { mode: 0o700 })
      try {
        // Windows ships bsdtar with ZIP support. Never resolve an extractor from the workspace.
        const system = process.env.SystemRoot
        if (windows && (!system || !isAbsolute(system))) throw new Error()
        const tar = windows ? join(system, 'System32', 'tar.exe') : '/usr/bin/tar'
        const env = windows ? { SystemRoot: system, PATH: dirname(tar) } : { PATH: '/usr/bin:/bin', LANG: 'C' }
        const args = zip ? ['-xf', archive, '-C', unpacked] : ['-xzf', archive, '-C', unpacked, '--no-same-owner', '--no-same-permissions']
        await execute(tar, args, { cwd: stage, env, windowsHide: true, timeout: 30_000, maxBuffer: 64 * 1024 })
      } catch {
        throw new Error('无法解包 Peri 发布包。请检查 DSH Host 的 tar 和状态目录权限。')
      }
    }
    if (needsRuntime(asset)) await copyFile(runtimeSource, join(unpacked, runtimeName), constants.COPYFILE_EXCL)
    const binaryDigest = await hashFile(join(unpacked, zip ? 'peri.exe' : 'peri'))
    await writeFile(join(unpacked, 'release.sha256'), asset.digest + '\n' + binaryDigest + '\n', { mode: 0o600 })
    await cachedExecutable(unpacked, asset)
    try {
      await rename(unpacked, directory)
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code) && !(windows && error.code === 'EPERM')) throw error
      const published = await cachedExecutable(directory, asset)
      if (!published) throw error
      return published
    }
    return await cachedExecutable(directory, asset)
  } finally {
    await rm(stage, { force: true, recursive: true })
  }
}

async function hashFile(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}
