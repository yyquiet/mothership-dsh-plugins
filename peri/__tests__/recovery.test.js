import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Ledger} from '../dist/0.3.3/ledger.js'
import {hostIdentity,processAlive} from '../dist/0.3.3/process-identity.js'
const host={pid:99,start:'123'}
function ready(l){l.acquire('w','s','/cwd','old',host,()=>false);l.bind('w','s','old','peri')}
test('closed sessions recover original Peri HOME and ID, never a new session',()=>{const l=new Ledger(':memory:');ready(l);l.closeRun('w','s','old');const prior=l.acquire('w','s','/cwd','new',host,()=>false);assert.equal(prior.peri_id,'peri');assert.equal(prior.home_owner,'old');l.bind('w','s','new','peri');assert.equal(l.lookup('w','s').home_owner,'old');l.close()})
test('running host or child cannot be reclaimed',()=>{const l=new Ledger(':memory:');ready(l);assert.throws(()=>l.acquire('w','s','/cwd','new',host,()=>true));l.process('w','s','old',999,'456');l.closeRun('w','s','old');assert.throws(()=>l.acquire('w','s','/cwd','new',host,()=>true));l.close()})
test('uncertain sends are never replayed or reclaimed',()=>{const l=new Ledger(':memory:');ready(l);l.prepare('w','s','old',1,['m']);l.closeRun('w','s','old');assert.equal(l.lookup('w','s').state,'unknown');assert.throws(()=>l.acquire('w','s','/cwd','new',host,()=>false));assert.deepEqual(l.seen('w','s',['m']),['m']);l.close()})
test('dead idle host recovers but changed cwd is denied',()=>{const l=new Ledger(':memory:');ready(l);assert.throws(()=>l.acquire('w','s','/other','new',host,()=>false));const prior=l.acquire('w','s','/cwd','new',host,()=>false);assert.equal(prior.peri_id,'peri');l.releaseUnattached('w','s','new');assert.equal(l.lookup('w','s').state,'closed');l.close()})
test('live PID blocks recovery and an unrecognized identity fails closed without start ticks', () => {
  const h = hostIdentity()
  assert.equal(processAlive(h.pid, h.start), true)
  if (process.platform === 'linux') assert.equal(processAlive(h.pid, h.start + '0'), false)
  else assert.throws(() => processAlive(h.pid, h.start + '0'), /身份/)
})
