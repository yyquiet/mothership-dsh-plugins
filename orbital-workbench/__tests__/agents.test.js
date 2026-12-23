import { expect, test } from 'bun:test'
import { availableAgents, canSelect, readAgents } from '../src/agents'
import { zh, en } from '../src/locale'

const versionId = '12345678-0000-4000-8000-123456789abc'
const id = 'enterprise-' + versionId
const agent = { name: 'A', description: 'Description', versionId, kind: 'agent', current: true, access: 'direct' }
const catalog = { resources: [agent], leaseMs: 30000 }
const roster = { ok: true, value: { presets: [{ id }] } }
const ctx = { remote: { agentPresets: { list: async () => roster } } }

test('only the current directly authorized and loaded version appears', () => {
  expect(availableAgents(catalog, roster)).toEqual([{ id, name: 'A', description: 'Description' }])
  for (const override of [
    { current: false }, { access: 'agent' }, { kind: 'model' }, { versionId: 'invalid' },
    { versionId: versionId.replace('abc', 'def') }, { name: '' }, { description: null },
  ]) expect(availableAgents({ resources: [{ ...agent, ...override }] }, roster)).toEqual([])
  expect(availableAgents({ ...catalog, unavailableKinds: ['agent'] }, roster)).toEqual([])
  expect(availableAgents(catalog, { ok: false })).toEqual([])
  expect(availableAgents(catalog, { ok: true, value: { presets: [{ id, broken: 'invalid' }] } })).toEqual([])
})

test('denied, stale and untraceable responses cannot grant cards', async () => {
  const original = globalThis.fetch
  try {
    for (const [status, body] of [
      [403, { data: catalog, requestId: 'trace' }], [200, { data: catalog }],
      [200, { data: catalog, requestId: 'wrong' }], [200, { data: { ...catalog, leaseMs: 0 }, requestId: 'trace' }],
    ]) {
      globalThis.fetch = async () => Response.json(body, { status, headers: { 'X-Request-Id': 'trace' } })
      expect(await readAgents(ctx, new AbortController().signal)).toBeNull()
    }
    globalThis.fetch = async () => Response.json({ data: catalog, requestId: 'trace' })
    expect((await readAgents(ctx, new AbortController().signal)).items[0].id).toBe(id)
    await expect(readAgents(ctx, AbortSignal.abort())).rejects.toThrow()
  } finally {
    globalThis.fetch = original
  }
})

test('a switch cannot target a background, changed or started session', () => {
  const scope = {
    sidebarRight: { mounted: { getSnapshot: () => 'visible' } },
    sessions: { list: { getSnapshot: () => ({ byId: { visible: { blank: true }, other: { blank: true } } }) } },
  }
  expect(canSelect(scope, 'visible')).toBe(true)
  expect(canSelect(scope, 'other')).toBe(false)
  expect(canSelect(scope, undefined)).toBe(false)
  scope.sessions.list.getSnapshot = () => ({ byId: { visible: { blank: false } } })
  expect(canSelect(scope, 'visible')).toBe(false)
})

test('both native dictionaries keep the same keys and substitutions', () => {
  expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  for (const key in en) expect(en[key].match(/\{\w+\}/g)).toEqual(zh[key].match(/\{\w+\}/g))
})
