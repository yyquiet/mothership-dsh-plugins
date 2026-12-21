import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const script = readFileSync(new URL('../client.js',import.meta.url),'utf8');
function harness(version='1.0',accept=true,initiallyAvailable=true) {
  let module, definition, registered, disposed=0, effects, waiting, release;
  const registrations=[], released=[];
  let hooks=[], cursor=0, layouts=[];
  const card=()=>null;
  const react={createElement:(type,props,...children)=>({type,props,children}),useState(initial){const i=cursor++; if (!(i in hooks)) hooks[i]=typeof initial==='function'?initial():initial; return [hooks[i],value=>{hooks[i]=typeof value==='function'?value(hooks[i]):value;}];},useLayoutEffect(fn){layouts.push(fn);}};
  const window={location:{origin:'http://127.0.0.1:9000',hostname:'127.0.0.1',pathname:'/workbench/'},addEventListener(){},removeEventListener(){},__ModuleLoader__:{load(v){module=v;}}};
  vm.runInNewContext(script,{window,URL,fetch:()=>Promise.reject(Error('network must not run during registration')),globalThis:{fetch:()=>Promise.reject(Error('network must not run during registration'))}});
  assert.equal(module.id,'@local/business-ui-tickets');
  const plugin = module.factory(request=>{
    assert.equal(request,'react'); return react;
  });
  const api={version,registerView(value){definition=value;if(!accept)return null;return {Card:card,release(source){released.push(source);},dispose(){disposed++;},invalidate(){}};}};
  const ctx={effect(fn){effects=fn();},slots:{entries(name){assert.equal(name,'shell.overlay');return [{options:{id:'business-ui.engine.v1'},component:{businessUI:api}}];},inject(name,fn){if(name==='business-ui.registry.v1'){waiting=fn;if(initiallyAvailable)release=fn();return ()=>release?.();} assert.equal(name,'tool.call.toolview');return fn();},register(options,component){registrations.push(options);registered=component;return ()=>{registered=undefined;};}}};
  plugin.apply(ctx);
  return { get definition(){return definition;},get registered(){return registered;},get disposed(){return disposed;},registrations,released,card,native:plugin.NativeTicketView,stop(){effects();},appear(){release=waiting();},disappear(){release?.();release=undefined;},render(props){cursor=0;layouts=[];const tree=registered(props);for(const fn of layouts) fn();return tree;},unmount(){hooks=[];layouts=[];} };
}

test('native classic-script client registers only its exact tool name and releases with engine',()=>{
  const f=harness(); assert.equal(f.registrations.length,1); assert.equal(f.registrations[0].name,'tool.call.toolview'); assert.equal(f.registrations[0].key,'ticket_reference'); assert.equal(f.definition.renderer.id,process.env.TICKETS_RENDERER||'openui'); assert.equal(f.definition.autoLoad,false);
  f.stop(); assert.equal(f.registered,undefined); assert.equal(f.disposed,1);
});
test('late registry declaration, engine withdrawal and reappearance do not duplicate live view',()=>{
  const f=harness('1.0',true,false); assert.equal(f.registered,undefined); f.appear(); assert.equal(typeof f.registered,'function'); f.disappear(); assert.equal(f.registered,undefined); f.appear(); assert.equal(typeof f.registered,'function'); f.stop(); assert.equal(f.disposed,2); assert.equal(f.registered,undefined);
});
test('incompatible engine or rejected definition never takes over native tool display',()=>{
  for(const f of [harness('2.0'),harness('1.0',false)]) { assert.equal(f.registrations.length,0); assert.equal(f.registered,undefined); f.stop(); }
});
function find(tree, type) {
  if (Array.isArray(tree)) { for (const node of tree) { const found=find(node,type); if(found)return found; } return null; }
  if (!tree || typeof tree!=='object') return null;
  return tree.type===type?tree:find(tree.children,type);
}
const toolProps = (ticketId='TKT-1001') => ({sessionId:'chat-a',toolName:'ticket_reference',phase:'result',callId:'call-a',block:{isError:false,name:'ticket_reference',callId:'call-a',call:{name:'ticket_reference',argsRaw:JSON.stringify({ticketId})},meta:{kind:'ticket.reference',schemaVersion:'1.0',ticketId}}});
test('source loss and stable-call replacement release before a new Card; unmount retains engine state',()=>{
  const f=harness();
  assert(find(f.render(toolProps()),f.card)); f.unmount(); assert.equal(f.released.length,0);
  assert(find(f.render(toolProps()),f.card));
  const replacement=toolProps('TKT-1002');
  assert.equal(find(f.render(replacement),f.card),null);
  assert.equal(f.released.length,1); assert.equal(f.released[0].reference.ticketId,'TKT-1001');
  assert.equal(find(f.render(replacement),f.card).props.source.reference.ticketId,'TKT-1002');
  assert.equal(find(f.render({...replacement,phase:'start'}),f.card),null);
  assert.equal(f.released.length,2); assert.equal(f.released[1].reference.ticketId,'TKT-1002');
  f.unmount(); assert.equal(f.released.length,2); f.stop();
});
test('native confirmation allows editing draft to cancel old confirmation',()=>{
  const f=harness(), edits=[];
  const snapshot={allowedActions:['ticket.transfer'],data:{account:{name:'Alice',id:'alice',customerId:'customer-a'},ticket:{title:'Fixture',status:'open',version:1,currentAssignee:'Alice',availableAssignees:[{value:'bob',label:'Bob'}]}}};
  const tree=f.native({snapshot,draft:{assigneeId:'bob',reason:'Before'},status:'confirming',setField:(...args)=>edits.push(args),requestAction:()=>assert.fail('must not submit')});
  assert.equal(find(tree,'fieldset').props.disabled,false);
  assert.equal(find(tree,'button').props.disabled,true);
  find(tree,'textarea').props.onChange({target:{value:'After'}});
  assert.deepEqual(edits,[['reason','After']]); f.stop();
});
