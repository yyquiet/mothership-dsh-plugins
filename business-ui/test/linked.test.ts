import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const script = readFileSync(fileURLToPath(new URL('../scripts/linked-target.mjs',import.meta.url)),'utf8');
const name = '@local/business-ui';
const version = '0.2.2';
const build = {name,version,files:[['client.openui.js','new chunk'],['client.js','new entry']]};

function fixture(t: import('node:test').TestContext) {
  const home = mkdtempSync(join(tmpdir(),'bui-link-test-'));
  const profile = join(home,'profiles/web');
  const dir = join(profile,'node_modules',name);
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(profile,'package.json'),JSON.stringify({dsh:{profile:{bundles:[name]}}}));
  writeFileSync(join(dir,'package.json'),JSON.stringify({name,version,exports:{'./client':'./client.js'}}));
  const entry = join(dir,'client.js'), chunk = join(dir,'client.openui.js'), store = join(home,'store');
  writeFileSync(store,'original');
  linkSync(store,entry);
  writeFileSync(chunk,'original chunk');
  const args = ['--input-type=module','-e',script,'--',home];
  const child = spawn(process.execPath,[...args,'watch']);
  const exit = once(child,'exit');
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  t.after(()=>{ if (child.exitCode===null && !child.signalCode) child.kill(); rmSync(home,{recursive:true,force:true}); });
  const run = (mode:string)=>spawnSync(process.execPath,[...args,mode],{input:'quit\n',encoding:'utf8',timeout:3000});
  async function start(input = build) {
    child.stdin.write(JSON.stringify(input)+'\n');
    for await (const line of lines) if (line.startsWith('已同步')) return;
    assert.fail('build not delivered');
  }
  return {entry,chunk,store,child,exit,start,run};
}

for (const crash of [false,true]) test(`linked client preserves shared store and restores original links on ${crash?'recovery':'EOF'}`,async t=>{
  const {entry,chunk,store,child,exit,start,run} = fixture(t);
  await start();
  assert.equal(readFileSync(entry,'utf8'),'new entry');
  assert.equal(readFileSync(chunk,'utf8'),'new chunk');
  assert.equal(readFileSync(store,'utf8'),'original');
  assert.match(run('watch').stderr,/已有联调/);
  assert.match(run('restore').stderr,/仍在运行/);
  if (crash) {
    child.kill('SIGKILL');
    await exit;
    assert.equal(run('restore').status,0);
  } else {
    child.stdin.end();
    assert.equal((await exit)[0],0);
  }
  assert.equal(statSync(entry).ino,statSync(store).ino);
  assert.equal(readFileSync(chunk,'utf8'),'original chunk');
});

test('linked shutdown does not overwrite a concurrent installation',async t=>{
  const {entry,child,exit,start,run} = fixture(t);
  await start();
  writeFileSync(entry+'.upgraded','upgraded');
  renameSync(entry+'.upgraded',entry);
  child.stdin.end();
  assert.equal((await exit)[0],1);
  assert.match(run('restore').stderr,/停止覆盖/);
  assert.equal(readFileSync(entry,'utf8'),'upgraded');
});

test('linked HMR can explicitly pin an older installed patch without relabeling the installation',async t=>{
  const {entry,child,exit,start} = fixture(t);
  const pinned = {...build,version:'0.2.3',installedVersion:version};
  await start(pinned);
  assert.equal(readFileSync(entry,'utf8'),'new entry');
  assert.equal(JSON.parse(readFileSync(join(entry,'../package.json'),'utf8')).version,version);
  child.stdin.end();
  assert.equal((await exit)[0],0);
  assert.equal(readFileSync(entry,'utf8'),'original');
});

for (const mismatch of [{version:'0.2.3'},{version:'0.3.0',installedVersion:version},{version:'0.2.4',installedVersion:'0.2.1'}]) {
  test(`linked HMR rejects mismatched versions: ${JSON.stringify(mismatch)}`,async t=>{
    const {entry,child,exit} = fixture(t);
    child.stdin.end(JSON.stringify({...build,...mismatch})+'\n');
    assert.equal((await exit)[0],1);
    assert.equal(readFileSync(entry,'utf8'),'original');
  });
}
