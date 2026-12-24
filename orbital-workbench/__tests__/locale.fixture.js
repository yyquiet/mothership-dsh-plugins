import React from 'react'
import ReactDOM from 'react-dom'
import { createRoot } from 'react-dom/client'

// Only the Locale service notifies React after the initial presentation event.
let revision = 0
let active = 'zh'
let dictionary
let override
let Frame
const listeners = new Set()
const locale = {
  register(namespace, messages) {
    if (namespace !== 'mothership.orbital') throw new Error('Unexpected namespace')
    dictionary = messages
  },
  bind: () => (key, values) => (override?.[key] ?? dictionary[active][key]).replace(/\{(\w+)\}/g, (_, key) => values[key]),
  getSnapshot: () => ({ active, revision }),
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
}
window.replaceCopy = (next, language = active) => {
  active = language
  document.documentElement.lang = active
  override = next
  revision++
  for (const listener of listeners) listener()
}

window.showGreeting = name => window.dispatchEvent(new CustomEvent('mothership:presentation', {
  detail: { themeKey: 'orbital-theme', visualTheme: { themeApiVersion: 1 }, name },
}))

const empty = { subscribe: () => () => {}, getSnapshot: () => null }
window.__MOTHERSHIP_WORKBENCH__ = { consoleUrl: location.origin }
window.__ModuleLoader__ = {
  load({ factory }) {
    const client = factory(id => ({ react: React, 'react-dom': ReactDOM })[id])
    client.apply({
      locale, effect: fn => fn(), on() {}, inject() {},
      theme: { getTheme: () => ({ active: { id: 'light' } }) },
      connection: { generation: empty }, sidebarRight: { mounted: empty },
      slots: {
        inject: (_, fn) => fn(),
        register({ name }, view) { if (name === 'conversation.hero.frame') Frame = view },
      },
    })
    window.showGreeting()
    createRoot(document.querySelector('#root')).render(
      React.createElement(Frame, { hero: true }, React.createElement('textarea')),
    )
  },
}
