const commands = [
  ['goal', '查看或设置 Peri 的长程目标', '[目标或子命令]'],
  ['multitask', '在 Peri 中并行处理多项任务', '[任务描述]'],
  ['ultracode', '使用 Peri 的多 Agent 工作流', '[任务描述]'],
  ['compact', '压缩 Peri 会话上下文'],
]

/** Peri's coordinator mode remains selected until an explicit exit in the active session. */
export function multitaskMode(command, text, active) {
  if (command === 'multitask') {
    if (text.slice('/multitask'.length).trim().toLowerCase() === 'off') return { active: false, scope: undefined }
    return { active: true, scope: command }
  }
  return { active, scope: command ?? (active ? 'multitask' : undefined) }
}

function matches(entry, message) {
  const [part] = message.content
  return entry && message.role === 'user' && message.source?.kind === 'user' &&
    message.content.length === 1 && part.type === 'text' && part.text === entry.text
}

/** Keep ordinary steering and native commands in their original order across separate ACP calls. */
export function periInputBatch(messages, pending) {
  const index = messages.findIndex(message => {
    const entry = pending?.get(message.id)
    return matches(entry, message) && !entry.discarded
  })
  const count = index === -1 ? messages.length : Math.max(1, index)
  return { run: messages.slice(0, count), defer: messages.slice(count),
    command: index === 0 ? pending.get(messages[0].id).name : undefined }
}

/** DSH can move a command between queues by removing and reinserting the same message. */
export function periInboxInserted(pending, message) {
  const entry = pending?.get(message.id)
  if (matches(entry, message)) entry.discarded = false
}

/** Register Peri commands through the receiving agent's scoped DSH registry. */
export function registerPeriCommands(registry, send) {
  const releases = []
  const dispose = () => {
    for (const release of releases.splice(0).reverse()) release()
  }
  try {
    for (const [name, description, hint] of commands) {
      releases.push(registry.register({
        name,
        description,
        ...(hint ? { input: { hint } } : {}),
        // The queued user message owns the command line in session history.
        recordInput: false,
        async handler({ agent, rawInput, signal }) {
          signal.throwIfAborted()
          if (name === 'compact' && rawInput.trim()) {
            return { kind: 'error', text: '/compact 不接受参数。' }
          }
          // DSH includes the separator in rawInput. Peri owns the argument syntax.
          const text = name === 'compact' ? '/compact' : `/${name}${rawInput}`
          await send({ agent, name, text, signal })
          return { kind: 'success' }
        },
      }))
    }
  } catch (error) {
    dispose()
    throw error
  }
  return dispose
}
