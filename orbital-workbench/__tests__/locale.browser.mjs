import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { zh, en } from '../src/locale.js'

// Resolve React from the host's installed dependencies without writing to its tree.
assert(process.env.MOTHERSHIP_DIR, 'Set MOTHERSHIP_DIR to the host checkout')
const entry = resolve(process.env.MOTHERSHIP_DIR, 'app/orbital-locale-fixture.js')
const fixture = await Bun.build({
  entrypoints: [entry], target: 'browser', format: 'iife',
  files: { [entry]: await Bun.file(new URL('./locale.fixture.js', import.meta.url)).text() },
  define: { 'process.env.NODE_ENV': '"production"' },
})
const client = Bun.file(new URL('../client.js', import.meta.url))
assert(await client.exists(), 'Run bun run build first')
const js = { headers: { 'content-type': 'text/javascript' } }
const server = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  fetch(request) {
    switch (new URL(request.url).pathname) {
      case '/': return new Response('<meta charset="utf-8"><div id="root"></div><script src="/fixture.js"></script><script src="/client.js"></script>', { headers: { 'content-type': 'text/html' } })
      case '/fixture.js': return new Response(fixture.outputs[0], js)
      case '/client.js': return new Response(client, js)
      default: return new Response(null, { status: 404 })
    }
  },
})
const run = promisify(execFile)
const session = 'orbital-locale-' + crypto.randomUUID()
const browser = (...args) => run('agent-browser', ['--session', session, ...args], { timeout: 30000 })
try {
  await browser('open', server.url.origin)
  await browser('wait', '.orb-welcome')
  await browser('set', 'viewport', '390', '844')
  await browser('fill', 'textarea', 'draft')
  const result = await browser('--json', 'eval', `(async () => {
    const input = document.querySelector('textarea')
    const greeting = () => document.querySelector('.orb-welcome span').textContent
    const values = [greeting()]
    for (const copy of [{ hello: 'Test override' }, undefined]) {
      window.replaceCopy(copy)
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      values.push(greeting(), document.querySelector('textarea') === input, input.value)
    }
    window.showGreeting('Ada')
    for (const copy of [{ welcome: 'Hello {name}' }, undefined]) {
      window.replaceCopy(copy, 'en')
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      values.push(greeting(), document.querySelector('textarea') === input, input.value)
    }
    return values
  })()`)
  assert.deepEqual(JSON.parse(result.stdout).data.result, [zh.hello, 'Test override', true, 'draft', zh.hello, true, 'draft',
    'Hello Ada', true, 'draft', en.welcome.replace('{name}', 'Ada'), true, 'draft'])
  console.log('PASS same-language copy update and removal preserve the mounted composer and draft')
} finally {
  server.stop(true)
  await browser('close')
}
