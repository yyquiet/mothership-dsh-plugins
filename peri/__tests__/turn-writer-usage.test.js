import test from 'node:test'
import assert from 'node:assert/strict'
import { TurnWriter } from '../dist/0.3.3/turn-writer.js'

function setup() {
  const events=[], frames=[]
  const writer=new TurnWriter({session:{append(type,data){events.push({type,data});return {seq:events.length}}},turn:1,route:{provider:'p',model:'m'},cwd:'/',live:{start(){return 'a'+events.length},frame(frame){frames.push(frame)}}})
  return {writer,events,frames}
}
test('authoritative native usage preserves cache writes and reasoning across rejected retries',()=>{
  const {writer,events,frames}=setup()
  const native={inputTokens:20,outputTokens:10,cacheReadTokens:30,cacheWriteTokens:40,reasoningTokens:7,totalTokens:100}
  assert.equal(writer.nativeUsage(native,'attempt-1'),true)
  assert.equal(writer.nativeUsage(native,'attempt-1'),false)
  assert.equal(writer.nativeUsage(native,'attempt-2'),true)
  writer.finish()
  const message=events.find(e=>e.type==='assistant/message')
  assert.deepEqual(message.data.usage,{inputTokens:40,outputTokens:20,cacheReadTokens:60,cacheWriteTokens:80,reasoningTokens:14,totalTokens:200})
  assert.equal(frames.filter(f=>f.chunk?.type==='usage').length,1)
})

test('native and ACP paths share request identity deduplication',()=>{
 const {writer,events}=setup()
 assert.equal(writer.nativeUsage({inputTokens:40,outputTokens:10,cacheReadTokens:60,totalTokens:110},'same'),true)
 writer.update({sessionUpdate:'usage_update',_meta:{requestId:'same',inputTokens:100,outputTokens:10,cacheReadTokens:60}})
 writer.finish()
 assert.equal(events.find(e=>e.type==='assistant/message').data.usage.totalTokens,110)
})

const usage=id=>({sessionUpdate:'usage_update',_meta:{requestId:id,inputTokens:100,outputTokens:10,cacheReadTokens:60}})
test('native assistant message and stream carry disjoint usage only once',()=>{
  const {writer,events,frames}=setup()
  writer.update({sessionUpdate:'agent_message_chunk',content:{text:'ok'}})
  writer.update(usage('r'))
  writer.update(usage('r'))
  writer.finish()
  const messages=events.filter(e=>e.type==='assistant/message')
  assert.equal(messages.length,1)
  assert.deepEqual(messages[0].data.usage,{inputTokens:40,outputTokens:10,totalTokens:110,cacheReadTokens:60,cacheWriteTokens:0})
  assert.equal(frames.filter(f=>f.chunk?.type==='usage').length,1)
})
test('late tool usage gets one accounting step and distinct retries are summed',()=>{
  const {writer,events}=setup()
  writer.update({sessionUpdate:'tool_call',toolCallId:'t',kind:'other',status:'completed',rawOutput:'ok'})
  writer.update(usage('r1'));writer.update(usage('r2'));writer.update(usage('r1'))
  writer.finish()
  const messages=events.filter(e=>e.type==='assistant/message')
  assert.equal(messages.length,2)
  assert.equal(messages[0].data.usage,undefined)
  assert.deepEqual(messages[1].data.usage,{inputTokens:80,outputTokens:20,totalTokens:220,cacheReadTokens:120,cacheWriteTokens:0})
  writer.finish()
  assert.equal(events.filter(e=>e.type==='assistant/message').length,2)
})
