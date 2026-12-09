import test from 'node:test'
import assert from 'node:assert/strict'
import {nativeCompletion} from '../dist/0.3.3/native-model.js'
import {ToolRejection} from '../dist/0.3.3/tool-rejection.js'
test('native rejected attempts expose authoritative usage with distinct stable IDs',async()=>{
 const reports=[];let count=0
 const usage={inputTokens:10,outputTokens:2,cacheReadTokens:30,cacheWriteTokens:4,reasoningTokens:1,totalTokens:46}
 const llm={async prepareCall(){const attempt=count++;return {config:{},async *stream(){yield {type:'usage',usage};if(attempt===0)yield {type:'block-end',index:0,block:{type:'tool-call',id:'bad',name:'Read',arguments:'{}'}};else yield {type:'block-end',index:0,block:{type:'text',text:'done'}};yield {type:'finish',reason:{kind:attempt===0?'tool-calls':'stop'}}}}}}
 for await(const frame of nativeCompletion({body:{messages:[{role:'user',content:'hi'}]},tools:[],selection:{provider:'test',model:'test'},llm,origins:new Map(),verifyTool(){throw new ToolRejection('rejected')},onUsage:(u,id)=>reports.push({u,id})})){}
 assert.equal(count,2);assert.equal(reports.length,2);assert.notEqual(reports[0].id,reports[1].id);assert.deepEqual(reports.map(x=>x.u),[usage,usage])
})
