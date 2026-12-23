import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, symlink, mkdir, rm, stat, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { runInNewContext } from 'node:vm';
import { EventEmitter } from 'node:events';
import { authorize, createHandlers, parseInWorker, queryOf, HOST_LIMITS } from '../index.js';
import { parseWorkbook } from '../src/parser.mjs';
import { LIMITS, pageOf, visiblePage } from '../src/shared.mjs';
import { zipParts, sampleParts } from '../scripts/sample.mjs';

const signal = () => new AbortController().signal;
const fixture = (n = 125) => zipParts(sampleParts(n));
const request = (suffix = '', method = 'GET') => new Request(`http://localhost/api/business-ui-work-steps.page?sessionId=session-a&seq=12&index=0${suffix}`, { method });
const invalid = code => e => e.code === code;

test('parse real XLSX archive and paginate/search/filter precisely', () => {
  const data = parseWorkbook(fixture());
  assert.equal(data.sheet, '工序核对');
  assert.equal(data.rows.length, 125);
  assert.equal(data.rows[0].row, 2);
  assert.equal(data.rows[0].result, 'abnormal');
  const page = pageOf(data.rows, { query: '', abnormal: false, page: 2 });
  assert.equal(page.pageCount, 3); assert.equal(page.rows.length, 25); assert.equal(page.rows[0].row, 102);
  const filtered = pageOf(data.rows, { query: '尺寸偏差', abnormal: true, page: 100 });
  assert.equal(filtered.page, 0); assert.equal(filtered.matched, 18); assert.ok(filtered.rows.every(r => r.result === 'abnormal'));
});

test('a compact preview keeps the selected original row when returning from a filtered second page', () => {
  const { rows } = parseWorkbook(fixture(600));
  const { rows: page } = pageOf(rows, { query: '尺寸偏差', abnormal: true, page: 1 });
  const state = { selected: page.at(-1).row };
  const compact = visiblePage(page, state, 'inline');
  assert.deepEqual(compact.rows.map(row => row.row), [597]);
  assert.equal(compact.start, 35);
  for (const position of ['sidebar', 'fullscreen']) assert.deepEqual(visiblePage(page, state, position).rows, page);
  assert.deepEqual(visiblePage(page, { ...state, expanded: true }, 'inline').rows, page);
  assert.deepEqual(visiblePage(page, { selected: 2 }).rows.map(row => row.row), [352, 359, 366, 373, 380]);
});

test('expanding each inline page makes every grouped inspection available, including a short last page', () => {
  const { rows } = parseWorkbook(fixture(103));
  const seen = [];
  for (const page of [0, 1, 2]) {
    const data = pageOf(rows, { page, query: '', abnormal: false });
    assert.deepEqual(visiblePage(data.rows, {}).rows, data.rows.slice(0, 5));
    seen.push(...visiblePage(data.rows, { expanded: true }, 'inline').rows);
  }
  assert.deepEqual(seen, rows);
  assert.deepEqual(visiblePage([], { selected: 2 }).rows, []);
});

test('shared strings, non-contiguous row numbers, carried process and English alias', () => {
  const parts = sampleParts(1);
  parts['xl/workbook.xml'] = parts['xl/workbook.xml'].replace('工序核对', 'Work Steps');
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  parts['xl/sharedStrings.xml'] = `<sst xmlns="${ns}"><si><t>process</t></si><si><t>check item</t></si><si><t>result</t></si><si><r><t>NG</t></r></si></sst>`;
  parts['xl/worksheets/sheet1.xml'] = `<worksheet xmlns="${ns}"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>装配</t></is></c><c r="B2" t="inlineStr"><is><t>尺寸</t></is></c><c r="C2" t="s"><v>3</v></c></row><row r="4"><c r="B4" t="inlineStr"><is><t>焊接</t></is></c><c r="C4" t="s"><v>3</v></c></row></sheetData></worksheet>`;
  const data = parseWorkbook(zipParts(parts));
  assert.equal(data.rows[1].row, 4); assert.equal(data.rows[1].process, '装配'); assert.equal(data.rows[1].result, 'abnormal');
});

test('structure, formula, external relationship, DTD, CRC and archive limits reject', () => {
  assert.throws(() => parseWorkbook(zipParts(sampleParts(1, { bad: true }))), invalid('invalid-structure'));
  assert.throws(() => parseWorkbook(Buffer.from('not xlsx')), invalid('invalid-workbook'));
  const parts = sampleParts(1);
  parts['xl/worksheets/sheet1.xml'] = parts['xl/worksheets/sheet1.xml'].replace('<is><t>工序</t></is>', '<f>1+2</f>');
  assert.throws(() => parseWorkbook(zipParts(parts)), invalid('invalid-structure'));
  const outside = sampleParts(1);
  outside['xl/_rels/workbook.xml.rels'] = outside['xl/_rels/workbook.xml.rels'].replace('Target="worksheets/sheet1.xml"', 'Target="https://example.invalid/" TargetMode="External"');
  assert.throws(() => parseWorkbook(zipParts(outside)), invalid('invalid-structure'));
  const dtd = sampleParts(1); dtd['xl/workbook.xml'] = '<!DOCTYPE workbook [<!ENTITY bad "test">]>' + dtd['xl/workbook.xml'];
  assert.throws(() => parseWorkbook(zipParts(dtd)), invalid('invalid-workbook'));
  const bytes = fixture(1); bytes[bytes.length - 22 - 1] ^= 1;
  assert.throws(() => parseWorkbook(bytes), invalid('invalid-workbook'));
  assert.throws(() => parseWorkbook(Buffer.alloc(LIMITS.file + 1)), invalid('limit-exceeded'));
  const inflated = sampleParts(1); inflated['xl/unused.xml'] = 'x'.repeat(LIMITS.expanded + 1);
  assert.throws(() => parseWorkbook(zipParts(inflated)), invalid('limit-exceeded'));
  const cell = sampleParts(1); cell['xl/worksheets/sheet1.xml'] = cell['xl/worksheets/sheet1.xml'].replace('尺寸偏差，需复核', 'x'.repeat(LIMITS.cell + 1));
  assert.throws(() => parseWorkbook(zipParts(cell)), invalid('limit-exceeded'));
});

test('large table worker bounded parse and cancellation', async () => {
  const input = fixture(LIMITS.rows);
  const before = Date.now();
  const result = await parseInWorker(input, signal());
  assert.equal(result.rows.length, LIMITS.rows);
  assert.ok(Date.now() - before < 8000);
  assert.throws(() => parseWorkbook(fixture(LIMITS.rows + 1)), invalid('limit-exceeded'));
  const controller = new AbortController();
  const promise = parseInWorker(input, controller.signal); controller.abort();
  await assert.rejects(promise, { name: 'AbortError' });
});

async function host(t) {
  const directory = await mkdtemp(join(tmpdir(), 'work-steps-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cwd = join(directory, 'workspace'); await mkdir(cwd);
  const file = join(cwd, 'work-steps-demo.xlsx'); await writeFile(file, fixture());
  const outside = join(directory, 'work-steps-outside.xlsx'); await writeFile(outside, fixture());
  await symlink(outside, join(cwd, 'work-steps-link.xlsx'));
  const session = { id: 'session-a', cwd };
  const event = { seq: 12, type: 'deliverables/presented', data: { turn: 1, callId: 'call-1', files: [{ path: file }] } };
  const state = { inherited: 0, reads: 0, opened: [], lookup: event };
  const ctx = {
    sessions: { get: id => id === session.id ? { header: session } : undefined }, sandboxPolicy: { resolve: () => ({ workspaceRoot: cwd }) },
    sessionQuery: { readEvent: async ({ sessionId, seq }) => {
      if (sessionId !== session.id || seq !== state.lookup.seq) throw new Error('not found');
      return { session, target: state.lookup, inheritedEventCount: state.inherited };
    } },
    fs: {
      resolve: async (path, { cwd } = {}) => { const targetKey = await realpath(resolve(cwd ?? directory, path)); return { targetKey }; },
      contains: (root, child) => { const rel = relative(root.targetKey, child.targetKey); return rel !== '..' && !rel.startsWith('../') && !isAbsolute(rel); },
      stat: async target => { const info = await stat(target.targetKey); return { type: info.isFile() ? 'file' : info.isDirectory() ? 'directory' : 'other', size: info.size, version: `${info.ino}:${info.mtimeMs}:${info.size}` }; },
      readBytes: async (target, _signal, max) => { state.reads++; const bytes = await readFile(target.targetKey); if (bytes.length > max) throw new Error('too large'); return bytes; },
      processPath: target => target.targetKey, processPathFromHostPath: path => path,
    },
    sessionController: { workspaceDesktop: () => ({ available: true }), openWorkspacePath: async ({ path }) => state.opened.push(path) },
  };
  return { ctx, state, session, cwd, file, outside, event };
}

test('Host binding denies spoofed path, session, seq, index, fork and workspace escape before reading', async t => {
  const { ctx, state, session, cwd, outside, event } = await host(t);
  const valid = queryOf(request());
  await authorize(ctx, valid, signal());
  assert.throws(() => queryOf(request('&path=/etc/passwd')), invalid('bad-request'));
  assert.throws(() => queryOf(request('&seq=13')), invalid('bad-request'));
  await assert.rejects(authorize(ctx, { ...valid, sessionId: 'session-b' }, signal()), invalid('source-unavailable'));
  await assert.rejects(authorize(ctx, { ...valid, seq: 11 }, signal()), invalid('source-unavailable'));
  await assert.rejects(authorize(ctx, { ...valid, index: 1 }, signal()), invalid('source-unavailable'));
  state.inherited = 13; await assert.rejects(authorize(ctx, valid, signal()), invalid('source-unavailable')); state.inherited = 0;
  event.data.files[0].path = outside; await assert.rejects(authorize(ctx, valid, signal()), invalid('workspace-unavailable'));
  event.data.files[0].path = join(cwd, 'work-steps-link.xlsx'); await assert.rejects(authorize(ctx, valid, signal()), invalid('workspace-unavailable'));
  session.cwd = undefined; await assert.rejects(authorize(ctx, valid, signal()), invalid('workspace-unavailable'));
  assert.equal(state.reads, 0);
});

test('Host page cache reauthorizes each source and file revision; open uses resolved coordinates', async t => {
  const { ctx, state, file, event, outside } = await host(t);
  const ctrl = new AbortController();
  const handle = createHandlers(ctx, ctrl.signal, async bytes => parseWorkbook(bytes));
  let reply = await handle(request()); assert.equal(reply.status, 200); assert.equal(reply.headers.get('cache-control'), 'no-store');
  assert.equal((await reply.json()).total, 125); assert.equal(state.reads, 1);
  const page = await handle(request('&page=1')); assert.equal((await page.json()).rows[0].row, 52); assert.equal(state.reads, 1);
  // A different event index for the same path gets a separate authorized read.
  event.data.files.push({ path: file });
  const other = await handle(new Request('http://localhost/api/business-ui-work-steps.page?sessionId=session-a&seq=12&index=1'));
  assert.equal((await other.json()).total, 125); assert.equal(state.reads, 2);
  await writeFile(file, fixture(9));
  assert.equal((await (await handle(request())).json()).total, 9); assert.equal(state.reads, 3);
  await handle(request('&refresh=1')); assert.equal(state.reads, 4);
  assert.equal((await handle(request('', 'POST'), true)).status, 204); assert.deepEqual(state.opened, [await realpath(file)]);
  ctx.sessionController.workspaceDesktop = () => ({ available: false });
  const preview = await handle(request('', 'POST'), true);
  assert.deepEqual(await preview.json(), { address: 'dsh-resource://file/session/session-a/work-steps-demo.xlsx' });
  ctx.sessionController.workspaceDesktop = () => ({ available: true });
  await writeFile(file, Buffer.from('bad')); assert.equal((await (await handle(request())).json()).code, 'invalid-workbook');
  assert.equal((await handle(request('', 'POST'), true)).status, 204);
  event.data.files[0].path = outside; assert.equal((await handle(request())).status, 403); assert.equal((await handle(request('', 'POST'), true)).status, 403);
  assert.equal(state.opened.length, 2);
  ctrl.abort(); assert.equal((await handle(request())).status, 499);
});

test('request limit precedes event lookups for cache hits, open and wrong coordinates', async t => {
  const { ctx, state } = await host(t);
  const ctrl = new AbortController(); t.after(() => ctrl.abort());
  const handler = createHandlers(ctx, ctrl.signal, async bytes => parseWorkbook(bytes));
  assert.equal((await handler(request())).status, 200);
  assert.equal(state.reads, 1);
  const original = ctx.sessionQuery.readEvent;
  const gate = Promise.withResolvers();
  let lookups = 0;
  ctx.sessionQuery.readEvent = async (...args) => { lookups++; await gate.promise; return original(...args); };
  const wrong = new Request('http://localhost/api/business-ui-work-steps.page?sessionId=session-a&seq=99&index=0');
  const pending = [handler(request('&page=1')), handler(request('', 'POST'), true), handler(wrong), handler(request('', 'POST'), true)];
  try {
    assert.equal(lookups, HOST_LIMITS.requests);
    for (const [req, opening] of [[request('&page=2'), false], [request('', 'POST'), true], [wrong, false]]) {
      const busy = await handler(req, opening);
      assert.equal(busy.status, 429);
      assert.deepEqual(await busy.json(), { code: 'busy' });
    }
    assert.equal(lookups, HOST_LIMITS.requests);
  } finally { gate.resolve(); }
  assert.deepEqual((await Promise.all(pending)).map(response => response.status), [200, 204, 404, 204]);
  assert.equal(state.reads, 1); assert.equal(state.opened.length, 2);
  // Rejections and completed requests return their permits.
  assert.equal((await handler(request())).status, 200);
  assert.equal((await handler(wrong)).status, 404);
});

test('request permits remain held during a concurrent native open', { timeout: 5000 }, async t => {
  const { ctx, state } = await host(t);
  const ctrl = new AbortController(); t.after(() => ctrl.abort());
  const handler = createHandlers(ctx, ctrl.signal, async bytes => parseWorkbook(bytes));
  const started = Promise.withResolvers(), gate = Promise.withResolvers();
  ctx.sessionController.openWorkspacePath = async ({ path }) => {
    state.opened.push(path);
    if (state.opened.length === HOST_LIMITS.requests) started.resolve();
    await gate.promise;
  };
  const pending = Array.from({ length: HOST_LIMITS.requests }, () => handler(request('', 'POST'), true));
  try {
    await started.promise;
    const excess = await handler(request());
    assert.equal(excess.status, 429); assert.equal(state.reads, 0);
  } finally { gate.resolve(); }
  assert.ok((await Promise.all(pending)).every(response => response.status === 204));
  assert.equal((await handler(request())).status, 200);
});

test('parse permits survive worker message and cancellation until termination completes', { timeout: 5000 }, async t => {
  const { ctx, state } = await host(t);
  const lifetime = new AbortController(), requestLifetime = new AbortController();
  t.after(() => lifetime.abort());
  const twoWorkers = Promise.withResolvers();
  const workers = [];
  class FakeWorker extends EventEmitter {
    constructor() {
      super(); this.stopped = Promise.withResolvers(); this.terminating = false;
      workers.push(this);
      if (workers.length === HOST_LIMITS.parsers) twoWorkers.resolve();
    }
    async terminate() { this.terminating = true; await this.stopped.promise; return 0; }
  }
  const handler = createHandlers(ctx, lifetime.signal, (bytes, abort) => parseInWorker(bytes, abort, FakeWorker));
  const first = handler(new Request(request('&refresh=1'), { signal: requestLifetime.signal }));
  const second = handler(request('&refresh=1'));
  try {
    await twoWorkers.promise;
    requestLifetime.abort();
    for (const worker of workers) worker.emit('message', { result: parseWorkbook(fixture()) });
    await Promise.resolve();
    assert.ok(workers.every(worker => worker.terminating));
    const busy = await handler(request('&refresh=1'));
    assert.equal(busy.status, 200);
    assert.equal((await busy.json()).code, 'busy');
    assert.equal(state.reads, 2);
    // Open can still proceed independently of the two occupied parser slots.
    assert.equal((await handler(request('', 'POST'), true)).status, 204);
  } finally { for (const worker of workers) worker.stopped.resolve(); }
  assert.equal((await first).status, 499);
  assert.equal((await second).status, 200);
  assert.equal(workers.length, 2);
  assert.equal((await handler(request())).status, 200);
  assert.equal(state.reads, 2);
});

test('idle cache covers a 45-second recheck and expires after a 65-second idle period', async t => {
  const { ctx, state } = await host(t);
  const ctrl = new AbortController(); t.after(() => ctrl.abort());
  let now = Date.now(); t.mock.method(Date, 'now', () => now);
  const handler = createHandlers(ctx, ctrl.signal, async bytes => parseWorkbook(bytes));
  assert.equal((await handler(request())).status, 200); assert.equal(state.reads, 1);
  now += 45000;
  assert.equal((await handler(request())).status, 200); assert.equal(state.reads, 1);
  now += HOST_LIMITS.cacheIdleMs + 1;
  assert.equal((await handler(request())).status, 200); assert.equal(state.reads, 2);
});

test('authorization is rechecked after parse before releasing data', async t => {
  const { ctx, state } = await host(t);
  const handler = createHandlers(ctx, signal(), async bytes => { const data = parseWorkbook(bytes); state.inherited = 13; return data; });
  const response = await handler(request()); assert.equal(response.status, 403); assert.deepEqual(await response.json(), { code: 'source-unavailable' });
});

async function client(api, sidebarRight) {
  let pending, exported;
  const slots = {
    entries: () => [{ options: { id: 'business-ui.engine.v2' }, component: { businessUI: api } }],
    inject(name, callback) { if (name === 'business-ui.registry.v2') pending = callback; return () => {}; },
  };
  const react = { lazy: f => f, createElement: (type, props, ...children) => ({ type, props, children }) };
  runInNewContext(await readFile(new URL('../client.js', import.meta.url), 'utf8'), { window: { __ModuleLoader__: { load({ factory }) { exported = factory(name => { assert.equal(name, 'react'); return react; }); } } } });
  exported.apply({ slots, get: name => name === 'sidebarRight' ? sidebarRight : undefined, effect: fn => fn() });
  return pending;
}

test('deliverables retain original file access and distinct event coordinates even for identical names', async () => {
  let content, view;
  const opened = [];
  const register = await client({ version: '2.0', controls: { version: '1.0' },
    registerView(def) { view = def; return { Card: 'Card', dispose: () => { view = null; } }; },
    registerContent(def) { content = def; return () => { content = null; }; },
  });
  const dispose = register();
  const input = { kind: 'deliverable', sessionId: 's-a', file: { path: 'dir/工步.xlsx', seq: 4, index: 0 }, FileCard: 'FileCard', openFile: path => opened.push(path) };
  assert.equal(content.match({ ...input, FileCard: undefined }), false);
  assert.equal(content.match(input), true);
  for (const patch of [{ path: '工序/ordinary.xlsx' }, { seq: -1 }, { index: 10001 }, { index: '1' }]) {
    assert.equal(content.match({ ...input, file: { ...input.file, ...patch } }), false);
  }
  assert.equal(content.match({ ...input, sessionId: '' }), false);
  const [link, card] = content.component(input).children;
  const second = content.component({ ...input, file: { ...input.file, index: 1 } }).children[1];
  assert.equal(card.props.source.id, '4:0');
  assert.equal(second.props.source.id, '4:1');
  assert.ok(view.validateSource(card.props.source));
  link.props.openFile(link.props.path);
  dispose();
  link.props.openFile(link.props.path);
  assert.deepEqual(opened, ['dir/工步.xlsx']);
  assert.equal(content, null);
  assert.equal(view, null);
});

test('file preview respects the current surface, session and host result, including older engines', async () => {
  let view, session = 'session-a';
  const opened = [];
  const sidebar = {
    mounted: { getSnapshot: () => session }, isExpanded: () => true,
    openResourceIn(id, address) { opened.push([id, address]); },
  };
  const register = await client({ version: '2.0', controls: { version: '1.0' },
    registerView(def) { view = def; return { dispose() {} }; },
    registerContent: () => () => {},
  }, sidebar);
  const dispose = register();
  const source = { context: { sessionId: session } };
  const address = 'dsh-resource://file/session/session-a/work-steps.xlsx';
  const preview = (handoffToHost, position = 'fullscreen') => view.component({ source, position, handoffToHost }).props.openResource;
  const current = preview(open => open());
  assert.throws(() => current(address.replace('session-a', 'session-b')), /Invalid resource/);
  assert.equal(await preview()(address), false);
  assert.equal(await preview(() => false)(address), false);
  session = 'session-b';
  assert.equal(await current(address), false);
  assert.deepEqual(opened, []);
  session = 'session-a';
  assert.equal(await current(address), true);
  assert.deepEqual(opened, [[session, address]]);
  assert.equal(await preview(undefined, 'inline')(address), true);
  sidebar.openResourceIn = async () => false;
  assert.equal(await current(address), false);
  sidebar.openResourceIn = async () => { throw Error('preview failed'); };
  await assert.rejects(current(address), /preview failed/);
  dispose();
  assert.throws(() => current(address), /View unavailable/);
});

test('incompatible engine or failed contribution cannot strand a registered work-step view', async () => {
  let views = 0;
  const api = { version: '1.0', registerView() { views++; return { dispose: () => views-- }; }, registerContent: () => null };
  const register = await client(api);
  register()();
  assert.equal(views, 0);
  api.version = '2.0';
  register()();
  assert.equal(views, 0);
  api.controls = { version: '1.0' };
  const dispose = register();
  assert.equal(views, 0);
  dispose();
  api.registerContent = () => { throw new Error('registration failed'); };
  assert.throws(register, /registration failed/);
  assert.equal(views, 0);
});
