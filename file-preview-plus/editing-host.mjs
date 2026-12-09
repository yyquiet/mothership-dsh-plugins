import { constants as C } from 'node:fs'
import { open, lstat, rename, unlink } from 'node:fs/promises'
import { isAbsolute, win32, resolve, extname } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

export const MAX_BYTES = 2 * 1024 * 1024
export const EDIT_EXTENSIONS = new Set('txt text log md markdown mdx html htm tex latex csv tsv json jsonc jsonl yaml yml toml ini conf cfg config xml svg css scss less js jsx mjs cjs ts tsx py rb php sh bash zsh fish ps1 bat cmd c h cc cpp hpp cs java go rs swift kt kts scala sql r lua pl ex exs erl hr dockerfile makefile'.split(' '))
const NAMES = new Set(['Dockerfile', 'Makefile', '.gitignore', '.gitattributes', '.editorconfig', '.npmrc', '.yarnrc', '.env'])
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const fail = (status, code, message) => Object.assign(new Error(message), { status, code })
const identity = (a, b) => a.dev === b.dev && a.ino === b.ino
const json = (res, status, value) => { const bytes = Buffer.from(JSON.stringify(value)); res.statusCode = status; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('content-length', String(bytes.length)); res.end(bytes) }
const decode = bytes => { let text; try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) } catch { throw fail(415, 'invalid-utf8', 'Only valid UTF-8 text is editable.') }; if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)) throw fail(415, 'binary', 'Binary/control data is not editable.'); return text }
const partsOf = path => {
  if (typeof path !== 'string' || !path || path.includes('\0') || path.includes('\\') || isAbsolute(path) || win32.isAbsolute(path)) throw fail(400, 'invalid-path', 'Use a workspace-relative file path.')
  const parts = path.split('/')
  if (parts.some(part => !part || part === '.' || part === '..' || part.includes(':'))) throw fail(400, 'invalid-path', 'Invalid path component.')
  const name = parts.at(-1)
  if (!EDIT_EXTENSIONS.has(extname(name).slice(1).toLowerCase()) && !NAMES.has(name)) throw fail(415, 'unsupported-type', 'This file type is not editable.')
  return parts
}
// Linux proc-fd paths retain directory identity even if an ancestor is renamed.
// Fail closed on platforms without this capability rather than weaken traversal.
async function pinned(root, parts) {
  if (process.platform !== 'linux' || !C.O_NOFOLLOW) throw fail(503, 'unsupported-platform', 'Safe file editing requires Linux directory descriptors.')
  const handles = []
  const directory = async path => { const h = await open(path, C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW); handles.push(h); return h }
  try {
    let parent = await directory('/')
    for (const component of resolve(root).split('/').filter(Boolean)) parent = await directory(`/proc/self/fd/${parent.fd}/${component}`)
    for (const component of parts.slice(0, -1)) parent = await directory(`/proc/self/fd/${parent.fd}/${component}`)
    return { path: `/proc/self/fd/${parent.fd}/${parts.at(-1)}`, parent: `/proc/self/fd/${parent.fd}`, sync: () => parent.sync(), stat: () => parent.stat(), close: async () => { for (const h of handles.reverse()) await h.close() } }
  } catch (error) { for (const h of handles.reverse()) await h.close(); throw error }
}
async function readOpened(path) {
  const handle = await open(path, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK)
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) throw fail(415, 'not-file', 'Only existing regular files are editable.')
    if (stat.size > MAX_BYTES) throw fail(413, 'too-large', 'Text files may not exceed 2 MiB.')
    const bytes = Buffer.alloc(MAX_BYTES + 1); let used = 0
    while (used < bytes.length) { const { bytesRead } = await handle.read(bytes, used, bytes.length - used, used); if (!bytesRead) break; used += bytesRead }
    if (used > MAX_BYTES) throw fail(413, 'too-large', 'Text files may not exceed 2 MiB.')
    const data = bytes.subarray(0, used), content = decode(data)
    const after = await handle.stat()
    if (!identity(stat, after) || stat.size !== after.size || stat.mtimeNs !== after.mtimeNs || stat.mtimeMs !== after.mtimeMs || stat.ctimeMs !== after.ctimeMs) throw fail(409, 'conflict', 'The file changed while being read. Reload before saving.')
    return { stat: after, bytes: data, content, revision: hash(data) }
  } finally { await handle.close() }
}
async function bodyOf(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type'] ?? '')) throw fail(415, 'invalid-body', 'Send application/json.')
  const ceiling = MAX_BYTES * 6 + 1024
  if (Number(req.headers?.['content-length']) > ceiling) throw fail(413, 'too-large', 'Request body is too large.')
  const chunks = []; let size = 0
  for await (const chunk of req) { const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); size += bytes.length; if (size > ceiling) throw fail(413, 'too-large', 'Request body is too large.'); chunks.push(bytes) }
  let body; try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) } catch { throw fail(400, 'invalid-body', 'Invalid JSON body.') }
  if (!body || typeof body.content !== 'string' || typeof body.revision !== 'string' || !/^[a-f0-9]{64}$/.test(body.revision)) throw fail(400, 'invalid-body', 'content and a SHA-256 revision are required.')
  if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(body.content)) throw fail(415, 'invalid-utf8', 'Invalid Unicode text.')
  const bytes = Buffer.from(body.content, 'utf8'); if (bytes.length > MAX_BYTES) throw fail(413, 'too-large', 'Text files may not exceed 2 MiB.'); decode(bytes)
  return { ...body, bytes }
}
export function createEditingHandler(ctx) {
  const queues = new Map()
  const scopeOf = sessionId => {
    const session = sessionId && ctx.get('sessions')?.get(sessionId)
    const policy = ctx.get('sandboxPolicy')
    if (!session || !policy || typeof session.header?.cwd !== 'string' || !isAbsolute(session.header.cwd)) throw fail(404, 'no-workspace', 'This Session has no workspace.')
    const scoped = policy.resolve({ session })
    // Editing is narrower than general fs tools: only this Session's immutable
    // cwd, and never a fallback or additional policy root.
    if (typeof scoped.workspaceRoot !== 'string' || resolve(scoped.workspaceRoot) !== resolve(session.header.cwd)) throw fail(403, 'invalid-path', 'The Session workspace and policy boundary do not match.')
    return { root: resolve(scoped.workspaceRoot), writable: scoped.mode !== 'read-only' }
  }
  return async (req, res, url) => {
    try {
      if (req.method !== 'GET' && req.method !== 'POST') { res.setHeader('allow', 'GET, POST'); throw fail(405, 'method', 'Use GET or POST.') }
      const sessionId = url.searchParams.get('session'), path = url.searchParams.get('path'), parts = partsOf(path)
      const scope = scopeOf(sessionId)
      if (req.method === 'POST' && !scope.writable) throw fail(403, 'read-only', 'This Session is read-only.')
      const body = req.method === 'POST' ? await bodyOf(req) : null
      const key = `${scope.root}\0${path}`, previous = queues.get(key) ?? Promise.resolve()
      const work = previous.catch(() => {}).then(async () => {
        const freshScope = scopeOf(sessionId)
        if (freshScope.root !== scope.root) throw fail(409, 'conflict', 'The Session workspace changed. Reload before saving.')
        if (body && !freshScope.writable) throw fail(403, 'read-only', 'This Session is read-only.')
        const pin = await pinned(scope.root, parts)
        let temporary
        try {
          const old = await readOpened(pin.path)
          if (!body) return { content: old.content, revision: old.revision, writable: freshScope.writable }
          if (body.revision !== old.revision) throw fail(409, 'conflict', 'The file changed. Reload before saving; no overwrite was performed.')
          if (body.bytes.equals(old.bytes)) return { content: old.content, revision: old.revision, writable: true }
          // An exclusive temporary file in the pinned parent prevents partial writes.
          // Rename does not follow a final symlink. External writers still have a
          // small check/rename race: Node has no filesystem compare-and-swap rename.
          temporary = `${pin.parent}/.dsh-edit-${randomUUID()}.tmp`
          const temp = await open(temporary, C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600)
          try { await temp.writeFile(body.bytes); await temp.chmod(old.stat.mode & 0o777); await temp.sync() } finally { await temp.close() }
          const current = await readOpened(pin.path)
          const entry = await lstat(pin.path)
          if (!identity(old.stat, current.stat) || !identity(old.stat, entry) || current.revision !== old.revision || entry.isSymbolicLink()) throw fail(409, 'conflict', 'The file changed. Reload before saving.')
          const finalScope = scopeOf(sessionId)
          if (finalScope.root !== scope.root) throw fail(409, 'conflict', 'The Session workspace changed. Reload before saving.')
          if (!finalScope.writable) throw fail(403, 'read-only', 'This Session is read-only.')
          // Confirm the pinned parent is still the live workspace-relative parent.
          const live = await pinned(scope.root, parts)
          try { if (!identity(await pin.stat(), await live.stat())) throw fail(409, 'conflict', 'The parent directory changed. Reload before saving.') } finally { await live.close() }
          await rename(temporary, pin.path); temporary = undefined
          // fsync the directory after rename for best-effort crash durability. A
          // sync failure cannot roll back a rename that already committed.
          await pin.sync().catch(() => {})
          return { content: body.content, revision: hash(body.bytes), writable: true }
        } finally { if (temporary) { if (!temporary.startsWith(pin.parent + '/.dsh-edit-') || !/^\.dsh-edit-[a-f0-9-]+\.tmp$/.test(temporary.slice(pin.parent.length + 1))) throw new Error('Invalid cleanup target'); await unlink(temporary).catch(() => {}) }; await pin.close() }
      })
      queues.set(key, work)
      try { json(res, 200, await work) } finally { if (queues.get(key) === work) queues.delete(key) }
    } catch (error) {
      const code = error.code
      const status = error.status ?? (code === 'ENOENT' ? 404 : ['ELOOP', 'ENOTDIR', 'EACCES', 'EPERM'].includes(code) ? 403 : 500)
      json(res, status, { error: { code: error.status ? code : status === 404 ? 'not-found' : status === 403 ? 'invalid-path' : 'failed', message: error.status ? error.message : status === 500 ? 'File operation failed.' : 'The file is not accessible.' } })
    }
  }
}
