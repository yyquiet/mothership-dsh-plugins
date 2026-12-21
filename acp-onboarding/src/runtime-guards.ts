import { realpathSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// Use the filesystem's own case and separator rules. Never lowercase a whole
// path (Windows and macOS can both have case-sensitive directories).
export function stateDirectory(path: string): string {
  if (!isAbsolute(path) || (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(path))) return path
  try {
    const canonical = realpathSync.native(path)
    return statSync(canonical).isDirectory() ? canonical : path
  } catch {
    return path
  }
}

// Only wait for publication of the same live session. Admission still checks
// the open step and message IDs. Never retry a prompt or load a disk session.
export async function awaitLiveSession<T>(read: () => T | undefined, signal?: AbortSignal) {
  for (const ms of [20, 50, 100]) {
    await delay(ms, undefined, { signal })
    const session = read()
    if (session !== undefined) return session
  }
  return undefined
}
