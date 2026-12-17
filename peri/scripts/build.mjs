import { readdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve, join } from 'node:path'
import { verifyWindowsRuntime } from '../dist/0.3.3/installer.js'

await verifyWindowsRuntime()
const root=resolve(import.meta.dirname,'..')
for(const directory of ['src','dist/0.3.3']) for(const entry of readdirSync(join(root,directory))) {
  if(entry.endsWith('.js')) execFileSync(process.execPath,['--check',join(root,directory,entry)],{stdio:'inherit'})
}
const pkg=JSON.parse(readFileSync(join(root,'package.json'),'utf8'))
const patch=JSON.parse(readFileSync(join(root,'patch.json'),'utf8'))
if(!pkg.name || !pkg.version || !patch) throw new Error('Invalid bundle metadata')
console.log(`Validated ${pkg.name}@${pkg.version}; JavaScript is distributed directly.`)
