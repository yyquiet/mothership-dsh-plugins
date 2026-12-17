import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import fs, { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { downloadArchive } from '../dist/0.3.3/download.js'
import { installPeriRelease } from '../dist/0.3.3/installer.js'

const asset = { name: 'peri-test.tar.gz', digest: createHash('sha256').update('abcdef').digest('hex') }
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'peri-download-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

function broken() {
  const body = new ReadableStream({
    start(controller) { controller.enqueue(Buffer.from('abc')) },
    pull(controller) {
      controller.error(new TypeError('terminated', { cause: { code: 'UND_ERR_SOCKET' } }))
    },
  }, { highWaterMark: 0 })
  return new Response(body, { headers: { 'Content-Length': '6' } })
}

async function expectArchive(t, download) {
  const path = join(await fixture(t), 'release.tar.gz')
  await downloadArchive(download, path)
  assert.equal(await readFile(path, 'utf8'), 'abcdef')
}

test('Windows append-only handles cannot truncate, including during a restart with a shorter body', async t => {
  const path = join(await fixture(t), 'release.zip')
  const open = fs.open
  const mock = t.mock.method(fs, 'open', async (target, flags, mode) => {
    const handle = await open(target, flags, mode)
    if (target !== path) return handle
    // Force short writes to exercise both the buffer offset and file position.
    const write = handle.write.bind(handle)
    handle.write = (data, start, length, position) => write(data, start, Math.min(length, 1), position)
    if (flags.startsWith('a')) {
      handle.truncate = async () => { throw Object.assign(new Error('ftruncate'), {code:'EPERM', syscall:'ftruncate'}) }
    }
    return handle
  })
  syncBuiltinESMExports()
  try {
    const ranges = []
    await downloadArchive(async ({ headers }) => {
      ranges.push(headers.Range)
      return ranges.length === 1 ? broken() : new Response('xy')
    }, path)
    assert.deepEqual(ranges, [undefined, 'bytes=3-'])
    assert.equal(await readFile(path, 'utf8'), 'xy')
  } finally {
    mock.mock.restore()
    syncBuiltinESMExports()
  }
})

test('a socket reset resumes at the saved byte and checks the entire archive once', async t => {
  const root = await fixture(t)
  const requests = []
  const download = async options => {
    requests.push(options)
    if (requests.length === 1) return broken()
    return new Response('def', { status: 206, headers: { 'Content-Range': 'bytes 3-5/6' } })
  }
  const result = installPeriRelease(root, asset, download)
  assert.equal(installPeriRelease(root, asset, download), result)
  // The fixture has the correct digest but is deliberately not a tarball.
  await assert.rejects(result, /无法解包/)
  assert.equal(requests.length, 2)
  assert.equal(requests[0].signal, requests[1].signal)
  assert.equal(requests[0].headers.Range, undefined)
  assert.equal(requests[1].headers.Range, 'bytes=3-')
  assert.equal(requests[0].headers['Accept-Encoding'], 'identity')
  assert.deepEqual(await readdir(root), [])
})

test('a mirror ignoring Range restarts at zero instead of appending a duplicate prefix', async t => {
  let calls = 0
  await expectArchive(t, async () => ++calls === 1 ? broken() : new Response('abcdef'))
  assert.equal(calls, 2)
})

test('wrong range is discarded before retrying from zero', async t => {
  const ranges = []
  await expectArchive(t, async ({ headers }) => {
    ranges.push(headers.Range)
    if (ranges.length === 1) return broken()
    if (ranges.length === 2) return new Response('def', { status: 206, headers: { 'Content-Range': 'bytes 2-4/6' } })
    return new Response('abcdef')
  })
  assert.deepEqual(ranges, [undefined, 'bytes=3-', undefined])
})

test('temporary HTTP errors and truncated responses can recover within the retry budget', async t => {
  const ranges = []
  await expectArchive(t, async ({ headers }) => {
    ranges.push(headers.Range)
    if (ranges.length === 1) return new Response(null, { status: 503 })
    if (ranges.length === 2) return new Response('abc', { headers: { 'Content-Length': '6' } })
    return new Response('def', { status: 206, headers: { 'Content-Range': 'bytes 3-5/6' } })
  })
  assert.deepEqual(ranges, [undefined, undefined, 'bytes=3-'])
})

test('retries are bounded and the final diagnostic keeps the network code, not sensitive text', async t => {
  let calls = 0
  const root = await fixture(t)
  await assert.rejects(installPeriRelease(root, asset, async () => {
    calls++
    throw new TypeError('private-url', { cause: { code: 'UND_ERR_SOCKET' } })
  }), error => /UND_ERR_SOCKET/.test(error.message) && !error.message.includes('private-url'))
  assert.equal(calls, 4)
  assert.deepEqual(await readdir(root), [])
})

test('persistent HTTP, size and digest failures do not retry or publish a cache', async t => {
  const root = await fixture(t)
  for (const [response, expected] of [
    [new Response('missing', { status: 404 }), /HTTP 404/],
    [new Response('x', { headers: { 'Content-Length': String(129 * 1024 * 1024) } }), /大小限制/],
    [new Response('corrupt'), /SHA-256/],
  ]) {
    let calls = 0
    await assert.rejects(installPeriRelease(root, asset, async () => { calls++; return response }), expected)
    assert.equal(calls, 1)
    assert.deepEqual(await readdir(root), [])
  }
})

test('local file failures do not trigger a download or overwrite an existing file', async t => {
  const root = await fixture(t)
  let calls = 0
  await assert.rejects(downloadArchive(async () => { calls++ }, root), /无法写入.*EEXIST/)
  assert.equal(calls, 0)
})
