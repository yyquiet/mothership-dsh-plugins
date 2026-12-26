import { glyphStyles } from './src/glyphs'
import { name } from './package.json'

// Keep artwork in this bundle so builds and runtime need no other package.
async function webp(name) {
  const bytes = await Bun.file('src/' + name + '.webp').bytes()
  return 'data:image/webp;base64,' + Buffer.from(bytes).toString('base64')
}
const palette = await Bun.file('src/palette.css').text()
const css = (await Bun.file('src/orbital.css').text())
  .replace('SCENE_URL', await webp('scene'))
  .replace('AGENT_URL', await webp('agent'))
const compass = await Bun.file('src/compass.svg').text()
const workspace = (await Bun.file('src/workspace.css').text())
  .replace('COMPASS_URL', 'data:image/svg+xml,' + encodeURIComponent(compass))
const result = await Bun.build({
  entrypoints: ['src/client.jsx'], target: 'browser', format: 'cjs', external: ['react', 'react-dom'],
  jsx: { runtime: 'classic', factory: 'React.createElement', fragment: 'React.Fragment' },
  define: {
    ORBITAL_STYLES: JSON.stringify(palette + css + await Bun.file('src/conversation.css').text() + workspace + glyphStyles()),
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
