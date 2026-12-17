import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../dist/0.3.3/agent-driver.js'
import { Ledger } from '../dist/0.3.3/ledger.js'
const tempPrefix=join(realpathSync(tmpdir()),'peri-driver-regression-')
const bin=process.env.DSH_PERI_TEST_EXECUTABLE ?? '/data/home/mothership/peri-bridge/runtime/agent-v5.6.5/peri-linux-aarch64/peri'
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5XcAAAAASUVORK5CYII='
const ref={attachmentId:'sha256:driver-image',mediaType:'image/png',bytes:Buffer.from(png,'base64').length,width:1,height:1}

test('full driver projects image-only prompt through native relay and recovers original ACP session',{skip:!existsSync(bin)&&'Set DSH_PERI_TEST_EXECUTABLE to the pinned Peri binary'},async()=>{
 const temp=mkdtempSync(tempPrefix);const cwd=join(temp,'workspace');const stateDir=join(temp,'state');mkdirSync(cwd);mkdirSync(stateDir)
 const oldEnv=Object.fromEntries(['DSH_PERI_EXECUTABLE','DSH_PERI_STATE_DIR','DSH_PERI_WORKSPACE_ROOT'].map(key=>[key,process.env[key]]))
 Object.assign(process.env,{DSH_PERI_EXECUTABLE:bin,DSH_PERI_STATE_DIR:stateDir,DSH_PERI_WORKSPACE_ROOT:cwd})
 const events=[];const requests=[];const policies=[];const saved=[];const session={id:'driver-regression',header:{cwd},snapshotEvents:()=>events,append(type,data){const event={type,data,seq:events.length+1};events.push(event);return event},requestContext(){return events.findLast(e=>e.type==='request/context')?.data}}
 const agent={session,ctx:{get:()=>undefined},inbox:{nextStep:[],nextTurn:[],splice(){}},followup(){}}
 function harness(){
  const handlers=new Map();let dispose
  const ctx={on(name,callback){handlers.set(name,callback)},effect(callback){dispose=callback()},agents:{list:()=>[],withInitiator:(_agent,fn)=>fn()},agentPresets:{presetForSession:()=> 'peri',inspectCompositions:()=>[]},get:()=>undefined,events:{dispatch:()=>[]},logger:{warn(){}},attachments:{readImage:async()=>({ref,data:Buffer.from(png,'base64')}),saveImage:async input=>{saved.push(input);return ref}},
   // This integration exercises the real ACP child, not sandbox implementation. No tools are emitted.
   sandbox:{confine:async (argv,policy)=>{policies.push(policy);return {enforcement:'full',argv}}},llm:{resolveModelInfo:async()=>({context:{contextWindow:200000}}),prepareCall:async selection=>({config:selection,async *stream(request){requests.push(request);yield {type:'block-end',index:0,block:{type:'text',text:'image received'}};yield {type:'finish',reason:{kind:'stop'}}}})}}
  apply(ctx);let disposed;return {step:handlers.get('agent/pre-step'),dispose:()=>disposed??=dispose()}
 }
 let h
 try{
  h=harness()
  await h.step({agent,messages:[{id:'image-1',role:'user',source:{kind:'user'},content:[{type:'image',attachment:ref}]}],turn:1,signal:new AbortController().signal,modelSelection:{provider:'fake',model:'vision'}},()=>assert.fail('native loop must not run'))
  assert.ok(requests.some(request=>request.messages.some(message=>message.content.some(block=>block.type==='image'&&block.attachment===ref))))
  let ledger=new Ledger(join(stateDir,'bindings.sqlite'));const prior=ledger.lookup(cwd,session.id);assert.equal(prior.state,'ready');ledger.close()
  await h.dispose()
  h=harness()
  await h.step({agent,messages:[{id:'image-2',role:'user',source:{kind:'user'},content:[{type:'text',text:'Continue from the prior image.'}]}],turn:2,signal:new AbortController().signal,modelSelection:{provider:'fake',model:'vision'}},()=>assert.fail('native loop must not run'))
  ledger=new Ledger(join(stateDir,'bindings.sqlite'));const recovered=ledger.lookup(cwd,session.id);assert.equal(recovered.peri_id,prior.peri_id);assert.equal(recovered.home_owner,prior.home_owner);assert.notEqual(recovered.owner,prior.owner);assert.equal(recovered.state,'ready');ledger.close()
  const resumed=requests.find(request=>request.tools.length>0&&request.messages.some(message=>message.role==='user'&&message.content.some(block=>block.type==='text'&&block.text==='Continue from the prior image.')))
  assert.ok(resumed)
  assert.ok(resumed.messages.some(message=>message.content.some(block=>block.type==='image'&&block.attachment===ref)),JSON.stringify(resumed.messages))
  assert.equal(saved.length,1);assert.deepEqual(saved[0].data,Buffer.from(png,'base64'))
  session.append('sandbox/mode',{mode:'read-only'})
  await h.step({agent,messages:[{id:'image-3',role:'user',source:{kind:'user'},content:[{type:'text',text:'Continue in read-only mode.'}]}],turn:3,signal:new AbortController().signal,modelSelection:{provider:'fake',model:'vision'}},()=>assert.fail('native loop must not run'))
  ledger=new Ledger(join(stateDir,'bindings.sqlite'));const confined=ledger.lookup(cwd,session.id);assert.equal(confined.peri_id,prior.peri_id);assert.equal(confined.home_owner,prior.home_owner);assert.notEqual(confined.owner,recovered.owner);assert.equal(confined.state,'ready');ledger.close()
  assert.equal(policies.length,3)
  assert.equal(policies[0].workspaceRoot,cwd)
  assert.equal(policies[1].workspaceRoot,cwd)
  assert.deepEqual(policies[2],{mode:'workspace-write',workspaceRoot:join(stateDir,'peri-home',prior.home_owner),additionalWritableRoots:[],sessionId:session.id})
  const readonly=requests.find(request=>request.tools.length>0&&request.messages.some(message=>message.content.some(block=>block.type==='text'&&block.text==='Continue in read-only mode.')))
  assert.ok(readonly.messages.some(message=>message.content.some(block=>block.type==='image'&&block.attachment===ref)))
  assert.equal(saved.length,1)
  // Seed the persisted bridge state to exercise restart scope restoration without
  // loading /multitask's unrelated native skill/background work in this test.
  ledger=new Ledger(join(stateDir,'bindings.sqlite'));ledger.scope(cwd,session.id,confined.owner,'multitask');ledger.close()
  await h.dispose()
  h=harness()
  await h.step({agent,messages:[{id:'scope-4',role:'user',source:{kind:'user'},content:[{type:'text',text:'Inspect restored scope.'}]}],turn:4,signal:new AbortController().signal,modelSelection:{provider:'fake',model:'vision'}},()=>assert.fail('native loop must not run'))
  const scoped=requests.find(request=>request.tools.some(tool=>tool.name==='Agent')&&request.messages.some(message=>message.content.some(block=>block.type==='text'&&block.text==='Inspect restored scope.')))
  assert.ok(scoped)
  assert.ok(scoped.tools.some(tool=>tool.name==='Read'))
  assert.equal(scoped.tools.some(tool=>['Bash','Edit','Write'].includes(tool.name)),false)
  await h.dispose()
 }finally{
  await h?.dispose()
  for(const [key,value] of Object.entries(oldEnv))if(value===undefined)delete process.env[key];else process.env[key]=value
  if(realpathSync(temp).startsWith(tempPrefix))rmSync(temp,{recursive:true})
 }
})
