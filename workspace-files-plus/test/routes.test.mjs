/**
 * Route-level checks for the Host half, run without a browser: a fake Context
 * supplies the injected services and a fake request/response pair drives each
 * registered handler against a throwaway workspace directory.
 *
 * Run with `node test/routes.test.mjs --test`.
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { apply } from '../index.js'

const SESSION = 'session-test'
const BASE = '/dsh-workspace-files-plus'

/** A response double: status, headers, and collected body bytes. */
class FakeResponse extends Writable {
  constructor() {
    super()
    this.statusCode = 200
    this.headers = {}
    this.chunks = []
  }
  setHeader(name, value) {
    this.headers[name.toLowerCase()] = value
  }
  _write(chunk, _encoding, done) {
    this.chunks.push(Buffer.from(chunk))
    done()
  }
  body() {
    return Buffer.concat(this.chunks)
  }
  text() {
    return this.body().toString('utf8')
  }
  json() {
    return JSON.parse(this.text())
  }
}

/**
 * Build a fake Context, capture the routes, and return a dispatcher.
 * @param options - sandbox mode, fence answer, and an optional preset root.
 */
async function harness(options = {}) {
  const root = options.root ?? await realpath(await mkdtemp(join(tmpdir(), 'wfp-')))
  const mode = options.mode ?? 'workspace-write'
  const routes = new Map()
  const services = {
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => {}
      },
    },
    connection: { requestRejection: () => options.rejection },
    sessions: { get: id => (id === SESSION ? { header: { cwd: root } } : undefined) },
    sandboxPolicy: {
      defaultMode: mode,
      resolve: ({ session }) => ({ mode, workspaceRoot: session.header.cwd }),
    },
  }
  const ctx = {
    ...services,
    effect(fn) {
      return fn()
    },
    get: key => services[key],
  }
  apply(ctx, options.config)
  /** Dispatch one synthetic exchange. */
  const call = async (path, { method = 'GET', query = '', body, headers = {}, session = SESSION } = {}) => {
    const route = routes.get(`${BASE}${path}`)
    assert.ok(route !== undefined, `route ${path} is registered`)
    const payload = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(body)
    const url = `${BASE}${path}?session=${encodeURIComponent(session)}${query === '' ? '' : `&${query}`}`
    const request = Object.assign(Readable.from(payload === undefined ? [] : [payload]), {
      method,
      url,
      headers: {
        ...(payload === undefined ? {} : { 'content-length': String(payload.length) }),
        ...headers,
      },
    })
    const response = new FakeResponse()
    await route.handler(request, response)
    await new Promise(done => (response.writableFinished ? done() : response.once('finish', done)))
    return response
  }
  return { root, routes, call, cleanup: () => rm(root, { recursive: true, force: true }) }
}

/** Read one store-only zip member by name, plus the full entry list. */
function zipMember(zip, name) {
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  assert.ok(eocd > 0, 'zip has an end-of-central-directory record')
  const count = zip.readUInt16LE(eocd + 10)
  let cursor = zip.readUInt32LE(eocd + 16)
  const entries = []
  for (let index = 0; index < count; index += 1) {
    assert.equal(zip.readUInt32LE(cursor), 0x02014b50, 'central directory signature')
    const nameLength = zip.readUInt16LE(cursor + 28)
    const extraLength = zip.readUInt16LE(cursor + 30)
    const commentLength = zip.readUInt16LE(cursor + 32)
    const localOffset = zip.readUInt32LE(cursor + 42)
    const memberName = zip.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8')
    entries.push({ name: memberName, csize: zip.readUInt32LE(cursor + 20), localOffset })
    cursor += 46 + nameLength + extraLength + commentLength
  }
  const entry = entries.find(item => item.name === name)
  assert.ok(entry !== undefined, `zip holds ${name} (has ${entries.map(item => item.name).join(', ')})`)
  const nameLength = zip.readUInt16LE(entry.localOffset + 26)
  const extraLength = zip.readUInt16LE(entry.localOffset + 28)
  const start = entry.localOffset + 30 + nameLength + extraLength
  return { entries, bytes: zip.subarray(start, start + entry.csize) }
}

const results = []
const check = async (label, body) => {
  try {
    await body()
    results.push(`ok   ${label}`)
  } catch (error) {
    results.push(`FAIL ${label}: ${error?.message ?? error}`)
    process.exitCode = 1
  }
}

const main = await harness()
const { root, call } = main
const json = { 'content-type': 'application/json' }
try {
  await writeFile(join(root, 'hello.txt'), 'hello world')
  await mkdir(join(root, 'docs'))
  await writeFile(join(root, 'docs', 'note.md'), '# note')
  await mkdir(join(root, 'empty'))
  const outside = await mkdtemp(join(tmpdir(), 'wfp-outside-'))
  await writeFile(join(outside, 'outside.txt'), 'outside')

  await check('list returns entries with size and mtime, folders first', async () => {
    const response = await call('/list')
    assert.equal(response.statusCode, 200)
    const body = response.json()
    assert.deepEqual(body.entries.map(entry => entry.name), ['docs', 'empty', 'hello.txt'])
    const file = body.entries.find(entry => entry.name === 'hello.txt')
    assert.equal(file.kind, 'file')
    assert.equal(file.size, 11)
    assert.ok(typeof file.mtime === 'number' && file.mtime > 0)
    assert.equal(body.truncated, false)
    assert.equal(body.root, root)
  })

  await check('list orders names naturally, not lexically', async () => {
    await mkdir(join(root, 'numeric'))
    for (const name of ['a10.txt', 'a2.txt', 'a1.txt']) await writeFile(join(root, 'numeric', name), name)
    const response = await call('/list', { query: 'path=numeric' })
    assert.deepEqual(response.json().entries.map(entry => entry.name), ['a1.txt', 'a2.txt', 'a10.txt'])
  })

  await check('a truncated listing still starts at the first sorted entry', async () => {
    // A limit of two must cut the sorted tail, not whichever names readdir returned last.
    const cappedRoot = await realpath(await mkdtemp(join(tmpdir(), 'wfp-many-')))
    await mkdir(join(cappedRoot, 'many'))
    for (const name of ['zzz.txt', 'mmm.txt', 'aaa.txt']) await writeFile(join(cappedRoot, 'many', name), name)
    const capped = await harness({ root: cappedRoot, config: { maxEntries: 2 } })
    try {
      const response = await capped.call('/list', { query: 'path=many' })
      const body = response.json()
      assert.deepEqual(body.entries.map(entry => entry.name), ['aaa.txt', 'mmm.txt'])
      assert.equal(body.truncated, true)
    } finally {
      await capped.cleanup()
    }
  })

  await check('list of a nested folder', async () => {
    const response = await call('/list', { query: 'path=docs' })
    assert.deepEqual(response.json().entries.map(entry => entry.name), ['note.md'])
  })

  await check('list rejects escaping and absolute paths', async () => {
    for (const path of ['../', '/etc', 'a/../../b']) {
      const response = await call('/list', { query: `path=${encodeURIComponent(path)}` })
      assert.equal(response.statusCode, 400, `path ${path}`)
      assert.equal(response.json().error.code, 'invalid-path')
    }
  })

  await check('list of a missing folder is refused', async () => {
    const response = await call('/list', { query: 'path=nope' })
    assert.equal(response.statusCode, 400)
  })

  await check('an unknown session answers no-workspace', async () => {
    const response = await call('/list', { session: 'session-missing' })
    assert.equal(response.statusCode, 404)
    assert.equal(response.json().error.code, 'no-workspace')
  })

  await check('create makes a file and a folder, then refuses duplicates', async () => {
    const file = await call('/create', { method: 'POST', body: JSON.stringify({ dir: '', name: 'new.txt', kind: 'file' }), headers: json })
    assert.equal(file.statusCode, 201)
    assert.equal(file.json().path, 'new.txt')
    assert.equal(await readFile(join(root, 'new.txt'), 'utf8'), '')

    const dir = await call('/create', { method: 'POST', body: JSON.stringify({ dir: 'docs', name: 'inner', kind: 'dir' }), headers: json })
    assert.equal(dir.statusCode, 201)
    assert.equal(dir.json().path, 'docs/inner')

    const duplicate = await call('/create', { method: 'POST', body: JSON.stringify({ dir: '', name: 'new.txt', kind: 'file' }), headers: json })
    assert.equal(duplicate.statusCode, 409)
    assert.equal(duplicate.json().error.code, 'exists')
  })

  await check('create refuses a name with a separator', async () => {
    const response = await call('/create', { method: 'POST', body: JSON.stringify({ dir: '', name: '../escape.txt', kind: 'file' }), headers: json })
    assert.equal(response.statusCode, 400)
  })

  await check('upload writes bytes into a new nested folder', async () => {
    const response = await call('/upload', {
      method: 'POST',
      query: `path=${encodeURIComponent('docs/deep/uploaded.bin')}`,
      body: Buffer.from([0, 1, 2, 3, 255]),
    })
    assert.equal(response.statusCode, 201)
    assert.equal(response.json().size, 5)
    assert.deepEqual([...await readFile(join(root, 'docs', 'deep', 'uploaded.bin'))], [0, 1, 2, 3, 255])
  })

  await check('upload creates a chain of missing folders', async () => {
    const response = await call('/upload', {
      method: 'POST',
      query: `path=${encodeURIComponent('fresh/one/two/three/deep.bin')}`,
      body: Buffer.from('deep'),
    })
    assert.equal(response.statusCode, 201)
    assert.equal((await readFile(join(root, 'fresh', 'one', 'two', 'three', 'deep.bin'))).toString(), 'deep')
  })

  await check('upload refuses to escape the workspace', async () => {
    const response = await call('/upload', { method: 'POST', query: `path=${encodeURIComponent('../outside.bin')}`, body: Buffer.from('x') })
    assert.equal(response.statusCode, 400)
  })

  await check('upload refuses a body past the configured ceiling', async () => {
    const limited = await harness({ config: { maxUploadBytes: 4 } })
    try {
      const response = await limited.call('/upload', { method: 'POST', query: 'path=big.bin', body: Buffer.from('0123456789') })
      assert.equal(response.statusCode, 413)
      assert.equal(response.json().error.code, 'too-large')
      await assert.rejects(readFile(join(limited.root, 'big.bin')), 'no partial file remains')
    } finally {
      await limited.cleanup()
    }
  })

  await check('rename changes one entry and refuses collisions', async () => {
    const response = await call('/rename', { method: 'POST', body: JSON.stringify({ path: 'new.txt', name: 'renamed.txt' }), headers: json })
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().path, 'renamed.txt')
    assert.equal(await readFile(join(root, 'renamed.txt'), 'utf8'), '')
    const collision = await call('/rename', { method: 'POST', body: JSON.stringify({ path: 'renamed.txt', name: 'hello.txt' }), headers: json })
    assert.equal(collision.statusCode, 409)
  })

  await check('move relocates a file and reports a collision', async () => {
    const response = await call('/move', { method: 'POST', body: JSON.stringify({ targets: ['renamed.txt'], targetDir: 'docs' }), headers: json })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json().moved, [{ from: 'renamed.txt', to: 'docs/renamed.txt' }])
    assert.deepEqual(response.json().failed, [])
    await writeFile(join(root, 'docs', 'blocked.txt'), 'x')
    await writeFile(join(root, 'blocked.txt'), 'already here')
    const collision = await call('/move', { method: 'POST', body: JSON.stringify({ targets: ['docs/blocked.txt'], targetDir: '' }), headers: json })
    assert.equal(collision.json().moved.length, 0)
    assert.equal(collision.json().failed[0].reason, 'exists')
    await rm(join(root, 'blocked.txt'), { force: true })
  })

  await check('move refuses to drop a folder into itself', async () => {
    const response = await call('/move', { method: 'POST', body: JSON.stringify({ targets: ['docs'], targetDir: 'docs/inner' }), headers: json })
    assert.equal(response.json().failed[0].reason, 'into-itself')
  })

  await check('move accepts several entries at once', async () => {
    await writeFile(join(root, 'one.txt'), '1')
    await writeFile(join(root, 'two.txt'), '2')
    const response = await call('/move', { method: 'POST', body: JSON.stringify({ targets: ['one.txt', 'two.txt'], targetDir: 'docs' }), headers: json })
    const body = response.json()
    assert.equal(body.moved.length, 2, JSON.stringify(body.failed))
    assert.deepEqual(body.moved.map(item => item.to).sort(), ['docs/one.txt', 'docs/two.txt'])
  })

  await check('delete removes a file and a non-empty folder', async () => {
    const response = await call('/delete', { method: 'POST', body: JSON.stringify({ targets: ['docs/deep'] }), headers: json })
    assert.deepEqual(response.json().deleted, ['docs/deep'])
    await assert.rejects(readFile(join(root, 'docs', 'deep', 'uploaded.bin')))
    const folder = await call('/delete', { method: 'POST', body: JSON.stringify({ targets: ['empty'] }), headers: json })
    assert.deepEqual(folder.json().deleted, ['empty'])
  })

  await check('download streams one file with an attachment header', async () => {
    const response = await call('/download', { query: 'path=hello.txt' })
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers['content-disposition'], 'attachment; filename="hello.txt"; filename*=UTF-8\'\'hello.txt')
    assert.equal(response.text(), 'hello world')
  })

  await check('download of a folder is a readable zip', async () => {
    await mkdir(join(root, 'pack', 'nested'), { recursive: true })
    await writeFile(join(root, 'pack', 'a.txt'), 'alpha')
    await writeFile(join(root, 'pack', 'nested', 'b.txt'), 'beta')
    const response = await call('/download', { query: 'path=pack' })
    assert.equal(response.statusCode, 200)
    assert.match(response.headers['content-disposition'], /pack\.zip/)
    const zip = response.body()
    assert.equal(zipMember(zip, 'pack/a.txt').bytes.toString('utf8'), 'alpha')
    assert.equal(zipMember(zip, 'pack/nested/b.txt').bytes.toString('utf8'), 'beta')
  })

  await check('archive of a mixed selection keeps both members', async () => {
    const response = await call('/archive', { method: 'POST', body: JSON.stringify({ targets: ['hello.txt', 'pack'] }), headers: json })
    assert.equal(response.statusCode, 200)
    const zip = response.body()
    assert.equal(zipMember(zip, 'hello.txt').bytes.toString('utf8'), 'hello world')
    assert.ok(zipMember(zip, 'pack/a.txt').bytes.toString('utf8') === 'alpha')
  })

  await check('archive skips a symbolic link and keeps the rest', async () => {
    await symlink(join(outside, 'outside.txt'), join(root, 'pack', 'link.txt'))
    try {
      const response = await call('/download', { query: 'path=pack' })
      const zip = response.body()
      const { entries } = zipMember(zip, 'pack/a.txt')
      assert.ok(!entries.some(entry => entry.name === 'pack/link.txt'), 'link is omitted')
    } finally {
      await rm(join(root, 'pack', 'link.txt'), { force: true })
    }
  })

  await check('a symbolic link cannot be used to write outside the workspace', async () => {
    await symlink(outside, join(root, 'sneaky'))
    try {
      const listed = await call('/list', { query: 'path=sneaky' })
      assert.equal(listed.statusCode, 400)
      const uploaded = await call('/upload', { method: 'POST', query: `path=${encodeURIComponent('sneaky/x.txt')}`, body: Buffer.from('x') })
      assert.equal(uploaded.statusCode, 400)
    } finally {
      await rm(join(root, 'sneaky'), { force: true })
    }
    await assert.rejects(readFile(join(outside, 'x.txt')))
  })

  await check('mutations are refused in a read-only session', async () => {
    const readOnly = await harness({ mode: 'read-only' })
    try {
      const blocked = await readOnly.call('/create', { method: 'POST', body: JSON.stringify({ dir: '', name: 'x.txt' }), headers: json })
      assert.equal(blocked.statusCode, 403)
      assert.equal(blocked.json().error.code, 'read-only')
      const allowed = await readOnly.call('/list')
      assert.equal(allowed.statusCode, 200)
    } finally {
      await readOnly.cleanup()
    }
  })

  await check('a rejected connection reaches no route', async () => {
    const fenced = await harness({ rejection: 403 })
    try {
      const response = await fenced.call('/list')
      assert.equal(response.statusCode, 403)
      assert.equal(response.text(), '')
    } finally {
      await fenced.cleanup()
    }
  })

  await check('the body ceiling applies to JSON routes', async () => {
    const huge = await call('/delete', { method: 'POST', body: JSON.stringify({ targets: ['x'.repeat(1024 * 1024 + 10)] }), headers: json })
    assert.equal(huge.statusCode, 413)
  })

  await check('a non-JSON body is refused with 415', async () => {
    const response = await call('/create', { method: 'POST', body: 'name=x', headers: { 'content-type': 'text/plain' } })
    assert.equal(response.statusCode, 415)
  })

  await check('the wrong method answers 405 with allow', async () => {
    const response = await call('/list', { method: 'POST' })
    assert.equal(response.statusCode, 405)
    assert.equal(response.headers.allow, 'GET')
  })
} finally {
  await main.cleanup()
}

console.log(results.join('\n'))
if (process.exitCode === 1) console.log('\nSOME CHECKS FAILED')
else console.log(`\nall ${results.length} checks passed`)
