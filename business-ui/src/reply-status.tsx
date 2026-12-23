import React, { useEffect, useState } from 'react'

export const SLOW_WAIT_MS = 15_000
export const LONG_WAIT_MS = 60_000

export type WaitStage = 'normal' | 'slow' | 'long'

export function waitStageFor(elapsedMs: number): WaitStage {
  if (elapsedMs >= LONG_WAIT_MS) return 'long'
  if (elapsedMs >= SLOW_WAIT_MS) return 'slow'
  return 'normal'
}

export function statusMessage({ waiting, stage }: { waiting: boolean; stage: WaitStage }): string {
  if (waiting) return '请在输入区处理请求'
  if (stage === 'long') return '已等待较长时间，仍在处理中…'
  if (stage === 'slow') return '响应较慢，仍在处理中…'
  return '正在回复…'
}

function runningClock(since?: number) {
  const now = Date.now()
  return { start: since && since > 0 && since <= now ? since : now, now }
}

export function ReplyStatus({ waiting, since }: {
  waiting: boolean
  since?: number
}) {
  const [clock, setClock] = useState(() => waiting ? null : runningClock(since))
  // Waiting for user input ends the current running interval, including any slow stage.
  if (waiting !== (clock === null)) setClock(waiting ? null : runningClock())
  const stage = clock ? waitStageFor(clock.now - clock.start) : 'normal'

  useEffect(() => {
    if (!clock || stage === 'long') return
    const threshold = stage === 'normal' ? SLOW_WAIT_MS : LONG_WAIT_MS
    const delay = Math.max(0, clock.start + threshold - Date.now())
    const timer = setTimeout(() => setClock(runningClock(clock.start)), delay)
    return () => clearTimeout(timer)
  }, [clock, stage])

  const text = statusMessage({ waiting, stage })

  return <div className="bui-progress" data-stage={stage} data-waiting={waiting || undefined} role="status">
    {waiting ? (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="8" cy="8" r="6.2"/><path d="M8 5v3.5M8 11h.01"/>
      </svg>
    ) : (
      <span className="bui-typing-dots" aria-hidden="true"><i /><i /><i /></span>
    )}
    <span>{text}</span>
  </div>
}
