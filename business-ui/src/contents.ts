import type { ContentDefinition, ContentInput } from './contract';
import { componentOf, safeKey } from './validation';

/** One owner per source. Ambiguity must not depend on plugin installation order. */
export class Contents {
  private live = true;
  private items: readonly ContentDefinition[] = [];
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  snapshot = () => this.items;
  private publish(items: ContentDefinition[]) {
    this.items = Object.freeze(items);
    for (const fn of this.listeners) fn();
  }
  register = (def: ContentDefinition) => {
    if (!this.live || !safeKey(def?.id) || this.items.some(item => item.id === def.id) ||
        !(def.kind === 'deliverable' || (def.kind === 'tool' && safeKey(def.toolName))) ||
        typeof def.match !== 'function' || !def.component || (def.layout !== undefined && !def.layout)) return null;
    const item = Object.freeze({
      id: def.id, kind: def.kind, toolName: def.toolName, match: def.match.bind(def),
      component: componentOf(def, 'component'), layout: componentOf(def, 'layout'),
    });
    this.publish([...this.items, item]);
    return () => { if (this.items.includes(item)) this.publish(this.items.filter(other => other !== item)); };
  };
  dispose() { this.live = false; this.publish([]); this.listeners.clear(); }
}

export function resolveContent(items: readonly ContentDefinition[], input: ContentInput) {
  let owner: ContentDefinition | undefined;
  for (const def of items) {
    try {
      if (def.kind !== input.kind || (input.kind === 'tool' && def.toolName !== input.toolName) || def.match(input) !== true) continue;
      if (owner) return null;
      owner = def;
    } catch { return null; }
  }
  return owner;
}
