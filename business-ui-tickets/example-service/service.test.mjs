import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { request as httpsRequest } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDatabase, seedDatabase } from './db.mjs';
import { optionsFromEnv, startService } from './server.mjs';

const workbench = 'http://127.0.0.1:49100';
const forbiddenOrigin = 'https://untrusted.invalid';

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ticket-demo-'));
  const path = join(dir, 'test.sqlite');
  const db = openDatabase(path);
  const passwords = seedDatabase(db);
  const instances = [];
  async function launch(connection = db) {
    const instance = await startService({ db: connection, port: 0, allowedOrigins: [workbench] });
    instances.push(instance.server);
    return instance;
  }
  t.after(async () => {
    for (const server of instances) if (server.listening) await new Promise((resolve) => server.close(resolve));
    try { db.close(); } catch { /* already closed after persistence test */ }
    rmSync(dir, { recursive: true, force: true });
  });
  return { db, path, passwords, launch, ...await launch() };
}
function getCookie(response, name) {
  const cookie = response.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
  assert.ok(cookie);
  return cookie.split(';')[0];
}
async function login(origin, passwords, username = 'alice', previousCookie) {
  const loginPage = await fetch(`${origin}/login`);
  assert.equal(loginPage.status, 200);
  const loginCookie = getCookie(loginPage, 'tickets_login');
  const csrf = /name="csrf" value="([A-Za-z0-9_-]+)"/.exec(await loginPage.text())[1];
  const response = await fetch(`${origin}/login`, {
    method: 'POST', redirect: 'manual',
    headers: { Origin: origin, Cookie: [loginCookie, previousCookie].filter(Boolean).join('; ') },
    body: new URLSearchParams({ username, password: passwords[username], csrf }),
  });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/');
  const raw = response.headers.getSetCookie().find((c) => c.startsWith('tickets_session='));
  assert.match(raw, /HttpOnly/);
  assert.match(raw, /SameSite=Lax/);
  assert.doesNotMatch(raw, /Domain=/);
  const cookie = getCookie(response, 'tickets_session');
  const session = await api(origin, '/api/session', { cookie });
  assert.equal(session.status, 200);
  return { cookie, ...session.body };
}
async function api(origin, path, { cookie, body, csrf, requestOrigin = workbench, method, headers = {} } = {}) {
  const response = await fetch(`${origin}${path}`, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(requestOrigin ? { Origin: requestOrigin } : {}),
      ...(csrf ? { 'X-CSRF-Token': csrf } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json(), headers: response.headers };
}
function transferBody(session, overrides = {}) {
  return { accountId: session.account.id, customerId: session.account.customerId, expectedVersion: 1,
    assigneeId: 'bob', reason: 'Sample handover', idempotencyKey: randomUUID(), ...overrides };
}
const sendTransfer = (origin, session, body, ticket = 'TKT-1001') => api(origin, `/api/tickets/${ticket}/transfer`, {
  cookie: session.cookie, csrf: session.csrfToken, body,
});
const operationPath = (body, ticketId = 'TKT-1001') => `/api/operations/${body.idempotencyKey}?${new URLSearchParams({ ticketId, accountId: body.accountId, customerId: body.customerId })}`;
const errorCode = (response) => response.body.error?.code;

test('login, cross-origin query, transfer, re-query, logout and durable audit', async (t) => {
  const { db, passwords, origin } = await fixture(t);
  assert.equal(errorCode(await api(origin, '/api/session')), 'UNAUTHENTICATED');
  const session = await login(origin, passwords);
  assert.equal(session.account.id, 'alice');
  const initial = await api(origin, '/api/tickets/TKT-1001', session);
  assert.equal(initial.headers.get('access-control-allow-origin'), workbench);
  assert.equal(initial.headers.get('access-control-allow-credentials'), 'true');
  assert.equal(initial.headers.get('cache-control'), 'no-store');
  assert.equal(initial.body.sessionId, session.sessionId);
  assert.deepEqual(initial.body.ticket.currentAssignee, { id: 'alice', name: 'Alice' });
  assert.deepEqual(initial.body.ticket.availableAssignees, [{ id: 'bob', name: 'Bob' }]);
  assert.equal(initial.body.ticket.canTransfer, true);
  const body = transferBody(session);
  const result = await sendTransfer(origin, session, body);
  assert.equal(result.status, 200);
  assert.equal(result.body.sessionId, session.sessionId);
  assert.equal(result.body.receipt.version, 2);
  assert.equal(result.body.receipt.assigneeId, 'bob');
  const current = await api(origin, '/api/tickets/TKT-1001', session);
  assert.equal(current.body.ticket.currentAssignee.id, 'bob');
  assert.equal(current.body.ticket.version, 2);
  assert.deepEqual((await api(origin, operationPath(body), session)).body, result.body);
  const audit = db.prepare('SELECT * FROM audit').all();
  assert.equal(audit.length, 1);
  assert.equal(audit[0].account_id, 'alice');
  assert.equal(audit[0].customer_id, 'customer-a');
  assert.equal(audit[0].previous_assignee_id, 'alice');
  assert.equal(audit[0].assignee_id, 'bob');
  assert.equal(audit[0].reason, body.reason);
  assert.equal(audit[0].operation_id, result.body.receipt.operationId);
  const logout = await api(origin, '/api/logout', { cookie: session.cookie, csrf: session.csrfToken, body: { accountId: 'alice', customerId: 'customer-a' } });
  assert.deepEqual(logout.body, { ok: true });
  assert.equal(errorCode(await api(origin, '/api/tickets/TKT-1001', session)), 'UNAUTHENTICATED');
  assert.equal(errorCode(await api(origin, operationPath(body), session)), 'UNAUTHENTICATED');
});

test('identity and customer isolation, read-only rights, candidate and request validation', async (t) => {
  const { origin, passwords, db } = await fixture(t);
  const alice = await login(origin, passwords);
  const bob = await login(origin, passwords, 'bob');
  const carol = await login(origin, passwords, 'carol');
  assert.equal((await api(origin, '/api/tickets/TKT-1001', bob)).body.ticket.canTransfer, false);
  assert.equal(errorCode(await sendTransfer(origin, bob, transferBody(bob))), 'FORBIDDEN');
  assert.equal(errorCode(await api(origin, '/api/tickets/TKT-2001', alice)), 'NOT_FOUND');
  assert.equal(errorCode(await api(origin, '/api/tickets/TKT-1001', carol)), 'NOT_FOUND');
  assert.equal(errorCode(await sendTransfer(origin, alice, transferBody(alice), 'TKT-2001')), 'NOT_FOUND');
  assert.equal(errorCode(await sendTransfer(origin, alice, transferBody(alice, { accountId: 'bob' }))), 'IDENTITY_CHANGED');
  assert.equal(errorCode(await sendTransfer(origin, alice, transferBody(alice, { customerId: 'customer-b' }))), 'IDENTITY_CHANGED');
  assert.equal(errorCode(await sendTransfer(origin, alice, transferBody(alice, { assigneeId: 'carol' }))), 'INVALID_ASSIGNEE');
  assert.equal(errorCode(await sendTransfer(origin, alice, transferBody(alice, { assigneeId: 'alice' }))), 'INVALID_ASSIGNEE');
  assert.equal(errorCode(await sendTransfer(origin, alice, transferBody(alice, { reason: ' ' }))), 'INVALID_REQUEST');
  assert.equal(errorCode(await sendTransfer(origin, alice, transferBody(alice, { operatorId: 'carol' }))), 'INVALID_REQUEST');
  assert.equal(db.prepare('SELECT count(*) n FROM audit').get().n, 0);
  const switched = await login(origin, passwords, 'carol', alice.cookie);
  assert.notEqual(switched.sessionId, alice.sessionId);
  assert.equal(errorCode(await api(origin, '/api/session', alice)), 'UNAUTHENTICATED');
  assert.equal(errorCode(await sendTransfer(origin, switched, transferBody(alice))), 'IDENTITY_CHANGED');
  const old = transferBody(switched, { assigneeId: 'dave' });
  const relogged = await login(origin, passwords, 'carol', switched.cookie);
  assert.notEqual(relogged.sessionId, switched.sessionId);
  const stale = await api(origin, '/api/tickets/TKT-2001/transfer', { cookie: relogged.cookie, csrf: switched.csrfToken, body: old });
  assert.equal(errorCode(stale), 'CSRF_INVALID');
});

test('CSRF, CORS, host and browser form guards', async (t) => {
  const { origin, passwords } = await fixture(t);
  const session = await login(origin, passwords);
  const allowed = await fetch(`${origin}/api/tickets/TKT-1001/transfer`, { method: 'OPTIONS', headers: {
    Origin: workbench, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-csrf-token',
  } });
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get('access-control-allow-origin'), workbench);
  const denied = await api(origin, '/api/session', { cookie: session.cookie, requestOrigin: forbiddenOrigin });
  assert.equal(errorCode(denied), 'ORIGIN_DENIED');
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
  assert.equal(errorCode(await api(origin, '/api/session', { cookie: session.cookie, requestOrigin: 'null' })), 'ORIGIN_DENIED');
  const body = transferBody(session);
  assert.equal(errorCode(await api(origin, '/api/tickets/TKT-1001/transfer', { cookie: session.cookie, body })), 'CSRF_INVALID');
  assert.equal(errorCode(await api(origin, '/api/tickets/TKT-1001/transfer', { cookie: session.cookie, csrf: session.csrfToken, body, requestOrigin: null })), 'ORIGIN_DENIED');
  assert.equal(errorCode(await api(origin, '/api/tickets/TKT-1001/transfer', { cookie: session.cookie, csrf: session.csrfToken, body, requestOrigin: forbiddenOrigin })), 'ORIGIN_DENIED');
  const noCsrf = await fetch(`${origin}/login`, { method: 'POST', headers: { Origin: origin }, body: new URLSearchParams({ username: 'alice', password: passwords.alice, csrf: randomUUID() }) });
  assert.equal(noCsrf.status, 403);
  const logoutPage = await fetch(`${origin}/logout`, { headers: { Cookie: session.cookie } });
  assert.equal(logoutPage.status, 200);
  const html = await logoutPage.text();
  assert.match(html, /name="csrf"/);
  const logout = await fetch(`${origin}/logout`, { method: 'POST', headers: { Origin: origin, Cookie: session.cookie }, body: new URLSearchParams({ csrf: session.csrfToken, accountId: 'alice', customerId: 'customer-a' }) });
  assert.equal(logout.status, 200);
  assert.equal(errorCode(await api(origin, '/api/session', session)), 'UNAUTHENTICATED');
});

test('concurrent idempotency + version conflict, replay after restart, reject changed request and audit once', async (t) => {
  const { db, origin, path, passwords, launch, server } = await fixture(t);
  const secondDb = openDatabase(path);
  t.after(() => secondDb.close());
  const second = await launch(secondDb);
  const session = await login(origin, passwords);
  const same = transferBody(session);
  const competing = transferBody(session, { reason: 'competing confirmation' });
  const responses = await Promise.all([sendTransfer(origin, session, same), sendTransfer(second.origin, session, same), sendTransfer(second.origin, session, competing)]);
  const success = responses.filter((response) => response.status === 200);
  assert.ok(success.length === 1 || success.length === 2);
  const winner = success[0].body.receipt.idempotencyKey === same.idempotencyKey ? same : competing;
  const loser = winner === same ? competing : same;
  assert.equal(errorCode(await sendTransfer(origin, session, loser)), 'VERSION_CONFLICT');
  assert.equal(errorCode(await api(origin, operationPath(loser), session)), 'VERSION_CONFLICT');
  assert.equal(errorCode(await sendTransfer(origin, session, { ...winner, reason: 'changed request' })), 'IDEMPOTENCY_CONFLICT');
  assert.equal(errorCode(await sendTransfer(origin, session, { ...loser, expectedVersion: 2 })), 'IDEMPOTENCY_CONFLICT');
  assert.equal(errorCode(await api(origin, operationPath(winner, 'TKT-1002'), session)), 'IDEMPOTENCY_CONFLICT');
  assert.equal(db.prepare('SELECT count(*) n FROM audit').get().n, 1);
  assert.equal(db.prepare('SELECT version FROM tickets WHERE id=?').get('TKT-1001').version, 2);
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => second.server.close(resolve));
  db.close();
  const reopened = openDatabase(path);
  t.after(() => reopened.close());
  const restarted = await launch(reopened);
  assert.deepEqual((await api(restarted.origin, operationPath(winner), session)).body.receipt, success[0].body.receipt);
  assert.deepEqual((await sendTransfer(restarted.origin, session, winner)).body.receipt, success[0].body.receipt);
  assert.equal((await api(restarted.origin, '/api/tickets/TKT-1001', session)).body.ticket.currentAssignee.id, 'bob');
  assert.equal(reopened.prepare('SELECT count(*) n FROM audit').get().n, 1);
});

test('receipt lookup and retries recheck access, session expiry, external revocation and reset', async (t) => {
  const { db, origin, passwords } = await fixture(t);
  const session = await login(origin, passwords);
  const body = transferBody(session);
  assert.equal(errorCode(await api(origin, operationPath(body), session)), 'OPERATION_NOT_FOUND');
  assert.equal((await sendTransfer(origin, session, body)).status, 200);
  const bob = await login(origin, passwords, 'bob');
  assert.equal(errorCode(await api(origin, operationPath({ ...body, accountId: 'bob' }), bob)), 'FORBIDDEN');
  db.prepare('UPDATE accounts SET can_transfer=0 WHERE id=?').run('alice');
  assert.equal(errorCode(await api(origin, operationPath(body), session)), 'FORBIDDEN');
  assert.equal(errorCode(await sendTransfer(origin, session, body)), 'FORBIDDEN');
  db.prepare('UPDATE accounts SET can_read=0 WHERE id=?').run('alice');
  assert.equal(errorCode(await api(origin, '/api/tickets/TKT-1001', session)), 'FORBIDDEN');
  db.prepare('UPDATE accounts SET can_read=1,can_transfer=1,enabled=0 WHERE id=?').run('alice');
  assert.equal(errorCode(await api(origin, '/api/session', session)), 'UNAUTHENTICATED');
  db.prepare('UPDATE sessions SET expires_at=0 WHERE account_id=?').run('bob');
  assert.equal(errorCode(await api(origin, '/api/session', bob)), 'UNAUTHENTICATED');
  assert.equal(seedDatabase(db), null);
  const replacement = seedDatabase(db, { reset: true });
  assert.notEqual(replacement.alice, passwords.alice);
  assert.equal(db.prepare('SELECT count(*) n FROM audit').get().n, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM operations').get().n, 0);
  const newAlice = await login(origin, replacement);
  assert.equal((await api(origin, '/api/tickets/TKT-1001', newAlice)).body.ticket.version, 1);
});

test('configuration rejects invalid origins and incomplete TLS', async () => {
  assert.throws(() => optionsFromEnv({ TICKETS_PORT: '0' }));
  assert.throws(() => optionsFromEnv({ TICKETS_TLS_CERT: 'local.pem' }));
  const db = openDatabase(':memory:');
  try {
    await assert.rejects(startService({ db, port: 0, allowedOrigins: ['*'] }));
    await assert.rejects(startService({ db, port: 0, allowedOrigins: ['https://local.invalid/path'] }));
    await assert.rejects(startService({ db, port: 0, origin: 'http://localhost:8787' }));
    await assert.rejects(startService({ db, port: 0, origin: 'http://tickets.localhost.example.test:8788' }));
  } finally { db.close(); }
});

test('HTTPS login uses a trusted local certificate and Secure host-only cookie', async (t) => {
  if (spawnSync('openssl', ['version']).error) return t.skip('Optional local openssl executable not available');
  const dir = mkdtempSync(join(tmpdir(), 'ticket-tls-'));
  const certPath = join(dir, 'cert.pem'), keyPath = join(dir, 'key.pem');
  const db = openDatabase(join(dir, 'test.sqlite'));
  let server;
  t.after(async () => {
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const generated = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath,
    '-out', certPath, '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1']);
  assert.equal(generated.status, 0, 'Local test certificate must generate successfully');
  const cert = readFileSync(certPath), key = readFileSync(keyPath);
  const passwords = seedDatabase(db);
  let origin;
  ({ server, origin } = await startService({ db, port: 0, tls: { cert, key } }));
  function request(path, { method = 'GET', headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
      const req = httpsRequest(`${origin}${path}`, { method, headers, ca: cert }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { text += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      });
      req.on('error', reject);
      req.end(body);
    });
  }
  const form = await request('/login');
  const csrf = /name="csrf" value="([A-Za-z0-9_-]+)"/.exec(form.text)[1];
  const loginCookie = form.headers['set-cookie'][0].split(';')[0];
  assert.match(loginCookie, /^__Host-tickets_login=/);
  const body = new URLSearchParams({ username: 'alice', password: passwords.alice, csrf }).toString();
  const loginResult = await request('/login', { method: 'POST', body,
    headers: { Cookie: loginCookie, Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) } });
  assert.equal(loginResult.status, 303);
  const sessionCookie = loginResult.headers['set-cookie'][0];
  assert.match(sessionCookie, /^__Host-tickets_session=/);
  assert.match(sessionCookie, /HttpOnly/);
  assert.match(sessionCookie, /; Secure/);
  assert.match(sessionCookie, /SameSite=None/);
  assert.match(sessionCookie, /Path=\//);
  assert.doesNotMatch(sessionCookie, /Domain=/);
  const session = await request('/api/session', { headers: { Cookie: sessionCookie.split(';')[0] } });
  assert.equal(session.status, 200);
  assert.equal(JSON.parse(session.text).account.id, 'alice');
});
