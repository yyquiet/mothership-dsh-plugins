import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const script = readFileSync(fileURLToPath(new URL('../scripts/linked-target.mjs',import.meta.url)),'utf8');
const name = '@local/business-ui';
const version = '0.2.2';
const build = {name,version,files:[['client.openui.js','new chunk'],['client.js','new entry']]};

// Interleave real installs or SIGKILL at a precise filesystem operation in the child.
function preload(code:string) {
  if (!code) return [];
  const source = `
    import fs from 'node:fs';
    import {basename} from 'node:path';
    import { syncBuiltinESMExports } from 'node:module';
    const {linkSync,renameSync,writeFileSync} = fs;
    const crash = ()=>process.kill(process.pid,'SIGKILL');
    ${code}
    syncBuiltinESMExports();`;
  return ['--import','data:text/javascript,'+encodeURIComponent(source)];
}

function fixture(t: TestContext, onWatch='') {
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
  const backup = join(profile,'.business-ui-linked'), journal = join(backup,'state.json');
  const child = spawn(process.execPath,[...preload(onWatch),...args,'watch']);
  const exit = once(child,'exit');
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  t.after(()=>{ if (child.exitCode===null && !child.signalCode) child.kill(); rmSync(home,{recursive:true,force:true}); });
  const run = (mode:string,hook='')=>spawnSync(process.execPath,[...preload(hook),...args,mode],{input:'quit\n',encoding:'utf8',timeout:3000});
  async function start(input = build) {
    child.stdin.write(JSON.stringify(input)+'\n');
    while (true) {
      const line = await lines.next();
      if (line.done) assert.fail('build not delivered');
      if (line.value.startsWith('已同步')) return;
    }
  }
  return {entry,chunk,store,backup,journal,child,exit,start,run};
}

for (const crash of [false,true]) test(`linked client preserves shared store and restores original links on ${crash?'recovery':'EOF'}`,async t=>{
  const {entry,chunk,store,child,exit,start,run} = fixture(t);
  await start();
  assert.equal(readFileSync(entry,'utf8'),'new entry');
  assert.equal(readFileSync(chunk,'utf8'),'new chunk');
  assert.equal(readFileSync(store,'utf8'),'original');
  assert.match(run('watch').stderr,/已有热加载/);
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

for (const timing of ['before-claim','after-claim','crash-after-install']) test(`publication preserves a concurrent installation: ${timing}`,async t=>{
  const {entry,store,journal,child,exit,run} = fixture(t,`
    fs.renameSync = (from,to)=>{
      // Never inject the install during the subsequent shutdown restore.
      if (basename(from)!=='client.js' || fs.readFileSync(from,'utf8')!=='original') return renameSync(from,to);
      const install = ()=>{
        writeFileSync(from+'.upgrade','upgraded');
        renameSync(from+'.upgrade',from);
      };
      if ('${timing}'!=='after-claim') install();
      renameSync(from,to);
      if ('${timing}'==='crash-after-install') crash();
      if ('${timing}'==='after-claim') install();
    };`);
  child.stdin.end(JSON.stringify(build)+'\n');
  const [code,signal] = await exit;
  if (timing==='crash-after-install') assert.equal(signal,'SIGKILL');
  else {
    assert.equal(code,1);
    assert.equal(readFileSync(entry,'utf8'),'upgraded');
  }
  assert.match(run('restore').stderr,/停止覆盖/);
  assert.equal(readFileSync(entry,'utf8'),'upgraded');
  assert.equal(readFileSync(store,'utf8'),'original');
  assert.ok(existsSync(journal));
});

test('a conflicting chunk cannot strand an installer entry claimed during a later publish',async t=>{
  const {entry,chunk,child,exit,start,run} = fixture(t,`
    fs.renameSync = (from,to)=>{
      if (basename(from)!=='client.js' || fs.readFileSync(from,'utf8')!=='new entry') return renameSync(from,to);
      for (const file of ['client.openui.js','client.js']) {
        writeFileSync(file+'.upgrade','installed '+file);
        renameSync(file+'.upgrade',file);
      }
      renameSync(from,to);
      crash();
    };`);
  await start();
  child.stdin.end(JSON.stringify({...build,files:[['client.openui.js','second chunk'],['client.js','second entry']]})+'\n');
  assert.equal((await exit)[1],'SIGKILL');
  assert.equal(existsSync(entry),false);
  assert.match(run('restore').stderr,/停止覆盖/);
  assert.equal(readFileSync(entry,'utf8'),'installed client.js');
  assert.equal(readFileSync(chunk,'utf8'),'installed client.openui.js');
  rmSync(entry);
  assert.equal(run('restore').status,1);
  assert.equal(existsSync(entry),false);
});

for (const timing of ['before','after','both']) test(`superseded claims never resurrect removed chunks: ${timing}`,async t=>{
  const {chunk,child,exit,start,run,backup} = fixture(t,`
    fs.renameSync = (from,to)=>{
      if (basename(from)!=='client.openui.js' || fs.readFileSync(from,'utf8')!=='new chunk') return renameSync(from,to);
      const install = value=>{
        writeFileSync(from+'.upgrade',value);
        renameSync(from+'.upgrade',from);
      };
      if ('${timing}'!=='after') install('${timing}'==='both'?'intervening chunk':'installed chunk');
      renameSync(from,to);
      if ('${timing}'!=='before') install('installed chunk');
    };`);
  await start();
  child.stdin.end(JSON.stringify({...build,files:[['client.openui.js','second chunk'],['client.js','second entry']]})+'\n');
  assert.equal((await exit)[0],1);
  assert.equal(readFileSync(chunk,'utf8'),'installed chunk');
  if (timing==='both') assert.equal(readFileSync(join(backup,'0.previous.conflict'),'utf8'),'intervening chunk');
  rmSync(chunk);
  assert.equal(run('restore').status,1);
  assert.equal(existsSync(chunk),false);
});

for (const timing of ['after-claim','after-link']) test(`restore resumes an interrupted publication with a late chunk: ${timing}`,async t=>{
  const {entry,chunk,store,child,exit,start,run} = fixture(t,`
    fs.renameSync = (from,to)=>{
      renameSync(from,to);
      if ('${timing}'==='after-claim' && basename(from)==='client.openui.js') crash();
    };
    fs.linkSync = (from,to)=>{
      linkSync(from,to);
      if ('${timing}'==='after-link' && basename(to)==='client.openui.js') crash();
    };`);
  const originalChunk = statSync(chunk).ino;
  await start({...build,files:[['client.js','first entry']]});
  child.stdin.end(JSON.stringify(build)+'\n');
  assert.equal((await exit)[1],'SIGKILL');
  if (timing==='after-claim') assert.equal(existsSync(chunk),false);
  else assert.equal(readFileSync(chunk,'utf8'),'new chunk');
  assert.equal(readFileSync(entry,'utf8'),'first entry');
  assert.equal(run('restore').status,0);
  assert.equal(statSync(chunk).ino,originalChunk);
  assert.equal(statSync(entry).ino,statSync(store).ino);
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

test('restore rechecks an entry replaced after chunk restoration and keeps the original links',async t=>{
  const {entry,chunk,store,backup,journal,child,exit,start,run} = fixture(t);
  await start();
  child.kill('SIGKILL');
  await exit;
  const result = run('restore',`
    fs.linkSync = (from,to)=>{
      linkSync(from,to);
      if (basename(to)==='client.openui.js') {
        const entry = ${JSON.stringify(entry)};
        writeFileSync(entry+'.upgrade','upgraded');
        renameSync(entry+'.upgrade',entry);
      }
    };`);
  assert.match(result.stderr,/停止覆盖/);
  assert.equal(readFileSync(chunk,'utf8'),'original chunk');
  assert.equal(readFileSync(entry,'utf8'),'upgraded');
  assert.ok(existsSync(journal));
  assert.equal(statSync(join(backup,'1')).ino,statSync(store).ino);
  assert.match(run('restore').stderr,/停止覆盖/);
});

test('restore publishes a late-added chunk before its entry and resumes after interruption',async t=>{
  const {entry,chunk,store,child,exit,start,run} = fixture(t);
  const originalChunk = statSync(chunk).ino;
  await start({...build,files:[['client.js','only entry']]});
  await start();
  child.kill('SIGKILL');
  await exit;
  const result = run('restore',`
    fs.linkSync = (from,to)=>{
      linkSync(from,to);
      if (to.endsWith('.js')) crash();
    };`);
  assert.equal(result.signal,'SIGKILL');
  assert.equal(statSync(chunk).ino,originalChunk);
  assert.equal(readFileSync(entry,'utf8'),'new entry');
  assert.equal(run('restore').status,0);
  assert.equal(statSync(entry).ino,statSync(store).ino);
});

for (const race of ['before','after','crash']) test(`restore never clobbers an install during the final swap: ${race}`,async t=>{
  const {entry,store,journal,child,exit,start,run} = fixture(t);
  await start();
  child.kill('SIGKILL');
  await exit;
  const result = run('restore',`
    fs.renameSync = (from,to)=>{
      if (basename(from)!=='client.js') return renameSync(from,to);
      const install = ()=>{
        writeFileSync(from+'.upgrade','upgraded');
        renameSync(from+'.upgrade',from);
      };
      if ('${race}'==='before') install();
      renameSync(from,to);
      if ('${race}'==='crash') crash();
      if ('${race}'==='after') install();
    };`);
  assert.ok(existsSync(journal));
  if (race==='crash') {
    assert.equal(result.signal,'SIGKILL');
    assert.equal(run('restore').status,0);
    assert.equal(statSync(entry).ino,statSync(store).ino);
  } else {
    assert.equal(result.status,1);
    assert.match(run('restore').stderr,/停止覆盖/);
    assert.equal(readFileSync(entry,'utf8'),'upgraded');
    rmSync(entry);
    assert.equal(run('restore').status,1);
    assert.equal(existsSync(entry),false);
  }
});
test('restore does not revive a removed chunk during a failed preflight',async t=>{
  const {entry,chunk,child,exit,start,run} = fixture(t);
  await start();
  child.kill('SIGKILL');
  await exit;
  const result = run('restore',`
    fs.linkSync = (from,to)=>{
      linkSync(from,to);
      if (basename(to)==='client.openui.js') {
        const entry = ${JSON.stringify(entry)};
        writeFileSync(entry+'.upgrade','upgrade');
        renameSync(entry+'.upgrade',entry);
      }
    };`);
  assert.equal(result.status,1);
  rmSync(chunk);
  assert.equal(run('restore').status,1);
  assert.equal(existsSync(chunk),false);
  assert.equal(readFileSync(entry,'utf8'),'upgrade');
});

for (const timing of ['before-claim','after-claim','before-link']) test(`package replacement never loses or revives a chunk: ${timing}`,async t=>{
  const {entry,chunk,child,exit,start,run} = fixture(t);
  await start();
  child.kill('SIGKILL');
  await exit;
  const result = run('restore',`
    const replace = ()=>{
      const dir = ${JSON.stringify(join(entry,'..'))};
      renameSync(dir,dir+'.old');
      fs.mkdirSync(dir);
      writeFileSync(dir+'/client.js','upgraded');
      if ('${timing}'==='before-claim') writeFileSync(dir+'/client.openui.js','upgraded chunk');
    };
    fs.renameSync = (from,to)=>{
      if (basename(from)!=='client.openui.js') return renameSync(from,to);
      if ('${timing}'==='before-claim') replace();
      renameSync(from,to);
      if ('${timing}'==='after-claim') replace();
    };
    fs.linkSync = (from,to)=>{
      if ('${timing}'==='before-link' && basename(to)==='client.openui.js') replace();
      linkSync(from,to);
    };`);
  assert.match(result.stderr,/安装目录已改变/);
  assert.equal(run('restore').status,1);
  if (timing==='before-claim') assert.equal(readFileSync(chunk,'utf8'),'upgraded chunk');
  else assert.equal(existsSync(chunk),false);
  assert.equal(readFileSync(entry,'utf8'),'upgraded');
});
test('restore distinguishes a reused live PID from the original process',async t=>{
  const {entry,journal,child,exit,start,run} = fixture(t);
  await start();
  child.kill('SIGKILL');
  await exit;
  const saved = JSON.parse(readFileSync(journal,'utf8'));
  writeFileSync(journal,JSON.stringify({...saved,pid:process.pid,started:'earlier boot'}));
  assert.equal(run('restore').status,0);
  assert.equal(readFileSync(entry,'utf8'),'original');
});

test('legacy PID-only journals protect a live owner and remain recoverable after exit',async t=>{
  const {entry,journal,child,exit,start,run} = fixture(t);
  await start();
  const {pid,files} = JSON.parse(readFileSync(journal,'utf8'));
  writeFileSync(journal,JSON.stringify({pid,files}));
  assert.match(run('restore').stderr,/仍在运行/);
  child.kill('SIGKILL');
  await exit;
  assert.equal(run('restore').status,0);
  assert.equal(readFileSync(entry,'utf8'),'original');
});

test('interruption during the first journal write does not block a new watch',async t=>{
  const {backup,exit,run} = fixture(t,`
    fs.writeFileSync = (path,...args)=>{
      writeFileSync(path,...args);
      if (basename(path)==='state.json.tmp') crash();
    };`);
  assert.equal((await exit)[1],'SIGKILL');
  assert.ok(!existsSync(backup));
  assert.equal(run('restore').status,0);
  assert.equal(run('watch').status,0);
});

test('interruption during recursive cleanup leaves the original usable and the profile unlocked',async t=>{
  const {entry,store,backup,child,exit,start,run} = fixture(t);
  await start();
  child.kill('SIGKILL');
  await exit;
  const result = run('restore',`
    const {rmSync} = fs;
    fs.rmSync = (path,options)=>{
      if (options?.recursive) crash();
      rmSync(path,options);
    };`);
  assert.equal(result.signal,'SIGKILL');
  assert.equal(statSync(entry).ino,statSync(store).ino);
  assert.ok(!existsSync(backup));
  assert.equal(run('watch').status,0);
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
