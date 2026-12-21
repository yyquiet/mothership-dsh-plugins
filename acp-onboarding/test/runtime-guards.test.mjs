import assert from 'node:assert/strict'
import test from 'node:test'
import { awaitLiveSession } from '../src/runtime-guards.ts'

test('startup wait returns the live object once available and stops polling', async () => {
  const live = {}
  let calls = 0
  assert.equal(await awaitLiveSession(() => ++calls === 2 ? live : undefined), live)
  assert.equal(calls, 2)
})

test('a missing live session fails closed and cancellation stops the wait', async () => {
  let calls = 0
  assert.equal(await awaitLiveSession(() => { calls++ }), undefined)
  assert.equal(calls, 3)
  const controller = new AbortController()
  const pending = awaitLiveSession(() => assert.fail('read after cancellation'), controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
})
