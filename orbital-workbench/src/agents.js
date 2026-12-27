// Intersect the current member's catalog with the native runtime. A matching
// name, a legacy version or a locally created preset alone never earns a card.
export function availableAgents(catalog, roster) {
  if (!roster?.ok || !Array.isArray(roster.value?.presets) ||
      !Array.isArray(catalog?.resources) || catalog.unavailableKinds?.includes('agent')) return []
  const ready = new Set(roster.value.presets.filter(p => p?.broken === undefined && p?.id).map(p => p.id))
  return catalog.resources.flatMap(item => {
    if (item?.kind !== 'agent' || item.access !== 'direct' || item.current !== true ||
        typeof item.name !== 'string' || !item.name.trim() || typeof item.description !== 'string' ||
        typeof item.versionId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(item.versionId)) return []
    const id = 'enterprise-' + item.versionId
    return ready.has(id) ? [{ id, name: item.name, description: item.description }] : []
  })
}

export async function readAgents(ctx, signal) {
  const started = performance.now()
  const [response, roster] = await Promise.all([
    fetch('/api/v1/workbench/resources/catalog', {
      credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
      headers: { Accept: 'application/json', 'X-Mothership-Extension-Resources': '1' },
    }),
    ctx.remote.agentPresets.list(),
  ])
  signal.throwIfAborted()
  if (!response.ok) return null
  const envelope = await response.json()
  const trace = response.headers.get('X-Request-Id')
  const catalog = envelope?.data
  if (typeof envelope?.requestId !== 'string' || !envelope.requestId.trim() || Object.hasOwn(envelope, 'error') ||
      (trace && envelope.requestId !== trace) ||
      !Number.isFinite(catalog?.leaseMs) || catalog.leaseMs <= 0) return null
  const lease = Math.min(catalog.leaseMs, 30000) - (performance.now() - started)
  return lease > 0 ? { items: availableAgents(catalog, roster), lease } : null
}

export function canSelect(ctx, sessionId) {
  return !!sessionId && ctx.sidebarRight.mounted.getSnapshot() === sessionId &&
    ctx.sessions.list.getSnapshot().byId[sessionId]?.blank === true
}
