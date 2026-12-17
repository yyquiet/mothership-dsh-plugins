import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { release, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

// DSH rc.5 exposes neither backend identity nor ABI in ConfinedArgv. Only accept
// its exact Linux Landlock profile, including the original command and grants.
function matchesLandlock(wrapped, argv, policy) {
  const launcher = wrapped?.[0]
  if (typeof launcher !== 'string' || !isAbsolute(launcher) || basename(launcher) !== 'landlock-run') return false
  const roots = [policy.workspaceRoot, ...policy.additionalWritableRoots]
  return isDeepStrictEqual(wrapped, [
    launcher, '--ro', '/', '--rw', '/dev/null', '--rw', '/tmp',
    ...roots.flatMap(root => ['--rw', root]), '--', ...argv,
  ])
}

// DSH rc.5 ignores additionalWritableRoots for Windows processes. Bind only
// the private Peri HOME to the session's revocable temp SID, never a shared SID.
async function windowsAcl(wrapped, argv, policy, detail) {
  const invalid = () => new Error('DSH Windows ACL 沙箱参数与会话授权不匹配' + detail + '。')
  const temp = wrapped?.[5]
  if (!Array.isArray(wrapped) || typeof temp !== 'string' || !isAbsolute(temp) ||
      dirname(temp) !== tmpdir() || !/^dsh-[a-zA-Z0-9]{6}$/.test(basename(temp)) ||
      !policy.sessionId || policy.mode !== 'workspace-write' || policy.additionalWritableRoots.length > 1) throw invalid()
  const { workspaceWriteSid, tempWriteSid, AclWriteGrant } = await import('@deepseek-ai/dsh-sandbox-windows-acl')
  const runner = fileURLToPath(import.meta.resolve('@deepseek-ai/dsh-sandbox-windows-acl/runner'))
  const root = realpathSync.native(policy.workspaceRoot)
  const sid = tempWriteSid(temp)
  if (!isDeepStrictEqual(wrapped, [
    process.execPath, runner, '--workspace', root, '--temp', temp, '--mode', 'workspace-write',
    '--write-sid', workspaceWriteSid(root), '--temp-write-sid', sid, '--', ...argv,
  ])) throw invalid()
  const [home] = policy.additionalWritableRoots
  return {
    argv: wrapped,
    warning: 'Peri 使用部分生效的 Windows ACL 沙箱' + detail + '。读取不隔离，硬链接可能影响写入边界。',
    grantHome: home ? (Grant = AclWriteGrant) => {
      const grant = Grant.create(sid)
      try {
        grant.add(home)
        return grant
      } catch (error) {
        grant.dispose()
        throw error
      }
    } : undefined,
  }
}

function hostSettings() {
  return {
    platform: process.platform, release: release(),
    requireFull: process.env.DSH_PERI_REQUIRE_FULL_SANDBOX === '1',
  }
}

/** Keep the DSH command intact. Never fall back to launching an unconfined Peri. */
export async function confinePeri(sandbox, argv, policy, signal, host = hostSettings()) {
  const platform = host.platform + ' ' + host.release
  let result
  try {
    result = await sandbox.confine(argv, policy, signal)
  } catch (error) {
    if (error?.code !== 'SANDBOX_UNAVAILABLE') throw error
    throw new Error('DSH 文件沙箱不可用（SANDBOX_UNAVAILABLE，' + platform + '）。请检查宿主的沙箱配置。', { cause: error })
  }
  const enforcement = result?.enforcement
  if (enforcement === 'full') return { argv: result.argv }
  const detail = '（enforcement=' + (enforcement ?? 'unknown') + '，' + platform + '）'
  if (enforcement !== 'partial') throw new Error('无法确认 DSH 文件沙箱状态' + detail + '，已停止启动 Peri。')
  if (host.requireFull) throw new Error('Peri 已配置为仅接受 full 文件沙箱' + detail + '。')

  if (host.platform === 'win32') return windowsAcl(result.argv, argv, policy, detail)

  // 6.7 is the upstream ABI 4 baseline. The release is a compatibility
  // floor, not an ABI probe. DSH must have successfully probed Landlock.
  const version = /^(\d+)\.(\d+)(?:\.|-|$)/.exec(host.release)
  const supported = version && (+version[1] > 6 || (+version[1] === 6 && +version[2] >= 7))
  if (host.platform !== 'linux' || !supported || !matchesLandlock(result.argv, argv, policy)) {
    throw new Error('DSH 文件沙箱仅部分生效' + detail + '。Peri 仅在 Linux 6.7 及以上兼容 DSH 的 Landlock 部分限制，其他环境需要 full。')
  }
  return {
    argv: result.argv,
    warning: 'Peri 使用部分生效的 Landlock 文件沙箱' + detail + '。设备 ioctl 等操作可能不受限制。',
  }
}
