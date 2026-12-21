import React from 'react';
import { Engine } from './core';
import type { Instance, StorageFace } from './core';
import { createAPI, Fullscreen, installStyle, Sidebar } from './ui';
import type { EngineAPI } from './contract';

export const name = 'business-ui';
export const inject = ['slots', 'sidebarRight', 'sidebarRightTabs'];
export const REGISTRY_SLOT = 'business-ui.registry.v1';
export const ENTRY_ID = 'business-ui.engine.v1';
export const TAB_KIND = 'business-ui';
const TAB_ID = '@local/business-ui';
interface Observable<T> { getSnapshot(): T; subscribe(fn: () => void): () => void }
interface Tab { sessionId: string; tabId: string; kind: string; contentId: string }
interface SlotDefinition { name: string; id?: string; key?: string; children?: Record<string, {kind: 'list'; scope: 'root'}>; inject?: (sessionId: string) => Record<string, unknown> }
interface Host {
  slots: {
    inject(name: string, effect: () => (() => void)): () => void;
    register(options: SlotDefinition, component: React.ComponentType<any>): () => void;
  };
  sidebarRightTabs: { register(def: { id: string; kind: string; title: () => string }): () => void };
  sidebarRight: {
    mounted: Observable<string | undefined>;
    openTabs: Observable<readonly Tab[]>;
    openTab(kind: string): void;
    close(tabId: string): void;
    closeIn?(sessionId: string, tabId: string): void;
    active(): { id: string; kind: string } | undefined;
    isExpanded(): boolean;
  };
  effect(effect: () => () => void, label?: string): () => void;
}
interface Extension { registerOpenUI(ctx: Host, api: EngineAPI): () => void }

/** No plugin runtime imports: the registration capability is carried by the real slot entry. */
export function mount(ctx: Host, loadExtension: () => Promise<Extension>): () => void {
  let storage: StorageFace | undefined;
  try { storage = globalThis.sessionStorage; } catch { /* browser policy */ }
  const engine = new Engine(storage);
  const api = createAPI(engine);
  let disposed = false;
  let stopExtension = () => {};
  let stopRegistry = () => {};
  let stopSeat = () => {};
  let stopTab = () => {};
  let seatReady = false;
  const right = ctx.sidebarRight;
  const ownTabs = (sessionId = right.mounted.getSnapshot()) => right.openTabs.getSnapshot().filter(t => t.kind === TAB_KIND && t.sessionId === sessionId);
  let moving = false;
  const closeSidebar = (instance?: Instance) => {
    if (moving) return;
    moving = true;
    try {
      for (const tab of ownTabs(instance?.source.context.sessionId)) {
        if (tab.sessionId === right.mounted.getSnapshot()) right.close(tab.tabId);
        else right.closeIn?.(tab.sessionId, tab.tabId);
      }
    } catch { /* Host may already have switched scopes */ }
    finally { moving = false; }
  };
  const openSidebar = (instance: Instance): boolean => {
    if (!seatReady || right.mounted.getSnapshot() !== instance.source.context.sessionId) return false;
    moving = true;
    try {
      right.openTab(TAB_KIND);
      if (right.active()?.kind !== TAB_KIND || !right.isExpanded()) return false;
      return true;
    } catch { return false; }
    finally { moving = false; }
  };
  engine.host = { openSidebar, closeSidebar };
  const syncSession = () => engine.setSession(right.mounted.getSnapshot());
  syncSession();
  const stopSession = right.mounted.subscribe(syncSession);
  const stopStyle = installStyle();
  const reconcile = () => {
    if (disposed || moving) return;
    engine.tick();
    if (engine.expanded?.position === 'sidebar' && (!right.isExpanded() || right.active()?.kind !== TAB_KIND)) engine.closeExpanded(true);
  };
  const stopInventory = right.openTabs.subscribe(() => queueMicrotask(reconcile));
  // Sidebar collapse changes presentation without changing tab membership.
  const timer = setInterval(reconcile, 200);
  const visibility = () => {
    if (document.visibilityState === 'hidden') return;
    engine.revalidate();
    reconcile();
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visibility);
  if (typeof window !== 'undefined') { window.addEventListener('pageshow', visibility); window.addEventListener('online', visibility); }

  try {
    stopTab = ctx.sidebarRightTabs.register({ id: TAB_ID, kind: TAB_KIND, title: () => '业务视图' });
    stopSeat = ctx.slots.inject('sidebar.right.pane.tab', () => {
      const stop = ctx.slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID, inject: sessionId => ({sessionId}) },
        ({sessionId}: {sessionId: string}) => <Sidebar engine={engine} sessionId={sessionId}/>);
      seatReady = true;
      return () => { seatReady = false; if (engine.expanded?.position === 'sidebar') engine.closeExpanded(false); stop(); };
    });
  } catch { /* inline and fullscreen still work if the sidebar seat is unavailable */ }

  const declare = () => {
    if (disposed) return;
    const Overlay = Object.assign(({renderSlot}: {renderSlot?: (name: string, owner: object) => React.ReactNode}) => <>{renderSlot?.(REGISTRY_SLOT, {})}<Fullscreen engine={engine}/></>, {businessUI: api});
    Object.defineProperty(Overlay, 'businessUI', { value: api, writable: false, configurable: false });
    stopRegistry = ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: ENTRY_ID, children: { [REGISTRY_SLOT]: {kind: 'list', scope: 'root'} },
    }, Overlay));
  };
  // Adapter must be present before declaration callbacks fire, regardless of bundle install order.
  // If the independent chunk cannot load, native views still register; declaration configs fail closed.
  void loadExtension().then(extension => {
    if (disposed) return;
    try { stopExtension = extension.registerOpenUI(ctx, api); } catch { /* native view fallback */ }
    declare();
  }, () => declare());
  return () => {
    if (disposed) return;
    disposed = true;
    engine.dispose();
    stopRegistry(); stopExtension(); stopSeat(); closeSidebar(); stopTab(); stopSession(); stopInventory(); stopStyle();
    clearInterval(timer);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visibility);
    if (typeof window !== 'undefined') { window.removeEventListener('pageshow', visibility); window.removeEventListener('online', visibility); }
  };
}
