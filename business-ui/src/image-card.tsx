import React, { useEffect, useRef, useState } from 'react'

type LoadImage = (attachment: unknown) => Promise<string>

function useLoadedUrl(attachment: unknown, load: LoadImage) {
  const [result, setResult] = useState<{ attachment: unknown; url?: string }>()
  useEffect(() => {
    let active = true
    load(attachment).then(url => {
      if (active) setResult({ attachment, url })
    }, () => { if (active) setResult({ attachment }) })
    return () => { active = false }
  }, [attachment, load])
  const loading = result?.attachment !== attachment
  const url = loading ? undefined : result?.url
  return { loading, url, fail: () => setResult({ attachment }) }
}

// DSH owns the URL and its session lifetime. Never resolve a model-supplied URL or path.
function Thumb({ attachment, load, number, onOpen }: {
  attachment: unknown; load: LoadImage; number: number; onOpen: (trigger: HTMLButtonElement) => void
}) {
  const { loading, url, fail } = useLoadedUrl(attachment, load)
  const alt = `会话图片 ${number}`
  if (loading) return <span className="bui-img-state bui-img-loading" role="status">正在加载图片…</span>
  if (!url) return <span className="bui-img-state bui-img-error" role="status">{alt} 无法加载</span>
  return <button type="button" className="bui-thumb" aria-label={`放大${alt}`} onClick={e => onOpen(e.currentTarget)}>
    <img src={url} alt={alt} loading="lazy" decoding="async" draggable={false} referrerPolicy="no-referrer" onError={fail} />
    <span className="bui-thumb-pill" aria-hidden="true">
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14M7 5v4M5 7h4"/>
      </svg>
      <span>放大</span>
    </span>
  </button>
}

function LightboxImage({ attachment, load, number, onResolved }: {
  attachment: unknown; load: LoadImage; number: number; onResolved: (url?: string) => void
}) {
  const { loading, url, fail } = useLoadedUrl(attachment, load)
  useEffect(() => { onResolved(url) }, [url, onResolved])
  const alt = `会话图片 ${number}`
  if (loading) return <span className="bui-viewer-status" role="status">正在加载图片…</span>
  if (!url) return <span className="bui-viewer-status" role="status">{alt} 无法加载</span>
  return <img src={url} alt={alt} loading="eager" decoding="async" draggable={false} referrerPolicy="no-referrer" onError={fail} />
}

export function ImageCard({ attachments, load }: { attachments: unknown[]; load: LoadImage }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const drag = useRef<{ x: number; y: number } | null>(null)
  const [selection, setSelection] = useState<{ index: number; attachment: unknown }>()
  const [resolvedUrl, setResolvedUrl] = useState<string>()
  const [scale, setScale] = useState(1)
  const [point, setPoint] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)

  const count = attachments.length
  const index = selection?.index ?? 0
  const active = !!selection && attachments[index] === selection.attachment
  const cols = count === 4 ? 2 : Math.min(count, 3)

  useEffect(() => { if (!active) dialog.current?.close() }, [active])

  function zoom(value: number) {
    const next = Math.min(4, Math.max(1, Math.round(value * 100) / 100))
    setScale(next)
    if (next === 1) {
      setPoint({ x: 0, y: 0 })
      drag.current = null
      setDragging(false)
    }
  }

  function select(i: number) {
    const next = (i + count) % count
    setSelection({ index: next, attachment: attachments[next] })
    setResolvedUrl(undefined)
    setScale(1)
    setPoint({ x: 0, y: 0 })
    drag.current = null
    setDragging(false)
  }

  const zoomPercent = Math.round(scale * 100)

  return <div className="bui-gallery" data-business-card="images" data-cols={cols} data-text-interaction-exclude="">
    {attachments.map((attachment, i) => <Thumb key={i} attachment={attachment} number={i + 1} load={load}
      onOpen={btn => {
        trigger.current = btn
        select(i)
        dialog.current?.showModal()
      }} />)}
    <dialog ref={dialog} className="bui-viewer" aria-label="图片预览"
      onClick={e => { if (e.target === dialog.current) dialog.current?.close() }}
      onClose={() => {
        setSelection(undefined)
        setResolvedUrl(undefined)
        setDragging(false)
        drag.current = null
        if (trigger.current?.isConnected) trigger.current.focus({ preventScroll: true })
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); dialog.current?.close(); return }
        if (count > 1 && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
          event.preventDefault()
          select(index + (event.key === 'ArrowLeft' ? -1 : 1))
        } else if (event.key === '+' || event.key === '=') {
          event.preventDefault(); zoom(scale + 0.5)
        } else if (event.key === '-') {
          event.preventDefault(); zoom(scale - 0.5)
        } else if (event.key === '0') {
          event.preventDefault(); zoom(1)
        }
      }}>
      {active && <>
        <span className="bui-viewer-title">会话图片 {index + 1}{count > 1 ? ` / ${count}` : ''}</span>
        <button type="button" className="bui-viewer-close" aria-label="关闭预览" title="关闭 (Esc)" onClick={() => dialog.current?.close()}>
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="M4.5 4.5 13.5 13.5M13.5 4.5 4.5 13.5"/>
          </svg>
        </button>
        <div className="bui-viewer-stage" data-zoomed={scale > 1 || undefined} data-dragging={dragging || undefined}
          style={{ touchAction: scale > 1 ? 'none' : 'auto' }}
          onClick={e => { if (e.target === e.currentTarget && scale === 1) dialog.current?.close() }}
          onDoubleClick={() => zoom(scale > 1 ? 1 : 2)}
          onWheel={e => { e.preventDefault(); zoom(scale + (e.deltaY < 0 ? 0.25 : -0.25)) }}
          onPointerDown={e => {
            if (scale <= 1) return
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { x: e.clientX - point.x, y: e.clientY - point.y }
            setDragging(true)
          }}
          onPointerMove={e => {
            if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
            setPoint({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y })
          }}
          onPointerUp={() => { drag.current = null; setDragging(false) }}
          onLostPointerCapture={() => { drag.current = null; setDragging(false) }}>
          <span className="bui-viewer-canvas" style={{ transform: `translate(${point.x}px, ${point.y}px) scale(${scale})` }}>
            <LightboxImage attachment={selection.attachment} number={index + 1} load={load} onResolved={setResolvedUrl} />
          </span>
        </div>
        <div className="bui-viewer-controls" role="toolbar" aria-label="图片预览控制">
          {count > 1 && <>
            <button type="button" aria-label="上一张" title="上一张 (←)" onClick={() => select(index - 1)}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 3.5 5.5 8 10 12.5"/></svg>
            </button>
            <span className="bui-viewer-counter" aria-live="polite">{index + 1} / {count}</span>
            <button type="button" aria-label="下一张" title="下一张 (→)" onClick={() => select(index + 1)}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5"/></svg>
            </button>
            <span className="bui-viewer-divider" aria-hidden="true" />
          </>}
          <button type="button" aria-label="缩小" title="缩小 (-)" disabled={scale <= 1} onClick={() => zoom(scale - 0.5)}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14M5 7h4"/></svg>
          </button>
          <button type="button" className="bui-viewer-scale" aria-label="适应窗口" title="重置缩放 (0)" onClick={() => zoom(1)}>{zoomPercent}%</button>
          <button type="button" aria-label="放大" title="放大 (+)" disabled={scale >= 4} onClick={() => zoom(scale + 0.5)}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14M7 5v4M5 7h4"/></svg>
          </button>
          {resolvedUrl && <>
            <span className="bui-viewer-divider" aria-hidden="true" />
            <a className="bui-viewer-download" href={resolvedUrl} download={`image-${index + 1}`} referrerPolicy="no-referrer" aria-label="下载原图" title="下载原图">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 2.5v7.5m0 0-3-3m3 3 3-3M2.5 11.5v1a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1"/>
              </svg>
            </a>
          </>}
        </div>
      </>}
    </dialog>
  </div>
}
