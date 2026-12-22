import { unzipSync, zipSync } from 'fflate';

const worksheet = /^xl\/worksheets\/[^/]+\.xml$/i;
const maxExpandedBytes = 32 * 1024 * 1024;
const maxParts = 2048;

// rc.5's ExcelJS adapter multiplies an absent defaultRowHeight by 96/72.
// FortuneSheet treats the resulting NaN as a specified height, hiding every row.
// Insert only ASCII metadata; never decode/re-encode cells or overwrite an explicit height.
function withRowHeight(xml: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  // One character per byte keeps offsets valid even with non-ASCII sheet metadata.
  const header = new TextDecoder('latin1').decode(xml.subarray(0, 64 * 1024));
  const tag = /<(sheetFormatPr|cols|sheetData)(?=[\s/>])/.exec(header);
  if (!tag) return xml;
  const before = header.slice(0, tag.index);
  if (!/<worksheet[\s>]/.test(before) || before.includes('<!')) return xml;
  let at = tag.index;
  let addition = '<sheetFormatPr defaultRowHeight="15"/>';
  if (tag[1] === 'sheetFormatPr') {
    at += tag[0].length;
    const end = header.indexOf('>', at);
    if (end < 0 || /\sdefaultRowHeight\s*=/.test(header.slice(at, end))) return xml;
    addition = ' defaultRowHeight="15"';
  }
  const result = new Uint8Array(xml.length + addition.length);
  result.set(xml.subarray(0, at));
  result.set(new TextEncoder().encode(addition), at);
  result.set(xml.subarray(at), at + addition.length);
  return result;
}

/** Return only a repaired preview copy. The original remains the native reader's fallback. */
export function spreadsheetPreviewCopy(bytes: Uint8Array): Uint8Array | null {
  const names = new Set<string>();
  let expanded = 0;
  const sheets = unzipSync(bytes, { filter(part) {
    const key = part.name.toLowerCase();
    expanded += Math.max(part.originalSize, part.size);
    if (names.size >= maxParts || names.has(key) || !Number.isSafeInteger(expanded) || expanded > maxExpandedBytes) {
      throw new Error('Ambiguous or oversized XLSX');
    }
    names.add(key);
    return worksheet.test(part.name);
  } });
  let changed = false;
  for (const [name, xml] of Object.entries(sheets)) {
    const next = withRowHeight(xml);
    if (next !== xml) { sheets[name] = next; changed = true; }
  }
  if (!changed || !names.has('xl/workbook.xml') || !names.has('[content_types].xml')) return null;
  // Only unpack other parts for workbooks that actually need the compatibility fix.
  const rest = unzipSync(bytes, { filter: part => !worksheet.test(part.name) });
  return zipSync(Object.assign(rest, sheets), { level: 1 });
}
