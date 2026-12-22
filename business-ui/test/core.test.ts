import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/core';
import type { Confirmation, Snapshot, Source, ViewDefinition, ActionResult } from '../src/contract';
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
function setup(storage = new MemoryStorage()) {
  let clock = 100000;
  let version = 1;
  let loads = 0;
  let submissions = 0;
  let recovered = 0;
  let request: Confirmation | undefined;
  let result: ActionResult = {status:'success'};
  const engine = new Engine(storage, () => clock, ()=>'test-key');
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
  const s = setup(); const {reg,inst} = initialize(s); await next();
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
  const s=setup();const {reg,inst}=initialize(s);await next();
  assert.equal(s.engine.register(s.def),null);
  assert.equal(s.engine.register({...s.def,viewId:'wrong',renderer:{id:'missing',version:'1.0'}}),null);
  assert.equal(s.engine.acquire(reg,source('other','session-b')),null);
  assert.equal(s.engine.acquire(reg,{...source(),kind:'invalid'}),null);
  assert.equal(s.engine.acquire(reg,source()),inst);assert.equal(s.loads,1);
  const readOnly=s.engine.acquire(reg,{...source('readonly'),writable:false})!;await next();
  readOnly.setField('name','B');readOnly.requestAction('change');assert.equal(readOnly.pending,null);assert.deepEqual(readOnly.draft,{});
  s.engine.remove(reg);assert.equal(inst.active,false);assert.equal(s.engine.acquire(reg,source()),null);
  assert.ok(s.engine.register(s.def));
});

test('instances isolate sources and positions retain state without repeated loads',async()=>{
  const s=setup();const {reg,inst}=initialize(s);const other=s.engine.acquire(reg,source('two'))!;await next();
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
  const s = setup(); const {inst} = initialize(s); await next();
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

test('a stale host preview cannot open over a new view or collapse its replacement', async () => {
  const s = setup(); const {reg, inst} = initialize(s);
  const other = s.engine.acquire(reg, source('two'))!; await next();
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
  await next();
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
  const s=setup();const {inst}=initialize(s);await next();
  const first=edit(inst);inst.setField('reason','new');await inst.confirm(first);assert.equal(s.submissions,0);
  const second=edit(inst,'new');s.updateVersion();await inst.refresh();await inst.confirm(second);assert.equal(s.submissions,0);
  inst.setField('forbidden','ignored');assert.equal(inst.draft.forbidden,undefined);
  const final=edit(inst,'final');assert.equal(Object.isFrozen(final.confirmation.fields),true);assert.equal(final.confirmation.version,2);
  await Promise.all([inst.confirm(final),inst.confirm(final)]);assert.equal(s.submissions,1);assert.equal(s.request?.fields.reason,'final');assert.equal(s.request?.idempotencyKey,'test-key');assert.equal(inst.snapshot?.version,3);assert.equal(s.storage.length,0);
});

test('uncertain result persists only receipt key and scope; new engine only queries original receipt',async()=>{
  const s=setup();const {inst}=initialize(s);await next();s.result={status:'unknown'};await inst.confirm(edit(inst,'private draft'));
  assert.equal(inst.status,'unknown');assert.equal(inst.snapshot,null);assert.equal(s.submissions,1);assert.equal(s.storage.length,1);
  const value=s.storage.getItem(s.storage.key(0)!)!;assert.ok(!value.includes('private draft'));assert.ok(!value.includes('target'));assert.ok(value.includes('test-key'));
  s.engine.dispose();assert.equal(s.storage.length,1);assert.equal(inst.active,false);
  const restored=setup(s.storage);const restoredInst=initialize(restored).inst;await next();assert.equal(restoredInst.status,'unknown');
  restoredInst.requestAction('change');assert.equal(restoredInst.pending,null);
  await restoredInst.recover();assert.equal(restored.recovered,1);assert.equal(restored.submissions,0);assert.equal(s.storage.length,0);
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
  await next();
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
  await next();
  s.result = {status:'unknown'};
  await inst.confirm(edit(inst));
  s.engine.invalidate(reg, true);
  assert.equal(inst.snapshot, null);
  assert.equal(s.storage.length, 1);
  s.engine.setSession('session-b');
  s.engine.setSession('session-a');
  const restored = s.engine.acquire(reg, source())!;
  await next();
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
  await next();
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
  await next();
  inst.setState({query:'sensitive'});
  denied = true;
  await inst.refresh();
  assert.deepEqual(inst.state,{});
  const t = setup();
  const offscreen = initialize(t).inst;
  await next();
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
  assert.equal(validateConfiguration({...def,configuration:{...def.configuration!,fields:[{component:'Text',bind:'secret'}]}}),false);
  assert.equal(validateConfiguration({...def,configuration:{...def.configuration!,fields:[{component:'Script'} as never]}}),false);
  assert.equal(validateConfiguration({...def,configuration:{...def.configuration!,url:'https://invalid'} as never}),false);
  const reg=s.engine.register(def)!;assert.ok(reg);const inst=s.engine.acquire(reg,source())!;await next();inst.setField('name','B');inst.requestAction('change');assert.equal(inst.pending,null);edit(inst);stop();assert.equal(inst.active,false);assert.equal(inst.pending,null);assert.equal(s.engine.register(def),null);
  const replacement=s.engine.register(s.def);assert.ok(replacement);assert.ok(s.engine.acquire(replacement,source()));
});

test('identity changes invalidate confirmation and no credentials or sensitive return messages enter control status',async()=>{
  const s=setup();let ident='u';s.def.load=async()=>({...data(100000),identity:{accountId:ident,customerId:'c'}});const{inst}=initialize(s);await next();const p=edit(inst);ident='new';await inst.refresh();await inst.confirm(p);assert.equal(s.submissions,0);assert.deepEqual(inst.draft,{});
});
