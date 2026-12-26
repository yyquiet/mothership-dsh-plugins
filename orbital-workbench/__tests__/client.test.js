import { expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { resolve } from 'node:path'

test('the built plugin keeps the picker, drafts, selected Agent and conversation across presentations', async () => {
  const directory = resolve(import.meta.dir, '..')
  await Bun.$`bun run build`.cwd(directory).quiet()
  const fixture = await Bun.build({
    entrypoints: [resolve(import.meta.dir, 'locale.fixture.js')], target: 'browser', format: 'iife',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  if (!fixture.success) throw new AggregateError(fixture.logs)
  const window = new Window({ url: 'https://workbench.invalid/' })
  try {
    window.document.body.innerHTML = '<div id="root"></div>'
    window.eval(await fixture.outputs[0].text())
    window.eval(await Bun.file(resolve(directory, 'client.js')).text())
    expect(await window.exercise()).toBe('passed')
  } finally {
    await window.happyDOM.close()
  }
})
