import { periExecutable } from './installer.js'
import { prepareRuntimeDirectory, profileStateDir, readRuntimeConfig } from './runtime.js'

export const name = 'dsh-peri-bootstrap'

/** Warm the shared runtime on Host activation without delaying DSH startup. */
export function apply(ctx) {
  ctx.effect(() => {
    if (process.env.DSH_PERI_EXECUTABLE) return
    const profile = ctx.get('profileContext')
    const stateDir = profileStateDir(profile?.home)
    if (!stateDir && process.env.DSH_PERI_STATE_DIR === undefined) return
    let active = true
    Promise.resolve().then(() => {
      const config = readRuntimeConfig(process.env, { stateDir, workspaceRoot: profile?.cwd })
      return periExecutable(prepareRuntimeDirectory(config, profile?.cwd))
    }).catch(error => {
      if (active) ctx.logger.warn(error.message)
    })
    return () => { active = false }
  })
}
