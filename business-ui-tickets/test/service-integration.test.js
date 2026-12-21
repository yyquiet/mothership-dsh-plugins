import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createService, checkFields } from '../src/service.js';
import { createController, ACTION } from '../src/business.js';
import { publicReference } from '../src/reference.js';

const dir = process.env.TICKETS_TEST_SERVICE_DIR || fileURLToPath(new URL('../example-service/',import.meta.url));
const installed = existsSync(join(dir,'server.mjs'));
const workbench='http://127.0.0.1:49101';
const source={kind:'ticket.reference',id:'call-a',context:{sessionId:'chat-a'},reference:publicReference({ticketId:'TKT-1001'}),writable:true};
const cookie = (response,name)=>response.headers.getSetCookie().find(v=>v.startsWith(name+'='))?.split(';')[0];

test('real service roundtrip: lost write response, original-key recovery, requery, account and permission change', {skip:!installed}, async t=>{
  const {openDatabase,seedDatabase}=await import(pathToFileURL(join(dir,'db.mjs')));
  const {startService}=await import(pathToFileURL(join(dir,'server.mjs')));
  const db=openDatabase(':memory:'); const credentials=seedDatabase(db);
  const {server,origin}=await startService({db,port:0,allowedOrigins:[workbench]});
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();});
  let cookieJar, lost=false, errCount=0, writes=0;
  // Node-only test cookie jar. The real browser manages the HttpOnly cookie itself.
  async function login(username) {
    const page=await fetch(origin+'/login');
    const csrf=/name="csrf" value="([A-Za-z0-9_-]+)"/.exec(await page.text())[1];
    const response=await fetch(origin+'/login',{method:'POST',redirect:'manual',headers:{Origin:origin,Cookie:[cookie(page,'tickets_login'),cookieJar].filter(Boolean).join('; ')},body:new URLSearchParams({csrf,username,password:credentials[username]})});
    assert.equal(response.status,303);cookieJar=cookie(response,'tickets_session');assert(cookieJar);
  }
  const service=createService(origin,async(url,init)=>{
    const response=await fetch(url,{...init, headers:{...init.headers,Origin:workbench,...(cookieJar?{Cookie:cookieJar}:{})}});
    if (url.endsWith('/transfer')) { writes++; if(lost){await response.arrayBuffer(); lost=false;throw new Error('simulated response loss');} }
    return response;
  });
  const controller=createController(service,{invalidate:()=>errCount++});
  await assert.rejects(controller.load({source}),e=>e.code==='UNAUTHENTICATED');
  await login('alice');
  const before=await controller.load({source}); assert.equal(before.data.ticket.currentAssignee,'Alice');
  const fields={assigneeId:'bob',reason:'Authorized integration fixture'}; assert(checkFields(fields,before));
  const confirmation={source,identity:before.identity,target:before.target,version:before.version,actionId:ACTION,fields,idempotencyKey:randomUUID()};
  lost=true;
  assert.equal((await controller.submit(confirmation)).status,'unknown');
  assert.equal((await controller.recover({...confirmation})).status,'success');
  const after=await controller.load({source}); assert.equal(after.data.ticket.currentAssignee,'Bob'); assert.equal(after.version,before.version+1); assert.equal(writes,1);
  // A service-side login replacement bypassing the UI is still caught before an old confirmation can issue a write.
  await login('bob'); assert.equal((await controller.submit({...confirmation,version:after.version})).status,'unauthorized'); assert.equal(writes,1);
  const readonly=await controller.load({source}); assert.deepEqual(readonly.allowedActions,[]);
  db.prepare('UPDATE accounts SET can_read=0 WHERE id=?').run('bob');
  const beforeDenial=errCount;
  await assert.rejects(controller.load({source}),e=>e.code==='FORBIDDEN'); assert.equal(errCount,beforeDenial);
  await login('carol'); await assert.rejects(controller.load({source}),e=>e.code==='IDENTITY_CHANGED');
  await assert.rejects(controller.load({source}),e=>e.code==='NOT_FOUND');
  assert.equal(await controller.logout(),true);
  await assert.rejects(controller.load({source}),e=>e.code==='UNAUTHENTICATED');
  controller.dispose();
});
