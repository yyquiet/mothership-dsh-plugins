import { inflateRawSync } from 'node:zlib';
import { SaxesParser } from 'saxes';
import { LIMITS, PublicError } from './shared.mjs';

const invalid = () => { throw new PublicError('invalid-workbook'); };
const limit = () => { throw new PublicError('limit-exceeded', 413); };
const schema = () => { throw new PublicError('invalid-structure'); };
const decoder = new TextDecoder('utf-8', { fatal: true });
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = i & 1 ? (i >>> 1) ^ 0xedb88320 : i >>> 1;
  return i;
});
export function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

// Read only named XML members. Reject ZIP64, encryption, traversal, overlapping
// directory entries and unbounded advertised or actual inflation before XML parsing.
function archive(input) {
  const b = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (b.length > LIMITS.file) limit();
  if (b.length < 22) invalid();
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
    if (b.readUInt32LE(i) === 0x06054b50 && i + 22 + b.readUInt16LE(i + 20) === b.length) { end = i; break; }
  }
  if (end < 0 || b.readUInt32LE(end + 4) !== 0) invalid();
  const count = b.readUInt16LE(end + 10), start = b.readUInt32LE(end + 16), size = b.readUInt32LE(end + 12);
  if (count > LIMITS.entries) limit();
  if (count !== b.readUInt16LE(end + 8) || start + size !== end) invalid();
  const entries = new Map(), spans = [];
  let pos = start, total = 0;
  for (let n = 0; n < count; n++) {
    if (pos + 46 > end || b.readUInt32LE(pos) !== 0x02014b50) invalid();
    const flags = b.readUInt16LE(pos + 8), method = b.readUInt16LE(pos + 10), crc = b.readUInt32LE(pos + 16);
    const packed = b.readUInt32LE(pos + 20), plain = b.readUInt32LE(pos + 24);
    const names = b.readUInt16LE(pos + 28), extra = b.readUInt16LE(pos + 30), comment = b.readUInt16LE(pos + 32), offset = b.readUInt32LE(pos + 42);
    if (flags & 1 || ![0, 8].includes(method) || b.readUInt16LE(pos + 34) !== 0 || names < 1 || names > 240 || pos + 46 + names + extra + comment > end) invalid();
    total += plain;
    if (total > LIMITS.expanded) limit();
    const name = decoder.decode(b.subarray(pos + 46, pos + 46 + names));
    if (!/^[A-Za-z0-9_.\/[\]-]+$/.test(name) || name.startsWith('/') || name.split('/').includes('..') || entries.has(name)) invalid();
    if (offset + 30 > start || b.readUInt32LE(offset) !== 0x04034b50 || b.readUInt16LE(offset + 6) !== flags || b.readUInt16LE(offset + 8) !== method) invalid();
    const localNames = b.readUInt16LE(offset + 26), localExtra = b.readUInt16LE(offset + 28);
    const data = offset + 30 + localNames + localExtra;
    if (data + packed > start || decoder.decode(b.subarray(offset + 30, offset + 30 + localNames)) !== name) invalid();
    if (!(flags & 8) && (b.readUInt32LE(offset + 14) !== crc || b.readUInt32LE(offset + 18) !== packed || b.readUInt32LE(offset + 22) !== plain)) invalid();
    spans.push([offset, data + packed]);
    entries.set(name, { data, packed, plain, method, crc });
    pos += 46 + names + extra + comment;
  }
  if (pos !== end) invalid();
  spans.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < spans.length; i++) if (spans[i][0] < spans[i - 1][1]) invalid();
  return {
    has: name => entries.has(name),
    xml(name) {
      const e = entries.get(name);
      if (!e) invalid();
      const raw = b.subarray(e.data, e.data + e.packed);
      const bytes = e.method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: Math.max(1, e.plain) });
      if (bytes.length !== e.plain || crc32(bytes) !== e.crc) invalid();
      return decoder.decode(bytes);
    },
  };
}

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
const attr = (tag, name, uri = '') => Object.values(tag.attributes).find(a => a.local === name && a.uri === uri)?.value;

function parse(xml, namespace, root, handlers) {
  const p = new SaxesParser({ xmlns: true });
  const stack = [];
  p.on('doctype', invalid);
  p.on('error', invalid);
  p.on('opentag', tag => {
    if (stack.length >= 32) limit();
    if (stack.length === 0 && (tag.local !== root || tag.uri !== namespace)) invalid();
    stack.push(tag);
    handlers.open?.(tag, stack);
  });
  p.on('text', text => handlers.text?.(text, stack));
  p.on('cdata', text => handlers.text?.(text, stack));
  p.on('closetag', tag => { handlers.close?.(tag, stack); stack.pop(); });
  p.write(xml).close();
}
const is = (tag, name) => tag?.uri === MAIN && tag.local === name;

function sharedStrings(zip) {
  if (!zip.has('xl/sharedStrings.xml')) return [];
  const values = [];
  let current = '';
  parse(zip.xml('xl/sharedStrings.xml'), MAIN, 'sst', {
    open(tag) { if (is(tag, 'si')) current = ''; },
    text(text, stack) {
      if (is(stack.at(-1), 't') && stack.some(t => is(t, 'si')) && !stack.some(t => is(t, 'rPh'))) {
        current += text; if (current.length > LIMITS.cell) limit();
      }
    },
    close(tag) { if (is(tag, 'si')) { values.push(current); if (values.length > LIMITS.sharedStrings) limit(); } },
  });
  return values;
}

const columns = new Map([
  ['工序', 'process'], ['process', 'process'], ['检查项', 'item'], ['check item', 'item'],
  ['核对结果', 'result'], ['result', 'result'], ['备注', 'note'], ['note', 'note'],
]);
const results = new Map([
  ['合格', 'ok'], ['正常', 'ok'], ['通过', 'ok'], ['ok', 'ok'], ['pass', 'ok'],
  ['异常', 'abnormal'], ['不合格', 'abnormal'], ['失败', 'abnormal'], ['ng', 'abnormal'], ['fail', 'abnormal'],
  ['待核对', 'pending'], ['待检查', 'pending'], ['未检查', 'pending'], ['pending', 'pending'],
]);

function readSheet(xml, strings) {
  let rowNo = 0, cell, fields, headers, cells, previousProcess = '';
  const output = [];
  parse(xml, MAIN, 'worksheet', {
    open(tag, stack) {
      if (is(tag, 'row') && is(stack.at(-2), 'sheetData')) {
        const value = attr(tag, 'r') ?? String(rowNo + 1);
        if (!/^[1-9]\d*$/.test(value) || Number(value) <= rowNo) schema();
        rowNo = Number(value); if (rowNo > LIMITS.rows + 1) limit();
        cells = new Map();
      }
      if (is(tag, 'c') && is(stack.at(-2), 'row') && cells) {
        const ref = /^([A-Z]{1,3})([1-9]\d*)$/.exec(attr(tag, 'r') ?? '');
        if (!ref || Number(ref[2]) !== rowNo) schema();
        let col = 0;
        for (const letter of ref[1]) col = col * 26 + letter.charCodeAt(0) - 64;
        if (col > LIMITS.columns) limit();
        if (cells.has(col)) schema();
        cell = { col, type: attr(tag, 't') ?? 'n', text: '' };
      }
      if (cell && is(tag, 'f')) schema();
      if (is(tag, 'mergeCell')) schema();
    },
    text(text, stack) {
      if (cell && (is(stack.at(-1), 'v') || (cell.type === 'inlineStr' && is(stack.at(-1), 't') && !stack.some(t => is(t, 'rPh'))))) {
        cell.text += text; if (cell.text.length > LIMITS.cell) limit();
      }
    },
    close(tag) {
      if (is(tag, 'c') && cell) {
        let value = cell.text;
        if (cell.type === 's') {
          if (!/^\d+$/.test(value) || strings[Number(value)] === undefined) schema();
          value = strings[Number(value)];
        } else if (!['n', 'inlineStr', 'str'].includes(cell.type)) schema();
        cells.set(cell.col, value.trim()); cell = undefined;
      }
      if (is(tag, 'row') && cells) {
        if (!headers) {
          if (rowNo !== 1) schema();
          headers = new Map();
          for (const [col, value] of cells) {
            if (!value) continue;
            const key = columns.get(value.toLowerCase());
            if (!key || [...headers.values()].includes(key)) schema();
            headers.set(col, key);
          }
          if (!['process', 'item', 'result'].every(key => [...headers.values()].includes(key))) schema();
        } else if ([...cells.values()].some(Boolean)) {
          fields = { process: '', item: '', result: '', note: '' };
          for (const [col, value] of cells) {
            const key = headers.get(col);
            if (!key && value) schema();
            if (key) fields[key] = value;
          }
          const result = results.get(fields.result.toLowerCase());
          const process = fields.process || previousProcess;
          if (!process || !fields.item || !result) schema();
          previousProcess = process;
          output.push({ row: rowNo, process, item: fields.item, label: fields.result, result, note: fields.note });
          if (output.length > LIMITS.rows) limit();
        }
        cells = undefined;
      }
    },
  });
  if (!headers || !output.length) schema();
  return output;
}

export function parseWorkbook(bytes) {
  try {
    const zip = archive(bytes);
    let workbookType = false;
    parse(zip.xml('[Content_Types].xml'), TYPES, 'Types', { open(tag) {
      if (tag.uri === TYPES && tag.local === 'Override' && attr(tag, 'PartName') === '/xl/workbook.xml' && attr(tag, 'ContentType') === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml') workbookType = true;
    } });
    if (!workbookType) schema();
    let sheetId, sheetName;
    parse(zip.xml('xl/workbook.xml'), MAIN, 'workbook', { open(tag, stack) {
      if (!is(tag, 'sheet') || !is(stack.at(-2), 'sheets')) return;
      const name = attr(tag, 'name');
      if (!['工序核对', 'Work Steps'].includes(name)) return;
      if (sheetId !== undefined) schema();
      sheetId = attr(tag, 'id', REL); sheetName = name;
      if (!sheetId) schema();
    } });
    if (!sheetId) schema();
    let member;
    parse(zip.xml('xl/_rels/workbook.xml.rels'), PKG, 'Relationships', { open(tag) {
      if (tag.uri !== PKG || tag.local !== 'Relationship' || attr(tag, 'Id') !== sheetId) return;
      if (member || attr(tag, 'Type') !== `${REL}/worksheet` || attr(tag, 'TargetMode') === 'External') schema();
      const target = attr(tag, 'Target');
      if (!target) schema();
      member = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
      if (!/^xl\/worksheets\/[A-Za-z0-9_.-]+\.xml$/.test(member)) schema();
    } });
    if (!member) schema();
    return { sheet: sheetName, rows: readSheet(zip.xml(member), sharedStrings(zip)) };
  } catch (error) {
    if (error instanceof PublicError) throw error;
    if (error?.code === 'ERR_BUFFER_TOO_LARGE') limit();
    invalid();
  }
}
