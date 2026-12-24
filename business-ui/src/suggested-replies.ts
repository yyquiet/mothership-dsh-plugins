import { parseMarkdown } from './message-classifier'
import type { Node } from './transcript'

type Blocks = NonNullable<Node['data']['blocks']>
type Result = { blocks: Blocks; suggestions: readonly string[] }
const none: readonly string[] = Object.freeze([])
const language = 'suggested-replies'

// Check before trimming: a trailing newline or invisible payload invalidates the whole group.
const invisible = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u
function labels(json: string): string[] | undefined {
  let values: unknown
  try { values = JSON.parse(json) } catch { return }
  if (!Array.isArray(values) || !values.length || values.length > 3) return
  const result: string[] = []
  for (const value of values) {
    if (typeof value !== 'string' || invisible.test(value)) return
    const text = value.trim()
    if (!text || /^[/!／！]|`|https?:\/\//i.test(text)) return
    let length = 0
    for (const _ of text) if (++length > 30) return
    const { tree } = parseMarkdown(text)
    const paragraph = tree.children[0]
    if (tree.children.length !== 1 || paragraph.type !== 'paragraph' || paragraph.children.length !== 1 ||
        paragraph.children[0].type !== 'text' || paragraph.children[0].value !== text) return
    if (!result.includes(text)) result.push(text)
  }
  return result
}

function extract(blocks: Blocks, streaming: boolean): Result | undefined {
  let index = blocks.length - 1
  while (index >= 0 && blocks[index].kind === 'text' && !/\S/.test(blocks[index].text ?? '')) index--
  const block = blocks[index]
  if (block?.kind !== 'text' || !block.text) return
  const text = block.text
  if (!text.includes(language) && !(streaming && /(?:```|~~~)[ \t]*s[a-z-]*$/.test(text))) return

  const { tree, closed } = parseMarkdown(text)
  const last = tree.children.at(-1)
  if (last?.type !== 'code' || !last.lang || last.meta) return
  const { start, end } = last.position!
  // Markdown decodes entities in info strings and substitutes U+FFFD for NUL.
  // Neither transformation should turn a malformed protocol into a sendable reply.
  const source = text.slice(start.offset!)
  const info = /^ {0,3}(?:`{3,}|~{3,})[ \t]*([a-z-]+)[ \t]*(?:[\r\n]|$)/.exec(source)?.[1]
  if (!info || source.includes('\0')) return
  if (info !== language && !(streaming && start.line === end.line && language.startsWith(info))) return
  const suggestions = closed.has(last) ? labels(last.value) : streaming ? none : undefined
  if (!suggestions) return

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
