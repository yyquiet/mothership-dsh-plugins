import test from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { spreadsheetPreviewCopy } from '../src/spreadsheet-archive';
import { installSpreadsheetPreview } from '../src/spreadsheet-preview';
import { buildTableXlsx } from '../src/xlsx-export';

const path = 'xl/worksheets/sheet1.xml';
const workbook = buildTableXlsx(['工序', '检查项'], [['装配工序 1', '检查项 1']]);

for (const existing of [true, false]) test(`native Excel compatibility resumes after another preview unloads (existing=${existing})`, () => {
  type Slots = Parameters<typeof installSpreadsheetPreview>[0];
  type Entry = ReturnType<NonNullable<Slots['entries']>>[number];
  const key = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/excel';
  const native = { options: { key }, locale: 'sidebarExcel', inject: () => ({}), component: () => null };
  const other = { options: { key, priority: -2 }, component: () => null };
  const entries = new Set<Entry>(existing ? [native, other] : [native]);
  const listeners = new Set<() => void>();
  let abdicated = false;
  const notify = () => listeners.forEach(listener => listener());
  const stop = installSpreadsheetPreview({
    entries: () => [...entries],
    entriesOfSlot: () => [...entries].filter(entry => !abdicated || entry !== other)
      .sort((a,b) => (a.options.priority ?? 0) - (b.options.priority ?? 0)).slice(0,1),
    inject: (_, effect) => effect(),
    subscribe: (_, listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    register(options, component) {
      const entry = { options, component };
      entries.add(entry); notify();
      return () => { entries.delete(entry); notify(); };
    },
  });
  if (!existing) { entries.add(other); notify(); }
  assert.deepEqual([...entries], [native, other]);
  abdicated = true; notify();
  assert.ok([...entries].some(entry => entry.options.priority === -1));
  abdicated = false; notify();
  assert.deepEqual([...entries], [native, other]);
  entries.delete(other); notify();
  const wrappers = [...entries].filter(entry => entry.options.priority === -1);
  assert.equal(wrappers.length, 1);
  assert.equal(wrappers[0].options.key, key);
  stop();
  assert.deepEqual([...entries], [native]);
});

test('new exports have a usable row height and need no preview rewrite', () => {
  const xml = strFromU8(unzipSync(workbook)[path]);
  const height = /<sheetFormatPr\b[^>]*defaultRowHeight="([^"]+)"/.exec(xml);
  assert.ok(height && Number(height[1]) > 0);
  assert.equal(spreadsheetPreviewCopy(workbook), null);
});

test('existing worksheets gain only missing row metrics; keep custom heights, columns and literal cell contents', () => {
  const parts = unzipSync(workbook);
  const xml = strFromU8(parts[path]).replace(/<sheetFormatPr\b[^>]*\/>/, '');
  const columns = '<cols><col min="1" max="1" width="14"/></cols>';
  const legacy = xml.replace('<sheetData>', columns + '<sheetData>');
  const second = xml.replace('<sheetData>', '<sheetFormatPr defaultColWidth="10"/><sheetData>');
  const custom = xml.replace('<sheetData>', '<sheetFormatPr defaultRowHeight="22.5"/><sheetData>');
  parts[path] = strToU8(legacy);
  parts['xl/worksheets/sheet2.xml'] = strToU8(second);
  parts['xl/worksheets/sheet3.xml'] = strToU8(custom);
  const source = zipSync(parts);
  const copy = spreadsheetPreviewCopy(source);
  assert.ok(copy);
  assert.equal(strFromU8(unzipSync(source)[path]), legacy);
  const repaired = unzipSync(copy);
  assert.equal(strFromU8(repaired[path]), legacy.replace(columns, '<sheetFormatPr defaultRowHeight="15"/>' + columns));
  assert.equal(strFromU8(repaired['xl/worksheets/sheet2.xml']), second.replace('defaultColWidth', 'defaultRowHeight="15" defaultColWidth'));
  assert.equal(strFromU8(repaired['xl/worksheets/sheet3.xml']), custom);
  assert.deepEqual(repaired['xl/workbook.xml'], parts['xl/workbook.xml']);
  assert.equal(spreadsheetPreviewCopy(copy), null);
});

test('reject ambiguous names and oversized declared expansion before rebuilding the ZIP', () => {
  const parts = unzipSync(workbook);
  assert.throws(() => spreadsheetPreviewCopy(zipSync({ ...parts, [path.toUpperCase()]: parts[path] })), /Ambiguous/);
  const oversized = workbook.slice();
  const directory = new DataView(oversized.buffer).getUint32(oversized.length - 6, true);
  new DataView(oversized.buffer).setUint32(directory + 24, 0x7fffffff, true);
  assert.throws(() => spreadsheetPreviewCopy(oversized), /oversized/);
});
