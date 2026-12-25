import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ModuleUpdates } from '../src/contract';
import { compatible, FeedAuthorizationError, readManifest, readResource, validateFeed, verifyManifest, verifyResource, type ModuleManifest } from '../src/module-feed';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const feed: ModuleUpdates = {
  appId: 'tickets', channel: 'stable', shell: '1.0.0', capabilities: ['read', 'filter'],
  manifest: 'https://example.org/apps/tickets/stable/manifest.json',
  publicKey: Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('base64'),
  scope: () => null, subscribe: () => () => {},
};
const raw = '{"parts":["header","priority"]}\n';
const manifest: ModuleManifest = {
  appId: feed.appId, channel: feed.channel, revision: 2, version: '1.2.0',
  requires: { shell: feed.shell, contract: '2.0', capabilities: ['filter'] },
  resource: { kind: 'declarative', path: 'releases/1.2.0/app.json', sha256: createHash('sha256').update(raw).digest('hex') },
  rollout: 20, disabled: ['1.1.0'],
};
function signed(value: unknown) {
  const payload = JSON.stringify(value, null, 2);
  return JSON.stringify({ payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64') });
}

test('the shell pins a canonical HTTPS folder, exact version, key and capabilities', () => {
  for (const url of ['http://example.org/m', 'https://me:pw@example.org/m', 'https://example.org/../m', 'https://example.org/%2fm',
    'https://example.org/apps\\other/m', 'https://example.org/m?token=x', 'https://example.org/m#other', 'https://example.org/apps/']) {
    assert.throws(() => validateFeed({ ...feed, manifest: url }));
  }
  for (const bad of [{ shell: '^1.0.0' }, { appId: '' }, { publicKey: feed.publicKey.slice(0, -1) },
    { publicKey: Buffer.alloc(33).toString('base64') }, { capabilities: ['filter', 'filter'] }, { capabilities: ['__proto__'] }]) {
    assert.throws(() => validateFeed({ ...feed, ...bad }));
  }
});

test('exact signed text, identity and key are mandatory even for a cached policy', async () => {
  const envelope = signed(manifest);
  assert.deepEqual(await verifyManifest(feed, envelope), manifest);
  const { payload, signature } = JSON.parse(envelope);
  for (const invalid of [JSON.stringify({ payload: JSON.stringify(manifest), signature }), JSON.stringify({ payload, signature, publicKey: feed.publicKey }),
    JSON.stringify({ payload, signature: signature.slice(0, -1) }), signed({ ...manifest, appId: 'other' }), signed({ ...manifest, channel: 'test' }),
    envelope + ' '.repeat(16384)]) await assert.rejects(verifyManifest(feed, invalid));
  const other = generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x!;
  await assert.rejects(verifyManifest({ ...feed, publicKey: Buffer.from(other, 'base64url').toString('base64') }, envelope), /signature/);
});

test('an authentic incompatible candidate still carries trusted revocations, not permission to activate', async () => {
  assert.equal(compatible(feed, manifest), true);
  for (const requirements of [{ shell: '1.0.1' }, { contract: '3.0' }, { capabilities: ['close'] }]) {
    const policy = await verifyManifest(feed, signed({ ...manifest, requires: { ...manifest.requires, ...requirements } }));
    assert.deepEqual(policy.disabled, ['1.1.0']);
    assert.equal(compatible(feed, policy), false);
  }
});

test('signed metadata cannot introduce code, malformed policy or another resource location', async () => {
  const { resource, requires } = manifest;
  for (const invalid of [
    { script: 'run' }, { version: '01.2.0' }, { revision: 0 }, { revision: Number.MAX_SAFE_INTEGER + 1 }, { revision: 0.5 },
    { rollout: 101 }, { rollout: -1 }, { rollout: 0.5 }, { disabled: '1.1.0' }, { disabled: ['*'] },
    { requires: { ...requires, permissions: ['admin'] } }, { requires: { ...requires, capabilities: [1] } },
    { resource: { ...resource, kind: 'script' } }, { resource: { ...resource, sha256: resource.sha256.toUpperCase() } },
  ]) await assert.rejects(verifyManifest(feed, signed({ ...manifest, ...invalid })));
  let requests = 0;
  const local = { ...feed, fetch: async () => { requests++; return new Response(raw); } };
  for (const path of ['https://other.org/app.json', '//other.org/app.json', '../app.json', 'releases/1.2.0/%2e%2e/app.json',
    'releases/1.2.1/app.json', 'releases/1.2.0/app.json?x=1']) {
    const bad = { ...manifest, resource: { ...resource, path } };
    await assert.rejects(verifyManifest(feed, signed(bad)), /path/);
    await assert.rejects(readResource(local, bad, new AbortController().signal), /path/);
  }
  assert.equal(requests, 0);
});

test('the trusted reader receives only pinned URLs, no ambient credentials or referrer; UTF-8 chunks round trip exactly', async () => {
  const { signal } = new AbortController();
  const body = '{"title":"工单"}\n';
  const urls: string[] = [];
  const options: ModuleUpdates = { ...feed, fetch: async (url, init) => {
    urls.push(url);
    assert.equal(init.signal, signal);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.equal(init.cache, 'no-store');
    if (url === feed.manifest) return new Response(signed(manifest));
    return new Response(new ReadableStream({ start(controller) {
      for (const b of Buffer.from(body)) controller.enqueue(Uint8Array.of(b));
      controller.close();
    } }));
  } };
  const candidate = await verifyManifest(options, await readManifest(options, signal));
  assert.equal(await readResource(options, candidate, signal), body);
  assert.deepEqual(urls, [feed.manifest, 'https://example.org/apps/tickets/stable/releases/1.2.0/app.json']);
});

test('redirects, partial responses and malformed UTF-8 fail; only denied access signals revocation', async () => {
  const read = (response: Response) => readManifest({ ...feed, fetch: async () => response }, new AbortController().signal);
  for (const status of [401, 403]) await assert.rejects(read(new Response(null, { status })), FeedAuthorizationError);
  for (const response of [new Response('partial', { status: 206 }), Response.redirect('https://other.org/'),
    Object.defineProperty(new Response('{}'), 'redirected', { value: true }),
    Object.defineProperty(new Response('{}'), 'url', { value: 'https://example.org/elsewhere' }),
    new Response(Uint8Array.of(0xc2))]) await assert.rejects(read(response), (err: unknown) => !(err instanceof FeedAuthorizationError));
});

test('download limits apply before buffering and while streaming, and abort cancels a private reader', async () => {
  for (const declared of [true, false]) {
    let cancelled = false;
    const stream = new ReadableStream({ start(c) { if (!declared) { c.enqueue(new Uint8Array(16 * 1024)); c.enqueue(Uint8Array.of(1)); } }, cancel() { cancelled = true; } });
    const options = { ...feed, fetch: async () => new Response(stream, { headers: { 'Content-Length': declared ? '16385' : '1' } }) };
    await assert.rejects(readManifest(options, new AbortController().signal), /size/);
    assert.equal(cancelled, true);
  }
  const controller = new AbortController();
  let cancelled = false;
  const stream = new ReadableStream({ pull() { controller.abort(); }, cancel() { cancelled = true; } }, { highWaterMark: 0 });
  await assert.rejects(readResource({ ...feed, fetch: async () => new Response(stream) }, manifest, controller.signal), { name: 'AbortError' });
  assert.equal(cancelled, true);
});

test('verify raw bytes before interpreting JSON; reject unsafe keys, runaway nesting and oversized cached resources', async () => {
  assert.deepEqual(await verifyResource(manifest, raw), { parts: ['header', 'priority'] });
  for (const modified of [raw.trim(), '\uFEFF' + raw, '{']) await assert.rejects(verifyResource(manifest, modified), /digest/);
  for (const invalid of ['null', '[]', '{', '{"a":{"__proto__":1}}', '{"n":1e999}', '{"x":'.repeat(34) + '1' + '}'.repeat(34),
    JSON.stringify({ title: '字'.repeat(44000) })]) {
    const sha256 = createHash('sha256').update(invalid).digest('hex');
    await assert.rejects(verifyResource({ ...manifest, resource: { ...manifest.resource, sha256 } }, invalid));
  }
});

test('publisher and browser interoperate across immutable promotion, pause and rollback; failed releases preserve the pointer', async t => {
  const root = mkdtempSync(join(tmpdir(), 'module-feed-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../scripts/publish-module.mjs', import.meta.url));
  const run = (...args: string[]) => execFileSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
  const options = { ...feed, publicKey: run('keygen', '--key', 'private.pem') };
  validateFeed(options);
  assert.equal(statSync(join(root, 'private.pem')).mode & 0o077, 0);
  assert.throws(() => run('keygen', '--key', 'private.pem'));
  const publish = (revision: number, version: string, ...args: string[]) => run('publish', '--key', 'private.pem', '--out', 'public',
    '--app', feed.appId, '--channel', feed.channel, '--shell', feed.shell, '--revision', String(revision), '--version', version, ...args);
  const pointer = () => readFileSync(join(root, 'public/manifest.json'), 'utf8');
  const input = join(root, 'input.json');
  writeFileSync(input, raw);
  assert.throws(() => run('publish', '--key', 'private.pem', '--out', '.', '--app', feed.appId,
    '--channel', feed.channel, '--shell', feed.shell, '--revision', '1', '--version', '1.0.0', '--input', input), /outside/);
  publish(1, '1.0.0', '--input', input);
  const first = pointer();
  const publicKeys = join(root, 'public/keys');
  symlinkSync(root, publicKeys, 'dir');
  symlinkSync(join(root, 'public'), join(root, 'alias'), 'dir');
  for (const prefix of ['public','alias']) assert.throws(() => run('publish', '--key', `${prefix}/keys/private.pem`, '--out', 'public', '--app', feed.appId,
    '--channel', feed.channel, '--shell', feed.shell, '--revision', '2', '--version', '1.0.0'), /outside/);
  for (const value of [{parts:['a','a']}, {parts:Array.from({length:33}, (_,i)=>`part${i}`)}, {schemaVersion:'1.0'}]) {
    writeFileSync(input, JSON.stringify(value));
    assert.throws(() => publish(2, '1.1.0', '--input', input), /configuration or local parts/);
    assert.equal(pointer(), first);
  }
  const lock = new DatabaseSync(join(root, 'public/.publish.sqlite'));
  try {
    lock.exec('BEGIN EXCLUSIVE');
    assert.throws(() => publish(2, '1.0.0'), /database is locked/);
  } finally { lock.close(); }
  mkdirSync(join(root, `public/.publishing-${process.pid}-interrupted`));
  writeFileSync(input, '{"parts":["priority"]}');
  assert.throws(() => publish(2, '1.0.0', '--input', input), /immutable/);
  assert.throws(() => publish(1, '1.1.0', '--input', input), /increase/);
  assert.equal(pointer(), first);
  publish(2, '1.1.0', '--input', input, '--rollout', '20', '--capabilities', 'read,filter');
  const pilot = await verifyManifest(options, pointer());
  assert.equal(pilot.rollout, 20);
  assert.deepEqual(pilot.requires.capabilities, ['read', 'filter']);
  publish(3, '1.1.0', '--rollout', '0');
  assert.equal((await verifyManifest(options, pointer())).rollout, 0);
  publish(4, '1.0.0', '--disabled', '1.1.0');
  const rollback = await verifyManifest(options, pointer());
  assert.equal(rollback.revision, 4);
  assert.equal(rollback.version, '1.0.0');
  assert.deepEqual(rollback.disabled, ['1.1.0']);
  assert.deepEqual(await verifyResource(rollback, readFileSync(join(root, 'public', rollback.resource.path), 'utf8')), JSON.parse(raw));
});
