import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, mkdir, symlink, rm, chmod, stat, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { apply } from '../index.js'
const root = await mkdtemp(join(tmpdir(), 'dsh-preview-edit-test-'))
let handler, reject, missingFence = false, mode = 'workspace-write', policyRoot = root, fence = 0, pass = 0
const session = { header: { cwd: root } }
apply({ effect: fn => fn(), webServer: { register: route => { handler = route.handler; return () => {} } }, get: name => name === 'connection' ? (missingFence ? undefined : { requestRejection: () => { fence++; return reject } }) : name === 'sessions' ? { get: id => id === 'test' ? session : undefined } : name === 'sandboxPolicy' ? { resolve: () => ({ mode, workspaceRoot: policyRoot }) } : undefined })
async function request(path = 'a.txt', options = {}) {
  const payload = options.raw ?? (options.body === undefined ? '' : JSON.stringify(options.body))
  const req = Readable.from([Buffer.from(payload)]); req.url = '/dsh-file-preview-plus/edit?session=' + (options.session ?? 'test') + '&path=' + encodeURIComponent(path); req.method = options.method ?? 'GET'; req.headers = { 'content-type': 'application/json', ...(options.headers ?? {}) }
  const res = { statusCode: 200, headers: {}, setHeader(k,v) { this.headers[k]=v }, end(bytes) { this.bytes = bytes; if(bytes?.length) this.body = JSON.parse(String(bytes)) } }
  await handler(req,res); return res
}
const check = async (label, fn) => { await fn(); pass++; console.log('ok',label) }
try {
  await writeFile(join(root,'a.txt'), '\ufeffone\r\ntwo\r\n')
  await check('GET preserves UTF8 BOM and CRLF; revision hashes bytes', async () => { const r=await request(); assert.equal(r.statusCode,200); assert.equal(r.body.content,'\ufeffone\r\ntwo\r\n'); assert.match(r.body.revision,/^[a-f0-9]{64}$/); assert.equal(r.body.writable,true) })
  await check('unchanged POST preserves exact raw bytes', async () => { const old=await readFile(join(root,'a.txt')); const r=await request(); assert.equal((await request('a.txt',{method:'POST',body:r.body})).statusCode,200); assert.deepEqual(await readFile(join(root,'a.txt')),old) })
  await check('save is atomic replacement and preserves permissions', async () => { await chmod(join(root,'a.txt'),0o640); const r=await request(); const before=await stat(join(root,'a.txt')); const saved=await request('a.txt',{method:'POST',body:{revision:r.body.revision,content:'edited\r\n'}}); assert.equal(saved.statusCode,200); assert.equal(await readFile(join(root,'a.txt'),'utf8'),'edited\r\n'); const after=await stat(join(root,'a.txt')); assert.equal(after.mode & 0o777,0o640); assert.notEqual(after.ino,before.ino); assert.equal(saved.body.revision,(await request()).body.revision) })
  await check('stale revision is 409 and never overwrites',async()=>{ const r=await request(); await writeFile(join(root,'a.txt'),'external'); assert.equal((await request('a.txt',{method:'POST',body:{content:'bad',revision:r.body.revision}})).statusCode,409); assert.equal(await readFile(join(root,'a.txt'),'utf8'),'external') })
  await check('concurrent same-revision saves serialize; exactly one succeeds',async()=>{const r=await request();const replies=await Promise.all(['first','second'].map(content=>request('a.txt',{method:'POST',body:{content,revision:r.body.revision}})));assert.deepEqual(replies.map(r=>r.statusCode).sort(),[200,409])})
  await check('read-only permits reads and refuses writes',async()=>{mode='read-only';try{const r=await request();assert.equal(r.body.writable,false);assert.equal((await request('a.txt',{method:'POST',body:{content:'x',revision:r.body.revision}})).statusCode,403)}finally{mode='workspace-write'}})
  await check('auth precedes body parsing, scope and filesystem',async()=>{reject=403;try{const before=fence;const r=await request('../bad',{method:'POST',raw:'{'});assert.equal(r.statusCode,403);assert.equal(r.body,undefined);assert.equal(fence,before+1)}finally{reject=undefined}})
  await check('missing connection fence rejects reads and writes with 503',async()=>{missingFence=true;try{for(const method of ['GET','POST']){const r=await request('a.txt',{method,raw:'{'});assert.equal(r.statusCode,503);assert.equal(r.body,undefined)}}finally{missingFence=false}})
  await check('unknown session and absent workspace fail closed',async()=>assert.equal((await request('a.txt',{session:'missing'})).statusCode,404))
  await check('mismatched policy and Session workspace fails closed',async()=>{policyRoot=tmpdir();try{assert.equal((await request()).statusCode,403)}finally{policyRoot=root}})
  await check('absolute paths, dot segments, backslashes, drive names rejected',async()=>{for(const p of ['/etc/passwd','../a.txt','dir/../a.txt','C:/a.txt','a\\b.txt','./a.txt','a//b.txt','a.txt\0'])assert.equal((await request(p)).statusCode,400,p)})
  await check('existing unsupported files refused and missing files not created',async()=>{await writeFile(join(root,'bad.bin'),'text');assert.equal((await request('bad.bin')).statusCode,415);assert.equal((await request('missing.txt')).statusCode,404);assert.equal((await request('missing.txt',{method:'POST',body:{content:'new',revision:'0'.repeat(64)}})).statusCode,404)})
  await check('all symlink levels, including workspace root, refused',async()=>{await mkdir(join(root,'real'));await writeFile(join(root,'real','a.txt'),'safe');await symlink(join(root,'real'),join(root,'dir'));await symlink(join(root,'a.txt'),join(root,'link.txt'));assert.equal((await request('link.txt')).statusCode,403);assert.equal((await request('dir/a.txt')).statusCode,403);const saved=session.header.cwd;session.header.cwd=join(root,'dir');try{assert.equal((await request()).statusCode,403)}finally{session.header.cwd=saved}})
  await check('directories never treated as text',async()=>{await mkdir(join(root,'folder.txt'));assert.equal((await request('folder.txt')).statusCode,415)})
  await check('invalid UTF8, NUL and binary controls refused',async()=>{for(const bytes of [Buffer.from([0xff]),Buffer.from('x\0z'),Buffer.from([1,2,3])]){await writeFile(join(root,'bad.txt'),bytes);assert.equal((await request('bad.txt')).statusCode,415)}})
  await check('files over 2MiB refused without full read',async()=>{await writeFile(join(root,'big.txt'),Buffer.alloc(2*1024*1024+1,65));assert.equal((await request('big.txt')).statusCode,413)})
  await check('POST validates JSON, revision, content, unicode and payload limits',async()=>{const r=await request();for(const body of [{content:'x'},{content:1,revision:r.body.revision},{content:'x',revision:'wrong'}])assert.equal((await request('a.txt',{method:'POST',body})).statusCode,400);assert.equal((await request('a.txt',{method:'POST',raw:'{'})).statusCode,400);for(const content of ['\0','\ud800'])assert.equal((await request('a.txt',{method:'POST',body:{content,revision:r.body.revision}})).statusCode,415);assert.equal((await request('a.txt',{method:'POST',body:{content:'x'.repeat(2*1024*1024+1),revision:r.body.revision}})).statusCode,413);assert.equal((await request('a.txt',{method:'POST',headers:{'content-length':String(13*1024*1024)}})).statusCode,413)})
  await check('representative HTML LaTeX markdown CSV config and code supported',async()=>{for(const ext of ['html','tex','latex','csv','tsv','md','markdown','mdx','json','yaml','toml','js','py']){await writeFile(join(root,'file.'+ext),'text');assert.equal((await request('file.'+ext)).statusCode,200)}})
  await check('method and response cache controls correct',async()=>{const r=await request('a.txt',{method:'DELETE'});assert.equal(r.statusCode,405);assert.equal(r.headers.allow,'GET, POST');assert.equal((await request()).headers['cache-control'],'no-store')})
  await check('saves leave no temporary files',async()=>assert.equal((await readdir(root)).filter(name=>name.startsWith('.dsh-edit-')).length,0))
  console.log(`${pass} editing checks passed`)
} finally {
  const absolute=resolve(root)
  if (absolute !== root || !absolute.startsWith(resolve(tmpdir()) + '/dsh-preview-edit-test-')) throw new Error('Unexpected cleanup target: '+absolute)
  await rm(absolute,{recursive:true,force:true})
}
