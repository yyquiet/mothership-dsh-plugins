import * as React from 'react'
import { Copy } from './copy'
import type { Card } from './message-classifier'
import type { CardProps } from './contract'

interface BodyMarkdownProps {
  TableCard?: React.ComponentType<CardProps>
  text: string
  cards: Card[]
  streaming: boolean
  sessionId: string
  blockKey: string
  Fence?: React.ComponentType<any>
  MarkdownText: React.ComponentType<any>
  t?: (key: string) => string
}

type FenceInfo = { lang: string; code: string; streaming: boolean; meta?: string }
export interface MarkdownHost {
  MarkdownDelegateProvider: React.ComponentType<any>
  useMarkdownDelegate(): { renderCode?: (info: FenceInfo) => React.ReactNode }
  FenceCodeBlock: React.ComponentType<any>
  FenceMathBlock: React.ComponentType<any>
}
export const MarkdownHostContext = React.createContext<MarkdownHost | undefined>(undefined)

// Keep keys short even when the message itself contains many marker examples.
function slotPrefix(text: string) {
  if (!text.includes('bui:')) return 'bui:'
  const used = new Set(text.match(/bui:\d+/g))
  let id = 0
  while (used.has(`bui:${id}`)) id++
  return `bui:${id}:`
}

function WithCards({ host, slots, labels, children }: React.PropsWithChildren<{
  host: MarkdownHost; slots: Map<string, React.ReactNode>; labels: object
}>) {
  const { MarkdownDelegateProvider, useMarkdownDelegate, FenceCodeBlock, FenceMathBlock } = host
  const delegate = useMarkdownDelegate()
  function renderCode(info: FenceInfo) {
    if (info.lang === 'bui-card') {
      // Optional indentation before a footnote label can survive in the code value.
      // Only normalize generated keys; pass original examples through unchanged.
      const slot = slots.get(info.code.trimStart())
      if (slot !== undefined) return slot
    }
    if (delegate.renderCode) return delegate.renderCode(info)
    if (!info.streaming && info.lang === 'math') return <FenceMathBlock code={info.code} />
    return <FenceCodeBlock lang={info.lang} code={info.code} streaming={info.streaming} labels={labels} />
  }
  return <MarkdownDelegateProvider {...delegate} renderCode={renderCode}>{children}</MarkdownDelegateProvider>
}

const unavailable = <p className="bui-openui-state" data-business-card="openui" data-state="error" role="status">无法显示这张卡片。</p>
class FenceBoundary extends React.Component<{ code: string; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidUpdate(previous: Readonly<{ code: string }>) {
    if (this.state.failed && previous.code !== this.props.code) this.setState({ failed: false })
  }
  render() { return this.state.failed ? unavailable : this.props.children }
}

export function BodyMarkdown({ text, cards, streaming, sessionId, blockKey, Fence, TableCard, MarkdownText, t }: BodyMarkdownProps) {
  const labels = React.useMemo(() => ({
    code: {
      copyLabel: t?.('copy') ?? '复制', copiedLabel: t?.('copied') ?? '已复制',
      toolbarLabels: {
        codeLabel: t?.('codeBlock.title') ?? '代码', wrapLabel: t?.('codeBlock.wrap') ?? '自动换行',
        unwrapLabel: t?.('codeBlock.unwrap') ?? '取消自动换行',
      },
    },
    footnotes: t?.('markdown.footnotes') ?? '脚注',
  }), [t])
  const markdown = (value: string, index: number) => <MarkdownText key={`text:${index}`} text={value}
    streaming={streaming} labels={labels} textInteractionSource={false} />
  const host = React.useContext(MarkdownHostContext)
  const parts: React.ReactNode[] = []
  let cursor = 0, start = 0, pending = '', marker = ''
  let slots: Map<string, React.ReactNode> | undefined
  function flush(end: number) {
    const value = pending + text.slice(cursor, end)
    if (host && slots) {
      parts.push(<WithCards key={`doc:${start}`} host={host} slots={slots} labels={labels.code}>{markdown(value, start)}</WithCards>)
      slots = undefined
      pending = ''
    } else if (value.trim()) parts.push(markdown(value, start))
  }
  function openUI({ index, code, closed }: Extract<Card, { kind: 'openui' }>) {
    const key = `openui:${index}`
    if (!closed) return <p key={key} className="bui-openui-state" data-business-card="openui" data-state={streaming ? 'streaming' : 'incomplete'} role="status">
      {streaming && <span className="bui-spinner" aria-hidden="true" />}
      <span>{streaming ? '正在生成卡片…' : '卡片内容不完整，无法显示。'}</span>
    </p>
    return <FenceBoundary key={key} code={code}>
      <div data-text-interaction-exclude="" data-business-card="openui">
        {Fence ? <Fence sessionId={sessionId} blockKey={blockKey} index={index} code={code} streaming={streaming} /> : unavailable}
      </div>
    </FenceBoundary>
  }
  for (const card of cards) {
    if (card.kind === 'table' && !TableCard) continue
    if (host && card.kind === 'openui' && card.continuation !== undefined) {
      // Let the host parse the whole container/document. The delegated fence
      // contains only a slot key absent from the source, never the program.
      slots ??= new Map()
      marker ||= slotPrefix(text)
      const key = marker + card.index
      slots.set(key, openUI(card))
      const prefix = card.continuation
      pending += text.slice(cursor, card.start) + '```bui-card\n' + prefix + key + '\n' + prefix + '```'
      cursor = card.end
      continue
    }
    flush(card.start)
    start = cursor = card.end
    if (card.kind === 'fields') {
      const cols = card.fields.length === 2 || card.fields.length === 4 ? '2' : undefined
      parts.push(<dl key={card.start} className="bui-fields" data-business-card="fields" data-cols={cols}>
        {card.fields.map(({label, value, code}) => <div key={label}>
          <dt>{label}<Copy label={`复制${label}`} text={() => value} success="已复制值" /></dt>
          <dd>{code ? <code>{value}</code> : value}</dd>
        </div>)}
      </dl>)
    } else if (card.kind === 'table' && TableCard) {
      const id = `table:${card.start}:${blockKey}`
      parts.push(<div key={id} data-business-card="table" data-text-interaction-exclude="">
        <TableCard source={{ kind: 'markdown.table', id, context: { sessionId }, reference: card.table, writable: false }}
          fallback={markdown(text.slice(card.start, card.end), card.start)} />
      </div>)
    } else if (card.kind === 'openui') parts.push(openUI(card))
  }
  if (!cursor) return markdown(text, 0)
  flush(text.length)
  return parts
}
