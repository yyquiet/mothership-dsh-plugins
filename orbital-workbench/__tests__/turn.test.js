import { expect, test } from 'bun:test'
import { presetNames, processRow, replyModels } from '../src/turn'

test('only recorded models from this turn appear, once and in route order', () => {
  const turn = routes => ({ data: new Map([['turn-tail', { tokenUsage: { routes } }]]) })
  expect(replyModels({ data: new Map() })).toBe('')
  expect(replyModels(turn([]))).toBe('')
  const history = turn([{ provider: 'first', model: 'mothership' }])
  const catalog = ['second', 'first'].map(id => ({ id, models: [{ id: 'mothership', name: id + ' alias' }] }))
  expect(replyModels(history, catalog)).toBe('first alias')
  expect(replyModels(history, catalog.slice(0, 1))).toBe('')
  expect(replyModels(turn([{ model: 'A' }, { model: 'B' }, { model: 'A' }]))).toBe('A · B')
})

test('the byline never crosses a turn boundary or attaches to an embedded chat', () => {
  const row = (chatTurn, chatFlowKind, previousElementSibling) => ({
    dataset: { chatTurn, chatFlowKind }, previousElementSibling,
  })
  const control = row('1', 'turn-process')
  const anchor = { closest: () => ({ closest: () => true, previousElementSibling: row('1', 'assistant-step', control) }) }
  expect(processRow(anchor, 1)).toBe(control)
  expect(processRow(anchor, 2)).toBeNull()
  expect(processRow({ closest: () => ({ closest: () => null, previousElementSibling: control }) }, 1)).toBeNull()
  expect(processRow({ closest: () => null }, 1)).toBeNull()
})

test('custom assistant labels coalesce roster reads without persisting unavailable names', async () => {
  let calls = 0
  const lookup = presetNames({ remote: { agentPresets: { list: async () => {
    calls++
    if (calls > 1) throw Error('disconnected')
    return { ok: true, value: { presets: [{ id: 'a', name: 'A' }, { id: 'b', broken: 'invalid', name: 'B' }] } }
  } } } })
  expect(await Promise.all(['a', 'b', 'c'].map(lookup))).toEqual(['A', undefined, undefined])
  expect(calls).toBe(1)
  expect(await lookup('a')).toBeUndefined()
})
