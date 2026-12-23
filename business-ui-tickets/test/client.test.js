import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const script = readFileSync(new URL('../client.js',import.meta.url),'utf8');
function harness({version='2.0',controls={version:'1.0',Button:'button'},supportsAccessPanel=true,acceptView=true,acceptContent=true,initiallyAvailable=true,responses=[]}={}) {
  let module, definition, registered, disposed=0, effects, waiting, release;
  const listeners=new Set(), released=[], requests=[], invalidations=[];
  let hooks=[], cursor=0, layouts=[], observeStore;
  const card=()=>null;
  const react={
    createElement:(type,props,...children)=>({type,props,children}),
    useState(initial){const i=cursor++; if (!(i in hooks)) hooks[i]=typeof initial==='function'?initial():initial; return [hooks[i],value=>{hooks[i]=typeof value==='function'?value(hooks[i]):value;}];},
    useLayoutEffect(fn){layouts.push(fn);},
    useSyncExternalStore(subscribe,getSnapshot){
      const value=getSnapshot();
      observeStore?.(subscribe,getSnapshot,value);
      return value;
    },
  };
  const window={
    location:{origin:'http://127.0.0.1:9000',hostname:'127.0.0.1',pathname:'/workbench/'},
    addEventListener(_,fn){listeners.add(fn);}, removeEventListener(_,fn){listeners.delete(fn);},
    __ModuleLoader__:{load(v){module=v;}},
  };
  const fetch=async url=>{requests.push(url); if(responses.length) return responses.shift(); throw Error('unexpected service request');};
  vm.runInNewContext(script,{window,URL,fetch,AbortSignal,TextDecoder});
  assert.equal(module.id,'@local/business-ui-tickets');
  const plugin = module.factory(request=>{
    assert.equal(request,'react'); return react;
  });
  const api={version,controls,supportsAccessPanel,
    registerView(value){
      definition=value;
      if(!acceptView)return null;
      return {Card:card,release(source){released.push(source);},dispose(){disposed++;},invalidate(keep){invalidations.push(keep);}};
    },
    registerContent(content){
      assert.equal(registered,undefined);
      if (acceptContent instanceof Error) throw acceptContent;
      if (!acceptContent) return null;
      registered=content;
      return ()=>{registered=undefined;};
    },
  };
  const ctx={effect(fn){effects=fn();},slots:{
    entries(name){
      assert.equal(name,'shell.overlay');
      return [{options:{id:'business-ui.engine.v2'},component:{businessUI:api}}];
    },
    inject(name,fn){
      assert.equal(name,'business-ui.registry.v2');
      waiting=fn;
      if(initiallyAvailable)release=fn();
      return ()=>release?.();
    },
  }};
  plugin.apply(ctx);
  return {
    get definition(){return definition;},get registered(){return registered;},get disposed(){return disposed;},
    listeners,released,requests,invalidations,card,native:plugin.NativeTicketView,
    stop(){effects();},appear(){release=waiting();},disappear(){release?.();release=undefined;},
    render(props){cursor=0;layouts=[];const tree=registered.component(props);for(const fn of layouts) fn();return tree;},
    unmount(){hooks=[];layouts=[];},
    mountAccess(props){
      const panel=definition.accessPanel;
      let tree, unsubscribe;
      // No parent render: an idle sibling updates only when its external snapshot changes.
      observeStore=(subscribe,getSnapshot,value)=>{
        unsubscribe=subscribe(()=>{
          const next=getSnapshot();
          if(Object.is(next,value)) return;
          value=next;
          tree=panel(props);
        });
      };
      try { tree=panel(props); } finally { observeStore=undefined; }
      return {get tree(){return tree;}, unmount(){unsubscribe();}};
    },
  };
}

function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== 'object') return [];
  return [tree,...nodes(tree.children)];
}
const find = (tree,type) => nodes(tree).find(node=>node.type===type) ?? null;
const toolProps = (ticketId='TKT-1001') => ({
  kind:'tool',sessionId:'chat-a',toolName:'ticket_reference',phase:'result',callId:'call-a',
  block:{kind:'tool-result',isError:false,name:'ticket_reference',callId:'call-a',
    call:{name:'ticket_reference',argsRaw:JSON.stringify({ticketId})},
    meta:{kind:'ticket.reference',schemaVersion:'1.0',ticketId}},
});

test('v2 contributes only paired ticket results and retains the v1 protected view contract',()=>{
  const f=harness();
  const {id,kind,toolName,match}=f.registered;
  assert.equal(id,'@local/business-ui-tickets');
  assert.equal(kind,'tool');
  assert.equal(toolName,'ticket_reference');
  assert.equal(f.definition.contractVersion,'1.0');
  assert.equal(f.definition.renderer.version,'1.0');
  assert.equal(f.definition.renderer.id,process.env.TICKETS_RENDERER||'openui');
  assert.equal(f.definition.autoLoad,false);
  const input=toolProps(), {block}=input;
  assert.equal(match(input),true);
  for(const change of [
    {kind:'deliverable'},{toolName:'ticket_reference_extra'},{sessionId:''},{phase:'start'},
    {callId:'other'},{callId:'',block:{...block,callId:''}},
    {block:{...block,kind:'tool-call'}},{block:{...block,call:null}},
    {block:{...block,call:{...block.call,name:'other'}}},{block:{...block,isError:true}},
    {block:{...block,meta:toolProps('TKT-1002').block.meta}},
    {block:{...block,meta:{...block.meta,account:'private'}}},
  ]) assert.equal(match({...input,...change}),false);
  assert.equal(f.requests.length,0);
  f.stop(); assert.equal(f.registered,undefined); assert.equal(f.disposed,1);
});

test('ticket layout retains ordered prose around a single authorized query entry, without a second tool history',()=>{
  const f=harness();
  const before={type:'p',children:['说明']},after={type:'p',children:['结论']};
  const ticket=f.render({...toolProps(),cwd:'/project',inspect:()=>assert.fail('process inspection belongs to the engine')});
  const reply=f.registered.layout({children:[before,ticket,after]});
  assert.equal(reply.props['data-business-layout'],'ticket');
  assert(find(reply,'h2'));
  const items=nodes(reply), card=find(reply,f.card);
  assert(card);
  assert.deepEqual(items.filter(node=>node.type==='p'||node.type===f.card),[before,card,after]);
  assert.equal(card.props.source.context.workspaceId,'/project');
  assert.equal(card.props.source.reference.ticketId,'TKT-1001');
  assert(f.definition.validateSource(card.props.source));
  assert.equal(card.props.fallback,undefined);
  let queries=0;
  const access=()=>f.definition.accessPanel({source:card.props.source,status:'idle',authorized:false,refresh:()=>queries++});
  const panel=access(), link=find(panel,'a');
  assert.equal(new URL(link.props.href).pathname,'/login');
  assert.deepEqual(link.children,['立即登录']);
  assert.deepEqual(nodes(panel).filter(node=>node.type==='button').flatMap(node=>node.children),['查询工单']);
  link.props.onClick();
  const query=find(access(),'button');
  assert.deepEqual(query.children,['已登录，查询工单']);
  query.props.onClick();
  assert.equal(queries,1);
  assert.deepEqual(f.invalidations,[true]);
  assert.equal(f.requests.length,0);
  f.stop();
});

test('unqueried cards track login and expiry without acquiring a ticket or issuing a query',async()=>{
  const session={account:{id:'alice',customerId:'customer-a',name:'Alice'},csrfToken:'csrf-a',sessionId:'login-a'};
  const ticket={id:'TKT-1001',title:'Private fixture',status:'open',version:1,currentAssignee:{id:'alice',name:'Alice'},availableAssignees:[],canTransfer:false};
  const f=harness({responses:[Response.json(session),Response.json({account:session.account,sessionId:session.sessionId,ticket}),new Response(null,{status:401})]});
  const source=find(f.render(toolProps()),f.card).props.source;
  const idle=id=>f.mountAccess({source:{...source,id},status:'idle',authorized:false,refresh:()=>assert.fail('sibling requested a ticket')});
  const sibling=idle('call-b'), removed=idle('call-c');
  const buttons=panel=>nodes(panel.tree).filter(node=>node.type==='button').flatMap(node=>node.children);
  find(removed.tree,'a').props.onClick();
  assert.deepEqual(buttons(sibling),['已登录，查询工单']);
  removed.unmount();
  await f.definition.load({source});
  assert.deepEqual(find(sibling.tree,'a').children,['切换账号']);
  assert.deepEqual(find(sibling.tree,'span').children,['已登录业务账号，查询后可查看工单详情。']);
  assert.deepEqual(buttons(sibling),['查询工单','退出业务账号']);
  assert.deepEqual(buttons(removed),['已登录，查询工单']);
  assert.deepEqual(f.requests.map(url=>new URL(url).pathname),['/api/session','/api/tickets/TKT-1001']);
  assert.deepEqual(f.invalidations,[true]);
  await assert.rejects(f.definition.load({source}),{code:'UNAUTHENTICATED'});
  assert.deepEqual(find(sibling.tree,'a').children,['重新登录']);
  assert.deepEqual(buttons(sibling),['查询工单']);
  assert.equal(f.requests.length,3);
  sibling.unmount(); f.stop();
});

test('late registry declaration, engine withdrawal and reappearance do not duplicate live view',()=>{
  const f=harness({initiallyAvailable:false});
  assert.equal(f.registered,undefined);
  f.appear(); assert.equal(typeof f.registered.component,'function');
  f.disappear(); assert.equal(f.registered,undefined); assert.equal(f.listeners.size,0);
  f.appear(); assert.equal(typeof f.registered.component,'function');
  f.stop(); assert.equal(f.disposed,2); assert.equal(f.registered,undefined); assert.equal(f.listeners.size,0);
});
test('incompatible engine or rejected definition never takes over tool content',()=>{
  for(const f of [harness({version:'1.0'}),harness({controls:null}),harness({supportsAccessPanel:false}),harness({acceptView:false})]) {
    assert.equal(f.registered,undefined); assert.equal(f.listeners.size,0); f.stop();
  }
});
test('rejected or interrupted content registration rolls back the view and authorization controller',async()=>{
  for(const acceptContent of [false,Error('registration interrupted')]) {
    const f=harness({acceptContent,initiallyAvailable:false});
    if (acceptContent instanceof Error) assert.throws(()=>f.appear(),acceptContent);
    else f.appear();
    assert.equal(f.registered,undefined);
    assert.equal(f.disposed,1);
    assert.equal(f.listeners.size,0);
    const source={kind:'ticket.reference',id:'call-a',context:{sessionId:'chat-a'},reference:toolProps().block.meta};
    await assert.rejects(f.definition.load({source}),{code:'IDENTITY_CHANGED'});
    assert.equal(f.requests.length,0);
    f.stop(); assert.equal(f.disposed,1);
  }
});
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
test('native Select and registered confirmation distinguish a recipient named like the current assignee',async()=>{
  const session={account:{id:'alice',customerId:'customer-a',name:'Alice'},csrfToken:'csrf-a',sessionId:'login-a'};
  const ticket={id:'TKT-1001',title:'Private fixture',status:'open',version:1,currentAssignee:{id:'alice',name:'Alex'},
    availableAssignees:[{id:'bob',name:'Alex'}],canTransfer:true};
  const f=harness({responses:[Response.json(session),Response.json({account:session.account,sessionId:session.sessionId,ticket})]});
  const source=find(f.render(toolProps()),f.card).props.source;
  const snapshot=await f.definition.load({source}), draft={reason:'handover'};
  const tree=f.native({controls:{Button:'button',Label:'label',Textarea:'textarea',Select:'choice'},snapshot,draft,status:'ready',
    setField:(key,value)=>{draft[key]=value;}});
  assert.equal(find(tree,'strong').children[0],'[alice] Alex');
  const choice=find(tree,'choice').props;
  assert.equal(choice.options[0].label,'[bob] Alex');
  choice.onValueChange(choice.options[0].value);
  assert.equal(draft.assigneeId,'bob');
  const {lines}=f.definition.actions['ticket.transfer'].describe({...snapshot,fields:draft},snapshot);
  assert(lines.includes('当前处理人：[alice] Alex'));
  assert(lines.includes('接手人：[bob] Alex'));
  f.stop();
});
test('native confirmation allows editing draft to cancel old confirmation',()=>{
  const f=harness(), edits=[];
  const snapshot={allowedActions:['ticket.transfer'],data:{account:{name:'Alice',id:'alice',customerId:'customer-a'},ticket:{title:'Fixture',status:'open',version:1,currentAssignee:'Alice',availableAssignees:[{value:'bob',label:'Bob'}]}}};
  const tree=f.native({controls:{Button:'button',Label:'label',Textarea:'textarea',Select:'choice'},snapshot,draft:{assigneeId:'bob',reason:'Before'},status:'confirming',setField:(...args)=>edits.push(args),requestAction:()=>assert.fail('must not submit')});
  assert.equal(find(tree,'fieldset').props.disabled,false);
  assert.equal(find(tree,'button').props.disabled,true);
  assert.equal(find(tree,'choice').props.value,'bob');
  find(tree,'textarea').props.onChange({target:{value:'After'}});
  assert.deepEqual(edits,[['reason','After']]); f.stop();
});
