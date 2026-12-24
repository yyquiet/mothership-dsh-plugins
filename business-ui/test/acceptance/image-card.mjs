import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

// Attachment identity can repeat; the viewer still has a separate position and
// suggested download name for each occurrence.
export async function checkImageCard(browser) {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  try {
    const url = 'https://images.bui.test/';
    await page.route(url, route => route.fulfill({contentType:'text/html',
      body:'<meta name="viewport" content="width=device-width, initial-scale=1"><main></main>'}));
    await page.goto(url);
    const {outputFiles} = await build({
      bundle:true, write:false, platform:'browser', jsx:'automatic', minify:true,
      stdin:{loader:'tsx', resolveDir:fileURLToPath(new URL('../../src/',import.meta.url)), contents:`
        import { createRoot } from 'react-dom/client';
        import { ImageCard } from './image-card';
        import { installStyle } from './ui';
        installStyle();
        const image = { id: 'shared' };
        async function load(attachment) {
          if (attachment !== image) throw Error('unavailable');
          return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><rect width="100" height="80" fill="blue"/></svg>');
        }
        createRoot(document.querySelector('main')).render(<ImageCard attachments={[image, image, { id: 'missing' }]} load={load}/>);
      `},
    });
    await page.addScriptTag({content:outputFiles[0].text});
    const touch = await page.evaluate(() => matchMedia('(pointer:coarse)').matches);
    const click = name => {
      const button = page.getByRole('button',{name,exact:true});
      return touch ? button.tap() : button.click();
    };
    await click('放大会话图片 1');
    const viewer = page.getByRole('dialog',{name:'图片预览'});
    const download = viewer.getByRole('link',{name:'下载原图'});
    const src = await viewer.getByRole('img',{name:'会话图片 1'}).getAttribute('src');
    assert.match(src, /^data:image\/svg\+xml,/);
    assert.equal(await download.getAttribute('href'), src);
    assert.equal(await download.getAttribute('download'), 'image-1');
    await click('下一张');
    assert.equal(await viewer.getByRole('img',{name:'会话图片 2'}).getAttribute('src'), src);
    assert.equal(await download.getAttribute('download'), 'image-2');
    assert.equal(await download.getAttribute('href'), src);
    const next = viewer.getByRole('button',{name:'下一张'});
    await next.press('ArrowRight');
    await viewer.getByText('会话图片 3 无法加载').waitFor();
    assert.equal(await download.count(), 0);
    await next.press('ArrowLeft');
    assert.equal(await download.getAttribute('href'), src);
    assert.equal(await download.getAttribute('download'), 'image-2');
  } finally {
    await page.close();
  }
}
