/** Normalize Peri's ACP usage_update into a stable, UI-friendly counter snapshot. */
export function usageSnapshot(update) {
  if (!update || update.sessionUpdate !== 'usage_update') return null
  const meta = update._meta ?? {}
  const inputTokens = finite(meta.inputTokens, finite(update.used, 0))
  const outputTokens = finite(meta.outputTokens, 0)
  const cacheReadTokens = finite(meta.cacheReadTokens, 0)
  const cacheWriteTokens = finite(meta.cacheWriteTokens, 0)
  const totalTokens = finite(meta.totalTokens, inputTokens + outputTokens)
  return {
    inputTokens, outputTokens, totalTokens, cacheReadTokens, cacheWriteTokens,
    ...(typeof meta.requestId === 'string' && meta.requestId ? { requestId: meta.requestId } : {}),
    ...(typeof meta.model === 'string' && meta.model ? { model: meta.model } : {}),
    ...(Number.isFinite(update.size) && update.size >= 0 ? { contextSize: update.size } : {}),
  }
}

/** DSH TokenUsage uses disjoint uncached input, unlike Peri's aggregate input. */
export function dshUsage(update) {
  const usage = usageSnapshot(update)
  if (!usage) return null
  return {
    inputTokens: Math.max(0, usage.inputTokens - usage.cacheReadTokens - usage.cacheWriteTokens),
    outputTokens: usage.outputTokens,
    totalTokens: usage.totalTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
  }
}

/** Preserve authoritative DSH usage, including disjoint cache and reasoning. */
export function nativeUsageSnapshot(usage) {
  if (!usage || !Number.isFinite(usage.inputTokens) || usage.inputTokens < 0 ||
      !Number.isFinite(usage.outputTokens) || usage.outputTokens < 0) return null
  const normalized = { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }
  for (const name of ['cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']) {
    if (Number.isFinite(usage[name]) && usage[name] >= 0) normalized[name] = usage[name]
  }
  const derived = normalized.inputTokens + normalized.outputTokens + (normalized.cacheReadTokens ?? 0) + (normalized.cacheWriteTokens ?? 0)
  normalized.totalTokens = finite(usage.totalTokens, derived)
  return normalized
}

/** Add disjoint usage without inventing optional cache/reasoning fields. */
export function addUsage(previous, usage) {
  const sum = { ...previous }
  for (const name of ['inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']) {
    if (usage[name] !== undefined) sum[name] = (sum[name] ?? 0) + usage[name]
  }
  return sum
}

function finite(value, fallback) {
  return Number.isFinite(value) && value >= 0 ? value : fallback
}

/**
 * Idempotently account completed model requests. Use the upstream requestId when
 * available; callers should otherwise supply their stable ACP request identity.
 * Retries with distinct request IDs count separately because they incur usage.
 */
export class UsageStats {
  #seen = new Set()
  #totals = { requests: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }

  recordNative(usage, requestId) {
    const normalized = nativeUsageSnapshot(usage)
    if (!normalized) return false
    return this.record({ sessionUpdate: 'usage_update', _meta: {
      ...normalized, requestId,
      inputTokens: normalized.inputTokens + (normalized.cacheReadTokens ?? 0) + (normalized.cacheWriteTokens ?? 0),
    } })
  }

  record(update, fallbackId) {
    const usage = usageSnapshot(update)
    if (!usage) return false
    const key = usage.requestId ?? fallbackId
    if (typeof key !== 'string' || !key) return false
    if (this.#seen.has(key)) return false
    this.#seen.add(key)
    this.#totals.requests++
    for (const name of ['inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens']) {
      this.#totals[name] += usage[name]
    }
    return true
  }

  snapshot() { return { ...this.#totals } }
}
