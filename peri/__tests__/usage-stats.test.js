import test from 'node:test'
import assert from 'node:assert/strict'
import { UsageStats, usageSnapshot, dshUsage } from '../dist/0.3.3/usage-stats.js'

test('normalizes Peri usage_update fields from synthetic model usage', () => {
  assert.deepEqual(usageSnapshot({ sessionUpdate: 'usage_update', used: 1234, size: 200000,
    _meta: { inputTokens: 1234, outputTokens: 56, cacheReadTokens: 1000, requestId: 'r1', model: 'm' } }),
  { inputTokens: 1234, outputTokens: 56, totalTokens: 1290, cacheReadTokens: 1000, cacheWriteTokens: 0,
    requestId: 'r1', model: 'm', contextSize: 200000 })
})

test('converts aggregate Peri input into DSH disjoint TokenUsage', () => {
  assert.deepEqual(dshUsage({ sessionUpdate: 'usage_update', _meta: { inputTokens: 1234, outputTokens: 56, cacheReadTokens: 1000 } }),
    { inputTokens: 234, outputTokens: 56, totalTokens: 1290, cacheReadTokens: 1000, cacheWriteTokens: 0 })
})

test('ignores irrelevant updates and invalid or negative counts', () => {
  assert.equal(usageSnapshot({ sessionUpdate: 'agent_message_chunk', used: 4 }), null)
  assert.deepEqual(usageSnapshot({ sessionUpdate: 'usage_update', used: -5, size: -1, _meta: { inputTokens: NaN } }),
    { inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })
})

test('deduplicates replayed request usage, but accounts distinct retry requests', () => {
  const stats = new UsageStats()
  const u = { sessionUpdate: 'usage_update', _meta: { inputTokens: 10, outputTokens: 2, requestId: 'request-a' } }
  assert.equal(stats.record(u), true)
  assert.equal(stats.record(u), false)
  assert.equal(stats.record({ ...u, _meta: { ...u._meta, requestId: 'request-b' } }), true)
  assert.deepEqual(stats.snapshot(), { requests: 2, inputTokens: 20, outputTokens: 4, totalTokens: 24, cacheReadTokens: 0, cacheWriteTokens: 0 })
  assert.equal(stats.record({ ...u, _meta: { inputTokens: 1 } }), false)
})
