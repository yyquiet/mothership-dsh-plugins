import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table'
import { mathFromMarkdown } from 'mdast-util-math'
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

export type TableData = { columns: string[]; rows: string[][] }
type Field = { label: string; value: string; code: boolean }
type Span = { start: number; end: number }
export type Card = Span & ({ kind: 'openui'; code: string; closed: boolean; index: number } |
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

const extensions = [math(), gfmTable()]
const nodes = [mathFromMarkdown(), gfmTableFromMarkdown()]

/** Keep plain text and streaming Markdown on the host's incremental path. */
export function classifyMarkdown(text: string, enhance: boolean): Card[] {
  const possibleFence = /(?:```|~~~)[ \t]*[oO&]/.test(text)
  if (!possibleFence && !(enhance && (text.includes('|') || /^[ \t]*[-*+]\s+.*[:：]/m.test(text)))) return []
  const cards: Card[] = []
  const closed = new Set<Code>()
  let current: Code | undefined, index = 0
  const tree = fromMarkdown(text, { extensions, mdastExtensions: [...nodes, { enter: {
    // EOF, including the implicit end of a quote, is not a closing fence.
    codeFencedFence() {
      const node = this.stack.at(-1)
      if (!this.data.flowCodeInside) current = node?.type === 'code' ? node : undefined
      else if (current) closed.add(current)
    },
  } }] })
  function collect(node: (typeof tree)['children'][number]) {
    const start = node.position!.start.offset!, end = node.position!.end.offset!
    if (node.type === 'code' && node.lang?.toLowerCase() === 'openui') {
      cards.push({ kind: 'openui', start, end, code: node.value, closed: closed.has(node), index: index++ })
    } else if (node.type === 'blockquote' || node.type === 'list' || node.type === 'listItem') {
      for (const child of node.children) collect(child)
    }
  }
  // Splitting a reference definition from its consumers would break the host's links.
  const enrich = enhance && !tree.children.some(node => node.type === 'definition') && !/^\s*\[\^/m.test(text)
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
