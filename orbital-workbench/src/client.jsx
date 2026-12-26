import React, { useSyncExternalStore } from 'react'
import { zh, en } from './locale'
import { Icon, MothershipMark, Wing } from './icons'
import { alignDockHeader } from './header'
import { Fleet } from './fleet'
import { Reply } from './reply'
import { presetNames } from './turn'

export const inject = ['slots', 'locale', 'theme', 'sessions', 'connection', 'sidebarRight', 'remote', 'remote.agentPresets']
const namespace = 'mothership.orbital'
const maxSceneLength = 'data:image/webp;base64,'.length + Math.ceil(1024 * 1024 / 3) * 4

function consoleOrigin() {
  const url = URL.parse(window.__MOTHERSHIP_WORKBENCH__?.consoleUrl)
  return url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.origin : null
}

function ConsoleMark() {
  const [logo, setLogo] = React.useState(null)
  React.useLayoutEffect(() => {
    // Only DSH owns the brand slots. Mirror its validated inline image, never
    // a URL from a presentation event. The rail can replace its mark on collapse.
    const slots = '[data-slot="sidebar.brand.mark"], [data-slot="conversation.hero.brand.mark"]'
    function sync() {
      const image = document.querySelector(`:is(${slots}) > img[src^="data:image/png;base64,"]`)
      setLogo(image?.getAttribute('src') ?? null)
    }
    const observer = new MutationObserver(sync)
    for (const mark of document.querySelectorAll(slots)) {
      observer.observe(mark.closest('[data-window-drag]') ?? mark,
        { subtree: true, childList: true, attributeFilter: ['src'] })
    }
    sync()
    return () => observer.disconnect()
  }, [])
  return logo ? <img src={logo} width="18" height="18" alt=""/> : <MothershipMark size={18}/>
}

export function apply(ctx) {
  const origin = consoleOrigin()
  if (!origin) return
  ctx.effect(() => ctx.locale.register(namespace, { zh, en }))
  const t = ctx.locale.bind(namespace)
  const listeners = new Set()
  const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn) }
  let state = { name: '', device: '', quiet: false }
  const snapshot = () => state
  function update(next) {
    state = next
    for (const fn of listeners) fn()
  }
  ctx.on('theme/change', () => update({ ...state }))
  ctx.effect(() => {
    const style = document.createElement('style')
    style.dataset.plugin = namespace
    style.textContent = ORBITAL_STYLES
    document.head.append(style)
    const root = document.documentElement
    let scene
    function receive(event) {
      const { name, device, visualTheme, themeKey } = event.detail ?? {}
      // The host owns the palette and scene. The key only selects our extra artwork.
      const theme = visualTheme?.themeApiVersion === 1 ? visualTheme : null
      root.toggleAttribute('data-orbital', !!theme && themeKey === 'orbital-theme')
      if (scene !== theme?.scene) {
        scene = theme?.scene
        // Never interpolate a remote URL or CSS from a window event.
        if (typeof scene === 'string' && scene.length <= maxSceneLength &&
            /^data:image\/(?:webp|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(scene)) {
          root.style.setProperty('--orb-deck', `url("${scene}")`)
        } else {
          root.style.removeProperty('--orb-deck')
        }
      }
      const nextName = typeof name === 'string' ? name : ''
      const nextDevice = typeof device === 'string' ? device : ''
      if (state.name !== nextName || state.device !== nextDevice) update({ ...state, name: nextName, device: nextDevice })
    }
    window.addEventListener('mothership:presentation', receive)
    window.dispatchEvent(new Event('mothership:presentation-request'))
    return () => {
      window.removeEventListener('mothership:presentation', receive)
      root.removeAttribute('data-orbital')
      root.style.removeProperty('--orb-deck')
      style.remove()
    }
  })
  const subscribeLocale = listener => ctx.locale.subscribe(listener)
  function useLocale() {
    useSyncExternalStore(subscribeLocale, () => ctx.locale.getSnapshot().active)
  }
  function Tools({ hero }) {
    useLocale()
    const { quiet } = useSyncExternalStore(subscribe, snapshot)
    const tools = React.useRef(null)
    React.useLayoutEffect(() => {
      if (!hero) return alignDockHeader(tools.current)
    }, [hero])
    const dark = ctx.theme.getTheme().active.id === 'dark'
    const mode = t(dark ? 'light' : 'dark')
    const scene = t(quiet ? 'show' : 'hide')
    return <div className="orb-tools" ref={tools}>
      <a href={origin} target="_blank" rel="noopener noreferrer" aria-label={t('home')} title={t('home')}>
        <ConsoleMark/><span>{t('home')}</span>
      </a>
      {hero && <button type="button" aria-pressed={!quiet} title={scene} aria-label={scene}
        onClick={() => update({ ...state, quiet: !quiet })}><Icon name="orbit"/></button>}
      <button type="button" title={mode} aria-label={mode} onClick={() => ctx.theme.setTheme(dark ? 'light' : 'dark')}>
        <Icon name={dark ? 'sun' : 'moon'}/>
      </button>
    </div>
  }
  const presetName = presetNames(ctx)
  function TurnByline(props) {
    useLocale()
    return <Reply {...props} t={t} presetName={presetName}/>
  }
  ctx.inject(['modelDirectories'], scope => {
    const name = 'conversation.chat.turnTail'
    scope.slots.inject(name, () => scope.slots.register({
      name, id: namespace,
      inject: sessionId => ({ hooks: { orbitalModels: scope.modelDirectories.directoryFor(sessionId).store } }),
    }, TurnByline))
  })
  function SessionTools() {
    return <Tools hero={false}/>
  }
  function Deck() {
    const { name, quiet } = useSyncExternalStore(subscribe, snapshot)
    return <div className="orb-deck" data-quiet={quiet}>
      <Tools hero/>
      {!quiet && <div className="orb-window" aria-hidden="true"/>}
      <h1 className="orb-welcome"><Wing/><span title={name}>{name ? t('welcome', { name }) : t('hello')}</span><Wing/></h1>
    </div>
  }
  // The native composer stays at a stable React child index in every phase.
  function Frame({ hero, children }) {
    useLocale()
    return <>
      {hero ? <Deck/> : null}
      {children}
      {hero ? <Fleet ctx={ctx} t={t}/> : null}
    </>
  }
  function Berth({ wide }) {
    useLocale()
    const { device, quiet } = useSyncExternalStore(subscribe, snapshot)
    return wide ? <a className="orb-berth" data-quiet={quiet} href={origin} target="_blank" rel="noopener noreferrer">
      <Icon name="cloud"/><span>{device || t('home')}</span><Icon name="next"/>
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
