import type { Node, Observable } from './transcript';
import {
  canDispatchInSession,
  classifyPromptFailure,
  isObservable,
  resolveCompletedTailMessageId,
  resolveSessionChannels,
  safeRead,
  type Binding,
  type Chat,
  type SuggestionHost,
} from './host-adapter';

export type { Binding, Chat, SuggestionHost } from './host-adapter';

type State = 'hidden' | 'ready' | 'sending' | 'rejected' | 'unknown';
interface Attempt { messageId: string; state: State; text?: string; dismissed?: boolean }

export interface SuggestionSession {
  subscribe(notify: () => void): () => void;
  state(tail: Node, assistant: Node): State;
  pendingText?(tail: Node, assistant: Node): string | undefined;
  dismiss?(tail: Node, assistant: Node): void;
  send(tail: Node, assistant: Node, text: string): Promise<void>;
}

interface EngineScope { session?: string; hasSession(id: string): boolean; subscribe(fn: () => void): () => void }
interface Lock { current?: Attempt; listeners: Set<() => void> }

const MAX_LOCK_ENTRIES = 128;

// A prompt can outlive the last tab retaining its Session. Keep the last receipt
// per session in the engine, not on the disposable binding or React component.
export class SuggestionSessions {
  private readonly locks = new Map<string, Lock>();
  private readonly baselines = new Map<Binding, { generation?: number; dispose(): void }>();
  private readonly bound = new Map<Binding, {
    host: SuggestionHost; chat: Observable<Chat | undefined>; engine: EngineScope; enabled: () => boolean; session: SuggestionSession;
  }>();

  // Observe every materialized Session, even when the original DSH flow is
  // selected. First rendering Business UI is not evidence of a fresh window.
  observe(host: SuggestionHost) {
    const { uiSession, connection } = host;
    if (!uiSession || typeof uiSession.provide !== 'function' || !connection || !isObservable(connection.generation) || !isObservable(connection.state)) return;
    return safeRead(() => uiSession.provide({
      resolve: binding => {
        if (binding && !this.baselines.has(binding)) this.track(binding, connection);
        return {};
      },
    }), undefined);
  }

  private track(binding: Binding, { generation, state }: NonNullable<SuggestionHost['connection']>) {
    if (!isObservable(binding.eventSource) || typeof binding.ctx?.effect !== 'function') return;
    const { sessionId, eventSource } = binding;
    const currentGeneration = () => safeRead(() => generation.getSnapshot()?.id, undefined);
    const record: { generation?: number; dispose(): void } = {
      generation: currentGeneration(),
      dispose: () => {},
    };
    const dispose = safeRead(() => binding.ctx.effect(() => {
      // session/follow and $events resume independently. A fresh journal can
      // arrive during the handshake, before $events assigns its generation.
      let awaitingGeneration = false;
      const stopState = state.subscribe(() => {
        if (state.getSnapshot() === 'disconnected') awaitingGeneration = false;
      });
      const stopGeneration = generation.subscribe(() => {
        if (!awaitingGeneration) return;
        const id = currentGeneration();
        if (id === undefined) return;
        record.generation = id;
        awaitingGeneration = false;
      });
      const stop = eventSource.subscribe(() => {
        if (safeRead(() => eventSource.getSnapshot()?.change?.kind, undefined) !== 'replace') return;
        record.generation = currentGeneration();
        const phase = record.generation === undefined ? safeRead(() => state.getSnapshot(), undefined) : undefined;
        awaitingGeneration = phase === 'connecting' || phase === 'connected';
        const lock = this.locks.get(sessionId);
        if (lock) for (const notify of lock.listeners) notify();
      });
      return () => {
        stop();
        stopGeneration();
        stopState();
        this.baselines.delete(binding);
        this.bound.delete(binding);
        if (!this.locks.get(sessionId)?.current) this.locks.delete(sessionId);
        this.pruneLocks();
      };
    }, 'Business UI: suggested reply history'), undefined);
    if (typeof dispose !== 'function') return;
    record.dispose = dispose;
    this.baselines.set(binding, record);
  }

  private touchLock(sessionId: string): Lock {
    let lock = this.locks.get(sessionId);
    if (lock) {
      // Refresh LRU order.
      this.locks.delete(sessionId);
      this.locks.set(sessionId, lock);
      return lock;
    }
    lock = { listeners: new Set() };
    this.locks.set(sessionId, lock);
    this.pruneLocks();
    return lock;
  }

  private pruneLocks() {
    if (this.locks.size <= MAX_LOCK_ENTRIES) return;
    const activeSessions = new Set<string>();
    for (const binding of this.baselines.keys()) activeSessions.add(binding.sessionId);
    for (const [id, lock] of this.locks) {
      if (this.locks.size <= MAX_LOCK_ENTRIES) break;
      if (lock.listeners.size > 0 || activeSessions.has(id) || lock.current?.state === 'sending') continue;
      this.locks.delete(id);
    }
  }

  bind(host: SuggestionHost, binding: Binding, chat: Observable<Chat | undefined>, engine: EngineScope, enabled: () => boolean) {
    const baseline = this.baselines.get(binding);
    if (!baseline || !isObservable(chat)) return;
    const cached = this.bound.get(binding);
    if (cached && cached.host === host && cached.chat === chat && cached.engine === engine && cached.enabled === enabled) {
      return cached.session;
    }
    const channels = resolveSessionChannels(host, binding);
    if (!channels) return;
    const lock = this.touchLock(binding.sessionId);
    const session = createSession(host as Required<SuggestionHost>, binding, channels, chat, engine, lock, baseline, enabled);
    this.bound.set(binding, { host, chat, engine, enabled, session });
    return session;
  }

  dispose() {
    for (const record of this.baselines.values()) safeRead(() => record.dispose(), undefined);
    this.baselines.clear();
    this.bound.clear();
    this.locks.clear();
  }
}

function createSession(
  host: Required<SuggestionHost>,
  binding: Binding,
  channels: NonNullable<ReturnType<typeof resolveSessionChannels>>,
  chat: Observable<Chat | undefined>,
  engine: EngineScope,
  lock: Lock,
  baseline: { generation?: number },
  enabled: () => boolean,
): SuggestionSession {
  const { session } = binding;
  const publish = () => { for (const listener of lock.listeners) listener(); };

  const resolveMessageId = (tail: Node, assistant: Node): string | undefined => {
    if (!enabled()) return;
    if (!canDispatchInSession(host, binding, channels, engine, baseline.generation)) return;
    return resolveCompletedTailMessageId(chat, tail, assistant);
  };

  const state = (tail: Node, assistant: Node): State => {
    const messageId = resolveMessageId(tail, assistant);
    if (!messageId) return 'hidden';
    if (lock.current?.messageId !== messageId) return 'ready';
    if (lock.current.state === 'unknown' && lock.current.dismissed) return 'hidden';
    return lock.current.state;
  };

  return {
    state,
    pendingText(tail, assistant) {
      const messageId = resolveMessageId(tail, assistant);
      if (!messageId || lock.current?.messageId !== messageId || lock.current.state !== 'sending') return;
      return lock.current.text;
    },
    dismiss(tail, assistant) {
      const messageId = assistant.data.finalNode?.messageId;
      if (!messageId || lock.current?.messageId !== messageId || lock.current.state !== 'unknown' || lock.current.dismissed) return;
      lock.current.dismissed = true;
      publish();
    },
    subscribe(notify) {
      lock.listeners.add(notify);
      const stops = [
        engine, session, chat, host.connection.state, host.connection.generation,
        channels.prompt, channels.childPrompt, channels.status, channels.block, channels.input, channels.inbox,
      ].map(source => source.subscribe(notify));
      return () => { lock.listeners.delete(notify); for (const stop of stops) stop(); };
    },
    async send(tail, assistant, text) {
      const before = state(tail, assistant);
      if (before !== 'ready' && before !== 'rejected') return;
      const attempt: Attempt = { messageId: assistant.data.finalNode!.messageId!, state: 'sending', text };
      lock.current = attempt;
      publish();
      try {
        // Same payload as conversation.send, retaining the per-request error
        // code instead of parsing its thrown string or a shared promptError.
        const result = await session.prompt([{ type: 'text', text }], 'queue');
        if (result?.ok === true) attempt.state = 'hidden';
        else attempt.state = classifyPromptFailure(result?.ok === false ? result.error : undefined);
      } catch {
        attempt.state = 'unknown';
      }
      attempt.text = undefined;
      if (lock.current === attempt) publish();
    },
  };
}
