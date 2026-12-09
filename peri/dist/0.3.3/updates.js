const terminal = flag => flag === 'completed' || flag === 'failed'

/** Correlate Peri notifications before the first DSH call is committed. */
export class ToolUpdates {
  constructor(emit) {
    this.emit = emit
    this.calls = new Map()
  }

  push(frame) {
    if (!['tool_call', 'tool_call_update'].includes(frame.sessionUpdate)) {
      this.emit(frame)
      return
    }
    const id = frame.toolCallId
    if (typeof id !== 'string' || !id || id.length > 200) throw new Error('Peri 工具标识无效')
    const prior = this.calls.get(id)
    if (terminal(prior?.status)) return
    const next = { ...prior, ...frame, rawInput: frame.rawInput ?? prior?.rawInput, opened: prior?.opened === true }
    if (next.title === 'AskUserQuestion' && Array.isArray(next.rawInput?.questions)) next.kind = 'ask-user'
    this.calls.set(id, next)
    if (!next.opened && next.rawInput == null && !terminal(next.status)) return
    this.emit({ ...next, sessionUpdate: next.opened ? 'tool_call_update' : 'tool_call' })
    next.opened = true
  }

  finish() {
    for (const call of this.calls.values()) {
      if (!terminal(call.status)) this.push({ ...call, status: 'failed', rawOutput: '工具结果未确认' })
    }
  }
}
