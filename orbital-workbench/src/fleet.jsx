import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { canSelect, readAgents } from './agents'
import { Icon } from './icons'

function useSnapshot(source) {
  return useSyncExternalStore(source.subscribe, source.getSnapshot)
}

// Keep the same list mounted during a successful refresh, but never display
// an expired grant while waiting on a slow or disconnected host.
function useInventory(ctx) {
  const [items, setItems] = useState([])
  const [revision, refresh] = React.useReducer(n => n + 1, 0)
  useEffect(() => {
    let current, renew, expire
    function stop() {
      current?.abort()
      clearTimeout(renew)
      clearTimeout(expire)
    }
    async function load() {
      current?.abort()
      clearTimeout(renew)
      if (document.hidden || !navigator.onLine) {
        stop()
        setItems([])
        return
      }
      const request = current = new AbortController()
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)])
      const result = await readAgents(ctx, signal).catch(() => null)
      if (request.signal.aborted) return
      clearTimeout(expire)
      setItems(result?.items ?? [])
      const lease = result?.lease ?? 30000
      expire = setTimeout(() => setItems([]), lease)
      renew = setTimeout(load, Math.max(1000, Math.floor(lease * 0.8)))
    }
    const events = ['focus', 'online', 'offline']
    for (const event of events) window.addEventListener(event, load)
    document.addEventListener('visibilitychange', load)
    load()
    return () => {
      stop()
      for (const event of events) window.removeEventListener(event, load)
      document.removeEventListener('visibilitychange', load)
    }
  }, [ctx, revision])
  return [items, refresh]
}

export function Fleet({ ctx, t }) {
  const generation = useSnapshot(ctx.connection.generation)
  const sessionId = useSnapshot(ctx.sidebarRight.mounted)
  return generation ? <Cards key={generation.id + ':' + sessionId} ctx={ctx} t={t}
    connection={generation.id} sessionId={sessionId}/> : null
}

function Cards({ ctx, t, sessionId, connection }) {
  const [items, refresh] = useInventory(ctx)
  const session = useSnapshot(ctx.sessions.list).byId[sessionId]
  const selected = session?.projectionValues?.agentPreset
  const picker = useRef(null)
  const pending = useRef(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => () => pending.current?.abort(), [])

  async function select(id) {
    if (pending.current) return
    if (!canSelect(ctx, sessionId)) return setMessage('pick')
    const request = pending.current = new AbortController()
    setBusy(true)
    setMessage('')
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)])
      const fresh = await readAgents(ctx, signal)
      signal.throwIfAborted()
      if (document.hidden || ctx.connection.generation.getSnapshot()?.id !== connection || !canSelect(ctx, sessionId)) return
      if (!fresh?.items.some(item => item.id === id)) {
        setMessage('unavailable')
        refresh()
        return
      }
      const result = await ctx.remote.agentPresets.select(sessionId, id)
      if (!result.ok || result.value !== id) throw new Error()
      if (!request.signal.aborted) picker.current?.close()
    } catch {
      if (!request.signal.aborted) setMessage('failed')
    } finally {
      pending.current = null
      if (!request.signal.aborted) setBusy(false)
    }
  }
  function card(item, index) {
    return <button type="button" className="orb-card" key={item.id} onClick={() => select(item.id)}
      disabled={busy || !session?.blank} aria-pressed={selected === item.id} title={item.name + '\n' + item.description}>
      <span><strong>{item.name}</strong><small>{item.description}</small></span>
      <i aria-hidden="true" style={{ backgroundPosition: (index % 6) * 20 + '% center' }} />
    </button>
  }
  if (!items.length) return null
  const feedback = !session?.blank ? t('pick') : message ? t(message) : ''
  return <section className="orb-fleet" aria-label={t('agents')}>
    <div className="orb-label"><strong>{t('agents')}</strong>
      <button type="button" onClick={() => picker.current.showModal()}>{t('more')}<Icon name="next"/></button>
    </div>
    <div className="orb-grid">{items.slice(0, 3).map(card)}</div>
    {feedback && <p role="status">{feedback}</p>}
    <dialog ref={picker} className="orb-picker" aria-label={t('agents')}>
      <div className="orb-label"><strong>{t('agents')}</strong>
        <button type="button" aria-label={t('close')} onClick={() => picker.current.close()}><Icon name="close"/></button>
      </div>
      {feedback && <p role="status">{feedback}</p>}
      {items.map(card)}
    </dialog>
  </section>
}
