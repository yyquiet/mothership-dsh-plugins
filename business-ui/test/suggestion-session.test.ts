import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyPromptFailure, parseSubagentTabSessionId } from '../src/host-adapter';
import { SuggestionSessions, type Binding, type Chat } from '../src/suggestion-session';
import type { Node, Turn } from '../src/transcript';

function store<T>(value: T) {
  const listeners = new Set<() => void>();
  return {
    value, getSnapshot() { return this.value; },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    notify() { for (const fn of listeners) fn(); },
  };
}

function fixture(mode?: string, registry = new SuggestionSessions(), reconnectBeforeMount = false) {
  const id = mode ? 'child' : 'main';
  const turn: Turn = {turn: 3, status:'closed', start:{}, end:{data:{reason:{kind:'completed'}}}, data:{source:() => store(undefined)}};
  const node = (key: string, data: Node['data']): Node => ({key, kind:key, anchorSeq:1, visibility:'visible', location:{turn}, data});
  const assistant = node('assistant-step', {finalNode:{messageId:'m'}, status:'settled'});
  const tail = node('turn-tail', {closing:{finalNode:{messageId:'m'}}, branchUnavailable:false});
  const nodes = new Map([assistant, tail].map(n => [n.key, n]));
  const chat = store<Chat>({order:[...nodes.keys()], timeline:{turnOrder:[2,3]}, nodes:{get:k => nodes.get(k), source:k => store(nodes.get(k))}});
  const input = store({phase:'plain', draft:'原草稿', attachmentIds:['file'], occurrences:['quote']});
  const block = store<unknown>(undefined);
  const inbox = store({'next-turn': [] as unknown[], 'next-step': [] as unknown[]});
  const status = store(new Map<string, {running?: boolean; pendingInteraction?: unknown}>([[id, {}]]));
  const connection = store('connected');
  const generation = store<{id: number} | undefined>({id:1});
  const events = store({change:{kind:'replace'}});
  const grant = store(true), childGrant = store(true);
  const remoteAccess = {source(kind: string, resource: string, endpoint: string) {
    assert.equal(kind,'session');
    assert.equal(resource,id);
    return endpoint === 'subagents/prompt' ? childGrant : grant;
  }};
  const engine = {session:'main', active:true, hasSession:(s: string) => engine.active && s === id, subscribe:store(0).subscribe};
  const sent: unknown[] = [];
  const live = store({sessionId:id, running:false, removed:false, openState:'open', pendingSubmissions:[] as unknown[],
    subagent:mode ? {address:{mode, childSessionId:id}} : null});
  let reply: Binding['session']['prompt'] = async () => ({ok:true});
  const binding: Binding = {
    sessionId:id,
    session: {...live, projections:{faceOf:() => inbox}, prompt:(...args) => { sent.push([id,...args]); return reply(...args); }},
    eventSource:events,
    ctx:{effect:run => run(), get:() => ({blocks:{storeFor:() => block}, input:{for:() => ({state:input})}})},
  };
  const sessions = {binding:(key:string) => key === id ? binding : undefined, sessionOf:(scope:Binding['ctx']) => scope === binding.ctx ? binding.session : undefined};
  const host = {sessions, uiSession:{sessionStatus:status, provide(descriptor: {resolve(binding: Binding): object}) {
    descriptor.resolve(binding);
    return () => {};
  }}, connection:{state:connection,generation}, remoteAccess};
  registry.observe(host);
  if (reconnectBeforeMount) generation.value = {id:2};
  const mount = () => registry.bind(host, binding, chat, engine, () => true)!;
  const service = mount();
  return {turn, tail, assistant, sessions, binding, status, nodes, chat, connection, input, block, inbox, engine, live:live.value, sent, service, mount,
    generation, events, grant, childGrant,
    respond(fn: typeof reply) { reply = fn; }, state:() => service.state(tail, assistant), send:() => service.send(tail,assistant,'对比昨日数据')};
}

test('one visible text block, scoped to the child; rapid second choice and remounted flow share the lock, draft remains untouched', async () => {
  const f = fixture('continuable');
  const first = f.send();
  assert.equal(f.state(), 'sending');
  await f.mount().send(f.tail, f.assistant, '分析异常原因');
  await first;
  await f.send();
  assert.equal(f.state(), 'hidden');
  assert.deepEqual(f.sent, [['child',[{type:'text', text:'对比昨日数据'}], 'queue']]);
  assert.deepEqual(f.input.value, {phase:'plain', draft:'原草稿', attachmentIds:['file'], occurrences:['quote']});
});

test('only explicit rejection permits a deliberate retry; uncertain transport never resends', async () => {
  const f = fixture();
  f.respond(async () => ({ok:false, error:{code:'session/agent-busy'}}));
  await f.send();
  assert.equal(f.state(),'rejected');
  f.respond(async () => ({ok:false, error:{code:'gateway/internal'}}));
  await f.send();
  assert.equal(f.state(),'unknown');
  await f.send();
  assert.equal(f.sent.length,2);
  const lost = fixture();
  lost.respond(async () => { throw Error('connection lost'); });
  await lost.send();
  assert.equal(lost.state(),'unknown');
});

test('only a pre-dispatch gateway refusal allows a second deliberate send', async () => {
  for (const code of ['gateway/service-unavailable','gateway/definition-unavailable','gateway/method-unavailable','gateway/result-invalid','gateway/protocol']) {
    const f = fixture();
    f.respond(async () => ({ok:false,error:{code}}));
    await f.send();
    assert.equal(f.sent.length,1);
    f.respond(async () => ({ok:true}));
    await f.send();
    assert.equal(f.sent.length,code.endsWith('-unavailable') ? 2 : 1,code);
  }
});

test('a reopened session with a new binding still observes an outstanding or uncertain send', async () => {
  const registry = new SuggestionSessions();
  const old = fixture(undefined,registry);
  let finish!: () => void;
  old.respond(() => new Promise(resolve => { finish = () => resolve({ok:false,error:{code:'gateway/cancelled'}}); }));
  const pending = old.send();
  old.sessions.binding = () => undefined;
  const fresh = fixture(undefined,registry);
  assert.equal(fresh.state(),'sending');
  await fresh.send();
  finish();
  await pending;
  assert.equal(fresh.state(),'unknown');
  await fresh.send();
  assert.deepEqual(fresh.sent,[]);
  assert.equal(fixture('continuable',registry).state(),'ready');
  registry.dispose();
});

test('switching from native to Business UI for the first time after reconnect cannot revive stale suggestions', async () => {
  const f = fixture(undefined, new SuggestionSessions(), true);
  assert.equal(f.state(),'hidden');
  await f.send();
  assert.deepEqual(f.sent,[]);
  f.events.notify();
  assert.equal(f.state(),'ready');
});

test('journal-first reconnect restores the mounted group and the next answer without reloading', async () => {
  const f = fixture();
  const observed: string[] = [];
  const stop = f.service.subscribe(() => observed.push(f.state()));
  f.generation.value = undefined;
  f.generation.notify();
  f.connection.value = 'connecting';
  f.connection.notify();
  f.events.notify(); // session/follow has installed a full replacement before $events is ready.
  f.events.value.change.kind = 'append';
  f.events.notify();
  f.connection.value = 'connected';
  f.connection.notify();
  await f.send();
  assert.equal(f.sent.length,0);
  assert.ok(observed.every(state => state === 'hidden'));
  f.generation.value = {id:2};
  f.generation.notify();
  assert.equal(observed.at(-1),'ready');
  f.live.running = true;
  f.status.notify();
  assert.equal(observed.at(-1),'hidden');
  f.tail.data.closing!.finalNode.messageId = f.assistant.data.finalNode!.messageId = 'next';
  f.live.running = false;
  f.chat.notify();
  assert.equal(observed.at(-1),'ready');
  await f.send();
  assert.equal(f.sent.length,1);
  stop();
});

test('an interrupted handshake cannot lend its journal to a subsequent connection', async () => {
  const f = fixture();
  f.generation.value = undefined;
  f.connection.value = 'connecting';
  f.events.notify();
  f.connection.value = 'disconnected';
  f.connection.notify();
  f.connection.value = 'connected';
  f.generation.value = {id:2};
  f.generation.notify();
  await f.send();
  assert.equal(f.sent.length,0);
  f.events.notify();
  assert.equal(f.state(),'ready');
});

test('reconnected history is not current until the journal installs a new baseline', async () => {
  const f = fixture();
  f.generation.value = undefined;
  await f.send();
  f.generation.value = {id:2};
  for (const kind of ['prepend','append']) {
    f.events.value.change.kind = kind;
    f.events.notify();
    await f.mount().send(f.tail,f.assistant,'旧消息');
  }
  assert.deepEqual(f.sent,[]);
  f.chat.value.timeline.turnOrder = [3,4];
  f.events.value.change.kind = 'replace';
  f.events.notify();
  assert.equal(f.state(),'hidden');
  f.chat.value.timeline.turnOrder = [3];
  assert.equal(f.state(),'ready');
});

test('access denial disables both surfaces; an explicit gateway refusal is retryable only after access returns', async () => {
  const f = fixture('continuable');
  for (const access of [f.grant,f.childGrant]) {
    access.value = false;
    await f.send();
    access.value = true;
  }
  assert.deepEqual(f.sent,[]);
  f.respond(async () => ({ok:false,error:{code:'remote-access/denied'}}));
  await f.send();
  f.childGrant.value = false;
  await f.send();
  assert.equal(f.sent.length,1);
  f.childGrant.value = true;
  assert.equal(f.state(),'rejected');
  f.respond(async () => ({ok:true}));
  await f.send();
  assert.equal(f.sent.length,2);
});

test('one-shot and unresolved child sessions, stale child tabs and mismatched addresses cannot fall back to main', async () => {
  for (const mode of ['one-shot','unknown','continuable']) {
    const f = fixture(mode);
    if (mode === 'continuable') f.engine.active = false;
    await f.send();
    f.engine.active = true;
    f.live.subagent!.address.childSessionId = 'other';
    await f.send();
    f.live.subagent = null;
    await f.send();
    assert.deepEqual(f.sent,[]);
  }
});

test('recheck host and final message at dispatch, including changes before a render or a history handoff', async () => {
  type Case = (f: ReturnType<typeof fixture>) => void;
  const cases: Case[] = [
    f => f.sessions.binding = () => ({...f.binding}), f => f.sessions.sessionOf = () => undefined,
    f => f.engine.session = 'other', f => f.connection.value = 'disconnected', f => f.live.removed = true,
    f => f.live.openState = 'loading', f => f.live.running = true, f => f.live.pendingSubmissions.push({}),
    f => f.grant.value = false,
    f => f.block.value = {reason:'blocked'}, f => f.input.value.phase = 'sending', f => f.input.value.phase = 'submitting',
    f => f.status.value.set('main',{pendingInteraction:'question'}), f => f.status.value.set('main',{pendingInteraction:'approval'}),
    f => f.inbox.value['next-turn'].push({}), f => f.inbox.value['next-step'].push({}),
    f => f.turn.status = 'unknown', f => f.turn.start = undefined, f => f.turn.status = 'open',
    f => f.chat.value.timeline.turnOrder = [3,4], f => f.chat.value.order = ['turn-tail','new-user'],
    f => f.nodes.delete(f.tail.key), f => f.nodes.set(f.assistant.key,{...f.assistant}), f => f.tail.data.branchUnavailable = true,
    f => f.tail.data.closing = null, f => f.assistant.data.finalNode = {messageId:'replaced'}, f => f.assistant.visibility = 'hidden',
    f => f.assistant.data.status = 'running', f => f.assistant.data.status = 'interrupted',
  ];
  for (const reason of ['aborted','error','interrupted','forked','max-tokens','blocked']) cases.push(f => f.turn.end!.data.reason.kind = reason);
  for (const invalidate of cases) {
    const f = fixture();
    assert.equal(f.state(),'ready');
    invalidate(f);
    await f.send();
    assert.deepEqual(f.sent,[],String(invalidate));
    assert.equal(f.state(),'hidden');
  }
});

test('a late receipt cannot unlock or retire the next group; unblock is observable without a transcript change', async () => {
  const f = fixture();
  const observed: string[] = [];
  const stop = f.service.subscribe(() => observed.push(f.state()));
  f.block.value = {};
  f.block.notify();
  f.block.value = undefined;
  f.block.notify();
  let finish!: () => void;
  f.respond(() => new Promise(resolve => { finish = () => resolve({ok:false,error:{code:'session/agent-busy'}}); }));
  const pending = f.send();
  f.tail.data.closing!.finalNode.messageId = f.assistant.data.finalNode!.messageId = 'next';
  f.respond(async () => ({ok:true}));
  await f.send();
  finish();
  await pending;
  stop();
  f.block.notify();
  assert.deepEqual(observed,['hidden','ready','sending','sending','hidden']);
  assert.equal(f.state(),'hidden');
});

test('sending tracks the clicked label and dismissing an unknown outcome hides the notice without unlocking resend', async () => {
  const f = fixture();
  let finish!: () => void;
  f.respond(() => new Promise(resolve => { finish = () => resolve({ok:false, error:{code:'gateway/internal'}}); }));
  const pending = f.send();
  assert.equal(f.state(), 'sending');
  assert.equal(f.service.pendingText?.(f.tail, f.assistant), '对比昨日数据');
  finish();
  await pending;
  assert.equal(f.state(), 'unknown');
  assert.equal(f.service.pendingText?.(f.tail, f.assistant), undefined);

  const observed: string[] = [];
  const stop = f.service.subscribe(() => observed.push(f.state()));
  f.service.dismiss?.(f.tail, f.assistant);
  stop();
  assert.deepEqual(observed, ['hidden']);
  assert.equal(f.state(), 'hidden');
  // Dismissing must never re-enable sending for the same uncertain turn.
  f.respond(async () => ({ok:true}));
  await f.send();
  assert.equal(f.sent.length, 1);
});

test('host adapter degrades safely on contract drift, supports explicit dispatch semantics, and parses subagent URIs', async () => {
  assert.equal(classifyPromptFailure({dispatched: false, code: 'gateway/internal'}), 'rejected');
  assert.equal(classifyPromptFailure({dispatched: true, code: 'session/agent-busy'}), 'unknown');
  assert.equal(classifyPromptFailure(undefined), 'unknown');
  assert.equal(classifyPromptFailure({}), 'unknown');

  assert.equal(parseSubagentTabSessionId({sessionId:'main', kind:'subagentchat', contentId:'dsh-resource://subagentchat/session/child%201?tab=1'}, 'main'), 'child 1');
  assert.equal(parseSubagentTabSessionId({sessionId:'other', kind:'subagentchat', contentId:'dsh-resource://subagentchat/session/child?x=1'}, 'main'), undefined);
  assert.equal(parseSubagentTabSessionId({sessionId:'main', kind:'business-ui', contentId:'dsh-resource://subagentchat/session/child?x=1'}, 'main'), undefined);
  assert.equal(parseSubagentTabSessionId({sessionId:'main', kind:'subagentchat', contentId:'dsh-resource://subagentchat/session/%E0%A4%A?x=1'}, 'main'), undefined);

  const f = fixture();
  // Repeated bind with identical inputs returns the same cached SuggestionSession instance.
  const stableEnabled = () => true;
  const hostObj = {
    sessions: f.sessions,
    uiSession: { sessionStatus: f.status, provide: () => () => {} },
    connection: { state: f.connection, generation: f.generation },
    remoteAccess: { source: () => f.grant },
  };
  const cacheReg = new SuggestionSessions();
  cacheReg.observe({ ...hostObj, uiSession: { sessionStatus: f.status, provide: d => { d.resolve(f.binding); return () => {}; } } });
  const boundA = cacheReg.bind(hostObj, f.binding, f.chat, f.engine, stableEnabled);
  const boundB = cacheReg.bind(hostObj, f.binding, f.chat, f.engine, stableEnabled);
  assert.ok(boundA && boundA === boundB);
  cacheReg.dispose();

  // Throwing ctx.effect during observe fails closed without propagating.
  const brokenReg = new SuggestionSessions();
  const brokenBinding = { ...f.binding, ctx: { ...f.binding.ctx, effect: () => { throw Error('effect drift'); } } };
  brokenReg.observe({ ...hostObj, uiSession: { sessionStatus: f.status, provide: d => { d.resolve(brokenBinding); return () => {}; } } });
  assert.equal(brokenReg.bind(hostObj, brokenBinding, f.chat, f.engine, stableEnabled), undefined);
  brokenReg.dispose();

  // Throwing/drifted host surfaces fail closed without crashing the transcript.
  f.binding.ctx.get = () => { throw Error('host changed'); };
  assert.equal(f.mount(), undefined);
  f.binding.session.getSnapshot = () => { throw Error('snapshot drift'); };
  assert.equal(f.state(), 'hidden');
  await f.send();
  assert.deepEqual(f.sent, []);
});

test('stale session locks are bounded while preserving active in-flight locks', async () => {
  const registry = new SuggestionSessions();
  const active = fixture(undefined, registry);
  let finish!: () => void;
  active.respond(() => new Promise(resolve => { finish = () => resolve({ok:true}); }));
  const inflight = active.send();
  assert.equal(active.state(), 'sending');

  // Create > 128 disposed sessions that leave behind settled locks.
  for (let i = 0; i < 150; i++) {
    const id = `old-${i}`;
    let cleanup = () => {};
    const events = store({change:{kind:'replace'}});
    const generation = store<{id:number} | undefined>({id:1});
    const connection = store('connected');
    const inbox = store({'next-turn':[] as unknown[], 'next-step':[] as unknown[]});
    const input = store({phase:'plain'});
    const block = store<unknown>(undefined);
    const status = store(new Map<string, {running?:boolean; pendingInteraction?:unknown}>([[id, {}]]));
    const grant = store(true);
    const turn: Turn = {turn:1, status:'closed', start:{}, end:{data:{reason:{kind:'completed'}}}, data:{source:() => store(undefined)}};
    const assistant: Node = {key:'a', kind:'assistant-step', anchorSeq:1, visibility:'visible', location:{turn}, data:{finalNode:{messageId:'m'}, status:'settled'}};
    const tail: Node = {key:'t', kind:'turn-tail', anchorSeq:2, visibility:'visible', location:{turn}, data:{closing:{finalNode:{messageId:'m'}}, branchUnavailable:false}};
    const nodes = new Map([assistant, tail].map(n => [n.key, n]));
    const chat = store<Chat>({order:['a','t'], timeline:{turnOrder:[1]}, nodes:{get:k => nodes.get(k), source:k => store(nodes.get(k))}});
    const live = store({sessionId:id, running:false, removed:false, openState:'open', pendingSubmissions:[] as unknown[], subagent:null});
    const binding: Binding = {
      sessionId:id,
      session:{...live, projections:{faceOf:() => inbox}, prompt:async () => ({ok:true})},
      eventSource:events,
      ctx:{effect:run => { cleanup = run(); return cleanup; }, get:() => ({blocks:{storeFor:() => block}, input:{for:() => ({state:input})}})},
    };
    const host = {
      sessions:{binding:(k:string) => k === id ? binding : undefined, sessionOf:(s:Binding['ctx']) => s === binding.ctx ? binding.session : undefined},
      uiSession:{sessionStatus:status, provide(d:{resolve(b:Binding):object}) { d.resolve(binding); return () => {}; }},
      connection:{state:connection, generation},
      remoteAccess:{source:() => grant},
    };
    registry.observe(host);
    const svc = registry.bind(host, binding, chat, {session:id, hasSession:s => s === id, subscribe:() => () => {}}, () => true)!;
    await svc.send(tail, assistant, '继续');
    cleanup();
  }

  // Active in-flight session must still be tracked and locked.
  assert.equal(active.state(), 'sending');
  const locks = (registry as unknown as {locks: Map<string, unknown>}).locks;
  assert.ok(locks.size <= 129, `expected bounded lock map, got ${locks.size}`);
  finish();
  await inflight;
  assert.equal(active.state(), 'hidden');
  registry.dispose();
});
