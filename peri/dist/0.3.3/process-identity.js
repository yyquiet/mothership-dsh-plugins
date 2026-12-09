import { readFileSync } from 'node:fs'

/** Linux start ticks distinguish a live process from a reused PID. Fail closed elsewhere. */
export function processStart(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
}
export function processAlive(pid, start) {
  const current = processStart(pid)
  return current !== undefined && current === start
}
export function hostIdentity() {
  const start = processStart(process.pid)
  if (!start) throw new Error('无法确认 Peri 执行器身份，不能安全恢复会话。')
  return { pid: process.pid, start }
}
