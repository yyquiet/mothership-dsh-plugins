import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ONBOARDING_AGENTS, ONBOARDING_CATALOG_IDS } from '../src/contract.ts'

const root = fileURLToPath(new URL('../', import.meta.url))
const upstream = 'https://github.com/zaimokuza-yoshiteru/dsh-acp-adapter.git'
const tag = 'v0.2.2-rc.5.7'
const revision = '22feeb5e8bc716250a05e674cf0160193a4a337e'
const output = join(root, 'dist')
const stage = mkdtempSync(join(tmpdir(), 'mothership-acp-build-'))

function run(file, args) {
  execFileSync(file, args, {
    cwd: stage,
    env: { ...process.env, DSH_ACP_PREPACK_NESTED: '1' },
    stdio: 'inherit',
  })
}

function copy(source, destination) {
  copyFileSync(join(root, source), join(stage, destination))
}

try {
  run('git', ['init', '-q'])
  // A local checkout may serve as the fetch source. Only the pinned commit is used.
  run('git', ['fetch', '--quiet', '--depth=1', process.env.DSH_ACP_SOURCE ?? upstream, tag])
  const actual = execFileSync('git', ['rev-parse', 'FETCH_HEAD^{commit}'], { cwd: stage, encoding: 'utf8' }).trim()
  if (actual !== revision) throw new Error(`Unexpected ACP source commit: ${actual}`)
  run('git', ['checkout', '--quiet', '--detach', revision])
  run('git', ['apply', '--check', join(root, 'upstream.patch')])
  run('git', ['apply', join(root, 'upstream.patch')])

  mkdirSync(join(stage, 'src/onboarding'), { recursive: true })
  for (const name of ['contract.ts', 'install.ts', 'connections.ts', 'host-onboarding.ts', 'runtime-guards.ts']) copy('src/' + name, 'src/onboarding/' + name)
  // Embed the three product icons so opening the picker never contacts an external site.
  const icons = Object.fromEntries(Object.keys(ONBOARDING_AGENTS).map(agent => {
    const png = readFileSync(join(root, 'assets', agent + '.png'))
    return [agent, 'data:image/png;base64,' + png.toString('base64')]
  }))
  writeFileSync(join(stage, 'src/client/ui/agent-icons.ts'), 'export const agentIcons = ' + JSON.stringify(icons) + '\n')
  copy('src/connection-ui.ts', 'src/client/ui/connection-ui.ts')
  copy('src/onboarding.ts', 'src/client/ui/MothershipOnboarding.ts')
  copy('src/MothershipOnboarding.module.css', 'src/client/ui/MothershipOnboarding.module.css')


  // Ship only the three registry rows and their corresponding launch metadata.
  const catalogIds = new Set(Object.values(ONBOARDING_CATALOG_IDS))
  const registryFile = join(stage, 'assets/registry/registry.json')
  const registry = JSON.parse(readFileSync(registryFile, 'utf8'))
  registry.agents = registry.agents.filter((agent) => catalogIds.has(agent.id))
  if (registry.agents.length !== catalogIds.size) throw new Error('The pinned ACP registry changed')
  writeFileSync(registryFile, JSON.stringify(registry, null, 2) + '\n')
  const executablesFile = join(stage, 'assets/registry/executables.json')
  const executables = JSON.parse(readFileSync(executablesFile, 'utf8'))
  executables.entries = Object.fromEntries(Object.entries(executables.entries).filter(([id]) => catalogIds.has(id)))
  writeFileSync(executablesFile, JSON.stringify(executables, null, 2) + '\n')

  const local = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const packageFile = join(stage, 'package.json')
  const pkg = JSON.parse(readFileSync(packageFile, 'utf8'))
  pkg.name = local.name
  pkg.version = local.version
  pkg.description = 'Set up Codex, Claude Code, and Antigravity in DSH sessions'
  pkg.files = [...pkg.files.filter(file => !file.startsWith('docs/') && !file.startsWith('assets/readme/')), 'lib/onboarding/**/*.js']
  writeFileSync(packageFile, JSON.stringify(pkg, null, 2) + '\n')
  copy('README.md', 'README.md')
  copy('README.md', 'README.en.md')

  run('pnpm', ['install', '--frozen-lockfile'])
  run('pnpm', ['run', 'build'])
  const tests = ['account-usage.mjs', 'agent-switch.mjs', 'launch.mjs']
  for (const file of tests) copy('test/' + file, file)
  run(process.execPath, ['--experimental-transform-types', '--test', ...tests])
  mkdirSync(output, { recursive: true })
  run('pnpm', ['pack', '--pack-destination', output])
} finally {
  rmSync(stage, { force: true, recursive: true })
}
