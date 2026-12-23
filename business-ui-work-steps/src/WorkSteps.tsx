import * as React from 'react';
import { LIMITS, PREVIEW_SIZE, visiblePage } from './shared.mjs';

const hints = {
  'invalid-workbook': '文件损坏或 Excel 格式不受支持。',
  'invalid-structure': '未找到符合约定的工序核对表，请检查工作表名称、列和核对结果。',
  'limit-exceeded': '文件超过核对限额，请拆分后重新交付。',
  'parse-timeout': '解析耗时过长，请拆分文件后重试。',
  busy: '当前有其他文件正在解析，请稍后刷新。',
  'file-changed': '核对期间文件已变更，请刷新。',
  'file-unavailable': '文件暂不可读，请刷新或检查原附件。',
};
const style = `
.buws {
  --ws-line: var(--bui-border-2, #8885);
  --ws-ink: var(--bui-ink, CanvasText);
  --ws-accent: var(--bui-brand, Highlight);
  --ws-secondary: var(--bui-muted, inherit);
  --ws-limit: max(15rem, calc(100dvh - 21rem));
  font: inherit; font-size: 13px; line-height: 1.5; color: var(--ws-ink); font-variant-numeric: tabular-nums;
  min-width: 0; overflow-wrap: anywhere; container: worksteps / inline-size;
}
.buws[data-position=inline] { --ws-limit: clamp(11rem, 36dvh, 17rem); }
.buws[data-position=fullscreen] { --ws-limit: max(15rem, calc(100dvh - 17rem)); max-width: 72rem; margin-inline: auto; font-size: 14px; }
.buws * { box-sizing: border-box; }
.buws button, .buws input { font: inherit; color: inherit; border: 0; border-radius: var(--bui-r-ctrl, 6px); background: transparent; }
.buws button { cursor: pointer; min-height: 30px; padding: 3px 7px; white-space: nowrap; }
.buws button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, #8882); }
.buws :is(button,input,.ws-table):focus-visible { outline: 2px solid var(--ws-accent); outline-offset: -2px; }
.buws button:disabled, .buws button[aria-disabled=true] { opacity: .5; cursor: default; }
.buws .ws-control { border: 1px solid var(--ws-line); background: var(--bui-layer-1, Canvas); padding-inline: 12px; min-height: 32px; font-weight: 550; }
.buws .ws-file { font-weight: 600; margin-bottom: 6px; }
.buws-file-body .buws .ws-file { display: none; }
.buws .ws-meta, .buws .ws-actions { color: var(--ws-secondary); }
.buws .ws-alert { --ws-tone: var(--bui-danger, #c33838); }
.buws .ws-pending { --ws-tone: var(--bui-warn, #b67910); }
.buws :is(.ws-alert,.ws-pending) { color: color-mix(in srgb, var(--ws-tone) 65%, var(--ws-ink)); font-weight: 600; }
.buws .ws-bar, .buws .ws-actions, .buws .ws-stats, .buws .ws-pager { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.buws .ws-bar { justify-content: space-between; margin-bottom: 6px; }
.buws .ws-bar:last-child { margin-bottom: 0; }
.buws .ws-actions, .buws .ws-pager { gap: 4px; }
.buws .ws-stats { gap: 4px 16px; }
.buws .ws-stats span, .buws .ws-mark { display: inline-flex; gap: 4px; align-items: center; white-space: nowrap; }
.buws .ws-stats strong { font-size: 1.35em; font-weight: 650; }
.buws .ws-search { display: flex; align-items: center; gap: 6px; flex: 1 1 180px; min-width: 0; max-width: 40rem; }
.buws .ws-search input { flex: 1; min-width: 0; height: 32px; padding: 4px 10px; border: 1px solid var(--ws-line); background: var(--bui-bg, Canvas); }
.buws .ws-search input::placeholder { color: var(--ws-secondary); }
.buws .ws-toggle { display: flex; align-items: center; min-height: 32px; padding: 4px 10px; gap: 7px; white-space: nowrap; cursor: pointer; border: 1px solid var(--ws-line); border-radius: var(--bui-r-ctrl, 6px); }
.buws .ws-toggle[data-state=checked] { color: var(--ws-accent); background: var(--bui-brand-soft); border-color: var(--bui-brand-border); }
.buws .ws-pager { margin-inline-start: auto; }
.buws .ws-pager > span { margin-inline-end: 4px; white-space: nowrap; }
.buws .ws-table { position: relative; max-height: var(--ws-limit); overflow: auto; scroll-padding-top: 3em; border: 1px solid var(--ws-line); border-radius: var(--bui-r-panel, 8px); }
.buws table { width: 100%; table-layout: fixed; border-spacing: 0; border-collapse: separate; text-align: start; }
.buws th, .buws td { padding: 5px 8px; vertical-align: middle; text-align: start; }
.buws th { position: sticky; inset-block-start: 0; z-index: 1; white-space: nowrap; font-weight: 600;
  background: var(--bui-layer-2, Canvas); color: var(--ws-secondary); }
.buws .ws-number { width: 5.5em; }
.buws .ws-process { width: 20%; }
.buws .ws-item { width: 30%; }
.buws .ws-result { width: 7em; }
.buws .ws-compact { display: none; }
.buws tbody tr { cursor: pointer; }
.buws tbody tr + tr td { border-top: 1px solid var(--bui-border-1, #8883); }
.buws tbody tr:hover { background: var(--dsw-alias-interactive-bg-hover, #8881); }
.buws .ws-row-button { color: var(--dsw-alias-link, inherit); min-width: 32px; min-height: 26px; padding: 1px 4px; text-decoration: underline; text-underline-offset: 3px; }
.buws .ws-value { display: block; white-space: pre-wrap; overflow-wrap: anywhere; }
.buws[data-position=inline] tr:not(.ws-selected) .ws-value { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.buws .ws-selected td { background: color-mix(in srgb, var(--ws-accent) 13%, transparent); vertical-align: top; }
.buws .ws-selected td:first-child { box-shadow: inset 3px 0 var(--ws-accent); }
.buws .ws-selected .ws-row-button { font-weight: 650; text-decoration: none; }
.buws .ws-selected .ws-row-button span { display: block; font-size: 12px; }
.buws .ws-mark { padding: 2px 6px; border-radius: var(--bui-r-tag, 5px); background: color-mix(in srgb, var(--ws-tone, transparent) 10%, transparent); }
.buws .ws-empty { text-align: center; margin: 12px 0; }
@container worksteps (width < 34rem) {
  .buws .ws-process, .buws .ws-note { display: none; }
  .buws .ws-compact { display: block; }
  .buws .ws-item { width: auto; }
  .buws th, .buws td { padding: 4px; }
  .buws .ws-number { width: 4.5em; }
  .buws .ws-result { width: 6.5em; }
  .buws .ws-stats { gap: 4px 10px; }
}
@media (pointer: coarse) {
  .buws button, .buws .ws-row-button, .buws .ws-search input, .buws .ws-toggle { min-height: 44px; }
  .buws .ws-row-button { min-width: 44px; }
  .buws .ws-search input { font-size: 16px; }
}
`;

function Result({ row }) {
  const tone = row.result === 'abnormal' ? 'ws-alert' : row.result === 'pending' ? 'ws-pending' : '';
  return <span className={`ws-mark ${tone}`}>
    {tone && <svg width="14" height="14" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none" aria-hidden="true">
      {row.result === 'abnormal' ? <path d="M8 1.5 15 14H1ZM8 6v3m0 2.5v.1"/> : <><circle cx="8" cy="8" r="6.5"/><path d="M8 4.5V8l2.5 1.5"/></>}
    </svg>}
    {row.label}
  </span>;
}

function InspectionTable({ Button, rows, sheet, selected, select }) {
  const viewport = React.useRef<HTMLDivElement>(null);
  const current = React.useRef<HTMLTableRowElement>(null);
  React.useLayoutEffect(() => {
    // Reveal a restored selection or newly unwrapped text without moving the conversation.
    const table = viewport.current, row = current.current;
    if (!table || !row) return;
    const top = row.offsetTop - table.scrollTop;
    if (top < table.querySelector('thead').offsetHeight || top + row.offsetHeight > table.clientHeight) {
      table.scrollTop = row.offsetTop - table.clientHeight / 3;
    }
  }, [selected]);
  return <div ref={viewport} className="ws-table" role="region" aria-label="工序核对明细，选择原表行查看完整内容" tabIndex={0}>
    <table aria-label={`${sheet}工作表检查项`}>
      <thead><tr>
        <th className="ws-number" scope="col">原表行</th><th className="ws-process" scope="col">工序</th>
        <th className="ws-item" scope="col">检查项</th><th className="ws-result" scope="col">核对结果</th><th className="ws-note" scope="col">备注</th>
      </tr></thead>
      <tbody>{rows.map(row => {
        const active = row.row === selected;
        return <tr key={row.row} ref={active ? current : null} className={active ? 'ws-selected' : undefined}
          onClick={() => select(active ? null : row.row)}>
          <td><Button className="ws-row-button" type="button" aria-pressed={active} aria-label={`查看原表第 ${row.row} 行`}>
            {row.row}{active && <span>已选</span>}
          </Button></td>
          <td className="ws-process"><span className="ws-value">{row.process}</span></td>
          <td><div className="ws-compact ws-meta"><span className="ws-value">{row.process}</span></div>
            <span className="ws-value">{row.item}</span>
            {row.note && <div className="ws-compact ws-meta"><span className="ws-value">备注：{row.note}</span></div>}
          </td>
          <td><Result row={row}/></td>
          <td className="ws-note"><span className="ws-value">{row.note || '—'}</span></td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

function Inspections({ controls, data, state, position, setState, reload, busy, results, resultHeight }) {
  const { Button, Input, Checkbox } = controls;
  const { rows, start } = busy ? { rows: [], start: 0 } : visiblePage(data.rows, state, position);
  const first = data.page * LIMITS.page + start + 1;
  const limited = position === 'inline' && data.rows.length > PREVIEW_SIZE;
  const draft = state.queryDraft ?? '';
  const canReset = !!(state.query || state.abnormal || draft);
  const filter = patch => reload({ ...patch, page: 0, selected: null });
  return <>
    <div className="ws-bar">
      <form role="search" className="ws-search" onSubmit={event => { event.preventDefault(); filter({ query: draft.trim() }); }}>
        <Input className="ws-query" type="search" aria-label="搜索工序、检查项、核对结果、备注或原表行号" placeholder="工序、检查项、结果、备注或行号" maxLength={LIMITS.query}
          value={draft} onChange={event => setState({ queryDraft: event.target.value })} />
        <Button type="submit" className="ws-control">搜索</Button>
      </form>
      <div className="ws-actions">
        <Checkbox className="ws-toggle" checked={state.abnormal === true} onCheckedChange={abnormal => filter({ abnormal })}>仅异常</Checkbox>
        <Button type="button" aria-disabled={!canReset} onClick={() => canReset && filter({ query: '', queryDraft: '', abnormal: false })}>重置筛选</Button>
      </div>
    </div>
    {state.query && draft.trim() !== state.query && <div className="ws-meta">当前搜索：{state.query}</div>}
    <div ref={results} style={busy ? { minHeight: resultHeight } : undefined}>
      {data.rows.length > 0 ? <>
        <div className="ws-bar">
          <div className="ws-actions">
            <span role="status">{busy ? '正在更新核对结果…' : <>{data.matched} 项匹配 · {limited && !state.expanded ? '预览 ' : ''}{first}{rows.length > 1 && `–${first + rows.length - 1}`}</>}</span>
            {limited && <Button type="button" aria-expanded={!!state.expanded} aria-disabled={busy} onClick={() => !busy && setState({ expanded: !state.expanded })}>
              {state.expanded ? `仅预览 ${PREVIEW_SIZE} 项` : busy ? '展开本页' : `展开本页 ${data.rows.length} 项`}
            </Button>}
          </div>
          {data.pageCount > 1 && <div className="ws-pager">
            {!busy && <span>第 {data.page + 1} / {data.pageCount} 页</span>}
            <Button type="button" disabled={data.page === 0} aria-disabled={busy || data.page === 0} onClick={() => !busy && reload({ page: data.page - 1 })}>上一页</Button>
            <Button type="button" disabled={data.page + 1 >= data.pageCount} aria-disabled={busy || data.page + 1 >= data.pageCount} onClick={() => !busy && reload({ page: data.page + 1 })}>下一页</Button>
          </div>}
        </div>
        <InspectionTable Button={Button} key={`${position}:${data.page}:${!!state.expanded}`} rows={rows} sheet={data.sheet} selected={state.selected} select={selected => setState({ selected })}/>
      </> : <p role="status" className="ws-empty">{busy ? '正在更新核对结果…' : data.total ? '没有匹配的检查项。请更改关键词或重置筛选。' : '此工作表没有检查项。'}</p>}
    </div>
  </>;
}

export function WorkSteps({ controls, source, snapshot, state, status, message, setState, refresh, openResource, position = 'inline' }) {
  const busy = status === 'loading';
  const data = status === 'ready' || (busy && snapshot?.data.kind === 'page') ? snapshot?.data : null;
  const results = React.useRef<HTMLDivElement>(null);
  const [resultHeight, setResultHeight] = React.useState(0);
  const [opening, setOpening] = React.useState(false);
  const [openError, setOpenError] = React.useState('');
  const lifetime = React.useRef(null);
  React.useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setOpening(false); setOpenError('');
    return () => controller.abort();
  }, [source]);
  const reload = (patch = {}) => {
    // Reserve space, not the old rows, until this filter has an authorized result.
    if (!busy && results.current) setResultHeight(results.current.getBoundingClientRect().height);
    setState(patch);
    refresh();
    // The request already captured the immutable state. Only this read bypasses the cache.
    if (patch.force) setState({ force: false });
  };
  const open = async () => {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || opening || !data) return;
    setOpening(true); setOpenError('');
    const { seq, index } = source.reference;
    const params = new URLSearchParams({ sessionId: source.context.sessionId, seq: String(seq), index: String(index) });
    try {
      const response = await fetch(`api/business-ui-work-steps.open?${params}`, { method: 'POST', signal, cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) throw new Error();
      if (response.status !== 204) {
        const { address } = await response.json();
        signal.throwIfAborted();
        if (!await openResource(address)) throw new Error();
      }
    } catch {
      if (!signal.aborted) setOpenError(position === 'fullscreen'
        ? '无法打开原文件，请退出全屏后重试，或使用原消息中的附件。'
        : '无法打开原文件，请使用原消息中的附件。');
    } finally { if (!signal.aborted) setOpening(false); }
  };
  if (!controls) return <p role="status">请升级 Business UI 引擎后核对工序。</p>;
  const { Button } = controls;
  return <section className="buws" data-position={position} aria-label="工序核对" aria-busy={busy}>
    <style>{style}</style>
    <div className="ws-file">{source.reference.fileName}</div>
    {!data && <div className="ws-bar">
      {!message && <span className="ws-meta" role="status">{busy ? '正在核验文件并读取工序…' : '只读查看工作簿，按需加载明细。'}</span>}
      <Button type="button" className="ws-control" disabled={busy} onClick={() => reload({ force: true })}>{status === 'error' ? '重试' : '加载工序明细'}</Button>
    </div>}
    {data?.kind === 'error' && <p role="status" className="ws-alert">{hints[data.code] ?? '暂时无法解析。'} 原消息中的附件不受影响。</p>}
    {data && <div className="ws-bar">
      {data.kind === 'page' && <div className="ws-stats" role="group" aria-label={`${data.sheet}工作表统计`}>
        <span>全表 <strong>{data.total}</strong> 项</span>
        <span className={data.abnormal ? 'ws-alert' : 'ws-meta'}>异常 <strong>{data.abnormal}</strong></span>
        <span className={data.pending ? 'ws-pending' : 'ws-meta'}>待核对 <strong>{data.pending}</strong></span>
      </div>}
      <div className="ws-actions">
        <Button type="button" onClick={() => reload({ force: true })}>刷新文件</Button>
        <Button type="button" disabled={opening} onClick={open}>{opening ? '正在打开…' : '打开原文件'}</Button>
      </div>
    </div>}
    {openError && <p role="alert">{openError}</p>}
    {data?.kind === 'page' && <Inspections controls={controls} data={data} state={state} position={position} setState={setState} reload={reload}
      busy={busy} results={results} resultHeight={resultHeight}/>}
  </section>;
}
