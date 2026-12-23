// Isolated DSH profiles only. Acceptance uses archives; dev uses source copies.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { buildDevPackage, clientFiles, watchSources } from '../../scripts/dev-build.mjs';
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTableXlsx } from '../../src/xlsx-export.ts';
import { dashboardSkill, model } from './model.mjs';
import { checkControls } from './controls.mjs';
import { checkActions } from './actions.mjs';

const dev = process.argv.includes('--dev');
const narrow = process.env.BUI_NARROW === '1';
const src = fileURLToPath(new URL('../../', import.meta.url));
const host = resolve(process.env.MOTHERSHIP_DIR || join(src, '../../mothership'));
const dsh = join(host, 'packages/local-workbench-launcher/node_modules/.bin/dsh');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const temp = mkdtempSync(join(tmpdir(), 'dsh-bui-'));
const profile = join(temp, 'dsh/profiles/web');
const work = join(temp, 'documents');
const app = `https://workbench.bui.test:${dev ? 18622 : 18632}`;
const cert = join(temp, 'cert.pem'), key = join(temp, 'key.pem');
const overlay = join(temp, 'local.yml');
const env = { HOME:temp, PATH:process.env.PATH, LANG:'zh_CN.UTF-8', DSH_HOME:join(temp,'dsh'),
  DSH_TELEMETRY_DISABLED:'1', DEEPSEEK_API_KEY:'offline-fixture' };
const engine = '@local/business-ui';
const installed = join(profile,'node_modules',engine);
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const readJSON = file => JSON.parse(readFileSync(file, 'utf8'));
const writeJSON = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2));
const run = (cmd, args, options={}) => execFileSync(cmd, args, { encoding:'utf8', ...options });
let child, browser, page, base;
const errors = [];

function publishClient(stage) {
  const files = clientFiles(stage);
  if (files.every(file=>existsSync(join(installed,file)) && readFileSync(join(stage,file)).equals(readFileSync(join(installed,file))))) return;
  for (const file of files) renameSync(join(stage,file),join(installed,file));
  console.log(`HMR: ${engine} 客户端已更新`);
}

async function develop() {
  const commands = ['demo-ui','demo-dashboard','plain-markdown'];
  async function rebuild(changed) {
    const stage = mkdtempSync(join(temp,'dev-'));
    try {
      try {
        await buildDevPackage(src,stage,process.env);
      } catch (error) {
        if (!child) throw error;
        console.error('构建失败，保留上一版工作台。',error.message);
        return;
      }
      if (changed) return publishClient(stage);
      await stop();
      mkdirSync(join(profile,'node_modules/@local'),{recursive:true});
      rmSync(installed,{recursive:true,force:true});
      renameSync(stage,installed);
      base.dependencies[engine] = `file:${src}`;
      await boot([engine]);
      console.log(`开发工作台已就绪：发送 ${commands.join('、')}。`);
    } finally { rmSync(stage,{recursive:true,force:true}); }
  }
  const watcher = watchSources([[engine,src]],rebuild,error=>console.error('HMR 更新失败',error));
  let input;
  try {
    await watcher.run();
    input = createInterface({input:process.stdin,output:process.stdout});
    input.on('SIGINT',()=>input.close());
    browser.browser().once('disconnected',()=>input.close());
    console.log('已启用客户端热加载。终端输入 r 完整重建并重开，q 退出。');
    for await (const line of input) {
      const command = line.trim();
      if (command === 'q') break;
      if (command === 'r') await watcher.run();
      if (commands.includes(command)) {
        const turn = page.locator('.bui-turn').filter({has:page.locator('[data-business-user]').filter({hasText:command})});
        const next = turn.nth(await turn.count());
        await chat(command);
        await next.locator('[data-business-assistant]').first().waitFor();
        await page.locator('.bui-progress').waitFor({state:'hidden'});
        console.log(`${command} 回复已完成。`);
      }
    }
  } finally {
    input?.close();
    await watcher.close();
  }
}

function pack() {
  const filename = run('npm',['pack','--ignore-scripts','--silent','--pack-destination',temp],{cwd:src}).trim();
  const archive = join(temp,filename);
  run('bun',['-e', `import {inspectPluginArchive} from './packages/plugins/src/services/archive.ts';
    import {pluginCompatibility as compatibility} from './packages/dsh-integration/plugin-compatibility.ts';
    await inspectPluginArchive(await Bun.file(process.argv[1]).bytes(), {compatibility, dshVersion:compatibility.dshVersion})`,archive], {cwd:host});
  mkdirSync(installed,{recursive:true});
  run('tar',['-xzf',archive,'--strip-components=1','-C',installed]);
  assert.equal(readJSON(join(installed,'package.json')).name,engine);
  const notices = readFileSync(join(installed,'THIRD_PARTY_NOTICES.txt'),'utf8');
  for (const pkg of ['fflate', 'micromark', 'mdast-util-from-markdown', '@radix-ui/react-primitive']) {
    assert.ok(notices.includes('\n' + pkg + '@'), `Missing bundled license for ${pkg}`);
  }
  base.dependencies[engine] = `file:${archive}`;
  const digest = hash(archive);
  console.log('archive OK:',engine,digest);
  return {archive,digest};
}

async function stop() {
  if (page && !page.isClosed()) await page.close();
  if (child?.exitCode === null && child.signalCode === null) {
    const done = once(child,'exit');
    child.kill('SIGTERM');
    await done;
  }
}

async function boot(names) {
  const manifest = { ...base, dsh:{ profile:{ bundles:[...base.dsh.profile.bundles,...names] } } };
  writeJSON(join(profile,'package.json'),manifest);
  child = spawn(dsh,['web','--patch',overlay,'--host','127.0.0.1','--port',new URL(app).port,'--no-open',
    '--public-url',app,'--tls-cert',cert,'--tls-key',key,'--trusted-host',new URL(app).host],{cwd:work,env});
  child.stderr.on('data',data=>process.stderr.write(String(data).replace(/https?:\/\/\S+/g,'[local URL]')));
  const url = await new Promise((accept,reject)=>{
    const timeout = setTimeout(()=>reject(Error('DSH did not start')),30000);
    child.stdout.on('data',data=>{
      const line = String(data).match(/dsh web: (https:\/\/workbench\.bui\.test:\d+\S*)/);
      if (line && new URL(line[1]).origin === app) { clearTimeout(timeout); accept(line[1]); }
    });
    child.once('exit',code=>{ clearTimeout(timeout); reject(Error(`DSH exited: ${code}`)); });
  });
  page = await browser.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',msg=>{
    if (/entry did not activate|entries did not activate/.test(msg.text())) errors.push(msg.text().slice(0,300));
    if (msg.type()==='error') console.error('console:',msg.text().slice(0,240).replace(/https?:\/\/\S+/g,'[local URL]'));
  });
  await page.goto(url).catch(()=>{throw Error('Local DSH navigation failed')});
  const onboarding = page.getByRole('button',{name:'继续',exact:true});
  await onboarding.or(page.locator('[contenteditable=true]')).first().waitFor();
  if (await onboarding.isVisible()) await onboarding.click();
  await page.locator('[contenteditable=true]').first().waitFor();
  console.log('boot OK:', names.join(', ') || 'native');
}

async function chat(prompt) {
  const input = page.locator('[data-conversation-session] [contenteditable=true]').first();
  await page.getByText(/DeepSeek-V4/).first().waitFor();
  await page.locator('.bui-progress').waitFor({state:'hidden'});
  await input.click();
  await input.press('ControlOrMeta+a');
  await input.press('Backspace');
  await input.pressSequentially(prompt);
  await input.getByText(prompt,{exact:true}).first().waitFor();
  await page.getByRole('button',{name:'发送消息',exact:true}).click();
  await input.getByText(prompt,{exact:true}).first().waitFor({state:'hidden'});
  await page.getByText(prompt,{exact:true}).last().waitFor();
}

async function checkChartDownload(figure, name) {
  const [file] = await Promise.all([page.waitForEvent('download'), figure.getByRole('button',{name:'导出图片'}).click()]);
  const png = readFileSync(await file.path());
  if (process.env.BUI_SHOTS) writeFileSync(join(process.env.BUI_SHOTS, `${name}.png`), png);
  // Decode the actual download. A resized toolbar icon or an empty plot must not pass.
  const result = await page.evaluate(async data => {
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
  },png.toString('base64'));
  assert.ok(result.height > 400 && result.colored > 150, `${name}: ${JSON.stringify(result)}`);
  if (name === 'multi-line') assert.ok(result.note > 50, 'missing baseline in PNG');
}

const surface = name => page.locator(`[data-business-ui-position=${name}]`);
const button = (area,name) => area.getByRole('button',{name,exact:true});
const click = (area,name) => button(area,name).click();
const waitForFocus = trigger => trigger.and(page.locator(':focus')).waitFor({timeout:3000});

async function expandCard(card, desktopPosition = 'sidebar') {
  if (!narrow) {
    await click(card,desktopPosition === 'sidebar' ? '在右侧栏打开' : '全屏');
    return surface(desktopPosition);
  }
  assert.equal(await card.getByRole('button',{name:/^(在右侧栏打开|全屏)$/}).count(),0);
  await button(card,'查看详情').tap();
  const full = surface('fullscreen');
  await button(full,'返回').waitFor();
  assert.equal(await full.getByRole('button',{name:/^(退出全屏|收起)$/}).count(),0);
  assert.equal(await surface('sidebar').count(),0);
  return full;
}

async function waitForInline(card) {
  await surface('fullscreen').waitFor({state:'hidden'});
  await waitForFocus(button(card,'查看详情'));
  assert.equal(await surface('sidebar').count(),0);
}

async function returnToCard(card, desktopPosition = 'sidebar') {
  if (narrow) {
    await button(surface('fullscreen'),'返回').tap();
    await waitForInline(card);
  } else {
    await click(surface('fullscreen'),'退出全屏');
    if (desktopPosition === 'sidebar') await click(surface('sidebar'),'收起');
  }
}

async function checkScrollableTable(area) {
  assert.ok(await area.getByRole('table').evaluate(table => {
    const region = table.closest('[role=region]');
    return region && ['auto','scroll'].includes(getComputedStyle(region).overflowX) &&
      getComputedStyle(table).display === 'table' && getComputedStyle(table.rows[1]).display === 'table-row';
  }), 'comparison rows must stay in a locally scrollable table');
}

async function exerciseCharts() {
  await chat('demo-charts');
  const charts = position => surface(position).filter({hasText:'图表核对'});
  const inline = charts('inline');
  const chart = kind => inline.locator(`[data-chart-kind="${kind}"]`);
  await chart('area').waitFor();
  await page.locator('.bui-progress').waitFor({state:'hidden'});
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

async function exercise() {
  const {archive,digest} = pack();
  await boot([]);
  await chat('plain-markdown');
  await page.getByText('日常答复',{exact:true}).first().waitFor();
  await page.getByRole('button',{name:'停止生成'}).waitFor({state:'hidden'});
  await page.locator('[data-turn-tail]').first().waitFor({state:'attached'});
  await stop();
  await boot([engine]);
  const mode = () => page.getByRole('button',{name:'Business UI 会话显示'});
  const editor = page.locator('[contenteditable=true]').first();
  const native = () => page.locator('[data-slot="conversation.chat.node"]');
  const users = page.locator('[data-business-user]');
  const answers = page.locator('[data-business-assistant]');
  await answers.locator('strong').filter({hasText:'普通内容'}).waitFor();
  assert.equal(await users.count(),1);
  assert.equal(await native().count(),0);
  assert.equal(await page.locator('.bui-process').count(),0);
  const grid = answers.locator('[data-business-card=table]');
  const mixedReply = page.locator('.bui-reply').filter({has:grid});
  assert.equal(await mixedReply.locator('[data-business-user]').count(),0);
  assert.ok(await mixedReply.evaluate(el => parseFloat(getComputedStyle(el).borderWidth) > 0 &&
    getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)' && el.scrollWidth <= el.clientWidth));
  await grid.getByRole('button',{name:'结果'}).click();
  await grid.locator('th[aria-sort=ascending]').waitFor();
  const copyGrid = grid.getByRole('button',{name:'复制表格',exact:true});
  await copyGrid.locator('svg').waitFor();
  const gridImage = await grid.screenshot();
  if (!narrow) {
    await browser.grantPermissions(['clipboard-read','clipboard-write'],{origin:app});
    await copyGrid.click();
    await grid.getByText('已复制全部行',{exact:true}).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()),'项目\t结果\n交付\t正常');
    await users.getByRole('button',{name:'复制',exact:true}).click();
    await users.getByText('已复制',{exact:true}).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()),'plain-markdown');
    await answers.getByRole('button',{name:'复制',exact:true}).click();
    await answers.getByText('已复制',{exact:true}).waitFor();
    assert.match(await page.evaluate(() => navigator.clipboard.readText()),/普通内容.*\| 交付 \| 正常 \|/s);
    await answers.locator('strong').dblclick();
    await page.waitForFunction(() => !!window.getSelection()?.toString());
    assert.equal(await page.locator('[data-text-interaction-surface][aria-hidden=false]').count(),0);
    await page.keyboard.press('Escape');
  }
  assert.equal(await page.locator('.bui-turn').getByRole('button',{name:/引用|分叉|分支/}).count(),0);
  await editor.fill('保留这条草稿');
  const url = page.url();
  await mode().click();
  await native().first().waitFor({state:'attached'});
  assert.equal(await users.count(),0);
  assert.equal(await answers.count(),0);
  await mode().click();
  await answers.locator('table').waitFor();
  assert.equal(await native().count(),0);
  assert.equal(page.url(),url);
  assert.match(await editor.innerText(),/保留这条草稿/);
  if (process.env.BUI_SHOTS) await page.screenshot({path:join(process.env.BUI_SHOTS,'plain.png')});
  await chat('stream-stop');
  await page.locator('[data-business-assistant][data-streaming=true]').waitFor();
  assert.equal(await page.locator('[data-business-assistant][data-streaming=true] [data-text-interaction-source]').count(),0);
  await page.getByRole('button',{name:'停止生成'}).first().click();
  await page.locator('.bui-progress').waitFor({state:'hidden'});
  await answers.getByText(/中途停止测试/).first().waitFor();
  await page.reload();
  await answers.getByText(/中途停止测试/).first().waitFor();
  assert.equal(await users.count(),2);
  assert.equal(await page.locator('[data-business-pending]').count(),0);
  console.log('Flow: engine-only history, Markdown, copy, draft, original switch, interrupted stream and reload OK');
  await chat('demo-greeting');
  const greeting = page.locator('.bui-turn').filter({hasText:'demo-greeting'}).last();
  const reply = greeting.getByRole('article',{name:'助手回复'});
  await reply.getByRole('button',{name:'复制',exact:true}).waitFor();
  assert.equal(await reply.locator('p').count(),2);
  assert.equal(await greeting.locator('.bui-reply').evaluate(el=>getComputedStyle(el).borderTopWidth),'0px');
  assert.equal(await greeting.getByRole('button').count(),2);
  assert.equal(await greeting.getByRole('button',{name:'复制',exact:true}).locator('svg').count(),2);
  assert.ok(await reply.evaluate(el => el.scrollWidth <= el.clientWidth && parseFloat(getComputedStyle(el).borderWidth) > 0));
  if (process.env.BUI_SHOTS) await greeting.screenshot({path:join(process.env.BUI_SHOTS,'greeting.png')});
  await chat('demo-question');
  const waiting = page.getByText('请在输入区处理请求',{exact:true});
  await waiting.waitFor();
  await page.getByRole('radio',{name:'仅本批次'}).click();
  await page.getByRole('button',{name:/^提交/}).click();
  await page.locator('[data-business-questions]').filter({hasText:'仅本批次'}).waitFor();
  await page.locator('.bui-progress').waitFor({state:'hidden'});
  await chat('demo-approval');
  await waiting.waitFor();
  await page.getByRole('button',{name:'拒绝',exact:true}).click();
  await waiting.waitFor({state:'hidden'});
  await page.locator('.bui-progress').waitFor({state:'hidden'});
  const rejected = page.locator('.bui-turn').filter({hasText:'demo-approval'});
  assert.doesNotMatch(await rejected.innerText(),/declined\.txt/);
  assert.equal(await rejected.locator('.bui-reply').evaluate(el=>getComputedStyle(el).borderTopWidth),'0px');
  assert.ok(!existsSync(join(work,'deepseek-harness/default-workspace/declined.txt')));
  await chat('demo-retry');
  await page.locator('[data-chat-flow-kind=turn-error]').last().waitFor();
  await page.getByRole('button',{name:'继续生成',exact:true}).click();
  await page.getByText('已请求继续生成',{exact:true}).waitFor();
  await page.locator('.bui-turn').last().getByText('Local fixture complete.',{exact:true}).waitFor();
  await page.locator('.bui-progress').waitFor({state:'hidden'});
  const fileInput = page.locator('input[type=file]').first();
  await fileInput.setInputFiles([{name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('local attachment')},
    {name:'table.png',mimeType:'image/png',buffer:gridImage},
    {name:'pixel.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')}]);
  await chat('demo-upload');
  await users.last().getByText(/notes.txt/).first().waitFor();
  const firstImage = button(users.last(),'放大会话图片 1');
  if (narrow) await firstImage.tap();
  else await firstImage.click();
  const viewer = page.getByRole('dialog',{name:'图片预览'});
  await viewer.getByRole('button',{name:'放大',exact:true}).click();
  await viewer.getByText('150%').waitFor();
  await viewer.locator('img').waitFor();
  assert.ok(await viewer.locator('img').evaluate(img => img.decode().then(() => img.naturalWidth > 0)));
  await viewer.getByRole('button',{name:'下一张'}).click();
  await viewer.getByText('2 / 2',{exact:true}).waitFor();
  await viewer.getByText('100%').waitFor();
  await viewer.getByRole('img',{name:'会话图片 2'}).evaluate(img => img.decode());
  await page.keyboard.press('ArrowLeft');
  await viewer.getByText('1 / 2',{exact:true}).waitFor();
  await viewer.locator('img').evaluate(img => img.decode());
  if (process.env.BUI_SHOTS) await page.screenshot({path:join(process.env.BUI_SHOTS,'gallery.png')});
  await page.keyboard.press('Escape');
  await viewer.waitFor({state:'hidden'});
  await waitForFocus(firstImage);
  await page.locator('.bui-progress').waitFor({state:'hidden'});
  console.log('Flow: question, approval rejection, retry, file and image uploads OK');
  await chat('demo-ui');
  await page.getByText('Isolated card',{exact:true}).nth(1).waitFor();
  await page.locator('.bui-progress').waitFor({state:'hidden'});
  const choose = async (area, label) => {
    const trigger = area.getByRole('combobox');
    if (narrow) {
      await trigger.tap();
      const options = page.getByRole('dialog').getByRole('listbox');
      await options.getByRole('option',{name:label,exact:true}).tap();
      await options.waitFor({state:'hidden'});
      await waitForFocus(trigger);
    } else {
      await trigger.click();
      await page.getByRole('option',{name:label,exact:true}).click();
    }
    assert.equal(await trigger.textContent(),label);
  };
  const toggles = page.getByRole('checkbox',{name:'Local toggle'});
  await toggles.first().check();
  assert.equal(await toggles.nth(1).isChecked(),false);
  await mode().click();
  await native().first().waitFor({state:'attached'});
  assert.equal(await page.locator('[data-business-ui-position]').count(),0);
  await mode().click();
  await toggles.nth(1).waitFor();
  assert.equal(await toggles.first().isChecked(),true);
  assert.equal(await toggles.nth(1).isChecked(),false);
  const fence = surface('inline').filter({hasText:'Isolated card'}).first();
  await expandCard(fence,'fullscreen');
  assert.equal(await surface('fullscreen').getByRole('checkbox').isChecked(),true);
  await returnToCard(fence,'fullscreen');
  assert.equal(await toggles.first().isChecked(),true);
  assert.equal(await toggles.nth(1).isChecked(),false);
  await chat('A17 批次早班冲压正常 16 件，晚班焊接异常 12 件、组装正常 8 件。请用可按班次和异常联动筛选的图表展示生产日报');
  const dashboard = surface('inline').filter({hasText:'班次分析'});
  await page.locator('[data-business-card=fields]').getByText('A17').waitFor();
  await page.locator('.bui-progress').waitFor({state:'hidden'});
  assert.deepEqual(dashboardSkill, { catalog:true, systemGuidance:false, loaded:true });
  const report = dashboard.locator('xpath=ancestor::section[@data-business-turn]');
  const stepsSummary = report.locator('.bui-process .bui-disclosure');
  assert.ok(await report.locator('.bui-reply').evaluate(el=>parseFloat(getComputedStyle(el).borderTopWidth)>0 && el.scrollWidth<=el.clientWidth));
  await stepsSummary.waitFor();
  assert.match(await stepsSummary.innerText(),/处理过程 · 已完成 1 步/);
  assert.doesNotMatch(await report.innerText(),/openui-views|FilterTable\(/);
  await stepsSummary.click();
  await report.getByRole('button',{name:'检查 skill'}).waitFor();
  assert.doesNotMatch(await report.innerText(),/openui-views|FilterTable\(/);
  await stepsSummary.click();
  const fieldCopy = report.getByRole('button',{name:'复制批次',exact:true});
  if (!narrow) {
    await report.locator('.bui-fields>div').filter({hasText:'A17'}).hover();
    assert.equal(await fieldCopy.evaluate(el=>getComputedStyle(el).opacity),'1');
    await fieldCopy.click();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'A17');
    const workshop = report.getByRole('button',{name:'复制车间',exact:true});
    await workshop.focus();
    assert.equal(await workshop.evaluate(el=>getComputedStyle(el).opacity),'1');
    await workshop.press('Enter');
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'一车间');
  } else {
    assert.ok(await fieldCopy.evaluate(el=>getComputedStyle(el).opacity==='1' && el.offsetHeight>=40));
    await fieldCopy.tap();
    await report.getByText('已复制值',{exact:true}).waitFor();
  }
  if (process.env.BUI_SHOTS) {
    await page.locator('[data-business-card=fields]').scrollIntoViewIfNeeded();
    await page.screenshot({path:join(process.env.BUI_SHOTS,'fields.png')});
  }
  const inlineShift = dashboard.getByRole('combobox',{name:'班次',exact:true});
  const shiftSheet = page.getByRole('dialog',{name:'选择班次',exact:true});
  const openShiftSheet = async trigger => {
    await trigger.tap();
    const list = shiftSheet.getByRole('listbox');
    await list.getByRole('option',{name:'晚班',exact:true,selected:true}).waitFor();
    await list.getByRole('option',{name:'早班',exact:true}).waitFor();
    await page.waitForFunction(el => {
      const rect = el.getBoundingClientRect();
      return rect.top > 0 && Math.abs(rect.bottom - window.innerHeight) <= 1;
    },await shiftSheet.elementHandle(),{timeout:3000});
  };
  await inlineShift.waitFor();
  await choose(dashboard,'晚班');
  if (narrow) {
    await openShiftSheet(inlineShift);
    await button(shiftSheet,'关闭').tap();
    await shiftSheet.waitFor({state:'hidden'});
    await waitForFocus(inlineShift);
    assert.equal(await inlineShift.textContent(),'晚班');
  }
  await dashboard.getByRole('checkbox').check();
  await dashboard.getByText('符合条件 1 条，共 3 条').waitFor();
  assert.equal(await dashboard.locator('tbody tr').count(),1);
  await checkScrollableTable(dashboard);
  assert.deepEqual(await dashboard.locator('tbody td').allTextContents(),['焊接','晚班','异常','12']);
  await dashboard.getByRole('button',{name:'焊接: 12'}).click();
  await dashboard.getByRole('button',{name:'三: 4'}).click();
  await dashboard.getByRole('button',{name:'晚班: 20'}).waitFor();
  if (!narrow) {
    await click(dashboard,'复制表格');
    await dashboard.getByText('已复制全部行').waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()),'工序\t班次\t状态\t件数\n焊接\t晚班\t异常\t12');
    const mixed = page.locator('[data-business-assistant]').filter({hasText:'班次分析'});
    await click(mixed,'复制');
    await mixed.getByText('已复制',{exact:true}).waitFor();
    const markdown = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(markdown,/生产日报.*A17/s);
    assert.doesNotMatch(markdown,/openui|FilterTable|root =/);
  }
  await expandCard(dashboard);
  if (!narrow) await click(surface('sidebar'),'全屏');
  assert.equal(await surface('fullscreen').getByRole('checkbox').isChecked(),true);
  const shift = surface('fullscreen').getByRole('combobox');
  assert.equal(await shift.textContent(),'晚班');
  if (narrow) await openShiftSheet(shift);
  else {
    await shift.press('Enter');
    await surface('fullscreen').locator('xpath=ancestor::dialog').getByRole('listbox').waitFor();
  }
  if (process.env.BUI_SHOTS) await page.screenshot({path:join(process.env.BUI_SHOTS,'select.png')});
  await page.keyboard.press('Escape');
  await page.getByRole('listbox').waitFor({state:'hidden'});
  if (narrow) await shiftSheet.waitFor({state:'hidden'});
  await waitForFocus(shift);
  assert.equal(await shift.textContent(),'晚班');
  if (narrow) {
    await openShiftSheet(shift);
    await shiftSheet.getByRole('option',{name:'晚班',exact:true}).tap();
    await shiftSheet.waitFor({state:'hidden'});
    await waitForFocus(shift);
  }
  assert.equal(await surface('fullscreen').getByRole('button',{pressed:true}).count(),2);
  const trend = surface('fullscreen').getByRole('figure',{name:'五日异常'});
  await checkChartDownload(trend,'line');
  await click(trend,'查看数据表');
  await trend.getByRole('table').getByText('三',{exact:true}).waitFor();
  await checkScrollableTable(trend);
  if (process.env.BUI_SHOTS) await trend.screenshot({path:join(process.env.BUI_SHOTS,'trend.png')});
  await click(trend,'收起数据表');
  await surface('fullscreen').locator('.bui-body').evaluate(el => el.scrollTo(0,0));
  if (process.env.BUI_SHOTS) await page.screenshot({path:join(process.env.BUI_SHOTS,'dashboard.png')});
  if (narrow) {
    await page.keyboard.press('Escape');
    await waitForInline(dashboard);
  } else await returnToCard(dashboard);
  await dashboard.getByRole('button',{name:'三: 4',pressed:true}).waitFor();
  assert.equal(await inlineShift.textContent(),'晚班');
  assert.equal(await dashboard.getByRole('checkbox').isChecked(),true);
  await choose(dashboard,'早班');
  await dashboard.getByText(/没有符合条件的记录/).waitFor();
  assert.equal(await dashboard.locator('tbody tr').count(),0);
  console.log('Cards: Markdown fields, chart selection, nested selector, focus and empty filters OK');
  await exerciseCharts();
  const onlyCard = page.locator('.bui-reply').filter({has:page.locator('[data-chart-kind=stacked-bar]')});
  assert.equal(await onlyCard.evaluate(el=>getComputedStyle(el).borderTopWidth),'0px');
  console.log('Charts: PNG pixels, baseline, 80 categories, legend filters and sorting across positions OK');
  await chat('demo-files');
  const delivery = page.locator('.bui-turn').filter({hasText:'demo-files'});
  const deliveryReply = delivery.locator('.bui-reply');
  const delivered = deliveryReply.locator('[data-business-file]');
  await deliveryReply.locator('[data-business-assistant]:not([data-streaming])').waitFor();
  await page.locator('.bui-progress').waitFor({state:'hidden'});
  await delivered.getByRole('button',{name:/report\.txt.*打开文件/}).waitFor();
  assert.ok(await deliveryReply.evaluate(el => parseFloat(getComputedStyle(el).borderWidth) > 0 &&
    el.scrollWidth <= el.clientWidth && !el.querySelector('[data-business-user]')));
  assert.equal(await delivered.count(),2);
  for (const [name,kind] of [['summary.xlsx','tabular'],['report.txt','doc']]) {
    const tile = delivered.locator(`[data-business-card=file][data-file-kind=${kind}]`);
    await tile.getByText(name,{exact:true}).waitFor();
    await tile.getByText('打开文件',{exact:true}).waitFor();
  }
  const processList = deliveryReply.locator('.bui-process');
  const summary = processList.locator('.bui-disclosure');
  await summary.filter({hasText:'处理过程 · 已完成 2 步'}).waitFor();
  assert.equal(await summary.getAttribute('aria-expanded'),'false');
  await summary.click();
  await processList.getByRole('button',{name:'检查 present',exact:true}).nth(1).waitFor();
  assert.deepEqual(await processList.locator('li code').allTextContents(),['present','present']);
  assert.doesNotMatch(await processList.innerText(),/summary\.xlsx|report\.txt/);
  await summary.click();
  await processList.getByRole('list').waitFor({state:'hidden'});
  if (process.env.BUI_SHOTS) await delivery.screenshot({path:join(process.env.BUI_SHOTS,'delivery.png')});
  await delivered.getByRole('button',{name:/summary\.xlsx.*打开文件/}).click();
  await page.locator('[data-excel-preview]').waitFor();
  if (process.env.BUI_SHOTS) await page.screenshot({path:join(process.env.BUI_SHOTS,'original.png')});
  await page.locator('[data-sidebar-right-panel] [data-dockkit-tab-close]:visible').click();
  await page.locator('[data-excel-preview]').waitFor({state:'detached'});
  console.log('Flow: two tool calls, file cards and native Excel preview OK');
  await stop();
  await boot([]);
  await page.getByText('demo-files',{exact:true}).last().waitFor();
  await page.locator('[data-chat-call-id]').last().waitFor({state:'attached'});
  assert.equal(await mode().count(),0);
  assert.equal(await page.locator('[data-business-turn],[data-business-ui-position]').count(),0);
  assert.equal(hash(archive),digest);
  await stop();
  await boot([engine]);
  const restoredDelivery = page.locator('.bui-turn').filter({hasText:'demo-files'});
  await restoredDelivery.locator('[data-business-file]').getByText('summary.xlsx',{exact:true}).waitFor();
  await restoredDelivery.locator('[data-business-file]').getByText('report.txt',{exact:true}).waitFor();
  await restoredDelivery.getByText('处理过程 · 已完成 2 步',{exact:true}).waitFor();
  console.log('Flow: disabled-engine native history and restored delivery OK');
  const current = page.locator('[data-conversation-session]').first();
  const original = await current.getAttribute('data-conversation-session');
  const firstReply = page.locator('.bui-turn').filter({hasText:'plain-markdown'}).first();
  await firstReply.locator('table').waitFor();
  await mode().click();
  await page.locator('[data-turn-tail]').first().getByRole('button',{name:'在新对话中分支'}).click();
  await page.waitForFunction(id => {
    const next = document.querySelector('[data-conversation-session]')?.getAttribute('data-conversation-session');
    return next && next !== id;
  },original);
  await mode().click();
  await firstReply.locator('table').waitFor();
  assert.equal(await page.locator('[data-business-user]').count(),1);
  console.log('Flow: native fork and return to Business UI OK');
  if (!narrow) {
    for (let i = 0; i < 26; i++) {
      const prompt = `history-${100+i}`;
      await chat(prompt);
      await page.locator('.bui-turn').filter({hasText:prompt}).locator('[data-business-assistant] .bui-copy').waitFor();
    }
    await page.reload();
    const earlier = page.locator('[data-chat-history] button');
    await earlier.waitFor();
    await earlier.click();
    await firstReply.locator('table').waitFor();
    const prompts = await page.locator('[data-business-user] [data-message-bubble]').allTextContents();
    assert.deepEqual(prompts,['plain-markdown',...Array.from({length:26},(_,i)=>`history-${100+i}`)]);
    const middle = page.getByText('history-110',{exact:true}).last();
    const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await settle();
    await page.mouse.move(660,340);
    await page.mouse.wheel(0,(await middle.boundingBox()).y - 250);
    await page.waitForFunction(() => {
      const el = [...document.querySelectorAll('[data-business-user] [data-message-bubble]')][11];
      return el && Math.abs(el.getBoundingClientRect().top - 250) < 16;
    });
    const offset = (await middle.boundingBox()).y;
    await mode().click();
    await native().first().waitFor({state:'attached'});
    await settle();
    const nativeOffset = (await middle.boundingBox()).y;
    assert.ok(nativeOffset >= 0 && nativeOffset < 590, `same source remains visible in original mode at ${nativeOffset}`);
    await mode().click();
    await page.locator('[data-business-user]').first().waitFor();
    await settle();
    const restored = (await middle.boundingBox()).y;
    assert.ok(Math.abs(restored - offset) < 10, `position before ${offset}, original ${nativeOffset}, restored ${restored}`);
    console.log('Flow: history prepend, reading position and 27 ordered messages OK');
    await chat('stream-stop');
    const live = page.locator('[data-business-assistant][data-streaming=true]');
    await live.waitFor();
    await page.mouse.move(660,340);
    const beforeScroll = (await middle.boundingBox()).y;
    await page.mouse.wheel(0,-1800);
    // Playwright dispatches wheel input before Chromium has applied the scroll.
    await page.waitForFunction(before => {
      const el = document.querySelectorAll('[data-business-user] [data-message-bubble]')[11];
      return el && el.getBoundingClientRect().top > before + 10;
    },beforeScroll);
    await settle();
    const prior = (await middle.boundingBox()).y;
    const initialLength = (await live.textContent()).length;
    await page.waitForFunction(length => (document.querySelector('[data-business-assistant][data-streaming=true]')?.textContent.length ?? 0) > length + 600,initialLength);
    assert.ok(Math.abs((await middle.boundingBox()).y - prior) < 10, 'stream must not steal scroll');
    await page.getByRole('button',{name:'停止生成'}).first().click();
    await page.locator('.bui-progress').waitFor({state:'hidden'});
    await chat('demo-split');
    await page.locator('.bui-turn').filter({hasText:'demo-split'}).locator('[data-business-assistant]:not([data-streaming])').first().waitFor();
    await page.locator('.bui-progress').waitFor({state:'hidden'});
    await mode().click();
    await native().first().waitFor({state:'attached'});
    await page.getByRole('button',{name:/1 个子智能体/}).click();
    const subagents = page.getByRole('tree',{name:'子智能体会话'});
    await subagents.getByText('核对会话分屏',{exact:true}).hover();
    await subagents.getByRole('button',{name:/在侧边栏打开/}).click();
    const side = page.locator('[data-sidebar-chat]');
    await side.locator('[data-slot="conversation.chat.node"]').first().waitFor({state:'attached'});
    await mode().first().click();
    await side.getByText('独立的子会话正文',{exact:true}).waitFor();
    await mode().first().click();
    await side.locator('[data-slot="conversation.chat.node"]').first().waitFor({state:'attached'});
    assert.equal(await page.locator('[data-business-assistant]').count(),0);
    await mode().first().click();
    await side.getByText('独立的子会话正文',{exact:true}).waitFor();
    assert.equal(await side.locator('[data-business-assistant]').getByRole('button',{name:'复制',exact:true}).count(),0);
    await page.locator('[data-business-user]').filter({hasText:'demo-split'}).first().waitFor();
    console.log('Flow: split-session switch and reading during generation OK');
  }
}

try {
  mkdirSync(work);
  model.listen(0,'127.0.0.1');
  await once(model,'listening');
  env.DEEPSEEK_BASE_URL = `http://127.0.0.1:${model.address().port}`;
  run('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1',
    '-subj','/CN=workbench.bui.test','-addext','subjectAltName=DNS:workbench.bui.test'],{stdio:'ignore'});
  // Match a managed web workspace even when the test runner has a desktop opener.
  writeFileSync(overlay,`- id: workspace-controller\n  config:\n    documentsDirectory: ${JSON.stringify(work)}\n- id: session-controller\n  config:\n    nativeOpen: false\n`);
  run(dsh,['web','--patch',overlay,'--dump-config'],{cwd:work,env});
  base = readJSON(join(profile,'package.json'));
  const ws = join(work,'deepseek-harness/default-workspace');
  mkdirSync(ws,{recursive:true});
  writeFileSync(join(ws,'summary.xlsx'),buildTableXlsx(['项目','件数'],[['已完成',12],['待复核',3]]));
  writeFileSync(join(ws,'report.txt'),'已完成 12 件，待复核 3 件。\n');
  const chromiumBrowser = await chromium.launch({headless:!dev,channel:process.env.CHROME_CHANNEL || 'chrome',args:[
    '--no-proxy-server','--host-resolver-rules=MAP workbench.bui.test 127.0.0.1, MAP * ~NOTFOUND']});
  browser = await chromiumBrowser.newContext({locale:'zh-CN',ignoreHTTPSErrors:true,
    ...(narrow && {viewport:{width:390,height:844},isMobile:true,hasTouch:true,colorScheme:'dark'})});
  await browser.route('**/*',route=>new URL(route.request().url()).origin===app?route.continue():route.abort());
  if (dev) await develop();
  else {
    await checkControls(browser);
    await checkActions(browser);
    await exercise();
    assert.deepEqual(errors,[]);
    console.log('PASS: isolated Business UI acceptance');
  }
} catch(error) {
  if (page && !page.isClosed()) {
    console.error((await page.locator('body').innerText()).slice(-1200));
    if (process.env.BUI_SHOTS) await page.screenshot({path:join(process.env.BUI_SHOTS,'failure.png')});
  }
  console.error(errors);
  throw error;
} finally {
  await stop();
  await browser?.browser()?.close();
  model.close();
  rmSync(temp,{recursive:true,force:true});
}
