import { glyphStyles } from './src/glyphs'
import { name } from './package.json'

// Use the original artwork at build time. No remote assets or extra runtime packages.
const art = async file => 'data:image/webp;base64,' + Buffer.from(await Bun.file(
  '../console-extensions/archive/issue-8/mothership-' + file + '.webp'
).arrayBuffer()).toString('base64')
const css = (await Bun.file('src/orbital.css').text())
  .replace('DECK_URL', await art('deck')).replace('SQUAD_URL', await art('squad'))
const compass = await Bun.file('src/compass.svg').text()
const workspace = (await Bun.file('src/workspace.css').text())
  .replace('COMPASS_URL', 'data:image/svg+xml,' + encodeURIComponent(compass))
const result = await Bun.build({
  entrypoints: ['src/client.jsx'], target: 'browser', format: 'cjs', external: ['react', 'react-dom'],
  jsx: { runtime: 'classic', factory: 'React.createElement', fragment: 'React.Fragment' },
  define: {
    ORBITAL_STYLES: JSON.stringify(css + await Bun.file('src/conversation.css').text() + workspace + glyphStyles()),
  },
})
if (!result.success) throw new AggregateError(result.logs)
const license = await Bun.file('src/lucide.LICENSE').text()
await Bun.write('client.js', `/*! Lucide icons
${license}*/
window.__ModuleLoader__.load({id:${JSON.stringify(name)},factory:require=>{
const module={exports:{}};const exports=module.exports;
${await result.outputs[0].text()}
return module.exports;}});\n`)
