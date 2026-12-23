import React from 'react'

const h = React.createElement
const styles = `
.ticket-detail {container-type:inline-size;min-width:0;line-height:1.55;overflow-wrap:anywhere;color:var(--bui-ink)}
.ticket-detail .ticket-sheet {display:grid;gap:16px;grid-template-columns:minmax(0,1fr)}
.ticket-detail .ticket-info {min-width:0;display:grid;align-content:start;gap:12px}
.ticket-detail .ticket-meta,.ticket-detail .ticket-tags {display:flex;align-items:center;gap:6px 10px;flex-wrap:wrap}
.ticket-detail .ticket-meta {color:var(--bui-muted);font-size:12px}
.ticket-detail .ticket-tag {display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:600;line-height:20px;padding:1px 8px;border-radius:var(--bui-r-tag)}
.ticket-detail .ticket-status {color:var(--bui-brand);background:var(--bui-brand-soft)}
.ticket-detail .ticket-status::before {content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.ticket-detail .ticket-urgent {color:var(--bui-danger);background:var(--bui-danger-soft)}
.ticket-detail .ticket-high {color:var(--bui-warn);background:var(--bui-warn-soft)}
.ticket-detail .ticket-id {font:12px var(--bui-mono);color:var(--bui-muted)}
.ticket-detail .ticket-title {font-size:18px;font-weight:650;line-height:1.4;margin:0;color:var(--bui-ink)}
.ticket-detail .ticket-note {font-size:13.5px;line-height:1.7;margin:5px 0 0;color:var(--bui-muted)}
.ticket-detail .ticket-facts {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1px;background:var(--bui-border-2);border:1px solid var(--bui-border-2);border-radius:var(--bui-r-panel);overflow:hidden;margin:0}
.ticket-detail .ticket-facts>div {background:var(--bui-layer-1);padding:9px 12px;min-width:0}
.ticket-detail .ticket-facts dt {font-size:12px;font-weight:500;color:var(--bui-muted)}
.ticket-detail .ticket-facts dd {font-size:13.5px;font-weight:550;margin:3px 0 0;font-variant-numeric:tabular-nums}
.ticket-detail .ticket-handoff {border-top:1px solid var(--bui-border-2);padding-top:12px;min-width:0}
.ticket-detail .ticket-handoff label {font-size:13px;font-weight:550}
.ticket-detail .ticket-handoff textarea {min-height:66px;font-weight:400}
.ticket-detail .ticket-handoff small {font-size:12px;color:var(--bui-muted)}
.ticket-detail .ticket-handoff button[data-business-action] {font:inherit;font-size:13px;font-weight:600;color:light-dark(white,#141820);background:var(--bui-brand);min-height:36px;padding:6px 18px;border-radius:var(--bui-r-ctrl);border:0;cursor:pointer}
.ticket-detail .ticket-handoff button[data-business-action]:disabled {opacity:.52;cursor:not-allowed}
@container (width < 480px){.ticket-detail .ticket-facts{grid-template-columns:repeat(2,minmax(0,1fr))}}
@container (max-width:270px){.ticket-detail .ticket-facts{grid-template-columns:minmax(0,1fr)}}
@container (min-width:960px){.ticket-detail .ticket-sheet{grid-template-columns:minmax(0,1.4fr) minmax(340px,1fr);gap:24px}
.ticket-detail .ticket-handoff{padding:0 0 0 24px;border:0;border-inline-start:1px solid var(--bui-border-2)}}
@media (pointer:coarse){.ticket-detail .ticket-handoff button[data-business-action]{min-height:44px}}
`

export function TicketLayoutFields({ values, readOnly, children }) {
  const t = key => values['ticket.' + key]
  const example = !!t('site')
  const facts = example ? [
    ['当前处理人', t('currentAssignee')], ['提报人', t('reporter')], ['要求完成', t('deadline')],
    ['所在区域', t('area')], [t('asset').startsWith('LOT-') ? '物料批次' : '设备编号', t('asset')], ['提报时间', t('reported')],
  ] : [['当前处理人', t('currentAssignee')], ['客户', values['account.customerId']], ['业务账号', values['account.name']]]
  const status = t('status') === 'open' ? '处理中' : t('status') === 'closed' ? '已关闭' : t('status')
  return h('div', {className:'ticket-detail'},
    h('style',null,styles),
    h('div',{className:'ticket-sheet'},
      h('div',{className:'ticket-info'},
        h('div',{className:'ticket-tags'},
          h('span',{className:'ticket-tag ticket-status'},status),
          t('priority') && h('span',{className:'ticket-tag '+(t('priority').startsWith('P1')?'ticket-urgent':'ticket-high')},t('priority')),
          h('span',{className:'ticket-id'},t('id')),
          h('span',{className:'ticket-meta',style:{marginInlineStart:'auto'}},'版本 '+t('version'))),
        h('div',null,h('h3',{className:'ticket-title'},t('title')),
          t('note') && h('p',{className:'ticket-note'},t('note'))),
        h('dl',{className:'ticket-facts'},facts.map(([label,value]) =>
          h('div',{key:label},h('dt',null,label),h('dd',null,value)))),
        example && h('div',{className:'ticket-meta'},h('span',null,t('site')),
          h('span',null,'操作人 '+values['account.name']),h('span',{style:{marginInlineStart:'auto'}},'演示数据'))),
      h('div',{className:'ticket-handoff'},readOnly ? h('small',null,'当前为只读状态。') : children)))
}
