import React from 'react';
import { TicketLayoutFields } from './summary.js';
import configuration from './ticket.view.json';
import { createService, checkFields } from './service.js';
import { TOOL_NAME, readReference } from './reference.js';
import { ACTION, PACKAGE, SOURCE_KIND, invalidationBus, createController, createDefinition } from './business.js';

const h = React.createElement;
const muted = { color:'var(--dsw-alias-label-secondary, currentColor)', fontSize:'0.9em' };
const buttonStyle = { font:'inherit', color:'inherit', minHeight:44, padding:'5px 10px', border:'1px solid var(--dsw-alias-border-l2, GrayText)', background:'var(--dsw-alias-bg-layer-2, Canvas)', borderRadius:'6px', cursor:'pointer' };
const linkStyle = { display:'inline-flex', alignItems:'center', minHeight:44, color:'var(--dsw-alias-brand-primary, LinkText)', textDecoration:'underline', textUnderlineOffset:'3px' };
const serviceOrigin = __TICKET_SERVICE_ORIGIN__;
export const name = 'business-ui-tickets';
export const inject = ['slots'];

// The alternate renderer deliberately consumes only the same ViewProps and action ID.
export function NativeTicketView({controls, snapshot, draft, status, setField, requestAction}) {
  if (!snapshot) return null;
  const { ticket, account } = snapshot.data;
  const editable = snapshot.allowedActions.includes(ACTION);
  if (!controls) return h('p',{role:'status'},'请升级 Business UI 引擎后查看工单。');
  const {Button, Select, Label, Textarea} = controls;
  const busy = ['loading','submitting','unknown'].includes(status);
  const facts = [['工单编号',ticket.id],['业务账号', `${account.name} (${account.id})`],['客户',account.customerId],['工单标题',ticket.title],['状态',ticket.status],['版本',ticket.version]];
  return h('div',{style:{display:'grid', gap:'12px', overflowWrap:'anywhere'}},
    ticket.site && h('small',null,'演示数据 · '+ticket.site),
    h('dl',{style:{margin:0,display:'grid',gridTemplateColumns:'max-content minmax(0, 1fr)',gap:'4px 12px'}},facts.map(([label,value])=>h(React.Fragment,{key:label}, h('dt',{style:muted},label), h('dd',{style:{margin:0}},String(value))))),
    h('div',{style:{borderTop:'1px solid var(--dsw-alias-border-l2, GrayText)',paddingTop:'10px'}},h('div',{style:muted},'当前处理人'),h('strong',{style:{fontSize:'1.15em'}},ticket.currentAssignee)),
    !editable ? h('p',{style:muted},'当前业务账号只能查看此工单。') : h('fieldset',{disabled:busy,style:{border:0,margin:0,padding:0,minWidth:0,display:'grid',gap:'10px'}},
      h(Label,null,h('span',null,'接手人'),h(Select,{label:'接手人',options:ticket.availableAssignees,required:true,disabled:busy,
        value:draft.assigneeId ?? '',onValueChange:value=>setField('assigneeId',value)})),
      h(Label,null,h('span',null,'转派原因（1–500 字）'),h(Textarea,{rows:3,required:true,maxLength:500,value:draft.reason ?? '',onChange:e=>setField('reason',e.target.value)})),
      h(Button,{type:'button',disabled:busy || status==='confirming' || !checkFields(draft,snapshot),onClick:()=>requestAction(ACTION)},'确认转派')),
  );
}

function validId(value) {
  return typeof value === 'string' && value.length <= 512 && value.trim().length > 0;
}

export function makeSource(props) {
  const ref = readReference(props);
  if (!ref || !validId(props.sessionId) || !validId(props.callId) || (props.cwd && !validId(props.cwd))) return null;
  const workbenchId = window.location.origin + window.location.pathname;
  if (!validId(workbenchId)) return null;
  return {
    kind:SOURCE_KIND, id:props.callId,
    context:{ sessionId:props.sessionId, ...(props.cwd ? {workspaceId:props.cwd} : {}), workbenchId },
    reference:ref,
    // All results (including replay and fork) start without a snapshot. Explicit Card query establishes fresh current-session authorization.
    writable:true,
  };
}

function TicketLayout({children}) {
  return h('section', { className:'bui-ticket-reply', 'data-business-layout':'ticket', style:{minWidth:0} },
    h('h2', {style:{display:'flex', alignItems:'center', gap:'0.5em', margin:'0 0 0.75em', fontSize:'1.15em', lineHeight:1.45, fontWeight:650}},
      h('svg', {'aria-hidden':true, width:'1.25em', height:'1.25em', viewBox:'0 0 24 24', fill:'none', stroke:'var(--dsw-alias-brand-primary, currentColor)', strokeWidth:1.7, strokeLinecap:'round', strokeLinejoin:'round'},
        h('path', {d:'M2 5h20v5a2 2 0 0 0 0 4v5H2v-5a2 2 0 0 0 0-4zM15 5v2m0 4v2m0 4v2M6 10h5m-5 4h3'})),
      '工单查询与转派',
      h('span', {'aria-hidden':true, style:{flex:1, borderTop:'1px dashed var(--dsw-alias-border-l2, GrayText)'}})),
    h('div', {style:{minWidth:0, overflowWrap:'anywhere'}}, children));
}

const accessHints = {
  unknown:'登录业务账号后查看工单详情。', signedOut:'登录业务账号后查看工单详情。',
  signingIn:'在新页面完成登录后，返回这里查询工单。',
  expired:'登录已过期，请重新登录。', changed:'业务账号已变化，请重新查询工单。',
  denied:'当前账号无权查看此工单。', offline:'暂时无法连接工单服务。',
  originDenied:'当前工作台未获工单服务授权，请联系管理员。',
  signingOut:'正在退出业务账号…', logoutFailed:'未确认退出，请到业务服务退出页完成退出。',
  signedIn:'已登录业务账号，查询后可查看工单详情。',
};
function makeAccessPanel(controller, service, {Button}) {
  const login = () => controller.clear(true, true, 'signingIn');
  return function TicketAccess({source, status, authorized, refresh}) {
    React.useSyncExternalStore(controller.subscribe, controller.getRevision, controller.getRevision);
    const {signedIn, state} = controller.access(source);
    const unavailable = state === 'offline' || state === 'originDenied';
    const invalid = status === 'error' && !unavailable && state !== 'denied';
    const hint = invalid ? '暂时无法读取工单，请重试。' : accessHints[state];
    const loginLabel = signedIn ? '切换账号' : state === 'expired' ? '重新登录' : '立即登录';
    const queryLabel = unavailable || invalid ? '重试' : state === 'signingIn' ? '已登录，查询工单' : '查询工单';
    return h('div',{style:{display:'flex',alignItems:'center',flexWrap:'wrap',gap:'8px 12px', fontSize:authorized ? '12px':'13px',justifyContent:authorized ? 'flex-end':'space-between'}},
      !authorized && h('div',{style:{flex:'1 1 190px'}},
        h('strong',{style:{display:'block',fontSize:14,marginBottom:4}},`工单编号 ${source.reference.ticketId}`),
        h('span',{role:'status',style:muted},hint)),
      state !== 'signingOut' && h('div',{style:{display:'flex',flexWrap:'wrap',alignItems:'center',gap:'8px 12px'}},
        state === 'logoutFailed' && h('a',{href:service.logoutURL,target:'_blank',rel:'noopener noreferrer',style:linkStyle},'业务退出页'),
        !unavailable && state !== 'logoutFailed' &&
          h('a',{href:service.loginURL,target:'_blank',rel:'noopener noreferrer',onClick:login,onAuxClick:login,
            style:signedIn && state !== 'denied' ? {...linkStyle,minHeight:authorized?30:44} : {...linkStyle,...buttonStyle,textDecoration:'none',fontWeight:600}},loginLabel),
        !authorized && h(Button,{type:'button',style:buttonStyle,onClick:refresh},queryLabel),
        signedIn && h(Button,{type:'button',style:{...linkStyle,minHeight:authorized?30:44,font:'inherit',background:'none',border:0,padding:0,cursor:'pointer'},onClick:()=>void controller.logout()},'退出业务账号')));
  };
}

function makeTicket(handle) {
  return function Ticket(props) {
    const source = makeSource(props);
    const sourceKey = source ? JSON.stringify(source) : '';
    const [bound,setBound] = React.useState(() => ({source, key:sourceKey}));
    // Hide a replacement before its child Card can acquire the old stable key.
    // A normal transcript unmount has no cleanup: the engine preserves drafts across positions/remounts.
    React.useLayoutEffect(() => {
      if (bound.key === sourceKey) return;
      if (bound.source) handle.release(bound.source);
      setBound({source, key:sourceKey});
    }, [sourceKey, bound]);
    if (!source || bound.key !== sourceKey) return null;
    return h('section',{style:{display:'grid',gridTemplateColumns:'minmax(0, 1fr)',gap:'8px',marginBlock:'8px',minWidth:0,overflowWrap:'anywhere'}},
      h(handle.Card,{source}),
    );
  };
}

export function apply(ctx) {
  ctx.effect(() => ctx.slots.inject('business-ui.registry.v2', () => {
    const api = ctx.slots.entries('shell.overlay').find(entry=>entry.options.id === 'business-ui.engine.v2')?.component?.businessUI;
    if (api?.version !== '2.0' || !api.supportsAccessPanel || api.controls?.version !== '1.0') return () => {};
    // Production never deliberately forwards a DSH-origin request to the service. Loopback is for isolated M0 only.
    const serviceHost = new URL(serviceOrigin).hostname;
    if (serviceHost === window.location.hostname && !['localhost','127.0.0.1','[::1]'].includes(serviceHost)) return () => {};
    if (serviceOrigin === window.location.origin) return () => {};
    const service = createService(serviceOrigin);
    let handle, bus, off;
    const controller = createController(service,{ invalidate:preservePending=>handle?.invalidate(preservePending), notify:()=>bus?.notify() });
    function dispose() {
      controller.dispose();
      bus?.dispose();
      try { off?.(); } finally { handle?.dispose(); }
    }
    try {
      handle = api.registerView({
        ...createDefinition(controller,configuration,NativeTicketView,__TICKET_NATIVE__),
        ...(!__TICKET_NATIVE__ && {fieldLayout:TicketLayoutFields}),
        accessPanel:makeAccessPanel(controller,service,api.controls),
      });
      if (!handle) return () => {};
      off = api.registerContent({
        id:PACKAGE, kind:'tool', toolName:TOOL_NAME,
        match:input => makeSource(input) !== null,
        component:makeTicket(handle), layout:TicketLayout,
      });
      if (!off) return () => {};
      bus = invalidationBus(window,serviceOrigin,()=>controller.clear(false,true));
      return dispose;
    } finally {
      if (!bus) dispose();
    }
  }));
}
