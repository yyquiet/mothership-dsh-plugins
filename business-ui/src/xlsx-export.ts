import type { JSONValue } from './contract'

const MAX_ROWS = 100_000
const MAX_COLS = 16_384
const MAX_CELL_LEN = 32_767

const encoder = new TextEncoder()

const crcTable = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[i] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function columnName(index: number): string {
  let n = index + 1
  let name = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    name = String.fromCharCode(65 + rem) + name
    n = Math.floor((n - 1) / 26)
  }
  return name
}

function escapeXmlCell(raw: string): string {
  // Protect literal OOXML escapes first, including prefixes completed by the
  // leading underscore of an encoded control character. Never re-escape output.
  return raw
    .replace(/_(?=x[0-9a-f]{4}[_\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff])/gi, '_x005F_')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, char => {
      // Unicode mode matches only unpaired surrogates, which TextEncoder would silently replace.
      const code = char.charCodeAt(0)
      if (code >= 0xd800 && code <= 0xdfff) throw new Error('单元格包含无效的 Unicode 字符')
      return `_x${code.toString(16).toUpperCase().padStart(4, '0')}_`
    })
    .replace(/&/g, '&amp;')
    .replace(/\r/g, '&#13;') // Literal CR and CRLF are normalized to LF by XML parsers.
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function cellText(value: JSONValue): string {
  if (value === null) return ''
  if (typeof value === 'boolean') return value ? '是' : '否'
  return String(value)
}

function buildWorksheetXml(columns: string[], rows: JSONValue[][]): string {
  const allRows: string[][] = [columns, ...rows.map(row => row.map(cellText))]
  if (!allRows.length || allRows.length > MAX_ROWS || allRows.some(r => r.length > MAX_COLS || r.some(c => c.length > MAX_CELL_LEN))) {
    throw new Error('表格超出 Excel 限制')
  }
  const body = allRows.map((row, r) => {
    const rowNum = r + 1
    const cells = row.map((text, c) => {
      if (!text) return ''
      const ref = `${columnName(c)}${rowNum}`
      const escaped = escapeXmlCell(text)
      const preserve = /^\s|\s$|[\r\n]/.test(text) ? ' xml:space="preserve"' : ''
      // Always store as literal inline strings (t="inlineStr"): preserves leading zeroes and prevents formula evaluation.
      return `<c r="${ref}" t="inlineStr"><is><t${preserve}>${escaped}</t></is></c>`
    }).filter(Boolean).join('')
    return `<row r="${rowNum}">${cells}</row>`
  }).join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetFormatPr defaultRowHeight="15"/><sheetData>${body}</sheetData></worksheet>`
}

function zipStore(entries: { name: string; data: Uint8Array }[]): Uint8Array {
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name)
    const crc = crc32(entry.data)
    const size = entry.data.length

    const local = new Uint8Array(30 + nameBytes.length + size)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, 0x0800, true) // UTF-8 filename flag
    lv.setUint16(8, 0, true)      // STORE (no compression)
    lv.setUint16(10, 0, true)
    lv.setUint16(12, 0x21, true)  // 1980-01-01
    lv.setUint32(14, crc, true)
    lv.setUint32(18, size, true)
    lv.setUint32(22, size, true)
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true)
    local.set(nameBytes, 30)
    local.set(entry.data, 30 + nameBytes.length)
    locals.push(local)

    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0x0800, true)
    cv.setUint16(10, 0, true)
    cv.setUint16(12, 0, true)
    cv.setUint16(14, 0x21, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, size, true)
    cv.setUint32(24, size, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint16(30, 0, true)
    cv.setUint16(32, 0, true)
    cv.setUint16(34, 0, true)
    cv.setUint16(36, 0, true)
    cv.setUint32(38, 0, true)
    cv.setUint32(42, offset, true)
    central.set(nameBytes, 46)
    centrals.push(central)

    offset += local.length
  }

  const centralSize = centrals.reduce((sum, c) => sum + c.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(4, 0, true)
  ev.setUint16(6, 0, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)
  ev.setUint16(20, 0, true)

  const total = offset + centralSize + eocd.length
  const out = new Uint8Array(total)
  let pos = 0
  for (const part of [...locals, ...centrals, eocd]) {
    out.set(part, pos)
    pos += part.length
  }
  return out
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="xml" ContentType="application/xml"/>` +
  `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
  `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
  `</Types>`

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
  `</Relationships>`

const WORKBOOK = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
  `<sheets><sheet name="Table" sheetId="1" r:id="rId1"/></sheets>` +
  `</workbook>`

const WORKBOOK_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
  `</Relationships>`

/** Build a self-contained, formula-safe .xlsx workbook in memory without external dependencies. */
export function buildTableXlsx(columns: string[], rows: JSONValue[][]): Uint8Array {
  const sheet = buildWorksheetXml(columns, rows)
  return zipStore([
    { name: '[Content_Types].xml', data: encoder.encode(CONTENT_TYPES) },
    { name: '_rels/.rels', data: encoder.encode(ROOT_RELS) },
    { name: 'xl/workbook.xml', data: encoder.encode(WORKBOOK) },
    { name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(WORKBOOK_RELS) },
    { name: 'xl/worksheets/sheet1.xml', data: encoder.encode(sheet) },
  ])
}

export function safeFilename(title: string, fallback: string, ext: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(0, 64)
  return `${cleaned || fallback}.${ext}`
}

export function downloadTableXlsx(columns: string[], rows: JSONValue[][], title: string): void {
  const bytes = buildTableXlsx(columns, rows)
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const href = URL.createObjectURL(new Blob([copy], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }))
  try {
    const link = document.createElement('a')
    link.href = href
    link.download = safeFilename(title, '数据表', 'xlsx')
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(href), 30_000)
  }
}
