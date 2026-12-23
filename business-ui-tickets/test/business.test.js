import test from 'node:test';
import assert from 'node:assert/strict';
import { publicReference, readReference, TOOL_NAME } from '../src/reference.js';
import { createService, validateServiceOrigin, ServiceError, checkFields, MAX_AGE_MS } from '../src/service.js';
import { createController, createDefinition, ACTION, validateSource, invalidationBus } from '../src/business.js';

const ref = publicReference({ticketId:'TKT-1001'});
const source = {kind:'ticket.reference',id:'call-a',context:{sessionId:'chat-a',workbenchId:'workbench-a'},reference:ref,writable:true};
const session = (accountId='alice', token='csrf-a', sessionId='login-a') => ({account:{id:accountId,customerId:'customer-a',name:accountId==='alice'?'Alice':'Bob'},csrfToken:token,sessionId});
const detail = (s=session(), canTransfer=true) => ({account:s.account,sessionId:s.sessionId,ticket:{id:'TKT-1001',title:'Fixture (synthetic)',status:'open',version:2,currentAssignee:{id:'alice',name:'Alice'},availableAssignees:[{id:'alice',name:'Alice'},{id:'bob',name:'Bob'}],canTransfer}});
const confirmation = {source,identity:{accountId:'alice',customerId:'customer-a',sessionId:'login-a'},target:'TKT-1001',version:2,actionId:ACTION,fields:{assigneeId:'bob',reason:'handover'},idempotencyKey:'example-key-12345678'};
const receipt = {sessionId:'login-a',receipt:{idempotencyKey:confirmation.idempotencyKey,ticketId:'TKT-1001',version:3,assigneeId:'bob',operationId:'operation-a'}};
const json = (data,status=200) => new Response(JSON.stringify(data), {status,headers:{'Content-Type':'application/json'}});
function fixture() {
  let user = session(), ticketResponse, transferResponse = json(receipt), recoverResponse = json(receipt);
  const requests = [], invalidations = [], notifications = [];
  const service = createService('http://127.0.0.1:8787',async (url,init)=>{
    requests.push({url,init});
    const path = new URL(url).pathname;
    if (path === '/api/session') return user instanceof Error ? Promise.reject(user) : user instanceof Response ? user.clone() : json(user);
    if (path === '/api/tickets/TKT-1001') return ticketResponse ? await ticketResponse() : json(detail(user));
    if (path === '/api/tickets/TKT-1001/transfer') return transferResponse instanceof Error ? Promise.reject(transferResponse) : transferResponse.clone();
    if (path.startsWith('/api/operations/')) return recoverResponse.clone();
    if (path === '/api/logout') return json({ok:true});
    throw new Error('unexpected route');
  });
  const controller = createController(service,{now:()=>1000,invalidate:keep=>invalidations.push(keep),notify:keep=>notifications.push(keep)});
  return { requests, service, controller, invalidationFlags:invalidations, notificationFlags:notifications, get invalidations(){return invalidations.length;},get notifications(){return notifications.length;}, setUser(s){user=s;},setTicket(f){ticketResponse=f;},setTransfer(r){transferResponse=r;},setRecover(r){recoverResponse=r;} };
}

test('Host references contain no authorization or details; non-public locator rejected',()=>{
  assert.deepEqual(ref,{ticketId:'TKT-1001',kind:'ticket.reference',schemaVersion:'1.0'});
  for (const value of [{ticketId:'https://evil.invalid'},{ticketId:'TKT-1001',password:'fixture'},{ticketId:'../TKT-1001'},null]) assert.throws(()=>publicReference(value),/public ticket number/);
});
test('precise tool result/call/arguments/meta pairing; safe historical reference only',()=>{
  const props = {kind:'tool',toolName:TOOL_NAME,phase:'result',callId:'a',block:{kind:'tool-result',name:TOOL_NAME,isError:false,callId:'a',call:{name:TOOL_NAME,argsRaw:'{"ticketId":"TKT-1001"}'},meta:ref}};
  assert.deepEqual(readReference(props),ref);
  for (const p of [{...props,toolName:'bash'},{...props,phase:'start'},{...props,block:{...props.block,call:null}},{...props,block:{...props.block,callId:'b'}},{...props,block:{...props.block,isError:true}},{...props,block:{...props.block,meta:{...ref,ticketId:'TKT-1002'}}},{...props,block:{...props.block,meta:{...ref,token:'fixture'}}}]) assert.equal(readReference(p),null);
  assert(validateSource(source)); assert(!validateSource({...source,context:{}}));
});
test('fixed deployment origin validation and path injection rejection', async()=>{
  assert.equal(validateServiceOrigin('https://tickets.example.test/'),'https://tickets.example.test');
  assert.equal(validateServiceOrigin('http://tickets.workspace.localhost:8788/'),'http://tickets.workspace.localhost:8788');
  assert.throws(()=>validateServiceOrigin('http://tickets.workspace.localhost.example.test:8788'));
  for(const v of ['http://tickets.example.test','https://a:b@tickets.example.test','https://tickets.example.test/path','https://tickets.example.test/?a=1','data:text/plain,x']) assert.throws(()=>validateServiceOrigin(v));
  const f=fixture(); await assert.rejects(f.service.ticket('../private'),/请求/); assert.equal(f.requests.length,0);
});
test('load = service session then ticket, bounded snapshot, token absent from renderer',async()=>{
  const f=fixture(); const snapshot=await f.controller.load({source});
  assert.equal(snapshot.expiresAt,1000+MAX_AGE_MS);
  assert.equal(snapshot.data.ticket.currentAssignee,'Alice');
  assert.deepEqual(snapshot.data.ticket.availableAssignees,[{value:'bob',label:'Bob'}]);
  assert(!JSON.stringify(snapshot).includes('csrf-a'));
  assert.equal(snapshot.identity.sessionId,'login-a');
  assert(checkFields(confirmation.fields,snapshot)); assert(!checkFields({assigneeId:'alice',reason:'a'},snapshot)); assert(!checkFields({assigneeId:'bob',reason:' '},snapshot)); assert(!checkFields({assigneeId:'bob',reason:'a',target:'TKT-1002'},snapshot));
  for(const req of f.requests) { assert.equal(req.init.credentials,'include'); assert.equal(req.init.cache,'no-store'); assert.equal(req.init.redirect,'error'); assert.equal(req.init.referrerPolicy,'no-referrer'); assert(!req.init.headers.Cookie); assert(!req.init.headers.Authorization); }
});
test('same-name recipients keep distinct IDs through selection, frozen confirmation and transfer',async()=>{
  const f=fixture(), data=detail();
  data.ticket.availableAssignees.push({id:'other',name:' Bob '},{id:'literal',name:'[bob] Bob'});
  f.setTicket(()=>json(data));
  const snapshot=await f.controller.load({source});
  assert.equal(snapshot.data.ticket.currentAssignee,'Alice');
  assert.deepEqual(snapshot.data.ticket.availableAssignees,[
    {value:'bob',label:'[bob] Bob'}, {value:'other',label:'[other] Bob'}, {value:'literal',label:'[literal] [bob] Bob'},
  ]);
  for(const native of [false,true]) {
    const action=createDefinition(f.controller,{},null,native).actions[ACTION];
    for(const assigneeId of ['bob','other']) {
      const fields={...confirmation.fields,assigneeId};
      assert(action.validate(fields,snapshot));
      assert(action.describe({...confirmation,fields},snapshot).lines.includes(`接手人：[${assigneeId}] Bob`));
    }
    assert(!action.validate({...confirmation.fields,assigneeId:'[bob] Bob'},snapshot));
  }
  assert.equal((await f.controller.submit(confirmation)).status,'success');
  assert.equal(JSON.parse(f.requests.at(-1).init.body).assigneeId,'bob');
});

test('current and next assignees remain distinct at the maximum name and ID lengths',async()=>{
  const f=fixture(), data=detail(), name='甲'.repeat(256), prefix='a'.repeat(127);
  const current={id:prefix+'1',name}, next={id:prefix+'2',name};
  data.ticket.currentAssignee=current;
  data.ticket.availableAssignees=[current,next];
  f.setTicket(()=>json(data));
  const def=createDefinition(f.controller,{}), snapshot=await def.load({source});
  const fields={...confirmation.fields,assigneeId:next.id};
  assert(!checkFields({...fields,assigneeId:current.id},snapshot));
  const {lines}=def.actions[ACTION].describe({...confirmation,fields},snapshot);
  assert(lines.includes(`当前处理人：[${current.id}] ${name}`));
  assert(lines.includes(`接手人：[${next.id}] ${name}`));
  const ticket=snapshot.data.ticket, [option]=ticket.availableAssignees;
  for(const options of [[option,{...option,label:'Other'}],[{value:'a',label:'Same'},{value:'b',label:'Same'}],
    [{...option,label:`[wrong] ${name}`}],[{...option,label:option.label+'甲'}]]) {
    ticket.availableAssignees=options;
    assert.equal(def.validateSnapshot(snapshot),false);
  }
  for(const invalid of [{...next,name:'   '},{...next,name:name+'甲'},{...next,id:next.id+'3'},current]) {
    data.ticket.availableAssignees=[current,invalid];
    await assert.rejects(def.load({source}),{code:'INVALID_RESPONSE'});
  }
});

test('first login, expiry, explicit logout, ticket-only denial and offline recovery stay distinct',async()=>{
  const f=fixture(), other={...source,id:'call-b'};
  const load=()=>f.controller.load({source});
  const state=()=>f.controller.access(source);
  f.setUser(json({},401));
  await assert.rejects(load(),{code:'UNAUTHENTICATED'});
  assert.deepEqual(state(),{state:'signedOut',signedIn:false});
  f.setUser(new Response('maintenance',{status:503}));
  await assert.rejects(load(),{code:'NETWORK'});
  assert.deepEqual(state(),{state:'offline',signedIn:false});
  f.setUser(session());
  f.setTicket(()=>json({error:{code:'FORBIDDEN'}},403));
  await assert.rejects(load(),{code:'FORBIDDEN'});
  assert.deepEqual(state(),{state:'denied',signedIn:true});
  assert.equal(f.controller.access(other).state,'signedIn');
  f.setTicket(()=>json(detail()));
  await load();
  assert.equal(state().state,'signedIn');
  f.setUser(json({},401));
  await assert.rejects(load(),{code:'UNAUTHENTICATED'});
  assert.deepEqual(state(),{state:'expired',signedIn:false});
  f.setUser(session()); await load(); await f.controller.logout();
  assert.deepEqual(state(),{state:'signedOut',signedIn:false});
});

test('verified login reaches idle siblings before the ticket completes; access failures remain local',async()=>{
  const f=fixture(), other={...source,id:'call-b'}, changes=[];
  const off=f.controller.subscribe(()=>changes.push(f.controller.access(other)));
  const started=Promise.withResolvers(), response=Promise.withResolvers();
  f.setTicket(()=>{started.resolve(); return response.promise;});
  const loading=f.controller.load({source});
  await started.promise;
  assert.deepEqual(changes,[{signedIn:true,state:'signedIn'}]);
  response.resolve(json({error:{code:'FORBIDDEN'}},403));
  await assert.rejects(loading,{code:'FORBIDDEN'});
  assert.equal(f.controller.access(source).state,'denied');
  f.setTicket(()=>new Response(null,{status:503}));
  await assert.rejects(f.controller.load({source}),{code:'NETWORK'});
  assert.equal(f.controller.access(source).state,'offline');
  assert.equal(f.controller.access(other).state,'signedIn');
  assert.equal(f.invalidations,0); assert.equal(f.notifications,0);
  assert.deepEqual(changes,[{signedIn:true,state:'signedIn'}]);
  f.controller.clear(false);
  assert.deepEqual(changes.at(-1),{signedIn:false,state:'unknown'});
  assert.equal(f.controller.access(source).state,'unknown');
  assert.equal(f.notifications,0);
  off();
  f.controller.clear(true,true,'signingIn');
  assert.equal(changes.length,2);
  assert.equal(f.requests.length,4);
});

test('all subscribers observe logout immediately and its final outcome without automatic re-query',async()=>{
  for(const success of [true,false]) {
    const f=fixture(), other={...source,id:'call-b'}, changes=[];
    await f.controller.load({source});
    if(!success) f.service.logout=async()=>{throw new ServiceError('NETWORK');};
    const off=f.controller.subscribe(()=>changes.push(f.controller.access(other)));
    const logout=f.controller.logout();
    assert.deepEqual(changes,[{signedIn:false,state:'signingOut'}]);
    assert.equal(await logout,success);
    assert.deepEqual(changes.at(-1),{signedIn:false,state:success?'signedOut':'logoutFailed'});
    assert.equal(f.requests.filter(r=>r.init.method==='GET').length,2);
    off();
  }
});

test('invalidation during login notification stops the old ticket and receipt requests',async()=>{
  const f=fixture();
  const off=f.controller.subscribe(()=>{if(f.controller.access(source).signedIn) f.controller.clear(false);});
  await assert.rejects(f.controller.load({source}),{code:'IDENTITY_CHANGED'});
  assert.equal((await f.controller.recover(confirmation)).status,'unauthorized');
  assert.deepEqual(f.requests.map(r=>new URL(r.url).pathname),['/api/session','/api/session']);
  assert.deepEqual(f.controller.access(source),{signedIn:false,state:'unknown'});
  off();
});

test('retiring the view during login stops remaining subscribers and the pending query',async()=>{
  const f=fixture();
  f.controller.subscribe(()=>f.controller.dispose());
  const off=f.controller.subscribe(()=>assert.fail('retired panel received a login'));
  await assert.rejects(f.controller.load({source}),{code:'IDENTITY_CHANGED'});
  assert.deepEqual(f.requests.map(r=>new URL(r.url).pathname),['/api/session']);
  off();
});

test('read-only account never admits transfer; response body not forwarded on denial',async()=>{
  const f=fixture(); f.setTicket(()=>json(detail(session(),false))); const snapshot=await f.controller.load({source});
  assert.deepEqual(snapshot.allowedActions,[]); assert(!checkFields(confirmation.fields,snapshot));
  f.setTicket(()=>json({error:{code:'FORBIDDEN',message:'sensitive fixture'}},403));
  await assert.rejects(f.controller.load({source}),e=>e instanceof ServiceError && e.code==='FORBIDDEN' && !e.message.includes('sensitive'));
  assert.equal(f.invalidations,0); assert.equal(f.notifications,0);
  f.setTicket(()=>json({error:{code:'NOT_FOUND'}},404));
  await assert.rejects(f.controller.load({source}),e=>e.code==='NOT_FOUND');
  assert.equal(f.invalidations,0); assert.equal(f.notifications,0);
  // A different inaccessible ticket does not erase another ticket's unknown operation key.
  f.setRecover(json({error:{code:'FORBIDDEN'}},403));
  assert.equal((await f.controller.recover(confirmation)).status,'unknown');
  assert.equal(f.invalidations,0);
});
test('mismatched GET identities, invalid response and expired data fail closed',async()=>{
  const f=fixture(); f.setTicket(()=>json(detail(session('bob','csrf-b','login-b'))));
  await assert.rejects(f.controller.load({source}),e=>e.code==='IDENTITY_CHANGED'); assert.equal(f.invalidations,1);
  f.setTicket(()=>json({sessionId:'login-a',ticket:{id:'TKT-1001'}}));
  await assert.rejects(f.controller.load({source}),e=>e.code==='INVALID_RESPONSE');
  const now = [0,MAX_AGE_MS+1];
  f.setTicket(()=>json(detail()));
  const controller = createController(f.service,{now:()=>now.shift()});
  await assert.rejects(controller.load({source}),e=>e.code==='INVALID_RESPONSE');
});
test('identity or credential changes revoke pending confirmation without transfer',async()=>{
  for(const user of [session('bob','csrf-b','login-b'), session('alice','csrf-b','login-b'), session('alice','csrf-b','login-a')]) {
    const f=fixture(); await f.controller.load({source}); f.setUser(user);
    assert.equal((await f.controller.submit(confirmation)).status,'unauthorized');
    assert.equal(f.requests.filter(r=>r.init.method==='POST').length,0); assert.equal(f.invalidations,1);
    assert.equal(f.invalidationFlags[0],user.sessionId === 'login-a');
  }
});
test('opening login and re-querying same session preserves pending keys; observed replacement discards them',async()=>{
  const f=fixture(); await f.controller.load({source});
  f.controller.clear(); assert.deepEqual(f.invalidationFlags,[true]);
  await f.controller.load({source});
  assert.equal((await f.controller.recover(confirmation)).status,'success');
  f.controller.clear(); f.setUser(session('bob','csrf-b','login-b'));
  await assert.rejects(f.controller.load({source}),e=>e.code==='IDENTITY_CHANGED');
  assert.deepEqual(f.invalidationFlags,[true,true,false]);
  assert.equal(f.notifications,3);
});
test('offline or failed preflight session check is explicitly not sent',async()=>{
  const f=fixture(); await f.controller.load({source});
  f.setUser(new Error('offline'));
  const result=await f.controller.submit(confirmation);
  assert.equal(result.status,'rejected'); assert.match(result.message,/未发送/);
  assert.equal(f.requests.filter(r=>r.init.method==='POST').length,0);
  f.setUser(session()); f.setTransfer(new Error('response lost after dispatch'));
  assert.equal((await f.controller.submit(confirmation)).status,'unknown');
  assert.equal(f.requests.filter(r=>r.init.method==='POST').length,1);
});
test('transfer and recovery use the same bound identity and frozen request, with no auto replay',async()=>{
  const f=fixture(); await f.controller.load({source});
  const result=await f.controller.submit(confirmation); assert.equal(result.status,'success');
  const write=f.requests.find(r=>r.init.method==='POST');
  assert.equal(write.url,'http://127.0.0.1:8787/api/tickets/TKT-1001/transfer');
  assert.equal(write.init.headers['X-CSRF-Token'],'csrf-a');
  assert.deepEqual(JSON.parse(write.init.body),{accountId:'alice',customerId:'customer-a',expectedVersion:2,assigneeId:'bob',reason:'handover',idempotencyKey:confirmation.idempotencyKey});
  assert.equal((await f.controller.recover({identity:confirmation.identity,target:confirmation.target,actionId:ACTION,idempotencyKey:confirmation.idempotencyKey})).status,'success');
  assert.equal(f.requests.filter(r=>r.init.method==='POST').length,1);
  const get=f.requests.at(-1); assert.match(get.url,/\/api\/operations\/example-key-12345678\?ticketId=TKT-1001&accountId=alice&customerId=customer-a$/);
});
test('lost response remains unknown; absent result and version conflict do not trigger writes',async()=>{
  const f=fixture(); await f.controller.load({source}); f.setTransfer(new Error('lost response'));
  assert.equal((await f.controller.submit(confirmation)).status,'unknown');
  f.setRecover(json({error:{code:'OPERATION_NOT_FOUND'}},404));
  assert.equal((await f.controller.recover({...confirmation})).status,'unknown');
  assert.equal(f.requests.filter(r=>r.init.method==='POST').length,1);
  f.setTransfer(json({error:{code:'VERSION_CONFLICT',message:'private error'}},409));
  assert.equal((await f.controller.submit(confirmation)).status,'conflict');
});
test('cross-tab invalidation, stale response and disposal cannot resurrect old data',async()=>{
  const f=fixture(); let deliver, reached;
  const waiting=new Promise(resolve=>reached=resolve);
  f.setTicket(()=>new Promise(resolve=>{deliver=resolve;reached();}));
  const loading=f.controller.load({source}); await waiting; f.controller.clear(false); deliver(json(detail()));
  await assert.rejects(loading,e=>e.code==='IDENTITY_CHANGED'); assert.equal(f.notifications,0);
  f.setTicket(()=>json(detail())); await f.controller.load({source}); f.controller.dispose();
  const count=f.requests.length;
  assert.equal((await f.controller.submit(confirmation)).status,'unauthorized');
  assert.equal((await f.controller.recover(confirmation)).status,'unauthorized');
  await assert.rejects(f.controller.load({source}),e=>e.code==='IDENTITY_CHANGED');
  assert.equal(await f.controller.logout(),false);
  f.controller.clear(); assert.equal(f.requests.length,count); assert.equal(f.notifications,0);
});
test('cross-tab notice has no payload, logout invalidates before service call',async()=>{
  const listeners=new Map(); let sent, cleared=0;
  class FakeChannel { postMessage(message){sent=message;} close(){this.closed=true;} }
  const browser={BroadcastChannel:FakeChannel,addEventListener:(event,fn)=>listeners.set(event,fn),removeEventListener:(event)=>listeners.delete(event)};
  const bus=invalidationBus(browser,'http://127.0.0.1:8787',()=>cleared++); bus.notify(); assert.equal(sent,'invalidate');
  const storageKey='business-ui-tickets:v1:http://127.0.0.1:8787';
  listeners.get('storage')({key:storageKey,newValue:'invalidate:nonce'}); listeners.get('storage')({key:storageKey,newValue:null}); listeners.get('storage')({key:storageKey,newValue:'identity-changed:nonce'}); assert.equal(cleared,1); bus.dispose(); assert.equal(listeners.size,0);
  const f=fixture(); await f.controller.load({source}); const p=f.controller.logout(); assert.deepEqual(f.invalidationFlags,[true]); assert.equal(await p,true); assert.deepEqual(f.invalidationFlags,[true,false]); assert.equal(f.notifications,2);
  assert.equal(f.requests.at(-1).url,'http://127.0.0.1:8787/api/logout'); assert.equal((await f.controller.submit(confirmation)).status,'unauthorized');
});
test('OpenUI and native definitions share exact loaders, actions and validation',async()=>{
  const f=fixture(); const snapshot=await f.controller.load({source}); const component=()=>null;
  const openui=createDefinition(f.controller,{},component,false), native=createDefinition(f.controller,{},component,true);
  assert.equal(openui.renderer.id,'openui'); assert.equal(native.renderer.id,'native'); assert.equal(native.component,component);
  assert.equal(openui.load,native.load); assert.equal(openui.actions[ACTION].submit,native.actions[ACTION].submit); assert.equal(openui.actions[ACTION].recover,native.actions[ACTION].recover);
  const frozen=openui.actions[ACTION].describe(confirmation,snapshot); assert(frozen.lines.includes('当前处理人：Alice')); assert(frozen.lines.includes('接手人：Bob')); assert(frozen.lines.includes('转派原因：handover'));
  assert(!JSON.stringify(frozen).includes('csrf-a'));
});

test('maintenance examples require matching service, tenant, ticket number and seeded title', async()=>{
  const query = async (origin, customerId='customer-a', title='Sample equipment inspection', id='TKT-1001')=>{
    const value=detail();
    value.account.customerId=customerId;
    Object.assign(value.ticket,{title,id});
    return (await createService(origin,async()=>json(value)).ticket(id)).ticket;
  };
  const local='http://tickets.dev.localhost:8788';
  const sample=await query(local);
  assert.equal(sample.example.asset,'CNC-A03');
  assert.equal(sample.currentAssignee.name,'陈佳宁');
  assert.equal(sample.currentAssignee.id,'alice');
  assert.equal(sample.availableAssignees[1].id,'bob');
  for(const other of [await query('https://tickets.example.com'),await query(local,'customer-b'),
    await query(local,'customer-a','Actual work order'),await query(local,undefined,undefined,'TKT-1002')]) {
    assert.equal(other.example,undefined);
    assert.equal(other.currentAssignee.name,'Alice');
  }
});
