import { controls } from '../src/controls'
import test from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildTableXlsx, safeFilename } from '../src/xlsx-export'
import { parseModelOpenUI, isModelTree } from '../src/openui-model'
import { ModelOpenUI } from '../src/openui-view'
import { FileCard, fileCategory } from '../src/file-card'
import { ImageCard } from '../src/image-card'
import { LONG_WAIT_MS, ReplyStatus, SLOW_WAIT_MS, statusMessage, waitStageFor } from '../src/reply-status'

const inert = () => { throw Error('render must not mutate state') }

test('buildTableXlsx builds a valid formula-safe OOXML workbook preserving leading zeroes and escaping', () => {
  const bytes = buildTableXlsx(['编号', '公式文本', '说明'], [
    ['0012', '=SUM(A1:A2)', '_x0041_ <tag> & "quote"'],
    [true, false, null],
  ])
  // Standard ZIP local file header + EOCD signature
  assert.equal(bytes[0], 0x50)
  assert.equal(bytes[1], 0x4b)
  assert.equal(bytes[2], 0x03)
  assert.equal(bytes[3], 0x04)
  const text = new TextDecoder().decode(bytes)
  assert.match(text, /\[Content_Types\]\.xml/)
  assert.match(text, /xl\/worksheets\/sheet1\.xml/)
  // All cells use inlineStr (never formula <f>)
  assert.doesNotMatch(text, /<f>/)
  assert.match(text, /<c r="A2" t="inlineStr"><is><t>0012<\/t><\/is><\/c>/)
  assert.match(text, /<c r="B2" t="inlineStr"><is><t>=SUM\(A1:A2\)<\/t><\/is><\/c>/)
  assert.match(text, /_x005F_x0041_ &lt;tag&gt; &amp; &quot;quote&quot;/)
  assert.match(text, /<c r="A3" t="inlineStr"><is><t>是<\/t><\/is><\/c>/)
  assert.match(text, /<c r="B3" t="inlineStr"><is><t>否<\/t><\/is><\/c>/)
  assert.equal(safeFilename('2026/Q1: 报表*?', '数据表', 'xlsx'), '2026_Q1_ 报表_.xlsx')
  assert.equal(safeFilename('   ', '数据表', 'xlsx'), '数据表.xlsx')
})

test('extended OpenUI chart primitives parse, validate and render with legend and PNG export controls', () => {
  const program = `root = Card("多维分析", [a, c, p, d, s, m])
a = AreaChart("趋势面积", ["1月", "2月", "3月"], [12, 18, 15])
c = ColumnChart("月度净额", ["1月", "2月"], [20, -5])
p = PieChart("来源占比", ["自然", "投放"], [70, 30])
d = DonutChart("状态环图", ["正常", "告警"], [92, 8])
s = StackedBarChart("区域堆叠", ["Q1", "Q2"], ["华东", "华南"], [[10, 14], [6, 9]])
m = MultiLineChart("同比趋势", ["Q1", "Q2"], ["2025", "2026"], [[100, 112], [118, 134]])`
  const parsed = parseModelOpenUI(program)
  if (!parsed.ok) assert.fail(parsed.reason)
  assert.equal(isModelTree(parsed.root), true)
  const html = renderToStaticMarkup(<ModelOpenUI controls={controls} reference={{ root: parsed.root, streaming: false }} state={{}} setState={inert} />)
  assert.match(html, /data-chart-kind="area"/)
  assert.match(html, /data-chart-kind="column"/)
  assert.match(html, /data-chart-kind="pie"/)
  assert.match(html, /data-chart-kind="donut"/)
  assert.match(html, /data-chart-kind="stacked-bar"/)
  assert.match(html, /data-chart-kind="multi-line"/)
  assert.match(html, /导出图片/)
  assert.match(html, /图例筛选/)
  assert.match(html, /aria-pressed="true"/)
  // Reject malformed pie (negative or duplicate labels) and mismatched multi-series rows
  for (const bad of [
    'root = PieChart("坏饼图", ["A", "B"], [10, -1])',
    'root = DonutChart("重复标签", ["A", "A"], [10, 20])',
    'root = StackedBarChart("行不匹配", ["Q1", "Q2"], ["甲", "乙"], [[1, 2]])',
    'root = MultiLineChart("列不匹配", ["Q1", "Q2"], ["甲"], [[1]])',
    'root = StackedBarChart("空系列", ["Q1"], [], [])',
  ]) assert.equal(parseModelOpenUI(bad).ok, false, bad)
})

test('FileCard classifies all 9 file categories and displays basename with relative path', () => {
  const cases: [string, string][] = [
    ['outputs/report.xlsx', 'tabular'],
    ['docs/spec.pdf', 'doc'],
    ['deck/review.pptx', 'slide'],
    ['assets/photo.webp', 'image'],
    ['media/clip.mp3', 'audio'],
    ['media/demo.mp4', 'video'],
    ['dist/bundle.zip', 'archive'],
    ['src/app.tsx', 'code'],
    ['README', 'generic'],
  ]
  for (const [path, expected] of cases) assert.equal(fileCategory(path), expected, path)
  const html = renderToStaticMarkup(<FileCard path="outputs/q1/工步清单.xlsx" openFile={() => {}} />)
  assert.match(html, /data-business-card="file"/)
  assert.match(html, /data-file-kind="tabular"/)
  assert.match(html, /bui-file-name">工步清单\.xlsx<\/bdi>/)
  assert.match(html, /bui-file-path">outputs\/q1\/工步清单\.xlsx<\/bdi>/)
  assert.match(html, /打开文件/)
  const imgHtml = renderToStaticMarkup(<FileCard path="preview.png" openFile={() => {}} />)
  assert.match(imgHtml, /data-business-card="image-file"/)
  assert.match(imgHtml, /预览图片/)
  assert.doesNotMatch(imgHtml, /bui-file-path/)
})

test('ImageCard selects balanced column counts (4 images -> 2x2) and renders loading skeletons', () => {
  const load = async () => ''
  const four = renderToStaticMarkup(<ImageCard attachments={[1, 2, 3, 4]} load={load} />)
  assert.match(four, /data-cols="2"/)
  assert.match(four, /bui-img-loading/)
  const three = renderToStaticMarkup(<ImageCard attachments={[1, 2, 3]} load={load} />)
  assert.match(three, /data-cols="3"/)
  const single = renderToStaticMarkup(<ImageCard attachments={[1]} load={load} />)
  assert.match(single, /data-cols="1"/)
})

test('ReplyStatus stages wait messaging at 15s and 60s without prematurely prompting stop/retry', () => {
  assert.equal(waitStageFor(0), 'normal')
  assert.equal(waitStageFor(SLOW_WAIT_MS - 1), 'normal')
  assert.equal(waitStageFor(SLOW_WAIT_MS), 'slow')
  assert.equal(waitStageFor(LONG_WAIT_MS), 'long')
  assert.equal(statusMessage({ waiting: true, stage: 'long' }), '请在输入区处理请求')
  assert.equal(statusMessage({ waiting: false, stage: 'normal' }), '正在回复…')
  assert.equal(statusMessage({ waiting: false, stage: 'slow' }), '响应较慢，仍在处理中…')
  assert.equal(statusMessage({ waiting: false, stage: 'long' }), '已等待较长时间，仍在处理中…')
  const html = renderToStaticMarkup(<ReplyStatus waiting={false} />)
  assert.match(html, /bui-typing-dots/)
  assert.match(html, /正在回复…/)
})
