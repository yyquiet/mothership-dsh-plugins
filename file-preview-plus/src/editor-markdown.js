import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import './editor.css'

const parser = unified().use(remarkParse).use(remarkGfm)
const element = (tag, children = [], attrs = {}) => ({ tag, attrs, children })

/** Links are informational in an editing preview: never navigate away or fetch. */
export function safeMarkdownLink(value) {
  const url = String(value || '').trim()
  if (!url || /[\u0000-\u0020\u007f\\]/u.test(url) || url.startsWith('//')) return undefined
  const scheme = /^([a-z][a-z0-9+.-]*):/iu.exec(url)
  return scheme && !/^(https?|mailto)$/iu.test(scheme[1]) ? undefined : url
}

/** Pure projection of the real remark AST into an allowlisted, non-HTML tree.
 * No source attribute ever becomes href/src/style/event attributes. Unknown
 * syntax falls back to inert text; raw HTML is text, images never fetch.
 * Frontmatter is handled by the caller and is not interpreted here.
 */
export function markdownPreviewTree(value = '') {
  const root = parser.parse(String(value))
  const definitions = new Map()
  const collect = node => {
    if (node.type === 'definition') definitions.set(node.identifier.toLowerCase(), node)
    for (const child of node.children || []) collect(child)
  }
  collect(root)
  const children = node => (node.children || []).flatMap(project)
  const link = (node, definition = node) => {
    const url = safeMarkdownLink(definition?.url)
    return element('span', children(node), url ? { class: 'wfp-preview-link', title: url } : {})
  }
  const image = (node, definition = node) => element('span', [
    `![${node.alt || ''}](${definition?.url || node.identifier || ''})`,
  ], { class: 'wfp-preview-image-source' })
  function project(node) {
    switch (node.type) {
      case 'root': return children(node)
      case 'text': return String(node.value || '')
      case 'paragraph': return element('p', children(node))
      case 'heading': return element('h' + Math.max(1, Math.min(6, node.depth || 1)), children(node))
      case 'strong': return element('strong', children(node))
      case 'emphasis': return element('em', children(node))
      case 'delete': return element('del', children(node))
      case 'inlineCode': return element('code', [String(node.value || '')])
      case 'code': return element('pre', [element('code', [String(node.value || '')])])
      case 'blockquote': return element('blockquote', children(node))
      case 'list': return element(node.ordered ? 'ol' : 'ul', children(node), node.ordered && Number.isSafeInteger(node.start) && node.start !== 1 ? { start: String(node.start) } : {})
      case 'listItem': return element('li', [...(typeof node.checked === 'boolean' ? [node.checked ? '☑ ' : '☐ '] : []), ...children(node)])
      case 'thematicBreak': return element('hr')
      case 'break': return element('br')
      case 'html': return element('span', [String(node.value || '')], { class: 'wfp-preview-html-source' })
      case 'link': return link(node)
      case 'linkReference': return link(node, definitions.get(node.identifier.toLowerCase()))
      case 'image': return image(node)
      case 'imageReference': return image(node, definitions.get(node.identifier.toLowerCase()))
      case 'definition': return []
      case 'table': {
        const rows = node.children || []
        const row = (item, header) => element('tr', (item.children || []).map(cell => element(header ? 'th' : 'td', children(cell))))
        return element('div', [element('table', [
          ...(rows.length ? [element('thead', [row(rows[0], true)])] : []),
          element('tbody', rows.slice(1).map(item => row(item, false))),
        ])], { class: 'wfp-preview-table' })
      }
      default: return node.children ? children(node) : String(node.value || '')
    }
  }
  return project(root)
}

/** Browser DOM rendering is deliberately text-only at the leaves, with no
 * innerHTML, URL-bearing elements, contenteditable, controls, or navigation.
 */
export function createMarkdownPreview({ host, value = '' }) {
  if (!host?.ownerDocument) throw new TypeError('A preview host is required')
  const document = host.ownerDocument
  const root = document.createElement('div')
  root.className = 'wfp-markdown-preview'
  root.setAttribute('aria-label', 'Markdown preview')
  root.setAttribute('data-file-preview-plus-readonly', '')
  host.append(root)
  let destroyed = false, current
  const render = token => {
    if (typeof token === 'string') return document.createTextNode(token)
    const node = document.createElement(token.tag)
    for (const [name, text] of Object.entries(token.attrs)) node.setAttribute(name, text)
    node.append(...token.children.map(render))
    return node
  }
  const setValue = next => {
    if (destroyed) return
    const text = String(next ?? '')
    if (text === current) return
    const tokens = markdownPreviewTree(text)
    root.replaceChildren(...tokens.map(render))
    current = text
  }
  try { setValue(value) } catch (error) { root.remove(); throw error }
  return { setValue, destroy() { if (destroyed) return; destroyed = true; root.remove() } }
}
