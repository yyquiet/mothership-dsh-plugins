import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { canSelect, readAgents } from './agents'
import { Icon } from './icons'

function useSnapshot(source) {
  return useSyncExternalStore(source.subscribe, source.getSnapshot)
}

// Keep the same list mounted during a successful refresh, but never display
// an expired grant while waiting on a slow or disconnected host.
function useInventory(ctx, publish) {
  const refresh = useRef(null)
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
      if (!navigator.onLine) {
        stop()
        publish([])
        return
      }
      if (document.hidden) return
      const request = current = new AbortController()
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)])
      const result = await readAgents(ctx, signal).catch(() => null)
      if (request.signal.aborted || document.hidden) return
      clearTimeout(expire)
      if (result?.items.length) publish(result.items)
      else flushSync(() => publish([]))
      const lease = result?.lease ?? 30000
      expire = setTimeout(() => publish([]), lease)
      renew = setTimeout(load, Math.max(1000, Math.floor(lease * 0.8)))
    }
    function visibility() {
      if (!document.hidden) return load()
      stop()
      // React may defer a render in a background tab. Drop the cards before
      // returning from visibilitychange, even if the tab is about to freeze.
      flushSync(() => publish(null))
    }
    const events = ['focus', 'online', 'offline']
    refresh.current = load
    for (const event of events) window.addEventListener(event, load)
    document.addEventListener('visibilitychange', visibility)
    load()
    return () => {
      refresh.current = null
      stop()
      for (const event of events) window.removeEventListener(event, load)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [ctx, publish])
  return refresh
}

export function Fleet({ ctx, t }) {
  const generation = useSnapshot(ctx.connection.generation)
  const sessionId = useSnapshot(ctx.sidebarRight.mounted)
  return generation ? <Cards key={generation.id + ':' + sessionId} ctx={ctx} t={t}
    connection={generation.id} sessionId={sessionId}/> : null
}

function Cards({ ctx, t, sessionId, connection }) {
  const [items, setItems] = useState([])
  const session = useSnapshot(ctx.sessions.list).byId[sessionId]
  const selected = session?.projectionValues?.agentPreset
  const picker = useRef(null)
  const resumeId = useRef(null)
  const checking = useRef(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => () => checking.current?.request.abort(), [])
  const publish = React.useCallback(next => {
    const dialog = picker.current
    // null means suspended. Keep only a focus target, never the old catalog.
    if (dialog?.open && dialog.contains(document.activeElement)) {
      resumeId.current = document.activeElement.dataset.agentId
    }
    const pending = checking.current
    const revoked = pending && !next?.some(item => item.id === pending.id)
    if (revoked) {
      pending.request.abort()
      checking.current = null
      setBusy(false)
    }
    if (!next?.length) setMessage('')
    if (next && (!next.length || revoked)) dialog?.close()
    setItems(next === null && !dialog?.open ? [] : next)
  }, [])
  const refresh = useInventory(ctx, publish)
  useLayoutEffect(() => {
    if (!items || !resumeId.current) return
    const id = resumeId.current
    resumeId.current = null
    const dialog = picker.current
    if (!dialog?.open) return
    const target = [...dialog.querySelectorAll('.orb-card')].find(card => card.dataset.agentId === id)
    if (target) target.focus()
    else dialog.close()
  }, [items])

  async function select(id) {
    if (busy || checking.current || document.hidden || !items) return
    if (!canSelect(ctx, sessionId)) return setMessage('pick')
    const request = new AbortController()
    checking.current = { id, request }
    setBusy(true)
    setMessage('')
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)])
      const fresh = await readAgents(ctx, signal)
      signal.throwIfAborted()
      if (document.hidden || ctx.connection.generation.getSnapshot()?.id !== connection) return
      if (!fresh?.items.some(item => item.id === id)) {
        // A failed check (including 401/403) grants nothing. A partial reply
        // can remove cards but must never re-grant one lost to a newer read.
        flushSync(() => {
          if (!fresh?.items.length) return publish([])
          const allowed = new Set(fresh.items.map(item => item.id))
          setItems(visible => visible.filter(item => allowed.has(item.id)))
          setMessage('unavailable')
        })
        // Start now so load aborts the older catalog before it can publish.
        refresh.current?.()
        return
      }
      if (!canSelect(ctx, sessionId)) return
      // Only the read can be cancelled. Keep an issued native write busy until it settles.
      checking.current = null
      const result = await ctx.remote.agentPresets.select(sessionId, id)
      if (!result.ok || result.value !== id) throw new Error()
      if (!request.signal.aborted) picker.current?.close()
    } catch {
      if (!request.signal.aborted) setMessage('failed')
    } finally {
      if (!request.signal.aborted) {
        checking.current = null
        setBusy(false)
      }
    }
  }
  function card(item) {
    return <button type="button" className="orb-card" key={item.id} data-agent-id={item.id} onClick={() => select(item.id)}
      disabled={busy || !session?.blank} aria-pressed={selected === item.id} title={item.name + '\n' + item.description}>
      <span><strong>{item.name}</strong><small>{item.description}</small></span>
      <i aria-hidden="true"><Icon name="orbit"/></i>
    </button>
  }
  if (items?.length === 0) return null
  const feedback = !items ? t('checking') : !session?.blank ? t('pick') : message ? t(message) : ''
  return <section className="orb-fleet" aria-label={t('agents')}>
    <div hidden={!items}>
      <div className="orb-label"><strong>{t('agents')}</strong>
        <button type="button" onClick={() => picker.current.showModal()}>{t('more')}<Icon name="next"/></button>
      </div>
      <div className="orb-grid">{items?.slice(0, 3).map(card)}</div>
      {feedback && <p role="status">{feedback}</p>}
    </div>
    <dialog ref={picker} className="orb-picker" aria-label={t('agents')}>
      <div className="orb-label"><strong>{t('agents')}</strong>
        <button type="button" aria-label={t('close')} onClick={() => picker.current.close()}><Icon name="close"/></button>
      </div>
      {feedback && <p role="status">{feedback}</p>}
      {items?.map(card)}
    </dialog>
  </section>
}
