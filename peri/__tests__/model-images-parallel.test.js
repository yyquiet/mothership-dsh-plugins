import test from 'node:test'
import assert from 'node:assert/strict'
import { Writable } from 'node:stream'
import { createImageBridge } from '../dist/0.3.3/image-content.js'
import { nativeCompletion, fromWireHistory } from '../dist/0.3.3/native-model.js'
import { forwardSse, toolPolicy } from '../dist/0.3.3/model-relay.js'
import { ToolRejection } from '../dist/0.3.3/tool-rejection.js'
import { ParallelCalls } from '../dist/0.3.3/parallel-calls.js'
const selection = {provider:'test',model:'vision'}
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5XcAAAAASUVORK5CYII='
const ref = {attachmentId:'sha256:test',mediaType:'image/png',bytes:Buffer.from(png,'base64').length,width:1,height:1}
const image = {type:'image_url',image_url:{url:'data:image/png;base64,'+png}}
const calls = [0,1].map(index=>({type:'tool-call',id:'c'+index,name:'Read',arguments:'{"file_path":"x"}'}))
const body = {messages:[{role:'user',content:'hi'}]}
async function complete(chunks, verifyTool=call=>call) {
 const requests=[]
 const llm={async prepareCall(){return {config:selection,async *stream(request){requests.push(request);yield* chunks}}}}
 const frames=[]
 for await (const frame of nativeCompletion({body,tools:[],selection,sessionId:'s',llm,origins:new Map(),verifyTool})) frames.push(frame)
 return {frames,requests}
}
const chunkCalls = calls.map((block,index)=>({type:'block-end',block,index}))
const finish = {type:'finish',reason:{kind:'tool-calls'}}
test('DSH attachment to ACP and wire history preserves original reference and ordering',async()=>{
 let saves=0
 const images=createImageBridge({readImage:async()=>({ref,data:Buffer.from(png,'base64')}),saveImage:async()=>{saves++;return ref}})
 const prompt=await images.prompt([{content:[{type:'text',text:'see'}, {type:'image',attachment:ref}]}])
 assert.deepEqual(prompt,[{type:'text',text:'see'},{type:'image',mimeType:'image/png',data:png}])
 const rows=await fromWireHistory([{role:'user',content:[{type:'text',text:'see'},image]}],selection,new Map(),images)
 assert.deepEqual(rows[0].content,[{type:'text',text:'see'},{type:'image',attachment:ref}]);assert.equal(saves,0)
})
test('new inline image uses authoritative DSH admission; remote and malformed URLs refused',async()=>{
 let saved
 const images=createImageBridge({saveImage:async input=>{saved=input;return ref}})
 assert.deepEqual(await images.content([image]),[{type:'image',attachment:ref}]);assert.equal(saved.mediaType,'image/png');assert.deepEqual(saved.data,Buffer.from(png,'base64'))
 for(const url of ['https://example.com/x.png','file:///etc/passwd','data:image/svg+xml;base64,AAAA','data:image/png;base64,abc']) await assert.rejects(images.content([{type:'image_url',image_url:{url}}]))
 await assert.rejects(createImageBridge().content([image]),/附件服务/)
})
test('image-only prompt works; unsupported attachment is explicit',async()=>{
 const images=createImageBridge({readImage:async()=>({ref,data:Buffer.from(png,'base64')})})
 assert.equal((await images.prompt([{content:[{type:'image',attachment:ref}]}]))[0].type,'image')
 await assert.rejects(images.prompt([{content:[{type:'file',attachment:{}}]}]),/附件类型/)
})
test('native response forwards every tool in same response; next response has no phantom call',async()=>{
 const {frames}=await complete([...chunkCalls,finish]);const emitted=frames.flatMap(f=>f.choices[0]?.delta.tool_calls??[])
 assert.deepEqual(emitted.map(c=>c.id),['c0','c1']);assert.deepEqual(emitted.map(c=>c.index),[0,1])
 const next=await complete([{type:'block-end',index:0,block:{type:'text',text:'done'}},{type:'finish',reason:{kind:'stop'}}]);assert.equal(next.frames.flatMap(f=>f.choices[0]?.delta.tool_calls??[]).length,0)
})
test('native rejection of second call never forwards first',async()=>{
 const result=await complete([...chunkCalls,finish],call=>{if(call.id==='c1')throw new ToolRejection('denied');return call})
 assert.equal(result.requests.length,2);assert.equal(result.frames.flatMap(f=>f.choices[0]?.delta.tool_calls??[]).length,0)
})
test('native incomplete or duplicate calls fail without forwarding',async()=>{
 await assert.rejects(complete([...chunkCalls,{type:'finish',reason:{kind:'max-tokens'}}]),/上限/)
 await assert.rejects(complete([chunkCalls[0],chunkCalls[0],finish]),/重复/)
})
function sse(delta,finish_reason=null){return 'data: '+JSON.stringify({id:'x',choices:[{index:0,delta,finish_reason}]})+'\n\n'}
async function forward(text,check=call=>call){let output='';const response=new Writable({write(chunk,_,cb){output+=chunk;cb()}});await forwardSse(new Response(text),response,check);return output}
const deltas = calls.map((call,index)=>sse({tool_calls:[{index,id:call.id,type:'function',function:{name:call.name,arguments:call.arguments}}]})).join('')
test('legacy SSE supports interleaved indexed calls and rewrites all validated arguments',async()=>{
 const check=call=>({...call,arguments:'{"safe":true}'})
 const output=await forward(deltas+sse({},'tool_calls')+'data: [DONE]\n\n',check)
 assert.match(output,/c0/);assert.match(output,/c1/);assert.equal((output.match(/safe/g)??[]).length,2)
})
test('legacy rejection of any call emits no executable calls',async()=>{
 const output=await forward(deltas+sse({},'tool_calls')+'data: [DONE]\n\n',call=>{if(call.id==='c1')throw new ToolRejection('denied');return call})
 assert.doesNotMatch(output,/tool_calls/);assert.match(output,/denied/)
})
test('legacy truncated SSE never forwards pending calls',async()=>{await assert.rejects(forward(deltas),/完整/);await assert.rejects(forward(deltas+sse({},'length')+'data: [DONE]\n\n'),/完整/)})
test('parallel assembler preserves fragmented argument order and rejects gaps',()=>{
 const batch=new ParallelCalls();batch.add({index:1,id:'b',function:{name:'Read',arguments:'{'}});batch.add({index:0,id:'a',function:{name:'Read',arguments:'{}'}});batch.add({index:1,function:{arguments:'}'}})
 assert.deepEqual(batch.complete().map(c=>c.id),['a','b']);assert.equal(batch.complete()[1].arguments,'{}')
 const invalid=new ParallelCalls();invalid.add({index:1,id:'b',function:{name:'Read'}});assert.throws(()=>invalid.complete())
})
test('reasoning replay requires all tool origins verified for exact current route',async()=>{
 const row={role:'assistant',content:'',reasoning_content:'private route reasoning',tool_calls:calls.map(call=>({id:call.id,type:'function',function:{name:call.name,arguments:call.arguments}}))}
 for (const origins of [new Map(),new Map([['c0',selection]]),new Map(calls.map(call=>[call.id,{provider:'other',model:'other'}]))]) {
  const [message]=await fromWireHistory([row],selection,origins)
  assert.equal(message.content.some(block=>block.type==='reasoning'),false)
  assert.equal(message.content.filter(block=>block.type==='tool-call').length,2)
 }
 const [message]=await fromWireHistory([row],selection,new Map(calls.map(call=>[call.id,selection])))
 assert.equal(message.content[0].type,'reasoning')
})
test('slash command runtime skill normalization stays narrowly pinned',async()=>{
 for (const skill of ['goal','multitask','ultracode']) {
 const rows=[{role:'assistant',content:'',reasoning_content:'',tool_calls:[{type:'function',id:'skill-'+skill,function:{name:'SkillTool',arguments:JSON.stringify({skill_name:skill})}}]}, {role:'tool',tool_call_id:'skill-'+skill,content:'This skill is served by MCP server "peri", uri: skill://builtin/'+skill+'/SKILL.md.\ntext'}]
 const history=await fromWireHistory(rows,selection,new Map());assert.equal(history.length,1);assert.equal(history[0].role,'user')
 }
 assert.equal(toolPolicy([{type:'function',function:{name:'Read'}}],'workspace-write','compact').tools.length,0)
})
test('batch tool allowlist failure does not consume Agent budget',()=>{
 const work={count:0,searchCount:0,searches:new Map()}
 const definitions=['Agent','Read'].map(name=>({type:'function',function:{name}}))
 const policy=toolPolicy(definitions,'workspace-write','multitask',work)
 const agent={id:'a',name:'Agent',arguments:JSON.stringify({subagent_type:'explorer',prompt:'inspect'})}
 assert.throws(()=>policy.batch([agent,{id:'b',name:'Bash',arguments:'{}'}]),ToolRejection);assert.equal(work.count,0)
 assert.equal(policy.batch([agent]).length,1);assert.equal(work.count,1)
})
