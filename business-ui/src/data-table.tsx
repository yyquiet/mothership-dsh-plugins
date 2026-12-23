import { Button } from './basic'
import * as React from 'react'
import { Copy } from './copy'
import type { Data, DataTableProps, JSONValue } from './contract'
import { downloadTableXlsx } from './xlsx-export'
import { DownloadIcon, inline, type CardProps } from './data-card-common'

type TableProps = CardProps & Pick<DataTableProps, 'columns' | 'rows' | 'compactLayout'> & { columnIds?: number[] }

const display = (value: JSONValue) => value === null ? '—' : typeof value === 'boolean' ? (value ? '是' : '否') : String(value)
const collator = new Intl.Collator(undefined, { numeric: true })

// Markdown cells are strings. Keep their displayed spelling (including leading
// zeroes), but compare grouped amounts and percentages by numeric value.
function numericText(value: JSONValue) {
  if (typeof value === 'number') return String(value)
  if (typeof value !== 'string') return
  const text = value.trim()
  if (/^[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?%?$/i.test(text)) return text
}

// Compare normalized decimal digits rather than rounding long IDs through Number.
// Keep the exponent separate: even very large powers need no zero padding.
function decimal(text: string) {
  const [mantissa, exponent] = text.replace(/[,%]/g, '').split(/e/i)
  const [whole, fraction = ''] = mantissa.replace(/^[+-]/, '').split('.')
  const digits = (whole + fraction).replace(/^0+/, '')
  if (!digits) return { sign: 0, scale: 0n, digits: '' }
  let end = digits.length
  while (digits[end - 1] === '0') end--
  return { sign: text.startsWith('-') ? -1 : 1, digits: digits.slice(0, end),
    scale: BigInt(digits.length - fraction.length - (text.endsWith('%') ? 2 : 0)) + BigInt(exponent ?? 0) }
}

function emptyCell(value: JSONValue) {
  return value === null || (typeof value === 'string' && !value.trim())
}

function tsvCell(value: JSONValue) {
  let text = display(value).replace(/[\t\r\n]+/g, ' ')
  // Pasted model text must not create extra cells or spreadsheet formulas.
  if (typeof value === 'string' && /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]/u.test(text) && !/^-\d+(?:\.\d+)?%?$/.test(text)) text = "'" + text
  return text.includes('"') ? '"' + text.replaceAll('"', '""') + '"' : text
}

export function tableTSV(columns: string[], rows: JSONValue[][]) {
  const rowText = (row: JSONValue[]) => row.map(tsvCell).join('\t')
  return [rowText(columns), ...rows.map(rowText)].join('\n')
}

// Classify the entire result, never just the visible (possibly sorted) page.
type ColumnKind = 'number' | 'text' | 'other'
function columnKind(rows: JSONValue[][], index: number): ColumnKind {
  let numeric = false, other = false
  for (const row of rows) {
    const value = row[index]
    if (emptyCell(value)) continue
    if (numericText(value) !== undefined) numeric = true
    else if (typeof value === 'string') return 'text'
    else other = true
  }
  return numeric && !other ? 'number' : 'other'
}

function recordLayout(kinds: ColumnKind[]) {
  let text = 0, numbers = 0
  for (const kind of kinds) {
    if (kind === 'number' && ++numbers >= 2) return false
    if (kind === 'text') text++
  }
  return text >= 2
}

// A page anchor is always in preview units. Expanding shows the larger page
// containing the same row; returning without navigating restores the preview.
const previewSize = 5
export function Grid({ title, columns, rows, path, local, columnIds, compactLayout = 'auto' }: TableProps) {
  const storedSort = local.values[`${path}/sort`]
  const sort = columnIds && typeof storedSort === 'number' ? columnIds.indexOf(storedSort) : storedSort
  const descending = local.values[`${path}/direction`] === 'desc'
  const column = typeof sort === 'number' && Number.isInteger(sort) && sort >= 0 && sort < columns.length ? sort : -1
  const [actionStatus, setActionStatus] = React.useState('')
  React.useEffect(() => {
    if (!actionStatus || actionStatus === '复制中…') return
    const timer = setTimeout(() => setActionStatus(''), 2200)
    return () => clearTimeout(timer)
  }, [actionStatus])
  const kinds = React.useMemo(() => columns.map((_, i) => columnKind(rows, i)), [columns, rows])
  const records = compactLayout === 'list' || (compactLayout === 'auto' && recordLayout(kinds))
  const sorted = React.useMemo(() => {
    if (column < 0) return rows
    const numbers = new Map<JSONValue, ReturnType<typeof decimal>>()
    if (kinds[column] === 'number') for (const row of rows) {
      const value = row[column]
      if (!emptyCell(value) && !numbers.has(value)) numbers.set(value, decimal(String(value).trim()))
    }
    return [...rows].sort((a, b) => {
      const av = a[column], bv = b[column]
      const emptyA = emptyCell(av), emptyB = emptyCell(bv)
      if (emptyA || emptyB) return Number(emptyA) - Number(emptyB)
      const left = descending ? bv : av, right = descending ? av : bv
      if (kinds[column] !== 'number') return collator.compare(display(left), display(right))
      const x = numbers.get(left)!, y = numbers.get(right)!
      if (x.sign !== y.sign) return x.sign - y.sign
      if (x.scale !== y.scale) return x.sign * (x.scale < y.scale ? -1 : 1)
      return x.digits === y.digits ? 0 : x.sign * (x.digits < y.digits ? -1 : 1)
    })
  }, [rows, column, kinds, descending])
  const pagesPerView = inline(local) ? 1 : 3
  const size = pagesPerView * previewSize, lastPage = Math.ceil(rows.length / size) - 1
  const requested = local.values[`${path}/page`]
  const page = typeof requested === 'number' && Number.isInteger(requested) ? Math.min(lastPage, Math.max(0, Math.floor(requested / pagesPerView))) : 0
  const scroll = React.useRef<HTMLDivElement>(null)
  function turn(to: number) {
    if (scroll.current) scroll.current.scrollTop = 0
    local.update(`${path}/page`, to * pagesPerView)
  }
  function exportExcel() {
    try {
      downloadTableXlsx(columns, sorted, title || '数据表')
      setActionStatus('已导出 Excel')
    } catch {
      setActionStatus('导出失败')
    }
  }
  if (!rows.length) return <span className="bd-empty">暂无数据</span>
  return <>
    <div ref={scroll} className="bd-table-scroll" role="region" tabIndex={0} aria-label={`${title || '表格'}（可滚动）`}
      style={inline(local) ? { maxHeight: 'min(48vh, 340px)' } : undefined}>
      {/* Keep table navigation on browsers that infer accessibility roles from CSS display. */}
      <table className={records ? 'bd-records' : undefined} role={records ? 'table' : undefined} aria-label={title || '数据表'}>
        <thead role={records ? 'rowgroup' : undefined}><tr role={records ? 'row' : undefined}>{columns.map((label, i) =>
          <th key={i} scope="col" role={records ? 'columnheader' : undefined} className={kinds[i] === 'number' ? 'is-num' : undefined}
            aria-sort={column === i ? descending ? 'descending' : 'ascending' : 'none'}>
            <Button type="button" disabled={local.disabled} onClick={() => {
              if (scroll.current) scroll.current.scrollTop = 0
              local.update(`${path}/sortChoice`, [columnIds?.[i] ?? i, i === column && !descending ? 'desc' : 'asc'])
            }}><span>{label || `列 ${i + 1}`}</span><span className="bd-sort-mark" aria-hidden="true">{i === column ? descending ? '↓' : '↑' : '↕'}</span></Button>
          </th>)}</tr></thead>
        <tbody role={records ? 'rowgroup' : undefined}>{sorted.slice(page * size, (page + 1) * size).map((row, i) =>
          <tr key={i} role={records ? 'row' : undefined}>{row.map((value, j) =>
            <td key={j} role={records ? 'cell' : undefined} className={value === null ? 'is-null' : kinds[j] === 'number' ? 'is-num' : undefined}>
              {records && <span aria-hidden="true" className="bd-field-name">{columns[j] || `列 ${j + 1}`}</span>}{display(value)}
            </td>)}</tr>)}</tbody>
      </table>
    </div>
    <div className="bd-tools bd-table-bar">
      {lastPage > 0 ? <div className="bd-tools">
        <Button type="button" className="bd-ctrl" disabled={local.disabled || !page} onClick={() => turn(page - 1)}>上一页</Button>
        <span role="status">第 {page + 1} / {lastPage + 1} 页，共 {rows.length} 行</span>
        <Button type="button" className="bd-ctrl" disabled={local.disabled || page === lastPage} onClick={() => turn(page + 1)}>下一页</Button>
      </div> : <span>共 {rows.length} 行</span>}
      <div className="bd-tools bd-actions-right">
        {actionStatus && <span className="bd-feedback" role="status">{actionStatus}</span>}
        <Button type="button" className="bd-ctrl" disabled={local.disabled} title="按当前排序导出为 Excel (.xlsx)" onClick={exportExcel}>
          <DownloadIcon /><span>导出 Excel</span>
        </Button>
        <Copy label="复制表格" buttonText="复制表格" className="bd-ctrl" title="按当前排序复制全部行（TSV）" disabled={local.disabled}
          text={() => tableTSV(columns, sorted)} success="已复制全部行" failure="请手动选择表格复制" onStatus={setActionStatus} />
      </div>
    </div>
  </>
}

export function Table(props: TableProps) {
  return <section className={`bui-data${props.title ? ' bui-data-framed' : ''}`} aria-label={props.title || '表格'}>
    {props.title && <header className="bd-head"><h3>{props.title}</h3></header>}
    <Grid {...props} />
  </section>
}

export function tableStatePatch(key: string, value: JSONValue): Data {
  if (!key.endsWith('/sortChoice') || !Array.isArray(value)) return { [key]: value }
  const path = key.slice(0, -'/sortChoice'.length)
  return { [`${path}/sort`]: value[0], [`${path}/direction`]: value[1], [`${path}/page`]: 0 }
}

export function DataTable({ title = '', columns, rows, compactLayout, state, setState, position, path, disabled = false }: DataTableProps) {
  return <Table title={title} path={path} columns={columns} rows={rows} compactLayout={compactLayout} local={{
    position, disabled, values: state,
    update: (key, value) => setState(tableStatePatch(key, value)),
  }} />
}
