import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { downloadChartPng, selectMarker } from './charts.mjs';

// Read the horizontal extent of each colored stripe in the downloaded PNG.
// Neutral labels, tracks and axis lines are not part of the data marks.
async function coloredBars(figure, name) {
  const png = await downloadChartPng(figure, name);
  return figure.page().evaluate(async data => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], {type:'image/png'}));
    const {width, height} = image;
    const ctx = new OffscreenCanvas(width, height).getContext('2d');
    ctx.drawImage(image, 0, 0);
    image.close();
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const bars = [];
    let previous = -2;
    for (let y = 0; y < height; y++) {
      let left = width, right = -1;
      for (let x = 0; x < width; x++) {
        const i = 4 * (y * width + x);
        if (Math.abs(pixels[i] - pixels[i + 2]) > 45) {
          left = Math.min(left, x);
          right = x;
        }
      }
      if (right < 0) continue;
      if (y !== previous + 1) bars.push({left, right});
      previous = y;
    }
    return bars;
  }, png);
}

export async function checkChartEdges(browser) {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  try {
    const url = 'https://charts.bui.test/';
    await page.route(url, route => route.fulfill({contentType:'text/html', body:`
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <meta name="color-scheme" content="light dark"><main class="bui-card"></main>`}));
    await page.goto(url);
    const {outputFiles} = await build({
      bundle:true, write:false, platform:'browser', jsx:'automatic', minify:true,
      stdin:{loader:'tsx', resolveDir:fileURLToPath(new URL('../../src/',import.meta.url)), contents:`
        import { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import { Button } from './basic';
        import { Chart, MultiSeriesChart } from './data-cards';
        import { css } from './ui-style';
        const dense = Array(80).fill(5);
        function Demo() {
          const [values, setValues] = useState({});
          const [loaded, load] = useState(false);
          const [wide, resize] = useState(false);
          const local = {values, disabled:false, update(key, value) { setValues(prev => ({...prev, [key]:value})); }};
          const chart = (kind, title, data) => <Chart kind={kind} title={title} path={title} local={local}
            labels={data.map((_, i) => 'D' + (i + 1))} values={data}/>;
          return <div style={{width:320}}>
            <style>{css}</style>
            <Button onClick={() => load(!loaded)}>切换数据</Button>
            <Button onClick={() => resize(!wide)}>切换宽度</Button>
            <div style={{width:wide ? 320 : 240}}>
              <MultiSeriesChart kind="multi-line" title="异步折线" path="async" local={local}
                series={['甲']} labels={loaded ? ['A','B'] : []} rows={loaded ? [[1,2]] : [[]]}/>
            </div>
            {chart('area', '等值面积', [5,5])}
            {chart('area', '负值面积', [-5,0])}
            {chart('area', '正值面积', [5,6])}
            {chart('column', '微小正柱', [-1000,0,1,1000])}
            {chart('column', '微小负柱', [1000,0,-1,-1000])}
            <MultiSeriesChart kind="stacked-bar" title="微小堆叠" path="stacked" local={local}
              labels={['正','负']} series={['甲','乙','丙']} rows={[[1000,-1000],[1,-1],[1,-1]]}/>
            {chart('bar', '负值横条', [-10,0])}
            {chart('bar', '正负横条', [-1000,-5,0,5,1000])}
            <div style={{width:200}}>{chart('line', '密集单线', dense)}</div>
          </div>;
        }
        createRoot(document.querySelector('main')).render(<Demo/>);
      `},
    });
    await page.addScriptTag({content:outputFiles[0].text});
    const figure = name => page.getByRole('figure', {name, exact:true});
    const asyncChart = figure('异步折线');
    await asyncChart.getByText('暂无数据').waitFor();
    await page.getByRole('button', {name:'切换数据'}).click();
    const plot = asyncChart.locator('.bd-plot-wrap');
    await plot.waitFor();
    const waitForFit = async previous => {
      await page.waitForFunction(({wrap, previous}) => {
        const style = getComputedStyle(wrap);
        const inner = wrap.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return inner > previous && wrap.querySelector('svg').getBoundingClientRect().width === inner;
      }, {wrap:await plot.elementHandle(), previous});
    };
    await waitForFit(0);
    const initial = (await plot.locator('svg').boundingBox()).width;
    await page.getByRole('button', {name:'切换宽度'}).click();
    await waitForFit(initial);

    for (const title of ['等值面积','负值面积','正值面积']) {
      const filled = await figure(title).locator('svg.bd-plot').evaluate(svg => {
        const zero = [...svg.querySelectorAll('text')].find(label => label.textContent === '0');
        if (!zero) return null;
        const [a,b] = svg.querySelectorAll('circle');
        const midY = (a.cy.baseVal.value + zero.y.baseVal[0].value) / 2;
        return [0.25, 0.75].map(t => svg.querySelector('path').isPointInFill(new DOMPoint(
          a.cx.baseVal.value * (1 - t) + b.cx.baseVal.value * t, midY)));
      });
      assert.deepEqual(filled, [true, title !== '负值面积'], title);
    }

    const geometry = fig => fig.locator('svg.bd-plot').evaluate(svg => {
      const zero = [...svg.querySelectorAll('text')].find(label => label.textContent === '0').y.baseVal[0].value;
      return [...svg.querySelectorAll('g[role=button]')].map(group =>
        [...group.querySelectorAll('rect:not([fill="transparent"])')].map(rect => {
          const {y,height} = rect.getBBox();
          return {top:y-zero, bottom:y+height-zero, height};
        }));
    });
    for (const title of ['微小正柱','微小负柱']) {
      const [,[zero],[tiny],[large]] = await geometry(figure(title));
      assert.equal(zero.height, 0);
      assert.ok(title === '微小正柱' ? tiny.top < 0 && Math.abs(tiny.bottom) < .001 : tiny.bottom > 0 && Math.abs(tiny.top) < .001);
      assert.ok(Math.abs(tiny.height * 1000 - large.height) < .001);
    }
    const stacks = await geometry(figure('微小堆叠'));
    for (const [side, segments] of stacks.entries()) {
      assert.equal(segments.length, 3);
      for (const i of [1,2]) {
        const prev = segments[i-1], current = segments[i];
        assert.ok(Math.abs(side ? prev.bottom - current.top : prev.top - current.bottom) < .001);
        assert.ok(Math.abs(current.height * 1000 - segments[0].height) < .001);
      }
    }

    const negative = await coloredBars(figure('负值横条'), 'negative-bars');
    assert.equal(negative.length, 1, 'zero must not create a colored stripe at the edge of the PNG');
    const bars = figure('正负横条');
    const screen = await bars.locator('.bd-track').evaluateAll(tracks => tracks.map(track => {
      const fill = track.querySelector('.bd-fill').getBoundingClientRect();
      const axis = track.querySelector('.bd-zero').getBoundingClientRect();
      const zero = axis.x + axis.width / 2;
      return {left:fill.left - zero, right:fill.right - zero, width:fill.width};
    }));
    assert.equal(screen[2].width, 0);
    const mixed = await coloredBars(bars, 'mixed-bars');
    assert.equal(mixed.length, 4);
    const [low, smallLow, smallHigh, high] = mixed;
    assert.equal(smallLow.right, low.right);
    assert.equal(smallHigh.left, high.left);
    assert.ok(low.right < high.left);
    const origin = high.left, ratio = (high.right + 1 - origin) / screen[4].width;
    for (const [i, mark] of mixed.entries()) {
      const bar = screen[i < 2 ? i : i + 1];
      assert.ok(Math.abs(mark.left - origin - bar.left * ratio) < 1);
      assert.ok(Math.abs(mark.right + 1 - origin - bar.right * ratio) < 1);
    }

    const dense = figure('密集单线');
    const points = dense.locator('g[role=button]');
    assert.equal(await points.count(), 80);
    const previous = dense.getByRole('button',{name:'上一点'});
    await previous.click();
    assert.equal(await dense.locator('.bd-status-text').innerText(), 'D80: 5');
    assert.ok(await points.last().locator('circle').evaluate(dot => {
      const view = dot.closest('.bd-plot-wrap').getBoundingClientRect(), mark = dot.getBoundingClientRect();
      return mark.left >= view.left && mark.right <= view.right;
    }));
    assert.ok(await previous.evaluate(button => document.activeElement === button));
    await previous.click();
    assert.equal(await dense.locator('.bd-status-text').innerText(), 'D79: 5');
    await dense.getByRole('button',{name:'下一点'}).click();
    assert.equal(await dense.locator('.bd-status-text').innerText(), 'D80: 5');
    const touch = await page.evaluate(() => matchMedia('(pointer:coarse)').matches);
    for (let i = 0; i < 80; i++) {
      await selectMarker(points.nth(i), 0, touch);
      assert.equal(await dense.locator('.bd-status-text').innerText(), `D${i+1}: 5`);
    }
    console.log('Charts: zero baselines, signed marks, stacked boundaries, PNG, 80 dense single markers and late resize OK');
  } finally { await page.close(); }
}
