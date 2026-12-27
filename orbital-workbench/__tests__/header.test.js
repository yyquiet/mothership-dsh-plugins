import { expect, test } from 'bun:test'
import { alignDockHeader } from '../src/header'

test('the dock follows its conversation border box and releases the style on unmount', () => {
  const previous = globalThis.ResizeObserver
  let resize, observed, disconnected = false
  globalThis.ResizeObserver = class {
    constructor(callback) { resize = callback }
    observe(node, options) { observed = [node, options.box] }
    disconnect() { disconnected = true }
  }
  try {
    let height = 58
    const vars = new Map()
    const root = { style: { setProperty: vars.set.bind(vars), removeProperty: vars.delete.bind(vars) } }
    const header = {
      closest: selector => selector === '[data-slot="root"]' ? root : {},
      getBoundingClientRect: () => ({ height }),
    }
    const release = alignDockHeader({ closest: () => header })
    const current = () => vars.get('--orb-conversation-header-height')
    expect(observed).toEqual([header, 'border-box'])
    expect(current()).toBe('58px')
    height = 76
    resize()
    expect(current()).toBe('76px')
    height = 0
    resize()
    expect(current()).toBeUndefined()
    height = 57.5
    resize()
    expect(current()).toBe('57.5px')
    release()
    expect(disconnected).toBe(true)
    expect(current()).toBeUndefined()
  } finally {
    if (previous) globalThis.ResizeObserver = previous
    else delete globalThis.ResizeObserver
  }
})

test('missing or embedded header cannot set a frame-wide height', () => {
  expect(alignDockHeader(null)).toBeUndefined()
  const embedded = { closest: selector => selector === '[data-slot="root"]' ? {} : null }
  expect(alignDockHeader({ closest: () => embedded })).toBeUndefined()
})
