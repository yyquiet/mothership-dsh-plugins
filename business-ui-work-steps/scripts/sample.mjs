import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { crc32 } from '../src/parser.mjs';
import { LIMITS, candidate, basename } from '../src/shared.mjs';

export function zipParts(parts) {
  const files = [], directory = [];
  let offset = 0;
  for (const [name, content] of Object.entries(parts)) {
    const names = Buffer.from(name), bytes = Buffer.from(content), packed = deflateRawSync(bytes), crc = crc32(bytes);
    const local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(bytes.length, 22); local.writeUInt16LE(names.length, 26);
    central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(bytes.length, 24); central.writeUInt16LE(names.length, 28); central.writeUInt32LE(offset, 42);
    files.push(local, names, packed); directory.push(central, names);
    offset += local.length + names.length + packed.length;
  }
  const dir = Buffer.concat(directory), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(directory.length / 2, 8); end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, dir, end]);
}
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
export function sampleParts(count = 125, { bad = false } = {}) {
  const rows = [bad ? ['内容', '检查项', '核对结果', '备注'] : ['工序', '检查项', '核对结果', '备注']];
  for (let i = 0; i < count; i++) {
    const result = i % 7 === 0 ? '异常' : i % 11 === 0 ? '待核对' : '合格';
    rows.push([`装配工序 ${Math.floor(i / 10) + 1}`, `检查项 ${i + 1}`, result, result === '异常' ? '尺寸偏差，需复核' : result === '待核对' ? '等待检验' : '']);
  }
  const sheet = rows.map((row, i) => `<row r="${i + 1}">${row.map((cell, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="inlineStr"><is><t>${esc(cell)}</t></is></c>`).join('')}</row>`).join('');
  return {
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets><sheet name="工序核对" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${NS}"><sheetFormatPr defaultRowHeight="15"/><sheetData>${sheet}</sheetData></worksheet>`,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [file = 'work-steps-demo.xlsx', countString = '125', mode] = process.argv.slice(2);
  const count = Number(countString);
  if (!candidate(basename(file)) || !Number.isSafeInteger(count) || count < 1 || count > LIMITS.rows || (mode !== undefined && mode !== '--bad')) throw new Error('Usage: npm run sample -- <work-steps*.xlsx> [1-20000 rows] [--bad]');
  await writeFile(file, zipParts(sampleParts(count, { bad: mode === '--bad' })), { flag: 'wx' });
  console.log(`Created ${file} (${count} data rows)`);
}
