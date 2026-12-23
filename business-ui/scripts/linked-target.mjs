// Runs under the profile owner, locally or via docker exec. Only stdin carries builds.
import { createHash } from 'node:crypto';
import { existsSync, linkSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const [home, mode] = process.argv.slice(1);
const profile = realpathSync(resolve(home,'profiles/web'));
const backup = join(profile,'.business-ui-linked');
const journal = join(backup,'state.json');
const json = path=>JSON.parse(readFileSync(path,'utf8'));
const hash = data=>createHash('sha256').update(data).digest('hex');
const state = {pid:process.pid, files:[]};
function save() {
  writeFileSync(journal+'.tmp',JSON.stringify(state),{mode:0o600});
  renameSync(journal+'.tmp',journal);
}
function target(name, file) {
  if (!/^@[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*$/.test(name) || !/^client(?:\.[\w-][\w.-]*)?\.js$/.test(file)) throw Error('非法客户端路径');
  const path = join(profile,'node_modules',name,file);
  if (realpathSync(path)!==path || !lstatSync(path).isFile()) throw Error(`不支持链接安装：${name}/${file}`);
  return path;
}
function identity(path) {
  const {dev,ino} = lstatSync(path,{bigint:true});
  return `${dev}:${ino}:${hash(readFileSync(path))}`;
}
function checked(row) {
  const path = target(row.name,row.file);
  const id = identity(path);
  if (id!==row.current && id!==row.next && id!==row.original) throw Error(`安装文件已被其他进程替换，停止覆盖：${path}`);
  return {path,id};
}
function restore(files) {
  const plan = files.map((row,i)=>{
    const {path,id} = checked(row);
    const original = join(backup,String(i));
    if (identity(original)!==row.original) throw Error(`原件已改变：${original}`);
    return {path,original,changed:id!==row.original};
  });
  for (const {path,original,changed} of plan) if (changed) {
    const tmp = join(backup,'restore');
    rmSync(tmp,{force:true});
    linkSync(original,tmp);
    renameSync(tmp,path);
  }
  rmSync(backup,{recursive:true});
  console.log('已恢复原版客户端');
}
function publish({name,version,installedVersion=version,files}) {
  if (installedVersion!==version) {
    const release = /^(\d+\.\d+)\.(\d+)$/;
    const from = release.exec(installedVersion), to = release.exec(version);
    if (!from || !to || from[1]!==to[1] || Number(from[2])>=Number(to[2])) {
      throw Error(`仅允许从同一主次版本的较早补丁版联调：${name}@${installedVersion} → ${version}`);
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
    let row = state.files.find(r=>r.name===name && r.file===file);
    if (!row) {
      const original = identity(path);
      linkSync(path,join(backup,String(state.files.length)));
      row = {name,file,original,current:original};
      state.files.push(row);
    }
    if (checked(row).id!==row.current) throw Error(`安装文件已改变：${path}`);
    return {row,path,source};
  });
  if (batch.every(({row,source})=>row.current.endsWith(':'+hash(source)))) return;
  // Never truncate pnpm hard links. Journal both sides of each atomic rename for crash recovery.
  for (const [i,{row,source}] of batch.entries()) {
    const staged = join(backup,`new-${i}`);
    writeFileSync(staged,source,{flag:'wx',mode:0o644});
    row.next = identity(staged);
  }
  save();
  for (const [i,{row,path}] of batch.entries()) {
    if (checked(row).id!==row.current) throw Error(`安装文件已改变：${path}`);
    renameSync(join(backup,`new-${i}`),path);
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
    try { process.kill(saved.pid,0); throw Error('联调进程仍在运行，请先正常退出'); }
    catch (error) { if (error.code!=='ESRCH') throw error; }
    restore(saved.files);
  }
} else {
  if (existsSync(backup)) throw Error(`工作台已有联调或未恢复的备份：${backup}。确认旧进程已退出后使用 --restore`);
  mkdirSync(backup,{mode:0o700});
  save();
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
