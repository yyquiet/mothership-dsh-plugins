import { createServer as httpServer } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { digest, equalSecret, openDatabase, token, transaction, verifyPassword } from './db.mjs';

const SESSION_MS = 8 * 60 * 60 * 1000;
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const KEY = /^[A-Za-z0-9_-]{16,128}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const errors = {
  INVALID_REQUEST: [400, 'Invalid request.'],
  UNAUTHENTICATED: [401, 'Business login required.'],
  FORBIDDEN: [403, 'Access denied.'],
  ORIGIN_DENIED: [403, 'Origin denied.'],
  CSRF_INVALID: [403, 'Invalid CSRF token.'],
  NOT_FOUND: [404, 'Ticket not found.'],
  OPERATION_NOT_FOUND: [404, 'Operation result not found.'],
  IDENTITY_CHANGED: [409, 'Business identity changed.'],
  VERSION_CONFLICT: [409, 'Ticket version changed.'],
  IDEMPOTENCY_CONFLICT: [409, 'Idempotency key already used for another request.'],
  INVALID_ASSIGNEE: [409, 'Assignee is not eligible.'],
  INTERNAL_ERROR: [500, 'Internal service error.'],
  SERVICE_BUSY: [503, 'Service busy.'],
};
class RequestError extends Error {
  constructor(code) {
    super(errors[code][1]);
    this.code = code;
  }
}
const fail = (code) => { throw new RequestError(code); };
const requireRequest = (condition) => { if (!condition) fail('INVALID_REQUEST'); };
const validId = (value) => typeof value === 'string' && ID.test(value);
const validKey = (value) => typeof value === 'string' && KEY.test(value);

function exactOrigin(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== value) throw new Error('Configure an exact HTTP(S) origin, without trailing slash.');
  return url;
}

export function optionsFromEnv(env = process.env) {
  const port = Number(env.TICKETS_PORT || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid TICKETS_PORT');
  if (Boolean(env.TICKETS_TLS_CERT) !== Boolean(env.TICKETS_TLS_KEY)) throw new Error('Configure both TLS certificate and key.');
  const tls = env.TICKETS_TLS_CERT ? {
    cert: readFileSync(env.TICKETS_TLS_CERT), key: readFileSync(env.TICKETS_TLS_KEY),
  } : undefined;
  return {
    port, tls, origin: env.TICKETS_ORIGIN || undefined,
    allowedOrigins: (env.TICKETS_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
  };
}

function setBaseHeaders(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // The login form needs a non-null Origin on same-origin browser POSTs.
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader('Vary', 'Origin');
}
function json(res, value, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}
function errorJson(res, code) {
  const [status, message] = errors[code];
  json(res, { error: { code, message } }, status);
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[s]);
}
function page(res, title, markup, status = 200) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><main><h1>${escapeHtml(title)}</h1>${markup}</main></html>`);
}
function redirect(res, location) {
  res.writeHead(303, { Location: location });
  res.end();
}
function cookieValue(req, name) {
  const values = (req.headers.cookie || '').split(';').map((v) => v.trim()).filter((v) => v.startsWith(`${name}=`)).map((v) => v.slice(name.length + 1));
  return values.length === 1 && TOKEN.test(values[0]) ? values[0] : null;
}
function setCookie(res, name, value, secure, maxAge, sameSite = secure ? 'None' : 'Lax') {
  res.appendHeader('Set-Cookie', `${name}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
}

async function readBody(req, type) {
  requireRequest((req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() === type);
  requireRequest(Number(req.headers['content-length'] || 0) <= 8192);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    requireRequest(size <= 8192);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
async function readJson(req) {
  const body = await readBody(req, 'application/json');
  let value;
  try { value = JSON.parse(body); } catch { fail('INVALID_REQUEST'); }
  requireRequest(value && typeof value === 'object' && !Array.isArray(value));
  return value;
}
async function readForm(req) {
  const form = new URLSearchParams(await readBody(req, 'application/x-www-form-urlencoded'));
  requireRequest(new Set(form.keys()).size === [...form.keys()].length);
  return Object.fromEntries(form);
}
function exactFields(body, fields) {
  requireRequest(Object.keys(body).length === fields.length && fields.every((key) => Object.hasOwn(body, key)));
}

function accountView(actor) {
  return { id: actor.id, customerId: actor.customer_id, name: actor.name };
}
function sessionId(actor) {
  // This identifier can compare responses to an active session but cannot authorize a request.
  return digest(`session-view:${actor.csrf_token}`);
}
function authenticate(db, req, sessionCookie) {
  const session = cookieValue(req, sessionCookie);
  if (!session) fail('UNAUTHENTICATED');
  const actor = db.prepare(`SELECT a.*, s.csrf_token FROM sessions s JOIN accounts a ON a.id=s.account_id
    WHERE s.token_hash=? AND s.expires_at>? AND a.enabled=1`).get(digest(session), Date.now());
  if (!actor) fail('UNAUTHENTICATED');
  return actor;
}
function checkIdentity(actor, body) {
  requireRequest(validId(body.accountId) && validId(body.customerId));
  if (actor.id !== body.accountId || actor.customer_id !== body.customerId) fail('IDENTITY_CHANGED');
}
function checkCsrf(actor, csrf) {
  if (!equalSecret(csrf, actor.csrf_token)) fail('CSRF_INVALID');
}
function authorizedTicket(db, actor, id, write = false) {
  if (!actor.can_read) fail('FORBIDDEN');
  const ticket = db.prepare(`SELECT t.*, a.name AS assignee_name FROM tickets t JOIN accounts a ON a.id=t.assignee_id
    WHERE t.id=? AND t.customer_id=?`).get(id, actor.customer_id);
  if (!ticket) fail('NOT_FOUND');
  if (write && !actor.can_transfer) fail('FORBIDDEN');
  return ticket;
}
function ticketView(db, actor, ticket) {
  const candidates = db.prepare('SELECT id,name FROM accounts WHERE customer_id=? AND enabled=1 AND can_read=1 AND id<>? ORDER BY id').all(ticket.customer_id, ticket.assignee_id);
  const canTransfer = Boolean(actor.can_transfer && ticket.status === 'open' && candidates.length);
  return {
    id: ticket.id, title: ticket.title, status: ticket.status, version: ticket.version,
    currentAssignee: { id: ticket.assignee_id, name: ticket.assignee_name },
    availableAssignees: canTransfer ? candidates : [], canTransfer,
  };
}
function findOperation(db, actor, key) {
  return db.prepare('SELECT * FROM operations WHERE customer_id=? AND account_id=? AND idempotency_key=?').get(actor.customer_id, actor.id, key);
}
function operationResult(operation) {
  return operation.error_code ? { errorCode: operation.error_code } : { receipt: JSON.parse(operation.result_json) };
}
function sendOperation(res, result, actor) {
  if (result.errorCode) errorJson(res, result.errorCode);
  else json(res, { ...result, sessionId: sessionId(actor) });
}
function transfer(db, actor, id, body) {
  exactFields(body, ['accountId', 'customerId', 'expectedVersion', 'assigneeId', 'reason', 'idempotencyKey']);
  requireRequest(Number.isSafeInteger(body.expectedVersion) && body.expectedVersion > 0 && validId(body.assigneeId)
    && typeof body.reason === 'string' && body.reason.trim().length > 0 && body.reason.length <= 500 && validKey(body.idempotencyKey));
  const ticket = authorizedTicket(db, actor, id, true);
  const fingerprint = digest(JSON.stringify([id, body.expectedVersion, body.assigneeId, body.reason]));
  const previous = findOperation(db, actor, body.idempotencyKey);
  if (previous) {
    if (previous.fingerprint !== fingerprint) fail('IDEMPOTENCY_CONFLICT');
    return operationResult(previous);
  }
  const record = (receipt, errorCode = null) => db.prepare('INSERT INTO operations VALUES (?,?,?,?,?,?,?)').run(
    actor.customer_id, actor.id, body.idempotencyKey, id, fingerprint, JSON.stringify(receipt), errorCode,
  );
  const reject = (errorCode) => { record(null, errorCode); return { errorCode }; };
  if (ticket.version !== body.expectedVersion || ticket.status !== 'open') return reject('VERSION_CONFLICT');
  const assignee = db.prepare('SELECT id FROM accounts WHERE id=? AND customer_id=? AND enabled=1 AND can_read=1').get(body.assigneeId, ticket.customer_id);
  if (!assignee || assignee.id === ticket.assignee_id) return reject('INVALID_ASSIGNEE');
  const result = db.prepare("UPDATE tickets SET assignee_id=?,version=version+1 WHERE id=? AND customer_id=? AND version=? AND status='open'").run(
    assignee.id, ticket.id, ticket.customer_id, body.expectedVersion,
  );
  if (result.changes !== 1) return reject('VERSION_CONFLICT');
  const receipt = {
    operationId: randomUUID(), idempotencyKey: body.idempotencyKey, ticketId: ticket.id,
    version: ticket.version + 1, assigneeId: assignee.id, committedAt: new Date().toISOString(),
  };
  record(receipt);
  db.prepare('INSERT INTO audit VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(receipt.operationId, actor.customer_id, actor.id, body.idempotencyKey,
    ticket.id, ticket.assignee_id, assignee.id, body.reason.trim(), ticket.version, receipt.version, receipt.committedAt);
  return { receipt };
}

export async function startService({ db, port = 8787, tls, origin, allowedOrigins = [] }) {
  const secure = Boolean(tls);
  const scheme = secure ? 'https:' : 'http:';
  const sessionCookie = secure ? '__Host-tickets_session' : 'tickets_session';
  const loginCookie = secure ? '__Host-tickets_login' : 'tickets_login';
  let own = origin ? exactOrigin(origin) : null;
  if (own && (own.protocol !== scheme || (!secure && own.hostname !== '127.0.0.1' && !own.hostname.endsWith('.localhost')))) {
    throw new Error('HTTP requires 127.0.0.1 or a .localhost subdomain; origin scheme must match TLS configuration.');
  }
  if (own && port && Number(own.port || (secure ? 443 : 80)) !== port) throw new Error('Origin port must match TICKETS_PORT.');
  const allowed = new Set(allowedOrigins.map((item) => exactOrigin(item).origin));

  function loginPage(res, message = '', status = 200) {
    const csrf = token();
    setCookie(res, loginCookie, csrf, secure, 600, 'Lax');
    page(res, '工单服务 · 登录', `<p>使用独立演示账号。登录后请返回工作台，重新查询工单。</p>${message ? `<p role="alert">${escapeHtml(message)}</p>` : ''}<form action="/login" method="post"><input type="hidden" name="csrf" value="${csrf}"><p><label>账号 <input name="username" required autocomplete="username" maxlength="80"></label></p><p><label>密码 <input name="password" type="password" required autocomplete="current-password" maxlength="256"></label></p><button type="submit">登录</button></form>`, status);
  }
  async function handle(req, res) {
    setBaseHeaders(res);
    try {
      if (!own || req.headers.host !== own.host) fail('ORIGIN_DENIED');
      requireRequest(typeof req.url === 'string' && req.url.startsWith('/') && !req.url.startsWith('//'));
      const url = new URL(req.url, own.origin);
      requireRequest(url.origin === own.origin);
      const path = url.pathname;
      const api = path.startsWith('/api/');
      const requestOrigin = req.headers.origin;
      if (requestOrigin && requestOrigin !== own.origin && !(api && allowed.has(requestOrigin))) fail('ORIGIN_DENIED');
      if (api && requestOrigin && (requestOrigin === own.origin || allowed.has(requestOrigin))) {
        res.setHeader('Access-Control-Allow-Origin', requestOrigin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
      }
      if (req.method === 'OPTIONS') {
        if (!api || !requestOrigin || !['GET', 'POST'].includes(req.headers['access-control-request-method'])) fail('ORIGIN_DENIED');
        const headers = (req.headers['access-control-request-headers'] || '').toLowerCase().split(',').map((h) => h.trim()).filter(Boolean);
        if (headers.some((h) => !['content-type', 'x-csrf-token'].includes(h))) fail('ORIGIN_DENIED');
        res.setHeader('Vary', 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers');
        res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type, X-CSRF-Token' });
        return res.end();
      }
      if (!['GET', 'POST'].includes(req.method)) fail('INVALID_REQUEST');
      if (req.method === 'POST' && !requestOrigin) fail('ORIGIN_DENIED');
      if (req.method === 'GET' && path === '/login') return loginPage(res);
      if (req.method === 'POST' && path === '/login') {
        const body = await readForm(req);
        exactFields(body, ['csrf', 'username', 'password']);
        if (!equalSecret(cookieValue(req, loginCookie), body.csrf)) fail('CSRF_INVALID');
        requireRequest(validId(body.username) && typeof body.password === 'string' && body.password.length > 0 && body.password.length <= 256);
        const session = token(), csrf = token();
        const previousToken = cookieValue(req, sessionCookie);
        const valid = transaction(db, () => {
          const actor = db.prepare('SELECT * FROM accounts WHERE id=?').get(body.username);
          const passwordValid = verifyPassword(body.password, actor?.password_hash);
          if (!actor?.enabled || !passwordValid) return false;
          if (previousToken) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(digest(previousToken));
          db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(Date.now());
          db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(digest(session), actor.id, csrf, Date.now() + SESSION_MS);
          return true;
        });
        if (!valid) return loginPage(res, '账号或密码错误。', 401);
        setCookie(res, sessionCookie, session, secure, SESSION_MS / 1000);
        setCookie(res, loginCookie, '', secure, 0, 'Lax');
        return redirect(res, '/');
      }
      if (req.method === 'GET' && path === '/') {
        let actor;
        try { actor = authenticate(db, req, sessionCookie); } catch (error) {
          if (!(error instanceof RequestError) || error.code !== 'UNAUTHENTICATED') throw error;
        }
        if (!actor) return redirect(res, '/login');
        return page(res, '工单服务 · 已登录', `<p>当前演示账号：${escapeHtml(actor.name)}（${escapeHtml(actor.customer_id)}）</p><p>请返回工作台，重新查询工单。</p><p><a href="/login">切换账号</a> · <a href="/logout">退出</a></p>`);
      }
      if (req.method === 'GET' && path === '/logout') {
        const actor = authenticate(db, req, sessionCookie);
        return page(res, '工单服务 · 确认退出', `<p>退出当前账号 ${escapeHtml(actor.name)}，并返回工作台重新查询。</p><form method="post" action="/logout"><input type="hidden" name="csrf" value="${actor.csrf_token}"><input type="hidden" name="accountId" value="${escapeHtml(actor.id)}"><input type="hidden" name="customerId" value="${escapeHtml(actor.customer_id)}"><button type="submit">确认退出</button></form><p><a href="/">取消</a></p>`);
      }
      if (req.method === 'POST' && (path === '/api/logout' || path === '/logout')) {
        const form = path === '/logout';
        const body = form ? await readForm(req) : await readJson(req);
        exactFields(body, form ? ['csrf', 'accountId', 'customerId'] : ['accountId', 'customerId']);
        transaction(db, () => {
          const actor = authenticate(db, req, sessionCookie);
          checkIdentity(actor, body);
          checkCsrf(actor, form ? body.csrf : req.headers['x-csrf-token']);
          db.prepare('DELETE FROM sessions WHERE token_hash=?').run(digest(cookieValue(req, sessionCookie)));
        });
        setCookie(res, sessionCookie, '', secure, 0);
        if (form) return page(res, '工单服务 · 已退出', '<p>请返回工作台，重新查询工单。</p><a href="/login">重新登录</a>');
        return json(res, { ok: true });
      }
      if (req.method === 'GET' && path === '/api/session') {
        const actor = authenticate(db, req, sessionCookie);
        return json(res, { account: accountView(actor), csrfToken: actor.csrf_token, sessionId: sessionId(actor) });
      }
      const ticketMatch = /^\/api\/tickets\/([A-Za-z0-9_-]{1,80})(\/transfer)?$/.exec(path);
      if (ticketMatch && req.method === 'GET' && !ticketMatch[2]) {
        const result = transaction(db, () => {
          const actor = authenticate(db, req, sessionCookie);
          return { account: accountView(actor), sessionId: sessionId(actor), ticket: ticketView(db, actor, authorizedTicket(db, actor, ticketMatch[1])) };
        }, false);
        return json(res, result);
      }
      if (ticketMatch && req.method === 'POST' && ticketMatch[2]) {
        const body = await readJson(req);
        const { actor, result } = transaction(db, () => {
          const actor = authenticate(db, req, sessionCookie);
          checkIdentity(actor, body);
          checkCsrf(actor, req.headers['x-csrf-token']);
          return { actor, result: transfer(db, actor, ticketMatch[1], body) };
        });
        return sendOperation(res, result, actor);
      }
      const operationMatch = /^\/api\/operations\/([A-Za-z0-9_-]{16,128})$/.exec(path);
      if (operationMatch && req.method === 'GET') {
        requireRequest([...url.searchParams.keys()].length === 3 && new Set(url.searchParams.keys()).size === 3);
        const query = Object.fromEntries(url.searchParams);
        exactFields(query, ['accountId', 'customerId', 'ticketId']);
        requireRequest(validId(query.ticketId));
        const { actor, result } = transaction(db, () => {
          const actor = authenticate(db, req, sessionCookie);
          checkIdentity(actor, query);
          authorizedTicket(db, actor, query.ticketId, true);
          const operation = findOperation(db, actor, operationMatch[1]);
          if (!operation) fail('OPERATION_NOT_FOUND');
          if (operation.ticket_id !== query.ticketId) fail('IDEMPOTENCY_CONFLICT');
          return { actor, result: operationResult(operation) };
        }, false);
        return sendOperation(res, result, actor);
      }
      fail('NOT_FOUND');
    } catch (error) {
      if (res.destroyed || res.headersSent) return;
      const code = error instanceof RequestError ? error.code : (error?.errcode === 5 || error?.errcode === 6 ? 'SERVICE_BUSY' : 'INTERNAL_ERROR');
      // Never expose request contents, credentials, database errors or business details in logs.
      if (code === 'INTERNAL_ERROR') console.error('Ticket service request failed.');
      if (req.url?.startsWith('/api/') || req.method === 'OPTIONS') return errorJson(res, code);
      page(res, '请求未完成', '<p>请返回工单服务首页，重新登录或查询。</p><a href="/login">登录</a>', errors[code][0]);
    }
  }
  const server = tls ? httpsServer(tls, handle) : httpServer(handle);
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
  });
  own ||= new URL(`${scheme}//127.0.0.1:${server.address().port}`);
  return { server, origin: own.origin };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = openDatabase();
  try {
    if (!db.prepare('SELECT 1 FROM accounts LIMIT 1').get()) throw new Error('Run npm run seed before starting the service.');
    const { server, origin } = await startService({ db, ...optionsFromEnv() });
    console.log(`Ticket demo service: ${origin}`);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => db.close()));
  } catch (error) {
    db.close();
    throw error;
  }
}
