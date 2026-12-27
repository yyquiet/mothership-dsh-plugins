import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const fixture = await Bun.build({
  entrypoints: [import.meta.dir + '/locale.fixture.js'], target: 'browser', format: 'iife',
  define: { 'process.env.NODE_ENV': '"production"' },
})
if (!fixture.success) throw new AggregateError(fixture.logs)
const client = Bun.file(new URL('../client.js', import.meta.url))
assert(await client.exists(), 'Run bun run build first')
const js = { headers: { 'content-type': 'text/javascript' } }
const page = `<!doctype html><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>:root { --ms-ink: #143d2e; --ms-surface: #f8fff8; --ms-on-forest: #f2fff5; }</style>
  <div id="root"></div><script src="/fixture.js"></script><script src="/client.js"></script>`
const server = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  fetch(request) {
    switch (new URL(request.url).pathname) {
      case '/standalone':
      case '/': return new Response(page, { headers: { 'content-type': 'text/html' } })
      case '/console': return new Response('<!doctype html><title>Console fixture</title>', { headers: { 'content-type': 'text/html' } })
      case '/fixture.js': return new Response(fixture.outputs[0], js)
      case '/client.js': return new Response(client, js)
      default: return new Response(null, { status: 404 })
    }
  },
})
const run = promisify(execFile)
const session = 'orbital-locale-' + crypto.randomUUID()
const browser = (...args) => run('agent-browser', ['--session', session, ...args], { timeout: 30000 })
const evaluate = async script => JSON.parse((await browser('--json', 'eval', script)).stdout).data.result
try {
  for (const width of [1440, 390, 320]) {
    await browser('open', server.url.origin + '/standalone')
    await browser('set', 'viewport', String(width), '844')
    await browser('wait', '.orb-window')
    assert.equal(await evaluate('window.exerciseStandalone()'), 'passed')
    console.log('PASS standalone mode at width', width)
    await browser('open', server.url.origin)
    await browser('wait', '.orb-card')
    assert.equal(await evaluate('window.exercise({ checkPaint: true })'), 'passed')
    console.log('PASS theme and locale changes preserve workbench state at width', width)
    await browser('reload')
    await browser('wait', '.orb-card')
    await evaluate('window.prepareTabSwitch()')
    await browser('tab', 'new', server.url.origin + '/console')
    assert.equal(await evaluate(`new Promise(resolve => {
      const channel = new BroadcastChannel('fixture-theme')
      channel.onmessage = event => { channel.close(); resolve(event.data) }
      channel.postMessage('forest')
    })`), true)
    await browser('tab', 'close')
    assert.equal(await evaluate('window.checkTabReturn()'), 'passed')
    console.log('PASS switching tabs redacts cards and restores the same dialog and focus at width', width)
  }
} finally {
  server.stop(true)
  await browser('close')
}
