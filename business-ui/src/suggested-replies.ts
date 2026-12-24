import { parseMarkdown } from './message-classifier'
import type { Node } from './transcript'

type Blocks = NonNullable<Node['data']['blocks']>
type Result = { blocks: Blocks; suggestions: readonly string[] }
const none: readonly string[] = Object.freeze([])
const language = 'suggested-replies'
const streamingPrefix = 'sugg'
const maxSuggestions = 3
const maxInputItems = 10
const maxRawEntryLength = 500
const maxVisualWidth = 60

// Check before trimming: a trailing newline or invisible payload invalidates the whole group.
const invisible = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u

function visualWidth(text: string): number {
  let width = 0
  for (const ch of text) {
    width += ch.codePointAt(0)! <= 0x7f ? 1 : 2
    if (width > maxVisualWidth) return width
  }
  return width
}

function inspectEntry(value: unknown): { kind: 'ok'; text: string } | { kind: 'skip' } | { kind: 'unsafe' } {
  if (typeof value !== 'string' || invisible.test(value)) return { kind: 'unsafe' }
  const text = value.trim()
  if (!text) return { kind: 'skip' }
  if (text.length > maxRawEntryLength || /^[/!／！]|`|https?:\/\//i.test(text)) return { kind: 'unsafe' }
  const { tree } = parseMarkdown(text)
  const paragraph = tree.children[0]
  if (tree.children.length !== 1 || paragraph.type !== 'paragraph' || paragraph.children.length !== 1 ||
      paragraph.children[0].type !== 'text' || paragraph.children[0].value !== text) return { kind: 'unsafe' }
  if (visualWidth(text) > maxVisualWidth) return { kind: 'skip' }
  return { kind: 'ok', text }
}

function labels(json: string): string[] | undefined {
  let values: unknown
  try { values = JSON.parse(json) } catch { return }
  if (!Array.isArray(values) || !values.length || values.length > maxInputItems) return
  const result: string[] = []
  for (const value of values) {
    const entry = inspectEntry(value)
    if (entry.kind === 'unsafe') return
    if (entry.kind === 'skip') continue
    if (result.length < maxSuggestions && !result.includes(entry.text)) result.push(entry.text)
  }
  return result.length ? result : undefined
}

function extract(blocks: Blocks, streaming: boolean): Result | undefined {
  let index = blocks.length - 1
  while (index >= 0 && blocks[index].kind === 'text' && !/\S/.test(blocks[index].text ?? '')) index--
  const block = blocks[index]
  if (block?.kind !== 'text' || !block.text) return
  const text = block.text
  if (!text.includes(language) && !(streaming && /(?:```|~~~)[ \t]*sugg[a-z-]*$/.test(text))) return

  const { tree, closed } = parseMarkdown(text)
  const last = tree.children.at(-1)
  if (last?.type !== 'code' || !last.lang || last.meta) return
  const { start, end } = last.position!
  // Markdown decodes entities in info strings and substitutes U+FFFD for NUL.
  // Neither transformation should turn a malformed protocol into a sendable reply.
  const source = text.slice(start.offset!)
  const info = /^ {0,3}(?:`{3,}|~{3,})[ \t]*([a-z-]+)[ \t]*(?:[\r\n]|$)/.exec(source)?.[1]
  if (!info) return
  if (info !== language && !(streaming && start.line === end.line && info.length >= streamingPrefix.length && language.startsWith(info))) return

  // Blocks are separate Markdown documents. Only their root children can conflict.
  for (let i = index; i >= 0; i--) {
    let document = tree
    if (i !== index) {
      const prior = blocks[i]
      if (prior.kind !== 'text' || !prior.text || !/(?:```|~~~)[ \t]*[s&]/.test(prior.text)) continue
      document = parseMarkdown(prior.text).tree
    }
    if (document.children.some(node => node !== last && node.type === 'code' && node.lang === language)) return
  }

  let suggestions: readonly string[] | undefined
  if (closed.has(last)) {
    const parsed = source.includes('\0') ? undefined : labels(last.value)
    if (parsed) suggestions = parsed
    else {
      // Silently strip a malformed/rejected closed terminal protocol fence when
      // other visible content exists so raw JSON never leaks into the reply.
      const hasOtherContent = tree.children.length > 1 || blocks.slice(0, index).some(b =>
        b.kind === 'text' ? /\S/.test(b.text ?? '') : b.kind === 'image' && !!b.attachment
      )
      if (hasOtherContent) suggestions = none
    }
  } else if (streaming) {
    suggestions = none
  }
  if (!suggestions) return

  const copy = blocks.slice()
  copy[index] = { ...block, text: tree.children.length === 1 ? '' : text.slice(0, start.offset! - start.column + 1) }
  return { blocks: copy, suggestions }
}

/** The host determines final assistant ownership; this never edits its history. */
export function extractSuggestions(blocks: Blocks): Result {
  return extract(blocks, false) ?? { blocks, suggestions: none }
}

/** Project only the current streaming snapshot; on interruption render the original blocks. */
export function hideStreamingSuggestions(blocks: Blocks): Blocks {
  return extract(blocks, true)?.blocks ?? blocks
}
