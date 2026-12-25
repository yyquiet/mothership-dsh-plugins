// Isolated DSH profiles only. Acceptance uses archives; dev uses source copies.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { buildDevPackage, clientFiles, watchSources } from '../../scripts/dev-build.mjs';
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTableXlsx } from '../../src/xlsx-export.ts';
import { conversationCalls, dashboardSkill, developmentPrompt, model, submittedReply, suggestionsSkill } from './model.mjs';
import { checkChartDownload, checkScrollableTable, exerciseCharts, checkDenseLines } from './charts.mjs';
import { checkControls } from './controls.mjs';
import { checkActions } from './actions.mjs';
import { checkChartEdges } from './chart-edges.mjs';
import { checkPrototype } from './prototype.mjs';
import { checkImageCard } from './image-card.mjs';
import { checkTranscript } from './transcript.mjs';
import { checkUpdates } from './updates.mjs';
import { workbenchUrl } from './streams.mjs';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

const dev = process.argv.includes('--dev');
const updates = !dev && process.argv.includes('--updates');
const narrow = !updates && process.env.BUI_NARROW === '1';
const src = fileURLToPath(new URL('../../', import.meta.url));
const host = resolve(process.env.MOTHERSHIP_DIR || join(src, '../../mothership'));
const dsh = join(host, 'packages/local-workbench-launcher/node_modules/.bin/dsh');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const temp = mkdtempSync(join(tmpdir(), 'dsh-bui-'));
const cert = join(temp, 'cert.pem'), key = join(temp, 'key.pem');
const primary = workbench(temp,dev ? 18622 : 18632,narrow);
const benches = updates ? [primary,workbench(join(temp,'touch'),18633,true)] : [primary];
const {profile,work,app} = primary;
const engine = '@local/business-ui';
const installed = join(profile,'node_modules',engine);
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const readJSON = file => JSON.parse(readFileSync(file, 'utf8'));
const writeJSON = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2));
const run = (cmd, args, options={}) => execFileSync(cmd, args, { encoding:'utf8', ...options });
let chromiumBrowser, browser, page;
const errors = [];

function workbench(home, port, touch) {
  const work = join(home,'documents');
  return {work,touch,app:`https://workbench.bui.test:${port}`,profile:join(home,'dsh/profiles/web'),
    ws:join(work,'deepseek-harness/default-workspace'),overlay:join(home,'local.yml'),
    env:{HOME:home,PATH:process.env.PATH,LANG:'zh_CN.UTF-8',DSH_HOME:join(home,'dsh'),
      DSH_TELEMETRY_DISABLED:'1',DEEPSEEK_API_KEY:'offline-fixture'}};
}

function prepare(bench) {
  const {work,overlay,env,profile,ws} = bench;
  mkdirSync(work,{recursive:true});
  env.DEEPSEEK_BASE_URL = `http://127.0.0.1:${model.address().port}`;
  // Match a managed web workspace even when the test runner has a desktop opener.
  writeFileSync(overlay,`- id: workspace-controller\n  config:\n    documentsDirectory: ${JSON.stringify(work)}\n- id: session-controller\n  config:\n    nativeOpen: false\n`);
  run(dsh,['web','--patch',overlay,'--dump-config'],{cwd:work,env});
  bench.base = readJSON(join(profile,'package.json'));
  mkdirSync(ws,{recursive:true});
}

async function openContext(bench, feedOrigin) {
  const context = await chromiumBrowser.newContext({locale:'zh-CN',ignoreHTTPSErrors:true,
    ...(bench.touch && {viewport:{width:390,height:844},isMobile:true,hasTouch:true,colorScheme:'dark'})});
  const allowed = new Set([bench.app]);
  if (feedOrigin) allowed.add(feedOrigin);
  await context.route('**/*',route=>allowed.has(new URL(route.request().url()).origin)?route.continue():route.abort());
  bench.context = context;
  if (bench === primary) browser = context;
}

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
        if (!primary.child) throw error;
        console.error('构建失败，保留上一版工作台。',error.message);
        return;
      }
      if (changed) return publishClient(stage);
      await stop();
      mkdirSync(join(profile,'node_modules/@local'),{recursive:true});
      rmSync(installed,{recursive:true,force:true});
      renameSync(stage,installed);
      primary.base.dependencies[engine] = `file:${src}`;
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
        await waitForIdle();
        console.log(`${command} 回复已完成。`);
      }
    }
  } finally {
    input?.close();
    await watcher.close();
  }
}

function packBundle(name, cwd) {
  const filename = run('npm',['pack','--ignore-scripts','--silent','--pack-destination',temp],{cwd}).trim();
  const archive = join(temp,filename);
  run('bun',['-e', `import {inspectPluginArchive} from './packages/plugins/src/services/archive.ts';
    import {pluginCompatibility as compatibility} from './packages/dsh-integration/plugin-compatibility.ts';
    await inspectPluginArchive(await Bun.file(process.argv[1]).bytes(), {compatibility, dshVersion:compatibility.dshVersion})`,archive], {cwd:host});
  for (const {profile,base} of benches) {
    const dest = join(profile,'node_modules',name);
    mkdirSync(dest,{recursive:true});
    run('tar',['-xzf',archive,'--strip-components=1','-C',dest]);
    assert.equal(readJSON(join(dest,'package.json')).name,name);
    base.dependencies[name] = `file:${archive}`;
  }
  console.log('archive OK:',name);
  return archive;
}

function pack() {
  const archive = packBundle(engine,src);
  const notices = readFileSync(join(installed,'THIRD_PARTY_NOTICES.txt'),'utf8');
  for (const pkg of ['fflate', 'micromark', 'mdast-util-from-markdown', '@radix-ui/react-primitive']) {
    assert.ok(notices.includes('\n' + pkg + '@'), `Missing bundled license for ${pkg}`);
  }
  return {archive,digest:hash(archive)};
}

async function stop() {
  await Promise.all(benches.map(async ({page,child}) => {
    if (page && !page.isClosed()) await page.close();
    if (child?.exitCode === null && child.signalCode === null) {
      const done = once(child,'exit');
      child.kill('SIGTERM');
      await done;
    }
  }));
}

async function boot(names, bench = primary) {
  const {base,profile,work,env,overlay,app,context} = bench;
  const manifest = { ...base, dsh:{ profile:{ bundles:[...base.dsh.profile.bundles,...names] } } };
  writeJSON(join(profile,'package.json'),manifest);
  const child = bench.child = spawn(dsh,['web','--patch',overlay,'--host','127.0.0.1','--port',new URL(app).port,'--no-open',
    '--public-url',app,'--tls-cert',cert,'--tls-key',key,'--trusted-host',new URL(app).host],{cwd:work,env});
  createInterface({input:child.stderr}).on('line',line=>console.error(line.replace(/https?:\/\/\S+/g,'[local URL]')));
  const url = await workbenchUrl(child, app);
  bench.page = await context.newPage();
  if (bench === primary) page = bench.page;
  await onboard(bench.page,url);
  console.log('boot OK:', names.join(', ') || 'native');
}

async function onboard(page, url) {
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
}

// The waiting indicator disappears on the first visible chunk, not at turn end.
function waitForIdle(target = page) {
  return target.getByRole('button',{name:'停止生成'}).first().waitFor({state:'hidden'});
}

async function chat(prompt, target = page) {
  const input = target.locator('[data-conversation-session] [contenteditable=true]').first();
  await target.getByText(/DeepSeek-V4/).first().waitFor();
  await waitForIdle(target);
  await input.fill(prompt);
  await input.getByText(prompt,{exact:true}).first().waitFor();
  await target.getByRole('button',{name:'发送消息',exact:true}).click();
  await input.getByText(prompt,{exact:true}).first().waitFor({state:'hidden'});
  await target.getByText(prompt,{exact:true}).last().waitFor();
}

const surface = (name,target = page) => target.locator(`[data-business-ui-position=${name}]`);
const button = (area,name) => area.getByRole('button',{name,exact:true});
const click = (area,name) => button(area,name).click();
const waitForFocus = trigger => trigger.and(trigger.page().locator(':focus')).waitFor({timeout:3000});

async function expandCard(card, desktopPosition = 'sidebar', touch = narrow) {
  const page = card.page();
  if (!touch) {
    await click(card,desktopPosition === 'sidebar' ? '在右侧栏打开' : '全屏');
    return surface(desktopPosition,page);
  }
  assert.equal(await card.getByRole('button',{name:/^(在右侧栏打开|全屏)$/}).count(),0);
  await button(card,'查看详情').tap();
  const full = surface('fullscreen',page);
  await button(full,'返回').waitFor();
  assert.equal(await full.getByRole('button',{name:/^(退出全屏|收起)$/}).count(),0);
  assert.equal(await surface('sidebar',page).count(),0);
  return full;
}

async function waitForInline(card) {
  await surface('fullscreen',card.page()).waitFor({state:'hidden'});
  await waitForFocus(button(card,'查看详情'));
  assert.equal(await surface('sidebar',card.page()).count(),0);
}

async function returnToCard(card, desktopPosition = 'sidebar', touch = narrow) {
  const page = card.page();
  if (touch) {
    await button(surface('fullscreen',page),'返回').tap();
    await waitForInline(card);
  } else {
    await click(surface('fullscreen',page),'退出全屏');
    if (desktopPosition === 'sidebar') await click(surface('sidebar',page),'收起');
  }
}

async function expectSuggestions(turn, labels) {
  const group = turn.locator(':scope > div.bui-suggestions[role=group][aria-label="推荐回复"]:last-child');
  await group.waitFor();
  assert.equal(await page.locator('.bui-suggestions').count(),1);
  assert.deepEqual(await group.locator('button').allTextContents(),labels);
  const body = await turn.locator('.bui-reply').allTextContents();
  assert.ok(body.length && ['suggested-replies', ...labels].every(label => !body.some(part => part.includes(label))));
  assert.ok(await group.evaluate(el => el.parentElement.scrollWidth <= el.parentElement.clientWidth &&
    el.scrollWidth <= el.clientWidth && [...el.querySelectorAll('button')].every(node =>
      node.clientWidth > 0 && node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight)));
  return group;
}

async function checkSuggestions(editor, users, upload) {
  const before = conversationCalls;
  await chat('demo-suggestions');
  const turn = page.locator('.bui-turn').filter({hasText:'demo-suggestions'});
  await turn.locator('[data-business-assistant]:not([data-streaming])').waitFor();
  assert.deepEqual(suggestionsSkill,{catalog:true,systemGuidance:false,loaded:true});
  assert.equal(await turn.locator('.bui-process').count(), 0);
  const labels = ['分析异常原因','对比昨日数据','按班次列出各工序的异常数量并生成整改建议'];
  const group = await expectSuggestions(turn,labels);
  const choice = button(group,labels[1]);
  if (narrow) {
    const rows = await group.locator('button').evaluateAll(items => items.map(el => el.getBoundingClientRect().top));
    assert.ok(rows[2] > rows[0], 'Long suggestions wrap on a narrow screen');
  } else {
    await button(group,labels[0]).focus();
    await page.keyboard.press('Tab');
    await waitForFocus(choice);
  }
  if (process.env.BUI_SHOTS) await turn.screenshot({path:join(process.env.BUI_SHOTS,'suggestions.png')});
  const draft = '这是尚未发送的草稿';
  await editor.fill(draft);
  const quote = editor.locator('[data-composer-quote]');
  if (!narrow) {
    const mode = page.getByRole('button',{name:'Business UI 会话显示'});
    await mode.click();
    await page.locator('[data-slot="conversation.chat.node"] strong').filter({hasText:'普通内容'}).dblclick();
    await page.locator('[data-text-interaction-surface] button').click();
    await quote.waitFor();
    await mode.click();
    await group.waitFor();
  }
  const draftBefore = await editor.innerText();
  assert.ok(draftBefore.includes(draft));
  await upload();
  const attachments = page.locator('button[aria-label*="notes.txt"], img[alt="table.png"], img[alt="pixel.png"]');
  await attachments.nth(2).waitFor({state:'attached'});
  const prior = await users.count();
  assert.equal(conversationCalls - before,2, 'Only the skill call and its final answer are needed');
  if (narrow) await choice.tap();
  else await choice.dblclick();
  const next = page.locator('.bui-turn').filter({has:page.locator('[data-business-user]').filter({hasText:labels[1]})});
  await next.getByText('昨日有 10 件异常，今天增加了 2 件。',{exact:true}).waitFor();
  await expectSuggestions(next,['对比两天的异常率']);
  assert.equal(conversationCalls - before,3);
  assert.deepEqual(submittedReply,[{type:'text',text:labels[1]}]);
  assert.equal(await users.count(),prior + 1);
  assert.deepEqual(await next.locator('[data-message-bubble]').allTextContents(),[labels[1]]);
  assert.equal(await next.locator('[data-business-user] img,[data-business-user] [title="notes.txt"]').count(),0);
  assert.equal(await editor.innerText(),draftBefore);
  if (!narrow) assert.equal(await quote.count(),1);
  assert.equal(await attachments.count(),3);
  assert.doesNotMatch(await turn.innerText(),/suggested-replies|对比昨日数据/);
  if (!narrow) {
    const answer = turn.getByRole('article',{name:'助手回复'});
    await click(answer,'复制');
    await answer.getByText('已复制',{exact:true}).waitFor();
    assert.equal((await page.evaluate(() => navigator.clipboard.readText())).trim(),'今日共生产 1,260 件，发现 12 件异常，主要集中在晚班焊接工序。');
  }
}

async function checkReplyFrame(turn, custom) {
  const frame = turn.locator(':scope > .bui-reply');
  await frame.getByText('本班日报已交付。',{exact:true}).waitFor();
  assert.equal(await turn.locator('.bui-reply').count(),1);
  assert.equal(await frame.locator('.bui-process').count(),1);
  assert.equal(await frame.locator('[data-business-file]').count(),1);
  assert.equal(await frame.getByRole('heading',{name:'日报交付'}).count(),custom ? 1 : 0);
  assert.equal(await frame.locator('[data-business-ui-position=inline]').count(),custom ? 1 : 0);
  assert.equal(await frame.locator('.bui-assistant-icon:visible').count(),0);
  assert.equal(await frame.locator('.bui-answer').evaluate(el => getComputedStyle(el).borderTopWidth),'0px');
  assert.ok(await frame.evaluate(el => {
    const box = el.getBoundingClientRect();
    return parseFloat(getComputedStyle(el).borderTopWidth) > 0 && el.scrollWidth <= el.clientWidth &&
      [...el.querySelectorAll('.bui-process,h2,[data-business-file],.bui-card,.bui-answer')].every(child => {
        const rect = child.getBoundingClientRect();
        return rect.top >= box.top && rect.bottom <= box.bottom && rect.left >= box.left && rect.right <= box.right;
      });
  }), 'All reply content must fit inside one visible frame');
  const group = await expectSuggestions(turn,['对比上个班次']);
  const box = await frame.boundingBox();
  assert.ok((await group.boundingBox()).y >= box.y + box.height);
}

async function checkDevelopment(ws) {
  pack();
  const name = '@local/shift-report';
  const copy = join(ws,'shift-report');
  cpSync(join(installed,'skills/business-ui-development/template'),copy,{recursive:true});
  writeFileSync(join(ws,'shift-report.csv'),'班次,产量\n早班,760\n');
  await boot([engine]);
  await chat(developmentPrompt);
  const answer = page.locator('[data-business-assistant]:not([data-streaming])').last();
  await answer.waitFor();
  assert.equal((await answer.innerText()).trim(),'已读取接入指南、类型和日报卡模板。');
  await chat('交付班次日报');
  const files = page.getByRole('button',{name:/shift-report\.csv.*打开文件/});
  await files.first().waitFor();
  await waitForIdle();
  assert.equal(await button(page,'查看坐标').count(),0);
  await stop();
  packBundle(name,copy);
  await boot([name,engine]);
  const card = surface('inline').filter({hasText:'班次日报'}).first();
  await button(card,'查看坐标').waitFor();
  await page.getByRole('button',{name:/shift-report\.csv.*打开文件/}).waitFor();
  await page.getByRole('heading',{name:'日报交付'}).waitFor();
  await checkReplyFrame(page.locator('.bui-turn').last(),true);
  if (narrow) await button(card,'查看坐标').tap();
  else await button(card,'查看坐标').press('Enter');
  const coords = /^交付坐标：\d+:\d+$/;
  await card.getByText(coords).waitFor();
  const area = await expandCard(card);
  await area.getByText(coords).waitFor();
  if (!narrow) {
    await click(area,'全屏');
    await surface('fullscreen').getByText(coords).waitFor();
  }
  await returnToCard(card);
  await card.getByText(coords).waitFor();
  await chat('交付班次日报');
  await button(page,'查看坐标').waitFor();
  assert.equal(await button(page,'收起坐标').count(),1);
  assert.equal(await page.getByRole('button',{name:/shift-report\.csv.*打开文件/}).count(),2);
  const latest = page.locator('.bui-turn').last();
  await checkReplyFrame(latest,true);
  if (process.env.BUI_SHOTS) await latest.screenshot({path:join(process.env.BUI_SHOTS,'development.png')});
  await stop();
  await boot([engine]);
  await page.getByRole('button',{name:/shift-report\.csv.*打开文件/}).nth(1).waitFor();
  assert.equal(await page.getByRole('heading',{name:'日报交付'}).count(),0);
  await checkReplyFrame(page.locator('.bui-turn').last(),false);
  assert.deepEqual(errors,[]);
  console.log('PASS: installed skill resources, standalone card, independent deliveries and fallback');
}

async function exercise(originalWorkbook) {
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
  assert.equal(await page.locator('.bui-progress').count(),0, 'waiting indicator remained during streaming');
  assert.equal(await page.locator('[data-business-assistant][data-streaming=true] [data-text-interaction-source]').count(),0);
  await page.getByRole('button',{name:'停止生成'}).first().click();
  await waitForIdle();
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
  const question = page.locator('.bui-turn').filter({hasText:'demo-question'});
  await question.getByText('请先选择范围。',{exact:true}).waitFor();
  assert.doesNotMatch(await question.innerText(), /不应代替回答|suggested-replies/);
  assert.equal(await page.locator('.bui-suggestions').count(),0);
  await page.getByRole('radio',{name:'仅本批次'}).click();
  await page.getByRole('button',{name:/^提交/}).click();
  await page.locator('[data-business-questions]').filter({hasText:'仅本批次'}).waitFor();
  await waitForIdle();
  assert.equal(await page.locator('.bui-suggestions').count(),0);
  await chat('demo-approval');
  await waiting.waitFor();
  await page.locator('.bui-turn').filter({hasText:'demo-approval'}).getByText(/不能替代审批/).first().waitFor();
  assert.equal(await page.locator('.bui-suggestions').count(),0);
  await page.getByRole('button',{name:'拒绝',exact:true}).click();
  await waiting.waitFor({state:'hidden'});
  await waitForIdle();
  const rejected = page.locator('.bui-turn').filter({hasText:'demo-approval'});
  assert.doesNotMatch(await rejected.innerText(),/declined\.txt/);
  assert.equal(await rejected.locator('.bui-reply').evaluate(el=>getComputedStyle(el).borderTopWidth),'0px');
  assert.ok(!existsSync(join(work,'deepseek-harness/default-workspace/declined.txt')));
  await chat('demo-retry');
  await page.locator('[data-chat-flow-kind=turn-error]').last().waitFor();
  await page.getByRole('button',{name:'继续生成',exact:true}).click();
  await page.getByText('已请求继续生成',{exact:true}).waitFor();
  await page.locator('.bui-turn').last().getByText('Local fixture complete.',{exact:true}).waitFor();
  await waitForIdle();
  const fileInput = page.locator('input[type=file]').first();
  await checkSuggestions(editor,users,() => fileInput.setInputFiles([
    {name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('local attachment')},
    {name:'table.png',mimeType:'image/png',buffer:gridImage},
    {name:'pixel.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')},
  ]));
  await chat('demo-upload');
  await users.last().getByText(/notes.txt/).first().waitFor();
  await users.last().locator('img').nth(1).waitFor();
  assert.deepEqual(await users.last().locator('img,[title="notes.txt"]').evaluateAll(items =>
    items.map(item => item.title || item.alt)), ['notes.txt', '会话图片 1', '会话图片 2']);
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
  await waitForIdle();
  const checkRichTable = async area => {
    const table = area.locator('table').filter({hasText:'作废'});
    await table.locator('a[href="https://example.org/abc"]').waitFor();
    assert.equal(await table.locator('del').innerText(), '作废');
    const plain = area.locator('table').filter({hasText:'计划人数'});
    await plain.locator('td').filter({hasText:'3~5 人，6~8 人'}).waitFor();
    assert.equal(await plain.locator('a,del').count(), 0);
    if (area === answers) await plain.getByRole('button', {name:'目录'}).waitFor();
  };
  await checkRichTable(answers);
  assert.equal(await page.locator('.bui-suggestions').count(),0);
  await mode().click();
  await native().first().waitFor({state:'attached'});
  await checkRichTable(page);
  await native().filter({hasText:'对比两天的异常率'}).first().waitFor({state:'attached'});
  await mode().click();
  await checkRichTable(answers);
  await answers.getByText(/昨日有 10 件异常/).waitFor();
  assert.equal(await page.locator('.bui-suggestions').count(),0);
  assert.equal(await answers.filter({hasText:'对比两天的异常率'}).count(),0);
  console.log('Suggestions: on-demand skill, one text submission, draft attachments, copy and native history OK');
  console.log('Flow: question, approval rejection, retry, attachment order and native GFM parity OK');
  await chat('demo-ui');
  await page.getByText('Isolated card',{exact:true}).nth(1).waitFor();
  await waitForIdle();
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
  await waitForIdle();
  assert.deepEqual(dashboardSkill, { catalog:true, systemGuidance:false, loaded:true });
  const report = dashboard.locator('xpath=ancestor::section[@data-business-turn]');
  assert.ok(await report.locator('.bui-reply').evaluate(el=>parseFloat(getComputedStyle(el).borderTopWidth)>0 && el.scrollWidth<=el.clientWidth));
  assert.equal(await report.locator('.bui-process').count(), 0);
  assert.doesNotMatch(await report.innerText(),/openui-views|FilterTable\(|处理过程/);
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
  await exerciseCharts({page, chat, surface, click, expandCard, returnToCard, narrow});
  const onlyCard = page.locator('.bui-reply').filter({has:page.locator('[data-chart-kind=stacked-bar]')});
  assert.equal(await onlyCard.evaluate(el=>getComputedStyle(el).borderTopWidth),'0px');
  console.log('Charts: PNG pixels, baseline, 80 categories, legend filters and sorting across positions OK');
  await chat('demo-dense');
  await checkDenseLines(page, narrow);
  await chat('demo-nested');
  const nested = page.locator('.bui-turn').filter({hasText:'demo-nested'}).locator('[data-business-assistant]:not([data-streaming])');
  const item = nested.locator('ol[start="10"] li');
  await item.locator('[data-business-card=openui]').filter({hasText:'嵌套卡片'}).waitFor();
  await item.locator('strong').filter({hasText:'继续操作'}).waitFor();
  await nested.locator('[data-business-card=openui]').filter({hasText:'脚注卡片'}).waitFor();
  assert.deepEqual(await nested.locator('a[href="https://example.org/ref"]').allTextContents(),['前文','后文']);
  assert.doesNotMatch(await nested.innerText(), /root =/);
  await chat('demo-files');
  const delivery = page.locator('.bui-turn').filter({hasText:'demo-files'});
  const deliveryReply = delivery.locator('.bui-reply');
  const delivered = deliveryReply.locator('[data-business-file]');
  await deliveryReply.locator('[data-business-assistant]:not([data-streaming])').waitFor();
  await waitForIdle();
  await delivered.getByRole('button',{name:/report\.txt.*打开文件/}).waitFor();
  await deliveryReply.locator('[data-business-card=table]').getByText('待复核',{exact:true}).waitFor();
  await deliveryReply.locator('[data-business-card=openui]').getByText('交付总数',{exact:true}).waitFor();
  await expectSuggestions(delivery,['查看待复核记录']);
  const deliveryCalls = conversationCalls;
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
  // FortuneSheet draws on a canvas. Select A2 and A3 and verify the native formula bar;
  // an empty grid with NaN row heights still mounts the preview container.
  const excel = page.locator('[data-excel-preview]');
  const sheet = excel.locator('.fortune-sheet-container');
  for (const [y, text] of [[51,'已完成'],[72,'待复核']]) {
    await sheet.click({position:{x:75,y}});
    await excel.getByText(text,{exact:true}).first().waitFor();
  }
  if (process.env.BUI_SHOTS) await page.screenshot({path:join(process.env.BUI_SHOTS,'original.png')});
  if (!narrow) {
    await page.locator('[data-textpreview-path]').filter({hasText:'summary.xlsx'}).click({button:'right'});
    const [download] = await Promise.all([page.waitForEvent('download'),page.getByText('下载',{exact:true}).click()]);
    assert.equal(download.suggestedFilename(),'summary.xlsx');
    assert.ok(readFileSync(await download.path()).equals(originalWorkbook),'Native download must preserve the original workbook bytes');
    console.log('Excel: native preview context menu downloaded the byte-identical original');
  }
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
  await expectSuggestions(restoredDelivery,['查看待复核记录']);
  assert.equal(conversationCalls,deliveryCalls, 'Restoring suggestions must not invoke the model');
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
  assert.equal(await page.locator('.bui-suggestions').count(),0);
  console.log('Flow: native fork and return to Business UI OK');
  if (!narrow) {
    for (let i = 0; i < 26; i++) {
      const prompt = `history-${100+i}`;
      await chat(prompt);
      await page.locator('.bui-turn').filter({hasText:prompt}).locator('[data-business-assistant] .bui-copy').waitFor();
    }
    const latest = page.locator('.bui-turn').filter({hasText:'history-125'});
    await expectSuggestions(latest,['查看上一轮记录']);
    const historyCalls = conversationCalls;
    await page.reload();
    const earlier = page.locator('[data-chat-history] button');
    await earlier.waitFor();
    await earlier.click();
    await firstReply.locator('table').waitFor();
    await expectSuggestions(latest,['查看上一轮记录']);
    assert.equal(conversationCalls,historyCalls);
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
    assert.equal(await page.locator('.bui-suggestions').count(),0);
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
    await waitForIdle();
    assert.equal(await page.locator('.bui-suggestions').count(),0);
    await chat('demo-ui');
    const mainToggle = page.getByRole('checkbox',{name:'Local toggle'}).first();
    await mainToggle.check();
    await chat('demo-split');
    await page.locator('.bui-turn').filter({hasText:'demo-split'}).locator('[data-business-assistant]:not([data-streaming])').first().waitFor();
    await waitForIdle();
    await mode().click();
    await native().first().waitFor({state:'attached'});
    await page.getByRole('button',{name:/1 个子智能体/}).click();
    const subagents = page.getByRole('tree',{name:'子智能体会话'});
    await subagents.getByText('核对会话分屏',{exact:true}).hover();
    await subagents.getByRole('button',{name:/在侧边栏打开/}).click();
    const side = page.locator('[data-sidebar-chat]');
    await side.locator('[data-slot="conversation.chat.node"]').first().waitFor({state:'attached'});
    await mode().first().click();
    const childCard = side.locator('[data-business-ui-position=inline]').filter({hasText:'独立的子会话正文'});
    const childToggle = childCard.getByRole('checkbox',{name:'子会话选择'});
    await childToggle.waitFor();
    const childTurn = side.locator('.bui-turn').filter({hasText:'独立的子会话正文'});
    await expectSuggestions(childTurn,['继续核对子会话']);
    assert.equal(await childToggle.isChecked(),false);
    assert.equal(await mainToggle.isChecked(),true);
    assert.equal(await button(childCard,'在右侧栏打开').count(),0);
    await childToggle.check();
    await mainToggle.uncheck();
    const fullChild = await expandCard(childCard,'fullscreen');
    assert.equal(await fullChild.getByRole('checkbox',{name:'子会话选择'}).isChecked(),true);
    await returnToCard(childCard,'fullscreen');
    await waitForFocus(button(childCard,'全屏'));
    assert.equal(await childToggle.isChecked(),true);
    assert.equal(await mainToggle.isChecked(),false);
    if (process.env.BUI_SHOTS) await page.screenshot({path:join(process.env.BUI_SHOTS,'split.png')});
    await mode().first().click();
    await side.locator('[data-slot="conversation.chat.node"]').first().waitFor({state:'attached'});
    assert.equal(await page.locator('[data-business-assistant]').count(),0);
    await mode().first().click();
    await childToggle.waitFor();
    assert.equal(await childToggle.isChecked(),true);
    assert.equal(await mainToggle.isChecked(),false);
    assert.equal(await side.locator('[data-business-assistant]').getByRole('button',{name:'复制',exact:true}).count(),0);
    await page.locator('[data-business-user]').filter({hasText:'demo-split'}).first().waitFor();
    const childGroup = await expectSuggestions(childTurn,['继续核对子会话']);
    await button(childGroup,'继续核对子会话').press('Enter');
    await side.locator('[data-business-assistant]').getByText('子会话核对完成。',{exact:true}).waitFor();
    await side.locator('[data-business-user]').getByText('继续核对子会话',{exact:true}).waitFor();
    assert.equal(await page.locator('[data-business-user]').filter({hasText:'继续核对子会话'}).count(),1);
    assert.equal(await page.locator('.bui-suggestions').count(),0);
    console.log('Flow: split-session switch and reading during generation OK');
  }
}

function prepareWorkbook(ws) {
  const legacy = unzipSync(buildTableXlsx(['项目','件数'],[['已完成',12],['待复核',3]]));
  const sheetPath = 'xl/worksheets/sheet1.xml';
  const sheetXml = strFromU8(legacy[sheetPath]).replace(/<sheetFormatPr\b[^>]*\/>/, '');
  assert.doesNotMatch(sheetXml, /defaultRowHeight/);
  legacy[sheetPath] = strToU8(sheetXml);
  const originalWorkbook = zipSync(legacy);
  writeFileSync(join(ws,'summary.xlsx'),originalWorkbook);
  writeFileSync(join(ws,'report.txt'),'已完成 12 件，待复核 3 件。\n');
  return originalWorkbook;
}

async function exerciseUpdates() {
  pack();
  const name = '@local/shift-report';
  const copy = join(temp,'shift-report');
  cpSync(join(installed,'skills/business-ui-development/template'),copy,{recursive:true});
  const installation = () => benches.map(({profile}) => [hash(join(profile,'package.json')),
    ...[name,engine].flatMap(pkg => ['package.json','client.js'].map(file => hash(join(profile,'node_modules',pkg,file))))]);
  let before;
  await checkUpdates({temp,cert,key,chat,expandCard,returnToCard,async install(feed) {
    const entry = join(copy,'client.js');
    const client = readFileSync(entry,'utf8');
    const marker = 'const updateFeed = null;';
    assert.ok(client.includes(marker),'Missing template updateFeed setting');
    writeFileSync(entry,client.replace(marker,`const updateFeed = ${JSON.stringify(feed)};`));
    packBundle(name,copy);
    for (const bench of benches) {
      writeFileSync(join(bench.ws,'shift-report.csv'),'班次,产量\n早班,760\n');
      await openContext(bench,new URL(feed.manifest).origin);
      await boot([name,engine],bench);
    }
    before = installation();
    return benches.map(bench=>bench.page);
  }});
  assert.deepEqual(installation(),before,'DSH profile or installed plugin changed during publication');
  assert.deepEqual(errors,[]);
  console.log('PASS: signed module updates across isolated desktop and touch DSH profiles');
}

try {
  model.listen(0,'127.0.0.1');
  await once(model,'listening');
  run('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1',
    '-subj','/CN=workbench.bui.test','-addext','subjectAltName=DNS:workbench.bui.test'],{stdio:'ignore'});
  benches.forEach(prepare);
  const ws = primary.ws;
  const originalWorkbook = updates ? undefined : prepareWorkbook(ws);
  chromiumBrowser = await chromium.launch({headless:!dev,channel:process.env.CHROME_CHANNEL || 'chrome',args:[
    '--no-proxy-server','--host-resolver-rules=MAP workbench.bui.test 127.0.0.1, MAP * ~NOTFOUND']});
  if (!updates) await openContext(primary);
  if (updates) await exerciseUpdates();
  else if (dev) await develop();
  else if (process.argv.includes('--development')) await checkDevelopment(ws);
  else {
    await checkControls(browser);
    await checkActions(browser);
    await checkChartEdges(browser);
    await checkPrototype(browser);
    await checkImageCard(browser);
    await checkTranscript(browser);
    await exercise(originalWorkbook);
    assert.deepEqual(errors,[]);
    console.log('PASS: isolated Business UI acceptance');
  }
} catch(error) {
  for (const {page,touch} of benches) {
    if (!page || page.isClosed()) continue;
    console.error((await page.locator('body').innerText()).slice(-1200));
    const file = updates && touch ? 'failure-touch.png' : 'failure.png';
    if (process.env.BUI_SHOTS) await page.screenshot({path:join(process.env.BUI_SHOTS,file)});
  }
  console.error(errors);
  throw error;
} finally {
  await stop();
  await chromiumBrowser?.close();
  model.close();
  rmSync(temp,{recursive:true,force:true});
}
