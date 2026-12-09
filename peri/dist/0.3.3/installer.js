import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, createReadStream, createWriteStream } from 'node:fs'
import { access, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'

export const PERI_VERSION = '5.6.5'
export const DEFAULT_DOWNLOAD_BASE = 'https://github-proxy-5ad00a.netlify.app/konghayao/peri/releases/download'

const releaseTag = 'agent-v' + PERI_VERSION
// Independent of the mirror. Values are from the official GitHub release's per-asset SHA-256 files.
const assets = {
  'linux-arm64': { name: 'peri-linux-aarch64.tar.gz', digest: 'ceed8200d459924fe3efc8cb251cf0ca3ec92225b946b36a256c3097c467ea1b' },
  'linux-x64': { name: 'peri-linux-x86_64.tar.gz', digest: 'fe852956636e3516b63414238808d5bd6dfa55fe4c58ba2d963444fd7046273f' },
  'darwin-arm64': { name: 'peri-macos-aarch64.tar.gz', digest: '20eb16165a59039257ac98c892ecbb9b830a28074d125ea76518f8c785e53a9e' },
  'darwin-x64': { name: 'peri-macos-x86_64.tar.gz', digest: '8ebd3b80216299a4bcdb2dd73bb4eb087c38072bb3b355aec3bead203dba415d' },
}
const pending = new Map()
const execute = promisify(execFile)
const maxArchiveBytes = 128 * 1024 * 1024

/** Resolve, verify and expose Peri on the DSH Host PATH. */
export async function periExecutable(config) {
  if (config.executable) return config.executable
  const managedRoot = join(config.stateDir, 'runtime')
  const installed = await findPeriOnPath(process.env.PATH, config.workspaceRoot, managedRoot)
  if (installed) {
    await exposePeriOnPath(installed, process.env, config.workspaceRoot)
    return installed
  }

  const asset = assets[process.platform + '-' + process.arch]
  if (!asset) throw new Error('当前平台不支持自动安装 Peri。请配置 DSH_PERI_EXECUTABLE。')
  const url = config.downloadBase + '/' + releaseTag + '/' + asset.name
  const executable = await installPeriRelease(join(managedRoot, releaseTag), asset, () =>
    fetch(url, { signal: AbortSignal.timeout(120_000) }))
  await verifyVersion(executable)
  await exposePeriOnPath(executable, process.env, config.workspaceRoot)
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
  await verifyVersion('peri', env.PATH)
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

async function verifyVersion(executable, path = '/usr/local/bin:/usr/bin:/bin') {
  const { stdout } = await execute(executable, ['--version'], {
    cwd: '/', env: { PATH: path, LANG: 'C' }, timeout: 5000, maxBuffer: 4096,
  })
  if (stdout.trim() !== 'peri ' + PERI_VERSION) throw new Error('此插件要求 Peri ' + PERI_VERSION + '。')
}

/** Coalesce downloads inside one Host. Atomic publication also handles independent Hosts using the same state. */
export function installPeriRelease(runtimeDir, asset, download) {
  const directory = join(runtimeDir, asset.name.replace(/\.tar\.gz$/, ''))
  const jobKey = directory + ':' + asset.digest
  let installation = pending.get(jobKey)
  if (!installation) {
    installation = install(runtimeDir, directory, asset, download).finally(() => pending.delete(jobKey))
    pending.set(jobKey, installation)
  }
  return installation
}

async function cachedExecutable(directory, digest) {
  let type
  try {
    type = await lstat(directory)
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
  const executable = join(directory, 'peri')
  try {
    if (!type.isDirectory()) throw new Error()
    const [archiveDigest, binaryDigest] = (await readFile(join(directory, 'release.sha256'), 'utf8')).trim().split('\n')
    if (archiveDigest !== digest ||
        !(await lstat(executable)).isFile() ||
        !(await lstat(join(directory, 'peri-resources'))).isDirectory()) throw new Error()
    await access(executable, constants.X_OK)
    if (await hashFile(executable) !== binaryDigest) throw new Error()
  } catch {
    throw new Error('Peri 本地安装不完整。请移走状态目录中对应的 runtime 版本目录后重试，或配置 DSH_PERI_EXECUTABLE。')
  }
  return executable
}

async function install(runtimeDir, directory, asset, download) {
  const existing = await cachedExecutable(directory, asset.digest)
  if (existing) return existing
  await mkdir(runtimeDir, { recursive: true, mode: 0o700 })
  const stage = await mkdtemp(join(runtimeDir, '.download-'))
  const archive = join(stage, 'release.tar.gz')
  const unpacked = join(stage, 'unpacked')
  try {
    const digest = await downloadArchive(download, archive)
    if (digest !== asset.digest) throw new Error('Peri 发布包 SHA-256 校验失败。')
    await mkdir(unpacked, { mode: 0o700 })
    try {
      await execute('/usr/bin/tar', ['-xzf', archive, '-C', unpacked, '--no-same-owner', '--no-same-permissions'],
        { cwd: stage, env: { PATH: '/usr/bin:/bin', LANG: 'C' }, timeout: 30_000, maxBuffer: 64 * 1024 })
    } catch {
      throw new Error('无法解包 Peri 发布包。请检查 DSH Host 的 tar 和状态目录权限。')
    }
    const binaryDigest = await hashFile(join(unpacked, 'peri'))
    await writeFile(join(unpacked, 'release.sha256'), digest + '\n' + binaryDigest + '\n', { mode: 0o600 })
    await cachedExecutable(unpacked, asset.digest)
    try {
      await rename(unpacked, directory)
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error
    }
    return await cachedExecutable(directory, asset.digest)
  } finally {
    await rm(stage, { force: true, recursive: true })
  }
}

async function downloadArchive(download, path) {
  let response
  try {
    response = await download()
  } catch {
    throw new Error('无法连接 Peri 下载镜像。请检查 DSH Host 网络或配置 DSH_PERI_DOWNLOAD_BASE_URL。')
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error('Peri 下载镜像返回 HTTP ' + response.status + '。请检查 DSH_PERI_DOWNLOAD_BASE_URL。')
  }
  const hash = createHash('sha256')
  let size = 0
  const measure = new Transform({
    transform(chunk, _encoding, complete) {
      size += chunk.length
      if (size > maxArchiveBytes) return complete(new Error('Peri 发布包超过大小限制。'))
      hash.update(chunk)
      complete(null, chunk)
    },
  })
  try {
    await pipeline(response.body, measure, createWriteStream(path, { flags: 'wx', mode: 0o600 }))
  } catch (error) {
    if (size > maxArchiveBytes) throw error
    throw new Error('Peri 发布包下载未完成。请检查镜像连接和 DSH Host 状态目录。')
  }
  return hash.digest('hex')
}

async function hashFile(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}
