/// <reference lib="es2024.promise" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/core';
import { Contents, resolveContent } from '../src/contents';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Sidebar } from '../src/ui';
import type { Confirmation, ConfirmationRef, ContentInput, Data, Snapshot, Source, ViewDefinition, ActionResult } from '../src/contract';
import { validateConfiguration } from '../src/validation';

class MemoryStorage {
  private map = new Map<string, string>();
  get length() { return this.map.size; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  getItem(key: string) { return this.map.get(key) ?? null; }
  setItem(key: string, value: string) { this.map.set(key, value); }
  removeItem(key: string) { this.map.delete(key); }
}
const source = (id = 'one', sessionId = 'session-a'): Source => ({kind:'reference',id,context:{sessionId},reference:{id:'object'},writable:true});
const data = (now: number, version = 1): Snapshot => ({data:{current:'A', choices:[{value:'B', label:'B'}]}, identity:{accountId:'u',customerId:'c'},target:'object',version,expiresAt:now+60000,allowedActions:['change']});
const next = () => new Promise<void>(r => setTimeout(r,0));
async function loaded(...instances: NonNullable<ReturnType<Engine['acquire']>>[]) {
  await Promise.all(instances.map(inst => {
    if (!inst.refreshing) return;
    const {promise, resolve} = Promise.withResolvers<void>();
    const stop = inst.subscribe(() => { if (!inst.refreshing) { stop(); resolve(); } });
    return promise;
  }));
}
function setup(storage = new MemoryStorage(), newKey = () => 'test-key') {
  let clock = 100000;
  let version = 1;
  let loads = 0;
  let submissions = 0;
  let recovered = 0;
  let request: Confirmation | undefined;
  let result: ActionResult = {status:'success'};
  const engine = new Engine(storage, () => clock, newKey);
  engine.setSession('session-a');
  const def: ViewDefinition = {
    packageId:'@local/sample', viewId:'detail', contractVersion:'1.0', title:'Example', sourceKinds:['reference'], renderer:{id:'native',version:'1.0'}, component:()=>null,
    validateSource:s=>s.kind === 'reference' && typeof s.id === 'string',
    load:async()=>{loads++;return data(clock,version);}, validateSnapshot:s=>typeof s.data.current==='string',
    actions:{change:{fields:['name','reason'],validate:f=>f.name==='B' && typeof f.reason==='string' && !!f.reason.trim(),describe:(c,s)=>({title:'Change',lines:[`${s.data.current} -> ${c.fields.name}`,String(c.fields.reason)]}),
      submit:async c=>{submissions++;request=c; if(result.status==='success')version++; return result;},recover:async ref=>{recovered++;assert.equal(ref.idempotencyKey,'test-key');return {status:'success'};}}}
  };
  return {engine,storage,def,advance(ms:number){clock+=ms;}, updateVersion(){version++;},get loads(){return loads;},get submissions(){return submissions;},get recovered(){return recovered;},get request(){return request;},set result(value:ActionResult){result=value;}};
}
test('a lost binding retires sidebar confirmation, but switching the entire viewport or remounting does not discard drafts',async()=>{
  const s = setup(); const {reg,inst} = initialize(s); await loaded(inst);
  const viewport = {current:true};
  const attach = () => inst.attachInline(Symbol(),()=>{},viewport);
  const detach = attach();
  const pending = edit(inst);
  s.engine.host = {openSidebar:()=>true, closeSidebar:()=>{}};
  s.engine.expand(inst,'sidebar');
  detach(); const unmount = attach(); await next();
  assert.equal(inst.pending,pending);
  viewport.current=false; unmount(); await next();
  assert.equal(inst.draft.reason,'why');
  viewport.current=true; const revoke = attach(); revoke(); await next();
  assert.equal(s.engine.expanded,null);
  assert.equal(inst.snapshot,null);
  assert.equal(reg.instances.size,0);
  await inst.confirm(pending);
  assert.equal(s.submissions,0);
});

function initialize(s: ReturnType<typeof setup>, id='one') {
  const reg = s.engine.register(s.def)!;
  assert.ok(reg);
  const inst = s.engine.acquire(reg,source(id))!;
  assert.ok(inst);
  return {reg,inst};
}
function edit(inst: NonNullable<ReturnType<Engine['acquire']>>, reason='why') {inst.setField('name','B');inst.setField('reason',reason);inst.requestAction('change');assert.ok(inst.pending);return inst.pending;}

test('duplicate registration, renderer mismatch, source mismatch, and unbound sources fail closed', async()=>{
  const s=setup();const {reg,inst}=initialize(s);await loaded(inst);
  assert.equal(s.engine.register(s.def),null);
  assert.equal(s.engine.register({...s.def,viewId:'wrong',renderer:{id:'missing',version:'1.0'}}),null);
  assert.equal(s.engine.acquire(reg,source('other','session-b')),null);
  assert.equal(s.engine.acquire(reg,{...source(),kind:'invalid'}),null);
  assert.equal(s.engine.acquire(reg,source()),inst);assert.equal(s.loads,1);
  const readOnly=s.engine.acquire(reg,{...source('readonly'),writable:false})!;await loaded(readOnly);
  readOnly.setField('name','B');readOnly.requestAction('change');assert.equal(readOnly.pending,null);assert.deepEqual(readOnly.draft,{});
  s.engine.remove(reg);assert.equal(inst.active,false);assert.equal(s.engine.acquire(reg,source()),null);
  assert.ok(s.engine.register(s.def));
});

test('content registration captures class methods and renders with their private receiver', () => {
  class Contribution {
    id = 'file';
    kind = 'deliverable' as const;
    #path = 'summary.csv';
    match(input: ContentInput) { return input.kind === 'deliverable' && input.file.path === this.#path; }
    component() { return createElement('span', null, this.#path); }
    layout({children}: {children:ReactNode}) { return createElement('article', {title:this.#path}, children); }
  }
  // Downlevel compilation emits a normal function with its own prototype.
  const render = Contribution.prototype.component;
  Contribution.prototype.component = function () { return render.call(this); };
  const contents = new Contents();
  const def = new Contribution();
  const stop = contents.register(def)!;
  def.id = 'changed';
  def.match = () => false;
  def.component = () => createElement('span', null, 'replacement');
  const input: ContentInput = {kind:'deliverable', sessionId:'session-a', file:{path:'summary.csv', seq:1, index:0}, openFile:()=>{}, FileCard:()=>null};
  const owner = resolveContent(contents.snapshot(), input);
  assert.ok(owner?.layout);
  assert.equal(owner.id, 'file');
  const html = renderToStaticMarkup(createElement(owner.layout, {children:createElement(owner.component, input)}));
  assert.equal(html, '<article title="summary.csv"><span>summary.csv</span></article>');
  stop();
  assert.equal(resolveContent(contents.snapshot(), input), undefined);
});

test('class view and action callbacks keep their receiver and the registered field and method snapshots', async () => {
  const signals: string[] = [];
  class Change {
    fields = ['name', 'reason'];
    #value = 'B';
    validate(fields: Data) { return fields.name === this.#value; }
    describe() { return {title:'Change', lines:[this.#value]}; }
    async submit(c: Confirmation): Promise<ActionResult> {
      signals.push(`${this.#value}:${c.fields.reason}:${c.idempotencyKey}`);
      return {status:'unknown'};
    }
    async recover(ref: ConfirmationRef): Promise<ActionResult> {
      signals.push(`${this.#value}:${ref.idempotencyKey}`);
      return {status:'success'};
    }
  }
  class View implements ViewDefinition {
    packageId = '@local/sample';
    viewId = 'detail';
    contractVersion = '1.0' as const;
    title = 'Example';
    sourceKinds = ['reference'];
    renderer = {id:'native', version:'1.0' as const};
    actions = {change:new Change()};
    #name = 'original';
    component() { return createElement('span', null, this.#name); }
    accessPanel() { return createElement('aside', null, this.#name); }
    validateSource(s: Source) { return s.id === this.#name; }
    async load(): Promise<Snapshot> { return {...data(100000), target:this.#name}; }
    validateSnapshot(snapshot: Snapshot) { return snapshot.target === this.#name; }
  }
  const {engine} = setup();
  const view = new View();
  const reg = engine.register(view)!;
  view.sourceKinds.length = 0;
  view.validateSource = () => false;
  view.validateSnapshot = () => false;
  view.load = async () => data(100000);
  view.actions.change.fields.length = 0;
  view.actions.change.submit = async () => ({status:'rejected'});
  view.actions.change.recover = async () => ({status:'rejected'});
  const inst = engine.acquire(reg, source('original'))!;
  assert.ok(inst);
  await loaded(inst);
  assert.equal(inst.snapshot?.target, 'original');
  engine.host = {openSidebar:()=>true, closeSidebar:()=>{}};
  engine.expand(inst, 'sidebar');
  const html = renderToStaticMarkup(createElement(Sidebar, {engine, sessionId:'session-a'}));
  assert.match(html, /<aside>original<\/aside>.*<span>original<\/span>/s);
  const pending = edit(inst);
  assert.deepEqual(pending.lines, ['B']);
  await inst.confirm(pending);
  await inst.refresh();
  await inst.recover();
  assert.deepEqual(signals, ['B:why:test-key', 'B:test-key']);
  assert.equal(inst.status, 'success');
});

test('an adapter class cannot lose its configuration veto or be replaced after registration', async () => {
  class Renderer {
    id = 'custom';
    version = '1.0' as const;
    #allowed = 'accepted';
    validateConfiguration(config: {view:string}) { return config.view === this.#allowed; }
    component() { return createElement('div', null, this.#allowed); }
  }
  const {engine, def} = setup();
  const renderer = new Renderer();
  assert.ok(engine.registerRenderer(renderer));
  renderer.validateConfiguration = () => true;
  const register = (view: string) => engine.register({...def, viewId:view, renderer:{id:'custom',version:'1.0'},
    configuration:{schemaVersion:'1.0', view, renderer:'custom', source:'reference', fields:[], actions:[]}});
  assert.equal(register('denied'), null);
  const reg = register('accepted')!;
  const inst = engine.acquire(reg, source())!;
  await loaded(inst);
  engine.host = {openSidebar:()=>true, closeSidebar:()=>{}};
  engine.expand(inst, 'sidebar');
  assert.match(renderToStaticMarkup(createElement(Sidebar, {engine, sessionId:'session-a'})), /<div>accepted<\/div>/);
});

test('optional fields named after Object methods are absent until explicitly edited', async () => {
  const s = setup();
  s.def.actions!.change.fields.push('toString', 'hasOwnProperty');
  s.def.configuration = {schemaVersion:'1.0', renderer:'native', view:'detail', source:'reference',
    fields:[{component:'Input', field:'toString'}, {component:'Textarea', field:'hasOwnProperty'}],
    actions:[{action:'change', label:'Change'}]};
  const {inst} = initialize(s);
  await loaded(inst);
  const empty = edit(inst);
  assert.deepEqual(empty.confirmation.fields, {name:'B', reason:'why'});
  inst.setField('toString', 'explicit');
  await inst.confirm(edit(inst));
  assert.deepEqual(s.request?.fields, {name:'B', reason:'why', toString:'explicit'});
});

test('instances isolate sources and positions retain state without repeated loads',async()=>{
  const s=setup();const {reg,inst}=initialize(s);const other=s.engine.acquire(reg,source('two'))!;await loaded(inst,other);
  inst.setState({page:3,filter:'x'});const pending=edit(inst);
  s.engine.host={openSidebar:()=>true,closeSidebar:()=>{}};
  assert.equal(s.engine.expand(inst,'sidebar'),true);assert.equal(inst.position,'sidebar');
  assert.equal(s.engine.expand(inst,'fullscreen'),true);assert.equal(inst.position,'fullscreen');
  s.engine.back(inst);assert.equal(inst.position,'sidebar');assert.equal(inst.pending,pending);
  s.engine.expand(other,'sidebar');assert.equal(inst.position,'inline');assert.equal(inst.pending,null);assert.equal(other.position,'sidebar');
  assert.deepEqual(inst.state,{page:3,filter:'x'});assert.deepEqual(other.state,{});assert.equal(s.loads,2);
  s.engine.back(other);assert.equal(other.position,'inline');s.engine.expand(inst,'fullscreen');s.engine.back(inst);assert.equal(inst.position,'inline');
  s.engine.host={openSidebar:()=>false,closeSidebar:()=>{}};assert.equal(s.engine.expand(inst,'sidebar'),false);assert.equal(inst.position,'inline');
});

test('a successful host preview releases fullscreen without reloading, restoring focus or reopening the sidebar', async () => {
  const s = setup(); const {inst} = initialize(s); await loaded(inst);
  const state = {query:'尺寸', page:2, selected:130};
  inst.setState(state);
  const snapshot = inst.snapshot;
  let openings = 0, focus = 0;
  inst.attachInline(Symbol(), () => { focus++; });
  s.engine.host = {openSidebar:() => { openings++; return true; }, closeSidebar:() => {}};
  s.engine.expand(inst, 'sidebar');
  s.engine.expand(inst, 'fullscreen');
  const handoff = s.engine.bindHostHandoff(inst, () => inst.active);
  assert.equal(await handoff(() => false), false);
  await assert.rejects(handoff(async () => { throw Error('resource unavailable'); }), /resource unavailable/);
  assert.equal(inst.position, 'fullscreen');
  const opened = handoff(() => true);
  assert.equal(s.engine.expanded, null);
  assert.equal(await opened, true);
  assert.equal(inst.position, 'inline');
  assert.equal(openings, 1);
  assert.equal(focus, 0);
  assert.deepEqual(inst.state, state);
  assert.equal(inst.snapshot, snapshot);
  assert.equal(s.loads, 1);
});

test('opening a child tab during a host handoff still uncovers the new tab',async()=>{
  const s = setup(); const {inst} = initialize(s); await loaded(inst);
  s.engine.expand(inst,'fullscreen');
  const handoff = s.engine.bindHostHandoff(inst,()=>inst.active && inst.position==='fullscreen');
  const opened = await handoff(()=>{
    s.engine.setSession('session-a',new Set(['child']));
    return true;
  });
  assert.equal(opened,true);
  assert.equal(inst.position,'inline');
  assert.equal(s.engine.expanded,null);
  assert.equal(inst.snapshot?.data.current,'A');
});

test('a stale host preview cannot open over a new view or collapse its replacement', async () => {
  const s = setup(); const {reg, inst} = initialize(s);
  const other = s.engine.acquire(reg, source('two'))!; await loaded(inst,other);
  const bind = () => s.engine.bindHostHandoff(inst, () => inst.active && inst.position === 'fullscreen');
  s.engine.expand(inst, 'fullscreen');
  const old = bind();
  s.engine.expand(other, 'fullscreen');
  s.engine.expand(inst, 'fullscreen');
  assert.equal(await old(() => assert.fail('stale file opened')), false);
  const pending = bind()(async () => true);
  s.engine.expand(other, 'fullscreen');
  s.engine.expand(inst, 'fullscreen');
  await pending;
  assert.equal(s.engine.expanded, inst);
  assert.equal(inst.position, 'fullscreen');
});

test('filter refresh and subsequent access loss update only the bound card', async () => {
  const s = setup();
  s.def.load = async ({state}) => {
    if (state.abnormal === false) throw Error('access revoked');
    return data(100000, state.abnormal ? 2 : 1);
  };
  const {reg, inst} = initialize(s);
  const other = s.engine.acquire(reg, source('two'))!;
  await loaded(inst,other);
  const globalRevision = s.engine.getRevision(), otherRevision = other.getRevision();
  const updates: string[] = [];
  const unsubscribe = inst.subscribe(() => updates.push(`${inst.status}:${inst.snapshot?.version}`));
  inst.setState({abnormal:true});
  await inst.refresh();
  assert.ok(updates.includes('loading:1'));
  assert.equal(updates.at(-1), 'ready:2');
  inst.setState({abnormal:false});
  await inst.refresh();
  unsubscribe();
  assert.equal(updates.at(-1), 'error:undefined');
  assert.deepEqual(inst.state, {});
  assert.equal(other.snapshot?.version, 1);
  assert.equal(other.getRevision(), otherRevision);
  assert.equal(s.engine.getRevision(), globalRevision);
});

test('frozen confirmation, edit invalidation, version invalidation, and duplicate submit',async()=>{
  const s=setup();const {inst}=initialize(s);await loaded(inst);
  const first=edit(inst);inst.setField('reason','new');await inst.confirm(first);assert.equal(s.submissions,0);
  const second=edit(inst,'new');s.updateVersion();await inst.refresh();await inst.confirm(second);assert.equal(s.submissions,0);
  inst.setField('forbidden','ignored');assert.equal(inst.draft.forbidden,undefined);
  const final=edit(inst,'final');assert.equal(Object.isFrozen(final.confirmation.fields),true);assert.equal(final.confirmation.version,2);
  await Promise.all([inst.confirm(final),inst.confirm(final)]);assert.equal(s.submissions,1);assert.equal(s.request?.fields.reason,'final');assert.equal(s.request?.idempotencyKey,'test-key');assert.equal(inst.snapshot?.version,3);assert.equal(s.storage.length,0);
});

test('uncertain result persists only receipt key and scope; new engine only queries original receipt',async()=>{
  const s=setup();const {inst}=initialize(s);await loaded(inst);s.result={status:'unknown'};await inst.confirm(edit(inst,'private draft'));
  assert.equal(inst.status,'unknown');assert.equal(inst.snapshot,null);assert.equal(s.submissions,1);assert.equal(s.storage.length,1);
  const value=s.storage.getItem(s.storage.key(0)!)!;assert.ok(!value.includes('private draft'));assert.ok(!value.includes('target'));assert.ok(value.includes('test-key'));
  s.engine.dispose();assert.equal(s.storage.length,1);assert.equal(inst.active,false);
  const restored=setup(s.storage);const restoredInst=initialize(restored).inst;await loaded(restoredInst);assert.equal(restoredInst.status,'unknown');
  restoredInst.requestAction('change');assert.equal(restoredInst.pending,null);
  await restoredInst.recover();assert.equal(restored.recovered,1);assert.equal(restored.submissions,0);assert.equal(s.storage.length,0);
});

test('denied receipt lookup clears protected data, not the original key, even after remount', async () => {
  const s = setup(new MemoryStorage(), () => 'original-key');
  const keys: string[] = [];
  s.result = {status:'unknown'};
  s.def.actions!.change.recover = async ref => {
    keys.push(ref.idempotencyKey);
    return {status:'unauthorized', message:'private failure'};
  };
  const {inst} = initialize(s);
  await loaded(inst);
  await inst.confirm(edit(inst));
  const name = s.storage.key(0)!;
  const stored = s.storage.getItem(name);
  await inst.refresh();
  inst.setState({filter:'private'});
  await inst.recover();
  assert.equal(inst.status, 'unauthorized');
  assert.equal(inst.snapshot, null);
  assert.deepEqual(inst.state, {});
  assert.deepEqual(inst.draft, {});
  assert.equal(inst.pending, null);
  assert.doesNotMatch(inst.message, /private/);
  assert.equal(s.storage.getItem(name), stored);
  await inst.recover();
  assert.deepEqual(keys, ['original-key']);
  s.engine.dispose();
  const restored = setup(s.storage);
  restored.def.actions!.change.recover = async ref => { keys.push(ref.idempotencyKey); return {status:'success'}; };
  const card = initialize(restored).inst;
  await loaded(card);
  assert.equal(card.status, 'unknown');
  assert.equal(card.writable, false);
  card.setField('name', 'B');
  card.requestAction('change');
  assert.equal(card.pending, null);
  await card.recover();
  assert.deepEqual(keys, ['original-key', 'original-key']);
  assert.equal(s.submissions + restored.submissions, 1);
  assert.equal(card.writable, true);
  assert.equal(s.storage.length, 0);
});

test('a different business login cannot look up a pending operation after authorization loss', async () => {
  const s = setup();
  let sessionId = 'original';
  s.def.load = async () => ({...data(100000), identity:{accountId:'u', customerId:'c', sessionId}});
  s.result = {status:'unknown'};
  const {reg, inst} = initialize(s);
  await loaded(inst);
  await inst.confirm(edit(inst));
  s.engine.invalidate(reg, true);
  sessionId = 'replacement';
  await inst.refresh();
  await inst.recover();
  assert.equal(s.recovered, 0);
  assert.equal(inst.hasUncertainOperation, false);
  assert.equal(inst.status, 'ready');
});

test('a definitive authorization refusal on submit does not create an unresolved write', async () => {
  const s = setup();
  s.result = {status:'unauthorized'};
  const {inst} = initialize(s);
  await loaded(inst);
  await inst.confirm(edit(inst));
  assert.equal(inst.status, 'unauthorized');
  assert.equal(inst.snapshot, null);
  assert.equal(s.storage.length, 0);
  await inst.refresh();
  assert.equal(inst.writable, true);
  assert.equal(inst.hasUncertainOperation, false);
});

test('replacing the same occurrence isolates late submits and lookups without losing the original receipt', async () => {
  for (const field of ['workspaceId', 'agentId', 'workbenchId', 'customerId', 'accountId']) for (const lookup of [false, true]) {
    const s = setup();
    const delayed = Promise.withResolvers<ActionResult>();
    const keys: string[] = [];
    let signal: AbortSignal | undefined;
    s.def.load = async ({source:{context}}) => ({...data(100000), identity:{accountId:context.accountId ?? 'u', customerId:context.customerId ?? 'c'}});
    if (lookup) {
      s.result = {status:'unknown'};
    } else {
      s.def.actions!.change.submit = (c, abort) => { keys.push(c.idempotencyKey); signal = abort; return delayed.promise; };
    }
    s.def.actions!.change.recover = async (ref, abort) => {
      keys.push(ref.idempotencyKey);
      if (lookup && !signal) { signal = abort; return delayed.promise; }
      return {status:'success'};
    };
    const {reg, inst} = initialize(s);
    await loaded(inst);
    if (lookup) { await inst.confirm(edit(inst)); await inst.refresh(); }
    const running = lookup ? inst.recover() : inst.confirm(edit(inst));
    const other = s.engine.acquire(reg, {...source(), context:{sessionId:'session-a', [field]:'different'}})!;
    await loaded(other);
    assert.ok(signal?.aborted);
    assert.equal(inst.active, false);
    assert.equal(inst.snapshot, null);
    assert.equal(other.writable, true);
    assert.equal(s.storage.length, 1);
    const original = s.engine.acquire(reg, source())!;
    await loaded(original);
    delayed.resolve({status:'success'});
    await running;
    assert.equal(original.status, 'unknown');
    assert.equal(original.writable, false);
    assert.equal(s.storage.length, 1);
    await original.recover();
    assert.deepEqual(keys, ['test-key', 'test-key']);
    assert.equal(original.status, 'success');
    assert.equal(s.storage.length, 0);
  }
});

test('explicit logout revokes unresolved writes in both mounted and inactive contexts', async () => {
  const s = setup();
  s.result = {status:'unknown'};
  const {reg, inst} = initialize(s);
  await loaded(inst);
  await inst.confirm(edit(inst));
  const other = s.engine.acquire(reg, {...source(), context:{sessionId:'session-a', agentId:'other'}})!;
  await loaded(other);
  await other.confirm(edit(other));
  assert.equal(s.storage.length, 2);
  s.engine.invalidate(reg);
  assert.equal(s.storage.length, 0);
  assert.equal(other.status, 'unauthorized');
  assert.equal(other.hasUncertainOperation, false);
  const original = s.engine.acquire(reg, source())!;
  await loaded(original);
  await original.recover();
  assert.equal(s.recovered, 0);
  assert.equal(original.writable, true);
});

for (const timing of ['confirm','background','foreground']) test(`an older login cannot erase another login’s new pending write: ${timing}`, async () => {
  const old = setup();
  const delayed = Promise.withResolvers<Snapshot>();
  let initial = true;
  old.def.load = async () => {
    if (!initial) return delayed.promise;
    initial = false;
    return data(100000);
  };
  const {inst} = initialize(old);
  await loaded(inst);
  const pending = edit(inst);
  const refresh = timing === 'confirm' ? undefined : inst.refresh(timing === 'background');
  const current = setup(old.storage, () => 'new-login');
  current.def.load = async () => ({ ...data(100000), identity:{accountId:'u',customerId:'c',sessionId:'current'} });
  current.result = {status:'unknown'};
  const other = initialize(current).inst;
  await loaded(other);
  await other.confirm(edit(other));
  const key = old.storage.key(0)!;
  const stored = old.storage.getItem(key);
  delayed.resolve(data(100000));
  await refresh;
  await inst.confirm(pending);
  assert.equal(old.submissions,0);
  assert.equal(inst.pending,null);
  if (timing === 'foreground') {
    assert.deepEqual(inst.snapshot?.allowedActions, []);
    inst.requestAction('change');
    assert.equal(inst.pending,null);
  }
  assert.equal(inst.writable,false);
  assert.equal(old.storage.getItem(key),stored);
  await other.refresh();
  assert.equal(other.hasUncertainOperation,true);
});

test('a view with actions admits data-only snapshots only for read-only sources', async () => {
  const s = setup();
  let response: Snapshot = {data:{current:'只读明细'}};
  s.def.load = async () => response;
  const {reg,inst} = initialize(s);
  const implicit = source('implicit');
  delete implicit.writable;
  const cards = [implicit, {...source('explicit'),writable:false}].map(raw => s.engine.acquire(reg,raw)!);
  await loaded(inst,...cards);
  assert.equal(inst.status,'error');
  assert.equal(inst.snapshot,null);
  for (const card of cards) {
    assert.equal(card.status,'ready');
    assert.equal(card.snapshot?.data.current,'只读明细');
    card.setField('reason','unexpected');
    card.requestAction('change');
    await card.recover();
    assert.equal(card.pending,null);
    assert.deepEqual(card.draft,{});
    assert.equal(card.writable,false);
  }
  assert.equal(s.recovered,0);
  const bound = s.engine.acquire(reg,{...implicit,context:{...implicit.context,accountId:'expected'}})!;
  await loaded(bound);
  for (const invalid of [{expiresAt:100000},{identity:{accountId:'other',customerId:'c'}},{allowedActions:['unknown']}]) {
    response = {data:{current:'不可见'},...invalid};
    await bound.refresh();
    assert.equal(bound.snapshot,null);
    assert.equal(bound.status,'error');
  }
});

test('closing a split child revokes its view but not the parent or another child', async () => {
  const s = setup();
  const {reg,inst} = initialize(s);
  await loaded(inst);
  const pending = edit(inst);
  const {engine} = s;
  engine.setSession('session-a',new Set(['child','other']));
  const child = source('one','child');
  assert.equal(engine.acquire(reg,child),null);
  const card = engine.acquire(reg,{...child,writable:false})!;
  const sibling = engine.acquire(reg,{...source('one','other'),writable:false})!;
  await loaded(card,sibling);
  card.setState({filter:'A'});
  sibling.setState({filter:'B'});
  card.requestAction('change');
  assert.equal(card.pending,null);
  assert.equal(engine.expand(card,'sidebar'),false);
  assert.equal(engine.expand(card,'fullscreen'),true);
  assert.deepEqual(card.state,{filter:'A'});
  assert.deepEqual(inst.state,{});
  engine.setSession('session-a',new Set(['other']));
  assert.equal(engine.expanded,null);
  assert.equal(card.snapshot,null);
  assert.equal(engine.acquire(reg,{...child,writable:false}),null);
  assert.deepEqual(sibling.state,{filter:'B'});
  assert.equal(inst.pending,pending);
  engine.setSession('other');
  assert.equal(sibling.active,false);
  assert.equal(sibling.snapshot,null);
  await inst.confirm(pending);
  assert.equal(s.submissions,0);
});

test('an authorized read-only source does not require receipt storage', async () => {
  const s = setup();
  s.storage.getItem = () => { throw Error('offline'); };
  const reg = s.engine.register(s.def)!;
  const card = s.engine.acquire(reg,{...source(),writable:false})!;
  await loaded(card);
  assert.equal(card.snapshot?.data.current,'A');
  assert.equal(card.writable,false);
  await card.recover();
  assert.equal(s.recovered,0);
});

test('unreadable storage never permits overwriting an unresolved write, including after confirmation opens', async () => {
  class Storage extends MemoryStorage {
    unreadable?: string;
    getItem(key: string) {
      if (key === this.unreadable) throw Error('private storage error');
      return super.getItem(key);
    }
  }
  for (const failure of ['legacy', 'bound', 'confirm', 'concurrent']) {
    const storage = new Storage();
    const s = setup(storage, () => 'new-key');
    const keys: string[] = [];
    s.def.actions!.change.recover = async ref => { keys.push(ref.idempotencyKey); return {status:'success'}; };
    const {inst} = initialize(s);
    await loaded(inst);
    const pending = edit(inst);
    const previous = setup(storage);
    previous.result = {status:'unknown'};
    const other = initialize(previous).inst;
    await loaded(other);
    await other.confirm(edit(other));
    previous.engine.dispose();
    const key = storage.key(0)!;
    const receipt = storage.getItem(key);
    if (failure !== 'concurrent') storage.unreadable = failure === 'legacy' ? 'business-ui.pending.v1:' + inst.key : key;
    if (failure === 'legacy' || failure === 'bound') {
      await inst.refresh(true);
      assert.equal(inst.writable, false);
      assert.equal(inst.pending, null);
    }
    await inst.confirm(pending);
    assert.equal(inst.writable, false);
    assert.equal(inst.pending, null);
    assert.equal(s.submissions, 0);
    assert.doesNotMatch(inst.message, /private/);
    storage.unreadable = undefined;
    assert.equal(storage.getItem(key), receipt);
    await inst.refresh();
    assert.equal(inst.status, 'unknown');
    await inst.recover();
    assert.deepEqual(keys, ['test-key']);
    assert.equal(storage.length, 0);
    assert.equal(inst.writable, true);
  }
});

test('reused source coordinates isolate receipts across targets, not versions', async () => {
  const first = setup();
  first.def.load = async () => ({ ...data(100000), target: 'private-order-A' });
  first.result = { status: 'unknown' };
  const { inst } = initialize(first);
  await loaded(inst);
  await inst.confirm(edit(inst));
  first.engine.dispose();
  const key = first.storage.key(0)!;
  assert.doesNotMatch(key + first.storage.getItem(key), /private-order-A/);

  const second = setup(first.storage);
  let target = 'private-order-B';
  second.def.load = async () => ({ ...data(100000, 2), target });
  const restored = initialize(second).inst;
  await loaded(restored);
  await restored.recover();
  assert.equal(second.recovered, 0);
  assert.equal(restored.writable, true);
  await restored.confirm(edit(restored));
  assert.equal(second.submissions, 1);
  assert.equal(first.storage.length, 1);
  target = 'private-order-A';
  await restored.refresh();
  assert.equal(restored.status, 'unknown');
  await restored.recover();
  assert.equal(second.recovered, 1);
  assert.equal(first.storage.length, 0);
});

test('a receipt predating target binding can neither be replayed nor looked up on a guessed target', async () => {
  const s = setup();
  const {inst} = initialize(s);
  s.storage.setItem('business-ui.pending.v1:' + inst.key, JSON.stringify({ identity: data(100000).identity, actionId: 'change', idempotencyKey: 'old' }));
  await loaded(inst);
  assert.equal(inst.writable, false);
  assert.match(inst.message, /业务系统核对/);
  await inst.recover();
  assert.equal(s.recovered, 0);
  assert.equal(s.storage.length, 1);
});

test('a pending confirmation waits for background validation and is retired on version change', async () => {
  const s = setup();
  const same = Promise.withResolvers<Snapshot>();
  const changed = Promise.withResolvers<Snapshot>();
  const responses = [Promise.resolve(data(100000)), same.promise, changed.promise];
  s.def.load = () => responses.shift()!;
  const {inst} = initialize(s);
  await loaded(inst);
  const pending = edit(inst);
  s.advance(45000); s.engine.tick();
  assert.equal(inst.refreshing, true);
  await inst.confirm(pending);
  assert.equal(s.submissions, 0);
  same.resolve(data(145000)); await loaded(inst);
  assert.equal(inst.pending, pending);
  s.advance(45000); s.engine.tick();
  changed.resolve(data(190000, 2)); await loaded(inst);
  assert.equal(inst.pending, null);
  assert.match(inst.message, /重新核对/);
  await inst.confirm(pending);
  assert.equal(s.submissions, 0);
  s.result = {status:'unknown'};
  await inst.confirm(edit(inst));
  assert.equal(s.request?.version, 2);
});

test('invalidation, context switch, and expiry clear data and ignore late requests',async()=>{
  const s=setup();let resolve!: (value:Snapshot)=>void;
  s.def.load=()=>new Promise(r=>{resolve=r;});
  const {reg,inst}=initialize(s);s.engine.invalidate(reg);resolve(data(100000));await next();assert.equal(inst.snapshot,null);assert.equal(inst.status,'unauthorized');
  const load=inst.refresh();resolve(data(100000));await load;edit(inst);s.advance(61000);s.engine.tick();assert.equal(inst.snapshot,null);assert.equal(inst.pending,null);assert.deepEqual(inst.draft,{});
  s.engine.setSession('session-b');resolve(data(161000));await next();assert.equal(inst.active,false);assert.equal(inst.snapshot,null);assert.equal(reg.instances.size,0);
});

test('resume hides details and blocks an earlier confirmation until freshly authorized', async () => {
  const s = setup();
  const {inst} = initialize(s);
  await loaded(inst);
  const pending = edit(inst);
  s.engine.revalidate();
  assert.ok(inst.revalidating);
  assert.equal(inst.writable, false);
  assert.equal(inst.pending, null);
  await inst.confirm(pending);
  await next();
  assert.equal(s.submissions, 0);
  assert.equal(inst.revalidating, false);
  assert.equal(inst.draft.reason, 'why');
  assert.equal(s.loads, 2);
});

test('temporary loss of access and session navigation preserve only the original operation key', async () => {
  const s = setup();
  const {reg, inst} = initialize(s);
  await loaded(inst);
  s.result = {status:'unknown'};
  await inst.confirm(edit(inst));
  s.engine.invalidate(reg, true);
  assert.equal(inst.snapshot, null);
  assert.equal(s.storage.length, 1);
  s.engine.setSession('session-b');
  s.engine.setSession('session-a');
  const restored = s.engine.acquire(reg, source())!;
  await loaded(restored);
  assert.equal(restored.status, 'unknown');
  assert.equal(restored.writable, false);
  await restored.recover();
  assert.equal(s.submissions, 1);
  assert.equal(s.recovered, 1);
  assert.equal(s.storage.length, 0);
});

test('duplicate mounts hand off editing and focus without resurrecting a released source', async () => {
  const s = setup();
  const {reg, inst} = initialize(s);
  await loaded(inst);
  const owner = Symbol(), another = Symbol();
  let focused = '';
  const detach = inst.attachInline(owner, () => { focused = 'owner'; });
  inst.attachInline(another, () => { focused = 'next'; });
  edit(inst);
  assert.equal(inst.inlineOwner, owner);
  detach();
  inst.restoreFocus?.();
  assert.equal(inst.inlineOwner, another);
  assert.equal(focused, 'next');
  assert.equal(inst.draft.reason, 'why');
  const confirmation = inst.pending!;
  s.engine.expand(inst,'fullscreen');
  s.engine.release(reg, source());
  await inst.confirm(confirmation);
  assert.equal(s.submissions,0);
  assert.equal(reg.instances.size,0);
  assert.equal(s.engine.expanded,null);
  assert.equal(s.loads,1);
});

test('offscreen instances expire without polling and access failure clears view state', async () => {
  const s = setup();
  let denied = false;
  s.def.load = async () => { if (denied) throw Error('no access'); return data(100000); };
  const {inst} = initialize(s);
  await loaded(inst);
  inst.setState({query:'sensitive'});
  denied = true;
  await inst.refresh();
  assert.deepEqual(inst.state,{});
  const t = setup();
  const offscreen = initialize(t).inst;
  await loaded(offscreen);
  offscreen.setState({query:'sensitive'});
  offscreen.inViewport = false;
  t.advance(46000); t.engine.tick();
  t.advance(15000); t.engine.tick();
  assert.equal(t.loads,1);
  assert.equal(offscreen.snapshot,null);
  assert.deepEqual(offscreen.state,{});
});

test('latest request wins and refresh reads synchronous state',async()=>{
  const s=setup();const callbacks:{resolve:(s:Snapshot)=>void;signal:AbortSignal;page:unknown}[]=[];
  s.def.load=({signal,state})=>new Promise(resolve=>callbacks.push({resolve,signal,page:state.page}));
  const {inst}=initialize(s);inst.setState({page:2});const refresh=inst.refresh();assert.equal(callbacks[0].signal.aborted,true);assert.equal(callbacks[1].page,2);
  callbacks[1].resolve(data(100000,2));await refresh;callbacks[0].resolve(data(100000,1));await next();assert.equal(inst.snapshot?.version,2);
});

test('strict low-code binding, required and option validation, adapter removal and replacement',async()=>{
  const s=setup();const stop=s.engine.registerRenderer({id:'openui',version:'1.0',component:()=>null})!;
  const def:ViewDefinition={...s.def,renderer:{id:'openui',version:'1.0'},component:undefined,readablePaths:['current','choices'],configuration:{schemaVersion:'1.0',renderer:'openui',view:'detail',source:'reference',fields:[{component:'Text',bind:'current'},{component:'Select',field:'name',options:'choices',required:true},{component:'Textarea',field:'reason',required:true}],actions:[{action:'change',label:'Change'}]}};
  assert.equal(validateConfiguration(def),true);
  assert.equal(validateConfiguration({...def,configuration:{...def.configuration!,fields:[{component:'Text',bind:'__proto__'}]}}),false);
  assert.equal(validateConfiguration({...def,configuration:{...def.configuration!,actions:[{action:'missing',label:'X'}]}}),false);
  assert.equal(validateConfiguration({...def,configuration:{...def.configuration!,actions:[{action:'change',label:'  '}]}}),false);
  assert.equal(validateConfiguration({...def,configuration:{...def.configuration!,fields:[{component:'Input',field:'reason',label:''}]}}),false);
  assert.equal(validateConfiguration({...def,configuration:{...def.configuration!,fields:[{component:'Text',bind:'secret'}]}}),false);
  assert.equal(validateConfiguration({...def,configuration:{...def.configuration!,fields:[{component:'Script'} as never]}}),false);
  assert.equal(validateConfiguration({...def,configuration:{...def.configuration!,url:'https://invalid'} as never}),false);
  const reg=s.engine.register(def)!;assert.ok(reg);const inst=s.engine.acquire(reg,source())!;await loaded(inst);inst.setField('name','B');inst.requestAction('change');assert.equal(inst.pending,null);edit(inst);stop();assert.equal(inst.active,false);assert.equal(inst.pending,null);assert.equal(s.engine.register(def),null);
  const replacement=s.engine.register(s.def);assert.ok(replacement);assert.ok(s.engine.acquire(replacement,source()));
});

test('identity changes invalidate confirmation and no credentials or sensitive return messages enter control status',async()=>{
  const s=setup();let ident='u';s.def.load=async()=>({...data(100000),identity:{accountId:ident,customerId:'c'}});const{inst}=initialize(s);await loaded(inst);const p=edit(inst);ident='new';await inst.refresh();await inst.confirm(p);assert.equal(s.submissions,0);assert.deepEqual(inst.draft,{});
});

test('submit and recovery outcomes follow the original target and business login, across version changes only', async () => {
  const original = {accountId:'u', customerId:'c', sessionId:'login-1'};
  const changes = [
    {target:'other'},
    {identity:{...original, accountId:'other'}},
    {identity:{...original, customerId:'other'}},
    {identity:{...original, sessionId:'login-2'}},
  ];
  for (const recovery of [false, true]) for (const status of ['success', 'conflict', 'rejected'] as const) {
    for (const change of [null, ...changes]) {
      const s = setup();
      let snapshot = {...data(100000), identity:original};
      s.def.load = async () => snapshot;
      s.result = {status: recovery ? 'unknown' : status};
      s.def.actions!.change.recover = async () => ({status});
      const {inst} = initialize(s);
      await loaded(inst);
      if (recovery) {
        await inst.confirm(edit(inst));
        await inst.refresh();
      }
      const displayed: string[] = [];
      const stop = inst.subscribe(() => {
        if (inst.snapshot?.version === 2) displayed.push(inst.status);
      });
      snapshot = {...snapshot, version:2, ...change};
      if (recovery) await inst.recover();
      else await inst.confirm(edit(inst));
      stop();
      assert.equal(inst.snapshot?.version, 2);
      assert.equal(inst.status, change ? 'ready' : status);
      assert.deepEqual(displayed, [inst.status]);
      assert.equal(!!inst.message, !change);
      assert.equal(s.submissions, 1);
      assert.equal(s.storage.length, 0);
      if (change || status === 'success') assert.deepEqual(inst.draft, {});
      else if (!recovery) assert.equal(inst.draft.reason, 'why');
    }
  }
});

test('failed read after a definitive receipt preserves a public result even with an access panel', async () => {
  for (const recovery of [false, true]) for (const status of ['success', 'rejected', 'conflict'] as const) {
    const s = setup();
    let fail = false;
    s.def.load = async () => { if (fail) throw Error('private load failure'); return data(100000); };
    s.result = {status:recovery ? 'unknown' : status, message:'private result'};
    s.def.actions!.change.recover = async () => ({status, message:'private result'});
    s.def.accessPanel = ({authorized}) => createElement('aside', null, authorized ? '已授权' : '重新授权');
    const {inst} = initialize(s);
    await loaded(inst);
    if (recovery) {
      await inst.confirm(edit(inst));
      await inst.refresh();
    }
    inst.setState({query:'private'});
    fail = true;
    if (recovery) await inst.recover();
    else await inst.confirm(edit(inst));
    assert.equal(inst.status, 'error');
    assert.equal(inst.snapshot, null);
    assert.equal(inst.writable, false);
    assert.deepEqual(inst.state, {});
    assert.deepEqual(inst.draft, {});
    assert.equal(s.storage.length, 0);
    assert.equal(s.submissions, 1);
    s.engine.host = {openSidebar:()=>true, closeSidebar:()=>{}};
    s.engine.expand(inst, 'sidebar');
    const html = renderToStaticMarkup(createElement(Sidebar, {engine:s.engine, sessionId:'session-a'}));
    assert.match(html, {success:/操作已成功/, rejected:/操作被拒绝/, conflict:/业务版本已变化/}[status]);
    assert.match(html, /最新数据加载失败，请重新查询。.*重新授权/);
    assert.doesNotMatch(html, /private|核对原操作结果|当前业务账号/);
    const previous = inst.message;
    await inst.refresh();
    assert.equal(inst.message, previous);
    assert.equal(inst.failedAfterAction, true);
    assert.equal(inst.snapshot, null);
    fail = false;
    await inst.refresh();
    assert.equal(inst.message, '');
    assert.equal(inst.failedAfterAction, false);
    assert.equal(s.submissions, 1);
  }
});

test('replacement reads, rebinding and invalidation cannot revive an old result', async () => {
  for (const replacement of ['same', 'target', 'source', 'invalidate', 'session']) {
    const s = setup();
    const delayed = Promise.withResolvers<Snapshot>();
    const started = Promise.withResolvers<void>();
    let loads = 0;
    s.def.load = async () => {
      if (++loads === 2) { started.resolve(); return delayed.promise; }
      return {...data(100000, loads), target:loads === 3 && replacement === 'target' ? 'other' : 'object'};
    };
    const {inst, reg} = initialize(s);
    await loaded(inst);
    const submit = inst.confirm(edit(inst));
    await started.promise;
    assert.equal(inst.writable, false);
    if (replacement === 'invalidate') s.engine.invalidate(reg);
    else if (replacement === 'session') s.engine.setSession('another');
    else if (replacement === 'source') {
      s.engine.acquire(reg, {...source(), reference:{id:'other'}});
      await loaded(inst);
    } else await inst.refresh();
    delayed.resolve(data(100000, 2));
    await submit;
    if (replacement === 'session' || replacement === 'invalidate') {
      assert.equal(inst.snapshot, null);
      assert.equal(inst.writable, false);
    } else {
      assert.equal(inst.snapshot?.version, 3);
      assert.equal(inst.status, replacement === 'same' ? 'success' : 'ready');
      assert.equal(!!inst.message, replacement === 'same');
    }
    assert.equal(s.submissions, 1);
  }
});

test('expiry during the post-action read hides old data but keeps the confirmed result', async () => {
  const s = setup();
  const delayed = Promise.withResolvers<Snapshot>();
  const started = Promise.withResolvers<void>();
  s.def.load = async () => {
    if (!s.submissions) return {...data(100000), expiresAt:101000};
    started.resolve();
    return delayed.promise;
  };
  const {inst} = initialize(s);
  await loaded(inst);
  const submitting = inst.confirm(edit(inst));
  await started.promise;
  s.advance(1100);
  s.engine.tick();
  assert.equal(inst.snapshot, null);
  assert.equal(inst.status, 'loading');
  assert.equal(inst.writable, false);
  delayed.reject(Error('unavailable'));
  await submitting;
  assert.equal(inst.status, 'error');
  assert.match(inst.message, /操作已成功，最新数据加载失败/);
  assert.equal(s.submissions, 1);
});

test('manual-load cards clear the previous message on rebinding, even before the next load', async () => {
  const s = setup();
  s.def.autoLoad = false;
  const {inst, reg} = initialize(s);
  await inst.refresh();
  await inst.confirm(edit(inst));
  assert.equal(inst.status, 'success');
  s.engine.acquire(reg, {...source(), reference:{id:'new'}});
  assert.equal(inst.snapshot, null);
  assert.equal(inst.message, '');
  assert.equal(inst.status, 'idle');
});

test('resume after expiry replaces an in-flight receipt read and never shows a result before validation', async () => {
  for (const recovery of [false, true]) for (const status of ['success', 'conflict', 'rejected'] as const) {
    const s = setup();
    const stale = Promise.withResolvers<Snapshot>();
    const fresh = Promise.withResolvers<Snapshot>();
    const started = Promise.withResolvers<AbortSignal>();
    let delay = false;
    s.def.load = async ({signal}) => {
      if (!delay) return {...data(100000), expiresAt:101000};
      if (inst.revalidating) return fresh.promise;
      started.resolve(signal);
      return stale.promise;
    };
    s.result = {status:recovery ? 'unknown' : status};
    s.def.actions!.change.recover = async () => ({status});
    const {inst} = initialize(s);
    await loaded(inst);
    if (recovery) {
      await inst.confirm(edit(inst));
      await inst.refresh();
    }
    delay = true;
    const submitting = recovery ? inst.recover() : inst.confirm(edit(inst));
    const signal = await started.promise;
    assert.equal(inst.status, 'loading');
    assert.equal(inst.message, '');
    inst.inViewport = false;
    s.advance(1100);
    s.engine.tick();
    assert.equal(inst.snapshot, null);
    assert.equal(inst.message, '');
    inst.inViewport = true;
    s.engine.revalidate();
    assert.ok(signal.aborted);
    stale.resolve(data(101100, 2));
    await submitting;
    assert.equal(inst.snapshot, null);
    assert.equal(inst.writable, false);
    assert.equal(inst.message, '');
    fresh.resolve({...data(101100, 3), target:'another', allowedActions:[]});
    await loaded(inst);
    assert.equal(inst.status, 'ready');
    assert.equal(inst.message, '');
    inst.requestAction('change');
    assert.equal(inst.pending, null);
    assert.equal(s.submissions, 1);
  }
});

test('an invalid response for another owner discards the previous receipt even if cloning fails', async () => {
  for (const change of [{target:'another'}, {identity:{accountId:'u', customerId:'c', sessionId:'new'}}]) {
    const s = setup();
    s.def.load = async () => !s.submissions ? data(100000) :
      {...data(100000), ...change, data:{current:'x'.repeat(1000001)}};
    const {inst} = initialize(s);
    await loaded(inst);
    await inst.confirm(edit(inst));
    assert.equal(inst.status, 'error');
    assert.equal(inst.message, '数据不可用，请重新查询。');
    assert.equal(inst.failedAfterAction, false);
    assert.equal(inst.snapshot, null);
  }
});

test('equivalent reordered sources preserve confirmation and post-action results', async () => {
  const s = setup();
  const delayed = Promise.withResolvers<Snapshot>();
  const started = Promise.withResolvers<void>();
  s.def.load = async () => {
    if (!s.submissions) return data(100000);
    started.resolve();
    return delayed.promise;
  };
  const reg = s.engine.register(s.def)!;
  const original = {...source(), reference:{id:'object', tags:['a','b']}};
  const reordered = {reference:{tags:['a','b'], id:'object'}, writable:true, context:original.context, kind:'reference', id:'one'};
  const inst = s.engine.acquire(reg, original)!;
  await loaded(inst);
  const confirmation = edit(inst);
  s.engine.acquire(reg, reordered);
  assert.equal(inst.pending, confirmation);
  const submit = inst.confirm(confirmation);
  await started.promise;
  s.engine.acquire(reg, original);
  delayed.resolve(data(100000, 2));
  await submit;
  assert.equal(inst.status, 'success');
  assert.equal(inst.message, '操作成功。');
  assert.equal(s.submissions, 1);
});

test('resume replaces unfinished login reads even without a prior snapshot or a receipt', async () => {
  const s = setup();
  const stale = Promise.withResolvers<Snapshot>();
  const fresh = Promise.withResolvers<Snapshot>();
  const signals: AbortSignal[] = [];
  s.def.load = ({signal}) => {
    signals.push(signal);
    return [Promise.resolve(data(100000)), stale.promise, fresh.promise][signals.length - 1];
  };
  const {reg, inst} = initialize(s);
  await loaded(inst);
  s.engine.invalidate(reg, true);
  const login = inst.refresh();
  s.engine.revalidate();
  assert.equal(signals.length, 3);
  assert.ok(signals[1].aborted);
  stale.resolve(data(100000));
  await login;
  assert.equal(inst.writable, false);
  assert.equal(inst.snapshot, null);
  fresh.reject(Error('expired'));
  await loaded(inst);
  assert.equal(inst.status, 'error');
  assert.equal(inst.snapshot, null);
  assert.equal(inst.pending, null);
});

test('observing a new login permanently discards a result before asynchronous receipt lookup', async () => {
  const s = setup();
  const observed = Promise.withResolvers<void>();
  let reads = 0;
  s.def.load = async () => {
    if (++reads === 1) return data(100000);
    if (reads === 3) return {...data(100000), identity:{accountId:'u', customerId:'c', sessionId:'new'}};
    throw Error('unavailable');
  };
  s.def.validateSnapshot = snapshot => {
    if (snapshot.identity?.sessionId === 'new') observed.resolve();
    return true;
  };
  const {inst} = initialize(s);
  await loaded(inst);
  await inst.confirm(edit(inst));
  assert.match(inst.message, /操作已成功/);
  const retry = inst.refresh();
  await observed.promise;
  s.engine.revalidate();
  await retry;
  await loaded(inst);
  assert.equal(reads, 4);
  assert.equal(inst.snapshot, null);
  assert.equal(inst.message, '数据不可用，请重新查询。');
  assert.equal(inst.failedAfterAction, false);
});
