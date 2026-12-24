import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

// Measure the rendered text against the solid and translucent layers behind it.
async function checkContrast(page, theme) {
  const failures = await page.locator([
    '.bui-field dt', '.file-path', '.spec-desc', '.sub-label', '.bui-card-meta',
    '.openui-hint-strip span', '.ctrl-label', '.badge', '.bd-axis', '.sort-mark', '.notice-pill',
  ].join(',')).evaluateAll(elements => {
    const rgb = value => value.match(/[\d.]+/g).map(Number);
    const luminance = ([r, g, b]) => [r, g, b].reduce((total, c, i) => {
      const v = c / 255;
      return total + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    }, 0);
    const failed = [];
    for (const el of elements) {
      const style = getComputedStyle(el);
      const fg = luminance(rgb(el instanceof SVGElement ? style.fill : style.color));
      const bg = [0, 0, 0];
      let remaining = 1;
      for (let layer = el; layer && remaining; layer = layer.parentElement) {
        const color = rgb(getComputedStyle(layer).backgroundColor);
        const alpha = color[3] ?? 1;
        for (let i = 0; i < 3; i++) bg[i] += remaining * alpha * color[i];
        remaining *= 1 - alpha;
      }
      const back = luminance(bg);
      const ratio = (Math.max(fg, back) + 0.05) / (Math.min(fg, back) + 0.05);
      if (ratio < 4.5) failed.push([el.textContent.trim(), ratio]);
    }
    return failed;
  });
  assert.deepEqual(failures, [], `${theme} labels and secondary text must reach 4.5:1`);
}

export async function checkPrototype(browser) {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  try {
    const url = 'https://prototype.bui.test/';
    const path = fileURLToPath(new URL('../../docs/ui-prototype.html', import.meta.url));
    await page.route('**/*', route => route.request().url() === url
      ? route.fulfill({ path, contentType: 'text/html; charset=utf-8' }) : route.abort());
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(url);
    const touch = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
    const activate = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
    const focused = selector => page.locator(`${selector}:focus`).waitFor();
    const stepToBoundary = async (from, to, steps) => {
      const button = page.locator(from);
      await button.focus();
      for (let step = 1; step < steps; step++) {
        await page.keyboard.press('Enter');
        await focused(from);
      }
      await page.keyboard.press('Enter');
      assert.ok(await button.isDisabled(), `${from} must disable at the boundary`);
      await focused(to);
    };
    const checkDialog = async (dialog, first, last) => {
      assert.ok(await page.locator(dialog).evaluate(el => el.contains(document.activeElement)));
      await page.locator('#themeBtn').focus();
      assert.ok(await page.locator(dialog).evaluate(el => el.contains(document.activeElement)), 'background must be inert');
      await page.locator(first).focus();
      await page.keyboard.press('Shift+Tab');
      await focused(last);
      await page.keyboard.press('Tab');
      await focused(first);
    };

    await checkContrast(page, 'light');
    await activate('#themeBtn');
    await checkContrast(page, 'dark');
    await activate('[data-filter="flow"]');
    await page.setViewportSize({ width: 390, height: 844 });
    assert.deepEqual(await page.locator('.spec-section:visible').evaluateAll(els => els.map(el => el.dataset.group)), ['flow']);
    await activate('[data-filter="all"]');
    assert.equal(await page.locator('.spec-section:visible').count(), 6);
    if (touch) {
      const copy = page.locator('[data-copy="CNC-A03"]');
      assert.equal(await copy.evaluate(el => getComputedStyle(el).opacity), '1');
      await browser.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url });
      await copy.tap();
      await page.getByText('已复制：CNC-A03', { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'CNC-A03');
    }

    const sort = '[data-md-sort="2"]';
    await page.locator(sort).press('Enter');
    await focused(`th[aria-sort="ascending"] ${sort}`);
    await page.keyboard.press('Space');
    await focused(`th[aria-sort="descending"] ${sort}`);
    await stepToBoundary('#mdNext', '#mdPrev', 2);
    await stepToBoundary('#mdPrev', '#mdNext', 2);
    await page.keyboard.press('Tab');
    await focused('#mdCopyBtn');
    await page.keyboard.press('Enter');
    await focused('#mdCopyBtn');

    const thumb = '#singleGallery .bui-thumb';
    await page.locator(thumb).press('Enter');
    await checkDialog('#viewer', '#vPrev', '.viewer-stage');
    await page.locator('.viewer-stage').focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.querySelector('.viewer-stage').scrollLeft > 0);
    await page.keyboard.press('Escape');
    await focused(thumb);

    const direct = '[data-slot="openui"] [data-expand="openui:fullscreen"]';
    await page.locator(direct).press('Enter');
    await checkDialog('#fsBackdrop', '#fsMount [data-expand]', '#localFormCheck');
    assert.ok(await page.locator('.oui-split').evaluate(split => {
      const [table, bars] = split.children;
      const body = split.closest('.bui-card-body');
      return table.getBoundingClientRect().bottom <= bars.getBoundingClientRect().top &&
        body.scrollWidth <= body.clientWidth && bars.scrollWidth <= bars.clientWidth &&
        (table.scrollWidth <= table.clientWidth || ['auto', 'scroll'].includes(getComputedStyle(table).overflowX));
    }), '390px: stack the linked chart below the table, with any horizontal scroll local to the table');
    for (const bar of ['[data-bar="2"]', '[data-ft-bar="1"]']) {
      await page.locator(bar).press('Space');
      await focused(`${bar}[aria-pressed="true"]`);
      await page.keyboard.press('Enter');
      await focused(`${bar}[aria-pressed="false"]`);
    }
    await stepToBoundary('#lnPrev', '#lnNext', 3);
    await stepToBoundary('#lnNext', '#lnPrev', 6);
    for (const toggle of ['#barToggleTbl', '#lnToggleTbl']) {
      await page.locator(toggle).press('Enter');
      await focused(toggle);
      await page.keyboard.press('Space');
      await focused(toggle);
    }
    await page.locator('#ftCheck').press('Space');
    await focused('#ftCheck');
    await page.keyboard.press('Space');
    await focused('#ftCheck');
    await activate('[data-ft-bar="3"]');
    await page.keyboard.press('Escape');
    await focused(direct);

    await page.setViewportSize({ width: 1100, height: 320 });
    const inline = '[data-slot="openui"] [data-expand="openui:sidebar"]';
    const sidebar = '#sidebarMount [data-expand="openui:fullscreen"]';
    await activate(inline);
    await activate(sidebar);
    await activate('#barToggleTbl');
    await activate('#lnToggleTbl');
    for (const selector of ['#barChartMount', '#lineChartMount']) {
      const chart = page.locator(selector);
      assert.ok(await chart.evaluate(el => el.scrollHeight <= el.clientHeight + 1), `${selector} clipped`);
      const end = chart.locator('tbody tr:last-child');
      await end.scrollIntoViewIfNeeded();
      assert.ok(await end.evaluate(el => {
        const body = el.closest('.bui-card-body').getBoundingClientRect();
        const row = el.getBoundingClientRect();
        return row.top >= body.top && row.bottom <= body.bottom;
      }), `${selector} data unreachable`);
    }
    for (const exit of ['button', 'backdrop', 'escape']) {
      if (exit !== 'button') await activate(sidebar);
      if (exit === 'button') await activate('#fsMount [data-collapse]');
      if (exit === 'backdrop') await page.mouse.click(4, 4);
      if (exit === 'escape') await page.keyboard.press('Escape');
      await focused(sidebar);
      assert.equal(await page.locator('#sidebarMount [data-ft-bar="3"]').getAttribute('aria-pressed'), 'true');
    }
    await activate('#closeSidebarBtn svg');
    await focused(inline);
    await activate(direct);
    await activate('#fsMount [data-expand="openui:sidebar"]');
    await activate('#closeSidebarBtn');
    await focused(direct);
    console.log('Prototype: theme contrast, navigation, control and modal focus, responsive card migration OK');
  } finally { await page.close(); }
}
