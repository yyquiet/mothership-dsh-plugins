import { Button } from './basic'
import React from 'react';
import { Engine } from './core';
import { controls } from './controls';
import type { Instance, StorageFace } from './core';
import { createAPI, Fullscreen, installStyle, Sidebar, TranscriptSession } from './ui';
import type { BusinessControls, EngineAPI, ViewDefinition, ViewHandle } from './contract';
import { Contents } from './contents';
import { installSpreadsheetPreview } from './spreadsheet-preview';
import { Boundary, Transcript } from './flow';
import { MarkdownHostContext, type MarkdownHost } from './markdown';
import type { FlowProps } from './flow';
import type { Groups } from './transcript';
import { SuggestionSessions, type Binding, type Chat, type SuggestionHost } from './suggestion-session';
import { parseSubagentTabSessionId, safeRead } from './host-adapter';

export const name = 'business-ui';
export const inject = ['slots', 'sidebarRight', 'sidebarRightTabs', 'sessions', 'uiConversation', 'uiSession', 'connection', 'remoteAccess'];
export const REGISTRY_SLOT = 'business-ui.registry.v2';
export const ENTRY_ID = 'business-ui.engine.v2';
export const TAB_KIND = 'business-ui';
const TAB_ID = '@local/business-ui';
interface Observable<T> { getSnapshot(): T; subscribe(fn: () => void): () => void }
interface Tab { sessionId: string; tabId: string; kind: string; contentId: string }
interface SlotDefinition { name: string; id?: string; order?: number; priority?: number; key?: string; children?: Record<string, {kind: 'list'; scope: 'root'}>; inject?: (sessionId: string) => Record<string, unknown> }
interface Host extends SuggestionHost {
  uiConversation?: { binding(session: Binding): {
    snapshot: Observable<{views: {grouped(name: string): Groups | undefined}}>;
    target(name: 'chat'): Observable<Chat | undefined>;
  } };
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
interface Extension {
  DataTable?: BusinessControls['DataTable'];
  markdownTableView?: ViewDefinition;
  registerOpenUI(api: EngineAPI): {Fence: React.ComponentType<any>; dispose(): void} | null;
}

// Keep the host's scrollport. Only measure host anchor geometry, never DOM message content.
function rememberViewport() {
  const positions = Array.from(document.querySelectorAll<HTMLElement>('[data-chat-flow]')).flatMap(column => {
    if (column.parentElement?.closest('[data-chat-flow]')) return [];
    const scroll = column.closest<HTMLElement>('[data-conversation-scroll]') ?? column.parentElement;
    if (!scroll || !scroll.clientHeight) return [];
    const top = scroll.getBoundingClientRect().top;
    const follow = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 6;
    const anchors: {key: string; offset: number}[] = [];
    if (!follow) for (const el of column.querySelectorAll<HTMLElement>('[data-chat-anchor-key]:not([data-chat-group-key])')) {
      const rect = el.getBoundingClientRect();
      if (rect.top >= top + scroll.clientHeight) break;
      if (rect.height && rect.bottom > top) anchors.push({key:el.dataset.chatAnchorKey!, offset:rect.top});
    }
    return [{scroll, column, follow, anchors}];
  });
  return () => requestAnimationFrame(() => {
    for (const {scroll, column, follow, anchors} of positions) {
      if (!column.isConnected) continue;
      if (follow) scroll.scrollTop = scroll.scrollHeight;
      else for (const {key, offset} of anchors) {
        const next = column.querySelector<HTMLElement>(`[data-chat-anchor-key="${CSS.escape(key)}"]`);
        if (!next?.offsetHeight) continue;
        scroll.scrollTop += next.getBoundingClientRect().top - offset;
        break;
      }
    }
  });
}

/** No plugin runtime imports: the registration capability is carried by the real slot entry. */
export function mount(ctx: Host, loadExtension: () => Promise<Extension>, MarkdownText?: React.ComponentType<any>, primitives?: Partial<MarkdownHost>): () => void {
  const { MarkdownDelegateProvider, useMarkdownDelegate, FenceCodeBlock, FenceMathBlock } = primitives ?? {};
  const markdownHost = MarkdownDelegateProvider && useMarkdownDelegate && FenceCodeBlock && FenceMathBlock
    ? { MarkdownDelegateProvider, useMarkdownDelegate, FenceCodeBlock, FenceMathBlock } : undefined;
  let storage: StorageFace | undefined;
  try { storage = globalThis.sessionStorage; } catch { /* browser policy */ }
  const engine = new Engine(storage);
  const suggestions = new SuggestionSessions();
  const stopHistory = suggestions.observe(ctx);
  const contents = new Contents();
  let Fence: React.ComponentType<any> | undefined;
  let tables: ViewHandle | null = null;
  let stopHeader = () => {};
  let stopFlow: (() => void) | undefined;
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
  const syncSession = () => {
    const main = right.mounted.getSnapshot();
    const children = new Set<string>();
    // rc.5 inventories saved layouts too. Only tabs owned by the current main
    // session can admit another transcript; a card's own context cannot do so.
    if (main) for (const tab of right.openTabs.getSnapshot()) {
      const childId = parseSubagentTabSessionId(tab, main);
      if (childId) children.add(childId);
    }
    engine.setSession(main, children);
  };
  syncSession();
  const stopSession = right.mounted.subscribe(syncSession);
  const stopStyle = installStyle();
  const stopSpreadsheet = installSpreadsheetPreview(ctx.slots);
  const reconcile = () => {
    if (disposed || moving) return;
    engine.tick();
    if (engine.expanded?.position === 'sidebar' && (!right.isExpanded() || right.active()?.kind !== TAB_KIND)) engine.closeExpanded(true);
  };
  const stopInventory = right.openTabs.subscribe(() => {
    syncSession();
    queueMicrotask(reconcile);
  });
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

  const listeners = new Set<() => void>();
  const isFlowEnabled = () => !disposed && !!stopFlow;
  function setMode(enabled: boolean) {
    if (disposed || enabled === !!stopFlow || !MarkdownText) return;
    const restore = typeof document === 'undefined' ? undefined : rememberViewport();
    if (enabled) {
      stopFlow = ctx.slots.inject('conversation.chat.flow', () => ctx.slots.register({
        name:'conversation.chat.flow', priority: -100,
        inject: sessionId => {
          const binding = ctx.sessions?.binding(sessionId);
          const conversation = binding && ctx.uiConversation?.binding(binding);
          const chat = conversation ? safeRead(() => conversation.target?.('chat'), undefined) : undefined;
          return {
            groupedChat: () => conversation?.snapshot.getSnapshot().views.grouped('chat'),
            events: binding?.eventSource,
            suggestions: binding && chat ? suggestions.bind(ctx, binding, chat, engine, isFlowEnabled) : undefined,
          };
        },
      }, BusinessFlow));
    } else {
      engine.closeExpanded(false);
      for (const reg of engine.registrations.values()) for (const instance of reg.instances.values()) instance.cancel();
      stopFlow?.(); stopFlow = undefined;
    }
    for (const listener of listeners) listener();
    restore?.();
  }
  type BusinessFlowProps = FlowProps & {groupedChat(): Groups | undefined; events?: Binding['eventSource']};
  function BusinessTranscript({groupedChat, events, ...props}: BusinessFlowProps) {
    // Only append deltas observed while this transcript is live can create a
    // new version binding. Prepending a page or replaying history never can.
    const fresh = React.useMemo(() => new Set<number>(), [events]);
    React.useLayoutEffect(() => events?.subscribe(() => {
      const { change } = events.getSnapshot();
      if (change.kind === 'replace') fresh.clear();
      if (change.kind !== 'append') return;
      for (const {type, event} of change.entries ?? []) {
        if (type === 'event' && (event.type === 'deliverables/presented' || event.type === 'tool/result')) fresh.add(event.seq);
      }
    }), [events, fresh]);
    return <MarkdownHostContext.Provider value={markdownHost}>
      <TranscriptSession.Provider value={props.sessionId}>
        <Transcript {...props} fresh={fresh} contents={contents} groups={groupedChat()} Fence={Fence} TableCard={tables?.Card} MarkdownText={MarkdownText!}/>
      </TranscriptSession.Provider>
    </MarkdownHostContext.Provider>;
  }
  function BusinessFlow(props: BusinessFlowProps) {
    return <Boundary onError={() => queueMicrotask(() => setMode(false))}>
      <BusinessTranscript key={props.sessionId} {...props}/>
    </Boundary>;
  }
  function Switch() {
    const enabled = React.useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => !!stopFlow);
    return <Button type="button" className="bui-mode" aria-pressed={enabled} aria-label="Business UI 会话显示"
      title={`工作台会话显示：切换至${enabled ? '原版' : 'Business UI'}`} onClick={() => setMode(!enabled)}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><rect x="1.5" y="2" width="13" height="12" rx="2"/><path d="M5 6h6M5 10h4"/></svg>
      <span>{enabled ? 'Business UI' : '原版'}</span>
    </Button>;
  }
  const declare = (extension?: Extension) => {
    if (disposed) return;
    // Keep the table and export code in the optional data chunk.
    if (extension?.DataTable && engine.host) engine.host.controls = Object.freeze({ ...controls, DataTable: extension.DataTable });
    const api = createAPI(engine, contents);
    if (extension) {
      try {
        if (extension.markdownTableView) tables = api.registerView(extension.markdownTableView);
        const adapter = extension.registerOpenUI(api);
        if (adapter) { Fence = adapter.Fence; stopExtension = adapter.dispose; }
      } catch { /* native view fallback */ }
    }
    const Overlay = Object.assign(({renderSlot}: {renderSlot?: (name: string, owner: object) => React.ReactNode}) => <>{renderSlot?.(REGISTRY_SLOT, {})}<Fullscreen engine={engine}/></>, {businessUI: api});
    Object.defineProperty(Overlay, 'businessUI', { value: api, writable: false, configurable: false });
    stopRegistry = ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: ENTRY_ID, children: { [REGISTRY_SLOT]: {kind: 'list', scope: 'root'} },
    }, Overlay));
    if (MarkdownText) {
      setMode(true);
      stopHeader = ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
        name: 'conversation.session.header.utilities', id: ENTRY_ID, order: -8,
      }, Switch));
    }
  };
  // Adapter must be present before declaration callbacks fire, regardless of bundle install order.
  // If the independent chunk cannot load, native views still register; declaration configs fail closed.
  void loadExtension().then(declare, () => declare());
  return () => {
    if (disposed) return;
    disposed = true;
    stopFlow?.(); stopHeader(); stopSpreadsheet(); contents.dispose();
    stopHistory?.();
    suggestions.dispose();
    tables?.dispose();
    engine.dispose();
    stopRegistry(); stopExtension(); stopSeat(); closeSidebar(); stopTab(); stopSession(); stopInventory(); stopStyle();
    clearInterval(timer);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visibility);
    if (typeof window !== 'undefined') { window.removeEventListener('pageshow', visibility); window.removeEventListener('online', visibility); }
  };
}
