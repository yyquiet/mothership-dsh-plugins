import { Worker } from 'node:worker_threads';
import { isAbsolute, relative, sep } from 'node:path';
import { LIMITS, PublicError, candidate, basename, integer, pageOf } from './src/shared.mjs';

export const name = 'business-ui-work-steps';
export const inject = ['connection', 'sessionQuery', 'sessions', 'sandboxPolicy', 'fs', 'sessionController'];
export const HOST_LIMITS = Object.freeze({ requests: 4, parsers: 2, cacheIdleMs: 65000 });
const noStore = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const pagePath = '/api/business-ui-work-steps.page';
const openPath = '/api/business-ui-work-steps.open';
const error = (code, status) => { throw new PublicError(code, status); };
const json = (body, status = 200) => Response.json(body, { status, headers: noStore });
const decimal = value => value !== null && /^\d+$/.test(value) ? Number(value) : NaN;

export function queryOf(request, open = false) {
  const params = new URL(request.url).searchParams;
  const allowed = new Set(open ? ['sessionId', 'seq', 'index'] : ['sessionId', 'seq', 'index', 'query', 'page', 'abnormal', 'refresh']);
  for (const key of params.keys()) if (!allowed.has(key) || params.getAll(key).length !== 1) error('bad-request', 400);
  const sessionId = params.get('sessionId');
  const seq = decimal(params.get('seq')), index = decimal(params.get('index'));
  const query = params.get('query') ?? '', page = decimal(params.get('page') ?? '0');
  const abnormal = params.get('abnormal') ?? '0', refresh = params.get('refresh') ?? '0';
  if (!sessionId || sessionId.length > 128 || !/^[A-Za-z0-9_-]+$/.test(sessionId) || !integer(seq) || !integer(index, 10000) || !integer(page, LIMITS.rows) || query.length > LIMITS.query || !['0', '1'].includes(abnormal) || !['0', '1'].includes(refresh)) error('bad-request', 400);
  return { sessionId, seq, index, query, page, abnormal: abnormal === '1', refresh: refresh === '1' };
}

/** The incoming request has coordinates only; the Host owns every path decision. */
export async function authorize(ctx, input, signal) {
  signal.throwIfAborted();
  let read;
  try {
    read = await ctx.sessionQuery.readEvent({ sessionId: input.sessionId, seq: input.seq, before: 0, after: 0 }, signal);
  } catch { error('source-unavailable', 404); }
  signal.throwIfAborted();
  const { session, target, inheritedEventCount } = read;
  if (session?.id !== input.sessionId || target?.seq !== input.seq || !integer(inheritedEventCount) || input.seq < inheritedEventCount) error('source-unavailable', 403);
  const d = target.type === 'deliverables/presented' ? target.data : undefined;
  if (!d || !integer(d.turn) || d.turn < 1 || typeof d.callId !== 'string' || !d.callId || !Array.isArray(d.files)) error('source-unavailable', 404);
  const path = d.files[input.index]?.path;
  if (typeof path !== 'string' || !path.trim() || path.length > 4096 || path.includes('\0') || !candidate(basename(path))) error('source-unavailable', 404);
  // No configured fallback directory is accepted for a session without a cwd.
  const cwd = session.cwd;
  if (typeof cwd !== 'string' || !isAbsolute(cwd) || cwd.includes('\0')) error('workspace-unavailable', 403);
  const live = ctx.sessions.get(input.sessionId);
  if (live && (live.header?.cwd !== cwd || ctx.sandboxPolicy.resolve({ session: live }).workspaceRoot !== cwd)) error('workspace-unavailable', 403);
  const fs = ctx.fs;
  try {
    const root = await fs.resolve(cwd, { signal });
    const target = await fs.resolve(path, { cwd, signal });
    const rootInfo = await fs.stat(root, signal);
    if (rootInfo?.type !== 'directory' || !fs.contains(root, target)) error('workspace-unavailable', 403);
    const info = await fs.stat(target, signal);
    if (info?.type !== 'file') error('file-unavailable', 404);
    if (typeof info.version !== 'string' || !integer(info.size)) error('file-unavailable', 404);
    signal.throwIfAborted();
    return { root, target, info, fileName: basename(path), cwd };
  } catch (cause) {
    if (cause instanceof PublicError) throw cause;
    signal.throwIfAborted();
    error('file-unavailable', 404);
  }
}

function same(a, b) {
  return a.cwd === b.cwd && a.fileName === b.fileName && a.root.targetKey === b.root.targetKey && a.target.targetKey === b.target.targetKey && a.info.version === b.info.version && a.info.size === b.info.size;
}

export function parseInWorker(bytes, signal, WorkerClass = Worker) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new WorkerClass(new URL('./parser-worker.js', import.meta.url), {
      workerData: bytes,
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
    });
    let settled = false, noteExit;
    const exited = new Promise(resolveExit => { noteExit = resolveExit; });
    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      // The caller holds a parse permit until the worker has actually stopped.
      // If termination fails, keep the permit until the worker exits naturally.
      void Promise.resolve().then(() => worker.terminate()).catch(() => exited).then(() => {
        if (signal.aborted) reject(signal.reason ?? new PublicError('cancelled', 499));
        else if (err) reject(err); else resolve(result);
      });
    };
    const abort = () => finish(signal.reason ?? new PublicError('cancelled', 499));
    const timer = setTimeout(() => finish(new PublicError('parse-timeout', 422)), 8000);
    signal.addEventListener('abort', abort, { once: true });
    worker.once('message', packet => finish(packet.result ? null : new PublicError(packet.code), packet.result));
    worker.once('error', () => finish(new PublicError('invalid-workbook')));
    worker.once('exit', () => { noteExit(); finish(new PublicError('invalid-workbook')); });
    if (signal.aborted) abort();
  });
}

export function createHandlers(ctx, lifetime, parse = parseInWorker) {
  const cache = new Map();
  let activeRequests = 0, activeParsers = 0;
  function drop(key) {
    clearTimeout(cache.get(key)?.timer);
    cache.delete(key);
  }
  lifetime.addEventListener('abort', () => { for (const key of cache.keys()) drop(key); }, { once: true });
  function keyOf(input) { return JSON.stringify([input.sessionId, input.seq, input.index]); }
  async function load(request, input, signal) {
    const key = keyOf(input);
    const authorized = await authorize(ctx, input, signal);
    const fail = code => json({ kind: 'error', code, fileName: authorized.fileName });
    if (authorized.info.size > LIMITS.file) return fail('limit-exceeded');
    let parsed, problem;
    const cached = cache.get(key);
    if (!input.refresh && cached && Date.now() < cached.expires && same(cached.authorization, authorized)) {
      parsed = cached.parsed;
    } else {
      drop(key);
      if (activeParsers >= HOST_LIMITS.parsers) return fail('busy');
      activeParsers++;
      try {
        const bytes = await ctx.fs.readBytes(authorized.target, signal, LIMITS.file);
        if (bytes.length !== authorized.info.size || bytes.length > LIMITS.file) error('file-changed', 409);
        const fresh = await authorize(ctx, input, signal);
        if (!same(authorized, fresh)) error('file-changed', 409);
        parsed = await parse(bytes, signal);
      } catch (cause) {
        signal.throwIfAborted();
        if (cause instanceof PublicError && [403, 404].includes(cause.status)) throw cause;
        problem = cause instanceof PublicError ? cause.code : 'file-unavailable';
      } finally { activeParsers--; }
    }
    // Reauthorize even a cache hit and after a long parse; never expose stale rows
    // when the source or canonical workspace has changed during the request.
    const fresh = await authorize(ctx, input, signal);
    if (!same(authorized, fresh)) return fail('file-changed');
    signal.throwIfAborted();
    if (problem) return fail(problem);
    drop(key);
    const timer = setTimeout(() => drop(key), HOST_LIMITS.cacheIdleMs);
    timer.unref();
    cache.set(key, { authorization: fresh, parsed, expires: Date.now() + HOST_LIMITS.cacheIdleMs, timer });
    while (cache.size > 2) drop(cache.keys().next().value);
    return json({ kind: 'page', fileName: fresh.fileName, sheet: parsed.sheet, ...pageOf(parsed.rows, input) });
  }
  async function open(request, input, signal) {
    const authorized = await authorize(ctx, input, signal);
    const path = ctx.fs.processPath(authorized.target);
    const fresh = await authorize(ctx, input, signal);
    if (!same(authorized, fresh)) error('file-changed', 409);
    if (!ctx.sessionController.workspaceDesktop().available) {
      // Managed workbenches need an in-browser attachment preview, not a
      // desktop process. Return only a resource scoped to the checked session.
      const local = relative(ctx.fs.processPath(fresh.root), path);
      if (!local || local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local)) error('file-unavailable', 403);
      const address = `dsh-resource://file/session/${encodeURIComponent(input.sessionId)}/${local.split(sep).map(encodeURIComponent).join('/')}`;
      return json({ address });
    }
    const mapped = ctx.fs.processPathFromHostPath(path);
    if (mapped === undefined || ctx.fs.processPath(await ctx.fs.resolve(mapped, { signal })) !== path) error('desktop-unavailable', 409);
    signal.throwIfAborted();
    await ctx.sessionController.openWorkspacePath({ path }, signal);
    return new Response(null, { status: 204, headers: noStore });
  }
  return async (request, opening = false) => {
    if (request.signal.aborted || lifetime.aborted) return json({ code: 'cancelled' }, 499);
    // Session event lookup itself can be expensive. Admit before the first
    // authorization, including cached pages, invalid events and file opening.
    if (activeRequests >= HOST_LIMITS.requests) return json({ code: 'busy' }, 429);
    const signal = AbortSignal.any([request.signal, lifetime, AbortSignal.timeout(15000)]);
    activeRequests++;
    try {
      const input = queryOf(request, opening);
      return opening ? await open(request, input, signal) : await load(request, input, signal);
    } catch (cause) {
      if (signal.aborted) return json({ code: 'cancelled' }, 499);
      if (cause instanceof PublicError) return json({ code: cause.code }, cause.status);
      return json({ code: 'file-unavailable' }, 404);
    } finally { activeRequests--; }
  };
}

export function apply(ctx) {
  const lifetime = new AbortController();
  const handle = createHandlers(ctx, lifetime.signal);
  ctx.effect(() => () => lifetime.abort());
  ctx.connection.fetch.register({ path: pagePath, methods: ['GET'], requestBody: 'buffered', fetch: request => handle(request) });
  ctx.connection.fetch.register({ path: openPath, methods: ['POST'], requestBody: 'buffered', fetch: request => handle(request, true) });
}
