import { isTicketId } from './reference.js';
import { ServiceError, sameIdentity, sameSession, snapshotOf, checkSnapshot, checkFields, resultOf } from './service.js';

export const ACTION = 'ticket.transfer';
export const SOURCE_KIND = 'ticket.reference';
export const VIEW = 'ticket.detail';
export const PACKAGE = '@local/business-ui-tickets';

// A broadcast is an invalidation hint only, never authorization or an account ID.
export function invalidationBus(browser, origin, callback) {
  const channelName = `business-ui-tickets:v1:${origin}`;
  let channel;
  try { channel = browser.BroadcastChannel ? new browser.BroadcastChannel(channelName) : null; } catch { /* storage fallback */ }
  // The recipient might already have a new login and its own unknown write. It must
  // clear authorization but compare its own session before discarding a receipt key.
  const receive = message => { if (message === 'invalidate') callback(); };
  if (channel) channel.onmessage = event => receive(event.data);
  const storageListener = event => {
    if (event.key === channelName && typeof event.newValue === 'string') receive(event.newValue.split(':', 1)[0]);
  };
  browser.addEventListener('storage', storageListener);
  return {
    notify() {
      if (channel) { channel.postMessage('invalidate'); return; }
      try { browser.localStorage.setItem(channelName, `invalidate:${globalThis.crypto.randomUUID()}`); browser.localStorage.removeItem(channelName); } catch { /* TTL and per-request authorization remain authoritative */ }
    },
    dispose() { channel?.close(); browser.removeEventListener('storage', storageListener); },
  };
}

export function validateSource(source) {
  return source?.kind === SOURCE_KIND && typeof source.id === 'string' && source.id.length > 0 && source.id.length <= 512 && typeof source.context?.sessionId === 'string' && source.context.sessionId.length > 0 && source.reference?.kind === SOURCE_KIND && source.reference?.schemaVersion === '1.0' && isTicketId(source.reference.ticketId) && Object.keys(source.reference).length === 3;
}
const boundIdentity = (session, identity) => sameIdentity(session?.identity, identity) && session.sessionId === identity.sessionId;
const resultSuccess = { status:'success', message:'转派已完成，正在重新查询工单。' };

export function createController(service, { invalidate = () => {}, notify = () => {}, now = Date.now } = {}) {
  let epoch = 0, active = true, current = null, lastIdentity = null;
  let sessionState = 'unknown', accessRevision = 0;
  const listeners = new Set();
  // Only session changes cross cards. The engine renders each source's own load result.
  function publishAccess() {
    accessRevision++;
    for (const listener of listeners) listener();
  }
  // The engine keeps a stable source per occurrence. A denial never affects a sibling.
  let failures = new WeakMap();
  function clear(broadcast = true, preservePending = true, state = 'unknown') {
    if (!active) return;
    epoch++;
    current = null;
    sessionState = state;
    failures = new WeakMap();
    if (!preservePending) lastIdentity = null;
    invalidate(preservePending);
    publishAccess();
    if (broadcast) notify();
  }
  function assertCurrent(generation, signal) {
    if (!active || generation !== epoch || signal?.aborted) throw new ServiceError('IDENTITY_CHANGED');
  }
  async function authenticate(generation, signal) {
    assertCurrent(generation, signal);
    const session = await service.session(signal);
    assertCurrent(generation, signal);
    if (lastIdentity && !boundIdentity(session, lastIdentity)) {
      // An observed login replacement, unlike a login-page click, invalidates the old receipt scope.
      clear(true, false, 'changed');
      throw new ServiceError('IDENTITY_CHANGED');
    }
    if (current && !sameSession(current, session)) {
      clear();
      throw new ServiceError('IDENTITY_CHANGED');
    }
    current = session;
    lastIdentity = { ...session.identity, sessionId: session.sessionId };
    if (sessionState !== 'signedIn') {
      sessionState = 'signedIn';
      publishAccess();
    }
    return session;
  }
  function revoke(error, generation, signal, defer = false) {
    // A denial for one ticket is not evidence that the entire business login changed.
    if (!['UNAUTHENTICATED','CSRF_INVALID','IDENTITY_CHANGED','ORIGIN_DENIED'].includes(error?.code)) return;
    const invalidateIfCurrent = () => {
      if (!active || generation !== epoch || signal?.aborted) return;
      const state = error.code === 'UNAUTHENTICATED' ? (lastIdentity ? 'expired' : 'signedOut')
        : error.code === 'ORIGIN_DENIED' ? 'originDenied' : 'changed';
      clear(true, true, state);
    };
    // Let the engine settle a definitively unsent operation before aborting other work.
    if (defer) setTimeout(invalidateIfCurrent, 0); else invalidateIfCurrent();
  }
  async function load({source, signal}) {
    if (!validateSource(source)) throw new ServiceError('INVALID_REQUEST');
    const generation = epoch, startedAt = now();
    failures.delete(source);
    try {
      const session = await authenticate(generation, signal);
      assertCurrent(generation, signal);
      const value = await service.ticket(source.reference.ticketId, signal);
      assertCurrent(generation, signal);
      if (!sameIdentity(session.identity, value.identity) || value.sessionId !== session.sessionId || !sameSession(session, current)) throw new ServiceError('IDENTITY_CHANGED');
      const snapshot = snapshotOf(value, startedAt);
      if (!checkSnapshot(snapshot) || snapshot.expiresAt <= now()) throw new ServiceError('INVALID_RESPONSE');
      return snapshot;
    } catch(error) {
      if (active && generation === epoch && !signal?.aborted) {
        if (error.code === 'FORBIDDEN' || error.code === 'NOT_FOUND') failures.set(source, 'denied');
        else if (error.code === 'NETWORK') failures.set(source, 'offline');
      }
      revoke(error, generation, signal);
      throw error;
    }
  }
  async function submit(confirmation, signal) {
    const generation = epoch;
    let sent = false;
    try {
      assertCurrent(generation, signal);
      if (!validateSource(confirmation.source) || confirmation.source.writable !== true || confirmation.target !== confirmation.source.reference.ticketId || confirmation.actionId !== ACTION || !boundIdentity(current, confirmation.identity)) return resultOf(new ServiceError('IDENTITY_CHANGED'));
      // Capture the CSRF token of the session that loaded this confirmation. Never substitute a new account or login session.
      const frozen = current;
      const session = await authenticate(generation, signal);
      if (!sameSession(frozen, session)) throw new ServiceError('IDENTITY_CHANGED');
      assertCurrent(generation, signal);
      sent = true;
      const value = await service.transfer(confirmation, frozen.csrfToken, signal);
      assertCurrent(generation, signal);
      if (value.sessionId !== frozen.sessionId || !sameSession(frozen,current)) throw new ServiceError('IDENTITY_CHANGED');
      return resultSuccess;
    } catch (error) {
      revoke(error, generation, signal, !sent);
      const result = resultOf(error);
      if (!sent && result.status === 'unknown') return { status:'rejected', message:'提交前无法核验业务会话，未发送转派请求。请查询并重新确认。' };
      return result;
    }
  }
  async function recover(ref, signal) {
    const generation = epoch;
    try {
      if (ref.actionId !== ACTION) throw new ServiceError('INVALID_REQUEST');
      const session = await authenticate(generation, signal);
      assertCurrent(generation, signal);
      if (!boundIdentity(session, ref.identity)) return resultOf(new ServiceError('IDENTITY_CHANGED'));
      const value = await service.recover(ref, signal);
      assertCurrent(generation, signal);
      if (value.sessionId !== session.sessionId || !sameSession(session,current)) throw new ServiceError('IDENTITY_CHANGED');
      return resultSuccess;
    } catch(error) {
      revoke(error, generation, signal);
      if (error?.code === 'FORBIDDEN' || error?.code === 'NOT_FOUND') return { status:'unknown', message:'暂时无权核对原操作，保留原键，不要重发。' };
      return resultOf(error);
    }
  }
  return {
    load, submit, recover,
    subscribe(listener) {
      if (active) listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getRevision: () => accessRevision,
    access(source) {
      return { signedIn: !!current, state: failures.get(source) ?? sessionState };
    },
    clear, dispose() { active = false; epoch++; current = null; lastIdentity = null; listeners.clear(); },
    async logout() {
      if (!active) return false;
      // Clear all tabs immediately, even if the service is unreachable. The service still owns its cookie.
      const frozen = current;
      clear(true, true, 'signingOut');
      const generation = epoch;
      try {
        const session = frozen ?? await service.session();
        assertCurrent(generation);
        await service.logout(session);
        assertCurrent(generation);
        clear(true, false, 'signedOut');
        return true;
      } catch (e) {
        if (!active || generation !== epoch) return false;
        const done = e?.code === 'UNAUTHENTICATED';
        clear(true, !done, done ? 'signedOut' : 'logoutFailed');
        return done;
      }
    },
  };
}

export function describe(confirmation,snapshot) {
  const ticket = snapshot.data.ticket;
  const next = ticket.availableAssignees.find(a => a.value === confirmation.fields.assigneeId);
  if (!next) throw new ServiceError('INVALID_ASSIGNEE');
  return { title: `确认转派 ${confirmation.target}`, lines: [
    `业务账号：${snapshot.data.account.name} (${confirmation.identity.accountId})`,
    `客户：${confirmation.identity.customerId}`, `工单版本：${confirmation.version}`,
    `当前处理人：${ticket.currentAssignee}`, `接手人：${next.label}`, `转派原因：${confirmation.fields.reason}`,
  ] };
}

export function createDefinition(controller, configuration, component, native = false) {
  return {
    packageId: PACKAGE, viewId: VIEW, contractVersion:'1.0', title:'工单详情', sourceKinds:[SOURCE_KIND],
    renderer:{ id:native ? 'native' : 'openui', version:'1.0' },
    ...(native ? { component } : { configuration }),
    autoLoad:false,
    validateSource, load:controller.load, validateSnapshot:checkSnapshot,
    readablePaths:['account.name','account.id','account.customerId','ticket.id','ticket.title','ticket.status','ticket.version','ticket.currentAssignee','ticket.availableAssignees',
      'ticket.site','ticket.priority','ticket.area','ticket.asset','ticket.reporter','ticket.reported','ticket.deadline','ticket.note'],
    actions:{ [ACTION]:{ fields:['assigneeId','reason'], validate:checkFields, describe, submit:controller.submit, recover:controller.recover } },
  };
}
