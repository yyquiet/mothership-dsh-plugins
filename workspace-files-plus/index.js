/**
 * Host half of the workspace files plugin: authenticated HTTP routes for the
 * Files page's mutations (create, rename, move, delete, upload) and downloads
 * (single file, folder, or selection as a zip).
 *
 * Every route asks the composition's `connection` service for a rejection
 * first, so browser authentication plus the Host/Origin fence guard it. On top
 * of that fence each route resolves the Session's own workspace root, rejects
 * relative paths that try to leave it, refuses to act on symbolic links, and
 * honours the Session's sandbox mode: a `read-only` Session may list and
 * download, never mutate.
 *
 * Mutations use Node's filesystem directly because the composed `ctx.fs`
 * provider has no directory creation, recursive removal, or copy operation;
 * reads go through the same Node calls so one path fence covers everything.
 */
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath, rename, rm, stat } from 'node:fs/promises'
import { once } from 'node:events'
import { basename, dirname, join, resolve, sep } from 'node:path'

/** Route prefix owned by this plugin. */
const BASE = '/dsh-workspace-files-plus'

/** JSON request bodies are tiny; anything larger is hostile. */
const MAX_JSON_BYTES = 1024 * 1024

/** Natural, case-insensitive name order: `a2` before `a10`, as the file tree sorts. */
const NAME_ORDER = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** Whether `candidate` is `root` or a descendant of it. */
const DEFAULTS = {
  maxUploadBytes: 512 * 1024 * 1024,
  maxArchiveBytes: 1024 * 1024 * 1024,
  maxEntries: 5000,
}

/** Cordis function-plugin name. */
export const name = 'workspace-files-plus'

/** The route carrier and the trust fence guarding every route. */
export const inject = ['webServer', 'connection']

/** Common media types for downloads; everything else is served as bytes. */
const MEDIA_TYPES = {
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  markdown: 'text/markdown; charset=utf-8',
  json: 'application/json; charset=utf-8',
  yml: 'text/yaml; charset=utf-8',
  yaml: 'text/yaml; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  cjs: 'text/javascript; charset=utf-8',
  ts: 'text/plain; charset=utf-8',
  tsx: 'text/plain; charset=utf-8',
  jsx: 'text/plain; charset=utf-8',
  css: 'text/css; charset=utf-8',
  html: 'text/html; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

/** JSON response with live facts that must never be cached. */
function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.end(JSON.stringify(payload))
}

/** Diagnostic failure body; the Client shows `message`. */
function sendError(res, status, code, message) {
  sendJson(res, status, { error: { code, message } })
}

/** Map a body-read failure to its status and diagnostic. */
function sendBodyError(res, code) {
  if (code === 'too-large') {
    sendError(res, 413, code, 'The request body is too large.')
    return
  }
  if (code === 'unsupported-media-type') {
    sendError(res, 415, code, 'Send application/json.')
    return
  }
  sendError(res, 400, code, 'Send a JSON object body.')
}

/** 405 listing the methods a route answers. */
function sendMethodNotAllowed(res, methods) {
  res.statusCode = 405
  res.setHeader('allow', methods.join(', '))
  res.end()
}

/** Collect a bounded request body as UTF-8 text; null past the ceiling (stream drained). */
async function readBoundedText(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.byteLength
    if (size > limit) {
      req.resume()
      return null
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

/** Parse one JSON object body; null for a non-JSON or non-object payload. */
async function readJsonBody(req, limit) {
  const essence = String(req.headers['content-type']).split(';', 1)[0]?.trim().toLowerCase()
  if (essence !== 'application/json') return { error: 'unsupported-media-type' }
  const text = await readBoundedText(req, limit)
  if (text === null) return { error: 'too-large' }
  let body
  try {
    body = JSON.parse(text)
  } catch {
    return { error: 'malformed-json' }
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { error: 'malformed-json' }
  return { body }
}

/** Normalize one workspace-relative path; null when it is absolute or escapes the root. */
function normalizeRelative(raw) {
  if (typeof raw !== 'string') return null
  let path = raw.replace(/\\/g, '/').trim()
  if (path === '' || path === '.') return ''
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.includes('\u0000')) return null
  const segments = []
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') return null
    segments.push(segment)
  }
  return segments.join('/')
}

/** One user-supplied entry name: a single segment, never a path. */
function normalizeName(raw) {
  if (typeof raw !== 'string') return null
  const name = raw.trim()
  if (name === '' || name === '.' || name === '..') return null
  if (name.length > 255 || /[/\\\u0000-\u001f\u007f]/.test(name)) return null
  return name
}

/** Whether `candidate` is `root` or a descendant of it. */
function insideOf(root, candidate) {
  return candidate === root || candidate.startsWith(`${root}${sep}`)
}

/** A directory joined with one normalized relative path, guarded by string containment. */
function joinRelative(root, relative) {
  if (relative === '') return root
  const joined = join(root, ...relative.split('/'))
  return insideOf(root, joined) ? joined : undefined
}

/**
 * Resolve one relative path inside a real workspace root, following links to
 * prove containment. A missing target is proved through its nearest existing
 * ancestor — however many levels up that is — so creating a nested path cannot
 * be aimed outside the root.
 */
async function securePath(rootReal, relative, { mustExist = false } = {}) {
  const abs = joinRelative(rootReal, relative)
  if (abs === undefined) return undefined
  const existing = await realpath(abs).catch(() => undefined)
  if (existing !== undefined) return insideOf(rootReal, existing) ? abs : undefined
  if (mustExist) return undefined
  // Walk up to the nearest ancestor that exists; a sibling symlink planted
  // deeper in the missing tail cannot exist yet, so this walk is the whole proof.
  let walked = abs
  for (;;) {
    const parent = dirname(walked)
    // Leaving the subtree proves nothing about the missing tail.
    if (parent === walked || !insideOf(rootReal, parent)) return undefined
    const resolved = await realpath(parent).catch(() => undefined)
    if (resolved !== undefined) return insideOf(rootReal, resolved) ? abs : undefined
    walked = parent
  }
}

/** `content-disposition` carrying a UTF-8 filename plus an ASCII fallback. */
function disposition(name) {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

/** Media type for a downloaded file name. */
function mediaTypeOf(name) {
  const extension = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : ''
  return MEDIA_TYPES[extension] ?? 'application/octet-stream'
}

/** CRC-32 table for the store-only zip encoder. */
const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[index] = value
  }
  return table
})()

/** CRC-32 of one file, read in chunks so a large member never lands in memory. */
async function crc32OfFile(path) {
  let crc = 0xffffffff
  for await (const chunk of createReadStream(path)) {
    const bytes = chunk
    for (let index = 0; index < bytes.length; index += 1) crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** MS-DOS date and time fields of one modification instant. */
function dosStamp(time) {
  const date = new Date(time)
  const year = Math.max(1980, date.getFullYear())
  return {
    time: ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() / 2) & 0x1f),
    date: (((year - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0xf) << 5) | (date.getDate() & 0x1f),
  }
}

/** Write one buffer to a response, awaiting backpressure. */
async function writeChunk(res, chunk) {
  if (chunk.length === 0) return
  if (!res.write(chunk)) await once(res, 'drain')
}

/**
 * Walk one directory into zip members, keeping each entry's archive-relative
 * name. Symbolic links are skipped: following them could escape the root or
 * loop, and an archive is a copy, not a live tree.
 */
async function collectMembers(absDir, prefix, members, limits) {
  const dirents = await readdir(absDir, { withFileTypes: true })
  dirents.sort((left, right) => left.name.localeCompare(right.name))
  if (dirents.length === 0 && prefix !== '') {
    const info = await lstat(absDir).catch(() => undefined)
    members.push({ name: `${prefix}/`, dir: true, time: info?.mtimeMs ?? Date.now() })
    return
  }
  for (const dirent of dirents) {
    const abs = join(absDir, dirent.name)
    const name = prefix === '' ? dirent.name : `${prefix}/${dirent.name}`
    const info = await lstat(abs).catch(() => undefined)
    if (info === undefined || info.isSymbolicLink()) continue
    if (info.isDirectory()) {
      await collectMembers(abs, name, members, limits)
      continue
    }
    if (!info.isFile()) continue
    if (members.length >= limits.maxEntries) throw Object.assign(new Error('archive-too-large'), { code: 'ARCHIVE_TOO_LARGE' })
    limits.total += info.size
    if (limits.total > limits.max) throw Object.assign(new Error('archive-too-large'), { code: 'ARCHIVE_TOO_LARGE' })
    members.push({ name, abs, size: info.size, time: info.mtimeMs })
  }
}

/**
 * Stream a store-only zip of `members` to the response. Entries are written in
 * order; each member's CRC is computed by one read pass before its local
 * header, so no member is buffered whole. A disconnected client ends the walk.
 */
async function streamZip(res, members) {
  let offset = 0
  const central = []
  const abandoned = new Promise((_, fail) => {
    res.once('close', () => fail(Object.assign(new Error('client-closed'), { code: 'CLOSED' })))
  })
  abandoned.catch(() => {})
  const send = chunk => Promise.race([writeChunk(res, chunk), abandoned])
  res.statusCode = 200
  for (const member of members) {
    const encoded = Buffer.from(member.name, 'utf8')
    const stamp = dosStamp(member.time)
    const crc = member.dir ? 0 : await crc32OfFile(member.abs)
    const size = member.dir ? 0 : member.size
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(stamp.time, 10)
    local.writeUInt16LE(stamp.date, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(size, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(encoded.length, 26)
    local.writeUInt16LE(0, 28)
    await send(local)
    await send(encoded)
    if (!member.dir) {
      for await (const chunk of createReadStream(member.abs)) await send(chunk)
    }
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 4)
    entry.writeUInt16LE(20, 6)
    entry.writeUInt16LE(0x0800, 8)
    entry.writeUInt16LE(0, 10)
    entry.writeUInt16LE(stamp.time, 12)
    entry.writeUInt16LE(stamp.date, 14)
    entry.writeUInt32LE(crc, 16)
    entry.writeUInt32LE(size, 20)
    entry.writeUInt32LE(size, 24)
    entry.writeUInt16LE(encoded.length, 28)
    entry.writeUInt16LE(0, 30)
    entry.writeUInt16LE(0, 32)
    entry.writeUInt16LE(0, 34)
    entry.writeUInt16LE(0, 36)
    entry.writeUInt32LE(member.dir ? 0x10 : 0, 38)
    entry.writeUInt32LE(offset, 42)
    central.push(Buffer.concat([entry, encoded]))
    offset += local.length + encoded.length + size
  }
  const directory = Buffer.concat(central)
  await send(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(central.length, 8)
  end.writeUInt16LE(central.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)
  await send(end)
  await new Promise(done => res.end(done))
}

/** Read one entry's metadata without following a final symbolic link. */
async function infoOf(abs) {
  const info = await lstat(abs)
  return {
    kind: info.isSymbolicLink() ? 'link' : info.isDirectory() ? 'dir' : info.isFile() ? 'file' : 'other',
    size: info.isFile() ? info.size : undefined,
    mtime: info.mtimeMs,
  }
}

/**
 * Describe one directory child for the Client. A symbolic link is followed for
 * display (a link to a folder is a folder to the user) and reported as `other`
 * when it dangles.
 */
async function childInfoOf(abs) {
  const info = await lstat(abs).catch(() => undefined)
  if (info === undefined) return undefined
  const target = info.isSymbolicLink() ? await stat(abs).catch(() => undefined) : info
  if (target === undefined) return { kind: 'other', size: undefined, mtime: info.mtimeMs }
  return {
    kind: target.isDirectory() ? 'dir' : target.isFile() ? 'file' : 'other',
    size: target.isFile() ? target.size : undefined,
    mtime: target.mtimeMs,
  }
}

/**
 * Register every route behind the connection trust fence.
 * @param ctx - Host context carrying `webServer` and `connection`.
 * @param config - optional limits from the bundle row.
 */
export function apply(ctx, config) {
  const limits = { ...DEFAULTS, ...(config ?? {}) }

  /** Resolve one Session's workspace root and sandbox mode from live services. */
  const rootOf = (sessionId) => {
    if (typeof sessionId !== 'string' || sessionId === '') return undefined
    const sessions = ctx.get('sessions')
    const session = sessions === undefined ? undefined : sessions.get(sessionId)
    const policy = ctx.get('sandboxPolicy')
    let root
    let mode
    if (policy !== undefined && session !== undefined) {
      try {
        const resolved = policy.resolve({ session })
        root = resolved.workspaceRoot
        mode = resolved.mode
      } catch {
        // A malformed recorded cwd leaves the service's own fallback root below.
      }
    }
    if (root === undefined && session?.header?.cwd !== undefined) {
      root = session.header.cwd
      mode = policy === undefined ? undefined : policy.defaultMode
    }
    if (root === undefined) return undefined
    return { root: resolve(root), mode: mode ?? 'workspace-write' }
  }

  /** Answer an untrusted request; true when it was rejected. */
  const rejected = (req, res) => {
    const connection = ctx.get('connection')
    const rejection = connection === undefined ? undefined : connection.requestRejection(req)
    if (rejection === undefined) return false
    res.statusCode = rejection
    res.end()
    return true
  }

  /** Shared prologue: fence, session root, and a writable check. */
  const scoped = async (req, res, url, { mutate = false } = {}) => {
    if (rejected(req, res)) return undefined
    const scope = rootOf(url.searchParams.get('session') ?? undefined)
    if (scope === undefined) {
      sendError(res, 404, 'no-workspace', 'This Session has no workspace directory.')
      return undefined
    }
    if (mutate && scope.mode === 'read-only') {
      sendError(res, 403, 'read-only', 'This Session is read-only; the filesystem may not change.')
      return undefined
    }
    const rootReal = await realpath(scope.root).catch(() => undefined)
    if (rootReal === undefined) {
      sendError(res, 404, 'no-workspace', 'The workspace directory is not reachable.')
      return undefined
    }
    return { root: scope.root, rootReal, mode: scope.mode }
  }

  /** Report a refused target path in the same shape for every route. */
  const invalidPath = (res, detail) => sendError(res, 400, 'invalid-path', detail ?? 'The path is not inside this workspace.')

  // ---- one directory listing -------------------------------------------------
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${BASE}/list`,
    handler: async (req, res) => {
      const scope = await scoped(req, res, new URL(String(req.url), 'http://localhost'))
      if (scope === undefined) return
      if (req.method !== 'GET') {
        sendMethodNotAllowed(res, ['GET'])
        return
      }
      const url = new URL(String(req.url), 'http://localhost')
      const relative = normalizeRelative(url.searchParams.get('path') ?? '')
      if (relative === null) {
        invalidPath(res)
        return
      }
      const abs = await securePath(scope.rootReal, relative, { mustExist: true })
      if (abs === undefined) {
        invalidPath(res)
        return
      }
      const info = await lstat(abs).catch(() => undefined)
      if (info === undefined || !info.isDirectory()) {
        sendError(res, 400, 'not-a-directory', 'That path is not a directory.')
        return
      }
      const dirents = await readdir(abs, { withFileTypes: true })
      // Sort before truncating: `readdir` order is the filesystem's, so cutting first
      // would drop whichever entries happened to come last, folders included.
      const ordered = []
      for (const dirent of dirents) {
        const child = await childInfoOf(join(abs, dirent.name)).catch(() => undefined)
        if (child === undefined) continue
        ordered.push({ name: dirent.name, kind: child.kind, size: child.size, mtime: child.mtime })
      }
      ordered.sort((left, right) => {
        if ((left.kind === 'dir') !== (right.kind === 'dir')) return left.kind === 'dir' ? -1 : 1
        return NAME_ORDER.compare(left.name, right.name)
      })
      const truncated = ordered.length > limits.maxEntries
      const entries = truncated ? ordered.slice(0, limits.maxEntries) : ordered
      sendJson(res, 200, { path: relative, root: scope.root, entries, truncated })
    },
  }), `workspace-files-plus: GET ${BASE}/list`)

  // ---- create one folder or empty file --------------------------------------
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${BASE}/create`,
    handler: async (req, res) => {
      const scope = await scoped(req, res, new URL(String(req.url), 'http://localhost'), { mutate: true })
      if (scope === undefined) return
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, ['POST'])
        return
      }
      const parsed = await readJsonBody(req, MAX_JSON_BYTES)
      if (parsed.error !== undefined) {
        sendBodyError(res, parsed.error)
        return
      }
      const relativeDir = normalizeRelative(parsed.body.dir ?? '')
      const name = normalizeName(parsed.body.name)
      const kind = parsed.body.kind === 'dir' ? 'dir' : 'file'
      if (relativeDir === null || name === null) {
        invalidPath(res, 'A name must be one path segment without separators.')
        return
      }
      const parent = await securePath(scope.rootReal, relativeDir, { mustExist: true })
      if (parent === undefined) {
        invalidPath(res)
        return
      }
      const target = join(parent, name)
      if (!insideOf(scope.rootReal, target)) {
        invalidPath(res)
        return
      }
      try {
        if (kind === 'dir') {
          await mkdir(target)
        } else {
          const handle = await open(target, 'wx')
          await handle.close()
        }
      } catch (error) {
        if (error?.code === 'EEXIST') {
          sendError(res, 409, 'exists', 'A file or folder with that name already exists.')
          return
        }
        throw error
      }
      sendJson(res, 201, { path: relativeDir === '' ? name : `${relativeDir}/${name}`, kind })
    },
  }), `workspace-files-plus: POST ${BASE}/create`)

  // ---- rename one entry ------------------------------------------------------
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${BASE}/rename`,
    handler: async (req, res) => {
      const scope = await scoped(req, res, new URL(String(req.url), 'http://localhost'), { mutate: true })
      if (scope === undefined) return
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, ['POST'])
        return
      }
      const parsed = await readJsonBody(req, MAX_JSON_BYTES)
      if (parsed.error !== undefined) {
        sendBodyError(res, parsed.error)
        return
      }
      const relative = normalizeRelative(parsed.body.path ?? '')
      const name = normalizeName(parsed.body.name)
      if (relative === null || relative === '' || name === null) {
        invalidPath(res, 'Pick one entry and a name without separators.')
        return
      }
      const abs = await securePath(scope.rootReal, relative, { mustExist: true })
      if (abs === undefined) {
        invalidPath(res)
        return
      }
      const info = await infoOf(abs)
      if (info.kind === 'link') {
        sendError(res, 400, 'symbolic-link', 'Symbolic links cannot be renamed from here.')
        return
      }
      const target = join(dirname(abs), name)
      if (!insideOf(scope.rootReal, target)) {
        invalidPath(res)
        return
      }
      if (await lstat(target).catch(() => undefined) !== undefined) {
        sendError(res, 409, 'exists', 'A file or folder with that name already exists.')
        return
      }
      await rename(abs, target)
      const relativeDir = relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : ''
      sendJson(res, 200, { path: relativeDir === '' ? name : `${relativeDir}/${name}` })
    },
  }), `workspace-files-plus: POST ${BASE}/rename`)

  // ---- move entries into one directory ---------------------------------------
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${BASE}/move`,
    handler: async (req, res) => {
      const scope = await scoped(req, res, new URL(String(req.url), 'http://localhost'), { mutate: true })
      if (scope === undefined) return
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, ['POST'])
        return
      }
      const parsed = await readJsonBody(req, MAX_JSON_BYTES)
      if (parsed.error !== undefined) {
        sendBodyError(res, parsed.error)
        return
      }
      const targetDirRelative = normalizeRelative(parsed.body.targetDir ?? '')
      const targets = Array.isArray(parsed.body.targets) ? parsed.body.targets : undefined
      if (targetDirRelative === null || targets === undefined || targets.length === 0) {
        invalidPath(res, 'Pick entries and one target folder.')
        return
      }
      const targetDir = await securePath(scope.rootReal, targetDirRelative, { mustExist: true })
      if (targetDir === undefined) {
        invalidPath(res)
        return
      }
      const targetInfo = await lstat(targetDir).catch(() => undefined)
      if (targetInfo === undefined || !targetInfo.isDirectory()) {
        sendError(res, 400, 'not-a-directory', 'The target is not a folder.')
        return
      }
      const moved = []
      const failed = []
      for (const raw of targets.slice(0, 500)) {
        const relative = normalizeRelative(raw)
        if (relative === null || relative === '') {
          failed.push({ path: typeof raw === 'string' ? raw : '', reason: 'invalid-path' })
          continue
        }
        const abs = await securePath(scope.rootReal, relative, { mustExist: true })
        if (abs === undefined) {
          failed.push({ path: relative, reason: 'invalid-path' })
          continue
        }
        const info = await infoOf(abs)
        // Moving a folder into itself or below itself is refused before any I/O.
        if (info.kind === 'dir' && insideOf(abs, targetDir)) {
          failed.push({ path: relative, reason: 'into-itself' })
          continue
        }
        if (info.kind === 'link') {
          failed.push({ path: relative, reason: 'symbolic-link' })
          continue
        }
        const destination = join(targetDir, basename(abs))
        if (!insideOf(scope.rootReal, destination)) {
          failed.push({ path: relative, reason: 'invalid-path' })
          continue
        }
        if (await lstat(destination).catch(() => undefined) !== undefined) {
          failed.push({ path: relative, reason: 'exists' })
          continue
        }
        try {
          await rename(abs, destination)
          moved.push({
            from: relative,
            to: targetDirRelative === '' ? basename(destination) : `${targetDirRelative}/${basename(destination)}`,
          })
        } catch (error) {
          failed.push({ path: relative, reason: error?.code ?? 'failed' })
        }
      }
      sendJson(res, 200, { moved, failed })
    },
  }), `workspace-files-plus: POST ${BASE}/move`)

  // ---- delete entries --------------------------------------------------------
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${BASE}/delete`,
    handler: async (req, res) => {
      const scope = await scoped(req, res, new URL(String(req.url), 'http://localhost'), { mutate: true })
      if (scope === undefined) return
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, ['POST'])
        return
      }
      const parsed = await readJsonBody(req, MAX_JSON_BYTES)
      if (parsed.error !== undefined) {
        sendBodyError(res, parsed.error)
        return
      }
      const targets = Array.isArray(parsed.body.targets) ? parsed.body.targets : undefined
      if (targets === undefined || targets.length === 0) {
        invalidPath(res, 'Pick at least one entry.')
        return
      }
      const deleted = []
      const failed = []
      for (const raw of targets.slice(0, 500)) {
        const relative = normalizeRelative(raw)
        if (relative === null || relative === '') {
          failed.push({ path: typeof raw === 'string' ? raw : '', reason: 'invalid-path' })
          continue
        }
        const abs = await securePath(scope.rootReal, relative, { mustExist: true })
        if (abs === undefined) {
          failed.push({ path: relative, reason: 'invalid-path' })
          continue
        }
        try {
          await rm(abs, { recursive: true, force: false })
          deleted.push(relative)
        } catch (error) {
          failed.push({ path: relative, reason: error?.code ?? 'failed' })
        }
      }
      sendJson(res, 200, { deleted, failed })
    },
  }), `workspace-files-plus: POST ${BASE}/delete`)

  // ---- upload one file -------------------------------------------------------
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${BASE}/upload`,
    handler: async (req, res) => {
      const url = new URL(String(req.url), 'http://localhost')
      const scope = await scoped(req, res, url, { mutate: true })
      if (scope === undefined) return
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, ['POST'])
        return
      }
      const relative = normalizeRelative(url.searchParams.get('path') ?? '')
      if (relative === null || relative === '') {
        invalidPath(res, 'Send the destination path of one file.')
        return
      }
      const abs = joinRelative(scope.rootReal, relative)
      if (abs === undefined) {
        invalidPath(res)
        return
      }
      const parent = await securePath(scope.rootReal, relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : '', { mustExist: false })
      if (parent !== undefined) await mkdir(parent, { recursive: true })
      const guard = await securePath(scope.rootReal, relative)
      if (guard === undefined) {
        invalidPath(res)
        return
      }
      const declared = Number(req.headers['content-length'] ?? Number.NaN)
      if (Number.isFinite(declared) && declared > limits.maxUploadBytes) {
        sendError(res, 413, 'too-large', 'That file is larger than this plugin allows.')
        return
      }
      const stream = createWriteStream(abs, { flags: 'w' })
      let size = 0
      let failure
      try {
        for await (const chunk of req) {
          size += chunk.byteLength
          if (size > limits.maxUploadBytes) {
            failure = 'too-large'
            break
          }
          if (!stream.write(chunk)) await once(stream, 'drain')
        }
      } catch (error) {
        failure = error?.code ?? 'upload-failed'
      }
      await new Promise(done => stream.end(done))
      if (failure !== undefined) {
        await rm(abs, { force: true })
        if (failure === 'too-large') sendError(res, 413, 'too-large', 'That file is larger than this plugin allows.')
        else sendError(res, 400, 'upload-failed', 'The upload was interrupted.')
        return
      }
      sendJson(res, 201, { path: relative, size })
    },
  }), `workspace-files-plus: POST ${BASE}/upload`)

  // ---- download one file or one folder ---------------------------------------
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${BASE}/download`,
    handler: async (req, res) => {
      const url = new URL(String(req.url), 'http://localhost')
      const scope = await scoped(req, res, url)
      if (scope === undefined) return
      if (req.method !== 'GET') {
        sendMethodNotAllowed(res, ['GET'])
        return
      }
      const relative = normalizeRelative(url.searchParams.get('path') ?? '')
      if (relative === null || relative === '') {
        invalidPath(res, 'Pick one entry to download.')
        return
      }
      const abs = await securePath(scope.rootReal, relative, { mustExist: true })
      if (abs === undefined) {
        invalidPath(res)
        return
      }
      const info = await stat(abs).catch(() => undefined)
      if (info === undefined) {
        sendError(res, 404, 'missing', 'That entry no longer exists.')
        return
      }
      const name = basename(abs)
      if (info.isFile()) {
        res.statusCode = 200
        res.setHeader('content-type', mediaTypeOf(name))
        res.setHeader('content-length', String(info.size))
        res.setHeader('content-disposition', disposition(name))
        res.setHeader('cache-control', 'no-store')
        res.setHeader('x-content-type-options', 'nosniff')
        await new Promise((done, fail) => {
          const source = createReadStream(abs)
          source.on('error', fail)
          source.on('end', done)
          source.pipe(res)
          res.on('close', () => { source.destroy() })
        }).catch(() => { res.destroy() })
        return
      }
      if (!info.isDirectory()) {
        sendError(res, 400, 'not-a-file', 'Only files and folders can be downloaded.')
        return
      }
      const members = []
      try {
        await collectMembers(abs, name, members, { total: 0, max: limits.maxArchiveBytes, maxEntries: limits.maxEntries })
      } catch (error) {
        if (error?.code === 'ARCHIVE_TOO_LARGE') {
          sendError(res, 413, 'too-large', 'That folder is larger than this plugin allows in one archive.')
          return
        }
        throw error
      }
      res.setHeader('content-type', 'application/zip')
      res.setHeader('content-disposition', disposition(`${name}.zip`))
      res.setHeader('cache-control', 'no-store')
      res.setHeader('x-content-type-options', 'nosniff')
      try {
        await streamZip(res, members)
      } catch {
        // The client left mid-archive: headers are already out, so close the socket.
        res.destroy()
      }
    },
  }), `workspace-files-plus: GET ${BASE}/download`)

  // ---- download a selection as one archive -----------------------------------
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${BASE}/archive`,
    handler: async (req, res) => {
      const scope = await scoped(req, res, new URL(String(req.url), 'http://localhost'))
      if (scope === undefined) return
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, ['POST'])
        return
      }
      const parsed = await readJsonBody(req, MAX_JSON_BYTES)
      if (parsed.error !== undefined) {
        sendBodyError(res, parsed.error)
        return
      }
      const targets = Array.isArray(parsed.body.targets) ? parsed.body.targets : undefined
      if (targets === undefined || targets.length === 0) {
        invalidPath(res, 'Pick at least one entry.')
        return
      }
      const members = []
      const budget = { total: 0, max: limits.maxArchiveBytes, maxEntries: limits.maxEntries }
      try {
        for (const raw of targets.slice(0, 500)) {
          const relative = normalizeRelative(raw)
          if (relative === null || relative === '') continue
          const abs = await securePath(scope.rootReal, relative, { mustExist: true })
          if (abs === undefined) continue
          const info = await stat(abs).catch(() => undefined)
          if (info === undefined) continue
          const name = basename(abs)
          if (info.isDirectory()) await collectMembers(abs, name, members, budget)
          else {
            budget.total += info.size
            if (budget.total > budget.max) throw Object.assign(new Error('archive-too-large'), { code: 'ARCHIVE_TOO_LARGE' })
            members.push({ name, abs, size: info.size, time: info.mtimeMs })
          }
        }
      } catch (error) {
        if (error?.code === 'ARCHIVE_TOO_LARGE') {
          sendError(res, 413, 'too-large', 'That selection is larger than this plugin allows in one archive.')
          return
        }
        throw error
      }
      if (members.length === 0) {
        sendError(res, 404, 'missing', 'Nothing in that selection still exists.')
        return
      }
      const rootName = basename(scope.rootReal)
      res.setHeader('content-type', 'application/zip')
      res.setHeader('content-disposition', disposition(`${rootName}.zip`))
      res.setHeader('cache-control', 'no-store')
      res.setHeader('x-content-type-options', 'nosniff')
      try {
        await streamZip(res, members)
      } catch {
        res.destroy()
      }
    },
  }), `workspace-files-plus: POST ${BASE}/archive`)
}
