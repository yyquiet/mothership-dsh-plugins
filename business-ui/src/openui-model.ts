// Bounds apply before reference expansion and again to the renderable tree.
export const OPENUI_LIMITS = Object.freeze({
  source: 24_000, depth: 12, statements: 64, components: 64, values: 2_500,
  text: 1_000, rows: 100, columns: 10, points: 80, totalPoints: 200, options: 40,
  fields: 16, updateMs: 120,
})

const signatures = {
  Card: ['title', 'children'], Stack: ['children'], Heading: ['text'], Text: ['text'],
  Table: ['title', 'columns', 'rows'], BarChart: ['title', 'labels', 'values'],
  LineChart: ['title', 'labels', 'values'], Form: ['title', 'fields'],
  Select: ['label', 'options'], Checkbox: ['label'],
} as const
export type ModelComponent = keyof typeof signatures
const components = new Set<string>(Object.keys(signatures))
export type ModelNode = { type: 'element'; typeName: ModelComponent; props: Record<string, unknown> }

class Rejected extends Error {}
const reject = (reason: string): never => { throw new Rejected(reason) }

// Only the literal declaration subset of OpenUI Lang is accepted. References
// are expanded as bounded data, without an expression evaluator or runtime.
type Shape = { children: Shape[]; component?: ModelComponent } | { ref: string } | { literal: string | number | boolean | null }
function parseLiteralProgram(source: string): unknown {
  const lim = OPENUI_LIMITS
  if (source.length > lim.source) reject('内容超过长度限制')
  let pos = 0, nodes = 0
  const statements = new Map<string, Shape>()
  const rest = () => source.slice(pos)
  const white = () => { const m = /^[ \r\n\t]+/.exec(rest()); if (m) pos += m[0].length }
  const take = (expected: string) => { white(); if (source[pos] !== expected) reject('无效语法'); pos++ }
  const ident = () => {
    white()
    const m = /^[A-Za-z_][A-Za-z0-9_]{0,63}/.exec(rest())
    if (!m) return reject('无效标识')
    pos += m[0].length
    if (m[0] === '__proto__' || m[0] === 'prototype' || m[0] === 'constructor') reject('禁止的标识')
    return m[0]
  }
  const list = (close: string, depth: number): Shape[] => {
    const items: Shape[] = []
    white()
    if (source[pos] === close) { pos++; return items }
    while (true) {
      items.push(value(depth))
      white()
      if (source[pos] === close) { pos++; return items }
      take(',')
    }
  }
  const value = (depth: number): Shape => {
    if (++nodes > lim.values || depth > lim.depth) reject('结构超过限制')
    white()
    if (source[pos] === '[') { pos++; return { children: list(']', depth + 1) } }
    if (source[pos] === '"') {
      const start = pos++
      let closed = false
      while (pos < source.length) {
        const ch = source[pos++]
        if (ch === '"') { closed = true; break }
        if (ch === '\\') pos++
        else if (ch < ' ') reject('字符串包含控制字符')
      }
      if (!closed) reject('字符串未闭合')
      const str: unknown = JSON.parse(source.slice(start, pos))
      if (typeof str !== 'string' || str.length > lim.text) return reject('文本超过限制')
      return { literal: str }
    }
    const number = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(rest())
    if (number) {
      const n = Number(number[0])
      if (!Number.isFinite(n) || Math.abs(n) > 1e15) reject('数值超限')
      pos += number[0].length
      return { literal: n }
    }
    const name = ident()
    // Do not consume a statement separator merely to look for an opening paren.
    const beforeSpace = pos
    white()
    if (source[pos] === '(') {
      if (!components.has(name)) reject('不支持的组件')
      pos++
      const args = list(')', depth + 1)
      if (args.length !== signatures[name as ModelComponent].length) reject('组件参数数量错误')
      return { children: args, component: name as ModelComponent }
    }
    pos = beforeSpace
    if (name === 'true') return { literal: true }
    if (name === 'false') return { literal: false }
    if (name === 'null') return { literal: null }
    return { ref: name }
  }
  white()
  while (pos < source.length) {
    if (statements.size >= lim.statements) reject('语句超过限制')
    const id = ident()
    if (components.has(id) || ['true', 'false', 'null'].includes(id) || statements.has(id)) reject('重复或保留标识')
    take('=')
    statements.set(id, value(1))
    const end = pos
    white()
    if (pos < source.length && !source.slice(end, pos).includes('\n')) reject('语句需换行')
  }
  const root = statements.get('root')
  if (!root) return reject('缺少 root 语句')
  const visited = new Set<string>(['root'])
  let expanded = 0, count = 0
  const expand = (shape: Shape, depth: number, ancestors: Set<string>): unknown => {
    if (++expanded > lim.values || depth > lim.depth) reject('展开后的结构超过限制')
    if ('literal' in shape) return shape.literal
    if ('ref' in shape) {
      const target = statements.get(shape.ref)
      if (!target || ancestors.has(shape.ref)) return reject('无效或循环引用')
      visited.add(shape.ref)
      return expand(target, depth + 1, new Set([...ancestors, shape.ref]))
    }
    if (shape.component && ++count > lim.components) reject('组件数量超过限制')
    const args = shape.children.map(item => expand(item, depth + 1, ancestors))
    return shape.component ? {
      type: 'element', typeName: shape.component,
      props: Object.fromEntries(signatures[shape.component].map((name, i) => [name, args[i]])),
    } : args
  }
  const result = expand(root, 1, new Set(['root']))
  if (visited.size !== statements.size) reject('存在未使用的语句')
  return result
}

const text = (v: unknown): v is string => typeof v === 'string' && v.length <= OPENUI_LIMITS.text
const scalar = (v: unknown): boolean => text(v) || v === null || typeof v === 'boolean' ||
  (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e15)
const texts = (v: unknown, max: number): v is string[] => Array.isArray(v) && v.length <= max && v.every(text)
const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)

function validateTree(raw: unknown): ModelNode {
  let count = 0, points = 0, fields = 0, cells = 0
  const check = (obj: unknown, depth: number, inForm = false): ModelNode => {
    if (++count > OPENUI_LIMITS.components || depth > OPENUI_LIMITS.depth) return reject('组件结构超过限制')
    if (!isPlain(obj) || obj.type !== 'element' || typeof obj.typeName !== 'string' ||
      !components.has(obj.typeName) || obj.partial || obj.hasDynamicProps || !isPlain(obj.props)) return reject('解析出了不支持的组件')
    const name = obj.typeName as ModelComponent
    const p = obj.props
    const names = signatures[name] as readonly string[]
    if (Object.keys(p).length !== names.length || !names.every(n => Object.hasOwn(p, n))) return reject('组件参数不匹配')
    if (inForm !== (name === 'Select' || name === 'Checkbox')) return reject('表单字段必须位于 Form 中')
    const valid = (condition: unknown): void => { if (!condition) reject('组件数据无效或超过限制') }
    const children = (v: unknown, form = false) => {
      if (!Array.isArray(v) || v.length > OPENUI_LIMITS.components) return reject('子组件无效')
      for (const item of v) check(item, depth + 1, form)
    }
    switch (name) {
      case 'Card': valid(text(p.title)); children(p.children); break
      case 'Stack': children(p.children); break
      case 'Heading': case 'Text': valid(text(p.text)); break
      case 'Table': {
        valid(text(p.title) && texts(p.columns, OPENUI_LIMITS.columns) && (p.columns as string[]).length > 0)
        if (!Array.isArray(p.rows) || p.rows.length > OPENUI_LIMITS.rows) return reject('表格行数超限')
        const columns = (p.columns as string[]).length
        cells += p.rows.length * columns
        valid(cells <= OPENUI_LIMITS.values && p.rows.every(row => Array.isArray(row) && row.length === columns && row.every(scalar)))
        break
      }
      case 'BarChart': case 'LineChart': {
        valid(text(p.title) && texts(p.labels, OPENUI_LIMITS.points) && Array.isArray(p.values) &&
          (p.labels as string[]).length === p.values.length && p.values.every(v => typeof v === 'number' && scalar(v)))
        points += (p.values as number[]).length
        valid(points <= OPENUI_LIMITS.totalPoints)
        break
      }
      case 'Form': valid(text(p.title)); children(p.fields, true); break
      case 'Select': valid(++fields <= OPENUI_LIMITS.fields && text(p.label) && texts(p.options, OPENUI_LIMITS.options) &&
        (p.options as string[]).length > 0 && new Set(p.options as string[]).size === (p.options as string[]).length && !(p.options as string[]).includes('')); break
      case 'Checkbox': valid(++fields <= OPENUI_LIMITS.fields && text(p.label)); break
    }
    return obj as unknown as ModelNode
  }
  return check(raw, 1)
}

export type ModelParseResult = { ok: true; root: ModelNode } | { ok: false; reason: string }
export function parseModelOpenUI(code: string): ModelParseResult {
  try {
    return { ok: true, root: validateTree(parseLiteralProgram(code)) }
  } catch (error) {
    return { ok: false, reason: error instanceof Rejected ? error.message : '无效的 OpenUI 内容' }
  }
}
