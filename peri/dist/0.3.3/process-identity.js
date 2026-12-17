import { readFileSync } from 'node:fs'

/** Linux uses start ticks. Elsewhere conservatively refuse takeover while the PID exists. */
export function processStart(pid) {
  if (process.platform === 'win32' || process.platform === 'darwin') {
    if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('Peri 进程编号无效。')
    try { process.kill(pid, 0) } catch (error) {
      if (error.code === 'ESRCH') return undefined
      throw error
    }
    return process.platform + ':' + pid
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
}
export function processAlive(pid, start) {
  if ((process.platform === 'win32' || process.platform === 'darwin') && start !== process.platform + ':' + pid) {
    throw new Error('无法确认 Peri 旧进程身份，不能安全恢复。')
  }
  const current = processStart(pid)
  return current !== undefined && current === start
}
export function hostIdentity() {
  const start = processStart(process.pid)
  if (!start) throw new Error('无法确认 Peri 执行器身份，不能安全恢复会话。')
  return { pid: process.pid, start }
}
