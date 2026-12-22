import type { PresentedFile, ToolResult } from './contract';

// Structural subset of rc.5's public ChatSnapshot and ConversationGroupedView.
export interface Observable<T> { getSnapshot(): T; subscribe(listener: () => void): () => void }
export interface Entry { key: string; kind: 'node' | 'group'; groupPart?: string }
export interface Groups { groupSource(key: string): Observable<{members: readonly Entry[]} | undefined> }
export interface Turn {
  turn: number; status: 'open' | 'closed' | 'unknown'; start?: unknown;
  end?: {data: {reason: {kind: string}}};
  data: {source(key: 'deliverables'): Observable<{presented?: readonly PresentedFile[]; produced?: readonly {path:string}[]} | undefined>};
}
export interface Message {
  content?: readonly {type: string; text?: string; attachment?: unknown}[];
  referenceLabels?: readonly string[]; skillNames?: readonly string[];
}
export interface Pending extends Message {
  id?: string; requestId?: string; text?: string; placement?: string;
  attachments?: readonly {type: string; value: {previewUrl?: string; name?: string; width?: number; height?: number}}[];
}
export type Call = (ToolResult | {kind?: undefined; phase: string; callId: string; name: string}) & {
  subCalls?: readonly Call[]; error?: {code: string};
};
export interface Node {
  key: string; anchorSeq: number; kind: string; visibility: 'visible' | 'hidden'; location: {turn?: Turn};
  data: Message & {
    root?: Call; status?: string; blocks?: readonly {kind: string; text?: string; attachment?: unknown}[];
    code?: string; message?: string; current?: { retryState: string }; name?: string;
    questions?: readonly {id: string; question: string}[];
    answers?: readonly {id: string; selected: readonly string[]; custom?: string}[];
    outcome?: {kind: string; text?: string};
    finalNode?: {messageId?: string}; source?: {kind?: string; stopReason?: string};
    command?: {outcome: {kind: string} | null}; compaction?: unknown;
  };
}
export interface Nodes { get(key: string): Node | undefined; source(key: string): Observable<Node | undefined> }
export interface Segment { id: string; turn?: number; keys: string[] }

/** Never enumerate nodes.values(): that would include hidden and out-of-window records. */
export function project(entries: readonly Entry[], groups: Groups | undefined, store: Nodes): Segment[] {
  const result: Segment[] = [];
  const seen = new Set<string>();
  function add({key, groupPart}: Entry) {
    if ((groupPart && groupPart !== 'response') || seen.has(key)) return;
    const node = store.get(key);
    if (!node || node.visibility !== 'visible') return;
    seen.add(key);
    const turn = node.location.turn?.turn;
    const last = result.at(-1);
    if (turn !== undefined && last?.turn === turn) last.keys.push(key);
    else result.push({id: key, turn, keys: [key]});
  }
  for (const entry of entries) {
    if (entry.kind === 'node') add(entry);
    else {
      if (!groups) throw Error('Chat grouping unavailable');
      for (const member of groups.groupSource(entry.key).getSnapshot()?.members ?? []) add(member);
    }
  }
  return result;
}

/** Combine stable keyed sources without making a fresh snapshot on every React read. */
export function combine<T>(sources: readonly Observable<T>[]) {
  let last: T[] = [];
  return {
    getSnapshot() {
      if (last.length !== sources.length || sources.some((s, i) => s.getSnapshot() !== last[i])) last = sources.map(s => s.getSnapshot());
      return last;
    },
    subscribe(notify: () => void) {
      const stops = sources.map(s => s.subscribe(notify));
      return () => { for (const stop of stops) stop(); };
    },
  };
}
