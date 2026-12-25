import { Button as BaseButton } from './basic';
import { controls as baseControls, Modal } from './controls';
import { observeInput, useCompactNavigation } from './adaptive';
import React, { Component, Suspense, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { CardProps, EngineAPI, ViewHandle, ViewProps } from './contract';
import type { Contents } from './contents';
import { css } from './ui-style';
import { Engine, Instance, sourceKey as keyOfSource } from './core';
import type { Position, Registration } from './core';

export const TranscriptLifetime = React.createContext<React.RefObject<boolean> | undefined>(undefined);
export const TranscriptSession = React.createContext<string | undefined>(undefined);

export function installStyle() {
  if (typeof document === 'undefined') return () => {};
  const style = document.createElement('style'); style.dataset.businessUi = ''; style.textContent = css; document.head.append(style);
  const stopInput = observeInput();
  return () => { stopInput(); style.remove(); };
}
const unbound = { subscribe: () => () => {}, getRevision: () => 0 };
function useEngine(engine: Engine, instance: Instance | null) {
  useSyncExternalStore(engine.subscribe, engine.getRevision, engine.getRevision);
  const card = instance ?? unbound;
  useSyncExternalStore(card.subscribe, card.getRevision, card.getRevision);
}
type Expansion = Exclude<Position, 'inline'>;
function Button({ children, onClick, disabled, primary = false, opens }: {children: ReactNode; onClick(): void; disabled?: boolean; primary?: boolean; opens?: Expansion}) {
  return <BaseButton type="button" className={`bui-button${primary ? ' bui-primary' : ''}`} disabled={disabled} onClick={onClick} data-bui-open={opens}>{children}</BaseButton>;
}
interface BoundaryProps { children: ReactNode; fallback?: ReactNode; retry?: () => void; onError?: () => void; snapshot?: ViewProps['snapshot'] }
class RenderBoundary extends Component<BoundaryProps, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onError?.(); }
  componentDidUpdate(previous: BoundaryProps, previousState: { failed: boolean }) {
    // Retry a failed renderer on a fresh read, without remounting healthy views.
    if (previousState.failed && previous.snapshot !== this.props.snapshot) this.setState({failed: false});
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return <>
      <p className="bui-status bui-error">此视图无法显示。请使用原内容或重新查询。</p>
      {this.props.retry && <Button onClick={this.props.retry}>重新查询</Button>}
      {this.props.fallback}
    </>;
  }
}
function ConfirmationPanel({ instance }: {instance: Instance}) {
  const pending = instance.pending;
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!pending) return;
    const frame = requestAnimationFrame(() => {
      const el = panel.current;
      if (el) el.scrollIntoView({ block: el.offsetHeight > window.innerHeight / 2 ? 'start' : 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, [pending]);
  if (!pending) return null;
  return <section ref={panel} className="bui-confirm" role="group" aria-label="确认业务操作" data-business-ui-confirm>
    <h3>{pending.title}</h3>
    {pending.lines.map((line, i) => <p key={i}>{line}</p>)}
    <p className="bui-status" role="status">{instance.refreshing ? '正在核验业务数据，请稍候…' : '确认后将提交此处展示的变更。'}</p>
    <div className="bui-actions"><Button onClick={() => instance.cancel()}>取消</Button><Button primary disabled={instance.refreshing || !instance.writable} onClick={() => void instance.confirm(pending)}>确认提交</Button></div>
  </section>;
}
function ViewBody({ instance, position, fallback }: {instance: Instance; position: Position; fallback?: ReactNode}) {
  const live = useRef(false);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, [instance, position]);
  const generation = instance.generation;
  const allowed = () => live.current && instance.active && instance.generation === generation && instance.position === position;
  if (instance.moduleBlocked) return <><p className="bui-status" role="status">原业务视图不可用，请重新查询。若有未完成的操作，请先核对结果。</p>{fallback}</>;
  if (instance.registration.modules && !instance.module) return <p className="bui-status" role="status">正在准备视图…</p>;
  const Renderer = instance.registration.adapter?.component ?? instance.def.component;
  if (!Renderer) return <>{fallback}</>;
  if (instance.revalidating) return <p className="bui-status" role="status">正在重新核对查看权限…</p>;
  const controls = instance.engine.host?.controls ?? baseControls;
  const props: ViewProps = {
    controls, position,
    handoffToHost: instance.engine.bindHostHandoff(instance, allowed),
    source: instance.source, snapshot: instance.snapshot, draft: instance.draft, state: instance.state, status: instance.status, message: instance.message,
    setField: (name, value) => { if (allowed()) instance.setField(name, value); },
    setState: state => { if (allowed()) instance.setState(state); },
    refresh: () => { if (allowed()) void instance.refresh(); },
    requestAction: id => { if (allowed()) instance.requestAction(id); },
    actionFields: id => instance.def.actions?.[id]?.fields ?? [],
    configuration: instance.def.configuration, fieldLayout: instance.def.fieldLayout,
  };
  const isNative = instance.def.renderer.id === 'native';
  const AccessPanel = instance.def.accessPanel;
  const showLoader = !instance.def.presentationOnly && !(isNative && instance.def.ownLoadControl);
  const accessError = instance.status === 'error' || instance.status === 'unauthorized';
  const showOriginal = !instance.def.presentationOnly && !instance.snapshot;
  const needsRetry = !instance.def.presentationOnly && (instance.snapshot || (!AccessPanel && !showLoader)) && !instance.refreshing && instance.status !== 'submitting';
  return <>
    {instance.message && (!AccessPanel || !accessError || instance.failedAfterAction) && <p className={`bui-status${accessError ? ' bui-error' : ''}`} role="status">{instance.message}</p>}
    {(instance.snapshot?.identity || AccessPanel) && <div style={instance.snapshot?.identity ? {display:'flex', flexWrap:'wrap', alignItems:'center', justifyContent:'space-between', columnGap:12, marginBottom:8} : undefined}>
      {instance.snapshot?.identity && <p className="bui-status" style={{margin:0}}>当前业务账号：{instance.snapshot.identity.accountId}</p>}
      {AccessPanel && instance.status !== 'loading' && instance.status !== 'submitting' && <RenderBoundary retry={props.refresh} snapshot={instance.snapshot}>
        <AccessPanel controls={controls} source={props.source} status={props.status} authorized={!!props.snapshot} refresh={props.refresh}/>
      </RenderBoundary>}
    </div>}
    {showLoader && instance.status === 'loading' && <p className="bui-status" role="status">正在查询…</p>}
    {instance.status === 'submitting' && <p className="bui-status" role="status">正在等待操作结果…</p>}
    {showLoader && !AccessPanel && !instance.snapshot && instance.status !== 'loading' && instance.status !== 'submitting' && <div className="bui-actions"><Button onClick={() => void instance.refresh()}>{instance.status === 'idle' ? '查询 / 建立当前授权' : '重新查询'}</Button></div>}
    {instance.hasUncertainOperation && instance.snapshot && <div className="bui-actions"><Button onClick={() => void instance.recover()} disabled={instance.refreshing || instance.status === 'submitting'}>核对原操作结果</Button></div>}
    {(isNative || instance.snapshot) && <RenderBoundary key={`${instance.key}:${position}`} snapshot={instance.snapshot} onError={() => {
      instance.cancel();
      if (instance.module) instance.registration.modules?.failed(instance.module.version);
    }}
      retry={needsRetry ? props.refresh : undefined} fallback={showOriginal ? undefined : fallback}>
      <Suspense fallback={<p className="bui-status">正在准备视图…</p>}><Renderer {...props}/></Suspense>
    </RenderBoundary>}
    {showOriginal && fallback && <div>{fallback}</div>}
    <ConfirmationPanel instance={instance}/>
  </>;
}
function Surface({ instance, position, fallback, containerRef, trigger }: {instance: Instance; position: Position; fallback?: ReactNode; containerRef?: React.Ref<HTMLDivElement>; trigger?: React.RefObject<Expansion>}) {
  const engine = instance.engine;
  const [openError, setOpenError] = useState(false);
  const phone = useCompactNavigation();
  function expandButton(where: Expansion, label: string) {
    return <Button opens={where} onClick={() => {
      if (trigger) trigger.current = where;
      setOpenError(!engine.expand(instance, where));
    }}>{label}</Button>;
  }
  return <div className="bui-card" data-business-ui-position={position} data-view-id={instance.def.viewId} data-business-module={instance.module?.version} ref={containerRef} tabIndex={-1}>
    <header className="bui-head"><span className="bui-title">{instance.def.title}</span><div className="bui-actions">
      {position === 'inline' && phone && expandButton('fullscreen', '查看详情')}
      {position === 'inline' && !phone && instance.source.context.sessionId === engine.session && expandButton('sidebar', '在右侧栏打开')}
      {(position === 'sidebar' || (position === 'inline' && !phone)) && expandButton('fullscreen', '全屏')}
      {position !== 'inline' && <Button onClick={() => engine.back(instance)}>{phone ? '返回' : position === 'fullscreen' ? '退出全屏' : '收起'}</Button>}
    </div></header>
    <div className="bui-body">{openError && <p className="bui-status bui-error" role="status">无法展开，仍可在原位置使用。</p>}<ViewBody instance={instance} position={position} fallback={fallback}/></div>
  </div>;
}
function focusConversation() {
  const el = document.querySelector<HTMLElement>('[data-conversation-scroll]') ?? document.querySelector<HTMLElement>('[data-chat-flow]');
  if (el) { if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1'); el.focus({ preventScroll: true }); }
}
function InlineCard({ engine, reg, source: supplied, fallback, fresh }: CardProps & {engine: Engine; reg: Registration}) {
  const [instance, setInstance] = useState<Instance | null>(null);
  useEngine(engine, instance);
  const token = useRef(Symbol('business-ui-inline'));
  const viewport = React.useContext(TranscriptLifetime);
  const pane = React.useContext(TranscriptSession) ?? engine.session;
  const admitted = !!pane && pane === supplied?.context?.sessionId && engine.hasSession(pane);
  const source = pane !== engine.session && supplied?.writable ? {...supplied, writable:false} : supplied;
  const location = useRef<HTMLDivElement>(null);
  // Expansion replaces the inline buttons with a placeholder. Remember the action, not a detached node.
  const trigger = useRef<Expansion>('sidebar');
  let sourceKey = '';
  try { sourceKey = keyOfSource(source); } catch { /* invalid source falls back */ }
  useLayoutEffect(() => {
    const next = admitted && sourceKey ? engine.acquire(reg, source, fresh === true) : null;
    setInstance(next);
    if (!next) return;
    return next.attachInline(token.current, () => requestAnimationFrame(() => {
      const el = location.current;
      if (!el?.isConnected) { focusConversation(); return; }
      el.scrollIntoView({ block: 'nearest' });
      (el.querySelector<HTMLElement>(`[data-bui-open="${trigger.current}"]`) ?? el.querySelector<HTMLElement>('[data-bui-open]') ?? el).focus({ preventScroll: true });
    }), viewport);
    // Reacquire only on a new binding, never because the previous binding was revoked.
  }, [engine, reg, sourceKey, engine.session, viewport, admitted]);
  const owner = instance?.inlineOwner === token.current;
  useLayoutEffect(() => {
    if (!instance?.active || !owner || instance.position !== 'inline' || !location.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (instance.inlineOwner === token.current) instance.inViewport = entry.isIntersecting;
    });
    observer.observe(location.current);
    return () => observer.disconnect();
  }, [instance, owner, instance?.position, instance?.live]);
  if (!admitted || !instance?.active || keyOfSource(instance.source) !== sourceKey || !reg.live) return <>{fallback}</>;
  if (instance.position !== 'inline' || instance.inlineOwner !== token.current) return <div className="bui-card" ref={location} tabIndex={-1} data-business-ui-placeholder>
    <header className="bui-head"><span className="bui-title">{instance.def.title}</span><span className="bui-status">{instance.position === 'fullscreen' ? '全屏查看中' : instance.position === 'sidebar' ? '右侧栏查看中' : '已在另一处显示'}</span>
      {instance.position !== 'inline' && <Button onClick={() => engine.closeExpanded(true)}>返回原卡片</Button>}
    </header>{instance.message && <div className="bui-body" role="status">{instance.message}</div>}
  </div>;
  return <Surface instance={instance} position="inline" fallback={fallback} containerRef={location} trigger={trigger}/>;
}
export function createAPI(engine: Engine, contents: Contents): EngineAPI {
  const controls = engine.host?.controls ?? baseControls;
  const api: EngineAPI = { version: '2.0', controls, supportsAccessPanel: true, supportsModuleUpdates: true,
    registerContent: contents.register as EngineAPI['registerContent'], registerRenderer: adapter => engine.registerRenderer(adapter), registerView: def => {
    const registration = engine.register(def);
    if (!registration) return null;
    const handle: ViewHandle = {
      Card: props => <InlineCard engine={engine} reg={registration} {...props}/>,
      moduleStatus: registration.modules?.status,
      dispose: () => engine.remove(registration), invalidate: preservePending => engine.invalidate(registration, preservePending), release: source => engine.release(registration, source),
    };
    return Object.freeze(handle);
  }};
  return Object.freeze(api);
}
export function Sidebar({ engine, sessionId }: {engine: Engine; sessionId: string}) {
  const instance = engine.expanded;
  const shown = !!instance?.active && instance.source.context.sessionId === sessionId && instance.position === 'sidebar';
  useEngine(engine, shown ? instance : null);
  if (!shown || !instance) return <div className="bui-side"><p className="bui-status" style={{padding:12}}>请从会话卡片打开业务视图。</p></div>;
  return <div className="bui-side"><Surface instance={instance} position="sidebar"/></div>;
}
export function Fullscreen({ engine }: {engine: Engine}) {
  const instance = engine.expanded;
  const shown = !!instance?.active && instance.position === 'fullscreen';
  useEngine(engine, shown ? instance : null);
  if (!shown || !instance) return null;
  return <Modal className="bui-full" label={instance.def.title} onClose={() => engine.back(instance)}>
    <Surface instance={instance} position="fullscreen"/>
  </Modal>;
}
