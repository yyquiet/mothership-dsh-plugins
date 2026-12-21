import React from 'react';
import configuration from './ticket.view.json';
import { createService, checkFields } from './service.js';
import { TOOL_NAME, readReference } from './reference.js';
import { ACTION, SOURCE_KIND, invalidationBus, createController, createDefinition } from './business.js';

const h = React.createElement;
const muted = { color:'var(--dsw-alias-label-secondary, currentColor)', fontSize:'0.9em' };
const buttonStyle = { font:'inherit', color:'inherit', padding:'5px 10px', border:'1px solid var(--dsw-alias-border-l2, GrayText)', background:'var(--dsw-alias-bg-layer-2, Canvas)', borderRadius:'6px', cursor:'pointer' };
const fieldStyle = { width:'100%', boxSizing:'border-box', font:'inherit', color:'inherit', padding:'6px', border:'1px solid var(--dsw-alias-border-l2, GrayText)', background:'var(--dsw-alias-bg-base, Canvas)', borderRadius:'5px' };
const serviceOrigin = __TICKET_SERVICE_ORIGIN__;
export const name = 'business-ui-tickets';
export const inject = ['slots'];

// The alternate renderer deliberately consumes only the same ViewProps and action ID.
export function NativeTicketView({snapshot, draft, status, setField, requestAction}) {
  if (!snapshot) return null;
  const { ticket, account } = snapshot.data;
  const editable = snapshot.allowedActions.includes(ACTION);
  const busy = ['loading','submitting','unknown'].includes(status);
  const facts = [['业务账号', `${account.name} (${account.id})`],['客户',account.customerId],['工单标题',ticket.title],['状态',ticket.status],['版本',ticket.version]];
  return h('div',{style:{display:'grid', gap:'12px', overflowWrap:'anywhere'}},
    h('dl',{style:{margin:0,display:'grid',gridTemplateColumns:'max-content minmax(0, 1fr)',gap:'4px 12px'}},facts.map(([label,value])=>h(React.Fragment,{key:label}, h('dt',{style:muted},label), h('dd',{style:{margin:0}},String(value))))),
    h('div',{style:{borderTop:'1px solid var(--dsw-alias-border-l2, GrayText)',paddingTop:'10px'}},h('div',{style:muted},'当前处理人'),h('strong',{style:{fontSize:'1.15em'}},ticket.currentAssignee)),
    !editable ? h('p',{style:muted},'当前业务账号只能查看此工单。') : h('fieldset',{disabled:busy,style:{border:0,margin:0,padding:0,minWidth:0,display:'grid',gap:'10px'}},
      h('label',null,h('span',null,'接手人'),h('select',{style:fieldStyle,required:true,value:draft.assigneeId ?? '',onChange:e=>setField('assigneeId',e.target.value)},h('option',{value:''},'请选择'),ticket.availableAssignees.map(a=>h('option',{key:a.value,value:a.value},a.label)))),
      h('label',null,h('span',null,'转派原因（1–500 字）'),h('textarea',{style:{...fieldStyle,resize:'vertical'},rows:3,required:true,maxLength:500,value:draft.reason ?? '',onChange:e=>setField('reason',e.target.value)})),
      h('button',{type:'button',style:buttonStyle,disabled:busy || status==='confirming' || !checkFields(draft,snapshot),onClick:()=>requestAction(ACTION)},'确认转派')),
  );
}

export function makeSource(props) {
  const ref = readReference(props);
  if (!ref || typeof props.sessionId !== 'string' || !props.sessionId || typeof props.callId !== 'string' || !props.callId) return null;
  return {
    kind:SOURCE_KIND, id:props.callId,
    context:{ sessionId:props.sessionId, ...(props.cwd ? {workspaceId:props.cwd} : {}), workbenchId:window.location.origin + window.location.pathname },
    reference:ref,
    // All results (including replay and fork) start without a snapshot. Explicit Card query establishes fresh current-session authorization.
    writable:true,
  };
}
function ToolFallback({props, refValue}) {
  const stage = props.phase === 'preparing' ? '正在准备' : props.phase === 'start' ? '正在生成引用' : props.block?.isError ? '引用生成失败' : refValue ? `公开引用 ${refValue.ticketId}` : '引用不可用或无法确认来源';
  return h('div',{style:{display:'flex',alignItems:'center',gap:'8px',flexWrap:'wrap',fontSize:'0.9em'}},h('span',null,'工单查询：' + stage),props.inspect ? h('button',{type:'button',style:buttonStyle,onClick:props.inspect},'检查原始调用') : null);
}
function makeToolView(handle, controller, service) {
  return function TicketToolView(props) {
    const source = makeSource(props);
    const sourceKey = source ? JSON.stringify(source) : '';
    const [bound,setBound] = React.useState(() => ({source, key:sourceKey}));
    const [logoutState,setLogoutState] = React.useState('');
    // Hide a replacement before its child Card can acquire the old stable key.
    // A normal transcript unmount has no cleanup: the engine preserves drafts across positions/remounts.
    React.useLayoutEffect(() => {
      if (bound.key === sourceKey) return;
      if (bound.source) handle.release(bound.source);
      setBound({source, key:sourceKey});
    }, [sourceKey, bound]);
    const fallback = h(ToolFallback,{props,refValue:source?.reference});
    if (!source || bound.key !== sourceKey) return fallback;
    async function logout() {
      setLogoutState('退出中…');
      const ok = await controller.logout();
      setLogoutState(ok ? '已退出业务账号。' : '未确认退出，请到业务服务退出页完成退出。');
    }
    return h('section',{style:{display:'grid',gap:'7px',marginBlock:'4px',minWidth:0}},
      fallback,
      h('div',{style:{display:'flex',flexWrap:'wrap',gap:'8px',alignItems:'center'}},
        h('a',{href:service.loginURL,target:'_blank',rel:'noopener noreferrer',onClick:()=>controller.clear(),onAuxClick:()=>controller.clear(),style:{color:'var(--dsw-alias-brand-primary, LinkText)'}},'登录 / 切换业务账号'),
        h('button',{type:'button',style:buttonStyle,disabled:logoutState==='退出中…',onClick:logout},'退出业务账号'),
        h('span',{role:'status',style:muted},logoutState),
        logoutState.startsWith('未确认') ? h('a',{href:service.logoutURL,target:'_blank',rel:'noopener noreferrer',onClick:()=>controller.clear()},'业务退出页') : null),
      h(handle.Card,{source,fallback}),
    );
  };
}

export function apply(ctx) {
  ctx.effect(() => ctx.slots.inject('business-ui.registry.v1', () => {
    const api = ctx.slots.entries('shell.overlay').find(entry=>entry.options.id === 'business-ui.engine.v1')?.component?.businessUI;
    if (api?.version !== '1.0') return () => {};
    // Production never deliberately forwards a DSH-origin request to the service. Loopback is for isolated M0 only.
    const serviceHost = new URL(serviceOrigin).hostname;
    if (serviceHost === window.location.hostname && !['localhost','127.0.0.1','[::1]'].includes(serviceHost)) return () => {};
    if (serviceOrigin === window.location.origin) return () => {};
    const service = createService(serviceOrigin);
    let handle, bus;
    const controller = createController(service,{ invalidate:preservePending=>handle?.invalidate(preservePending), notify:()=>bus?.notify() });
    handle = api.registerView(createDefinition(controller,configuration,NativeTicketView,__TICKET_NATIVE__));
    if (!handle) { controller.dispose(); return () => {}; }
    bus = invalidationBus(window,serviceOrigin,()=>controller.clear(false,true));
    const off = ctx.slots.inject('tool.call.toolview',()=>ctx.slots.register({name:'tool.call.toolview',key:TOOL_NAME},makeToolView(handle,controller,service)));
    return () => { controller.dispose(); handle.dispose(); bus.dispose(); off(); };
  }));
}
