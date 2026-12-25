import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

// A synthetic business view in a separate page. Exercise the real engine,
// duplicate mounts and access panel without a business service or account.
export async function checkActions(browser) {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  try {
    // A local, intercepted secure origin provides Web Crypto and sessionStorage.
    const url = 'https://actions.bui.test/';
    await page.route(url, route => route.fulfill({contentType:'text/html',
      body:'<meta name="viewport" content="width=device-width, initial-scale=1"><main></main>'}));
    await page.goto(url);
    const {outputFiles} = await build({
      bundle:true, write:false, platform:'browser', jsx:'automatic', minify:true,
      stdin:{loader:'tsx', resolveDir:fileURLToPath(new URL('../../src/',import.meta.url)), contents:`
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { mount } from './host';
      const slots = new Map();
      const observe = value => ({getSnapshot:() => value, subscribe:() => () => {}});
      mount({
        slots:{
          inject:(_, run) => run(),
          register(options, component) {
            slots.set(options.name, {options, component});
            if (options.name === 'conversation.session.header.utilities') queueMicrotask(start);
            return () => slots.delete(options.name);
          },
        },
        sessions:{binding:id => id},
        uiConversation:{binding:() => ({target:() => observe(undefined), snapshot:observe({views:{grouped(){throw Error('grouping unavailable');}}})})},
        sidebarRightTabs:{register:() => () => {}},
        sidebarRight:{mounted:observe('demo'), openTabs:observe([]), active:() => undefined, isExpanded:() => false},
      }, async () => ({registerOpenUI:() => null}), () => null);
      function start() {
        const {component:Flow, options} = slots.get('conversation.chat.flow');
        const Header = slots.get('conversation.session.header.utilities').component;
        const Overlay = slots.get('shell.overlay').component;
        const api = Overlay.businessUI;
        const {Button} = api.controls;
        const source = {kind:'example', id:'one', context:{sessionId:'demo'}, reference:{id:'A', version:1}, writable:true};
        const duplicate = {...source, reference:{version:1, id:'A'}};
        let submissions = 0, failedReads = 0;
        const {Card} = api.registerView({
          packageId:'@local/test', viewId:'receipt', contractVersion:'1.0', title:'测试回执',
          renderer:{id:'native', version:'1.0'}, sourceKinds:['example'],
          validateSource:()=>true, validateSnapshot:()=>true,
          async load() {
            if (submissions) { failedReads++; throw Error('unavailable'); }
            return {identity:{accountId:'demo',customerId:'test'}, target:'A', version:1,
              data:{name:'受保护详情'}, allowedActions:['update'], expiresAt:Date.now()+60000};
          },
          accessPanel:({authorized,refresh,status}) => authorized ? null : <>
            {status === 'error' && <span>查询失败次数：{failedReads}</span>}
            <Button onClick={refresh}>重新查询</Button>
          </>,
          component:({snapshot,requestAction}) => snapshot && <div>
            {snapshot.data.name}<Button onClick={()=>requestAction('update')}>申请变更</Button>
          </div>,
          actions:{update:{fields:[], validate:()=>true, describe:()=>({title:'变更', lines:['确认对象 A']}),
            submit:async()=>{ submissions++; return {status:'success'}; }}}
        });
        let reads = 0;
        const {Card:Recovery} = api.registerView({
          packageId:'@local/test', viewId:'recovery', contractVersion:'1.0', title:'视图恢复',
          renderer:{id:'native', version:'1.0'}, sourceKinds:['example'], autoLoad:false,
          validateSource:()=>true, validateSnapshot:()=>true,
          async load() { reads++; return {data:{name:'重新读取成功'}, version:1}; },
          accessPanel:({authorized,refresh}) => authorized ? null : <Button onClick={refresh}>查询 / 建立当前授权</Button>,
          component:({snapshot,refresh}) => {
            if (!snapshot || reads === 2) throw Error('view unavailable');
            return <><span>{snapshot.data.name}</span><Button onClick={refresh}>刷新明细</Button></>;
          },
        });
        function Demo() {
          const [show, toggle] = useState(false);
          const [recover, setRecover] = useState(false);
          if (recover) return <Recovery source={source} fallback={<span>原始明细</span>}/>;
          return <div className="bui-card">
            <Button onClick={()=>setRecover(true)}>测试视图恢复</Button>
            <Button onClick={()=>toggle(!show)}>{show?'移除副本':'添加副本'}</Button>
            <Card source={source}/>
            {show && <Card source={duplicate}/>}
          </div>;
        }
        createRoot(document.querySelector('main')).render(<>
          <Header/>
          <Flow sessionId="demo" {...options.inject('demo')} entries={[]} pendingInputs={[]}
            useChat={select => select({nodes:{}})} useSession={select => select({running:false})}
            useSessionStatus={select => select(new Map())}/>
          <Demo/><Overlay/>
        </>);
      }
      `},
    });
    await page.addScriptTag({content:outputFiles[0].text});
    const touch = await page.evaluate(() => matchMedia('(pointer:coarse)').matches);
    const click = name => {
      const button = page.getByRole('button',{name,exact:true});
      return touch ? button.tap() : button.click();
    };
    await page.getByRole('button',{name:'Business UI 会话显示',pressed:false}).waitFor();
    const open = touch ? '查看详情' : '全屏';
    await click(open);
    await page.getByRole('dialog',{name:'测试回执'}).waitFor();
    await click(touch ? '返回' : '退出全屏');
    await page.getByRole('button',{name:open,exact:true}).and(page.locator(':focus')).waitFor();
    await click('申请变更');
    await page.getByText('确认对象 A').waitFor();
    await click('添加副本');
    await page.getByText('已在另一处显示').waitFor();
    assert.equal(await page.locator('[data-business-ui-confirm]').count(), 1);
    await click('移除副本');
    await click('确认提交');
    const outcome = page.getByText('操作已成功，最新数据加载失败，请重新查询。',{exact:true});
    await page.getByText('查询失败次数：1',{exact:true}).waitFor();
    await outcome.waitFor();
    await click('重新查询');
    await page.getByText('查询失败次数：2',{exact:true}).waitFor();
    await outcome.waitFor();
    assert.doesNotMatch(await page.locator('main').innerText(), /受保护详情|确认提交|核对原操作结果/);
    assert.equal(await page.evaluate(() => sessionStorage.length), 0);
    console.log('Actions: one confirmation across equivalent mounts and retained result after repeated failures OK');
    await click('测试视图恢复');
    const original = page.getByText('原始明细',{exact:true});
    const error = page.getByText('此视图无法显示。请使用原内容或重新查询。',{exact:true});
    await error.waitFor();
    assert.equal(await original.count(), 1);
    const recovered = page.getByText('重新读取成功',{exact:true});
    await click('查询 / 建立当前授权');
    await recovered.waitFor();
    assert.equal(await original.count(), 0);
    await click('刷新明细');
    await error.waitFor();
    assert.equal(await original.count(), 1);
    await click('重新查询');
    await recovered.waitFor();
    assert.equal(await error.count(), 0);
    assert.equal(await original.count(), 0);
    console.log('Surfaces: host fallback, expansion focus and native view recovery OK');
  } finally { await page.close(); }
}
