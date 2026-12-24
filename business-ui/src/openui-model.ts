import type { Data } from './contract'

// Bounds apply before reference expansion and again to the renderable tree.
export const OPENUI_LIMITS = Object.freeze({
  source: 24_000, depth: 12, statements: 64, components: 64, values: 2_500,
  text: 1_000, rows: 100, columns: 10, points: 80, totalPoints: 200, options: 40,
  fields: 16,
})

const signatures = {
  Card: ['title', 'children'], Stack: ['children'], Heading: ['text'], Text: ['text'],
  Metric: ['label', 'value', 'tone'], Status: ['text', 'tone'],
  Table: ['title', 'columns', 'rows'],
  BarChart: ['title', 'labels', 'values'],
  ColumnChart: ['title', 'labels', 'values'],
  LineChart: ['title', 'labels', 'values'],
  AreaChart: ['title', 'labels', 'values'],
  PieChart: ['title', 'labels', 'values'],
  DonutChart: ['title', 'labels', 'values'],
  StackedBarChart: ['title', 'labels', 'series', 'rows'],
  MultiLineChart: ['title', 'labels', 'series', 'rows'],
  FilterTable: ['title', 'columns', 'rows', 'filterColumn', 'flagColumn', 'flagValue', 'labelColumn', 'valueColumn'],
  Form: ['title', 'fields'],
  Select: ['label', 'options'], Checkbox: ['label'],
} as const
export type ModelComponent = keyof typeof signatures
export type ModelTone = 'neutral' | 'success' | 'warning' | 'danger'
export type ModelNode = { type: 'element' | 'fallback'; typeName: ModelComponent; props: Data }

class Rejected extends Error {}
const reject = (reason: string): never => { throw new Rejected(reason) }

// Only the literal declaration subset of OpenUI Lang is accepted. References
// are expanded as bounded data, without an expression evaluator or runtime.
type Shape = { children: Shape[]; component?: ModelComponent } | { ref: string } | { literal: string | number | boolean | null }
function parseLiteralProgram(source: string): ModelNode {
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
      if (!Object.hasOwn(signatures, name)) reject('不支持的组件')
      pos++
      return { children: list(')', depth + 1), component: name as ModelComponent }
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
    if (Object.hasOwn(signatures, id) || ['true', 'false', 'null'].includes(id) || statements.has(id)) reject('重复或保留标识')
    take('=')
    statements.set(id, value(1))
    const end = pos
    white()
    if (pos < source.length && !source.slice(end, pos).includes('\n')) reject('语句需换行')
  }
  const root = statements.get('root')
  if (!root) return reject('缺少 root 语句')
  const visited = new Set<string>(['root'])
  const validProps = createValidator()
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
    const name = shape.component
    if (!name) return args
    // Check every argument (including references in malformed calls) before
    // recovering. A bad argument must never hide a resource-limit violation.
    const keys = signatures[name]
    const props = Object.fromEntries(keys.map((key, i) => [key, args[i]]))
    const arity = args.length === keys.length || (name === 'BarChart' && args.length === 4 && args[3] === 'horizontal')
    if (!validProps(name, props) || !arity) return { type: 'fallback', typeName: name, props: {} }
    return { type: 'element', typeName: name, props }
  }
  const result = expand(root, 1, new Set(['root']))
  if (visited.size !== statements.size) reject('存在未使用的语句')
  if (!component(result) || result.type !== 'element' || field(result.typeName)) return reject('根组件参数无效')
  return result
}

const text = (v: unknown): v is string => typeof v === 'string' && v.length <= OPENUI_LIMITS.text
const label = (v: unknown): v is string => text(v) && !!v.trim()
const numeric = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e15
const scalar = (v: unknown): v is string | boolean | number | null => text(v) || v === null || typeof v === 'boolean' || numeric(v)
const tone = (v: unknown): v is ModelTone => v === 'neutral' || v === 'success' || v === 'warning' || v === 'danger'
const field = (name: ModelComponent) => name === 'Select' || name === 'Checkbox'
const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)
const component = (v: unknown): v is ModelNode => isPlain(v) && typeof v.typeName === 'string' && Object.hasOwn(signatures, v.typeName) &&
  (v.type === 'element' || v.type === 'fallback') && isPlain(v.props)
const size = (v: unknown) => Array.isArray(v) ? v.length : 0

// Only schema errors are recoverable. Quotas apply to the entire expanded
// program, including malformed siblings, before filtering or pagination.
function createValidator() {
  const lim = OPENUI_LIMITS
  let points = 0, fields = 0, cells = 0
  const chart = (n: number) => {
    points += n
    if (n > lim.points || points > lim.totalPoints) reject('图表数据点超过限制')
  }
  const children = (v: unknown, form: boolean) => {
    if (size(v) > lim.components) reject('子组件数量超过限制')
    return Array.isArray(v) && v.every(child => component(child) && field(child.typeName) === form)
  }
  return (name: ModelComponent, p: Record<string, unknown>): boolean => {
    fields += name === 'FilterTable' ? 2 : field(name) ? 1 : 0
    if (fields > lim.fields) reject('表单字段超过限制')
    switch (name) {
      case 'Card': return children(p.children, false) && text(p.title)
      case 'Stack': return children(p.children, false)
      case 'Heading': case 'Text': return text(p.text)
      case 'Metric': return label(p.label) && (label(p.value) || numeric(p.value)) && tone(p.tone)
      case 'Status': return label(p.text) && tone(p.tone)
      case 'Table': case 'FilterTable': {
        const { columns, rows } = p
        if (size(columns) > lim.columns || size(rows) > lim.rows) reject('表格行列超过限制')
        if (name === 'FilterTable') chart(size(rows))
        if (!Array.isArray(rows)) return false
        const filter = name === 'FilterTable' && Array.isArray(columns) && label(p.filterColumn) ? columns.indexOf(p.filterColumn) : -1
        const options = filter >= 0 ? new Set<string>() : undefined
        let validRows = true
        for (const row of rows) {
          const width = size(row)
          cells += width
          if (width > lim.columns || cells > lim.values) reject('表格单元格超过限制')
          if (!Array.isArray(row) || width !== size(columns) || !row.every(scalar)) validRows = false
          if (options && Array.isArray(row)) {
            if (label(row[filter])) options.add(row[filter])
            else validRows = false
            if (options.size > lim.options) reject('筛选选项超过限制')
          }
        }
        if (!validRows || !Array.isArray(columns) || !columns.length || !columns.every(text)) return false
        if (name === 'FilterTable') {
          if (!columns.every(label) || new Set(columns).size !== columns.length || !label(p.flagValue)) return false
          const keys = [p.flagColumn, p.labelColumn, p.valueColumn]
          if (!keys.every(label)) return false
          const [flag, category, value] = keys.map(key => columns.indexOf(key))
          if (filter < 0 || flag < 0 || category < 0 || value < 0) return false
          for (const row of rows) {
            if (!text(row[flag]) || !(label(row[category]) || numeric(row[category])) || !numeric(row[value])) validRows = false
          }
        }
        return validRows && text(p.title)
      }
      case 'BarChart': case 'ColumnChart': case 'LineChart': case 'AreaChart':
        chart(Math.max(size(p.labels), size(p.values)))
        return text(p.title) && Array.isArray(p.labels) && p.labels.every(text) && Array.isArray(p.values) &&
          p.labels.length === p.values.length && p.values.every(numeric)
      case 'PieChart': case 'DonutChart': {
        const count = Math.max(size(p.labels), size(p.values))
        if (count > 32) reject('图表数据点超过限制')
        chart(count)
        return text(p.title) && Array.isArray(p.labels) && p.labels.every(label) && new Set(p.labels).size === p.labels.length &&
          Array.isArray(p.values) && p.labels.length === p.values.length && p.values.every(v => numeric(v) && v >= 0)
      }
      case 'StackedBarChart': case 'MultiLineChart': {
        const labelCount = size(p.labels), seriesCount = size(p.series), rowCount = size(p.rows)
        if (seriesCount > 12 || rowCount > 12 || labelCount > lim.points) reject('图表数据点超过限制')
        let maxRow = labelCount
        if (Array.isArray(p.rows)) for (const row of p.rows) maxRow = Math.max(maxRow, size(row))
        chart(Math.max(seriesCount, rowCount) * maxRow)
        const { labels, series, rows } = p
        return text(p.title) &&
          Array.isArray(labels) && labels.every(text) &&
          Array.isArray(series) && series.length > 0 && series.every(label) && new Set(series).size === series.length &&
          Array.isArray(rows) && rows.length === series.length &&
          rows.every(row => Array.isArray(row) && row.length === labels.length && row.every(numeric))
      }
      case 'Form': return children(p.fields, true) && text(p.title)
      case 'Select':
        if (size(p.options) > lim.options) reject('选择选项超过限制')
        return label(p.label) && Array.isArray(p.options) && p.options.length > 0 && p.options.every(label) && new Set(p.options).size === p.options.length
      case 'Checkbox': return label(p.label)
    }
  }
}

// Validate the canonical tree as-is at the source boundary. Never "repair"
// externally supplied nodes: a fallback is an inert, property-free child only.
export function isModelTree(value: unknown): value is ModelNode {
  const validProps = createValidator()
  let count = 0, values = 0
  const visit = (v: unknown, depth: number): boolean => {
    if (++values > OPENUI_LIMITS.values || depth > OPENUI_LIMITS.depth) return false
    if (Array.isArray(v)) {
      for (const item of v) if (!visit(item, depth + 1)) return false
      return true
    }
    if (!component(v)) return scalar(v)
    if (++count > OPENUI_LIMITS.components || Object.keys(v).length !== 3) return false
    const { typeName, props } = v
    if (v.type === 'fallback') return depth > 1 && Object.keys(props).length === 0
    const keys = signatures[typeName]
    return Object.keys(props).length === keys.length && keys.every(k => Object.hasOwn(props, k) && visit(props[k], depth + 1)) && validProps(typeName, props)
  }
  try { return component(value) && value.type === 'element' && !field(value.typeName) && visit(value, 1) } catch (error) {
    if (error instanceof Rejected) return false
    throw error
  }
}

export type ModelParseResult = { ok: true; root: ModelNode } | { ok: false; reason: string }
export function parseModelOpenUI(code: string): ModelParseResult {
  try {
    return { ok: true, root: parseLiteralProgram(code) }
  } catch (error) {
    return { ok: false, reason: error instanceof Rejected ? error.message : '卡片格式无效' }
  }
}
