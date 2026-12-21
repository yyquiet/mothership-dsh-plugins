// Runs against the patched sources in the build checkout. No model calls.
import assert from 'node:assert/strict'
import test from 'node:test'
import { CrossBackendCoordinator } from './src/client/coordinator/cross-backend-coordinator.ts'

const source = { provider: 'acp-antigravity-acp', model: 'gemini-4-hydrogen' }
const target = { provider: 'acp-codex-acp', model: 'gpt-6-luna' }
const snapshot = value => ({ getSnapshot: () => value })

function fixture({ blank = false, active = true, grouped = true } = {}) {
  const calls = []
  const routes = {
    providers: [source.provider, target.provider], historicalProviders: [],
    generations: { [source.provider]: 'a', [target.provider]: 'b' },
  }
  const state = {
    sessions: {
      list: snapshot({ byId: { original: { blank, cwd: '/project' } } }),
      binding: () => ({ session: { projections: { faceOf: name =>
        snapshot(name === 'modelSelection' ? { lastUsed: source, next: source } : 'standard') } } }),
      retainInfo: () => snapshot({ retainedBy: { mainView: Number(active) } }),
      create: async params => { calls.push(['create', params]); return params.sessionId },
    },
    workspaces: {
      list: snapshot({ items: grouped ? [{ workspaceId: 'workspace', sessionIds: ['original'] }] : [] }),
      create: async input => { calls.push(['register', input]); return { workspaceId: 'attached' } },
    },
    remoteAccess: { source: () => snapshot(true) },
  }
  const ctx = {
    get: name => state[name],
    remote: { dshAcp: {
      ownedProviderRoutes: async () => ({ ok: true, value: routes }),
      restoreHandoffSource: async () => { calls.push(['restore']); return { ok: true } },
      selectBlankSessionModel: async (id, selection) => { calls.push(['select', id, selection]); return { ok: true } },
    } },
    uiWorkspace: { openSession: id => calls.push(['open', id]) },
  }
  const handoffs = { begin: async (id, command) => calls.push(['handoff', id, command]) }
  const coordinator = new CrossBackendCoordinator(ctx, snapshot(structuredClone(routes)), handoffs)
  const offer = () => coordinator.offerAgentSwitch('original', target)
  return { coordinator, offer, calls, routes }
}

test('an Agent click in history opens a choice, and cancelling never rewrites the source', async () => {
  const { coordinator, offer, calls } = fixture()
  assert.equal(offer(), true)
  assert.equal(offer(), false)
  const pending = coordinator.getSnapshot().pending
  assert.equal(pending.canHandoff, true)
  assert.deepEqual(pending.ticket.sourceSelection, source)
  assert.deepEqual(pending.ticket.targetSelection, target)
  await coordinator.cancel()
  assert.equal(coordinator.getSnapshot().pending, null)
  assert.deepEqual(calls, [])
})

test('confirmation selects the requested Agent only on the new session, then opens it', async () => {
  const { coordinator, offer, calls } = fixture()
  offer()
  await coordinator.confirm()
  const created = calls[0][1]
  assert.notEqual(created.sessionId, 'original')
  assert.equal(created.workspaceId, 'workspace')
  assert.equal(created.agentPreset, 'standard')
  assert.deepEqual(calls, [['create', created], ['select', created.sessionId, target], ['open', created.sessionId]])
  assert.equal(coordinator.getSnapshot().pending, null)
})

test('handoff waits for explicit confirmation and targets the selected Agent', async () => {
  const { coordinator, offer, calls } = fixture()
  offer()
  const key = coordinator.getSnapshot().pending.ticket.key
  assert.deepEqual(calls, [])
  await coordinator.beginHandoff(key, 'zh')
  assert.deepEqual(calls, [['handoff', 'original', { id: key, kind: 'begin', locale: 'zh', target }]])
})

test('a detached or blank source, stale target, or same Agent cannot trigger a cross-Agent switch', async () => {
  assert.equal(fixture({ active: false }).offer(), false)
  assert.equal(fixture({ blank: true }).offer(), false)
  const { coordinator, offer, calls, routes } = fixture()
  assert.equal(coordinator.offerAgentSwitch('original', source), false)
  offer()
  routes.generations = { ...routes.generations, [target.provider]: 'replacement' }
  await coordinator.confirm()
  assert.deepEqual(calls, [])
})

test('an ungrouped conversation retains its project and target after confirming a blank switch', async () => {
  const { coordinator, offer, calls } = fixture({ grouped: false })
  offer()
  await coordinator.cancel()
  assert.deepEqual(calls, [])
  offer()
  await coordinator.confirm()
  assert.deepEqual(calls[0], ['register', { path: '/project' }])
  const child = calls[1][1]
  assert.equal(child.workspaceId, 'attached')
  assert.equal(child.cwd, undefined)
  assert.deepEqual(calls.slice(2), [['select', child.sessionId, target], ['open', child.sessionId]])
})
