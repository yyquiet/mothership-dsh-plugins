import * as React from 'react'
import type { Data, JSONValue } from './contract'

export type LocalState = {
  values: Data
  disabled: boolean
  position?: 'inline' | 'sidebar' | 'fullscreen'
  update(key: string, value: JSONValue): void
}

export type CardProps = { title: string; path: string; local: LocalState }
export const inline = (local: LocalState) => !local.position || local.position === 'inline'

export function DownloadIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 2.5v7.5m0 0-3-3m3 3 3-3M2.5 11.5v1a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1"/>
  </svg>
}
