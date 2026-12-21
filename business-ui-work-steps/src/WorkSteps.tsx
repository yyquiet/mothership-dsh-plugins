import * as React from 'react';
import { LIMITS } from './shared.mjs';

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
.buws { font: inherit; font-size: 13px; color: var(--dsw-alias-label-primary, inherit); min-width: 0; line-height: 1.5; }
.buws * { box-sizing: border-box; }
.buws button, .buws input { font: inherit; color: inherit; border: 1px solid var(--dsw-alias-border-l1, #a0a0a0); border-radius: 6px; padding: 5px 10px; background: transparent; }
.buws button { cursor: pointer; min-height: 32px; white-space: nowrap; }
.buws button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12)); }
.buws :is(button,input):focus-visible { outline: 2px solid var(--dsw-focus-ring-color, #4275ef); outline-offset: 2px; }
.buws button:disabled { opacity: .55; cursor: default; }
.buws .ws-file { overflow-wrap: anywhere; font-weight: 600; }
.buws .ws-meta { color: var(--dsw-alias-label-secondary, inherit); }
.buws .ws-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 10px 0; }
.buws .ws-search { display: flex; gap: 6px; flex: 1 1 210px; min-width: 0; }
.buws .ws-search input { width: 0; flex: 1; min-width: 80px; }
.buws .ws-toggle { display: flex; gap: 4px; align-items: center; cursor: pointer; white-space: nowrap; }
.buws .ws-table { max-width: 100%; overflow-x: auto; border: 1px solid var(--dsw-alias-border-l1, #a0a0a0); border-radius: 8px; }
.buws table { border-collapse: collapse; width: 100%; text-align: left; font-variant-numeric: tabular-nums; }
.buws th, .buws td { padding: 8px 10px; border-bottom: 1px solid var(--dsw-alias-border-l1, #a0a0a0); vertical-align: top; min-width: 4rem; overflow-wrap: anywhere; }
.buws th { font-weight: 600; white-space: nowrap; background: var(--dsw-alias-card-tile-fill, rgba(127,127,127,.08)); }
.buws tr:last-child td { border-bottom: none; }
.buws .ws-process-start td { border-top: 2px solid var(--dsw-alias-border-l1, #a0a0a0); }
.buws tr.ws-selected td { background: var(--dsw-alias-card-fill-hover, rgba(127,127,127,.12)); }
.buws .ws-alert { color: var(--dsw-alias-state-error-primary, #b33b38); font-weight: 600; }
.buws .ws-pending { color: var(--dsw-alias-label-secondary, inherit); }
.buws .ws-result { white-space: nowrap; }
.buws .ws-pager { display: flex; gap: 8px; justify-content: space-between; align-items: center; flex-wrap: wrap; margin-top: 10px; }
.buws .ws-position { display: flex; align-items: center; gap: 6px; }
.buws .ws-row-button { border: 0; color: var(--dsw-alias-link, inherit); text-decoration: underline; padding: 2px 4px; min-height: 24px; }
.buws .ws-detail { margin-top: 8px; padding: 8px; background: var(--dsw-alias-card-tile-fill, rgba(127,127,127,.08)); border-radius: 6px; overflow-wrap: anywhere; white-space: pre-wrap; }
`;

export function WorkSteps({ source, snapshot, state, status, message, setState, refresh, openResource }) {
  const data = status === 'ready' ? snapshot?.data : null;
  const busy = status === 'loading';
  const [opening, setOpening] = React.useState(false);
  const [openError, setOpenError] = React.useState('');
  const lifetime = React.useRef(null);
  React.useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, [source.context.sessionId, source.id]);
  const reload = (patch = {}) => {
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
        openResource(address);
      }
    } catch { if (!signal.aborted) setOpenError('无法打开原文件，请使用原消息中的附件。'); }
    finally { if (!signal.aborted) setOpening(false); }
  };
  const search = event => {
    event.preventDefault();
    reload({ query: typeof state.queryDraft === 'string' ? state.queryDraft.trim() : '', page: 0, selected: null, force: false });
  };
  const fileName = source.reference.fileName;
  const selected = data?.kind === 'page' ? data.rows.find(row => row.row === state.selected) : null;
  return <section className="buws" aria-label="工序核对">
    <style>{style}</style>
    <div className="ws-file">{fileName}</div>
    {!data && <>
      <p className="ws-meta" role="status">{busy ? '正在核验交付物、解析工作簿…' : status === 'error' ? (message || '交付物暂不可用，请重试。') : '只读核对当前工作区交付的 Excel 文件。按需加载明细。'}</p>
      <button type="button" disabled={busy} onClick={() => reload({ force: true })}>{status === 'error' ? '重试' : '加载工序明细'}</button>
    </>}
    {data?.kind === 'error' && <p role="status">{hints[data.code] ?? '暂时无法解析。'} 原消息中的附件不受影响。</p>}
    {data && <div className="ws-toolbar">
      {data.kind === 'page' && <span className="ws-meta">{data.sheet} · {data.total} 项 · <span className={data.abnormal ? 'ws-alert' : ''}>{data.abnormal} 项异常</span> · {data.pending} 项待核对</span>}
      <button type="button" onClick={() => reload({ force: true })}>刷新文件</button>
      <button type="button" disabled={opening} onClick={open}>{opening ? '正在打开…' : '打开原文件'}</button>
    </div>}
    {openError && <p role="alert">{openError}</p>}
    {data?.kind === 'page' && <>
      <div className="ws-toolbar">
        <form role="search" className="ws-search" onSubmit={search}>
          <input type="search" aria-label="搜索工序、检查项、备注或行号" placeholder="搜索工序、检查项、备注或行号" maxLength={LIMITS.query}
            value={typeof state.queryDraft === 'string' ? state.queryDraft : ''} onChange={event => setState({ queryDraft: event.target.value })} />
          <button type="submit">搜索</button>
        </form>
        <label className="ws-toggle"><input type="checkbox" checked={state.abnormal === true} onChange={event => reload({ abnormal: event.target.checked, page: 0, selected: null, force: false })} />仅异常</label>
      </div>
      {data.rows.length > 0 ? <div className="ws-table" role="region" aria-label="工序核对明细，可横向滚动" tabIndex={0}>
        <table><thead><tr><th scope="col">原表行</th><th scope="col">工序</th><th scope="col">检查项</th><th scope="col">核对结果</th><th scope="col">备注</th></tr></thead>
          <tbody>{data.rows.map((row, index) => <tr key={row.row} className={`${index > 0 && data.rows[index - 1].process !== row.process ? 'ws-process-start' : ''} ${state.selected === row.row ? 'ws-selected' : ''}`}>
            <td><button className="ws-row-button" type="button" aria-pressed={state.selected === row.row} aria-label={`查看原表第 ${row.row} 行`} onClick={() => setState({ selected: row.row })}>{row.row}</button></td>
            <td>{row.process}</td><td>{row.item}</td><td className={`ws-result ${row.result === 'abnormal' ? 'ws-alert' : row.result === 'pending' ? 'ws-pending' : ''}`}>{row.label}</td><td>{row.note || '—'}</td>
          </tr>)}</tbody>
        </table>
      </div> : <p role="status">没有符合筛选条件的检查项。请更改搜索关键词或取消仅异常。</p>}
      <div className="ws-pager">
        <span role="status" className="ws-meta">{data.matched} 项匹配 · 第 {data.page + 1} / {data.pageCount} 页</span>
        <div className="ws-position"><button type="button" disabled={data.page === 0} onClick={() => reload({ page: data.page - 1, force: false })}>上一页</button><button type="button" disabled={data.page + 1 >= data.pageCount} onClick={() => reload({ page: data.page + 1, force: false })}>下一页</button></div>
      </div>
      {selected && <div className="ws-detail" aria-live="polite"><strong>原表第 {selected.row} 行：{selected.process} / {selected.item}</strong><div>{selected.label}{selected.note ? `，${selected.note}` : ''}</div></div>}
    </>}
  </section>;
}
