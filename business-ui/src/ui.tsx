import React, { Component, Suspense, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { CardProps, EngineAPI, ViewHandle, ViewProps } from './contract';
import { Engine, Instance } from './core';
import type { Position, Registration } from './core';

const css = `
.bui-card{color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-bg-base,Canvas);border:1px solid var(--dsw-alias-border-l3,#9996);border-radius:12px;min-width:0;max-width:100%;margin:8px 0;overflow:hidden;font:inherit;font-size:14px;line-height:1.5}
.bui-card *, .bui-full *{box-sizing:border-box}
.bui-head{min-height:46px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:8px 12px;border-bottom:1px solid var(--dsw-alias-border-l3,#9996)}
.bui-title{font-size:14px;font-weight:600;overflow-wrap:anywhere;min-width:0}.bui-actions{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.bui-button{font:inherit;background:var(--dsw-alias-bg-layer-1,ButtonFace);color:var(--dsw-alias-label-primary,ButtonText);border:1px solid var(--dsw-alias-border-l2,#9998);padding:5px 9px;border-radius:6px;cursor:pointer;white-space:normal}
.bui-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,#80808022)}.bui-button:focus-visible,.bui-card :focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,Highlight);outline-offset:2px}.bui-button:disabled{opacity:.5;cursor:not-allowed}
.bui-primary{background:var(--dsw-alias-state-business-primary,#4268d8);color:var(--dsw-alias-bg-base,white);border-color:transparent}.bui-body{padding:12px;overflow:auto;min-width:0;overflow-wrap:anywhere}.bui-status{color:var(--dsw-alias-label-secondary,inherit);margin:0 0 8px;font-size:13px}.bui-error{color:var(--dsw-alias-state-error-primary,#bd3d3d)}
.bui-confirm{padding:12px;border:1px solid var(--dsw-alias-state-business-primary,Highlight);border-radius:8px;background:var(--dsw-alias-bg-layer-1,Canvas);margin:12px 0 0;max-width:560px}.bui-confirm p{margin:8px 0;white-space:pre-wrap}.bui-confirm h3{font-size:15px;margin:0 0 8px}
.bui-side{height:100%;width:100%;min-width:0;display:flex;flex-direction:column;overflow:hidden}.bui-side .bui-card,.bui-full .bui-card{display:flex;flex:1;flex-direction:column;min-height:0;border:0;border-radius:0;margin:0}.bui-side .bui-body,.bui-full .bui-body{flex:1;min-height:0}
.bui-full{margin:0;border:0;width:100%;height:100%;max-width:none;max-height:none;box-sizing:border-box;pointer-events:auto;position:fixed;inset:0;z-index:10000;background:var(--dsw-alias-bg-base,Canvas);color:var(--dsw-alias-label-primary,CanvasText);display:flex;flex-direction:column;min-width:0;min-height:0;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}
@media(max-width:600px){.bui-head{padding:8px}.bui-body{padding:8px}.bui-button{min-height:38px}.bui-title{flex:1 1 100%}}
`;
export function installStyle() {
  if (typeof document === 'undefined') return () => {};
  const style = document.createElement('style'); style.dataset.businessUi = ''; style.textContent = css; document.head.append(style);
  return () => style.remove();
}
function useEngine(engine: Engine) { return useSyncExternalStore(engine.subscribe, engine.getRevision, engine.getRevision); }
function Button({ children, onClick, disabled, primary = false }: {children: ReactNode; onClick(): void; disabled?: boolean; primary?: boolean}) {
  return <button type="button" className={`bui-button${primary ? ' bui-primary' : ''}`} disabled={disabled} onClick={onClick}>{children}</button>;
}
class RenderBoundary extends Component<{ children: ReactNode; fallback?: ReactNode; onError?: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onError?.(); }
  render() { return this.state.failed ? <><p className="bui-status bui-error">此视图无法显示。请使用原内容或重新查询。</p>{this.props.fallback}</> : this.props.children; }
}
function ConfirmationPanel({ instance }: {instance: Instance}) {
  const pending = instance.pending;
  if (!pending) return null;
  return <section className="bui-confirm" role="group" aria-label="确认业务操作" data-business-ui-confirm>
    <h3>{pending.title}</h3>
    {pending.lines.map((line, i) => <p key={i}>{line}</p>)}
    <p className="bui-status">确认后将提交此处展示的变更。</p>
    <div className="bui-actions"><Button onClick={() => instance.cancel()}>取消</Button><Button primary onClick={() => void instance.confirm(pending)}>确认提交</Button></div>
  </section>;
}
function ViewBody({ instance, position, fallback }: {instance: Instance; position: Position; fallback?: ReactNode}) {
  const live = useRef(false);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, [instance, position]);
  const generation = instance.generation;
  const allowed = () => live.current && instance.active && instance.generation === generation && instance.position === position;
  const Renderer = instance.registration.adapter?.component ?? instance.def.component;
  if (!Renderer) return <>{fallback}</>;
  if (instance.revalidating) return <p className="bui-status" role="status">正在重新核对查看权限…</p>;
  const props: ViewProps = {
    source: instance.source, snapshot: instance.snapshot, draft: instance.draft, state: instance.state, status: instance.status, message: instance.message,
    setField: (name, value) => { if (allowed()) instance.setField(name, value); },
    setState: state => { if (allowed()) instance.setState(state); },
    refresh: () => { if (allowed()) void instance.refresh(); },
    requestAction: id => { if (allowed()) instance.requestAction(id); },
    configuration: instance.def.configuration,
  };
  const isNative = instance.def.renderer.id === 'native';
  const showLoader = !instance.def.presentationOnly && !(isNative && instance.def.ownLoadControl);
  return <>
    {instance.snapshot?.identity && <p className="bui-status">当前业务账号：{instance.snapshot.identity.accountId}</p>}
    {instance.message && <p className={`bui-status${instance.status === 'error' || instance.status === 'unauthorized' ? ' bui-error' : ''}`} role="status">{instance.message}</p>}
    {showLoader && instance.status === 'loading' && <p className="bui-status" role="status">正在查询…</p>}
    {instance.status === 'submitting' && <p className="bui-status" role="status">正在等待操作结果…</p>}
    {showLoader && !instance.snapshot && instance.status !== 'loading' && instance.status !== 'submitting' && <div className="bui-actions"><Button onClick={() => void instance.refresh()}>{instance.status === 'idle' ? '查询 / 建立当前授权' : '重新查询'}</Button></div>}
    {instance.hasUncertainOperation && instance.snapshot && <div className="bui-actions"><Button onClick={() => void instance.recover()} disabled={instance.status === 'submitting'}>核对原操作结果</Button></div>}
    {(isNative || instance.snapshot) && <RenderBoundary key={`${instance.key}:${position}`} fallback={fallback} onError={() => instance.cancel()}>
      <Suspense fallback={<p className="bui-status">正在准备视图…</p>}><Renderer {...props}/></Suspense>
    </RenderBoundary>}
    {!instance.def.presentationOnly && !instance.snapshot && fallback && <div>{fallback}</div>}
    <ConfirmationPanel instance={instance}/>
  </>;
}
function Surface({ instance, position, fallback, containerRef }: {instance: Instance; position: Position; fallback?: ReactNode; containerRef?: React.Ref<HTMLDivElement>}) {
  const engine = instance.engine;
  const [openError, setOpenError] = useState(false);
  const open = (where: 'sidebar' | 'fullscreen') => { setOpenError(!engine.expand(instance, where)); };
  return <div className="bui-card" data-business-ui-position={position} ref={containerRef} tabIndex={-1}>
    <header className="bui-head"><span className="bui-title">{instance.def.title}</span><div className="bui-actions">
      {position === 'inline' && <Button onClick={() => open('sidebar')}>在右侧栏打开</Button>}
      {position !== 'fullscreen' && <Button onClick={() => open('fullscreen')}>全屏</Button>}
      {position !== 'inline' && <Button onClick={() => engine.back(instance)}>{position === 'fullscreen' ? '退出全屏' : '收起'}</Button>}
    </div></header>
    <div className="bui-body">{openError && <p className="bui-status bui-error" role="status">无法展开，仍可在原位置使用。</p>}<ViewBody instance={instance} position={position} fallback={fallback}/></div>
  </div>;
}
function focusConversation() {
  const el = document.querySelector<HTMLElement>('[data-conversation-scroll]') ?? document.querySelector<HTMLElement>('[data-chat-flow]');
  if (el) { if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1'); el.focus({ preventScroll: true }); }
}
function InlineCard({ engine, reg, source, fallback }: CardProps & {engine: Engine; reg: Registration}) {
  useEngine(engine);
  const [instance, setInstance] = useState<Instance | null>(null);
  const token = useRef(Symbol('business-ui-inline'));
  const location = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  let sourceKey = '';
  try { sourceKey = JSON.stringify(source); } catch { /* invalid source falls back */ }
  useLayoutEffect(() => {
    const next = sourceKey ? engine.acquire(reg, source) : null;
    setInstance(next);
    if (!next) return;
    return next.attachInline(token.current, () => requestAnimationFrame(() => {
      const el = location.current;
      if (!el?.isConnected) { focusConversation(); return; }
      el.scrollIntoView({ block: 'nearest' });
      (trigger.current?.isConnected ? trigger.current : el.querySelector<HTMLElement>('button') ?? el).focus({ preventScroll: true });
    }));
    // Reacquire only on a new binding, never because the previous binding was revoked.
  }, [engine, reg, sourceKey, engine.session]);
  const owner = instance?.inlineOwner === token.current;
  useLayoutEffect(() => {
    if (!instance?.active || !owner || instance.position !== 'inline' || !location.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (instance.inlineOwner === token.current) instance.inViewport = entry.isIntersecting;
    });
    observer.observe(location.current);
    return () => observer.disconnect();
  }, [instance, owner, instance?.position, instance?.live]);
  if (!instance?.active || JSON.stringify(instance.source) !== sourceKey || !reg.live) return <>{fallback}</>;
  if (instance.position !== 'inline' || instance.inlineOwner !== token.current) return <div className="bui-card" ref={location} tabIndex={-1} data-business-ui-placeholder>
    <header className="bui-head"><span className="bui-title">{instance.def.title}</span><span className="bui-status">{instance.position === 'fullscreen' ? '全屏查看中' : instance.position === 'sidebar' ? '右侧栏查看中' : '已在另一处显示'}</span>
      {instance.position !== 'inline' && <Button onClick={() => engine.closeExpanded(true)}>返回原卡片</Button>}
    </header>{instance.message && <div className="bui-body" role="status">{instance.message}</div>}
  </div>;
  return <div onFocusCapture={event => { if (event.target instanceof HTMLElement) trigger.current = event.target; }}><Surface instance={instance} position="inline" fallback={fallback} containerRef={location}/></div>;
}
export function createAPI(engine: Engine): EngineAPI {
  const api: EngineAPI = { version: '1.0', registerRenderer: adapter => engine.registerRenderer(adapter), registerView: def => {
    const registration = engine.register(def);
    if (!registration) return null;
    const handle: ViewHandle = {
      Card: props => <InlineCard engine={engine} reg={registration} {...props}/>,
      dispose: () => engine.remove(registration), invalidate: preservePending => engine.invalidate(registration, preservePending), release: source => engine.release(registration, source),
    };
    return Object.freeze(handle);
  }};
  return Object.freeze(api);
}
export function Sidebar({ engine, sessionId }: {engine: Engine; sessionId: string}) {
  useEngine(engine);
  const instance = engine.expanded;
  if (!instance?.active || instance.source.context.sessionId !== sessionId || instance.position !== 'sidebar') return <p className="bui-status" style={{padding:12}}>请从会话卡片打开业务视图。</p>;
  return <div className="bui-side"><Surface instance={instance} position="sidebar"/></div>;
}
export function Fullscreen({ engine }: {engine: Engine}) {
  useEngine(engine);
  const instance = engine.expanded;
  const shown = !!instance?.active && instance.position === 'fullscreen';
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!shown || !instance || !dialog) return;
    // The mobile sidebar is itself a modal. A stacking-context z-index cannot cover it.
    try { dialog.showModal(); }
    catch { engine.back(instance); return; }
    return () => dialog.close();
  }, [shown, instance, engine]);
  if (!shown || !instance) return null;
  return <dialog className="bui-full" ref={ref} aria-label={instance.def.title}
    onCancel={event => { event.preventDefault(); engine.back(instance); }}>
    <Surface instance={instance} position="fullscreen"/>
  </dialog>;
}
