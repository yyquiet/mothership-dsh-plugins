/** Reassemble one response's interleaved Chat Completions tool deltas. No cross-response queue. */
export class ParallelCalls {
  calls = new Map()
  add(item) {
    if (!Number.isSafeInteger(item.index) || item.index < 0 || item.index >= 128 ||
        (item.type !== undefined && item.type !== 'function')) throw new Error('Peri 工具调用索引或类型无效。')
    const call = this.calls.get(item.index) ?? { id: '', name: '', arguments: '' }
    for (const [field, value] of [['id', item.id], ['name', item.function?.name], ['arguments', item.function?.arguments]]) {
      if (value !== undefined && typeof value !== 'string') throw new Error('Peri 工具调用片段无效。')
      call[field] += value ?? ''
    }
    if (call.arguments.length > 1_000_000 || call.id.length > 1000 || call.name.length > 1000) throw new Error('Peri 工具调用过大。')
    this.calls.set(item.index, call)
  }
  complete() {
    const ids = new Set()
    return [...this.calls.entries()].sort(([a], [b]) => a - b).map(([index, call], order) => {
      if (index !== order || !call.id || !call.name || ids.has(call.id)) throw new Error('Peri 工具调用不完整或 ID 重复。')
      ids.add(call.id)
      return call
    })
  }
}
