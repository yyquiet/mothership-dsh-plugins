import test from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Chart, DataTable, Table, tableStatePatch, tableTSV, type LocalState } from '../src/data-cards'
import { updateTableState } from '../src/openui-view'
import { strFromU8, unzipSync } from 'fflate'
import { buildTableXlsx } from '../src/xlsx-export'

const local: LocalState = { disabled: false, values: {}, update() { assert.fail('render must not mutate card state') } }

test('table copy keeps column boundaries and neutralizes model formulas, including headers', () => {
  assert.equal(tableTSV(['=1', '价格', '备注'], [
    ['\u200b+SUM(A1)', -2.5, '甲\r\n乙\t丙'], ['"未闭合', '-1.5%', ' ＠危险'], ['001', null, '\t-1+2'],
  ]), "'=1\t价格\t备注\n'\u200b+SUM(A1)\t-2.5\t甲 乙 丙\n\"\"\"未闭合\"\t-1.5%\t' ＠危险\n001\t—\t' -1+2")
})

test('hiding the selected positive slice clears stale selection even after restoring the legend', () => {
  const values = updateTableState({ 'a/point': 0, 'a/table': true, 'a/page': 1 }, 'a/hiddenSlices', [0])
  const draw = (state: LocalState['values']) => renderToStaticMarkup(<Chart title="分布" kind="pie" path="a"
    labels={['甲','乙']} values={[10,0]} local={{ ...local, values: state }} />)
  const empty = draw(values)
  assert.match(empty, /当前筛选无可绘制的正值切片/)
  assert.match(empty, /disabled="" title="导出图表为 PNG 图片"/)
  assert.match(empty, /<tbody>.*>乙<.*>0<.*<\/tbody>/)
  assert.doesNotMatch(empty, /甲: 10/)
  const restored = draw(updateTableState(values, 'a/hiddenSlices', []))
  assert.match(restored, /class="bd-status-text">合计 10</)
  assert.match(restored, /<tbody>.*>甲<.*>乙<.*<\/tbody>/)
})
test('numeric ordering keeps adjacent long integers distinct and whitespace last in both directions', () => {
  const draw = (direction: string) => renderToStaticMarkup(<Table title="" columns={['项目', '值']} rows={[
    ['空白', ' \t　'], ['大', '9007199254740993'], ['小', '9007199254740992'], ['负', '-2'], ['零', 0], ['负大', '-10'],
  ]} path="a" local={{ ...local, position: 'sidebar', values: { 'a/sort': 1, 'a/direction': direction } }} />)
  assert.match(draw('asc'), /<tbody>.*>负大<.*>负<.*>零<.*>小<.*>大<.*>空白</s)
  assert.match(draw('desc'), /<tbody>.*>大<.*>小<.*>零<.*>负<.*>负大<.*>空白</s)
})

test('mixed decimal, exponent and percent spellings keep precision beyond the safe integer range', () => {
  const html = renderToStaticMarkup(<Table title="" columns={['值']} rows={[
    ['100000000000000002.0'], ['100000000000000001'], ['1.000000000000000015e17'],
    ['10000000000000000100%'], ['-0.001'], ['1e9007199254740993'], ['2e9007199254740992'],
  ]} path="a" local={{ ...local, position:'sidebar', values: { 'a/sort': 0 } }} />)
  assert.match(html, /<tbody>.*>2e9007199254740992<.*>1e9007199254740993</s)
  assert.match(html, /<tbody>.*>-0\.001<.*>100000000000000001<.*>10000000000000000100%<.*>1\.000000000000000015e17<.*>100000000000000002\.0</s)
})
test('XLSX protects carriage returns from XML line ending normalization', () => {
  const book = buildTableXlsx(['备注'], [['甲\r乙\r\n丙\n丁'], ['甲\r乙']])
  const sheet = strFromU8(unzipSync(book)['xl/worksheets/sheet1.xml'])
  assert.match(sheet, /<t xml:space="preserve">甲&#13;乙&#13;\n丙\n丁<\/t>/)
  assert.match(sheet, /<t xml:space="preserve">甲&#13;乙<\/t>/)
})

test('XLSX distinguishes XML-forbidden characters from literal OOXML escapes', () => {
  const book = buildTableXlsx(['列\u0000名'], [
    ['甲\u0001\b\u000b\f\u000e\u001f\ufffe\uffff乙'], ['_x0001_\u0001_x005F_x000a_'], ['_x0041\u000b\t&𠮷'],
  ])
  const sheet = strFromU8(unzipSync(book)['xl/worksheets/sheet1.xml'])
  assert.match(sheet, /<t>列_x0000_名<\/t>/)
  assert.match(sheet, /<t>甲_x0001__x0008__x000B__x000C__x000E__x001F__xFFFE__xFFFF_乙<\/t>/)
  assert.match(sheet, /<t>_x005F_x0001__x0001__x005F_x005F_x005F_x000a_<\/t>/)
  assert.match(sheet, /<t>_x005F_x0041_x000B_\t&amp;𠮷<\/t>/)
  for (const invalid of ['\ud800', '\udfff']) assert.throws(() => buildTableXlsx(['列'], [[invalid]]), /Unicode/)
})

test('descending numeric sort preserves tied source order and keeps missing values last', () => {
  const html = renderToStaticMarkup(<Table title="" columns={['项目', '净值']} rows={[
    ['缺失', null], ['甲', '2'], ['乙', 2], ['丙', '10'], ['丁', '-1.5'], ['戊', '1,000'],
  ]} path="a" local={{ ...local, position: 'sidebar', values: { 'a/sort': 1, 'a/direction': 'desc' } }} />)
  assert.match(html, /aria-sort="descending"/)
  assert.match(html, /<tbody>.*戊.*丙.*甲.*乙.*丁.*缺失.*<\/tbody>/)
})

test('expanding a later page retains its first visible record, including a partial final page', () => {
  const rows = Array.from({ length: 23 }, (_, i) => [`Record-${i}`])
  for (const position of ['inline', 'sidebar', 'fullscreen'] as const) {
    const html = renderToStaticMarkup(<Table title="明细" path="a" columns={['编号']} rows={rows}
      local={{ ...local, position, values: { 'a/page': 4 } }} />)
    assert.match(html, /Record-20.*Record-22/)
    assert.doesNotMatch(html, /Record-0</)
  }
})

test('compact records label every visible field once without duplicating rows, even when the second text field starts on the next page', () => {
  const rows = Array.from({ length: 6 }, (_, i) => [`工单-${i}`, i === 5 ? '待办' : null, i])
  const draw = (page: number) => renderToStaticMarkup(<DataTable title="工单" path="jobs" columns={['编号', '状态', '数量']}
    rows={rows} state={{ 'jobs/page': page }} setState={() => assert.fail('render must not mutate card state')} />)
  const first = draw(0)
  assert.equal(first.match(/工单-0/g)?.length, 1)
  assert.doesNotMatch(first, /工单-5/)
  assert.match(first, /<tbody.*aria-hidden="true"[^>]*>编号<\/span>工单-0.*>状态<\/span>—.*>数量<\/span>0/)
  const last = draw(1)
  assert.match(last, /<tbody.*>编号<\/span>工单-5.*>状态<\/span>待办.*>数量<\/span>5/)
  assert.doesNotMatch(last, /工单-0/)
})

test('compact policy distinguishes numeric comparisons from records and accepts explicit overrides', () => {
  const draw = (row: (string | null)[], compactLayout?: 'list' | 'table') => renderToStaticMarkup(
    <Table path="jobs" title="工单" columns={['编号', '状态', '进度', '数量']} rows={[row]} compactLayout={compactLayout} local={local} />)
  const comparison = ['单号甲', '正常', '30%', '1,500']
  const record = ['单号甲', '正常', '30%', null]
  assert.doesNotMatch(draw(comparison), /bd-field-name/)
  assert.doesNotMatch(draw(['单号甲', null, '', '1,500']), /bd-field-name/)
  assert.match(draw(record), /<tbody.*>状态<\/span>正常/)
  assert.doesNotMatch(draw(record, 'table'), /bd-field-name/)
  assert.match(draw(comparison, 'list'), /<tbody.*>进度<\/span>30%.*>数量<\/span>1,500/)
})

test('sorting a record list resets only its own page, including when another table is on a later page', () => {
  const state = { 'other/page': 1, 'jobs/page': 1, ...tableStatePatch('jobs/sortChoice', [1, 'desc']) }
  const rows = Array.from({ length: 6 }, (_, i) => [`工单-${i}`, `组-${i}`])
  const draw = (path: string) => renderToStaticMarkup(<DataTable path={path} columns={['编号', '分组']} rows={rows}
    state={state} setState={() => assert.fail('render must not mutate card state')} disabled />)
  const jobs = draw('jobs')
  assert.match(jobs, /aria-sort="descending".*<tbody.*工单-5.*工单-4/)
  assert.doesNotMatch(jobs, /工单-0|<button(?![^>]*disabled)/)
  const other = draw('other')
  assert.match(other, /工单-5/)
  assert.doesNotMatch(other, /工单-4|aria-sort="descending"/)
})

test('signed subnormal values keep distinct plot positions, labels and selected data after expansion', () => {
  const state: LocalState = { ...local, position: 'fullscreen', values: { 'a/point': 1, 'a/table': true } }
  for (const line of [false, true]) {
    const html = renderToStaticMarkup(<Chart title="微量" labels={['甲', '乙', '丙']} values={[-Number.MIN_VALUE, 0, Number.MIN_VALUE]} line={line} path="a" local={state} />)
    assert.doesNotMatch(html, /NaN|Infinity/)
    assert.match(html, /aria-label="甲: -5e-324"/)
    assert.match(html, /role="status"[^>]*>乙: 0</)
    assert.match(html, /<tbody>.*-5e-324.*>0<.*>5e-324</)
    if (line) {
      const heights = [...html.matchAll(/<circle[^>]+cy="([^"]+)"/g)].map(match => Number(match[1]))
      assert.ok(heights[0] > heights[1] && heights[1] > heights[2])
    }
  }
})
