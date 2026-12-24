import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

export async function checkTranscript(browser) {
  // Playwright's clock affects the entire context. Keep it off the DSH pages.
  const page = await browser.browser().newPage();
  page.setDefaultTimeout(5000);
  try {
    const url = 'https://transcript.bui.test/';
    await page.route('**/*', route => route.request().url() === url
      ? route.fulfill({contentType:'text/html', body:'<main></main>'}) : route.abort());
    await page.clock.install({time:new Date('2026-01-01T00:00:00Z')});
    await page.goto(url);
    await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
    const {outputFiles} = await build({
      bundle:true, write:false, platform:'browser', jsx:'automatic', minify:true,
      stdin:{loader:'tsx', resolveDir:fileURLToPath(new URL('../../src/',import.meta.url)), contents:`
        import { useSyncExternalStore } from 'react';
        import { createRoot } from 'react-dom/client';
        import { Contents } from './contents';
        import { Transcript } from './flow';

        function cell(value) {
          const listeners = new Set();
          let reads = 0;
          return {
            get reads() { return reads; },
            getSnapshot:() => { reads++; return value; },
            subscribe:fn => { listeners.add(fn); return () => listeners.delete(fn); },
            set(next) { value = next; for (const fn of listeners) fn(); },
          };
        }
        const files = cell(undefined);
        const turns = [1,2].map(turn => ({turn,status:'open',data:{source:() => files}}));
        const entries = ['history','group','late','last'].map(key => ({key, kind:key==='group'?'group':'node'}));
        const members = cell({members:[{kind:'node', key:'hidden', groupPart:'response'}]});
        const interaction = cell(new Map([['demo', {pendingInteraction:true}]]));
        const cells = new Map(['history','hidden','after','late','last'].map(key => [key, cell(undefined)]));
        const history = cells.get('history');
        const nodes = {source:key => cells.get(key), get:key => cells.get(key).getSnapshot()};
        function update(key, text, turn, visibility='visible', anchorSeq=1, kind='assistant-step') {
          cells.get(key).set(text === null ? undefined : {
            key, kind, visibility, anchorSeq, location:{turn:turns[turn - 1]},
            data:{status:'running',blocks:[{kind:'text',text}]},
          });
        }
        update('history','历史正文',1);
        update('hidden','非公开',2,'hidden');
        update('last','末尾',2);
        window.feed = {update, history, members, interaction, files};
        createRoot(document.querySelector('main')).render(<Transcript entries={entries} pendingInputs={[]}
          sessionId="demo" contents={new Contents()} groups={{groupSource:()=>members}}
          useChat={select => select({nodes})} useSession={select => select({running:true})}
          useSessionStatus={select => select(useSyncExternalStore(interaction.subscribe,interaction.getSnapshot))}
          MarkdownText={({text}) => <p>{text}</p>} />);
      `},
    });
    await page.addScriptTag({content:outputFiles[0].text});
    const sections = page.locator('[data-business-turn]');
    const status = page.getByRole('status');
    await status.getByText('请在输入区处理请求').waitFor();
    assert.deepEqual(await sections.allTextContents(), ['历史正文','末尾']);
    await page.evaluate(() => window.feed.interaction.set(new Map()));
    await status.waitFor({state:'detached'});
    await page.evaluate(() => window.feed.update('last','',2));
    await status.getByText('正在回复…').waitFor();
    await page.clock.fastForward(15_000);
    await status.getByText('响应较慢，仍在处理中…').waitFor();
    await page.evaluate(() => window.feed.update('last','末',2));
    await page.getByText('末',{exact:true}).waitFor();
    assert.equal(await status.count(),0);
    await page.clock.fastForward(65_000);
    await page.evaluate(() => window.feed.update('last','末尾',2));
    await page.getByText('末尾',{exact:true}).waitFor();
    assert.equal(await status.count(),0);
    await page.evaluate(() => window.feed.interaction.set(new Map([['demo',{pendingInteraction:true}]])));
    await status.getByText('请在输入区处理请求').waitFor();
    await page.evaluate(() => {
      window.feed.update('hidden','已公开',2);
      window.feed.update('late','新到达',2);
    });
    await page.getByText('新到达').waitFor();
    assert.deepEqual(await sections.allTextContents(), ['历史正文','已公开新到达末尾']);
    const reads = await page.evaluate(() => window.feed.history.reads);
    await page.evaluate(() => window.feed.update('late','继续生成',2));
    await page.getByText('继续生成').waitFor();
    assert.equal(await page.evaluate(() => window.feed.history.reads), reads, 'streaming re-read unrelated history');
    await page.evaluate(() => window.feed.update('late','独立事件',undefined));
    await page.getByText('独立事件').waitFor();
    assert.deepEqual(await sections.allTextContents(), ['历史正文','已公开','独立事件','末尾']);
    await page.evaluate(() => window.feed.update('late','保密',2,'hidden'));
    await page.getByText('独立事件').waitFor({state:'detached'});
    assert.deepEqual(await sections.allTextContents(), ['历史正文','已公开末尾']);
    await page.evaluate(() => window.feed.update('hidden','移至首轮',1));
    await page.getByText('移至首轮').waitFor();
    assert.deepEqual(await sections.allTextContents(), ['历史正文移至首轮','末尾']);
    await page.evaluate(() => window.feed.members.set({members:[]}));
    await page.getByText('移至首轮').waitFor({state:'detached'});
    await page.evaluate(() => window.feed.update('last',null));
    await page.getByText('末尾').waitFor({state:'detached'});
    assert.deepEqual(await sections.allTextContents(), ['历史正文']);

    await page.evaluate(() => {
      const {update, members, files} = window.feed;
      update('hidden','文件前',2,'visible',2);
      update('after','文件后',2,'visible',4);
      members.set({members:['hidden','after'].map(key => ({kind:'node',key}))});
      update('late','独立事件',undefined,'visible',5);
      update('last','',2,'visible',6,'turn-tail');
      files.set({presented:[{path:'A.xlsx',seq:3,index:0}]});
    });
    const order = () => page.locator('[data-chat-flow-kind], [data-business-file]').evaluateAll(rows =>
      rows.map(row => row.dataset.businessFile ?? row.textContent));
    const file = page.locator('[data-business-file]');
    await file.waitFor();
    assert.deepEqual(await order(), ['历史正文','文件前','file:3:0','文件后','独立事件']);
    await page.evaluate(() => window.feed.update('last','',2,'hidden',6,'turn-tail'));
    await file.waitFor({state:'detached'});
    await page.evaluate(() => {
      window.feed.update('last','',2,'visible',8,'turn-tail');
      window.feed.files.set({presented:[{path:'A.xlsx',seq:6,index:0}]});
    });
    await file.waitFor();
    assert.deepEqual(await order(), ['历史正文','文件前','文件后','独立事件','file:6:0']);
    await page.evaluate(() => window.feed.update('late','独立事件',undefined,'visible',7));
    await sections.nth(1).locator('[data-business-file]').waitFor();
    assert.deepEqual(await order(), ['历史正文','文件前','文件后','file:6:0','独立事件']);

    await page.evaluate(() => {
      const {update, files} = window.feed;
      update('hidden','正文',2,'visible',1);
      update('after','事件甲',undefined,'visible',3);
      update('late','事件乙',undefined,'visible',5);
      update('last','',2,'visible',6,'turn-tail');
      files.set({presented:[{path:'A.xlsx',seq:4,index:0}]});
    });
    await page.locator('[data-business-turn="2"] [data-business-file="file:4:0"]').waitFor();
    assert.deepEqual(await order(), ['历史正文','正文','事件甲','file:4:0','事件乙']);
    await page.evaluate(() => window.feed.update('after','事件甲',undefined,'hidden',3));
    await page.getByText('事件甲').waitFor({state:'detached'});
    assert.deepEqual(await order(), ['历史正文','正文','file:4:0','事件乙']);
    await page.evaluate(() => window.feed.update('after','事件甲',undefined,'visible',3));
    await page.getByText('事件甲').waitFor();
    assert.deepEqual(await order(), ['历史正文','正文','事件甲','file:4:0','事件乙']);
    await page.evaluate(() => window.feed.files.set({presented:[]}));
    await file.waitFor({state:'detached'});
    assert.deepEqual(await sections.allTextContents(), ['历史正文','正文','事件甲','事件乙','']);

    await page.clock.fastForward(65_000);
    await page.evaluate(() => window.feed.interaction.set(new Map()));
    await status.getByText('正在回复…').waitFor();
    await page.clock.fastForward(14_999);
    assert.equal(await status.textContent(), '正在回复…');
    await page.clock.fastForward(1);
    await status.getByText('响应较慢，仍在处理中…').waitFor();
    await page.evaluate(() => window.feed.interaction.set(new Map([['demo',{pendingInteraction:true}]])));
    await status.getByText('请在输入区处理请求').waitFor();
    await page.clock.fastForward(65_000);
    await page.evaluate(() => window.feed.interaction.set(new Map()));
    await status.getByText('正在回复…').waitFor();
    await page.clock.fastForward(60_000);
    await status.getByText('已等待较长时间，仍在处理中…').waitFor();
    console.log('Transcript: keyed visibility, turn regrouping, streaming isolation and response timing OK');
  } finally { await page.close(); }
}
