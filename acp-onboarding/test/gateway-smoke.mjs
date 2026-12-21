// Run only inside a disposable DSH Host via host-smoke.mjs --gateway.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { connectionId, profileEnv } from '../src/contract.ts'

function reply(res, codex, model, stream) {
  const usage = { input_tokens: 2, output_tokens: 1 }
  const message = { id: 'msg_123', type: 'message', role: 'assistant', model, usage,
    content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn' }
  const item = { id: 'msg_1122', type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text: 'OK', annotations: [] }] }
  const response = { id: 'resp_123', object: 'response', model, status: 'completed',
    output: [item], usage: { ...usage, total_tokens: 3 } }
  if (!stream) return res.end(JSON.stringify(codex ? response : message))
  res.setHeader('content-type', 'text/event-stream')
  const events = codex ? [
    { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
    { type: 'response.output_item.added', output_index: 0, item: { ...item, content: [] } },
    { type: 'response.output_text.delta', delta: 'OK', output_index: 0, content_index: 0, item_id: item.id },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response },
  ] : [
    { type: 'message_start', message: { ...message, content: [], stop_reason: null } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'OK' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage },
    { type: 'message_stop' },
  ]
  for (const event of events) res.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n')
  res.end()
}

export async function gatewaySmoke(agent, sessionId, rpc) {
  assert(['codex', 'claude'].includes(agent))
  const codex = agent === 'codex'
  const model = codex ? 'gpt-5.4-mini' : 'claude-sonnet-4-6'
  const marker = 'fixture-' + randomUUID()
  const seen = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw || '{}')
    const route = req.url.split('/')[1]
    if (req.url.includes('count_tokens')) return res.end('{"input_tokens":12}')
    assert.equal(codex ? req.headers.authorization : req.headers['x-api-key'], (codex ? 'Bearer ' : '') + 'fixture-' + route)
    // Claude sends a separate no-tools title request derived from the same
    // prompt. Check its route as well, without treating it as a second turn.
    if (body.stream) assert.equal(route, 'second')
    if (body.stream && raw.includes(marker) && (codex || body.tools?.length)) seen.push({ route, model: body.model })
    reply(res, codex, body.model, body.stream)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const ids = []
    let revision
    for (const route of ['first', 'second']) {
      const onboard = (action, id, code) => rpc('dshAcp/onboardAgent', { sessionId, agent, action, id, code })
      const { id } = await onboard('prepare')
      const until = async (phase) => {
        for (let n = 0; n < 600; n++) {
          const view = await onboard('status', id)
          if (view.phase === phase) return view
          if (view.phase === 'failed') throw Error(view.error)
          await delay(300)
        }
        throw Error('Timeout waiting for ' + phase)
      }
      await until('prepared')
      const base = 'http://127.0.0.1:' + server.address().port + '/' + route
      const key = 'fixture-' + route
      assert.equal((await onboard('api', id, JSON.stringify({ mode: 'gateway', base, model, key }))).phase, 'testing')
      const { profile } = await until('configured')
      const profileId = connectionId(agent, profile.ref)
      ids.push(profileId)
      const value = { name: agent + ' ' + route, command: profile.command, args: profile.args,
        runtime: agent, catalogId: connectionId(agent), env: profileEnv(profile) }
      assert(!JSON.stringify([profile, value]).includes(key))
      const saved = await rpc('settings/mutate', { ns: 'mothership-acp-onboarding', ops: [{ op: 'set', path: ['agents', profileId], value }] })
      revision = saved.revision
      const selected = await rpc('dshAcp/onboardingModel', { sessionId, agent, profileId })
      assert.equal(selected, model)
      await rpc('dshAcp/selectBlankSessionModel', { id: sessionId, target: { provider: 'acp-' + profileId, model: selected } })
    }
    assert.notEqual(ids[0], ids[1])
    const remove = 'dshAcp/removeApiConnection'
    assert(Number.isSafeInteger(revision))
    const stale = await rpc(remove, { agentId: ids[1], revision: revision - 1 }, true)
    assert(!stale.ok || !stale.value)
    assert.equal(await rpc(remove, { agentId: ids[0], revision }), true)
    await rpc('session/prompt', { request: { sessionId, requestId: randomUUID(), mode: 'queue',
      content: [{ type: 'text', text: marker }] } })
    for (let n = 0; n < 100 && !seen.length; n++) await delay(300)
    await delay(800)
    assert.deepEqual(seen, [{ route: 'second', model }])
    console.log('DSH and ' + agent + ' sent the test prompt to the selected local gateway using its own key and model.')
  } finally { server.close() }
}
