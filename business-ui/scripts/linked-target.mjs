// Runs under the profile owner, locally or via docker exec. Only stdin carries builds.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, linkSync, lstatSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const [home, mode] = process.argv.slice(1);
const profile = realpathSync(resolve(home,'profiles/web'));
const backup = join(profile,'.business-ui-linked');
const journal = join(backup,'state.json');
const json = path=>JSON.parse(readFileSync(path,'utf8'));
const hash = data=>createHash('sha256').update(data).digest('hex');
const state = {pid:process.pid, files:[]};

function processStart(pid) {
  if (process.platform==='linux') {
    // Field 22 counts ticks since boot. The parenthesized command can itself contain spaces and ')'.
    const stat = readFileSync(`/proc/${pid}/stat`,'utf8');
    const ticks = stat.slice(stat.lastIndexOf(')')+2).split(' ')[19];
    return `${readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim()}:${ticks}`;
  }
  if (process.platform==='win32') {
    if (!Number.isSafeInteger(pid) || pid<=0) throw Error('无效的工作台进程号');
    return execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().Ticks`],{encoding:'utf8'}).trim();
  }
  return execFileSync('/bin/ps',['-p',String(pid),'-o','lstart='],{
    encoding:'utf8',env:{...process.env,LC_ALL:'C',TZ:'UTC'},
  }).trim();
}
function active({pid,started}) {
  if (pid===process.pid) return false;
  try { process.kill(pid,0); }
  catch (error) {
    if (error.code==='ESRCH') return false;
    if (error.code!=='EPERM') throw error;
  }
  // A legacy journal has no process fingerprint; don't evict a possible live owner.
  return !started || started===processStart(pid);
}
function save(path=journal) {
  writeFileSync(path+'.tmp',JSON.stringify(state),{mode:0o600});
  renameSync(path+'.tmp',path);
}
function initialize() {
  if (existsSync(backup)) throw Error(`工作台已有热加载或未恢复的备份：${backup}。确认旧进程已退出后使用 --restore`);
  state.started = processStart(process.pid);
  const stage = mkdtempSync(backup+'.init-');
  try {
    save(join(stage,'state.json'));
    renameSync(stage,backup);
  } catch (error) {
    rmSync(stage,{recursive:true,force:true});
    throw error;
  }
}
function directoryId(name) {
  const dir = join(profile,'node_modules',name);
  const st = lstatSync(dir,{bigint:true});
  if (!st.isDirectory() || realpathSync(dir)!==dir) throw Error(`不支持链接安装：${name}`);
  return `${st.dev}:${st.ino}`;
}
function verifyDirectory(row) {
  const id = directoryId(row.name);
  if (row.directory && id!==row.directory) throw Error(`安装目录已改变，停止覆盖：${row.name}`);
  row.directory = id; // Legacy journals predate directory fingerprints.
}
// This helper runs in a dedicated, single-threaded target process. Use the OS
// working directory as a pinned directory handle, not a checked absolute path
// that an installer can redirect between stat and rename/link.
function inPackage(row, exchange) {
  process.chdir(join(profile,'node_modules',row.name));
  try {
    const st = lstatSync('.',{bigint:true});
    if (`${st.dev}:${st.ino}`!==row.directory) throw Error(`安装目录已改变，停止覆盖：${row.name}`);
    exchange(row.file);
    verifyDirectory(row);
  } finally {
    process.chdir(profile);
  }
}
function target(name, file, parked) {
  if (!/^@[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*$/.test(name) || !/^client(?:\.[\w-][\w.-]*)?\.js$/.test(file)) throw Error('非法客户端路径');
  const path = join(profile,'node_modules',name,file);
  // An interrupted exchange may have claimed this file already.
  if (parked && !existsSync(path) && existsSync(parked) && lstatSync(parked).isFile()) return path;
  if (realpathSync(path)!==path || !lstatSync(path).isFile()) throw Error(`不支持链接安装：${name}/${file}`);
  return path;
}
function identity(path) {
  const digest = hash(readFileSync(path));
  const {dev,ino} = lstatSync(path,{bigint:true});
  return `${dev}:${ino}:${digest}`;
}
function known(row,id) {
  return id===row.current || id===row.next || id===row.original;
}
function checked(row) {
  const path = target(row.name,row.file);
  verifyDirectory(row);
  const id = identity(path);
  if (!known(row,id)) throw Error(`安装文件已被其他进程替换，停止覆盖：${path}`);
  return {path,id};
}
function settleClaim(row,parked,file) {
  if (!existsSync(file)) linkSync(parked,file);
  else {
    // A replacement now owns this path. Keep unknown displaced files for
    // manual reconciliation, but never auto-restore them on a later retry.
    const id = identity(parked);
    if (!known(row,id) && identity(file)!==id) {
      renameSync(parked,parked+'.conflict');
      return;
    }
  }
  rmSync(parked);
}
function exchange(row,path,id,parked,source) {
  inPackage(row,file=>{
    // Claim the actual inode, then publish without replacing anything created in the gap.
    renameSync(file,parked);
    try {
      if (identity(parked)!==id) throw Error(`安装文件已改变，停止覆盖：${path}`);
      verifyDirectory(row);
      linkSync(source,file);
    } catch (error) {
      settleClaim(row,parked,file);
      throw error;
    }
  });
  rmSync(parked);
}
function restore(files) {
  // A crash can strand the installer's inode mid-exchange. Give it back before
  // checking the batch: a conflict in a different chunk must not block this.
  for (const [i,row] of files.entries()) {
    const parked = join(backup,`${i}.previous`);
    if (!existsSync(parked)) continue;
    target(row.name,row.file,parked);
    verifyDirectory(row);
    inPackage(row,file=>settleClaim(row,parked,file));
  }
  const plan = files.map((row,i)=>{
    const original = join(backup,String(i));
    if (identity(original)!==row.original) throw Error(`原件已改变：${original}`);
    const parked = original+'.previous';
    if (existsSync(parked+'.conflict')) throw Error(`安装文件已改变，停止覆盖：${parked}.conflict`);
    const {path,id} = checked(row);
    return {row,path,original,parked,id};
  });
  // Keep original backup indices. A chunk can first appear in a later build, after its entry.
  plan.sort((a,b)=>Number(a.row.file==='client.js')-Number(b.row.file==='client.js'));
  for (const {row,path,original,parked,id} of plan) {
    if (checked(row).id!==id) throw Error(`安装文件已改变，停止覆盖：${path}`);
    if (id===row.original) continue;
    exchange(row,path,id,parked,original);
  }
  // A crash during removal must never expose a partially deleted journal to --restore.
  const retired = mkdtempSync(backup+'.done-');
  renameSync(backup,join(retired,'backup'));
  rmSync(retired,{recursive:true});
  console.log('已恢复原版客户端');
}
function publish({name,version,installedVersion=version,files}) {
  if (installedVersion!==version) {
    const release = /^(\d+\.\d+)\.(\d+)$/;
    const from = release.exec(installedVersion), to = release.exec(version);
    if (!from || !to || from[1]!==to[1] || Number(from[2])>=Number(to[2])) {
      throw Error(`仅允许从同一主次版本的较早补丁版热加载：${name}@${installedVersion} → ${version}`);
    }
  }
  const dir = join(profile,'node_modules',name);
  const pkg = json(join(dir,'package.json'));
  if (pkg.name!==name || pkg.version!==installedVersion || pkg.exports?.['./client']!=='./client.js' ||
      !json(join(profile,'package.json')).dsh.profile.bundles.includes(name)) {
    throw Error(`请先启用匹配的工作台安装包：${name}@${installedVersion}，当前版本 ${pkg.version}`);
  }
  if (files.at(-1)?.[0]!=='client.js') throw Error('缺少 client.js');
  const batch = files.map(([file,source])=>{
    const path = target(name,file);
    let index = state.files.findIndex(r=>r.name===name && r.file===file);
    let row = state.files[index];
    if (!row) {
      const original = identity(path);
      index = state.files.length;
      linkSync(path,join(backup,String(index)));
      row = {name,file,original,current:original};
      state.files.push(row);
    }
    if (checked(row).id!==row.current) throw Error(`安装文件已改变：${path}`);
    return {row,path,source,parked:join(backup,`${index}.previous`)};
  });
  if (batch.every(({row,source})=>row.current.endsWith(':'+hash(source)))) return;
  // Never truncate pnpm hard links. Journal both sides before claiming any file.
  for (const [i,{row,source}] of batch.entries()) {
    const staged = join(backup,`new-${i}`);
    writeFileSync(staged,source,{flag:'wx',mode:0o644});
    row.next = identity(staged);
  }
  save();
  for (const [i,{row,path,parked}] of batch.entries()) {
    if (checked(row).id!==row.current) throw Error(`安装文件已改变：${path}`);
    const staged = join(backup,`new-${i}`);
    exchange(row,path,row.current,parked,staged);
    rmSync(staged);
    row.current = row.next;
    delete row.next;
  }
  save();
  console.log(`HMR: ${name} 客户端已更新`);
}

if (mode==='restore') {
  if (!existsSync(backup)) console.log('没有待恢复的调试文件');
  else {
    if (realpathSync(backup)!==backup) throw Error('拒绝链接备份目录');
    const saved = json(journal);
    if (active(saved)) throw Error('热加载进程仍在运行，请先正常退出');
    restore(saved.files);
  }
} else {
  initialize();
  const lines = createInterface({input:process.stdin});
  const stop = ()=>lines.close();
  for (const signal of ['SIGTERM','SIGINT','SIGHUP']) process.on(signal,stop);
  const lease = setTimeout(stop,30000);
  try {
    console.log('工作台已连接');
    for await (const line of lines) {
      lease.refresh();
      if (line==='quit') break;
      if (!line) continue;
      const build = JSON.parse(line);
      publish(build);
      console.log(`已同步 ${build.name}@${build.version}`);
    }
  } finally {
    clearTimeout(lease);
    lines.close();
    process.stdin.destroy();
    restore(state.files);
  }
}
