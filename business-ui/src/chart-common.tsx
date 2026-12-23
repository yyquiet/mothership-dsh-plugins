import * as React from 'react'
import type { JSONValue } from './contract'
import type { LocalState } from './data-card-common'

// High-contrast, light/dark paired series palette (WCAG >= 4.5:1 on both light and dark cards).
export const SERIES_PALETTE = [
  'light-dark(#1d55c6, #6397f7)',
  'light-dark(#0e8a6b, #3fd0a5)',
  'light-dark(#c86d06, #f2b44b)',
  'light-dark(#c32e39, #f37079)',
  'light-dark(#6d4aff, #a78bfa)',
  'light-dark(#0881a3, #38bdf8)',
  'light-dark(#be185d, #f472b6)',
  'light-dark(#52860a, #a3e635)',
  'light-dark(#d44b08, #fb923c)',
  'light-dark(#4338ca, #818cf8)',
  'light-dark(#0f766e, #2dd4bf)',
  'light-dark(#86198f, #e879f9)',
]

export function svgKeyDown(
  e: React.KeyboardEvent<SVGGElement>,
  index: number,
  count: number,
  disabled: boolean,
  select: (index: number) => void,
) {
  if (disabled || count <= 0) return
  const next = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? Math.min(count - 1, index + 1)
    : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? Math.max(0, index - 1)
    : e.key === 'Home' ? 0
    : e.key === 'End' ? count - 1
    : e.key === 'Enter' || e.key === ' ' ? index
    : null
  if (next === null) return
  e.preventDefault()
  e.currentTarget.ownerSVGElement?.querySelectorAll<SVGGElement>('[role="button"]')[next]?.focus()
  select(next)
}

const precise = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 17 })
export const numberLabel = (n: number) => n !== 0 && Math.abs(n) < 0.0001 ? String(n) : precise.format(n)

// Use integral step indices instead of accumulating decimal steps. A narrow
// range around a large baseline needs an explicit offset to keep ticks distinct.
export function lineAxis(values: number[], includeZero = false) {
  let min = Math.min(...values), max = Math.max(...values)
  if (includeZero) {
    min = Math.min(0, min)
    max = Math.max(0, max)
  }
  if (min === max) {
    if (min < 0) max = 0
    else { min = 0; max ||= 1 }
  }
  const offset = !includeZero && max - min < Math.max(Math.abs(min), Math.abs(max)) / 10000 ? min : 0
  const rough = Math.max(Number.MIN_VALUE, (max - min) / 5)
  const unit = Math.max(Number.MIN_VALUE, 10 ** Math.floor(Math.log10(rough)))
  const step = ([1, 2, 2.5, 5].find(n => n * unit >= rough) ?? 10) * unit
  const first = Math.floor((min - offset) / step), last = Math.ceil((max - offset) / step)
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => {
    const value = Number(((first + i) * step).toPrecision(7))
    const label = Math.abs(value) >= 1e7 || (value && Math.abs(value) < 0.001) ? value.toExponential() : String(value)
    return { value, label, ratio: i / (last - first) }
  })
  return { offset, ticks, ratio: (v: number) => ((v - offset) / step - first) / (last - first) }
}

// The CSS track and PNG canvas use the same fractions, including zero-width bars.
export function horizontalBarScale(values: number[]) {
  const min = Math.min(0, ...values), max = Math.max(0, ...values), span = max - min || 1
  return {
    zero: -min / span,
    mixed: min < 0 && max > 0,
    left: (v: number) => (Math.min(0, v) - min) / span,
    width: (v: number) => Math.abs(v) / span,
  }
}

export function useContainerWidth(initial = 480) {
  const observer = React.useRef<ResizeObserver | null>(null)
  const [width, setWidth] = React.useState(initial)
  // An empty chart has no plot node until its first data arrives.
  const ref = React.useCallback((node: HTMLDivElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!node || typeof ResizeObserver === 'undefined') return
    observer.current = new ResizeObserver(([entry]) => setWidth(Math.max(200, Math.floor(entry.contentRect.width))))
    observer.current.observe(node)
  }, [])
  return { ref, width }
}

export function AxisLabels({ labels, x, width, left, right, spacing }: {
  labels: string[]; x(index: number): number; width: number; left: number; right: number; spacing: number
}) {
  const count = labels.length
  const slots = Math.min(count, Math.max(2, Math.floor((right - left) / spacing) + 1))
  const indices = Array.from({ length: slots }, (_, i) => Math.round(i * (count - 1) / Math.max(1, slots - 1)))
  return <div className="bd-axis-labels" aria-hidden="true" style={{ position: 'relative', width, height: '1.6em', fontSize: '.85em', color: 'var(--muted)' }}>
    {indices.map((i, j) => {
      const center = x(i)
      const start = j ? (x(indices[j - 1]) + center) / 2 : 0
      const end = j < slots - 1 ? (center + x(indices[j + 1])) / 2 : width
      const half = Math.min(center - start, end - center)
      return <span key={i} title={labels[i]} style={{ position: 'absolute', left: center - half, width: 2 * half,
        boxSizing: 'border-box', paddingInline: 2, textAlign: 'center', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{labels[i]}</span>
    })}
  </div>
}

// The plot wrapper scrolls horizontally rather than shrinking adjacent hit areas into each other.
export const minBand = 24

const noHidden: JSONValue[] = []
export function useLegend(key: string, local: LocalState) {
  const stored = local.values[key]
  const hidden = Array.isArray(stored) ? stored : noHidden
  function toggle(index: number) {
    local.update(key, hidden.includes(index) ? hidden.filter(i => i !== index) : [...hidden, index])
  }
  return { hidden, toggle }
}

// Split exactly at neighbouring midpoints and cap the outer edges at the plot margins.
export function lineHitArea(center: number, step: number, index: number, count: number) {
  const before = count > 1 && index === 0 ? 16 : step / 2
  const after = count > 1 && index === count - 1 ? 16 : step / 2
  return { x: center - before, width: before + after }
}
