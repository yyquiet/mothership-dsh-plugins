// Runs only against temporary local profiles and our own three npm archives.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { model } from './model.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const host = resolve(process.env.MOTHERSHIP_DIR || join(root, '../mothership'));
const dsh = join(host, 'packages/local-workbench-launcher/node_modules/.bin/dsh');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const serviceDir = join(root, 'business-ui-tickets/example-service');
const { openDatabase, seedDatabase } = await import(pathToFileURL(join(serviceDir, 'db.mjs')));
const { startService } = await import(pathToFileURL(join(serviceDir, 'server.mjs')));
const temp = mkdtempSync(join(tmpdir(), 'dsh-bui-'));
const profile = join(temp, 'dsh/profiles/web');
const work = join(temp, 'documents');
const app = 'https://workbench.bui.test:18622';
const tickets = 'https://tickets.bui.test:18624';
const cert = join(temp, 'cert.pem'), key = join(temp, 'key.pem');
const overlay = join(temp, 'local.yml');
const env = { HOME:temp, PATH:process.env.PATH, LANG:'zh_CN.UTF-8', DSH_HOME:join(temp,'dsh'),
  DSH_TELEMETRY_DISABLED:'1', DEEPSEEK_API_KEY:'offline-fixture' };
const engine = 'business-ui', steps = 'business-ui-work-steps', ticket = 'business-ui-tickets';
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const readJSON = file => JSON.parse(readFileSync(file, 'utf8'));
const writeJSON = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2));
const run = (cmd, args, options={}) => execFileSync(cmd, args, { encoding:'utf8', ...options });
let child, browser, db, service, page, base;
const errors = [];

function pack(name, renderer = 'openui') {
  // Rebuild the endpoint-bound browser bundle in a copy, never mutate a developer build.
  const src = join(root, name);
  const build = join(temp, `build-${name}-${renderer}`);
  cpSync(src, build, { recursive:true, filter: path => !['node_modules','example-service','.data','.git'].includes(path.split('/').at(-1)) });
  const vars = { ...process.env, NODE_PATH:join(src, 'node_modules'), TICKETS_SERVICE_ORIGIN:tickets, TICKETS_RENDERER:renderer };
  if (name === ticket) {
    // ESM package resolution ignores NODE_PATH.
    cpSync(join(src, 'node_modules'), join(build, 'node_modules'), {recursive:true, dereference:true});
    run(process.execPath, ['scripts/build.mjs'], {cwd:build, env:vars});
  }
  const filename = run('npm',['pack','--ignore-scripts','--silent'],{cwd:build}).trim();
  const archive = join(build, filename);
  run('bun',['-e', `import {inspectPluginArchive} from './packages/plugins/src/services/archive.ts';
    import {pluginCompatibility as compatibility} from './packages/dsh-integration/plugin-compatibility.ts';
    await inspectPluginArchive(await Bun.file(process.argv[1]).bytes(), {compatibility, dshVersion:compatibility.dshVersion})`,archive], {cwd:host});
  const target = join(profile,'node_modules/@local',name);
  mkdirSync(target,{recursive:true});
  run('tar',['-xzf',archive,'--strip-components=1','-C',target]);
  const pkg = readJSON(join(target,'package.json'));
  assert.equal(pkg.name,`@local/${name}`);
  base.dependencies[pkg.name] = `file:${archive}`;
  console.log('archive OK:',name,renderer,hash(archive));
  return archive;
}

async function stop() {
  if (page) await page.close();
  if (child?.exitCode === null && child.signalCode === null) {
    const done = once(child,'exit');
    child.kill('SIGTERM');
    await done;
  }
}

async function boot(names) {
  const manifest = { ...base, dsh:{ profile:{ bundles:[...base.dsh.profile.bundles,...names.map(name=>`@local/${name}`)] } } };
  writeJSON(join(profile,'package.json'),manifest);
  child = spawn(dsh,['web','--patch',overlay,'--host','127.0.0.1','--port','18622','--no-open',
    '--public-url',app,'--tls-cert',cert,'--tls-key',key,'--trusted-host',new URL(app).host],{cwd:work,env});
  child.stderr.on('data',data=>process.stderr.write(String(data).replace(/https?:\/\/\S+/g,'[local URL]')));
  const url = await new Promise((accept,reject)=>{
    const timeout = setTimeout(()=>reject(Error('DSH did not start')),30000);
    child.stdout.on('data',data=>{
      const line = String(data).match(/dsh web: (https:\/\/workbench\.bui\.test:18622\S*)/);
      if (line) { clearTimeout(timeout); accept(line[1]); }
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
  console.log('boot OK:', names.join(', '));
}

async function chat(prompt) {
  const input = page.locator('[contenteditable=true]').first();
  await input.fill(prompt);
  await input.press('Enter');
  await page.getByText(prompt,{exact:true}).last().waitFor();
}

async function login(user, passwords) {
  const tab = await browser.newPage();
  await tab.goto(`${tickets}/login`);
  await tab.locator('[name=username]').fill(user);
  await tab.locator('[name=password]').fill(passwords[user]);
  await tab.locator('form button').click();
  await tab.getByText(/当前演示账号/).waitFor();
  await tab.close();
}

async function exercise(passwords) {
  const frozen = pack(engine);
  const digest = hash(frozen);
  pack(steps);
  await boot([steps,engine]);
  await chat('demo-ui');
  await page.getByText('Isolated card',{exact:true}).nth(1).waitFor();
  const files = page.locator('[data-business-ui-position=inline]').filter({hasText:'工序核对'});
  const start = card => card.getByRole('button',{name:/查询.*授权|加载工序明细|重新查询/}).first().click();
  const click = (area,name) => area.getByRole('button',{name,exact:true}).click();
  const surface = name => page.locator(`[data-business-ui-position=${name}]`);
  const toggles = page.getByRole('checkbox',{name:'Local toggle'});
  await toggles.first().check();
  assert.equal(await toggles.nth(1).isChecked(),false);
  const fence = surface('inline').filter({hasText:'Isolated card'}).first();
  await click(fence,'全屏');
  assert.equal(await surface('fullscreen').getByRole('checkbox').isChecked(),true);
  await click(surface('fullscreen'),'退出全屏');
  await chat('demo-files');
  await start(files.nth(0));
  await start(files.nth(1));
  await page.getByRole('searchbox',{name:/搜索工序/}).nth(1).waitFor();
  const file = files.first();
  await file.getByLabel('仅异常').check();
  await file.getByText(/86 项匹配/).waitFor();
  await click(file,'下一页');
  await file.getByText(/第 2 \//).waitFor();
  await file.locator('.ws-row-button').first().click();
  assert.equal(await files.nth(1).getByLabel('仅异常').isChecked(),false);
  await click(file,'在右侧栏打开');
  await click(surface('sidebar'),'全屏');
  await surface('fullscreen').locator('.ws-selected').waitFor();
  await click(surface('fullscreen'),'退出全屏');
  await click(surface('sidebar'),'收起');
  await file.locator('.ws-selected').waitFor();
  assert.equal(await file.getByLabel('仅异常').isChecked(),true);
  console.log('M1: independent files, paging, selection, sidebar and fullscreen OK');
  await stop();
  pack(ticket,process.env.TICKETS_RENDERER || 'openui');
  assert.equal(hash(frozen),digest);
  await boot([engine,steps,ticket]);
  await login('alice',passwords);
  const transfers = [];
  page.on('request', request => {
    if (request.method()==='POST' && request.url().endsWith('/transfer')) transfers.push(request.url());
  });
  const completed = page.getByRole('button',{name:/已完成，用时/});
  await page.getByText('work-steps2.xlsx',{exact:true}).first().waitFor();
  const before = await completed.count();
  await chat('demo-ticket');
  const link = page.getByText('登录 / 切换业务账号',{exact:true}).last();
  await link.waitFor({state:'attached'});
  const summary = completed.nth(before);
  await summary.waitFor();
  if (await summary.getAttribute('aria-expanded') === 'false') await summary.click();
  const toolGroup = page.getByRole('button',{name:/已调用工具/}).last();
  await link.or(toolGroup).first().waitFor();
  if (await toolGroup.isVisible() && await toolGroup.getAttribute('aria-expanded') === 'false') await toolGroup.click();
  await link.waitFor();
  const card = surface('inline').filter({hasText:'工单详情'}).last();
  await start(card);
  await card.locator('select').selectOption('bob');
  await click(card,'在右侧栏打开');
  await surface('sidebar').locator('textarea').fill('Local acceptance');
  await click(surface('sidebar'),'全屏');
  assert.equal(await surface('fullscreen').locator('select').inputValue(),'bob');
  await click(surface('fullscreen'),'确认转派');
  await surface('fullscreen').locator('textarea').fill('Revised after confirmation');
  assert.equal(await surface('fullscreen').locator('[data-business-ui-confirm]').count(),0);
  await click(surface('fullscreen'),'确认转派');
  await click(surface('fullscreen'),'取消');
  assert.equal(transfers.length,0);
  await click(surface('fullscreen'),'确认转派');
  await click(surface('fullscreen'),'确认提交');
  await click(surface('fullscreen'),'退出全屏');
  await click(surface('sidebar'),'收起');
  await card.getByText('Bob',{exact:true}).first().waitFor();
  assert.equal(transfers.length,1);
  assert.equal(db.prepare('SELECT version FROM tickets WHERE id=?').get('TKT-1001').version,2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM audit').get().n,1);
  console.log('M2: real browser transfer Alice -> Bob; version 2, one audit record');

  // Lose the response *after* the service commits. A refresh must not resubmit it.
  await card.locator('select').selectOption('alice');
  await card.locator('textarea').fill('Receipt check');
  await click(card,'确认转派');
  const network = await browser.newCDPSession(page);
  await network.send('Fetch.enable',{patterns:[{urlPattern:`${tickets}/*/transfer`, requestStage:'Response'}]});
  network.on('Fetch.requestPaused',event => {
    const {requestId} = event;
    if (event.request.method === 'POST') void network.send('Fetch.failRequest',{requestId,errorReason:'ConnectionReset'});
    else void network.send('Fetch.continueRequest',{requestId});
  });
  await click(card,'确认提交');
  await card.getByText(/结果尚未确定/).waitFor();
  await network.detach();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM audit').get().n,2);
  await page.reload();
  await link.waitFor({state:'attached'});
  if (await summary.getAttribute('aria-expanded') === 'false') await summary.click();
  if (await toolGroup.getAttribute('aria-expanded') === 'false') await toolGroup.click();
  await start(card);
  await click(card,'核对原操作结果');
  await card.getByText('操作成功。',{exact:true}).waitFor();
  assert.equal(transfers.length,2);
  assert.equal(db.prepare('SELECT version FROM tickets WHERE id=?').get('TKT-1001').version,3);
  await click(page,'退出业务账号');
  await card.getByText(/业务授权失效/).waitFor();
  assert.equal(await card.getByText('Sample equipment inspection').count(),0);
  await login('bob',passwords);
  await start(card);
  await card.getByText(/当前业务账号：bob/).waitFor();
  assert.equal(await card.getByRole('button',{name:'确认转派',disabled:false}).count(),0);
  db.prepare('UPDATE accounts SET enabled=0 WHERE id=?').run('bob');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await card.getByText(/业务授权失效|数据不可用/).waitFor();
  assert.equal(await card.getByText('Sample equipment inspection').count(),0);
  await stop();
  await boot([steps,ticket]);
  await page.locator('[data-chat-call-id]').last().waitFor({state:'attached'});
  assert.equal(await page.locator('[data-business-ui-position]').count(),0);
  const history = await page.locator('body').textContent();
  for (const secret of ['Sample equipment inspection','Revised after confirmation','Receipt check',passwords.alice]) assert.ok(!history.includes(secret));
  assert.equal(hash(frozen),digest);
  console.log('M3: receipt recovery, logout, read-only role and disabled-engine fallback OK');
}

try {
  mkdirSync(work);
  model.listen(0,'127.0.0.1');
  await once(model,'listening');
  env.DEEPSEEK_BASE_URL = `http://127.0.0.1:${model.address().port}`;
  run('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1',
    '-subj','/CN=workbench.bui.test','-addext','subjectAltName=DNS:workbench.bui.test,DNS:tickets.bui.test'],{stdio:'ignore'});
  writeFileSync(overlay,`- id: workspace-controller\n  config:\n    documentsDirectory: ${JSON.stringify(work)}\n`);
  run(dsh,['web','--patch',overlay,'--dump-config'],{cwd:work,env});
  base = readJSON(join(profile,'package.json'));
  const ws = join(work,'deepseek-harness/default-workspace');
  mkdirSync(ws,{recursive:true});
  for(const file of ['work-steps.xlsx','work-steps2.xlsx']) run(process.execPath,[join(root,steps,'scripts/sample.mjs'),join(ws,file),'600']);
  db = openDatabase(join(temp,'tickets.sqlite'));
  const passwords = seedDatabase(db);
  ({server:service}=await startService({db,port:18624,origin:tickets,allowedOrigins:[app],tls:{cert:readFileSync(cert),key:readFileSync(key)}}));
  const chromiumBrowser = await chromium.launch({channel:process.env.CHROME_CHANNEL || 'chrome',args:[
    '--no-proxy-server','--host-resolver-rules=MAP *.bui.test 127.0.0.1, MAP * ~NOTFOUND']});
  const narrow = process.env.BUI_NARROW === '1';
  browser = await chromiumBrowser.newContext({locale:'zh-CN',ignoreHTTPSErrors:true,
    ...(narrow && {viewport:{width:390,height:844},isMobile:true,hasTouch:true,colorScheme:'dark'})});
  await browser.route('**/*',route=>[app,tickets].includes(new URL(route.request().url()).origin)?route.continue():route.abort());
  await exercise(passwords);
  assert.deepEqual(errors,[]);
  console.log('PASS: isolated Business UI acceptance');
} catch(error) {
  if (page && !page.isClosed()) console.error((await page.locator('body').innerText()).slice(-1200));
  console.error(errors);
  throw error;
} finally {
  await stop();
  await browser?.browser()?.close();
  service?.close();
  db?.close();
  model.close();
  rmSync(temp,{recursive:true,force:true});
}
