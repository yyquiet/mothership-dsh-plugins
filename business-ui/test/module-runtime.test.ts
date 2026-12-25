import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { Engine, type Instance } from '../src/core';
import type { Configuration, ModuleScope, ModuleUpdates, Source, ViewDefinition } from '../src/contract';
import { openuiAdapter } from '../src/openui';
import { ModuleRuntime } from '../src/module-runtime';

class Store implements Storage {
  entries = new Map<string, string>();
  full = false;
  get length() { return this.entries.size; }
  getItem(key: string) { return this.entries.get(key) ?? null; }
  setItem(key: string, value: string) { if (this.full) throw Error('full'); this.entries.set(key, value); }
  removeItem(key: string) { this.entries.delete(key); }
  clear() { this.entries.clear(); }
  key(index: number) { return [...this.entries.keys()][index] ?? null; }
}
const source = (id: string): Source => ({kind:'tool', context:{sessionId:'s'}, id, reference:{}, writable:true});
const configuration: Configuration = {schemaVersion:'1.0', source:'tool', renderer:'openui', view:'ticket',
  fields:[{component:'Input', field:'reason', required:true}], actions:[{action:'write',label:'提交'}]};
async function settled(card: Instance) {
  if (card.moduleBlocked || (card.module && !card.refreshing)) return;
  await new Promise<void>(resolve => {
    const off = card.subscribe(() => {
      if (card.moduleBlocked || (card.module && !card.refreshing)) { off(); resolve(); }
    });
  });
}
function setup(t: TestContext, native = false) {
  const storage = new Store();
  const receipts = new Store();
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {configurable:true, value:storage});
  // Node 22 lacks the browser lock manager. Individual tests await each transaction.
  const needsLock = !navigator.locks;
  if (needsLock) Object.defineProperty(navigator, 'locks', {configurable:true, value:{request:(_:string, work:()=>unknown) => work()}});
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old); else Reflect.deleteProperty(globalThis,'localStorage');
    if (needsLock) Reflect.deleteProperty(navigator,'locks');
  });
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const key = Buffer.from(publicKey.export({format:'jwk'}).x!, 'base64url').toString('base64');
  let scope: ModuleScope | null = {account:'u', tenant:'t', workbench:'w', installation:'i'};
  let notify: (() => void) | undefined;
  let envelope = '', resource = '', http = 200, revision = 0, writes = 0, requests = 0, recoveries = 0;
  let delay: Promise<void> | undefined;
  let response: Promise<{status:'unknown'}> = Promise.resolve({status:'unknown'});
  const options: ModuleUpdates = {
    appId:'demo', channel:'stable', manifest:'https://example.org/feed/manifest.json', shell:'1.0.0', publicKey:key,
    scope:()=>scope, subscribe(listener){ notify = listener; return () => { notify = undefined; }; }, capabilities:['detail'],
    parts:{summary:()=>null, detail:()=>null},
    async fetch(url) {
      requests++;
      const bytes = url.endsWith('manifest.json') ? envelope : resource;
      await delay;
      return new Response(bytes,{status:http});
    },
  };
  function publish(version: string, body: unknown, policy: object = {}) {
    resource = JSON.stringify(body);
    const payload = JSON.stringify({appId:'demo',channel:'stable',revision:++revision,version,
      requires:{shell:'1.0.0', contract:'2.0', capabilities:['detail']},resource:{kind:'declarative',path:`releases/${version}/app.json`,
      sha256:createHash('sha256').update(resource).digest('hex')},...policy});
    envelope = JSON.stringify({payload, signature:sign(null,Buffer.from(payload), privateKey).toString('base64')});
    return envelope;
  }
  const resource1 = native ? {parts:['detail']} : configuration;
  const resource2 = native ? {parts:['summary','detail']} : {...configuration, fields:[{component:'Text',bind:'name'},...configuration.fields]};
  const first = publish('1.0.0',resource1);
  const view: ViewDefinition = {
    packageId:'@demo/pkg',viewId:'ticket',contractVersion:'1.0',title:'工单',sourceKinds:['tool'],
    renderer:{id:native?'native':'openui',version:'1.0'}, component:native?()=>null:undefined,
    configuration:native?undefined:configuration,readablePaths:['name'],updates:options,
    validateSource:()=>true,validateSnapshot:()=>true,
    load:async()=>({data:{name:'Private ticket data'},identity:{accountId:'u',customerId:'t'},allowedActions:['write'],target:'tk',version:1,expiresAt:Date.now()+60000}),
    actions:{write:{fields:['reason'], validate:()=>true, describe:()=>({title:'确认',lines:['提交工单']}),
      submit:async()=>{ writes++; return response; }, recover:async()=>{recoveries++; return {status:'success'};}}},
  };
  const engine = new Engine(receipts);
  engine.setSession('s');
  engine.registerRenderer(openuiAdapter);
  let registration = engine.register(view)!;
  assert.ok(registration);
  t.after(()=>engine.dispose());
  return {
    storage, receipts, engine, options, view, publish, resource1, resource2, first,
    invalidate(){engine.invalidate(registration,true);},
    acquire(id:string){return engine.acquire(registration,source(id),true)!;},
    check:()=>registration.modules!.check(), status:()=>registration.modules!.status(),
    get writes(){return writes;}, get requests(){return requests;}, get recoveries(){return recoveries;},
    get listening(){return !!notify;}, set reply(value:typeof response){response=value;},
    set delay(value: Promise<void> | undefined){delay=value;}, set http(value:number){http=value;}, set envelope(value:string){envelope=value;},
    scope(value:ModuleScope|null){ scope=value; notify!(); },
    restart(){ engine.remove(registration); registration=engine.register(view)!; },
    fail(version:string){registration.modules!.failed(version);},
    async card(id:string, fresh=true){const card=engine.acquire(registration,source(id),fresh)!; assert.ok(card); await settled(card); return card;},
  };
}

test('module changes preserve confirmation, pending submit and original receipt across remount',async t=>{
  const app=setup(t); await app.check();
  const old=await app.card('one');
  assert.equal(old.module?.version,'1.0.0');
  old.requestAction('write'); assert.equal(old.pending,null);
  old.setField('reason','仅此一次'); old.requestAction('write'); const pending=old.pending!; assert.ok(pending);
  app.publish('1.1.0',app.resource2); await app.check();
  const newer=await app.card('two');
  assert.equal(newer.def.configuration?.fields[0].component,'Text');
  assert.equal(old.def.configuration?.fields[0].component,'Input');
  assert.equal(old.pending,pending); assert.equal(old.draft.reason,'仅此一次');
  let finish!:()=>void;
  app.reply=new Promise(resolve=>{finish=()=>resolve({status:'unknown'});});
  const submitted=old.confirm(pending);
  app.publish('1.0.0',app.resource1); await app.check();
  assert.equal(old.status,'submitting'); assert.equal(app.writes,1);
  finish(); await submitted; assert.equal(old.status,'unknown');
  assert.equal(app.receipts.length,1);
  app.restart(); await app.check();
  const original=await app.card('one',false);
  assert.equal(original.hasUncertainOperation,true); await original.recover();
  assert.equal(app.writes,1); assert.equal(app.recoveries,1);
  assert.equal((await app.card('two',false)).module?.version,'1.1.0');
  assert.equal((await app.card('three')).module?.version,'1.0.0');
  assert.doesNotMatch(JSON.stringify([...app.storage.entries]),/Private ticket data|仅此一次|idempotencyKey/);
});

test('higher revisions pause, resume or roll back; rejects replay, mutation and incompatible policy',async t=>{
  const app=setup(t,true); await app.check();
  app.publish('1.1.0',app.resource2,{rollout:0}); await app.check();
  assert.equal(app.status().state,'paused'); assert.equal((await app.card('one')).module?.version,'1.0.0');
  app.publish('1.1.0',app.resource2,{rollout:100}); await app.check();
  const second=await app.card('two'); assert.equal(second.module?.version,'1.1.0');
  app.envelope=app.first; await app.check(); assert.equal(app.status().state,'rejected');
  app.publish('1.1.0',app.resource1); await app.check(); assert.equal(app.status().state,'rejected');
  app.publish('1.2.0',{parts:['unauthorized']}); await app.check(); assert.equal(app.status().state,'rejected');
  assert.equal((await app.card('three')).module?.version,'1.1.0');
  app.publish('1.3.0',app.resource2,{requires:{shell:'2.0.0',contract:'2.0',capabilities:[]},disabled:['1.1.0']}); await app.check();
  assert.equal(app.status().state,'incompatible'); assert.equal(second.moduleBlocked,true); assert.equal(second.snapshot,null);
  assert.equal((await app.card('four')).module?.version,'1.0.0');
  app.publish('1.0.0',app.resource1,{disabled:['1.1.0']}); await app.check();
  assert.equal(app.status().version,'1.0.0');
  app.publish('1.1.0',app.resource2,{rollout:0}); await app.check();
  assert.equal(app.status().version,'1.0.0');
  app.restart(); await app.check(); assert.equal((await app.card('after-pause')).module?.version,'1.0.0');
});

test('partial rollout keeps workbench cohorts stable across restarts and isolates their caches',async t=>{
  const app=setup(t,true); await app.check();
  app.publish('1.1.0',app.resource2,{rollout:50});
  const states=new Set<string>();
  for(let i=0; i<20 && states.size<2; i++) {
    app.scope({workbench:`workbench-${i}`,tenant:'t',account:'u',installation:'i'}); await app.check();
    const {state}=app.status(); states.add(state);
    app.restart(); await app.check();
    assert.equal(app.status().state,state);
    assert.equal((await app.card(`result-${i}`)).module?.version,state==='active'?'1.1.0':'bundled');
  }
  assert.deepEqual(states,new Set(['active','excluded']));
});

test('configuration cannot weaken required input, invent actions, paths or executable fields',async t=>{
  const app=setup(t); await app.check();
  let n=0;
  for(const patch of [{fields:[]},{fields:[{component:'Text',bind:'secret'}]},{actions:[{action:'remove',label:'删除'}]},{script:'x'}]) {
    app.publish(`2.0.${++n}`,{...configuration,...patch}); await app.check();
    assert.equal(app.status().state,'rejected'); assert.equal(app.status().version,'1.0.0');
  }
});

test('offline restore rechecks bytes, unknown origins do not inherit new actions; failed release stays isolated',async t=>{
  const app=setup(t,true); await app.check();
  await app.card('old');
  app.publish('1.1.0',app.resource2); await app.check();
  const broken=await app.card('bad'); app.fail('1.1.0');
  assert.equal(broken.moduleBlocked,true);
  assert.equal((await app.card('next')).module?.version,'1.0.0');
  app.http=503; app.restart(); await app.check();
  assert.equal((await app.card('old',false)).module?.version,'1.0.0');
  assert.equal((await app.card('bad',false)).moduleBlocked,true);
  assert.equal((await app.card('no-pin',false)).moduleBlocked,true);
  const record=[...app.storage.entries].find(([key])=>!key.endsWith(':pins'))!;
  const cache=JSON.parse(record[1]); cache.installed.at(-1).resource=JSON.stringify(app.resource2);
  app.storage.setItem(record[0],JSON.stringify(cache)); app.restart(); await app.check();
  assert.equal((await app.card('old',false)).moduleBlocked,true);
  assert.equal((await app.card('new')).module?.version,'bundled');
});

test('login change retires cards and stale requests, access denial hides cached data and disposal unregisters',async t=>{
  const app=setup(t); await app.check(); const card=await app.card('one');
  card.setField('reason','old'); card.requestAction('write'); const pending=card.pending!;
  let release!:()=>void; app.delay=new Promise(resolve=>{release=resolve;});
  const requests=app.requests;
  app.publish('1.1.0',app.resource2); const old=app.check(); const duplicate=app.check();
  assert.equal(old,duplicate);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(app.requests,requests+1);
  app.scope(null); release(); await Promise.all([old,duplicate]);
  assert.equal(card.snapshot,null); assert.equal(card.pending,null); assert.equal(app.status().state,'revoked');
  await card.confirm(pending); assert.equal(app.writes,0);
  assert.equal((await app.card('denied')).moduleBlocked,true);
  app.scope({workbench:'w',tenant:'other',account:'u',installation:'i'}); await app.check();
  app.engine.setSession('x'); app.engine.setSession('s');
  assert.equal((await app.card('one',false)).moduleBlocked,true);
  const next=await app.card('next'); assert.equal(next.module?.version,'1.1.0');
  app.http=403; await app.check(); assert.equal(next.moduleBlocked,true);
  app.http=503; app.restart(); await app.check(); assert.equal((await app.card('next',false)).moduleBlocked,true);
  app.engine.dispose(); assert.equal(app.listening,false);
});

test('a peer denial outranks an already authorized download even at the same revision',async t=>{
  const app=setup(t); await app.check();
  app.publish('1.1.0',app.resource2);
  let start!:()=>void, release!:()=>void;
  const downloading=new Promise<void>(resolve=>{start=resolve;});
  const wait=new Promise<void>(resolve=>{release=resolve;});
  const peer=new ModuleRuntime(app.view,openuiAdapter,{...app.options,subscribe:()=>()=>{},async fetch(url,init){
    const response=await app.options.fetch!(url,init);
    if (url.endsWith('app.json')) {start(); await wait;}
    return response;
  }},()=>{});
  t.after(()=>peer.dispose());
  await downloading;
  app.http=403; await app.check();
  release(); await peer.check();
  assert.equal(await peer.bind(source('stale'),true),null);
  app.http=200; await peer.check();
  assert.equal((await peer.bind(source('current'),true))?.version,'1.1.0');
});

test('a peer catching up after a full revoke and recovery invalidates previously authorized cards',async t=>{
  const app=setup(t); await app.check();
  const old=await app.card('before');
  const peer=new ModuleRuntime(app.view,openuiAdapter,{...app.options,subscribe:()=>()=>{}},()=>{});
  t.after(()=>peer.dispose());
  await peer.check(); app.http=403; await peer.check(); app.http=200; await peer.check();
  await app.check();
  assert.equal(old.moduleBlocked,true); assert.equal(old.snapshot,null);
  assert.equal((await app.card('after')).module?.version,'1.0.0');
});

test('source replacement during async binding still loads the latest reference',async t=>{
  const app=setup(t); await app.check();
  const pending=app.acquire('replaced');
  pending.updateSource({...source('replaced'), reference:{key:'new'}, writable:false});
  await settled(pending);
  assert.equal(pending.status,'ready'); assert.deepEqual(pending.source.reference,{key:'new'});
});

test('a persisted release policy supersedes a temporary quota-failed disable',async t=>{
  const app=setup(t); await app.check();
  const old=await app.card('before'); app.storage.full=true;
  app.publish('1.1.0',app.resource2,{disabled:['1.0.0']}); await app.check();
  assert.equal(old.moduleBlocked,true); assert.equal(app.status().version,null);
  app.storage.full=false; app.publish('1.1.0',app.resource2,{rollout:0}); await app.check();
  assert.equal(app.status().version,null);
  assert.equal((await app.card('paused')).module?.version,'bundled');
  app.publish('1.0.0',app.resource1); await app.check();
  assert.equal((await app.card('new')).module?.version,'1.0.0');
});

test('a paused policy from a peer which missed a temporary disable cannot resurrect that release',async t=>{
  const app=setup(t); await app.check();
  const peer=new ModuleRuntime(app.view,openuiAdapter,{...app.options,subscribe:()=>()=>{}},()=>{});
  t.after(()=>peer.dispose()); await peer.check();
  app.storage.full=true;
  app.publish('1.1.0',app.resource2,{disabled:['1.0.0']}); await app.check();
  app.storage.full=false;
  app.publish('1.1.0',app.resource2,{rollout:0}); await peer.check();
  assert.equal(peer.status().version,'1.0.0');
  assert.equal((await app.card('paused-peer')).module?.version,'bundled');
  await app.check(); assert.equal(app.status().version,null);
  app.publish('1.0.0',app.resource1); await app.check();
  assert.equal((await app.card('eligible')).module?.version,'1.0.0');
});

test('a valid but older journal head cannot supersede a newer signed artifact on restart',async t=>{
  const app=setup(t); await app.check();
  app.publish('1.1.0',app.resource2); await app.check();
  const [key,raw]=[...app.storage.entries][0];
  app.storage.setItem(key,JSON.stringify({...JSON.parse(raw),head:app.first}));
  app.envelope=app.first; app.restart(); await app.check();
  assert.equal(app.status().revision,2); assert.equal((await app.card('replay')).moduleBlocked,true);
  app.publish('1.2.0',app.resource1); await app.check();
  assert.equal((await app.card('valid')).module?.version,'1.2.0');
});

test('recovering a missing head preserves the digest of a never installed paused release',async t=>{
  const app=setup(t); await app.check();
  app.publish('1.1.0',app.resource2,{rollout:0}); await app.check();
  const [key,raw]=[...app.storage.entries][0];
  const damaged=JSON.parse(raw); delete damaged.head; app.storage.setItem(key,JSON.stringify(damaged));
  app.publish('1.1.0',app.resource1); app.restart(); await app.check();
  assert.equal((await app.card('mutated')).moduleBlocked,true);
  app.publish('1.1.0',app.resource2); await app.check();
  assert.equal((await app.card('valid')).module?.version,'1.1.0');
});

test('missing policy head retains signed revision, immutable digests and previous render failures',async t=>{
  const app=setup(t); await app.check();
  app.publish('1.1.0',app.resource2); await app.check();
  app.fail('1.1.0'); await app.check();
  const [key,raw]=[...app.storage.entries][0];
  const damaged=JSON.parse(raw); delete damaged.head; app.storage.setItem(key,JSON.stringify(damaged));
  app.envelope=app.first; app.restart(); await app.check();
  assert.equal(app.status().revision,2);
  app.publish('1.0.0',app.resource2); await app.check(); assert.equal(app.status().revision,2);
  app.publish('1.1.0',app.resource2); await app.check(); assert.equal(app.status().version,null);
  app.publish('1.0.0',app.resource1); await app.check(); assert.equal(app.status().version,'1.0.0');
});

test('an evicted pin or identity switch cannot consume the original delivery twice',async t=>{
  const app=setup(t); await app.check();
  await app.card('old');
  const index=[...app.storage.entries.keys()].find(key=>key.endsWith(':pins'))!;
  app.storage.removeItem(index);
  app.publish('1.1.0',app.resource2); app.restart(); await app.check();
  assert.equal((await app.card('old',true)).moduleBlocked,true);
  await app.card('new');
  app.scope({workbench:'w',installation:'i',tenant:'t',account:'other'}); app.restart(); await app.check();
  assert.equal((await app.card('new',true)).moduleBlocked,true);
});

test('invalidating during a pending version lookup prevents automatic business reads',async t=>{
  const app=setup(t); await app.check();
  const pending=app.acquire('in-flight'); app.invalidate(); await settled(pending);
  assert.equal(pending.status,'unauthorized'); assert.equal(!!pending.snapshot,false);
  await pending.refresh(); assert.deepEqual(pending.snapshot?.data,{name:'Private ticket data'});
});

test('denial on full storage stays closed until an authorized check succeeds',async t=>{
  const app=setup(t); await app.check();
  app.storage.full=true; app.http=401; await app.check();
  assert.equal((await app.card('denied')).moduleBlocked,true);
  app.storage.full=false; app.http=200; await app.check();
  assert.equal((await app.card('allowed')).module?.version,'1.0.0');
});

test('a corrupted journal can recover only from a signed current release',async t=>{
  const app=setup(t); await app.check();
  app.publish('1.1.0',app.resource2); await app.check();
  const [key,raw]=[...app.storage.entries][0];
  app.storage.setItem(key,JSON.stringify({...JSON.parse(raw),head:'{'}));
  app.envelope=app.first; app.restart(); await app.check();
  assert.equal(app.status().revision,2); assert.equal((await app.card('stale')).moduleBlocked,true);
  app.publish('1.2.0',app.resource2); await app.check();
  assert.equal((await app.card('good')).module?.version,'1.2.0');
  app.storage.setItem(key,'{'); app.restart(); await app.check();
  assert.equal((await app.card('recovered')).module?.version,'1.2.0');
});

test('failed persistence cannot activate an uncommitted module',async t=>{
  const app=setup(t,true); await app.check(); const old=await app.card('one');
  app.storage.full=true; app.publish('1.1.0',app.resource2); await app.check();
  assert.equal(app.status().version,'1.0.0'); assert.equal(old.module?.version,'1.0.0');
  app.storage.full=false;
  assert.equal((await app.card('two')).module?.version,'1.0.0');
  await app.check(); assert.equal((await app.card('three')).module?.version,'1.1.0');
});
