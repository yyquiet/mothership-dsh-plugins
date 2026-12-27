import { beforeAll, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { resolve } from 'node:path'

let fixtureScript, clientScript
beforeAll(async () => {
  const directory = resolve(import.meta.dir, '..')
  await Bun.$`bun run build`.cwd(directory).quiet()
  const fixture = await Bun.build({
    entrypoints: [resolve(import.meta.dir, 'locale.fixture.js')], target: 'browser', format: 'iife',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  if (!fixture.success) throw new AggregateError(fixture.logs)
  fixtureScript = await fixture.outputs[0].text()
  clientScript = await Bun.file(resolve(directory, 'client.js')).text()
})

async function exercise(path, run) {
  const window = new Window({ url: 'https://workbench.invalid' + path })
  try {
    window.document.body.innerHTML = '<div id="root"></div>'
    window.eval(fixtureScript)
    window.eval(clientScript)
    expect(await run(window)).toBe('passed')
  } finally {
    await window.happyDOM.close()
  }
}

test('the built plugin keeps the picker, drafts, selected Agent and conversation across presentations', () =>
  exercise('/', window => window.exercise()))

test('without a console handoff the plugin provides local visuals and never requests enterprise data', () =>
  exercise('/standalone', window => window.exerciseStandalone()))
