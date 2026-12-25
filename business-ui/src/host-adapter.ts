import type { Node, Nodes, Observable } from './transcript';

// Isolated DSH 0.2.2-rc.5 host contract adapter.
// All host-version-specific shapes, URI conventions, and gateway error codes
// live here so contract drift degrades safely instead of crashing the flow.

export interface Inbox { 'next-turn': readonly unknown[]; 'next-step': readonly unknown[] }
export interface SessionState {
  sessionId: string; running: boolean; removed: boolean; openState: string; pendingSubmissions: readonly unknown[];
  subagent: { address: { mode: string; childSessionId: string } } | null;
}
export interface PromptError {
  code?: string;
  retryable?: boolean;
  dispatched?: boolean;
}
export interface Session extends Observable<SessionState> {
  projections: { faceOf(name: 'inbox'): Observable<Inbox | undefined> };
  prompt(content: [{ type: 'text'; text: string }], mode: 'queue'): Promise<{ ok: true } | { ok: false; error?: PromptError }>;
}
export interface Scope {
  effect(run: () => () => void, label: string): () => void;
  get(name: 'conversation'): {
    blocks: { storeFor(id: string): Observable<unknown> };
    input: { for(scope: Scope): { state: Observable<{ phase: string }> } };
  } | undefined;
}
export interface Binding {
  sessionId: string; session: Session; ctx: Scope;
  eventSource: Observable<{ change: { kind: string; entries?: readonly {type: string; event: {type: string; seq: number}}[] } }>;
}
export interface Chat { nodes: Nodes; order: readonly string[]; timeline: { turnOrder: readonly number[] } }
export interface SuggestionHost {
  sessions?: { binding(id: string): Binding | undefined; sessionOf(scope: Scope): Session | undefined };
  uiSession?: {
    sessionStatus: Observable<ReadonlyMap<string, { running?: boolean; pendingInteraction?: unknown }>>;
    provide(descriptor: { resolve(binding: Binding): object }): () => void;
  };
  connection?: { state: Observable<string | undefined>; generation: Observable<{ id: number } | undefined> };
  remoteAccess?: { source(kind: 'session', id: string, endpoint: 'session/prompt' | 'subagents/prompt'): Observable<boolean> };
}

export interface SessionChannels {
  input: Observable<{ phase: string }>;
  block: Observable<unknown>;
  inbox: Observable<Inbox | undefined>;
  status: Observable<ReadonlyMap<string, { running?: boolean; pendingInteraction?: unknown }>>;
  prompt: Observable<boolean>;
  childPrompt: Observable<boolean>;
}

// DSH 0.2.2-rc.5 rejects these while preparing the invocation, before prompt can run.
// Transport, cancellation and result-validation failures may follow admission.
const refusedBeforeDispatch = new Set([
  'remote-access/denied', 'gateway/bad-request', 'gateway/ambiguous-endpoint', 'gateway/arguments-invalid',
  'gateway/binding-invalid', 'gateway/context-failed', 'gateway/context-not-found', 'gateway/context-unavailable',
  'gateway/definition-unavailable', 'gateway/input-invalid', 'gateway/invocation-unavailable', 'gateway/lookup-failed',
  'gateway/lookup-not-found', 'gateway/lookup-unavailable', 'gateway/method-unavailable', 'gateway/peer-disposed',
  'gateway/provider-mismatch', 'gateway/service-unavailable', 'gateway/signature-invalid',
]);

const subagentResourcePattern = /^dsh-resource:\/\/subagentchat\/session\/([^/?#]+)\?/;

export function isObservable<T = unknown>(value: unknown): value is Observable<T> {
  return !!value && typeof value === 'object' &&
    typeof (value as Observable<T>).getSnapshot === 'function' &&
    typeof (value as Observable<T>).subscribe === 'function';
}

export function safeRead<T>(read: () => T, fallback: T): T {
  try { return read(); } catch { return fallback; }
}

/** Extract the child session ID from a DSH 0.2.2-rc.5 subagentchat tab resource URI. */
export function parseSubagentTabSessionId(tab: { sessionId: string; kind: string; contentId: string }, mainSessionId: string): string | undefined {
  if (tab.sessionId !== mainSessionId || tab.kind !== 'subagentchat' || typeof tab.contentId !== 'string') return;
  const match = subagentResourcePattern.exec(tab.contentId);
  if (!match) return;
  try { return decodeURIComponent(match[1]); } catch { return; }
}

/** Resolve and validate all host observables required for gating suggested replies. Fail closed on drift. */
export function resolveSessionChannels(host: SuggestionHost, binding: Binding): SessionChannels | undefined {
  const { sessions, uiSession, connection, remoteAccess } = host;
  if (!sessions || !uiSession || !connection || !remoteAccess) return;
  if (typeof sessions.binding !== 'function' || typeof sessions.sessionOf !== 'function') return;
  if (!isObservable(connection.state) || !isObservable(connection.generation) || !isObservable(uiSession.sessionStatus)) return;
  if (!binding || typeof binding.sessionId !== 'string' || !isObservable(binding.session) ||
      typeof binding.session.prompt !== 'function' || !isObservable(binding.eventSource)) return;
  if (safeRead(() => sessions.sessionOf(binding.ctx), undefined) !== binding.session) return;

  return safeRead<SessionChannels | undefined>(() => {
    const conversation = binding.ctx?.get?.('conversation');
    if (!conversation) return;
    const input = conversation.input?.for?.(binding.ctx)?.state;
    const block = conversation.blocks?.storeFor?.(binding.sessionId);
    const inbox = binding.session.projections?.faceOf?.('inbox');
    const prompt = remoteAccess.source?.('session', binding.sessionId, 'session/prompt');
    const childPrompt = remoteAccess.source?.('session', binding.sessionId, 'subagents/prompt');
    if (!isObservable<{ phase: string }>(input) || !isObservable(block) || !isObservable<Inbox | undefined>(inbox) ||
        !isObservable<boolean>(prompt) || !isObservable<boolean>(childPrompt)) return;
    return { input, block, inbox, status: uiSession.sessionStatus, prompt, childPrompt };
  }, undefined);
}

/** Verify the host session, permissions, and input/inbox state allow dispatching a prompt. */
export function canDispatchInSession(
  host: Required<SuggestionHost>,
  binding: Binding,
  channels: SessionChannels,
  engine: { session?: string; hasSession(id: string): boolean },
  baselineGeneration: number | undefined,
): boolean {
  const { sessionId, session, ctx } = binding;
  return safeRead(() => {
    if (!engine.hasSession(sessionId) || host.sessions.binding(sessionId) !== binding ||
        host.sessions.sessionOf(ctx) !== session || host.connection.state.getSnapshot() !== 'connected' ||
        baselineGeneration === undefined || baselineGeneration !== host.connection.generation.getSnapshot()?.id ||
        !channels.prompt.getSnapshot()) return false;
    const live = session.getSnapshot();
    if (!live || typeof live !== 'object') return false;
    const child = live.subagent?.address;
    if (live.sessionId !== sessionId || live.openState !== 'open' || live.removed || live.running ||
        !Array.isArray(live.pendingSubmissions) || live.pendingSubmissions.length > 0 ||
        (child ? !channels.childPrompt.getSnapshot() || child.mode !== 'continuable' || child.childSessionId !== sessionId :
          live.subagent !== null || engine.session !== sessionId)) return false;
    const ui = channels.status.getSnapshot()?.get(sessionId);
    const pending = channels.inbox.getSnapshot();
    const inputState = channels.input.getSnapshot();
    if (ui?.running || ui?.pendingInteraction !== undefined || channels.block.getSnapshot() !== undefined ||
        inputState?.phase !== 'plain' || pending?.['next-turn']?.length || pending?.['next-step']?.length) return false;
    return true;
  }, false);
}

/** Verify the turn-tail and assistant node represent the authoritative, completed latest turn. */
export function resolveCompletedTailMessageId(chat: Observable<Chat | undefined>, tail: Node, assistant: Node): string | undefined {
  return safeRead(() => {
    const view = chat.getSnapshot();
    const turn = tail.location.turn;
    const messageId = assistant.data.finalNode?.messageId;
    if (!view || !turn?.start || turn.status !== 'closed' || turn.end?.data.reason.kind !== 'completed' ||
        !Array.isArray(view.timeline?.turnOrder) || view.timeline.turnOrder.at(-1) !== turn.turn ||
        !Array.isArray(view.order) || view.order.at(-1) !== tail.key || view.nodes?.get(tail.key) !== tail ||
        tail.data.branchUnavailable !== false || !messageId || tail.data.closing?.finalNode.messageId !== messageId ||
        view.nodes.get(assistant.key) !== assistant || assistant.visibility !== 'visible' ||
        assistant.data.status !== 'settled' || assistant.location.turn?.turn !== turn.turn) return;
    return messageId;
  }, undefined);
}

/** Classify a failed prompt response into explicit pre-dispatch rejection vs uncertain outcome. */
export function classifyPromptFailure(error: PromptError | undefined): 'rejected' | 'unknown' {
  if (!error || typeof error !== 'object') return 'unknown';
  // Prefer explicit host dispatch semantics if a future DSH version provides them.
  if (error.dispatched === false) return 'rejected';
  if (error.dispatched === true) return 'unknown';
  if (typeof error.code !== 'string' || !error.code) return 'unknown';
  const declined = refusedBeforeDispatch.has(error.code) ||
    (/^(session|subagent)\//.test(error.code) && error.code !== 'session/wait-timeout');
  return declined ? 'rejected' : 'unknown';
}
