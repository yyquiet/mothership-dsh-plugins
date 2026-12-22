import test from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Chart, Table, tableTSV, type LocalState } from '../src/data-cards'
import { updateTableState } from '../src/openui-view'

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
