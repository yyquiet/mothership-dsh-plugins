import { safeFilename } from './xlsx-export'

export type ChartLegendKey = { label: string; color: string }

function resolveColor(el: HTMLElement, prop: 'color' | 'backgroundColor', fallback: string): string {
  const value = getComputedStyle(el)[prop]
  if (!value || value === 'rgba(0, 0, 0, 0)' || value === 'transparent') {
    const parent = el.parentElement
    return parent ? resolveColor(parent, prop, fallback) : fallback
  }
  return value
}

/** Resolve any CSS color expression (var(), light-dark(), color-mix()) into an actual computed RGB color for Canvas2D. */
function resolveCssColor(host: HTMLElement, expr: string, fallback: string): string {
  if (!expr) return fallback
  const probe = document.createElement('span')
  probe.style.position = 'absolute'
  probe.style.visibility = 'hidden'
  probe.style.pointerEvents = 'none'
  probe.style.color = expr
  host.appendChild(probe)
  try {
    const computed = getComputedStyle(probe).color
    return computed && computed !== 'rgba(0, 0, 0, 0)' ? computed : fallback
  } finally {
    probe.remove()
  }
}

function inlineSvgColors(svg: SVGSVGElement, ink: string, muted: string, bg: string): SVGSVGElement {
  const clone = svg.cloneNode(true) as SVGSVGElement
  const srcNodes = [svg, ...Array.from(svg.querySelectorAll('*'))]
  const dstNodes = [clone, ...Array.from(clone.querySelectorAll('*'))]
  for (let i = 0; i < srcNodes.length; i++) {
    const cs = getComputedStyle(srcNodes[i])
    const dst = dstNodes[i]
    for (const attr of ['fill', 'stroke'] as const) {
      const val = dst.getAttribute(attr)
      if (val && (val === 'currentColor' || val.includes('var(') || val.includes('light-dark('))) {
        const computed = cs[attr]
        if (computed && computed !== 'none') dst.setAttribute(attr, computed)
      }
    }
    if (dst.localName === 'stop') dst.setAttribute('stop-color', cs.stopColor)
    if (dst.tagName.toLowerCase() === 'text') {
      dst.setAttribute('fill', cs.fill && cs.fill !== 'none' ? cs.fill : muted)
      dst.setAttribute('font-family', cs.fontFamily || 'system-ui, -apple-system, sans-serif')
    }
  }
  if (!clone.getAttribute('color')) clone.setAttribute('color', ink)
  if (!clone.style.background) clone.style.background = bg
  return clone
}

/** Snapshot an SVG plot (plus title and legend) to a 2x PNG download. */
export async function downloadSvgChartPng(
  container: HTMLElement,
  title: string,
  keys: ChartLegendKey[],
): Promise<void> {
  const svg = container.querySelector<SVGSVGElement>('svg.bd-plot')
  if (!svg) throw new Error('未找到图表')
  const rect = svg.getBoundingClientRect()
  const width = Math.round(Number(svg.getAttribute('width')) || rect.width)
  const height = Math.round(Number(svg.getAttribute('height')) || rect.height)
  if (!width || !height || width > 4096 || height > 1600) throw new Error('图表尺寸无效')

  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建画布')

  const ink = resolveColor(container, 'color', '#18181b')
  const bg = resolveColor(container, 'backgroundColor', '#ffffff')
  const muted = resolveCssColor(container, 'var(--muted)', ink)

  const pad = 20
  const w = Math.max(380, width)
  const note = container.querySelector('.bd-axis-note')?.textContent
  const headerHeight = (title ? 32 : 8) + (note ? 20 : 0)
  // Snapshot the same sparse labels and slots as the plot before awaiting image decode.
  const labels = Array.from(container.querySelectorAll<HTMLElement>('.bd-axis-labels > span'), el => ({
    text: el.textContent ?? '', x: el.offsetLeft, width: el.offsetWidth,
  }))
  const axisHeight = labels.length ? 22 : 0
  ctx.font = '12.5px system-ui, -apple-system, sans-serif'

  const resolvedKeys = keys.map(key => ({
    label: key.label,
    color: resolveCssColor(container, key.color, ink),
  }))

  let lx = pad
  let ly = headerHeight + height + axisHeight + 24
  const placedLegend = resolvedKeys.map(key => {
    const itemW = Math.min(w - 8, ctx.measureText(key.label).width + 28)
    if (lx > pad && lx + itemW > w + pad) {
      lx = pad
      ly += 22
    }
    const placed = { ...key, x: lx, y: ly }
    lx += itemW
    return placed
  })
  const totalHeight = (resolvedKeys.length ? ly + 18 : headerHeight + height + axisHeight + pad)

  canvas.width = (w + pad * 2) * 2
  canvas.height = totalHeight * 2
  ctx.scale(2, 2)
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w + pad * 2, totalHeight)

  if (title) {
    ctx.fillStyle = ink
    ctx.font = '600 15px system-ui, -apple-system, sans-serif'
    ctx.fillText(title, pad, 24, w)
  }

  if (note) {
    ctx.fillStyle = muted
    ctx.font = '12px system-ui, -apple-system, sans-serif'
    ctx.fillText(note, pad, headerHeight - 6, w)
  }
  const offsetX = pad + Math.floor((w - width) / 2)
  const normalized = inlineSvgColors(svg, ink, muted, bg)
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(normalized)], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    ctx.drawImage(img, offsetX, headerHeight, width, height)
  } finally {
    URL.revokeObjectURL(url)
  }

  if (labels.length) {
    ctx.fillStyle = muted
    ctx.font = '11.5px system-ui, -apple-system, sans-serif'
    ctx.textAlign = 'center'
    for (const label of labels) {
      ctx.fillText(label.text, offsetX + label.x + label.width / 2, headerHeight + height + 14, Math.max(1, label.width - 4))
    }
    ctx.textAlign = 'left'
  }

  if (placedLegend.length) {
    ctx.font = '12.5px system-ui, -apple-system, sans-serif'
    for (const item of placedLegend) {
      ctx.fillStyle = item.color
      ctx.beginPath()
      ctx.arc(item.x + 5, item.y - 4, 4.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = ink
      ctx.fillText(item.label, item.x + 15, item.y, w - 24)
    }
  }

  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('PNG 编码失败')
  const href = URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = href
    link.download = safeFilename(title, '图表', 'png')
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(href), 30_000)
  }
}

/** Snapshot a horizontal CSS bar list directly onto a crisp 2x PNG. */
export async function downloadBarsChartPng(
  container: HTMLElement,
  title: string,
  labels: string[],
  values: number[],
  formatValue: (v: number) => string,
  colorFor: (label: string, value: number) => string,
): Promise<void> {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建画布')

  const ink = resolveColor(container, 'color', '#18181b')
  const bg = resolveColor(container, 'backgroundColor', '#ffffff')
  const accent = resolveCssColor(container, 'var(--ink)', '#1d55c6')
  const trackBg = resolveCssColor(container, 'var(--layer2)', 'rgba(128, 128, 128, 0.14)')

  const w = Math.max(480, Math.min(960, Math.round(container.getBoundingClientRect().width) || 560))
  const pad = 20
  const rowH = 30
  const headerH = title ? 36 : 10
  const h = headerH + labels.length * rowH + pad
  const labelW = Math.min(180, Math.round(w * 0.28))
  const valW = 84
  const trackX = pad + labelW + 12
  const trackW = Math.max(120, w - pad * 2 - labelW - valW - 24)

  const min = Math.min(0, ...values)
  const max = Math.max(0, ...values)
  const span = max - min || 1
  const zeroX = trackX + (-min / span) * trackW

  canvas.width = w * 2
  canvas.height = h * 2
  ctx.scale(2, 2)
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)

  if (title) {
    ctx.fillStyle = ink
    ctx.font = '600 15px system-ui, -apple-system, sans-serif'
    ctx.fillText(title, pad, 24, w - pad * 2)
  }

  ctx.font = '12.5px system-ui, -apple-system, sans-serif'
  for (let i = 0; i < labels.length; i++) {
    const y = headerH + i * rowH
    const v = values[i]
    ctx.fillStyle = ink
    ctx.textAlign = 'left'
    ctx.fillText(labels[i], pad, y + 18, labelW)

    ctx.fillStyle = trackBg
    ctx.fillRect(trackX, y + 8, trackW, 12)

    const bx = trackX + ((Math.min(0, v) - min) / span) * trackW
    const bw = Math.max(1.5, (Math.abs(v) / span) * trackW)
    const rawColor = colorFor(labels[i], v)
    ctx.fillStyle = resolveCssColor(container, rawColor, rawColor.includes('error') ? '#c32e39' : rawColor.includes('warn') ? '#a25d08' : accent)
    ctx.fillRect(bx, y + 8, bw, 12)

    ctx.fillStyle = ink
    ctx.textAlign = 'right'
    ctx.fillText(formatValue(v), w - pad, y + 18, valW)
  }

  if (min < 0 && max > 0) {
    ctx.strokeStyle = ink
    ctx.globalAlpha = 0.45
    ctx.beginPath()
    ctx.moveTo(zeroX, headerH + 4)
    ctx.lineTo(zeroX, headerH + labels.length * rowH - 4)
    ctx.stroke()
    ctx.globalAlpha = 1
  }

  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('PNG 编码失败')
  const href = URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = href
    link.download = safeFilename(title, '图表', 'png')
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(href), 30_000)
  }
}
