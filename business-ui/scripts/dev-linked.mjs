import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildDevPackage, clientFiles, watchSources } from './dev-build.mjs';

const {values:args} = parseArgs({options:{
  workbench:{type:'string'}, home:{type:'string'}, node:{type:'string'},
  installed:{type:'string',multiple:true,default:[]},
  package:{type:'string',multiple:true,default:[]}, restore:{type:'boolean'}, help:{type:'boolean'},
}});
if (args.help) {
  console.log(`npm run dev:linked -- (--workbench http://<工作台 UUID>.localhost:3011 | --home <DSH_HOME>)
  --node <容器名>     本机 Mothership Docker 沙箱节点（默认 mothership-sandbox-node-1）
  --package <目录>   额外联调已安装的业务包，可重复；默认只监听引擎
  --installed <包名@版本>   锁定已核对的较早补丁版安装包（可重复），默认要求与源码同版本
  --restore          异常中断后恢复原件，不启动监听
运行时输入 q 或 Ctrl+C 恢复并退出。仅限本人独占的本机开发工作台。`);
  process.exit(0);
}

// Pin both containers by ID and match the exact workspace data mount, never the first sandbox.
function dockerTarget(address) {
  const url = new URL(address);
  const id = url.hostname.split('.')[0];
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id) || url.hostname!==id+'.localhost' ||
      !['http:','https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname!=='/') {
    throw Error('只接受本机工作台地址：http://<工作台 UUID>.localhost:3011，不含路径或登录参数');
  }
  const run = (...argv)=>execFileSync('docker',argv,{encoding:'utf8',timeout:10000}).trim();
  const socket = process.env.DOCKER_HOST || run('context','inspect','--format','{{.Endpoints.docker.Host}}');
  if (!/^(unix:\/\/\/|npipe:\/\/)/.test(socket)) throw Error('只支持本机 Docker socket');
  const node = args.node ?? 'mothership-sandbox-node-1';
  if (!/^[a-zA-Z0-9][\w.-]*$/.test(node)) throw Error('无效的沙箱节点容器名');
  const docker = ['--host',socket];
  const outer = run(...docker,'inspect','--type','container','--format','{{.Id}}',node);
  const inner = [...docker,'exec',outer,'docker'];
  const ids = run(...inner,'ps','--no-trunc','--filter','name=^/sandbox-','--format','{{.ID}}').split('\n').filter(Boolean);
  const matches = ids.filter(cid=>run(...inner,'inspect','--format','{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}',cid)===`/workspace/workspaces/${id}/data`);
  if (matches.length!==1) throw Error('未找到唯一的运行中工作台，请核对地址、Docker 节点及 /data 挂载');
  console.log(`联调目标：${url.origin} (${node})`);
  return ['docker',[...docker,'exec','-i',outer,'docker','exec','-i','--user','node',matches[0],'node'],'/data/home'];
}

if (!!args.home===!!args.workbench || (args.home && args.node)) throw Error('必须指定 --workbench 或 --home，详见 --help');
const [bin,argv,home] = args.home ? [process.execPath,[],realpathSync(args.home)] : dockerTarget(args.workbench);
const packages = new Map();
if (!args.restore) {
  for (const src of [fileURLToPath(new URL('../',import.meta.url)),...args.package.map(p=>resolve(p))]) {
    const {name} = JSON.parse(readFileSync(join(src,'package.json'),'utf8'));
    if (packages.has(name)) throw Error(`重复包名：${name}`);
    if (name==='@local/business-ui-tickets' && !process.env.TICKETS_SERVICE_ORIGIN) throw Error('联调工单必须明确设置 TICKETS_SERVICE_ORIGIN，避免误连默认服务');
    packages.set(name,src);
  }
}
const installed = new Map();
for (const pin of args.installed) {
  const at = pin.lastIndexOf('@');
  const name = pin.slice(0,at), version = pin.slice(at+1);
  if (at<=0 || !packages.has(name) || !version || installed.has(name)) throw Error(`无效或重复的安装版本：${pin}`);
  installed.set(name,version);
}
const helper = readFileSync(new URL('./linked-target.mjs',import.meta.url),'utf8');
const child = spawn(bin,[...argv,'--input-type=module','-e',helper,'--',home,args.restore?'restore':'watch'],{stdio:['pipe','pipe','inherit'],detached:process.platform!=='win32'});
child.stdout.pipe(process.stdout);
const done = new Promise((ok,fail)=>{
  child.once('error',fail);
  child.once('close',(code,signal)=>code===0 ? ok() : fail(Error(`工作台联调已中断 (${signal ?? code})`)));
});
child.stdin.on('error',error=>{ if (error.code!=='EPIPE') console.error(error.message); });

async function start() {
  let stopping = false, engineReady = false;
  const beat = setInterval(()=>child.stdin.write('\n'),5000);
  function stop() {
    if (stopping) return;
    stopping = true;
    clearInterval(beat);
    child.stdin.end('quit\n');
  }
  for (const signal of ['SIGINT','SIGTERM','SIGHUP']) process.on(signal,stop);
  const input = process.stdin.isTTY ? createInterface({input:process.stdin,output:process.stdout}) : null;
  input?.on('line',line=>{ if (line.trim()==='q') stop(); });
  input?.on('SIGINT',stop);
  input?.on('close',stop);
  async function update(name) {
    if (stopping) return;
    const src = packages.get(name);
    const stage = mkdtempSync(join(tmpdir(),'bui-linked-'));
    try {
      const dest = join(stage,'build');
      await buildDevPackage(src,dest,process.env,name==='@local/business-ui' ? ['--linked'] : []);
      const pkg = JSON.parse(readFileSync(join(dest,'package.json'),'utf8'));
      if (pkg.name!==name) throw Error('包名变更，请重新启动联调');
      const files = clientFiles(dest).map(file=>[file,readFileSync(join(dest,file),'utf8')]);
      if (!stopping) child.stdin.write(JSON.stringify({name,version:pkg.version,installedVersion:installed.get(name),files})+'\n');
      if (name==='@local/business-ui') engineReady = true;
    } catch (error) {
      console.error(`${name} 构建失败，保留上一版，保存源码后重试：${error.message}`);
      if (name==='@local/business-ui' && !engineReady) { process.exitCode=1; stop(); }
    } finally { rmSync(stage,{recursive:true,force:true}); }
  }
  let watcher;
  try {
    watcher = watchSources(packages,async name=>{
      if (name) await update(name);
      else for (const key of packages.keys()) await update(key);
    },error=>{ console.error(error.message); stop(); process.exitCode=1; });
    console.log('仅联调本工作台的客户端，所有已打开页面均会生效。按 Ctrl+C 恢复。');
    await Promise.all([watcher.run(),done]);
    if (!stopping) throw Error('工作台连接已关闭，请重新启动联调');
  } finally {
    stop();
    input?.close();
    await watcher?.close();
    await done;
  }
}
if (args.restore) await done;
else await start();
