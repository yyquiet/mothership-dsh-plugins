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
    closing?: {finalNode: {messageId: string}} | null; branchUnavailable?: boolean;
    command?: {outcome: {kind: string} | null}; compaction?: unknown;
  };
}
export interface Nodes { get(key: string): Node | undefined; source(key: string): Observable<Node | undefined> }
export interface Segment {
  id: string; turn?: number; keys: string[]; outcome?: 'stopped' | 'ended';
  assistant?: string;
  fileRange?: {tail: string; from: number; before: number};
}

/** The window owns the keys, even before their nodes have loaded or become visible. */
function candidateKeys(entries: readonly Entry[], groups: Groups | undefined) {
  const keys = new Set<string>();
  function add({key, groupPart}: Entry) {
    if (!groupPart || groupPart === 'response') keys.add(key);
  }
  for (const entry of entries) {
    if (entry.kind === 'node') add(entry);
    else {
      if (!groups) throw Error('Chat grouping unavailable');
      for (const member of groups.groupSource(entry.key).getSnapshot()?.members ?? []) add(member);
    }
  }
  return keys;
}

function outcomeRole(node: Node) {
  if (node.kind === 'turn-tail' || node.kind === 'turn-error') return node.kind;
  if (node.kind === 'assistant-step' && (node.data.status === 'interrupted' || node.data.status === 'aborted')) return 'stopped';
}

export function project(entries: readonly Entry[], groups: Groups | undefined, store: Nodes) {
  const result: Segment[] = [];
  let latestTurn: number | undefined;
  const outcomes = new Map<number, {
    owner: Segment; tail?: string; assistant?: string; detailed?: boolean; stopped?: boolean;
    breaks?: {segment: Segment; before: number}[];
  }>();
  let interruptedTurn: number | undefined;
  for (const key of candidateKeys(entries, groups)) {
    const node = store.get(key);
    if (node?.visibility !== 'visible') continue;
    const turn = node.location.turn?.turn;
    const last = result.at(-1);
    if (turn !== undefined && last?.turn === turn) last.keys.push(key);
    else {
      if (last?.turn !== undefined) {
        const previous = outcomes.get(last.turn)!;
        interruptedTurn = previous.tail ? undefined : last.turn;
        if (!previous.tail) (previous.breaks ??= []).push({segment:last, before:node.anchorSeq});
      } else if (turn === undefined && interruptedTurn !== undefined) {
        // Files between consecutive standalone events still belong to the interrupted turn.
        const gap: Segment = {id:`gap:${key}`, turn:interruptedTurn, keys:[]};
        result.push(gap);
        outcomes.get(interruptedTurn)!.breaks!.push({segment:gap, before:node.anchorSeq});
      }
      result.push({id:`node:${key}`, turn, keys:[key]});
    }
    const segment = result.at(-1)!;
    const role = outcomeRole(node);
    if (turn === undefined) {
      if (role === 'stopped') segment.outcome = 'stopped';
      continue;
    }
    // A standalone event can split a turn. Prefer its tail, or the last visible segment.
    latestTurn = turn;
    let outcome = outcomes.get(turn);
    if (!outcome) outcomes.set(turn, outcome = {owner:segment});
    if (!outcome.tail) outcome.owner = segment;
    if (role === 'turn-tail') outcome.tail = key;
    if (node.kind === 'assistant-step') outcome.assistant = key;
    if (role === 'turn-error') outcome.detailed = true;
    if (role === 'stopped') outcome.stopped = true;
  }
  for (const {owner, detailed, stopped, tail, assistant, breaks} of outcomes.values()) {
    if (tail && breaks) owner.assistant = assistant;
    if (!detailed) owner.outcome = stopped ? 'stopped' : 'ended';
    // Only a visible tail releases files. Cut at the intervening event, not the next turn node.
    if (!tail || !breaks) continue;
    let from = -Infinity;
    for (const {segment, before} of breaks) {
      const cut = Math.max(from, before);
      segment.fileRange = {tail, from, before:cut};
      from = cut;
    }
    owner.fileRange = {tail, from, before:Infinity};
  }
  const latest = latestTurn === undefined ? undefined : outcomes.get(latestTurn);
  return {segments: result, activeAssistant: latest?.tail ? undefined : latest?.assistant};
}

// Filter at the individual source, before combine scans the whole window.
export function select<T, U>(source: Observable<T>, pick: (value: T) => U): Observable<U> {
  const getSnapshot = () => pick(source.getSnapshot());
  return {
    getSnapshot,
    subscribe(notify) {
      let last = getSnapshot();
      return source.subscribe(() => {
        const next = getSnapshot();
        if (next === last) return;
        last = next;
        notify();
      });
    },
  };
}

export function placements(entries: readonly Entry[], groups: Groups | undefined, store: Nodes) {
  // Text deltas stay local; changing an event anchor can move a file between siblings.
  return combine(Array.from(candidateKeys(entries, groups), key => select(store.source(key), node => {
    if (node?.visibility !== 'visible') return null;
    const turn = node.location.turn?.turn, role = outcomeRole(node);
    return `${turn}:${role ?? ''}:${node.anchorSeq}`;
  })));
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
