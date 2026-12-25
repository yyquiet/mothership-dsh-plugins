import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../../scripts/publish-module.mjs',import.meta.url));
const summary = '1.1.0', details = '1.2.0';
const button = (card,name) => card.getByRole('button',{name,exact:true});
const coordinates = /^交付坐标：\d+:\d+$/;

// Use the actual publisher and immutable files, not intercepted browser responses.
function publisher(temp,cert,key) {
  const root = join(temp,'public');
  const signingKey = join(temp,'publisher.pem');
  const input = join(temp,'app.json');
  const run = (...args) => execFileSync(process.execPath,[cli,...args,'--key',signingKey],{encoding:'utf8'}).trim();
  const publicKey = run('keygen');
  function publish(revision,version,rollout,parts) {
    if (parts) writeFileSync(input,JSON.stringify({parts}));
    console.log(run('publish','--out',root,'--app','shift-report','--channel','stable','--shell','0.1.0',
      '--capabilities','summary','--version',version,'--revision',String(revision),'--rollout',String(rollout),
      ...(parts ? ['--input',input] : [])));
  }
  const server = createServer({cert:readFileSync(cert),key:readFileSync(key)},(req,res) => {
    if (req.method !== 'GET' || !/^\/(?:manifest\.json|releases\/\d+\.\d+\.\d+\/app\.json)$/.test(req.url)) {
      return res.writeHead(404).end();
    }
    const file = join(root,req.url);
    if (!existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Cache-Control':'no-store'});
    res.end(readFileSync(file));
  });
  function stop() {
    if (!server.listening) return;
    server.close();
    server.closeAllConnections();
  }
  return {publicKey,publish,server,stop};
}

function observe(page,manifest,touch) {
  const downloads = new Set();
  const base = new URL('releases/',manifest).href;
  page.on('response',response => {
    if (response.ok() && response.url().startsWith(base)) downloads.add(response.url());
  });
  const fetched = version => downloads.has(`${base}${version}/app.json`);
  async function applied(revision) {
    // The next poll starts only after verification, download and activation settle.
    for (let i=0;i<2;i++) {
      await page.waitForResponse(async response => response.url() === manifest && response.ok() &&
        JSON.parse((await response.json()).payload).revision === revision);
    }
  }
  async function shot(suffix = '') {
    if (process.env.BUI_SHOTS) await page.screenshot({
      path:join(process.env.BUI_SHOTS,`updates-${touch ? 'narrow' : 'desktop'}${suffix}.png`)
    });
  }
  const turns = page.locator('.bui-turn').filter({has:page.locator('[data-business-file]')});
  const card = index => turns.nth(index).locator('[data-business-ui-position=inline]');
  return {page,touch,turns,card,fetched,applied,shot,versions:[]};
}

async function checkCard(card,version,expanded) {
  await button(card,expanded ? '收起坐标' : '查看坐标').waitFor();
  if (expanded) await card.getByText(expanded,{exact:true}).waitFor();
  assert.equal(await card.getAttribute('data-business-module'),version);
  assert.equal((await card.innerText()).includes('班次日报摘要'),version === summary);
}

export async function checkUpdates({temp,cert,key,install,chat,expandCard,returnToCard}) {
  const {server,publicKey,publish,stop} = publisher(temp,cert,key);
  const paused = '1.0.0';
  publish(1,paused,0,['details']);
  const requests = new Set();
  server.on('request', req => requests.add(req.url));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const manifest = `https://workbench.bui.test:${server.address().port}/manifest.json`;
    const pages = await install({manifest,publicKey,intervalMs:1000});
    const clients = pages.map((page,index)=>observe(page,manifest,index === 1));
    const [desktop,mobile] = clients;
    const both = fn => Promise.all(clients.map(fn));
    async function deliver(client,version) {
      const {page,turns,card,versions} = client;
      const index = versions.length;
      await chat('交付班次日报',page);
      await turns.nth(index).getByText('本班日报已交付。',{exact:true}).waitFor();
      await turns.nth(index).getByRole('button',{name:/shift-report\.csv.*打开文件/}).waitFor();
      await checkCard(card(index),version);
      versions.push(version);
      return card(index);
    }
    await both(async client => {
      await client.applied(1);
      const card = await deliver(client,'bundled');
      assert.ok(!client.fetched(paused),'A paused release must not download');
      const toggle = button(card,'查看坐标');
      if (client.touch) await toggle.tap();
      else await toggle.press('Enter');
      client.coords = await card.getByText(coordinates).innerText();
      client.started = await client.page.evaluate(()=>performance.timeOrigin);
    });

    assert.ok(!requests.has(`/releases/${paused}/app.json`),'No downloads while paused, including initial boot');
    const sidebar = await expandCard(desktop.card(0));
    await checkCard(sidebar,'bundled',desktop.coords);
    await mobile.page.context().setOffline(true);
    await mobile.page.waitForFunction(()=>!navigator.onLine);
    publish(2,summary,100,['summary','details']);
    async function checkSwitch(client) {
      const {page,touch,card,coords} = client;
      await client.applied(2);
      assert.ok(client.fetched(summary),'Each installation must fetch the release independently');
      const old = card(0);
      if (touch) {
        await checkCard(old,'bundled',coords);
        await expandCard(old,'sidebar',true);
      } else {
        await checkCard(sidebar,'bundled',coords);
        await button(sidebar,'全屏').click();
      }
      await checkCard(page.locator('[data-business-ui-position=fullscreen]'),'bundled',coords);
      await client.shot('-fullscreen');
      await returnToCard(old,'sidebar',touch);
      await checkCard(old,'bundled',coords);
      const current = await deliver(client,summary);
      await checkCard(old,'bundled',coords);
      assert.ok(await current.evaluate(el=>el.scrollWidth<=el.clientWidth));
      await client.shot();
    }
    await checkSwitch(desktop);
    assert.ok(!mobile.fetched(summary),'Offline workbench received an update');
    await mobile.page.context().setOffline(false);
    await mobile.page.waitForFunction(()=>navigator.onLine);
    await checkSwitch(mobile);

    publish(3,details,0,['details']);
    await both(async client => {
      await client.applied(3);
      await deliver(client,summary);
      assert.ok(!client.fetched(details),'Pause must preserve the active module');
    });
    publish(4,details,100);
    await both(async client => {
      await client.applied(4);
      await deliver(client,details);
    });
    publish(5,summary,100);
    await both(async client => {
      await client.applied(5);
      await deliver(client,summary);
      await checkCard(client.card(0),'bundled',client.coords);
      await checkCard(client.card(3),details);
      assert.equal(await client.page.evaluate(()=>performance.timeOrigin),client.started,'Unexpected reload');
    });

    // Only the feed goes down. DSH still has to restore the real conversation and files.
    stop();
    await both(async client => {
      await client.page.reload();
      for (const [index,version] of client.versions.entries()) await checkCard(client.card(index),version);
      await deliver(client,summary);
      await client.shot('-restored');
    });
  } finally {
    stop();
  }
}
