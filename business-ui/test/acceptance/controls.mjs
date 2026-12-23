import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

// Mount just the public controls in an isolated page. No plugin data or host APIs.
export async function checkControls(browser) {
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  try {
    const { outputFiles } = await build({
      bundle: true, write: false, platform: 'browser', jsx: 'automatic', minify: true,
      stdin: { loader: 'tsx', resolveDir: fileURLToPath(new URL('../../src/', import.meta.url)), contents: `
        import { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import { installStyle } from './ui';
        import { controls } from './controls';
        import { DataTable } from './openui';
        const { Dialog, Popover, Button, Select, Textarea, BottomSheet } = controls;
        installStyle();
        function Demo() {
          const [value, setValue] = useState('');
          const [changes, countChange] = useState(0);
          const [open, setOpen] = useState(true);
          const [panel, setPanel] = useState('');
          const [state, update] = useState({});
          if (!open) return <div className="bui-card">
            <div style={{ width: 479 }}>
              <DataTable position="fullscreen" columns={['客户','区域','状态']} rows={Array.from({length:30}, (_,i)=>[i===0?'B':i===1?'A':'C'+i, '华北', '待跟进'])}
                path="customers" state={state} setState={patch => update(old => ({...old, ...patch}))} />
            </div>
          </div>;
          return <Dialog label="详情" onClose={() => setOpen(false)}>
            <Popover trigger={<Button>说明</Button>} label="筛选说明">仅限当前卡片</Popover>
            <Select label="班次" placeholder="全部" value={value} onValueChange={next=>{ setValue(next); countChange(n=>n+1) }}
              options={[{ value: 'clear', label: '早班' }, { value: 'v:clear', label: '晚班' }]} />
            <output>{value}</output><span>筛选变化 {changes} 次</span>
            <Button onClick={e=>e.currentTarget.nextElementSibling.showModal()}>宿主预览</Button>
            <dialog aria-label="原生预览"><button>查看文件</button></dialog>
            <Popover trigger={<Button>更多</Button>} label="可用操作"><Button>查看条件</Button></Popover>
            <Button onClick={() => setPanel('form')}>编辑</Button>
            <Button onClick={() => setPanel('sheet')}>操作</Button>
            {panel === 'form' && <Dialog label="编辑信息" onClose={() => setPanel('')}><Textarea aria-label="备注" /></Dialog>}
            {panel === 'sheet' && <BottomSheet label="操作列表" onClose={() => setPanel('')}><Button>检查</Button></BottomSheet>}
          </Dialog>;
        }
        createRoot(document.body).render(<Demo/>);
      ` },
    });
    await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><body></body>');
    await page.addScriptTag({ content: outputFiles[0].text });
    const modal = page.getByRole('dialog', { name: '详情', exact: true });
    const touch = await page.evaluate(() => matchMedia('(pointer:coarse)').matches);
    const original = page.viewportSize();
    const activate = item => touch ? item.tap() : item.click();
    await page.setViewportSize({width:375, height:760});
    await page.emulateMedia({reducedMotion:'reduce'});
    const info = modal.getByRole('button', { name: '说明' });
    await info.click();
    await modal.getByRole('dialog', { name: '筛选说明' }).waitFor();
    assert.equal(await page.locator('.bui-sheet').count(),0);
    await page.keyboard.press('Escape');
    await info.and(page.locator(':focus')).waitFor();
    await activate(modal.getByRole('button',{name:'宿主预览'}));
    const native = page.getByRole('dialog',{name:'原生预览'});
    await native.waitFor();
    await page.keyboard.press('Escape');
    await native.waitFor({state:'hidden'});
    await modal.waitFor();
    const more = modal.getByRole('button',{name:'更多'});
    await activate(more);
    await page.getByRole('dialog',{name:'可用操作'}).waitFor();
    assert.equal(await page.locator('.bui-sheet').count(),touch ? 1 : 0);
    await page.keyboard.press('Escape');
    await more.and(page.locator(':focus')).waitFor();
    await activate(modal.getByRole('button',{name:'操作',exact:true}));
    const sheet = page.getByRole('dialog',{name:'操作列表'});
    await sheet.waitFor();
    const rect = await sheet.boundingBox();
    assert.ok(Math.abs(rect.y+rect.height-760)<1);
    await page.mouse.click(10,10);
    await sheet.waitFor({state:'detached'});
    const parentHeight = await modal.evaluate(el => el.offsetHeight);
    assert.ok(parentHeight<760);
    await activate(modal.getByRole('button',{name:'编辑'}));
    const form = page.getByRole('dialog',{name:'编辑信息'});
    await form.waitFor();
    assert.equal((await form.boundingBox()).height===760,touch);
    assert.equal(await form.evaluate(el=>el.parentElement.closest('dialog').offsetHeight),parentHeight);
    await form.getByRole('textbox').fill('待审核');
    await page.setViewportSize({width:812,height:375});
    await page.waitForFunction(() => window.visualViewport.height === 375);
    if (touch) await page.waitForFunction(() => document.querySelector('textarea').closest('dialog').offsetHeight===375);
    assert.equal(await form.getByRole('textbox').inputValue(),'待审核');
    await page.keyboard.press('Escape');
    await form.waitFor({state:'detached'});
    await page.setViewportSize({width:375,height:760});
    const trigger = modal.getByRole('combobox');
    for (const [label, expected] of [['全部', ''], ['早班', 'clear'], ['晚班', 'v:clear'], ['晚班', 'v:clear'], ['全部', '']]) {
      await activate(trigger);
      const option = page.getByRole('option', { name: label });
      await option.waitFor();
      assert.equal(await page.locator('.bui-sheet').count(),touch ? 1 : 0);
      await activate(option);
      assert.equal(await trigger.textContent(), label);
      assert.equal(await modal.locator('output').textContent(), expected);
    }
    await modal.getByText('筛选变化 3 次',{exact:true}).waitFor();
    await page.setViewportSize({width:1024,height:768});
    await activate(trigger);
    await page.locator('.bui-options').waitFor();
    await page.keyboard.press('Escape');
    await trigger.and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'detached' });
    const table = page.getByRole('table');
    await table.waitFor();
    const cell = table.getByRole('cell').first();
    assert.equal(await cell.evaluate(el=>getComputedStyle(el).display),'grid');
    await table.getByRole('button',{name:'客户'}).click();
    await table.getByRole('columnheader',{name:'客户'}).and(page.locator('[aria-sort=ascending]')).waitFor();
    assert.ok((await cell.innerText()).endsWith('A'));
    const scroll = page.getByRole('region',{name:/可滚动/});
    assert.ok(await scroll.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop>0}));
    await page.getByRole('button',{name:'下一页'}).click();
    await page.getByText('第 2 / 2 页，共 30 行').waitFor();
    assert.equal(await scroll.evaluate(el=>el.scrollTop),0);
    assert.ok((await cell.innerText()).endsWith('C15'));
    await page.getByRole('button',{name:'上一页'}).click();
    await page.locator('.bui-card>div').evaluate(el => el.style.width='480px');
    assert.equal(await cell.evaluate(el=>getComputedStyle(el).display),'table-cell');
    assert.equal(await cell.innerText(),'A');
    await page.setViewportSize(original);
    assert.equal(await page.locator('[data-radix-popper-content-wrapper]').count(), 0);
    console.log('Controls: nested dialog, popover, focus and clearable Select OK');
  } finally { await page.close(); }
}
