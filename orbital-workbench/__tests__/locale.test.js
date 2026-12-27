import { expect, test } from 'bun:test'
import { zh, en } from '../src/locale'

test('both native dictionaries keep the same keys and substitutions', () => {
  expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  for (const key in en) expect(en[key].match(/\{\w+\}/g)).toEqual(zh[key].match(/\{\w+\}/g))
})

test('the native greetings only interpolate a name when one is available', () => {
  for (const messages of [zh, en]) {
    expect(messages.hello.trim()).not.toBe('')
    expect(messages.hello).not.toContain('{')
    expect(messages.welcome.match(/\{\w+\}/g)).toEqual(['{name}'])
  }
})
