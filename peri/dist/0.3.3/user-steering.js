import { randomUUID } from 'node:crypto'

/** Parse Peri 5.6.5's decoded peri/agent_event queue-change event. */
export function userQueueSnapshot(params) {
  if (!params || (params.type ?? params.event) !== 'user_input_queue_changed') return null
  const value = params.value ?? {}
  const snapshot = value.snapshot
  if (!snapshot || typeof snapshot !== 'object') return null
  const items = Array.isArray(snapshot.items) ? snapshot.items : []
  return {
    sessionId: typeof snapshot.sessionId === 'string' ? snapshot.sessionId : undefined,
    generation: typeof snapshot.generation === 'string' ? snapshot.generation : undefined,
    revision: snapshot.revision,
    activeRequestId: snapshot.activeRequestId,
    items: items.map(item => ({ ...item })),
    terminalItems: (Array.isArray(snapshot.terminalItems) ? snapshot.terminalItems : []).map(item => ({ ...item })),
  }
}

/** Compare a queue snapshot with the previous one; no synthetic ACP command. */
export function newlyQueued(previous, next) {
  const seen = new Set((previous?.items ?? []).map(item => item.inputId).filter(Boolean))
  return (next?.items ?? []).filter(item => item.inputId && !seen.has(item.inputId))
}

/**
 * Queue transport for negotiated peri.userInputQueue. Keep the returned immutable
 * command envelope when retrying a timed-out RPC: changing commandId could create
 * a second delivery. No retry is automatic, and generation mismatches fail closed.
 */
export class UserSteering {
  constructor(client, sessionId) {
    this.client = client
    this.sessionId = sessionId
    this.generation = undefined
    this.revision = -1
  }

  async refresh() {
    const snapshot = await this.client.call('session/input/snapshot', { sessionId: this.sessionId })
    this.accept(snapshot)
    return snapshot
  }

  accept(snapshot) {
    if (!snapshot || snapshot.sessionId !== this.sessionId || typeof snapshot.generation !== 'string') throw new Error('Peri input snapshot identity mismatch')
    if (this.generation && this.generation !== snapshot.generation) throw new Error('Peri input generation changed; reconcile before retrying')
    if (snapshot.revision < this.revision) return false
    this.generation = snapshot.generation
    this.revision = snapshot.revision
    return true
  }

  enqueueRequest({ inputId = randomUUID(), content, originalDraft, commandId = randomUUID() }) {
    if (!this.generation) throw new Error('Refresh the Peri input snapshot before enqueueing')
    return Object.freeze({ method: 'session/input/enqueue', params: Object.freeze({
      sessionId: this.sessionId, generation: this.generation, commandId, inputId,
      content: structuredClone(content), originalDraft,
    }) })
  }

  dispatchRequest(inputIds, commandId = randomUUID()) {
    if (!this.generation) throw new Error('Refresh the Peri input snapshot before dispatching')
    return Object.freeze({ method: 'session/input/dispatch', params: Object.freeze({
      sessionId: this.sessionId, generation: this.generation, commandId, inputIds: [...inputIds],
    }) })
  }

  takebackRequest(inputId, commandId = randomUUID()) {
    if (!this.generation) throw new Error('Refresh the Peri input snapshot before taking back')
    return Object.freeze({ method: 'session/input/takeback', params: Object.freeze({
      sessionId: this.sessionId, generation: this.generation, commandId, inputId,
    }) })
  }

  async send(request) {
    if (request.params.sessionId !== this.sessionId || request.params.generation !== this.generation) throw new Error('Stale Peri input request')
    const response = await this.client.call(request.method, request.params)
    if (response.snapshot) this.accept(response.snapshot)
    return response
  }
}
