import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { userQueueSnapshot } from '../dist/0.3.3/user-steering.js'

// Execute the real installed driver's handler with minimal DSH service doubles.
// This is a source harness, not a claim to boot the whole Cordis application.
const source=readFileSync(new URL('../dist/0.3.3/agent-driver.js',import.meta.url),'utf8')
const start=source.indexOf("  ctx.on('agent/inbox/inserted',")
const end=source.indexOf("  ctx.on('agent/inbox/discarded',",start)
assert.ok(start>=0&&end>start,'driver inbox callback remains discoverable')
const install=new Function('ctx','commands','states','online','ledger','workspace','randomUUID','periInboxInserted',source.slice(start,end))
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}}
function setup({target='nextStep',command=false,prepare}={}){
 const events=[],calls=[],notifies=[],reserved=[]
 const message={id:'message',role:'user',source:{kind:'user'},content:[{type:'text',text:'steer'}]}
 const active={steeringOpen:true,started:true,writer:{turn:1},steeringIds:new Map(),steeringTail:Promise.resolve(),abort:new AbortController()}
 active.signal=active.abort.signal
 const agent={session:{id:'session',append(type,payload){events.push({type,payload});if(type==='agent/inbox/spliced')agent.inbox.nextStep.splice(payload.start,payload.removedCount,...payload.inserted)}},inbox:{nextStep:[],nextTurn:[]}}
 agent.inbox[target].push(message)
 const state={id:'peri',owner:'owner',active,images:{prompt:prepare??(async()=>[{type:'text',text:'steer'}])},client:{notify(...args){notifies.push(args)}},steering:{enqueueRequest(params){return {method:'session/input/enqueue',params}},async send(request){calls.push(request)}}}
 let handler
 install({on(name,callback){assert.equal(name,'agent/inbox/inserted');handler=callback}},new Map(command?[[agent,new Map([[message.id,{}]])]]:[]),new Map([[agent,state]]),()=>!active.signal.aborted,{addInputs(...args){reserved.push(args)}},'workspace',randomUUID,()=>{})
 return {handler,agent,message,state,active,events,calls,notifies,reserved}
}

test('real driver next-step input is reserved/logged before exact queue send',async()=>{
 const h=setup();h.handler(h);assert.equal(h.reserved.length,1);assert.equal(h.calls.length,0)
 assert.deepEqual(h.events.map(e=>e.type),['agent/inbox/spliced','user/message'])
 await h.active.steeringTail
 assert.equal(h.calls.length,1);assert.equal(h.calls[0].method,'session/input/enqueue')
 assert.equal(h.agent.inbox.nextStep.length,0)
 assert.equal(h.active.steeringIds.size,1)
 assert.equal(h.active.steeringIds.get(h.calls[0].params.inputId),'pending','transport acceptance is not delivery confirmation')
})

test('real driver excludes next-turn followups and fixed adapted commands',async()=>{
 for(const options of [{target:'nextTurn'},{command:true}]){
  const h=setup(options);h.handler(h);await h.active.steeringTail
  assert.equal(h.calls.length,0);assert.equal(h.reserved.length,0);assert.equal(h.events.length,0)
 }
})

test('real driver closes local attachment-await race without automatic replay',async()=>{
 const admission=deferred();const h=setup({prepare:()=>admission.promise});h.handler(h)
 await Promise.resolve() // callback reached attachment admission
 h.active.steeringOpen=false
 admission.resolve([{type:'text',text:'steer'}]);await h.active.steeringTail
 assert.equal(h.calls.length,0);assert.ok(h.active.steeringError);assert.equal(h.active.signal.aborted,true)
 assert.equal(h.notifies[0][0],'session/cancel');assert.equal(h.agent.inbox.nextStep.length,0)
 assert.equal(h.reserved.length,1,'reserved uncertain input is never silently requeued')
})

const guardStart=source.indexOf("          // An enqueue racing prompt completion")
const guardEnd=source.indexOf('          const snapshot = userQueueSnapshot(event)',guardStart)
assert.ok(guardStart>=0&&guardEnd>guardStart,'driver execution guard remains discoverable')
const notifyGuard=new Function('event','state','active','close',source.slice(guardStart,guardEnd))

test('unrelated execution before auto-run event cannot inherit active steering approvals',()=>{
 const h=setup();h.active.requestId='root';h.active.background={started(){throw Error('unrelated request received tools')}}
 h.active.steeringIds.set('input','queued')
 notifyGuard({type:'execution_started',value:{request_id:'unrelated'}},h.state,h.active,async()=>{})
 assert.equal(h.active.signal.aborted,true)
 assert.equal(h.notifies[0][0],'session/cancel')
})

test('auto-run event closes ownership even if notification arrives before execution_started',()=>{
 const h=setup();let closed=0
 notifyGuard({type:'user_input_run_started',value:{generation:'g',request_id:'auto'}},h.state,h.active,async()=>{closed++})
 assert.equal(h.active.signal.aborted,true);assert.equal(h.active.steeringOpen,false);assert.equal(closed,1)
})

const terminalEnd=source.indexOf("          if (event.type === 'goal_snapshot'",guardEnd)
const observeTerminal=new Function('event','state','active','userQueueSnapshot',source.slice(guardEnd,terminalEnd))

test('queue acceptance is not confirmation; only matching terminal input state confirms delivery',()=>{
 const h=setup();h.state.steering.accept=()=>{};h.active.steeringIds.set('owned','pending')
 observeTerminal({type:'user_input_queue_changed',value:{snapshot:{sessionId:'peri',generation:'g',items:[{inputId:'owned',state:'queued'}],terminalItems:[{inputId:'other',state:'delivered'}]}}},h.state,h.active,userQueueSnapshot)
 assert.equal(h.active.steeringIds.get('owned'),'pending')
 observeTerminal({type:'user_input_queue_changed',value:{snapshot:{sessionId:'peri',generation:'g',items:[],terminalItems:[{inputId:'owned',state:'delivered'}]}}},h.state,h.active,userQueueSnapshot)
 assert.equal(h.active.steeringIds.get('owned'),'delivered')
})

test('real driver rejects callback queued behind prompt settlement',async()=>{
 const h=setup();h.handler(h);h.active.steeringOpen=false;await h.active.steeringTail
 assert.equal(h.calls.length,0);assert.ok(h.active.steeringError)
})
