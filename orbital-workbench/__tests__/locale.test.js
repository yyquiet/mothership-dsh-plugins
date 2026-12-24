import { expect, test } from 'bun:test'
import { zh, en, localeRevision } from '../src/locale'

test('locale snapshots track copy updates and language switches independently', () => {
  const initial = localeRevision({ active: 'zh', revision: 1 })
  expect(localeRevision({ active: 'zh', revision: 1 })).toBe(initial)
  expect(localeRevision({ active: 'zh', revision: 2 })).not.toBe(initial)
  expect(localeRevision({ active: 'en', revision: 1 })).not.toBe(initial)
  expect(localeRevision({ active: 'zh' })).toBe(localeRevision({ active: 'zh', revision: 0 }))
})

test('both native dictionaries keep the same keys and substitutions', () => {
  expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  for (const key in en) expect(en[key].match(/\{\w+\}/g)).toEqual(zh[key].match(/\{\w+\}/g))
})
