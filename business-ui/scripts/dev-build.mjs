import { execFile } from 'node:child_process';
import { cpSync, existsSync, readdirSync, symlinkSync, unlinkSync, watch } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

// Run the package's real build, but never write endpoint-bound bundles into the release tree.
export async function buildDevPackage(src, dest, env, args = []) {
  for (const file of ['src','scripts','package.json','cordis.patch.yml']) {
    cpSync(join(src,file),join(dest,file),{recursive:true});
  }
  for (const file of ['index.js','skills','docs/openui.md']) {
    if (existsSync(join(src,file))) cpSync(join(src,file),join(dest,file),{recursive:true});
  }
  const deps = join(dest,'node_modules');
  symlinkSync(join(src,'node_modules'),deps,'junction');
  try {
    await run(process.execPath,['scripts/build.mjs',...args],{cwd:dest,env});
  } finally { unlinkSync(deps); }
}

// DSH polls the entry, not its lazy chunks. Always publish the entry last.
export function clientFiles(dir) {
  const chunks = readdirSync(dir).filter(file=>/^client\.[a-zA-Z0-9][\w.-]*\.js$/.test(file));
  return [...chunks.sort(),'client.js'];
}

export function watchSources(packages, rebuild, onError) {
  const timers = new Map(), watchers = [];
  let pending = Promise.resolve();
  function schedule(name) {
    clearTimeout(timers.get(name));
    const timer = setTimeout(()=>{
      pending = pending.then(()=>{
        if (timers.get(name) !== timer) return;
        timers.delete(name);
        return rebuild(name);
      }).catch(onError);
    },150);
    timers.set(name,timer);
  }
  function close() {
    for (const watcher of watchers) watcher.close();
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    return pending;
  }
  try {
    for (const [name,src] of packages) {
      watchers.push(watch(join(src,'src'),{recursive:true},()=>schedule(name)).on('error',onError));
    }
  } catch (error) { close(); throw error; }
  return {
    run() { pending = pending.then(()=>rebuild()); return pending; },
    close,
  };
}
