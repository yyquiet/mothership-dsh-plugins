// Run in business-ui/: node test/acceptance/module-isolation.mjs
// Requires the package dev dependencies and local Chrome (CHROME_CHANNEL,
// PLAYWRIGHT_CORE as in run.mjs). No DSH, user profile, server or build output.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const workbench = 'https://workbench.bui.test';
const renderer = 'https://renderer.isolation.test/card';
const original = '原始工单记录 #17';
const notice = '无法显示工单统计，已保留原文。';

async function fixture(entry, body, policy) {
  const { outputFiles: [script] } = await build({
    entryPoints: [fileURLToPath(new URL(`./isolation/${entry}`, import.meta.url))],
    bundle: true, write: false, minify: true, jsx: 'automatic',
    define: {
      WORKBENCH_ORIGIN: JSON.stringify(workbench), RENDERER_URL: JSON.stringify(renderer),
      'process.env.NODE_ENV': '"production"',
    },
  });
  const hash = createHash('sha256').update(script.contents).digest('base64');
  return {
    contentType: 'text/html; charset=utf-8',
    headers: {
      'Content-Security-Policy': `default-src 'none'; base-uri 'none'; form-action 'none'; ` +
        `connect-src 'none'; worker-src 'none'; script-src 'sha256-${hash}'; ${policy}`,
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    },
    body: `<!doctype html><html lang="zh"><meta charset="utf-8"><body>${body}<script>${script.text}</script>`,
  };
}

const [host, guest] = await Promise.all([
  fixture('receiver.js', `<main><p>${original}</p><p role="status" hidden>${notice}</p></main>`,
    `frame-src ${renderer}; frame-ancestors 'none'`),
  fixture('renderer.jsx', '<main></main>', `sandbox allow-scripts; frame-ancestors ${workbench}`),
]);

async function checkBoundary(frame) {
  // Read evidence through the test driver, never by adding a diagnostic RPC.
  const evidence = await frame.evaluate(async () => {
    function denial(read) {
      try { read(); return 'accessible'; } catch (error) { return error.name; }
    }
    const storage = [
      () => parent.document.body, () => parent.localStorage.getItem('identity'),
      () => localStorage.getItem('identity'), () => sessionStorage.getItem('draft'),
      () => document.cookie, () => indexedDB.open('probe'),
    ].map(denial);
    const violations = [];
    // Violation events are queued independently of resource error callbacks.
    const enforced = new Promise(resolve => {
      document.addEventListener('securitypolicyviolation', event => {
        if (event.isTrusted && event.disposition === 'enforce') violations.push(event.effectiveDirective);
        if (violations.length === 3) resolve();
      });
    });
    const destination = 'https://workbench.bui.test/blocked/';
    function load(tag) {
      return new Promise(resolve => {
        const element = document.createElement(tag);
        element.onerror = () => resolve('blocked');
        element.onload = () => resolve('loaded');
        element.src = destination + tag;
        document.body.append(element);
      });
    }
    const resources = Promise.all([
      fetch(destination + 'fetch', { credentials: 'include' }).then(() => 'loaded', e => e.name),
      load('img'), load('script'),
    ]);
    const [network] = await Promise.race([
      Promise.all([resources, enforced]),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`CSP evidence incomplete: ${violations}`)), 2000)),
    ]);
    return { origin: self.origin, referrer: document.referrer, storage, network, violations: violations.sort() };
  });
  assert.deepEqual(evidence, {
    origin: 'null', referrer: '', storage: Array(6).fill('SecurityError'),
    network: ['TypeError', 'blocked', 'blocked'],
    violations: ['connect-src', 'img-src', 'script-src-elem'],
  });
}

async function exercise(page) {
  const source = page.locator('main > p:first-child');
  const fallback = page.getByRole('status');
  const card = page.locator('iframe');
  const start = scenario => page.evaluate(mode => {
    window.preview = window.mount(mode, 3);
    return window.preview.ready;
  }, scenario);

  await page.goto(`${workbench}/`);
  await page.evaluate(() => {
    localStorage.setItem('identity', 'synthetic');
    sessionStorage.setItem('draft', 'synthetic');
    document.cookie = 'session=synthetic; Secure; SameSite=None';
  });
  assert.equal(await start('normal'), 'rendered');
  await card.waitFor({ state: 'visible' });
  const frame = await (await card.elementHandle()).contentFrame();
  const count = await frame.locator('dd').elementHandle();
  assert.equal(await count.innerText(), '3 件');
  await checkBoundary(frame);
  assert.equal(await page.evaluate(() => window.preview.update({ tool: 'closeTicket' })), 'invalid');
  assert.deepEqual(await page.evaluate(() => Promise.all([
    window.preview.update(0), window.preview.update(9),
  ])), ['rendered', 'unavailable']);
  assert.equal(await count.innerText(), '0 件', 'React updates the existing node');
  assert.equal(await page.evaluate(() => window.preview.destroy()), 'destroyed');
  assert.equal(await card.count(), 0);
  assert.equal(await fallback.count(), 0);
  assert.equal(await page.evaluate(() => window.preview.update(2)), 'unavailable');

  for (const scenario of ['tool', 'extra', 'oversized', 'transfer', 'replay', 'wrong-phase', 'ambient', 'crash', 'update-crash']) {
    const mounted = await start(scenario);
    if (scenario === 'crash') {
      assert.equal(mounted, 'failed');
    } else {
      assert.equal(mounted, 'rendered', scenario);
      if (scenario === 'ambient') {
        await page.evaluate(() => {
          window.spoof = null;
          window.addEventListener('message', e => { window.spoof = [e.origin, e.data]; }, { once: true });
        });
      }
      const result = await page.evaluate(() => window.preview.update(8));
      const expected = scenario === 'ambient' ? 'timeout' : scenario === 'update-crash' ? 'failed' : 'rejected';
      assert.equal(result, expected, scenario);
      if (scenario === 'ambient') {
        assert.deepEqual(await page.evaluate(() => window.spoof), ['null', 'rendered:2']);
      }
    }
    assert.equal(await card.count(), 0, scenario);
    assert.equal(await source.innerText(), original);
    assert.equal(await fallback.innerText(), notice);
    assert.equal(await page.evaluate(() => window.preview.update(1)), 'unavailable');
  }
  assert.equal(await start('normal'), 'rendered', 'failures must not poison the next mount');
  assert.equal(await fallback.count(), 0);
  assert.equal(await page.evaluate(() => window.preview.destroy()), 'destroyed');
  assert.deepEqual(await page.evaluate(() => [localStorage.identity, sessionStorage.draft, document.cookie]),
    ['synthetic', 'synthetic', 'session=synthetic']);
}

const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' });
try {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const unexpected = [];
  // Serve both synthetic origins in memory. A denied request reaching this
  // backstop is a test failure, not evidence that the browser enforced CSP.
  await context.route('**/*', route => {
    const request = route.request();
    const url = request.url().split('#')[0];
    if (request.isNavigationRequest() && request.method() === 'GET') {
      if (url === `${workbench}/`) return route.fulfill(host);
      if (url === renderer) return route.fulfill(guest);
    }
    unexpected.push(url);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => unexpected.push(error.message));
  await exercise(page);
  assert.deepEqual(unexpected, []);
  console.log('PASS: synthetic Chromium React isolation, bounded replies, CSP and fallback');
  console.log('Not verified: native DSH CSP, hostile navigation/side channels, resource exhaustion or remote code delivery.');
} finally {
  await browser.close();
}
