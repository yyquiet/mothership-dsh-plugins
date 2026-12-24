import React, { useSyncExternalStore } from 'react'
import { zh, en, localeRevision } from './locale'
import { Icon, MothershipMark, Wing } from './icons'
import { alignDockHeader } from './header'
import { Fleet } from './fleet'
import { Reply } from './reply'
import { presetNames } from './turn'

export const inject = ['slots', 'locale', 'theme', 'sessions', 'connection', 'sidebarRight', 'remote', 'remote.agentPresets']
const namespace = 'mothership.orbital'

function consoleOrigin() {
  const url = URL.parse(window.__MOTHERSHIP_WORKBENCH__?.consoleUrl)
  return url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.origin : null
}

export function apply(ctx) {
  const origin = consoleOrigin()
  if (!origin) return
  ctx.effect(() => ctx.locale.register(namespace, { zh, en }))
  const t = ctx.locale.bind(namespace)
  const listeners = new Set()
  const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn) }
  let state = null
  let quiet = false
  const snapshot = () => state
  function update(next) {
    state = next
    for (const fn of listeners) fn()
  }
  ctx.on('theme/change', () => { if (state) update({ ...state }) })
  ctx.effect(() => {
    const style = document.createElement('style')
    style.dataset.plugin = namespace
    style.textContent = ORBITAL_STYLES
    const root = document.documentElement
    function receive(event) {
      const data = event.detail
      if (data?.themeKey !== 'orbital-theme' || data.visualTheme?.themeApiVersion !== 1) {
        root.removeAttribute('data-orbital')
        style.remove()
        quiet = false
        update(null)
        return
      }
      if (!style.isConnected) document.head.append(style)
      root.dataset.orbital = ''
      update({ name: data.name, device: data.device })
    }
    window.addEventListener('mothership:presentation', receive)
    window.dispatchEvent(new Event('mothership:presentation-request'))
    return () => {
      window.removeEventListener('mothership:presentation', receive)
      receive({})
    }
  })
  const subscribeLocale = listener => ctx.locale.subscribe(listener)
  function usePresentation() {
    useSyncExternalStore(subscribeLocale, () => localeRevision(ctx.locale.getSnapshot()))
    return useSyncExternalStore(subscribe, snapshot)
  }
  function Tools({ hero }) {
    const tools = React.useRef(null)
    React.useLayoutEffect(() => {
      if (!hero) return alignDockHeader(tools.current)
    }, [hero])
    const dark = ctx.theme.getTheme().active.id === 'dark'
    const mode = t(dark ? 'light' : 'dark')
    const scene = t(quiet ? 'show' : 'hide')
    return <div className="orb-tools" ref={tools}>
      <a href={origin} target="_blank" rel="noopener noreferrer" aria-label={t('home')} title={t('home')}>
        <MothershipMark size={18}/><span>{t('home')}</span>
      </a>
      {hero && <button type="button" aria-pressed={!quiet} title={scene} aria-label={scene}
        onClick={() => { quiet = !quiet; update({ ...state }) }}><Icon name="orbit"/></button>}
      <button type="button" title={mode} aria-label={mode} onClick={() => ctx.theme.setTheme(dark ? 'light' : 'dark')}>
        <Icon name={dark ? 'sun' : 'moon'}/>
      </button>
    </div>
  }
  const presetName = presetNames(ctx)
  function TurnByline(props) {
    return usePresentation() ? <Reply {...props} t={t} presetName={presetName}/> : null
  }
  ctx.inject(['modelDirectories'], scope => {
    const name = 'conversation.chat.turnTail'
    scope.slots.inject(name, () => scope.slots.register({
      name, id: namespace,
      inject: sessionId => ({ hooks: { orbitalModels: scope.modelDirectories.directoryFor(sessionId).store } }),
    }, TurnByline))
  })
  function SessionTools() {
    return usePresentation() ? <Tools hero={false}/> : null
  }
  function Deck({ data }) {
    return <div className="orb-deck" data-quiet={quiet} data-dark={ctx.theme.getTheme().active.id === 'dark'}>
      <Tools hero/>
      {!quiet && <div className="orb-window" aria-hidden="true"/>}
      <h1 className="orb-welcome"><Wing/><span title={data.name}>{data.name ? t('welcome', { name: data.name }) : t('hello')}</span><Wing/></h1>
    </div>
  }
  // The native composer stays at a stable React child index in every phase.
  function Frame({ hero, children }) {
    const data = usePresentation()
    const visible = hero && data
    return <>
      {visible ? <Deck data={data}/> : null}
      {children}
      {visible ? <Fleet ctx={ctx} t={t}/> : null}
    </>
  }
  function Berth({ wide }) {
    const data = usePresentation()
    return data && wide && !quiet ? <a className="orb-berth" href={origin} target="_blank" rel="noopener noreferrer">
      <Icon name="cloud"/><span>{data.device || t('home')}</span><Icon name="next"/>
    </a> : null
  }
  for (const [name, view] of [
    ['conversation.hero.frame', Frame],
    ['conversation.session.header.utilities', SessionTools],
    ['sidebar.footer.action', Berth],
  ]) {
    ctx.slots.inject(name, () => ctx.slots.register({ name, id: namespace, priority: 20 }, view))
  }
}
