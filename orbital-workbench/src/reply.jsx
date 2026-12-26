import React, { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon, MothershipMark } from './icons'
import { replyModels, processRow } from './turn'

// The native process control has no decoration slot. The additive turnTail
// slot owns the completed turn, so portal only its byline into that same turn.
// DSH keeps ownership of the process, streaming text, selection and actions.
export function Reply({ turn, sessionId, useSessions, useOrbitalModels, t, presetName }) {
  const preset = useSessions(state => state.byId[sessionId]?.projectionValues?.agentPreset)
  const anchor = useRef(null)
  const [row, setRow] = useState(null)
  const [agent, setAgent] = useState(null)
  const standard = !preset || preset === 'standard'
  React.useEffect(() => {
    if (standard) return
    let active = true
    presetName(preset).then(name => { if (active) setAgent({ preset, name }) })
    return () => { active = false }
  }, [preset, standard, presetName])
  useLayoutEffect(() => {
    setRow(processRow(anchor.current, turn.turn))
  }, [turn.turn, sessionId])
  const name = standard ? t('general') : (agent?.preset === preset && agent.name) || t('assistant')
  const models = useOrbitalModels(state => replyModels(turn, state.groups))
  return <>
    <span hidden ref={anchor}/>
    {row && createPortal(<div className="orb-reply">
      {standard ? <MothershipMark/> : <span className="orb-craft" aria-hidden="true"><Icon name="orbit"/></span>}
      <strong title={name}>{name}</strong>
      {models && <small title={models}>{models}</small>}
    </div>, row)}
  </>
}
