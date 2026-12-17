import { constants as C } from 'node:fs'
import { open, lstat, realpath, rename, unlink } from 'node:fs/promises'
import { isAbsolute, win32, resolve, extname, join, parse, relative, sep } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

export const MAX_BYTES = 2 * 1024 * 1024
export const EDIT_EXTENSIONS = new Set('txt text log md markdown mdx html htm tex latex csv tsv json jsonc jsonl yaml yml toml ini conf cfg config xml svg css scss less js jsx mjs cjs ts tsx py rb php sh bash zsh fish ps1 bat cmd c h cc cpp hpp cs java go rs swift kt kts scala sql r lua pl ex exs erl hr dockerfile makefile'.split(' '))
const NAMES = new Set(['Dockerfile', 'Makefile', '.gitignore', '.gitattributes', '.editorconfig', '.npmrc', '.yarnrc', '.env'])
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const fail = (status, code, message) => Object.assign(new Error(message), { status, code })
const identity = (a, b) => a.dev === b.dev && a.ino === b.ino
const json = (res, status, value) => { const bytes = Buffer.from(JSON.stringify(value)); res.statusCode = status; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('content-length', String(bytes.length)); res.end(bytes) }
const decode = bytes => { let text; try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) } catch { throw fail(415, 'invalid-utf8', 'Only valid UTF-8 text is editable.') }; if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)) throw fail(415, 'binary', 'Binary/control data is not editable.'); return text }
// Win32 normalizes trailing spaces/dots and treats device names specially even with an extension.
const windowsAlias = /[. ]$|[<>"|?*\x00-\x1f]|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$) *(?:\.|$)/iu
const partsOf = path => {
  if (typeof path !== 'string' || !path || path.includes('\0') || path.includes('\\') || isAbsolute(path) || win32.isAbsolute(path)) throw fail(400, 'invalid-path', 'Use a workspace-relative file path.')
  const parts = path.split('/')
  if (parts.some(part => !part || part === '.' || part === '..' || part.includes(':') || (process.platform === 'win32' && windowsAlias.test(part)))) throw fail(400, 'invalid-path', 'Invalid path component.')
  const name = parts.at(-1)
  if (!EDIT_EXTENSIONS.has(extname(name).slice(1).toLowerCase()) && !NAMES.has(name)) throw fail(415, 'unsupported-type', 'This file type is not editable.')
  return parts
}
const fileChanged = () => fail(409, 'conflict', 'The file changed. Reload before saving.')
const parentChanged = () => fail(409, 'conflict', 'The parent directory changed. Reload before saving.')
const invalidLink = () => fail(403, 'invalid-path', 'Links are not editable.')
const fileInfo = path => lstat(path, { bigint: true })

// Without proc-fd paths, check each directory (including Windows junctions)
// and revalidate the original parent around file access and before replacement.
async function checkedParent(root, parts) {
  const parent = join(root, ...parts.slice(0, -1))
  const volume = parse(parent).root
  async function inspect() {
    let path = volume
    let stat = await fileInfo(path)
    for (const part of parent.slice(volume.length).split(sep).filter(Boolean)) {
      path = join(path, part)
      stat = await fileInfo(path)
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw invalidLink()
    }
    if (relative(parent, await realpath(parent)) !== '') throw invalidLink()
    return stat
  }
  const original = await inspect()
  return {
    parent, path: join(parent, parts.at(-1)),
    async verify() { if (!identity(original, await inspect())) throw parentChanged() },
    async verifyEntry(path, expected) {
      await this.verify()
      const entry = await fileInfo(path)
      if (entry.isSymbolicLink() || relative(path, await realpath(path)) !== '') throw invalidLink()
      if (!identity(entry, expected)) throw fileChanged()
    },
  }
}

// Linux proc-fd paths retain directory identity even if an ancestor is renamed.
async function pinned(root, parts) {
  if (process.platform === 'darwin' || process.platform === 'win32') {
    // macOS exposes temporary directories through system aliases under /private.
    if (process.platform === 'darwin' && /^\/(var|tmp)\//u.test(root)) root = '/private' + root
    return checkedParent(root, parts)
  }
  if (process.platform !== 'linux' || !C.O_NOFOLLOW) throw fail(503, 'unsupported-platform', 'File editing is unavailable on this platform.')
  const handles = []
  const directory = async path => { const h = await open(path, C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW); handles.push(h); return h }
  try {
    let parent = await directory('/')
    for (const component of resolve(root).split('/').filter(Boolean)) parent = await directory(`/proc/self/fd/${parent.fd}/${component}`)
    for (const component of parts.slice(0, -1)) parent = await directory(`/proc/self/fd/${parent.fd}/${component}`)
    const base = `/proc/self/fd/${parent.fd}`
    return {
      path: join(base, parts.at(-1)), parent: base,
      sync: () => parent.sync(), stat: () => parent.stat({ bigint: true }),
      async verify() {
        const live = await pinned(root, parts)
        try { if (!identity(await this.stat(), await live.stat())) throw parentChanged() }
        finally { await live.close() }
      },
      async close() { for (const h of handles.reverse()) await h.close() },
    }
  } catch (error) { for (const h of handles.reverse()) await h.close(); throw error }
}
async function readOpened(pin) {
  const entry = await fileInfo(pin.path)
  if (entry.isSymbolicLink()) throw invalidLink()
  if (!entry.isFile()) throw fail(415, 'not-file', 'Only existing regular files are editable.')
  const handle = await open(pin.path, C.O_RDONLY | (C.O_NOFOLLOW ?? 0) | (C.O_NONBLOCK ?? 0))
  try {
    const stat = await handle.stat({ bigint: true })
    if (!identity(stat, entry)) throw fileChanged()
    if (!stat.isFile()) throw fail(415, 'not-file', 'Only existing regular files are editable.')
    if (stat.size > MAX_BYTES) throw fail(413, 'too-large', 'Text files may not exceed 2 MiB.')
    const bytes = Buffer.alloc(MAX_BYTES + 1); let used = 0
    while (used < bytes.length) { const { bytesRead } = await handle.read(bytes, used, bytes.length - used, used); if (!bytesRead) break; used += bytesRead }
    if (used > MAX_BYTES) throw fail(413, 'too-large', 'Text files may not exceed 2 MiB.')
    const data = bytes.subarray(0, used), content = decode(data)
    const after = await handle.stat({ bigint: true })
    if (!identity(stat, after) || stat.size !== after.size || stat.mtimeNs !== after.mtimeNs || stat.ctimeNs !== after.ctimeNs) throw fail(409, 'conflict', 'The file changed while being read. Reload before saving.')
    await pin.verifyEntry?.(pin.path, after)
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
      // Case-insensitive filesystems can expose one file under several names.
      const key = process.platform === 'linux' ? `${scope.root}\0${path}` : scope.root.toLowerCase()
      const previous = queues.get(key) ?? Promise.resolve()
      const work = previous.catch(() => {}).then(async () => {
        const freshScope = scopeOf(sessionId)
        if (freshScope.root !== scope.root) throw fail(409, 'conflict', 'The Session workspace changed. Reload before saving.')
        if (body && !freshScope.writable) throw fail(403, 'read-only', 'This Session is read-only.')
        const pin = await pinned(scope.root, parts)
        let temporary, tempStat
        try {
          const old = await readOpened(pin)
          if (!body) return { content: old.content, revision: old.revision, writable: freshScope.writable }
          if (body.revision !== old.revision) throw fail(409, 'conflict', 'The file changed. Reload before saving; no overwrite was performed.')
          if (body.bytes.equals(old.bytes)) return { content: old.content, revision: old.revision, writable: true }
          // Exclusive creation in the target directory prevents partial writes.
          // Rename does not follow a final symlink. External writers still have a
          // small check/rename race: Node has no filesystem compare-and-swap rename.
          const candidate = join(pin.parent, `.dsh-edit-${randomUUID()}.tmp`)
          const temp = await open(candidate, 'wx', 0o600)
          temporary = candidate
          try {
            tempStat = await temp.stat({ bigint: true })
            await pin.verifyEntry?.(temporary, tempStat)
            await temp.writeFile(body.bytes)
            if (process.platform !== 'win32') await temp.chmod(Number(old.stat.mode & 0o777n))
            await temp.sync()
          } finally { await temp.close() }
          const current = await readOpened(pin)
          if (!identity(old.stat, current.stat) || current.revision !== old.revision) throw fileChanged()
          const finalScope = scopeOf(sessionId)
          if (finalScope.root !== scope.root) throw fail(409, 'conflict', 'The Session workspace changed. Reload before saving.')
          if (!finalScope.writable) throw fail(403, 'read-only', 'This Session is read-only.')
          // Confirm the pinned parent is still the live workspace-relative parent.
          await pin.verify()
          if (!identity(tempStat, await fileInfo(temporary))) throw fail(409, 'conflict', 'The temporary file changed. Reload before saving.')
          const entry = await fileInfo(pin.path)
          if (entry.isSymbolicLink() || !identity(current.stat, entry) || entry.size !== current.stat.size ||
              entry.mtimeNs !== current.stat.mtimeNs || entry.ctimeNs !== current.stat.ctimeNs) throw fileChanged()
          await rename(temporary, pin.path); temporary = undefined
          // fsync the directory after rename for best-effort crash durability. A
          // sync failure cannot roll back a rename that already committed.
          await pin.sync?.().catch(() => {})
          return { content: body.content, revision: hash(body.bytes), writable: true }
        } finally {
          if (temporary && tempStat) {
            try {
              await pin.verifyEntry?.(temporary, tempStat)
              if (identity(tempStat, await fileInfo(temporary))) await unlink(temporary)
            } catch { /* Never remove a replacement or follow a changed parent. */ }
          }
          await pin.close?.()
        }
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
