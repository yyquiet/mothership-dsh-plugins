import { maintenanceCase, demoName } from './maintenance.js';
import { isTicketId } from './reference.js';

const MAX_BODY = 256 * 1024;
const CODES = new Set(['UNAUTHENTICATED', 'FORBIDDEN', 'CSRF_INVALID', 'ORIGIN_DENIED', 'NOT_FOUND', 'OPERATION_NOT_FOUND', 'IDENTITY_CHANGED', 'VERSION_CONFLICT', 'IDEMPOTENCY_CONFLICT', 'INVALID_ASSIGNEE', 'INVALID_REQUEST', 'INTERNAL_ERROR', 'SERVICE_BUSY']);
export const MAX_AGE_MS = 60_000;
export const UNAUTHORIZED = new Set(['UNAUTHENTICATED', 'FORBIDDEN', 'CSRF_INVALID', 'IDENTITY_CHANGED', 'ORIGIN_DENIED', 'NOT_FOUND']);
const MESSAGES = {
  UNAUTHENTICATED: '请先登录业务账号，再查询工单。',
  FORBIDDEN: '当前业务账号无访问权限。',
  CSRF_INVALID: '业务登录会话已变化，请重新查询。',
  IDENTITY_CHANGED: '业务账号已变化，请重新查询。',
  ORIGIN_DENIED: '当前工作台来源未获业务服务许可。',
  NOT_FOUND: '工单不存在或无法访问。',
  OPERATION_NOT_FOUND: '尚未查询到原操作回执；不要新建操作重试。',
  VERSION_CONFLICT: '工单版本已变化，请刷新并重新确认。',
  IDEMPOTENCY_CONFLICT: '操作键与原请求不一致，不能重复提交。',
  INVALID_ASSIGNEE: '接手人已不可选，请刷新后重新确认。',
  INVALID_REQUEST: '请求未通过业务校验。',
  NETWORK: '业务服务暂不可达，请稍后核对状态。',
  INVALID_RESPONSE: '业务服务返回不兼容，未恢复详情或确认。',
};
export class ServiceError extends Error {
  constructor(code) {
    super(MESSAGES[code] || '暂时无法确认操作结果，请核对原操作回执。');
    this.name = 'ServiceError';
    this.code = code;
  }
}
const text = (x,max=256) => typeof x === 'string' && x.length > 0 && x.length <= max;
const id = x => text(x,128) && /^[A-Za-z0-9_-]+$/.test(x);
const version = x => Number.isSafeInteger(x) && x >= 1;
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const key = x => typeof x === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(x);
function fail() { throw new ServiceError('INVALID_RESPONSE'); }
export function validateServiceOrigin(value) {
  const url = new URL(value);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.hostname.endsWith('.localhost');
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) {
    throw new Error('Ticket service origin must be a fixed HTTPS origin (HTTP only for local development).');
  }
  return url.origin;
}
function account(raw) {
  if (!object(raw) || !id(raw.id) || !id(raw.customerId) || !text(raw.name)) fail();
  return { id: raw.id, customerId: raw.customerId, name: raw.name };
}
export const sameIdentity = (a, b) => !!a && !!b && a.accountId === b.accountId && a.customerId === b.customerId;
const identityOf = a => ({ accountId: a.id, customerId: a.customerId });
function assignee(raw) {
  if (!object(raw) || !id(raw.id) || !text(raw.name) || !raw.name.trim()) fail();
  return { id: raw.id, name: raw.name.trim().replace(/\s+/g, ' ') };
}
function ticket(raw, expected) {
  if (!object(raw) || raw.id !== expected || !text(raw.title,1024) || !text(raw.status,64) || !version(raw.version) || typeof raw.canTransfer !== 'boolean' || !Array.isArray(raw.availableAssignees) || raw.availableAssignees.length > 200) fail();
  const options = raw.availableAssignees.map(assignee);
  if (new Set(options.map(a => a.id)).size !== options.length) fail();
  return { id: raw.id, title: raw.title, status: raw.status, version: raw.version, currentAssignee: assignee(raw.currentAssignee), availableAssignees: options, canTransfer: raw.canTransfer };
}
function receipt(raw, ticketId, idempotencyKey) {
  if (!object(raw) || raw.idempotencyKey !== idempotencyKey || raw.ticketId !== ticketId || !id(raw.assigneeId) || !version(raw.version) || !text(raw.operationId,128)) fail();
  return { idempotencyKey, ticketId, assigneeId: raw.assigneeId, version: raw.version };
}
async function readJSON(response) {
  if (Number(response.headers.get('content-length')) > MAX_BODY) fail();
  if (!response.body) fail();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let body = '', bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > MAX_BODY) { await reader.cancel(); fail(); }
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
    try { return JSON.parse(body); } catch { fail(); }
  } finally { reader.releaseLock(); }
}

// Only these methods construct URLs. No service origin, route or token comes from card data.
export function createService(origin, fetcher = globalThis.fetch.bind(globalThis)) {
  const base = validateServiceOrigin(origin);
  const pathFor = (ticketId) => {
    if (!isTicketId(ticketId)) throw new ServiceError('INVALID_REQUEST');
    return `/api/tickets/${encodeURIComponent(ticketId)}`;
  };
  const call = async (path, signal, body, csrfToken) => {
    let response;
    try {
      response = await fetcher(base + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? { Accept: 'application/json' } : { Accept:'application/json', 'Content-Type':'application/json', 'X-CSRF-Token': csrfToken },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000),
        cache: 'no-store', credentials: 'include', redirect: 'error', referrerPolicy: 'no-referrer',
      });
      // A status alone is sufficient to invalidate an existing authorization.
      if (response.status === 401) throw new ServiceError('UNAUTHENTICATED');
      if (response.status >= 500) throw new ServiceError('NETWORK');
      if (response.status === 403) {
        let code;
        try { code = (await readJSON(response))?.error?.code; } catch { /* fail closed */ }
        throw new ServiceError(['CSRF_INVALID','ORIGIN_DENIED'].includes(code) ? code : 'FORBIDDEN');
      }
      const data = await readJSON(response);
      if (!response.ok) {
        const code = data?.error?.code;
        throw new ServiceError(CODES.has(code) ? code : 'NETWORK');
      }
      return data;
    } catch (error) { throw error instanceof ServiceError ? error : new ServiceError('NETWORK'); }
  };
  return {
    loginURL: base + '/login', logoutURL: base + '/logout',
    async session(signal) {
      const value = await call('/api/session', signal);
      if (!text(value?.csrfToken,1024) || !id(value?.sessionId)) fail();
      const user = account(value.account);
      return { account: user, identity: identityOf(user), csrfToken: value.csrfToken, sessionId: value.sessionId };
    },
    async ticket(ticketId, signal) {
      const value = await call(pathFor(ticketId), signal);
      if (!id(value?.sessionId)) fail();
      const user = account(value?.account);
      const detail = ticket(value.ticket, ticketId);
      const example = maintenanceCase(base, ticketId, user.customerId, detail.title);
      if (example) {
        detail.example = example;
        user.name = demoName(user);
        for (const person of [detail.currentAssignee, ...detail.availableAssignees]) person.name = demoName(person);
      }
      return { account: user, identity: identityOf(user), sessionId: value.sessionId, ticket: detail };
    },
    async transfer(confirmation, csrfToken, signal) {
      const { identity, target, version: expectedVersion, fields, idempotencyKey } = confirmation;
      if (!identity || !id(identity.accountId) || !id(identity.customerId) || !version(expectedVersion) || !id(fields?.assigneeId) || !text(fields?.reason,500) || !fields.reason.trim() || !key(idempotencyKey) || !text(csrfToken,1024)) throw new ServiceError('INVALID_REQUEST');
      const value = await call(pathFor(target) + '/transfer', signal, { accountId: identity.accountId, customerId: identity.customerId, expectedVersion, assigneeId: fields.assigneeId, reason: fields.reason, idempotencyKey }, csrfToken);
      if (!id(value?.sessionId)) fail();
      const result = receipt(value?.receipt, target, idempotencyKey);
      if (result.version !== expectedVersion + 1 || result.assigneeId !== fields.assigneeId) fail();
      return { sessionId: value.sessionId, receipt: result };
    },
    async recover(ref, signal) {
      const { identity, target, idempotencyKey } = ref;
      if (!identity || !id(identity.accountId) || !id(identity.customerId) || !isTicketId(target) || !key(idempotencyKey)) throw new ServiceError('INVALID_REQUEST');
      const query = new URLSearchParams({ ticketId: target, accountId: identity.accountId, customerId: identity.customerId });
      const value = await call(`/api/operations/${encodeURIComponent(idempotencyKey)}?${query}`, signal);
      if (!id(value?.sessionId)) fail();
      return { sessionId: value.sessionId, receipt: receipt(value?.receipt, target, idempotencyKey) };
    },
    async logout(session, signal) {
      await call('/api/logout', signal, session.identity, session.csrfToken);
    },
  };
}

export function sameSession(a,b) { return sameIdentity(a?.identity,b?.identity) && a.sessionId === b.sessionId && a.csrfToken === b.csrfToken; }
// Put the ID first so a long name cannot hide it in the collapsed Select.
// Reserve the prefix even for literal names like "[bob] Alex".
const assigneePrefix = /^\[([A-Za-z0-9_-]{1,128})\] /;
export function snapshotOf(value, startedAt) {
  const t = value.ticket;
  const candidates = t.availableAssignees.filter(a => a.id !== t.currentAssignee.id);
  const counts = new Map([[t.currentAssignee.name.normalize(), 1]]);
  for (const person of candidates) {
    const key = person.name.normalize();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const label = ({ id, name }) => counts.get(name.normalize()) > 1 || assigneePrefix.test(name) ? `[${id}] ${name}` : name;
  return {
    data: { account: { name: value.account.name, id: value.account.id, customerId: value.account.customerId }, ticket: {
      id: t.id, title: t.example?.title ?? t.title, status: t.status, version: t.version, currentAssignee: label(t.currentAssignee),
      site: t.example?.site ?? '', priority: t.example?.priority ?? '', area: t.example?.area ?? '',
      asset: t.example?.asset ?? '', reporter: t.example?.reporter ?? '', reported: t.example?.reported ?? '',
      deadline: t.example?.deadline ?? '', note: t.example?.note ?? '',
      availableAssignees: candidates.map(a => ({ value: a.id, label: label(a) })),
    } },
    identity: { ...value.identity, sessionId: value.sessionId }, target: t.id, version: t.version,
    allowedActions: t.canTransfer ? ['ticket.transfer'] : [], expiresAt: startedAt + MAX_AGE_MS,
  };
}
function validAssigneeLabel(label, value) {
  if (typeof label !== 'string') return false;
  const prefix = assigneePrefix.exec(label);
  if (prefix && value !== undefined && prefix[1] !== value) return false;
  const name = prefix ? label.slice(prefix[0].length) : label;
  return text(name) && name.trim().replace(/\s+/g, ' ') === name;
}
function validAssignees({ currentAssignee, availableAssignees }) {
  if (!validAssigneeLabel(currentAssignee) || !Array.isArray(availableAssignees) || availableAssignees.length > 200) return false;
  const values = new Set(), labels = new Set([currentAssignee.normalize()]);
  for (const option of availableAssignees) {
    if (!id(option?.value) || values.has(option.value) || !validAssigneeLabel(option.label, option.value)) return false;
    const label = option.label.normalize();
    if (labels.has(label)) return false;
    values.add(option.value);
    labels.add(label);
  }
  return true;
}
export function checkSnapshot(s) {
  const t = s?.data?.ticket;
  return !!s && isTicketId(s.target) && id(s.identity?.accountId) && id(s.identity?.customerId) && id(s.identity?.sessionId) && version(s.version) && Number.isFinite(s.expiresAt) && t?.id === s.target && t?.version === s.version && text(s.data.account?.name) && text(t.title,1024) && text(t.status,64) && validAssignees(t) && Array.isArray(s.allowedActions) && s.allowedActions.every(a => a === 'ticket.transfer');
}
export function checkFields(fields,snapshot) {
  return !!fields && Object.keys(fields).length === 2 && snapshot?.allowedActions?.includes('ticket.transfer') && id(fields.assigneeId) && snapshot.data.ticket.availableAssignees.some(a => a.value === fields.assigneeId) && typeof fields.reason === 'string' && fields.reason.length <= 500 && fields.reason.trim().length > 0;
}
export function resultOf(error) {
  if (UNAUTHORIZED.has(error?.code)) return { status:'unauthorized', message: error.message };
  if (error?.code === 'VERSION_CONFLICT') return { status:'conflict', message: error.message };
  if (['INVALID_ASSIGNEE','INVALID_REQUEST','IDEMPOTENCY_CONFLICT'].includes(error?.code)) return { status:'rejected', message: error.message };
  return { status:'unknown', message: error instanceof ServiceError ? error.message : MESSAGES.NETWORK };
}
