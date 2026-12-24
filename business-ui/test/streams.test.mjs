import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { readMessage, workbenchUrl } from './acceptance/streams.mjs';

test('dashboard prompt survives UTF-8 splits and the transport cap counts bytes', async () => {
  const prompt = '按班次和异常联动筛选';
  const bytes = Buffer.from(JSON.stringify({ prompt }));
  for (let i = 1; i < bytes.length; i++) {
    assert.deepEqual(await readMessage([bytes.subarray(0, i), bytes.subarray(i)]), { prompt });
  }
  const padding = Buffer.alloc(2_000_000 - bytes.length, 32);
  assert.deepEqual(await readMessage([bytes, padding]), { prompt });
  assert.equal(await readMessage([bytes, padding, Buffer.from(' ')]), undefined);
});

test('DSH launch waits for the entire URL, including path and query', async () => {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough() });
  const app = 'https://workbench.bui.test:18632';
  const url = workbenchUrl(child, app);
  child.stdout.write('dsh web: https://workbench.bui.test:18622/other\ndsh we');
  child.stdout.write(`b: ${app}/session`);
  child.stdout.end('?test=1\r\n');
  assert.equal(await url, `${app}/session?test=1`);
});
