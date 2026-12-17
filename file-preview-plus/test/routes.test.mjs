/**
 * Route test for the preview plugin's Host half: it publishes exactly two
 * files, fences every request through `connection.requestRejection`, and never
 * turns a bad request into a read.
 */

/** One fake request/response pair. */
const exchange = (path, { method = 'GET' } = {}) => {
  const res = {
    statusCode: 200,
    headers: new Map(),
    body: undefined,
    setHeader(name, value) { this.headers.set(name, value) },
    end(body) { this.body = body === undefined ? Buffer.alloc(0) : Buffer.from(body) },
  }
  return { req: { method, url: path, headers: {} }, res }
}

let pass = 0
let fail = 0
const check = async (label, run) => {
  try {
    await run()
    pass += 1
    console.log('ok  ', label)
  } catch (error) {
    fail += 1
    console.log('FAIL', label, '::', error?.message ?? error)
  }
}

const assert = {
  equal(actual, expected, what = '') {
    if (actual !== expected) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  },
  ok(value, what = '') {
    if (!value) throw new Error(`${what}: expected a truthy value`)
  },
}

// The Host half only needs a context with `effect`, `get`, and `webServer`.
const routes = []
const rejections = []
let rejectWith
const ctx = {
  logger: { error: () => {} },
  effect(fn) {
    const cleanup = fn()
    return typeof cleanup === 'function' ? cleanup : () => {}
  },
  get(name) {
    if (name !== 'connection') return undefined
    return {
      requestRejection() {
        rejections.push(true)
        return rejectWith
      },
    }
  },
  webServer: {
    register(config) {
      routes.push(config)
      return () => {}
    },
  },
}

const plugin = await import('../index.js')

await check('the upload manifest declares the tested DSH version', async () => {
  const { default: manifest } = await import('../package.json', { with: { type: 'json' } })
  assert.equal(manifest.engines?.dsh, '0.2.2-rc.5', 'engines.dsh')
})

await check('the plugin declares its injections', () => {
  assert.ok(Array.isArray(plugin.inject), 'inject')
  assert.ok(plugin.inject.includes('webServer'), 'webServer')
  assert.ok(plugin.inject.includes('connection'), 'connection')
})

plugin.apply(ctx)

await check('it registers one prefix route', () => {
  assert.equal(routes.length, 1, 'routes')
  assert.equal(routes[0].kind, 'prefix', 'kind')
  assert.equal(routes[0].path, '/dsh-file-preview-plus', 'path')
  assert.equal(typeof routes[0].handler, 'function', 'handler')
})

const handler = routes[0].handler

/** Call the handler and return the exchange. */
const call = async (path, options) => {
  const pair = exchange(path, options)
  await handler(pair.req, pair.res)
  return pair.res
}

await check('the viewer module is not on this route any more', async () => {
  // The renderer is the package-local async chunk 'client.viewer.js'; only the
  // stylesheet still needs an address of its own.
  const res = await call('/dsh-file-preview-plus/viewer.js')
  assert.equal(res.statusCode, 404, 'status')
  assert.equal(res.body.byteLength, 0, 'no body')
})

await check('it serves the stylesheet', async () => {
  const res = await call('/dsh-file-preview-plus/viewer.css')
  assert.equal(res.statusCode, 200, 'status')
  assert.equal(res.headers.get('content-type'), 'text/css; charset=utf-8', 'type')
  assert.ok(res.body.byteLength > 10_000, 'a real stylesheet')
})

await check('it serves the compact source-and-preview editor stylesheet', async () => {
  const res = await call('/dsh-file-preview-plus/editor.css')
  assert.equal(res.statusCode, 200, 'status')
  assert.equal(res.headers.get('content-type'), 'text/css; charset=utf-8', 'type')
  assert.ok(res.body.byteLength > 500, 'real editor stylesheet')
  assert.equal(res.headers.get('cache-control'), 'no-store', 'cache')
})

await check('a HEAD answers the headers without a body', async () => {
  const res = await call('/dsh-file-preview-plus/viewer.css', { method: 'HEAD' })
  assert.equal(res.statusCode, 200, 'status')
  assert.equal(res.body.byteLength, 0, 'no body')
  assert.ok(Number(res.headers.get('content-length')) > 0, 'length still reported')
})

await check('it forwards the response caching rules the shell needs', async () => {
  const res = await call('/dsh-file-preview-plus/viewer.css')
  assert.equal(res.headers.get('cache-control'), 'no-store', 'no-store')
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff', 'nosniff')
})

await check('an unknown asset is a 404', async () => {
  const res = await call('/dsh-file-preview-plus/other.js')
  assert.equal(res.statusCode, 404, 'status')
  assert.equal(res.body.byteLength, 0, 'no body')
})

await check('a query string does not change the asset', async () => {
  const res = await call('/dsh-file-preview-plus/viewer.css?rev=abc')
  assert.equal(res.statusCode, 200, 'status')
})

await check('a write method is refused with allow', async () => {
  const res = await call('/dsh-file-preview-plus/viewer.css', { method: 'POST' })
  assert.equal(res.statusCode, 405, 'status')
  assert.equal(res.headers.get('allow'), 'GET, HEAD', 'allow')
})

await check('the trust fence runs before anything is read', async () => {
  rejections.length = 0
  rejectWith = 403
  try {
    const res = await call('/dsh-file-preview-plus/viewer.css')
    assert.equal(res.statusCode, 403, 'status')
    assert.equal(res.body.byteLength, 0, 'no body')
  } finally {
    rejectWith = undefined
  }
})

await check('the fence is consulted on every request, including misses', async () => {
  rejections.length = 0
  await call('/dsh-file-preview-plus/viewer.css')
  await call('/dsh-file-preview-plus/missing.css')
  assert.equal(rejections.length, 2, 'fence calls')
})

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
