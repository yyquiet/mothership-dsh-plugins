import { randomUUID } from 'node:crypto'
import { ToolRejection } from './tool-rejection.js'
import { createImageBridge } from './image-content.js'

/** Stable Peri-side model name. The actual route always comes from DSH. */
export const CURRENT_DSH_MODEL = 'dsh-current'

function fromWireTool(call) {
  if (call?.type !== 'function' || typeof call.id !== 'string' || !call.id ||
      typeof call.function?.name !== 'string' || typeof call.function.arguments !== 'string') {
    throw new Error('Peri 工具历史无效。')
  }
  return { type: 'tool-call', id: call.id, name: call.function.name, arguments: call.function.arguments }
}

function originFor(calls, selection, origins) {
  const origin = calls.length ? origins.get(calls[0].id) : undefined
  return origin ?? selection
}

/** Peri expands selected built-in commands locally before the first model request.
 * Their SkillTool pair is runtime context, not a model-authored tool round (and
 * has no model reasoning/signature). Preserve it as context instead of fabricating
 * one. Match only pinned command/skill shapes; never rewrite tracked model calls.
 */
function runtimeCommandContext(message, result, origins) {
  if (message?.role !== 'assistant' || message.content !== '' ||
      message.reasoning_content !== '' || message.tool_calls?.length !== 1) return
  const call = message.tool_calls[0]
  if (call?.type !== 'function' || typeof call.id !== 'string' || !call.id || origins.has(call.id) ||
      call.function?.name !== 'SkillTool' || result?.role !== 'tool' || result.tool_call_id !== call.id ||
      typeof result.content !== 'string' ||
      !result.content.startsWith('This skill is served by MCP server "peri", uri: skill://builtin/')) return
  let args
  try { args = JSON.parse(call.function.arguments) } catch { return }
  const skill = args?.skill_name
  const commands = { goal: 'goal', multitask: 'multitask', ultracode: 'ultracode' }
  if (typeof skill !== 'string' || commands[skill] !== skill || Object.keys(args).length !== 1) return
  const uri = `This skill is served by MCP server "peri", uri: skill://builtin/${skill}/SKILL.md.`
  if (!result.content.startsWith(uri)) return
  return { role: 'user', content: `[Peri runtime context: the /${commands[skill]} command loaded the following skill locally; this is not a model tool call.]\n` + result.content }
}

export async function fromWireHistory(rows, selection, origins, images = createImageBridge(), signal) {
  if (!Array.isArray(rows)) throw new Error('Peri 模型请求缺少消息。')
  const normalized = []
  for (let index = 0; index < rows.length; index++) {
    const context = runtimeCommandContext(rows[index], rows[index + 1], origins)
    normalized.push(context ?? rows[index])
    if (context) index++
  }
  return Promise.all(normalized.map(async message => {
    const content = await images.content(message.content, signal)
    const id = randomUUID()
    switch (message.role) {
      case 'system':
      case 'developer':
        return { id, role: 'system', source: { kind: 'system-prompt' }, content }
      case 'user':
        return { id, role: 'user', source: { kind: 'user' }, content }
      case 'assistant': {
        const calls = (message.tool_calls ?? []).map(fromWireTool)
        const { provider, model } = originFor(calls, selection, origins)
        const previousReasoning = message.reasoning_content ?? message.reasoning
        if (calls.length && calls.every(call => origins.get(call.id)?.provider === provider && origins.get(call.id)?.model === model) && provider === selection.provider && model === selection.model &&
            typeof previousReasoning === 'string' && previousReasoning) {
          content.unshift({ type: 'reasoning', text: previousReasoning })
        }
        return { id, role: 'assistant', source: { kind: 'model', provider, model }, content: [...content, ...calls] }
      }
      case 'tool': {
        const callId = message.tool_call_id
        if (typeof callId !== 'string' || !callId) throw new Error('Peri 工具结果缺少调用 ID。')
        return { id, role: 'tool', toolCallId: callId, source: { kind: 'tool', callId }, content }
      }
      default:
        throw new Error('Peri 模型请求含有不支持的消息角色。')
    }
  }))
}

function usageOnWire(usage) {
  const cached = usage.cacheReadTokens ?? 0
  const prompt = usage.inputTokens + cached + (usage.cacheWriteTokens ?? 0)
  return {
    prompt_tokens: prompt,
    completion_tokens: usage.outputTokens,
    total_tokens: usage.totalTokens ?? prompt + usage.outputTokens,
    ...(cached > 0 && { prompt_tokens_details: { cached_tokens: cached } }),
    ...(usage.reasoningTokens && { completion_tokens_details: { reasoning_tokens: usage.reasoningTokens } }),
  }
}

function requestedControls(body, controls, model) {
  const limit = body.max_completion_tokens ?? body.max_tokens
  if (!Number.isSafeInteger(limit) || limit < 1) return controls
  // Peri's standalone cap can exceed a small selected DSH model's context.
  const context = model.context?.contextWindow
  return { ...controls, maxTokens: context > 1 ? Math.min(limit, Math.max(1, Math.floor(context / 2))) : limit }
}

function guidance(messages, text) {
  if (!text) return messages
  const block = { type: 'text', text }
  if (messages[0]?.role === 'system') {
    return [{ ...messages[0], content: [...messages[0].content, block] }, ...messages.slice(1)]
  }
  return [{ id: randomUUID(), role: 'system', source: { kind: 'system-prompt' }, content: [block] }, ...messages]
}

async function* attemptCompletion(prepared, request, frame, { selection, signal, body, origins, verifyTool, envelope, onUsage, usageId }) {
  const calls = []
  let usage
  const streamed = new Set()
  for await (const chunk of prepared.stream(request)) {
    switch (chunk.type) {
      case 'text-delta':
      case 'reasoning-delta': {
        streamed.add(chunk.index)
        yield frame(chunk.type === 'text-delta' ? { content: chunk.text } : { reasoning_content: chunk.text })
        break
      }
      case 'block-end': {
        const block = chunk.block
        if (block.type === 'tool-call') calls.push(block)
        else if (!streamed.has(chunk.index) && block.type === 'text') yield frame({ content: block.text })
        else if (!streamed.has(chunk.index) && block.type === 'reasoning') yield frame({ reasoning_content: block.text })
        break
      }
      case 'usage':
        usage = chunk.usage
        onUsage?.(usage, usageId)
        break
      case 'finish': {
        const kind = chunk.reason.kind
        if (kind === 'aborted') signal?.throwIfAborted()
        if (kind === 'error' && chunk.reason.failure) {
          throw Object.assign(new Error('DSH 模型请求失败。'), { failure: chunk.reason.failure })
        }
        if (!['tool-calls', 'stop', 'max-tokens'].includes(kind)) throw new Error('DSH 当前模型没有完成请求。')
        if (kind === 'max-tokens' && calls.length) throw new Error('DSH 工具调用因输出上限而不完整，未执行。')
        if (calls.length || kind === 'tool-calls') {
          if (!calls.length || calls.length > 128) throw new Error('DSH 当前模型返回了不完整或过多的工具调用。')
          const ids = new Set()
          for (const call of calls) {
            if (typeof call.id !== 'string' || !call.id || ids.has(call.id)) throw new Error('DSH 模型工具调用 ID 缺失或重复。')
            ids.add(call.id)
          }
          let checked
          try {
            checked = verifyTool.batch ? verifyTool.batch(calls) : calls.map(call => verifyTool(call) ?? call)
          } catch (error) {
            if (error instanceof ToolRejection) return error
            throw error
          }
          for (const call of checked) origins.set(call.id, { provider: selection.provider, model: selection.model })
          while (origins.size > 4096) origins.delete(origins.keys().next().value)
          yield frame({ tool_calls: checked.map((call, index) => ({ index, id: call.id, type: 'function',
            function: { name: call.name, arguments: call.arguments } })) })
        }
        yield frame({}, kind === 'max-tokens' ? 'length' : calls.length ? 'tool_calls' : 'stop')
        if (usage && body.stream_options?.include_usage !== false) yield { ...envelope, choices: [], usage: usageOnWire(usage) }
        return
      }
    }
  }
  throw new Error('DSH 当前模型未返回完成标记。')
}

/** Convert Peri history into a DSH model-only request and return Chat Completions SSE frames. */
export async function* nativeCompletion({ body, tools, selection, sessionId, signal, llm, origins, verifyTool, instructions, images, attachments, onUsage }) {
  let messages = guidance(await fromWireHistory(body.messages, selection, origins, images ?? createImageBridge(attachments), signal), instructions)
  const schemas = tools.map(({ function: definition }) => ({
    name: definition.name, description: definition.description ?? '', parameters: definition.parameters ?? { type: 'object' },
  }))
  const envelope = { id: 'chatcmpl-peri-' + randomUUID(), object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000), model: CURRENT_DSH_MODEL }
  const frame = (delta, finish_reason = null) => ({ ...envelope, choices: [{ index: 0, delta, finish_reason }] })

  for (let attempt = 0; attempt < 2; attempt++) {
    signal?.throwIfAborted()
    const prepared = await llm.prepareCall(selection, signal,
      (controls, model) => requestedControls(body, controls, model))
    if (attempt === 0) yield frame({ role: 'assistant' })
    const request = { ...prepared.config, messages, tools: schemas, signal, sessionId }
    const rejection = yield* attemptCompletion(prepared, request, frame, { selection, signal, body, origins, verifyTool, envelope,
      onUsage, usageId: envelope.id + ':' + attempt })
    if (!rejection) return
    if (attempt === 0) {
      messages = guidance(messages, 'The previous attempt called a tool that DSH rejected before execution. ' +
        rejection.message + ' Use the listed tool schema, or explain the limitation to the user.')
    } else {
      signal?.throwIfAborted()
      yield frame({ content: '\n\nPeri 工具未执行。' + rejection.message })
      yield frame({}, 'stop')
    }
  }
}
