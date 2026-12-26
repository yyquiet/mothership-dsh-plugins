import React from 'react'
import { emblem } from './emblem'
import { lucide } from './lucide'

export function MothershipMark({ size }) {
  return <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
    <path fill="currentColor" d={emblem.body}/>
    <path fill="var(--orb-mark, currentColor)" d={emblem.accent}/>
  </svg>
}

const paths = {
  next: 'M9 6l6 6-6 6',
  close: 'M5 5l14 14M5 19L19 5',
  sun: lucide.sun,
  moon: lucide.moon,
  cloud: 'M6 19a5 5 0 0 1-1-10 7 7 0 0 1 13-1 5.5 5.5 0 0 1 0 11z',
}
export function Icon({ name }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    {name === 'orbit' ? <>
      <circle cx="12" cy="12" r="7.6" strokeWidth="1.6" />
      <path d="M7 11a5.4 5.4 0 0 1 5-4.6" strokeWidth="1.5" />
      <path d="M4.8 13.2C-11 28 34 4 18.7 9" stroke="var(--orb-mark, currentColor)" strokeWidth="1.65" />
      <circle cx="20.5" cy="5" r="1.5" fill="var(--orb-mark, currentColor)" stroke="none" />
    </> : <path d={paths[name]} />}
  </svg>
}
export function Wing() {
  return <svg viewBox="0 0 52 18" aria-hidden="true" fill="currentColor">
    <path d="M0 2h48l4 4H8zM16 9h29l4 4H24z"/>
  </svg>
}
