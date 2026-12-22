export const LIMITS = Object.freeze({
  file: 8 * 1024 * 1024,
  expanded: 32 * 1024 * 1024,
  entries: 128,
  rows: 20000,
  columns: 16,
  cell: 512,
  sharedStrings: 80000,
  page: 50,
  query: 120,
});

export const candidate = name => typeof name === 'string' && name.length <= 255 && !/[\\/\u0000-\u001f\u007f]/.test(name) && /(?:\u5de5\u5e8f|\u5de5\u6b65|work[-_ ]?steps).*\.xlsx$/i.test(name);
export const basename = path => path.split(/[\\/]/).pop();

export class PublicError extends Error {
  constructor(code, status = 422) { super(code); this.code = code; this.status = status; }
}

export function integer(value, max = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(value) && value >= 0 && value <= max;
}

// The Host page stays fixed when the card moves. Keep its selected row in the inline preview.
export const PREVIEW_SIZE = 5;
export function visiblePage(rows, { selected, expanded }, position = 'inline') {
  if (position !== 'inline' || expanded || rows.length <= PREVIEW_SIZE) return { rows, start: 0 };
  const index = selected == null ? 0 : Math.max(0, rows.findIndex(row => row.row === selected));
  const start = Math.floor(index / PREVIEW_SIZE) * PREVIEW_SIZE;
  return { rows: rows.slice(start, start + PREVIEW_SIZE), start };
}

export function pageOf(rows, state) {
  const query = state.query.toLocaleLowerCase();
  const filtered = rows.filter(row => (!state.abnormal || row.result === 'abnormal') && (!query || [row.process, row.item, row.note, row.label, String(row.row)].some(text => text.toLocaleLowerCase().includes(query))));
  const groups = new Map();
  for (const row of filtered) {
    if (!groups.has(row.process)) groups.set(row.process, new Map());
    const items = groups.get(row.process);
    if (!items.has(row.item)) items.set(row.item, []);
    items.get(row.item).push(row);
  }
  const grouped = [...groups.values()].flatMap(items => [...items.values()].flat());
  const pageCount = Math.max(1, Math.ceil(grouped.length / LIMITS.page));
  const page = Math.min(state.page, pageCount - 1);
  return { total: rows.length, abnormal: rows.filter(row => row.result === 'abnormal').length,
    pending: rows.filter(row => row.result === 'pending').length, matched: grouped.length,
    page, pageCount, rows: grouped.slice(page * LIMITS.page, (page + 1) * LIMITS.page) };
}
