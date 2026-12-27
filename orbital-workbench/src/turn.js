// Only use this turn's recorded routes. The composer can already have
// switched to another model, and older history may have no usage record.
export function replyModels(turn, groups = []) {
  const routes = turn.data.get('turn-tail')?.tokenUsage?.routes ?? []
  const labels = routes.map(({ provider, model }) => {
    const group = groups.find(item => item.id === provider)
    const label = group?.models.find(item => item.id === model)?.name
    // The virtual enterprise key is shared by different managed models.
    return label || (model === 'mothership' ? undefined : model)
  })
  return [...new Set(labels.filter(Boolean))].join(' · ')
}

export function processRow(anchor, turn) {
  const tail = anchor.closest('[data-chat-flow-kind="turn-tail"]')
  if (!tail?.closest('[data-slot="main.conversation"] > [data-phase="active"]')) return null
  let row = tail.previousElementSibling
  while (row?.dataset.chatTurn === String(turn)) {
    if (row.dataset.chatFlowKind === 'turn-process') return row
    row = row.previousElementSibling
  }
  return null
}

// Coalesce mounted turns. Only a non-standard preset needs a roster lookup.
export function presetNames(ctx) {
  let pending
  return async id => {
    pending ??= ctx.remote.agentPresets.list().catch(() => null).finally(() => { pending = null })
    const roster = await pending
    if (roster?.ok) return roster.value.presets.find(p => p.id === id && !p.broken)?.name
  }
}
