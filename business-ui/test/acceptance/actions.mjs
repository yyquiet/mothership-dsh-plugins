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
        import { Engine } from './core';
        import { Contents } from './contents';
        import { createAPI, installStyle } from './ui';
        installStyle();
        const engine = new Engine(sessionStorage);
        engine.setSession('demo');
        const api = createAPI(engine, new Contents());
        const {Button} = api.controls;
        const source = {kind:'example', id:'one', context:{sessionId:'demo'}, reference:{id:'A', version:1}, writable:true};
        const duplicate = {...source, reference:{version:1, id:'A'}};
        let submissions = 0;
        const {Card} = api.registerView({
          packageId:'@local/test', viewId:'receipt', contractVersion:'1.0', title:'测试回执',
          renderer:{id:'native', version:'1.0'}, sourceKinds:['example'],
          validateSource:()=>true, validateSnapshot:()=>true,
          async load() {
            if (submissions) throw Error('unavailable');
            return {identity:{accountId:'demo',customerId:'test'}, target:'A', version:1,
              data:{name:'受保护详情'}, allowedActions:['update'], expiresAt:Date.now()+60000};
          },
          accessPanel:({authorized,refresh}) => authorized ? null : <Button onClick={refresh}>重新查询</Button>,
          component:({snapshot,requestAction}) => snapshot && <div>
            {snapshot.data.name}<Button onClick={()=>requestAction('update')}>申请变更</Button>
          </div>,
          actions:{update:{fields:[], validate:()=>true, describe:()=>({title:'变更', lines:['确认对象 A']}),
            submit:async()=>{ submissions++; return {status:'success'}; }}}
        });
        function Demo() {
          const [show, toggle] = useState(false);
          return <div className="bui-card">
            <Button onClick={()=>toggle(!show)}>{show?'移除副本':'添加副本'}</Button>
            <Card source={source}/>
            {show && <Card source={duplicate}/>}
          </div>;
        }
        createRoot(document.querySelector('main')).render(<Demo/>);
      `},
    });
    await page.addScriptTag({content:outputFiles[0].text});
    const touch = await page.evaluate(() => matchMedia('(pointer:coarse)').matches);
    const click = name => {
      const button = page.getByRole('button',{name,exact:true});
      return touch ? button.tap() : button.click();
    };
    await click('申请变更');
    await page.getByText('确认对象 A').waitFor();
    await click('添加副本');
    await page.getByText('已在另一处显示').waitFor();
    assert.equal(await page.locator('[data-business-ui-confirm]').count(), 1);
    await click('移除副本');
    await click('确认提交');
    const outcome = page.getByText('操作已成功，最新数据加载失败，请重新查询。',{exact:true});
    await outcome.waitFor();
    await click('重新查询');
    await outcome.waitFor();
    assert.doesNotMatch(await page.locator('main').innerText(), /受保护详情|确认提交|核对原操作结果/);
    assert.equal(await page.evaluate(() => sessionStorage.length), 0);
    console.log('Actions: one confirmation across equivalent mounts and retained result after repeated failures OK');
  } finally { await page.close(); }
}
