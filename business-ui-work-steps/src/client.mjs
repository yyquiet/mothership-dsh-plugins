import * as React from 'react';
import { candidate, basename, integer, LIMITS } from './shared.mjs';

const PACKAGE = '@local/business-ui-work-steps';
const VIEW = 'work-steps.verify';
const text = (value, max) => typeof value === 'string' && value.length <= max;
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const validSource = source => source?.kind === 'deliverable' && text(source.context?.sessionId, 128) && !!source.context.sessionId &&
  record(source.reference) && integer(source.reference.seq) && integer(source.reference.index, 10000) &&
  source.id === `${source.reference.seq}:${source.reference.index}` && candidate(source.reference.fileName) && source.writable !== true;
const errorCodes = new Set(['invalid-workbook', 'invalid-structure', 'limit-exceeded', 'parse-timeout', 'busy', 'file-changed', 'file-unavailable']);
export function validData(d) {
  if (!record(d) || !candidate(d.fileName)) return false;
  if (d.kind === 'error') return errorCodes.has(d.code);
  return d.kind === 'page' && ['工序核对', 'Work Steps'].includes(d.sheet) &&
    integer(d.total, LIMITS.rows) && integer(d.abnormal, d.total) && integer(d.pending, d.total - d.abnormal) &&
    integer(d.matched, d.total) && d.pageCount === Math.max(1, Math.ceil(d.matched / LIMITS.page)) && integer(d.page, d.pageCount - 1) &&
    Array.isArray(d.rows) && d.rows.length === Math.min(LIMITS.page, Math.max(0, d.matched - d.page * LIMITS.page)) &&
    d.rows.every(r => record(r) && integer(r.row, LIMITS.rows + 1) && r.row > 1 && ['ok', 'abnormal', 'pending'].includes(r.result) &&
      ['process', 'item', 'label', 'note'].every(k => text(r[k], LIMITS.cell))) && new Set(d.rows.map(r => r.row)).size === d.rows.length;
}

async function load({ source, state, signal }) {
  if (!validSource(source)) throw new Error('交付物来源不可用。');
  const { seq, index } = source.reference;
  const params = new URLSearchParams({ sessionId: source.context.sessionId, seq: String(seq), index: String(index),
    query: text(state.query, LIMITS.query) ? state.query : '', page: integer(state.page, LIMITS.rows) ? String(state.page) : '0',
    abnormal: state.abnormal === true ? '1' : '0', refresh: state.force === true ? '1' : '0' });
  const response = await fetch(`api/business-ui-work-steps.page?${params}`, { signal, cache: 'no-store', credentials: 'same-origin' });
  if (!response.ok) throw new Error('交付物已失效、无权访问或 Host 暂不可用。请检查原附件。');
  const data = await response.json();
  if (!validData(data) || data.fileName !== source.reference.fileName) throw new Error('工序核对数据格式不兼容。');
  return { data, allowedActions: [], ...(data.kind === 'page' ? { expiresAt: Date.now() + 60000 } : {}) };
}

const component = React.lazy(() => require.async('./client.work-steps.js').then(module => ({ default: module.WorkSteps })));
const def = { packageId: PACKAGE, viewId: VIEW, contractVersion: '1.0', title: '工序核对', sourceKinds: ['deliverable'],
  renderer: { id: 'native', version: '1.0' }, validateSource: validSource, load, validateSnapshot: snapshot => validData(snapshot?.data),
  autoLoad: false, ownLoadControl: true, component };

function fileSource({ kind, sessionId, file }) {
  const { seq, index, path } = file;
  return { kind, id: `${seq}:${index}`, context: { sessionId }, reference: { seq, index, fileName: basename(path) }, writable: false };
}

function WorkLayout({ children }) {
  return React.createElement('section', { 'data-business-layout': 'work-steps', 'aria-label': '工序核对清单', style: { minWidth: 0 } }, children);
}

export const inject = ['slots', 'sidebarRight'];

export function apply(ctx) {
  ctx.effect(() => ctx.slots.inject('business-ui.registry.v2', () => {
    const api = ctx.slots.entries('shell.overlay').find(e => e.options.id === 'business-ui.engine.v2')?.component?.businessUI;
    if (api?.version !== '2.0' || api.controls?.version !== '1.0') return () => {};
    let registered = true;
    function View(props) {
      const openResource = address => {
        if (!registered) throw new Error('View unavailable');
        const id = props.source.context.sessionId;
        if (typeof address !== 'string' || !address.startsWith(`dsh-resource://file/session/${encodeURIComponent(id)}/`)) throw new Error('Invalid resource');
        const controller = ctx.get('sidebarRight');
        if (typeof controller?.openResourceIn !== 'function') throw new Error('Preview unavailable');
        const open = () => {
          if (controller.mounted.getSnapshot() !== id) return false;
          const confirmed = result => result !== false && controller.isExpanded();
          const result = controller.openResourceIn(id, address);
          return result?.then ? result.then(confirmed) : confirmed(result);
        };
        // Older engines cannot surrender a modal without discarding the card.
        return props.handoffToHost ? props.handoffToHost(open) : props.position !== 'fullscreen' && open();
      };
      return React.createElement(component, { ...props, openResource });
    }
    const handle = api.registerView({ ...def, component: View });
    if (!handle) return () => {};
    function FileBody(input) {
      const source = fileSource(input);
      return React.createElement('div', { className: 'buws-file-body', style: { minWidth: 0 } },
        React.createElement(input.FileCard, { path: input.file.path,
          openFile: path => { if (registered) input.openFile(path); } }),
        React.createElement(handle.Card, { source, key: source.id }));
    }
    let off;
    try {
      off = api.registerContent({ id: PACKAGE, kind: 'deliverable',
        match: input => !!input.FileCard && typeof input.file?.path === 'string' && validSource(fileSource(input)),
        component: FileBody, layout: WorkLayout });
    } finally {
      if (!off) { registered = false; handle.dispose(); }
    }
    return () => {
      if (!registered) return;
      registered = false;
      try { off(); } finally { handle.dispose(); }
    };
  }), `${PACKAGE}: engine registration`);
}
