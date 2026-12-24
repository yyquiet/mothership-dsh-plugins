import { Button } from './basic'
import * as React from 'react'

type CopyProps = {
  text: () => string
  disabled?: boolean
  label?: string
  title?: string
  buttonText?: string
  className?: string
  success?: string
  failure?: string
  onStatus?: (message: string) => void
}

export function Copy({ text, disabled, label = '复制', title = label, buttonText, className, success = '已复制', failure = '请手动复制', onStatus }: CopyProps) {
  const [status, setStatus] = React.useState('')
  const busy = status === '复制中…'
  React.useEffect(() => {
    if (!status || busy) return
    const timer = setTimeout(() => { setStatus(''); onStatus?.('') }, 2000)
    return () => clearTimeout(timer)
  }, [status, busy, onStatus])
  async function copy() {
    setStatus('复制中…')
    onStatus?.('复制中…')
    try {
      await navigator.clipboard.writeText(text())
      setStatus(success)
      onStatus?.(success)
    } catch {
      setStatus(failure)
      onStatus?.(failure)
    }
  }
  return <span className={`bui-copy${buttonText ? ' bui-copy-labeled' : ''}`}>
    <Button type="button" className={className} aria-label={label} title={status || title} disabled={disabled || busy} onClick={copy}>
      <svg width={buttonText ? 14 : 16} height={buttonText ? 14 : 16} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {status === success ? <path d="m3.5 10 4.3 4.3L16.5 5.6"/> : <><rect x="6.5" y="6.5" width="11" height="11" rx="2.2"/><path d="M13.5 3.8A2 2 0 0 0 11.6 2.5H4.5a2 2 0 0 0-2 2v7.1a2 2 0 0 0 1.3 1.9"/></>}
      </svg>
      {buttonText && <span>{buttonText}</span>}
    </Button>
    {!onStatus && <span role="status">{status}</span>}
  </span>
}
