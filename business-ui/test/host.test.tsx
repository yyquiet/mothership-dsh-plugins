import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowProps } from '../src/flow';
import type { Node } from '../src/transcript';
import { mount, ENTRY_ID, REGISTRY_SLOT } from '../src/host';
import type { EngineAPI, ViewDefinition, ViewHandle } from '../src/contract';

type Disposer = () => void;
class RegistryFixture {
  private declared = new Set(['shell.overlay','sidebar.right.pane.tab','tool.call.toolview','conversation.chat.flow','conversation.session.header.utilities']);
  private watchers = new Map<string, Set<{run:()=>Disposer; off?:Disposer}>>();
  private rows = new Map<string, any[]>();
  entries(name:string) { return this.rows.get(name) ?? []; }
  inject(name:string,run:()=>Disposer) {
    const watchers=this.watchers.get(name)??new Set();this.watchers.set(name,watchers);
    const item:{run:()=>Disposer;off?:Disposer}={run};watchers.add(item);if(this.declared.has(name))item.off=run();
    return ()=>{watchers.delete(item);item.off?.();item.off=undefined;};
  }
  register(options:any,component:any) {
    if(!this.declared.has(options.name))throw Error('slot undeclared');
    const row={options,component};this.rows.set(options.name,[...this.entries(options.name),row]);
    for(const child of Object.keys(options.children??{})){this.declared.add(child);for(const watcher of this.watchers.get(child)??[])watcher.off=watcher.run();}
    let live=true;
    return ()=>{if(!live)return;live=false;for(const child of Object.keys(options.children??{})){this.declared.delete(child);for(const watcher of this.watchers.get(child)??[]){watcher.off?.();watcher.off=undefined;}}this.rows.set(options.name,this.entries(options.name).filter(r=>r!==row));};
  }
}
const observer=<T,>(value:T)=>({getSnapshot:()=>value,subscribe:()=>()=>{}});
const flush=()=>new Promise<void>(done=>setTimeout(done,0));
const definition:ViewDefinition={packageId:'@local/probe',viewId:'probe',contractVersion:'1.0',title:'Probe',sourceKinds:['probe'],renderer:{id:'native',version:'1.0'},component:()=>null,validateSource:()=>true,load:async()=>({data:{}}),validateSnapshot:()=>true};

for(const order of ['engine-first','consumer-first'])test(`nonvisual discovery, ${order}, disposal and restart`,async()=>{
  const slots=new RegistryFixture();let tabTypes=0;let handle:ViewHandle|null=null;let registrations=0;
  const ctx={slots,sidebarRightTabs:{register(){tabTypes++;return()=>{tabTypes--;};}},sidebarRight:{mounted:observer('session-a'),openTabs:observer([]),openTab(){},close(){},active:()=>undefined,isExpanded:()=>false},effect(run:()=>Disposer){return run();}};
  let stopEngine=()=>{};let stopConsumer=()=>{};
  const consumer=()=>slots.inject(REGISTRY_SLOT,()=>{
    const api:EngineAPI=slots.entries('shell.overlay').find(row=>row.options.id===ENTRY_ID)?.component?.businessUI;
    assert.equal(api.version,'2.0');handle=api.registerView(definition);assert.ok(handle);assert.equal(api.registerView(definition),null);registrations++;
    const stop=slots.inject('tool.call.toolview',()=>slots.register({name:'tool.call.toolview',key:'probe'},handle!.Card));
    return()=>{handle!.dispose();stop();};
  });
  const engine=()=>mount(ctx,async()=>({registerOpenUI:()=>null}));
  try{
    if(order==='engine-first'){stopEngine=engine();await flush();stopConsumer=consumer();}
    else{stopConsumer=consumer();assert.equal(handle,null);stopEngine=engine();await flush();}
    assert.equal(registrations,1);assert.equal(slots.entries('tool.call.toolview').length,1);assert.equal(tabTypes,1);
    const oldApi:EngineAPI=slots.entries('shell.overlay')[0].component.businessUI;
    stopEngine();assert.equal(slots.entries('tool.call.toolview').length,0);assert.equal(tabTypes,0);assert.equal(oldApi.registerView(definition),null);
    stopEngine=engine();await flush();assert.equal(registrations,2);assert.equal(slots.entries('tool.call.toolview').length,1);
    stopConsumer();assert.equal(slots.entries('tool.call.toolview').length,0);
    stopConsumer=consumer();assert.equal(registrations,3);
  }finally{stopConsumer();stopEngine();}
});

test('chunk load failure still declares native registry; retiring during async load leaves no registrations',async()=>{
  const slots=new RegistryFixture();const ctx={slots,sidebarRightTabs:{register:()=>()=>{}},sidebarRight:{mounted:observer('a'),openTabs:observer([]),openTab(){},close(){},active:()=>undefined,isExpanded:()=>false},effect(run:()=>Disposer){return run();}};
  let stop=mount(ctx,()=>Promise.reject(new Error('chunk')));await flush();assert.equal(slots.entries('shell.overlay').length,1);stop();
  let resolve!: (value:{registerOpenUI:()=>null})=>void;
  stop=mount(ctx,()=>new Promise(r=>{resolve=r;}));stop();resolve({registerOpenUI:()=>{throw Error('retired');}});await flush();assert.equal(slots.entries('shell.overlay').length,0);
});

test('a mounted flow follows replacements of the host grouped conversation snapshot', async () => {
  const slots = new RegistryFixture();
  let key = 'first';
  const snapshot = {
    subscribe:() => () => {},
    getSnapshot() {
      const members = [{kind:'node' as const, key}];
      return {views:{grouped: () => ({groupSource: () => observer({members})})}};
    },
  };
  const stop = mount({
    slots, sessions:{binding:id => ({sessionId:id} as import('../src/suggestion-session').Binding), sessionOf:() => undefined},
    uiConversation:{binding:() => ({snapshot, target:() => observer(undefined)})},
    sidebarRightTabs:{register:() => () => {}},
    sidebarRight:{mounted:observer('a'),openTabs:observer([]),openTab(){},close(){},active:() => undefined,isExpanded:() => false},
    effect:run => run(),
  }, async () => ({registerOpenUI:() => null}), () => null);
  try {
    await flush();
    const {component:Flow, options} = slots.entries('conversation.chat.flow')[0];
    const injected = options.inject('a');
    const node = (id: string): Node => ({key:id, kind:'user', location:{}, anchorSeq:1, visibility:'visible',
      data:{content:[{type:'text', text:id === 'first' ? '旧消息' : '新消息'}]}});
    const props: FlowProps = {
      sessionId:'a', entries:[{kind:'group',key:'group'}], pendingInputs:[],
      useChat:select => select({nodes:{get:node, source:id => observer(node(id))}}),
      useSession:select => select({running:false}), useSessionStatus:select => select(new Map()),
      openFile(){}, loadImage:async () => '', renderFactorySlot:(_, {content}) => content.text,
    };
    const render = () => renderToStaticMarkup(<Flow {...props} {...injected}/>);
    assert.match(render(), /旧消息/);
    key = 'second';
    const next = render();
    assert.match(next, /新消息/);
    assert.doesNotMatch(next, /旧消息/);
  } finally { stop(); }
});

test('missing or throwing uiConversation.target degrades suggestions without breaking the flow', async () => {
  const slots = new RegistryFixture();
  const stop = mount({
    slots,
    sessions:{binding:id => ({sessionId:id} as import('../src/suggestion-session').Binding), sessionOf:() => undefined},
    uiConversation:{binding:() => ({
      snapshot:observer({views:{grouped:() => undefined}}),
      target() { throw Error('target removed'); },
    })},
    sidebarRightTabs:{register:() => () => {}},
    sidebarRight:{mounted:observer('a'),openTabs:observer([]),openTab(){},close(){},active:() => undefined,isExpanded:() => false},
    effect:run => run(),
  }, async () => ({registerOpenUI:() => null}), () => null);
  try {
    await flush();
    const {options} = slots.entries('conversation.chat.flow')[0];
    const injected = options.inject('a');
    assert.equal(injected.suggestions, undefined);
    assert.equal(injected.groupedChat(), undefined);
  } finally { stop(); }
});
