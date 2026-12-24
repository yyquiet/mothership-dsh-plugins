import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmAutolinkLiteralFromMarkdown } from 'mdast-util-gfm-autolink-literal'
import { gfmFootnoteFromMarkdown } from 'mdast-util-gfm-footnote'
import { gfmStrikethroughFromMarkdown } from 'mdast-util-gfm-strikethrough'
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table'
import { mathFromMarkdown } from 'mdast-util-math'
import { gfmAutolinkLiteral } from 'micromark-extension-gfm-autolink-literal'
import { gfmFootnote } from 'micromark-extension-gfm-footnote'
import { gfmStrikethrough } from 'micromark-extension-gfm-strikethrough'
import { gfmTable } from 'micromark-extension-gfm-table'
import { math } from 'micromark-extension-math'
import type { Code, List, Table } from 'mdast'
import type { Node } from './transcript'

export type MessagePart = { kind: 'text'; index: number; text: string; cards: Card[] } | { kind: 'images'; index: number; attachments: unknown[] }

// Source indices, not display order, identify the occurrences in history.
export function classifyMessage(blocks: NonNullable<Node['data']['blocks']>, enhance: boolean): MessagePart[] {
  const parts: MessagePart[] = []
  blocks.forEach((block, index) => {
    if (block.kind === 'text' && block.text) parts.push({ kind: 'text', text: block.text, index, cards: classifyMarkdown(block.text, enhance) })
    if (block.kind !== 'image' || !block.attachment) return
    const last = parts.at(-1)
    if (last?.kind === 'images' && last.index + last.attachments.length === index) last.attachments.push(block.attachment)
    else parts.push({ kind: 'images', index, attachments: [block.attachment] })
  })
  return parts
}

const triggerNames: Record<string,string> = {
  goal:'继续执行目标', 'agent-message':'收到任务消息', 'team-message':'收到团队消息',
  webhook:'收到外部事件', schedule:'自动化任务',
};
const failures: Record<string,string> = {
  AUTH:'认证失败，请检查 API 密钥。', ACCOUNT_SIGNED_OUT:'已退出账号，任务已停止。',
  ACCOUNT_SIGN_IN_REQUIRED:'请先登录账号。', QUOTA:'当前请求的额度已用尽。',
  ACCOUNT_QUOTA:'当前请求的额度已用尽。', INTERRUPTED:'会话进程退出，回复已中断。',
  TIMEOUT:'请求超时，可稍后重试。', RATE_LIMIT:'请求过于频繁，请稍后再试。',
  DISCONNECTED:'连接已断开，请检查网络或重新连接。', PAYLOAD_TOO_LARGE:'消息内容过大，请精简后重试。',
  CONFIG_ERROR:'模型或服务配置异常，请检查设置。', OUTCOME_UNKNOWN:'操作结果未确认，请刷新核对。',
};
function label(table: Record<string,string>, key?: string) {
  return key && Object.hasOwn(table, key) ? table[key] : undefined;
}

// Host notices are typed events, never inferred from assistant or user text.
export function classifyNotice({ kind, data, location }: Node): { text: string; error?: boolean } | null {
  switch (kind) {
    case 'turn-trigger': {
      const source = data.source?.kind ?? ''
      if (source === 'retry' && !data.content?.length) return { text: '已请求继续生成' }
      if (source === 'subagent-settled' || source === 'tool-jobs' || source === 'cordis-host-runner') return null
      return { text: label(triggerNames, source) ?? '收到执行请求' }
    }
    case 'turn-error': return {
      text: label(failures, data.code) ?? (data.message ? `执行失败：${data.message}` : '执行失败'), error: true,
    }
    case 'turn-max-tokens': return { text: '已达到本次回复长度上限。' }
    case 'model-retry':
      // The host keeps the last attempt as 'started' even after a successful reply.
      return location.turn?.status === 'open' && data.current?.retryState === 'scheduled' ? { text: '等待重试' } : null
    case 'manual-compaction': {
      const outcome = data.command?.outcome
      if (data.compaction) return { text: '已整理会话上下文' }
      if (!outcome) return { text: '正在整理会话上下文…' }
      if (outcome.kind === 'error') return { text: '会话上下文整理失败', error: true }
      return { text: '命令已结束，未生成新的上下文摘要' }
    }
    case 'command': {
      const result = data.outcome
      const error = !!result && result.kind !== 'success'
      const status = !result ? '运行中' : error ? '失败' : '已完成'
      return { text: `/${data.name} · ${status}${result?.text ? `：${result.text}` : ''}`, error }
    }
    case 'context': case 'system-prompt': case 'turn-process': case 'turn-tail': case 'tool-call':
    case 'compaction': case 'user': case 'steering': case 'assistant-step': case 'question-reply': return null
    default: return { text: '此记录需切换到原版查看。' }
  }
}

export type TableData = { columns: string[]; rows: string[][] }
type Field = { label: string; value: string; code: boolean }
type Span = { start: number; end: number }
export type Card = Span & ({ kind: 'openui'; code: string; closed: boolean; index: number; continuation?: string } |
  { kind: 'fields'; fields: Field[] } | { kind: 'table'; table: TableData })

// Preserve links, formatting, ragged rows and large documents in the native renderer.
function plainTable(node: Table): TableData | undefined {
  const width = node.children[0].children.length
  if (width > 24 || node.children.length < 2 || node.children.length > 501) return
  const matrix: string[][] = []
  for (const row of node.children) {
    if (row.children.length !== width) return
    const cells: string[] = []
    for (const cell of row.children) {
      const first = cell.children[0]
      if (cell.children.length > 1 || (first && first.type !== 'text')) return
      cells.push(first?.value ?? '')
    }
    matrix.push(cells)
  }
  const columns = matrix.shift()!
  if (!columns.every(Boolean)) return
  return { columns, rows: matrix }
}

// Only an entire, flat, unambiguous definition list becomes an information card.
function fieldsOf(node: List): Field[] | undefined {
  if (node.ordered || node.children.length < 2 || node.children.length > 24) return
  const fields: Field[] = []
  for (const item of node.children) {
    const p = item.children[0]
    if (item.children.length !== 1 || p.type !== 'paragraph') return
    let label = '', value = '', code = false
    for (const child of p.children) {
      if (child.type === 'strong' && !label && child.children.length === 1 && child.children[0].type === 'text') {
        label = child.children[0].value
      } else if (child.type === 'text' && !code) {
        label += child.value
      } else if (child.type === 'inlineCode' && !code) {
        code = true
        value = child.value
      } else return
    }
    if (/^[^:：]*\d[:：]\d/.test(label)) return
    const pair = /^([\p{L}][\p{L}\p{N} _（）()·-]{0,31})[:：][ \t]*([^\r\n]*)$/u.exec(label)
    if (!pair || (code && pair[2]) || (!code && !pair[2].trim())) return
    label = pair[1].trim()
    if (!code) value = pair[2].trim()
    if (value.length > 512 || fields.some(f => f.label === label) || /^\/\//.test(value)) return
    fields.push({ label, value, code })
  }
  return fields
}

// Match DSH rc.5: a single tilde is literal. Its mdast autolink version
// also keeps addresses directly following a path separator as plain text.
const extensions = [math(), gfmAutolinkLiteral(), gfmFootnote(), gfmStrikethrough({ singleTilde: false }), gfmTable()]
const nodes = [mathFromMarkdown(), gfmAutolinkLiteralFromMarkdown(), gfmFootnoteFromMarkdown(), gfmStrikethroughFromMarkdown(), gfmTableFromMarkdown()]

/** Use the same document grammar and explicit closing tokens for all model fences. */
export function parseMarkdown(text: string) {
  const closed = new Set<Code>()
  let current: Code | undefined
  const tree = fromMarkdown(text, { extensions, mdastExtensions: [...nodes, { enter: {
    // EOF, including the implicit end of a quote, is not a closing fence.
    codeFencedFence() {
      const node = this.stack.at(-1)
      if (!this.data.flowCodeInside) current = node?.type === 'code' ? node : undefined
      else if (current) closed.add(current)
    },
  } }] })
  return { tree, closed }
}

/** Keep plain text and streaming Markdown on the host's incremental path. */
export function classifyMarkdown(text: string, enhance: boolean): Card[] {
  const possibleFence = /(?:```|~~~)[ \t]*[oO&]/.test(text)
  if (!possibleFence && !(enhance && (text.includes('|') || /^[ \t]*[-*+]\s+.*[:：]/m.test(text)))) return []
  const cards: Card[] = []
  const { tree, closed } = parseMarkdown(text)
  let index = 0
  type Block = (typeof tree)['children'][number]
  function hasDefinition(node: Block): boolean {
    return node.type === 'definition' || node.type === 'footnoteDefinition' || ((node.type === 'blockquote' || node.type === 'list' || node.type === 'listItem') &&
      node.children.some(hasDefinition))
  }
  // Definitions have document scope even when they occur inside a quote or list.
  const references = tree.children.some(hasDefinition)
  const footnotes: Span[] = []
  function collect(node: Block, nested = false) {
    if (node.type === 'code' && node.lang?.toLowerCase() === 'openui') {
      const { start, end } = node.position!
      const card: Card = { kind: 'openui', start: start.offset!, end: end.offset!, code: node.value, closed: closed.has(node), index: index++ }
      // For an in-place fence, subsequent lines repeat quote prefixes and indent
      // past any opening list markers (including multi-digit ordered markers).
      if (nested || references) {
        let cursor = card.start - start.column + 1
        let prefix = ''
        // Each definition opened on this line contributes four continuation
        // spaces, independent of label width. Keep outer quote/list prefixes.
        for (const note of footnotes) {
          if (note.start < cursor) continue
          prefix += text.slice(cursor, note.start) + '    '
          cursor = note.end
        }
        card.continuation = (prefix + text.slice(cursor, card.start)).replace(/[^>\t ]/g, ' ')
      }
      cards.push(card)
    } else if (node.type === 'footnoteDefinition' && node.children.length) {
      footnotes.push({ start: node.position!.start.offset!, end: node.children[0].position!.start.offset! })
      for (const child of node.children) collect(child, true)
      footnotes.pop()
    } else if (node.type === 'blockquote' || node.type === 'list' || node.type === 'listItem') {
      for (const child of node.children) collect(child, true)
    }
  }
  const enrich = enhance && !references
  for (const node of tree.children) {
    if (enrich && (node.type === 'table' || node.type === 'list')) {
      const start = node.position!.start.offset!, end = node.position!.end.offset!
      const table = node.type === 'table' && plainTable(node)
      if (table) { cards.push({ kind: 'table', start, end, table }); continue }
      const fields = node.type === 'list' && fieldsOf(node)
      if (fields) { cards.push({ kind: 'fields', start, end, fields }); continue }
    }
    if (possibleFence) collect(node)
  }
  return cards
}

/** Copy public Markdown including complete tables, never the model's UI program. */
export function publicMarkdown(text: string, cards = classifyMarkdown(text, false)): string {
  let result = '', cursor = 0
  for (const { kind, start, end } of cards) {
    if (kind !== 'openui') continue
    result += text.slice(cursor, start)
    cursor = end
  }
  return cursor ? result + text.slice(cursor) : text
}
