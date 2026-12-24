import type { Node, Nodes, Observable } from './transcript';

// Public rc.5 faces. Only read submission state, never adopt or edit the draft.
interface Inbox { 'next-turn': readonly unknown[]; 'next-step': readonly unknown[] }
interface SessionState {
  sessionId: string; running: boolean; removed: boolean; openState: string; pendingSubmissions: readonly unknown[];
  subagent: {address: {mode: string; childSessionId: string}} | null;
}
interface Session extends Observable<SessionState> {
  projections: {faceOf(name: 'inbox'): Observable<Inbox | undefined>};
  prompt(content: [{type: 'text'; text: string}], mode: 'queue'): Promise<{ok: true} | {ok: false; error: {code: string}}>;
}
interface Scope {
  effect(run: () => () => void, label: string): () => void;
  get(name: 'conversation'): {
    blocks: {storeFor(id: string): Observable<unknown>};
    input: {for(scope: Scope): {state: Observable<{phase: string}>}};
  } | undefined;
}
export interface Binding {
  sessionId: string; session: Session; ctx: Scope;
  eventSource: Observable<{change: {kind: string}}>;
}
export interface Chat { nodes: Nodes; order: readonly string[]; timeline: {turnOrder: readonly number[]} }
export interface SuggestionHost {
  sessions?: {binding(id: string): Binding | undefined; sessionOf(scope: Scope): Session | undefined};
  uiSession?: {
    sessionStatus: Observable<ReadonlyMap<string, {running?: boolean; pendingInteraction?: unknown}>>;
    provide(descriptor: {resolve(binding: Binding): object}): () => void;
  };
  connection?: {state: Observable<string | undefined>; generation: Observable<{id: number} | undefined>};
  remoteAccess?: {source(kind: 'session', id: string, endpoint: 'session/prompt' | 'subagents/prompt'): Observable<boolean>};
}

type State = 'hidden' | 'ready' | 'sending' | 'rejected' | 'unknown';
interface Attempt { messageId: string; state: State }

// rc.5 rejects these while preparing the invocation, before prompt can run.
// Transport, cancellation and result-validation failures may follow admission.
const refusedBeforeDispatch = new Set([
  'remote-access/denied', 'gateway/bad-request', 'gateway/ambiguous-endpoint', 'gateway/arguments-invalid',
  'gateway/binding-invalid', 'gateway/context-failed', 'gateway/context-not-found', 'gateway/context-unavailable',
  'gateway/definition-unavailable', 'gateway/input-invalid', 'gateway/invocation-unavailable', 'gateway/lookup-failed',
  'gateway/lookup-not-found', 'gateway/lookup-unavailable', 'gateway/method-unavailable', 'gateway/peer-disposed',
  'gateway/provider-mismatch', 'gateway/service-unavailable', 'gateway/signature-invalid',
]);
export interface SuggestionSession {
  subscribe(notify: () => void): () => void;
  state(tail: Node, assistant: Node): State;
  send(tail: Node, assistant: Node, text: string): Promise<void>;
}

interface EngineScope { session?: string; hasSession(id: string): boolean; subscribe(fn: () => void): () => void }
interface Lock { current?: Attempt; listeners: Set<() => void> }

// A prompt can outlive the last tab retaining its Session. Keep the last receipt
// per session in the engine, not on the disposable binding or React component.
export class SuggestionSessions {
  private readonly locks = new Map<string, Lock>();
  private readonly baselines = new Map<Binding, {generation?: number; dispose(): void}>();

  // Observe every materialized Session, even when the original DSH flow is
  // selected. First rendering Business UI is not evidence of a fresh window.
  observe(host: SuggestionHost) {
    const {uiSession, connection} = host;
    if (!uiSession || !connection) return;
    return uiSession.provide({resolve: binding => {
      if (!this.baselines.has(binding)) this.track(binding, connection.generation);
      return {};
    }});
  }

  private track(binding: Binding, generation: Observable<{id: number} | undefined>) {
    const {sessionId, eventSource} = binding;
    // connected precedes history replay. Only a full replacement, not an
    // older-page prepend or an incremental event, admits the new generation.
    const record = {generation: generation.getSnapshot()?.id, dispose: binding.ctx.effect(() => {
      const stop = eventSource.subscribe(() => {
        if (eventSource.getSnapshot().change.kind !== 'replace') return;
        record.generation = generation.getSnapshot()?.id;
        const lock = this.locks.get(sessionId);
        if (lock) for (const notify of lock.listeners) notify();
      });
      return () => {
        stop();
        this.baselines.delete(binding);
        if (!this.locks.get(sessionId)?.current) this.locks.delete(sessionId);
      };
    }, 'Business UI: suggested reply history')};
    this.baselines.set(binding, record);
  }

  bind(host: SuggestionHost, binding: Binding, chat: Observable<Chat | undefined>, engine: EngineScope, enabled: () => boolean) {
    const {sessions, uiSession, connection, remoteAccess} = host;
    const baseline = this.baselines.get(binding);
    if (!baseline || !sessions || !uiSession || !connection || !remoteAccess || sessions.sessionOf(binding.ctx) !== binding.session) return;
    let lock = this.locks.get(binding.sessionId);
    if (!lock) this.locks.set(binding.sessionId, lock = {listeners: new Set()});
    return createSession({sessions, uiSession, connection, remoteAccess}, binding, chat, engine, lock, baseline, enabled);
  }

  dispose() {
    for (const record of this.baselines.values()) record.dispose();
    this.locks.clear();
  }
}

function createSession({sessions, uiSession, connection, remoteAccess}: Required<SuggestionHost>, binding: Binding,
  chat: Observable<Chat | undefined>, engine: EngineScope, lock: Lock, baseline: {generation?: number}, enabled: () => boolean): SuggestionSession | undefined {
  const {sessionId, session, ctx} = binding;
  const conversation = ctx.get('conversation');
  if (!conversation) return;
  const input = conversation.input.for(ctx).state;
  const block = conversation.blocks.storeFor(sessionId);
  const inbox = session.projections.faceOf('inbox');
  const status = uiSession.sessionStatus;
  const prompt = remoteAccess.source('session', sessionId, 'session/prompt');
  const childPrompt = remoteAccess.source('session', sessionId, 'subagents/prompt');
  const publish = () => { for (const listener of lock.listeners) listener(); };

  const state = (tail: Node, assistant: Node): State => {
    if (!enabled() || !engine.hasSession(sessionId) || sessions.binding(sessionId) !== binding ||
        sessions.sessionOf(ctx) !== session || connection.state.getSnapshot() !== 'connected' ||
        baseline.generation === undefined || baseline.generation !== connection.generation.getSnapshot()?.id || !prompt.getSnapshot()) return 'hidden';
    const live = session.getSnapshot();
    const child = live.subagent?.address;
    if (live.sessionId !== sessionId || live.openState !== 'open' || live.removed || live.running || live.pendingSubmissions.length ||
        (child ? !childPrompt.getSnapshot() || child.mode !== 'continuable' || child.childSessionId !== sessionId :
          live.subagent !== null || engine.session !== sessionId)) return 'hidden';
    const ui = status.getSnapshot().get(sessionId);
    const pending = inbox.getSnapshot();
    if (ui?.running || ui?.pendingInteraction !== undefined || block.getSnapshot() !== undefined || input.getSnapshot().phase !== 'plain' ||
        pending?.['next-turn'].length || pending?.['next-step'].length) return 'hidden';

    // A turn-tail is also emitted on cancellation. The authoritative timeline can
    // already be ahead of the visible flow (paging or a new user submission).
    const view = chat.getSnapshot();
    const turn = tail.location.turn;
    const messageId = assistant.data.finalNode?.messageId;
    if (!view || !turn?.start || turn.status !== 'closed' || turn.end?.data.reason.kind !== 'completed' ||
        view.timeline.turnOrder.at(-1) !== turn.turn || view.order.at(-1) !== tail.key || view.nodes.get(tail.key) !== tail ||
        tail.data.branchUnavailable !== false || !messageId || tail.data.closing?.finalNode.messageId !== messageId ||
        view.nodes.get(assistant.key) !== assistant || assistant.visibility !== 'visible' || assistant.data.status !== 'settled' ||
        assistant.location.turn?.turn !== turn.turn) return 'hidden';
    return lock.current?.messageId === messageId ? lock.current.state : 'ready';
  };

  return {
    state,
    subscribe(notify) {
      lock.listeners.add(notify);
      const stops = [engine, session, chat, connection.state, connection.generation, prompt, childPrompt, status, block, input, inbox]
        .map(source => source.subscribe(notify));
      return () => { lock.listeners.delete(notify); for (const stop of stops) stop(); };
    },
    async send(tail, assistant, text) {
      const before = state(tail, assistant);
      if (before !== 'ready' && before !== 'rejected') return;
      const attempt: Attempt = {messageId: assistant.data.finalNode!.messageId!, state: 'sending'};
      lock.current = attempt;
      publish();
      try {
        // Same payload as conversation.send, retaining the per-request error
        // code instead of parsing its thrown string or a shared promptError.
        const result = await session.prompt([{type:'text', text}], 'queue');
        if (result.ok) attempt.state = 'hidden';
        else {
          const code = result.error.code;
          const declined = refusedBeforeDispatch.has(code) || (/^(session|subagent)\//.test(code) && code !== 'session/wait-timeout');
          attempt.state = declined ? 'rejected' : 'unknown';
        }
      } catch {
        attempt.state = 'unknown';
      }
      if (lock.current === attempt) publish();
    },
  };
}
