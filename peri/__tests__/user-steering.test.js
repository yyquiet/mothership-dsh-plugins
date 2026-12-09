import test from 'node:test'
import assert from 'node:assert/strict'
import { newlyQueued, userQueueSnapshot, UserSteering } from '../dist/0.3.3/user-steering.js'

test('parses actual Peri queue event inputId/state payload', () => {
  const previous = userQueueSnapshot({ type: 'user_input_queue_changed', value: { snapshot: {
    sessionId: 's', generation: 'g1', revision: 1, items: [{ inputId: 'a', content: [], state: 'queued' }],
  } } })
  const next = userQueueSnapshot({ type: 'user_input_queue_changed', value: { snapshot: {
    sessionId: 's', generation: 'g1', revision: 2, items: [{ inputId: 'a', content: [], state: 'queued' }, { inputId: 'b', content: [], state: 'queued' }],
  } } })
  assert.deepEqual(newlyQueued(previous, next), [{ inputId: 'b', content: [], state: 'queued' }])
  assert.equal(userQueueSnapshot({ type: 'execution_started' }), null)
})

test('transport uses exact negotiated Peri methods with stable retry identities', async () => {
  const calls=[]
  const snapshot={ sessionId:'s', generation:'g', revision:0, items:[] }
  const client={ call: async (method,params)=>{calls.push({method,params});return method==='session/input/snapshot'?snapshot:{snapshot}} }
  const steering=new UserSteering(client,'s')
  assert.throws(()=>steering.enqueueRequest({content:[]}), /Refresh/)
  await steering.refresh()
  const enqueue=steering.enqueueRequest({inputId:'i',commandId:'c',content:[{type:'text',text:'steer'}],originalDraft:'steer'})
  await steering.send(enqueue)
  await steering.send(enqueue)
  assert.deepEqual(calls[1],calls[2])
  assert.deepEqual(calls[1], { method:'session/input/enqueue',params:{sessionId:'s',generation:'g',commandId:'c',inputId:'i',content:[{type:'text',text:'steer'}],originalDraft:'steer'}})
  assert.deepEqual(steering.dispatchRequest(['i'],'d').params,{sessionId:'s',generation:'g',commandId:'d',inputIds:['i']})
  assert.deepEqual(steering.takebackRequest('i','t').params,{sessionId:'s',generation:'g',commandId:'t',inputId:'i'})
  assert.throws(()=>steering.accept({...snapshot,generation:'new'}),/generation changed/)
  assert.throws(()=>steering.accept({...snapshot,sessionId:'another'}),/identity mismatch/)
})
