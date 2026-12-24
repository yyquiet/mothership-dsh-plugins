import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function downloadChartPng(figure, name) {
  const page = figure.page();
  const [file] = await Promise.all([page.waitForEvent('download'), figure.getByRole('button',{name:'导出图片'}).click()]);
  const png = readFileSync(await file.path());
  if (process.env.BUI_SHOTS) writeFileSync(join(process.env.BUI_SHOTS, `${name}.png`), png);
  return png.toString('base64');
}

export async function checkChartDownload(figure, name) {
  const png = await downloadChartPng(figure, name);
  // Decode the actual download. A resized toolbar icon or an empty plot must not pass.
  const result = await figure.page().evaluate(async data => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), c=>c.charCodeAt(0))],{type:'image/png'}));
    const {width,height} = image;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image,0,0);
    image.close();
    const pixels = ctx.getImageData(0,0,width,height).data;
    let colored = 0, note = 0;
    for (let y=66; y<height-100; y++) for (let x=40; x<width-40; x++) {
      const p = 4*(y*width+x);
      if (y<100 && Math.abs(pixels[p]-pixels[0])>40) note++;
      if (y>120 && Math.abs(pixels[p]-pixels[p+2])>45) colored++;
    }
    return {width,height,colored,note};
  },png);
  assert.ok(result.height > 400 && result.colored > 150, `${name}: ${JSON.stringify(result)}`);
  if (name === 'multi-line') assert.ok(result.note > 50, 'missing baseline in PNG');
}

export async function checkScrollableTable(area) {
  assert.ok(await area.getByRole('table').evaluate(table => {
    const region = table.closest('[role=region]');
    return region && ['auto','scroll'].includes(getComputedStyle(region).overflowX) &&
      getComputedStyle(table).display === 'table' && getComputedStyle(table.rows[1]).display === 'table-row';
  }), 'comparison rows must stay in a locally scrollable table');
}

export async function exerciseCharts({page, chat, surface, click, expandCard, returnToCard, narrow}) {
  await chat('demo-charts');
  const charts = position => surface(position).filter({hasText:'图表核对'});
  const inline = charts('inline');
  const chart = kind => inline.locator(`[data-chart-kind="${kind}"]`);
  await chart('area').waitFor();
  await page.getByRole('button',{name:'停止生成'}).first().waitFor({state:'hidden'});
  for (const kind of ['pie','donut']) {
    const fig = chart(kind);
    await fig.getByRole('button',{name:/自然: 70/}).press('Enter');
    await click(fig,'查看数据表');
    await checkScrollableTable(fig);
    await click(fig,'自然');
    assert.equal(await fig.locator('.bd-status-text').innerText(),'合计 30');
    assert.deepEqual(await fig.locator('tbody td').allTextContents(),['投放','30']);
    await fig.getByRole('button',{name:'投放: 30 (100.0%)'}).waitFor();
    await checkChartDownload(fig,kind);
  }
  const lines = chart('multi-line');
  await lines.getByText(/纵轴为相对 1,?000,?000 的差值/).waitFor();
  await checkChartDownload(lines,'multi-line');
  await click(lines,'查看数据表');
  await checkScrollableTable(lines);
  await lines.locator('th').filter({hasText:'华南'}).getByRole('button').click();
  await click(lines.locator('.bd-legend'),'华东');
  assert.equal(await lines.locator('tbody td').first().innerText(),'二月');
  await click(lines.locator('.bd-legend'),'华南');
  assert.equal(await lines.locator('th[aria-sort=ascending]').count(),0);
  assert.equal(await lines.locator('tbody td').first().innerText(),'一月');
  await click(lines.locator('.bd-legend'),'华南');
  for (const kind of ['column','stacked-bar']) {
    const fig = chart(kind);
    assert.ok(await fig.locator('.bd-plot-wrap').evaluate(wrap => {
      const bars = [...wrap.querySelectorAll('g[role=button] rect:not([fill="transparent"])')].map(r=>r.getBoundingClientRect());
      return bars.length === 80 && wrap.scrollWidth > wrap.clientWidth && bars.every((bar,i)=>!i || bars[i-1].right < bar.left);
    }));
    await checkChartDownload(fig,kind);
  }
  await checkChartDownload(chart('area'),'area');
  const checkState = async position => {
    const current = charts(position);
    await current.locator('.bd-legend-item[aria-pressed=false]').nth(2).waitFor();
    assert.deepEqual(await current.locator('.bd-legend-item[aria-pressed=false]').allTextContents(),['自然','自然','华东']);
    assert.equal(await current.locator('[data-chart-kind=multi-line] tbody td').first().innerText(),'二月');
  };
  await expandCard(inline);
  if (!narrow) {
    await checkState('sidebar');
    await click(charts('sidebar'),'全屏');
  }
  await checkState('fullscreen');
  await returnToCard(inline,'fullscreen');
  if (!narrow) {
    await checkState('sidebar');
    await click(charts('sidebar'),'收起');
  }
  await checkState('inline');
}

// Aim at the rendered marker, not the transparent interaction band around it.
export async function selectMarker(point, series, touch) {
  const page = point.page();
  const dot = point.locator('circle').nth(series);
  await dot.scrollIntoViewIfNeeded();
  const box = await dot.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  if (touch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await point.and(page.locator('[aria-pressed=true]')).waitFor({timeout:2000});
}

export async function checkDenseLines(page, narrow) {
  const fig = page.getByRole('figure', {name:'密集折线'});
  await fig.waitFor();
  await page.getByRole('button',{name:'停止生成'}).first().waitFor({state:'hidden'});
  assert.ok(await fig.locator('.bd-plot-wrap').evaluate(wrap => {
    const reply = wrap.closest('.bui-reply');
    return wrap.scrollWidth > wrap.clientWidth && reply.scrollWidth <= reply.clientWidth;
  }));
  const points = fig.locator('g[role=button]');
  assert.equal(await points.count(), 40);
  for (const series of [0, 1]) for (let i = 0; i < 40; i++) {
    await selectMarker(points.nth(i), series, narrow);
    assert.equal(await fig.locator('.bd-status-text').innerText(), `D${i+1} · 甲 ${i+1} / 乙 ${i+5}`);
  }
  await points.last().press('Home');
  await points.first().press('ArrowRight');
  assert.equal(await points.nth(1).getAttribute('aria-pressed'), 'true');
  await checkChartDownload(fig, 'dense-lines');
  if (process.env.BUI_SHOTS) await fig.screenshot({path:join(process.env.BUI_SHOTS,'dense.png')});
  console.log('Charts: all 80 dense multi-line markers, keyboard selection and PNG OK');
}
