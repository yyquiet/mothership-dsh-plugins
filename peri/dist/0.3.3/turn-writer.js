import { randomUUID } from 'node:crypto'
import { AssistantStreamAccumulator, BlockAssembler } from '@deepseek-ai/dsh-llm'
import { displayShellCommand } from './runtime.js'
import { dshUsage, UsageStats, nativeUsageSnapshot, addUsage } from './usage-stats.js'

/** Project one ACP turn into the native DSH history and live assistant stream. */
export class TurnWriter {
  constructor({ session, turn, route, cwd, live }) {
    this.session = session
    this.turn = turn
    this.route = route
    this.cwd = cwd
    this.live = live
    this.number = 0
    this.queue = []
    this.calls = new Map()
    this.workflows = new Set()
    this.agentTasks = new Set()
    this.usageStats = new UsageStats()
    this.pendingUsage = undefined
  }

  update(update) {
    if (update.sessionUpdate === 'usage_update') {
      // Peri can emit usage after an early tool-call message was committed.
      // Defer its native accounting to a later uncommitted assistant step.
      // Only authoritative request IDs are deduplicated; never use a turn-wide
      // fallback, which would silently discard distinct retry/model-call usage.
      if (this.usageStats.record(update)) {
        const usage = dshUsage(update)
        this.pendingUsage = addUsage(this.pendingUsage, usage)
      }
      return
    }
    if (['agent_message_chunk', 'agent_thought_chunk'].includes(update.sessionUpdate)) {
      const text = update.content?.text
      if (typeof text === 'string' && text) this.text(update.sessionUpdate === 'agent_thought_chunk' ? 'reasoning' : 'text', text)
    } else if (update.sessionUpdate === 'tool_call') {
      const step = this.current()
      this.endText(step)
      const id = this.toolId(update.toolCallId)
      const projected = { ...update, id, index: step.index++ }
      this.calls.set(id, projected)
      step.tools.push(projected)
    } else if (update.sessionUpdate === 'tool_call_update') {
      const call = this.calls.get(this.toolId(update.toolCallId))
      if (call) {
        const index = call.index
        const seq = call.seq
        Object.assign(call, update, { index, seq })
      }
    }
    this.flush()
  }

  /** Account authoritative native adapter usage even when the attempt is rejected. */
  nativeUsage(usage, requestId) {
    const normalized = nativeUsageSnapshot(usage)
    if (!normalized || !this.usageStats.recordNative(normalized, requestId)) return false
    this.pendingUsage = addUsage(this.pendingUsage, normalized)
    return true
  }

  /** Include turn identity because raw ACP IDs belong to the upstream protocol. */
  toolId(id) { return 'peri:' + this.turn + ':' + id }

  /** Record pending background work in the native workflow timeline. */
  taskProgress(task) {
    if (task.kind === 'agent') {
      if (task.status === 'running' && !this.agentTasks.has(task.task_id)) {
        this.agentTasks.add(task.task_id)
        this.progress('Peri 子 Agent 已开始' +
          (task.summary ? ' · ' + String(task.summary).slice(0, 180) : '') + '。')
      }
      return
    }
    const runId = this.toolId('workflow:' + task.task_id)
    if (task.status === 'running' && !this.workflows.has(runId)) {
      this.workflows.add(runId)
      this.session.append('tool-workflow/run-start', { runId, name: 'Peri Workflow' })
    }
    const reason = { completed: 'completed', failed: 'error', cancelled: 'cancelled' }[task.status]
    if (reason && this.workflows.delete(runId)) {
      this.session.append('tool-workflow/run-end', { runId, stopReason: reason })
    }
  }

  /** Commit an earlier status message so a long-running command has an immediate transcript. */
  progress(text) {
    const step = this.queue.at(-1)
    if (step) step.closed = true
    this.text('text', text)
    this.queue.at(-1).closed = true
    this.flush()
  }

  /** Display a native Peri background task result without mixing child transcript chunks into the root. */
  background(task) {
    this.update({
      sessionUpdate: 'tool_call', toolCallId: 'task:' + task.task_id, kind: 'other',
      title: task.kind === 'workflow' ? 'Peri Workflow' : 'Peri 子 Agent',
      status: task.status === 'completed' ? 'completed' : 'failed',
      rawInput: { taskId: task.task_id, taskStatus: task.status, summary: task.summary },
      rawOutput: task.output_preview || (task.status === 'cancelled' ? '已取消' : ''),
    })
  }

  current() {
    const last = this.queue.at(-1)
    if (last && !last.closed) return last
    const step = { number: ++this.number, index: 0, chunks: 0, pending: [], tools: [], accumulator: new AssistantStreamAccumulator(), assembler: new BlockAssembler() }
    this.queue.push(step)
    if (this.queue.length === 1) this.open(step)
    return step
  }

  open(step) {
    this.session.append('step/start', { turn: this.turn, step: step.number })
    step.attemptId = this.live.start(this.turn, step.number)
    for (const chunk of step.pending.splice(0)) this.push(step, chunk)
  }

  push(step, chunk) {
    if (!step.attemptId) {
      step.pending.push(chunk)
      return
    }
    const timed = step.accumulator.push({ time: Date.now(), chunk })
    step.assembler.push(timed.chunk)
    this.live.frame({ type: 'chunk', attemptId: step.attemptId, index: step.chunks++, time: timed.time, chunk: timed.chunk })
  }

  text(type, text) {
    let step = this.current()
    if (step.tools.length) {
      step.closed = true
      step = this.current()
    }
    if (step.block?.type !== type) {
      this.endText(step)
      step.block = { type, text: '', index: step.index++ }
      this.push(step, { type: 'block-start', index: step.block.index, blockType: type })
    }
    step.block.text += text
    this.push(step, { type: type === 'text' ? 'text-delta' : 'reasoning-delta', index: step.block.index, text })
  }

  endText(step) {
    const block = step.block
    if (!block) return
    step.block = undefined
    this.push(step, { type: 'block-end', index: block.index, block: { type: block.type, text: block.text } })
  }

  commit(step) {
    this.endText(step)
    const position = { turn: this.turn, step: step.number }
    for (const tool of step.tools) {
      const { name, args } = nativeCall(tool)
      const { id, index } = tool
      const block = { type: 'tool-call', id, name, arguments: JSON.stringify(args) }
      this.push(step, { type: 'block-start', index, blockType: 'tool-call' })
      this.push(step, { type: 'tool-call-delta', index, id, name, argumentsDelta: block.arguments })
      this.push(step, { type: 'block-end', index, block })
      tool.block = block
    }
    const usage = this.pendingUsage
    this.pendingUsage = undefined
    if (usage) this.push(step, { type: 'usage', usage })
    this.push(step, { type: 'finish', reason: { kind: step.tools.length ? 'tool-calls' : 'stop' } })
    const message = {
      id: randomUUID(), role: 'assistant', content: step.assembler.blocks(),
      source: { kind: 'model', provider: this.route.provider, model: this.route.model },
    }
    const { seq } = this.session.append('assistant/message', {
      ...position, message, stream: [...step.accumulator.snapshot()], ...(usage && { usage }),
    }, { surfaceOp: 'append' })
    this.live.frame({ type: 'end', attemptId: step.attemptId, index: step.chunks, outcome: { kind: 'committed', eventType: 'assistant/message', seq } })
    for (const tool of step.tools) {
      tool.seq = this.session.append('tool/call', {
        ...position, callId: tool.id, name: tool.block.name, arguments: tool.block.arguments,
      }).seq
    }
    step.committed = true
    step.closed = true
  }

  flush(final = false) {
    while (this.queue.length) {
      const step = this.queue[0]
      const done = step.tools.every(tool => ['completed', 'failed'].includes(tool.status))
      // ACP supplies the resolved tool name and input before approval or execution finishes.
      if (!step.committed && (final || step.closed || step.tools.length)) this.commit(step)
      if (!step.committed || (!done && !final)) return
      const position = { turn: this.turn, step: step.number }
      for (const tool of step.tools) {
        const isError = tool.status !== 'completed'
        const message = {
          role: 'tool', id: randomUUID(), toolCallId: tool.id, source: { kind: 'tool', callId: tool.id }, isError,
          content: [{ type: 'text', text: resultText(tool) }],
        }
        const meta = tool.block.name === 'bash' ? { cwd: this.cwd } : undefined
        this.session.append('tool/result', {
          ...position, message, ...(meta && { meta }), ...(isError && { error: { name: 'PeriToolError', code: 'PERI_TOOL_FAILED' } }),
        }, { surfaceOp: 'append', sourceEventSeqs: [tool.seq] })
      }
      this.session.append('step/end', position)
      this.queue.shift()
      if (this.queue.length) this.open(this.queue[0])
    }
  }

  /** Finalize open steps and mark any unfinished workflow cards on failure or cancellation. */
  finish(stopReason = 'error') {
    for (const runId of this.workflows) this.session.append('tool-workflow/run-end', { runId, stopReason })
    this.workflows.clear()
    // With tool-only output the last message may already be immutable. An empty
    // assistant accounting step is valid DSH history and keeps usage exactly once
    // without editing prior events or inventing a standalone usage event.
    if (this.pendingUsage && (!this.queue.length || this.queue.every(step => step.committed))) this.current()
    this.flush(true)
  }
}

function nativeCall(tool) {
  const input = tool.rawInput ?? {}
  const description = tool.title ?? 'Peri'
  if (tool.kind === 'ask-user') return { name: 'ask_user_question', args: { questions: input.questions } }
  if (tool.kind === 'execute' && typeof input.command === 'string') {
    return { name: 'bash', args: { command: displayShellCommand(input.command), description } }
  }
  const file_path = input.file_path ?? input.path ?? tool.locations?.[0]?.path
  if (typeof file_path === 'string') {
    if (tool.kind === 'read') return { name: 'read', args: { file_path, description } }
    if (tool.kind === 'edit' && typeof input.content === 'string') return { name: 'write', args: { file_path, content: input.content } }
    if (tool.kind === 'edit' && typeof input.old_string === 'string' && typeof input.new_string === 'string') {
      return { name: 'edit', args: { file_path, old_string: input.old_string, new_string: input.new_string } }
    }
  }
  return { name: 'peri_tool', args: { description, input } }
}

function resultText(tool) {
  const parts = (Array.isArray(tool.content) ? tool.content : []).flatMap(item =>
    item.type === 'content' && typeof item.content?.text === 'string' ? [item.content.text] : [])
  const raw = tool.rawOutput
  if (parts.length === 0 && typeof raw === 'string') parts.push(raw)
  if (parts.length === 0 && typeof raw?.stdout === 'string') parts.push(raw.stdout)
  if (parts.length === 0 && typeof raw?.content === 'string') parts.push(raw.content)
  let text = parts.join('\n') || (tool.status === 'completed' ? '已完成' : '工具结果未确认')
  if (text.length > 65_536) text = text.slice(0, 65_536) + '\n…'
  const exitCode = raw?.exitCode ?? text.match(/exit[_ ]code(?:\s*[:=])?\s*(-?\d+)/i)?.[1]
  if (tool.kind === 'execute' && exitCode !== undefined) text += '\n[exit code: ' + exitCode + ']'
  return text
}
