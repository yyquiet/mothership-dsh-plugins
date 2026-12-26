import { glyphStyles } from './src/glyphs'
import { name } from './package.json'
import { assets } from '../console-extensions/orbital-theme/art'

// Reuse just the Agent illustration. The managed host already delivers the scene.
const css = (await Bun.file('src/orbital.css').text()).replace('AGENT_URL', assets.agent)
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
