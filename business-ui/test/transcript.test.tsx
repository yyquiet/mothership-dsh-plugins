import React from 'react';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { Contents } from '../src/contents';
import { Transcript } from '../src/flow';
import type { SuggestionSession } from '../src/suggestion-session';
import type { Entry, Node, Pending, Turn } from '../src/transcript';
import type { PresentedFile as FileRecord } from '../src/contract';

const observe = <T,>(value: T) => ({getSnapshot: () => value, subscribe: () => () => {}});
const attachment = {path:'A.xlsx', seq:3, index:0};
function fixture(files: FileRecord[] = [], produced?: {path:string}[]) {
  const turn: Turn = {turn:1, start:{}, status:'closed', data:{source: () => observe({presented:files, produced})}};
  const items = new Map<string,Node>();
  function add(key: string, kind: string, anchorSeq: number, data: Node['data']) {
    const node: Node = {key,kind,anchorSeq,data,visibility:'visible',location:{turn}};
    items.set(key,node);
    return node;
  }
  const store = {get:(key:string)=>items.get(key), source:(key:string)=>observe(items.get(key))};
  const contents = new Contents();
  const render = (entries: Entry[], members: Entry[] = [], pending: Pending[] = [], suggestions?: SuggestionSession) => renderToStaticMarkup(<Transcript
    entries={entries} pendingInputs={pending} sessionId="s" suggestions={suggestions}
    useChat={select => select({nodes:store})} useSession={select => select({running:pending.length>0})} useSessionStatus={select => select(new Map())}
    groups={{groupSource: () => observe({members})}} contents={contents} MarkdownText={({text}) => <p>{text}</p>}
    openFile={()=>{}} loadImage={async()=>''} renderFactorySlot={(_, {content, facts}) => <>
      {content.attachments.map(item => (item as {file?:{name:string}}).file?.name ?? '图片预览')}
      {content.text}{content.referenceLabels}{(content.text !== '' || content.extraBlocks.length > 0) && facts.skillNames}
    </>}/>);
  return {turn, add, contents, render};
}
const ref = (key:string): Entry => ({key,kind:'node'});
const answer = (text:string) => ({blocks:[{kind:'reasoning',text:'SECRET'},{kind:'text',text}], status:'settled'});

test('hide only the closing assistant protocol across a standalone event and later turns, not user or intermediate examples', () => {
  const {add,render,turn} = fixture();
  turn.end = {data:{reason:{kind:'completed'}}};
  const fence = (label:string) => '```suggested-replies\n["' + label + '"]\n```';
  add('user','user',1,{content:[{type:'text',text:fence('用户示例')}]});
  add('early','assistant-step',2,{...answer(fence('中间步骤')),finalNode:{messageId:'a'}});
  add('final','assistant-step',3,{...answer('保留结论\n\n' + fence('仅限末尾')),finalNode:{messageId:'b'}});
  add('note','manual-compaction',4,{command:{outcome:null}}).location = {};
  add('tail','turn-tail',5,{closing:{finalNode:{messageId:'b'}},branchUnavailable:false});
  add('new','user',6,{content:[{type:'text',text:'新一轮'}]}).location = {turn:{...turn,turn:2}};
  for (const keys of [['user','early','final','tail'],['user','early','final','note','tail','new']]) {
    const html = render(keys.map(ref));
    assert.match(html,/用户示例.*中间步骤.*保留结论/s);
    assert.doesNotMatch(html,/仅限末尾|bui-suggestions/);
  }
});

test('settling a step does not reveal its protocol before the host decides which assistant closes the turn', () => {
  const {add,render,turn} = fixture();
  turn.status = 'open';
  add('a','assistant-step',1,{...answer('尚待确认\n\n```suggested-replies\n["查看详情"]\n```'),finalNode:{messageId:'a'}});
  const pending = render([ref('a')]);
  assert.match(pending,/尚待确认/);
  assert.doesNotMatch(pending,/suggested-replies|查看详情/);
  turn.status = 'closed';
  add('b','assistant-step',2,{...answer('最后结论'),finalNode:{messageId:'b'}});
  add('tail','turn-tail',3,{closing:{finalNode:{messageId:'b'}}});
  assert.match(render([ref('a'),ref('b'),ref('tail')]),/查看详情.*最后结论/s);
});

test('a protocol-only message needs a public answer such as a file delivery to support a group', () => {
  const session: SuggestionSession = {subscribe:() => () => {}, state:() => 'ready', async send() { throw Error('unexpected send'); }};
  for (const files of [[],[attachment]]) {
    const {add,render,turn} = fixture(files);
    turn.end = {data:{reason:{kind:'completed'}}};
    add('a','assistant-step',1,{...answer('```suggested-replies\n["查看详情"]\n```'),finalNode:{messageId:'a'}});
    add('tail','turn-tail',4,{closing:{finalNode:{messageId:'a'}},branchUnavailable:false});
    const html = render([ref('a'),ref('tail')],[],[],session);
    assert.doesNotMatch(html,/suggested-replies/);
    if (files.length) assert.match(html,/A.xlsx.*bui-suggestions.*查看详情/s);
    else assert.doesNotMatch(html,/bui-suggestions|查看详情/);
  }
});
test('only consecutive image attachments form galleries; text, files and image permissions stay separate', () => {
  const {add,render} = fixture([{path:'检查图.png',seq:3,index:0}]);
  const image = {kind:'image',attachment:{url:'https://untrusted.invalid/file'}};
  add('a','assistant-step',1,{blocks:[image,image,{kind:'text',text:'对照图'},image,{kind:'reasoning',text:'hidden'}]});
  add('tail','turn-tail',4,{});
  const html = render([ref('a'),ref('tail')]);
  assert.equal(html.match(/data-business-card="images"/g)?.length,2);
  assert.match(html,/正在加载图片.*正在加载图片.*对照图.*正在加载图片.*检查图.png.*预览图片/s);
  assert.doesNotMatch(html,/untrusted|>hidden<|<img /);
});

test('only visible response parts, no raw reasoning, system prompts, response payload or out-of-window text', () => {
  const {add,render} = fixture();
  add('a','assistant-step',1,answer('once'));
  add('b','assistant-step',2,answer('hidden-message')).visibility='hidden';
  add('c','assistant-step',3,answer('outside'));
  add('d','system-prompt',4,answer('internal'));
  add('e','tool-call',5,{root:{kind:'tool-result',seq:5,callId:'a',name:'probe',isError:true,call:null,content:['raw-payload']}});
  const html = render([{kind:'group',key:'g'},{...ref('a'),groupPart:'response'},ref('b'),ref('d')],
    [{...ref('a'),groupPart:'reasoning'},ref('a'),ref('e')]);
  assert.doesNotMatch(html,/SECRET|hidden-message|outside|internal|raw-payload/);
  assert.equal(html.split('once').length,2);
  assert.doesNotMatch(html,/处理过程|步失败|probe|检查工具/);
});

test('process summarizes only attributable visible roots and separates follow-ups without disclosing arguments', () => {
  const {add, render, turn} = fixture();
  turn.status = 'open';
  const root = {kind:'tool-result' as const, seq:1, callId:'r', name:'read', isError:false,
    call:{name:'read',argsRaw:'secret-input'},content:['private-response'],subCalls:[{phase:'start',callId:'c',name:'nested'}]};
  add('r','tool-call',1,{root});
  add('skill-done','tool-call',1.5,{root:{kind:'tool-result', seq:1.5, callId:'sk1', name:'skill', isError:false, content:[], call:{name:'skill', argsRaw:'{"name":"suggested-replies"}'}}});
  add('duplicate','tool-call',2,{root});
  add('hidden','tool-call',3,{root:{...root,callId:'x'}}).visibility='hidden';
  add('bad','tool-call',4,{root:{...root,callId:'bad',name:'wrong'}});
  add('failed','tool-call',5,{root:{...root,callId:'f',isError:true}});
  add('interrupted','tool-call',6,{root:{...root,callId:'i',isError:true,error:{code:'interrupted'}}});
  add('a','assistant-step',7,answer('first answer'));
  add('follow','steering',8,{content:[{type:'text',text:'follow up'}]});
  add('next','tool-call',9,{root:{phase:'start',callId:'n',name:'present'}});
  add('skill-run','tool-call',10,{root:{phase:'start',callId:'sk2',name:'skill'}});
  const html = render(['r','skill-done','duplicate','hidden','bad','failed','interrupted','a','follow','next','skill-run'].map(ref));
  assert.match(html,/处理过程 · 已完成 1 步，失败 1 步，已中断 1 步.*first answer.*follow up.*处理过程 · 运行中 1 步/s);
  assert.doesNotMatch(html,/secret-input|private-response|nested|wrong|aria-expanded="true"|检查|<code>present|<code>skill/);
});

test('internal skill calls alone do not render a process summary', () => {
  const {add, render} = fixture();
  add('sk','tool-call',1,{root:{kind:'tool-result', seq:1, callId:'sk', name:'skill', isError:false, content:[], call:{name:'skill', argsRaw:'{"name":"suggested-replies"}'}}});
  add('a','assistant-step',2,answer('今日共生产 1,260 件。'));
  add('tail','turn-tail',3,{});
  const html = render(['sk','a','tail'].map(ref));
  assert.match(html,/今日共生产 1,260 件/);
  assert.doesNotMatch(html,/bui-process|处理过程|skill/);
});

test('suggestions highlight the active sending choice with a spinner and provide a dismiss button on unknown outcomes', () => {
  const {add, render, turn} = fixture();
  turn.end = {data:{reason:{kind:'completed'}}};
  add('a','assistant-step',1,{...answer('结论\n\n```suggested-replies\n["分析异常", "对比昨日"]\n```'), finalNode:{messageId:'m'}});
  add('tail','turn-tail',2,{closing:{finalNode:{messageId:'m'}}, branchUnavailable:false});

  const sending: SuggestionSession = {
    subscribe:() => () => {}, state:() => 'sending', pendingText:() => '对比昨日', async send() {},
  };
  const sendingHtml = render([ref('a'), ref('tail')], [], [], sending);
  assert.match(sendingHtml, /<button[^>]*disabled=""[^>]*>分析异常<\/button>/);
  assert.match(sendingHtml, /<button[^>]*disabled=""[^>]*data-sending=""[^>]*aria-busy="true"[^>]*><span class="bui-spinner"[^>]*><\/span>对比昨日<\/button>/);

  const unknown: SuggestionSession = {
    subscribe:() => () => {}, state:() => 'unknown', dismiss() {}, async send() {},
  };
  const unknownHtml = render([ref('a'), ref('tail')], [], [], unknown);
  assert.match(unknownHtml, /bui-suggestions-status.*发送结果不明，请先核对会话记录。.*知道了/s);
});

test('one trusted file wraps a complete reply in event order; conflicting or broken extensions preserve the original', () => {
  const {add,render,contents,turn} = fixture([attachment,attachment]);
  add('a','assistant-step',2,answer('before'));
  add('b','assistant-step',4,answer('after'));
  add('tail','turn-tail',5,{});
  const reply = () => render([ref('a'),ref('b'),ref('tail')]);
  const def = {id:'pkg',kind:'deliverable' as const,match:()=>true,component:()=> <i>sheet</i>,layout:({children}:React.PropsWithChildren)=> <article>{children}</article>};
  const stop = contents.register(def)!;
  assert.match(reply(),/<article>.*before.*sheet.*after.*<\/article>/);
  assert.equal(reply().split('sheet').length,2);
  assert.doesNotMatch(reply(),/处理过程/);
  turn.start = undefined;
  assert.doesNotMatch(reply(),/<article>/);
  const off = contents.register({...def,id:'conflict'})!;
  assert.match(reply(),/before.*A.xlsx.*after/);
  off(); stop();
  contents.register({...def,match:()=>{throw Error('private');}});
  assert.match(reply(),/before.*A.xlsx.*after/);
  assert.doesNotMatch(reply(),/private|sheet/);
});

test('a failed business layout keeps process, file and answer in one engine reply', () => {
  const {add,render,contents} = fixture([attachment]);
  add('tool','tool-call',1,{root:{kind:'tool-result',name:'present',callId:'p',call:{name:'present',argsRaw:'{}'},seq:1,isError:false,content:[]}});
  add('answer','assistant-step',4,answer('日报已交付'));
  add('tail','turn-tail',5,{});
  contents.register({id:'report',kind:'deliverable',match:()=>true,component:()=> <i>日报附件</i>,
    layout:()=>{throw Error('layout failed');}});
  const html = render(['tool','answer','tail'].map(ref));
  assert.equal(html.match(/class="bui-reply"/g)?.length,1);
  assert.match(html,/class="bui-reply".*处理过程.*日报附件.*日报已交付/s);
  assert.equal(html.match(/日报附件/g)?.length,1);
});

test('a visible tail places each file once in source order across standalone events', () => {
  const later = {...attachment, seq:7};
  const {add,render,contents} = fixture([later,attachment,attachment], [{path:attachment.path},{path:'extra.csv'}]);
  add('a','assistant-step',2,answer('before'));
  add('b','assistant-step',4,answer('after'));
  add('gap','assistant-step',5,answer('standalone')).location = {};
  add('c','assistant-step',6,answer('resumed'));
  add('gap2','assistant-step',8,answer('another event')).location = {};
  add('tail','turn-tail',9,{});
  const entries = ['a','b','gap','c','gap2','tail'].map(ref);
  assert.doesNotMatch(render(entries.slice(0,-1)), /A\.xlsx|extra\.csv/);
  contents.register({id:'pkg',kind:'deliverable',match:()=>true,component:()=> <i>sheet</i>});
  const html = render(entries);
  assert.deepEqual(html.replace(/<[^>]*>/g,'').match(/before|sheet|after|standalone|resumed|another event|extra\.csv/g),
    ['before','sheet','after','standalone','resumed','sheet','another event','extra.csv']);
  assert.doesNotMatch(html,/A\.xlsx/);
});

test('a file between consecutive standalone events contributes once to the interrupted turn', () => {
  const file = {...attachment, seq:4};
  const {add,render,contents} = fixture([file,file], [{path:file.path}]);
  add('body','assistant-step',1,answer('正文'));
  add('first','assistant-step',3,answer('事件甲')).location = {};
  add('second','assistant-step',5,answer('事件乙')).location = {};
  const tail = add('tail','turn-tail',6,{});
  contents.register({id:'pkg',kind:'deliverable',match:()=>true,component:()=> <i>业务附件</i>});
  const entries = ['body','first','second','tail'].map(ref);
  const html = render(entries);
  assert.deepEqual(html.replace(/<[^>]*>/g,'').match(/正文|事件甲|业务附件|事件乙/g), ['正文','事件甲','业务附件','事件乙']);
  assert.match(html,/事件甲.*<section data-business-turn="1"[^>]*>.*业务附件.*<\/section>.*事件乙/s);
  assert.doesNotMatch(html,/A\.xlsx/);
  tail.visibility = 'hidden';
  assert.doesNotMatch(render(entries),/业务附件|A\.xlsx/);
});

test('only a contiguous reply can use a whole-reply layout; produced files exclude earlier presentations', () => {
  const {add,render,contents} = fixture([attachment,{path:'late.csv',seq:6,index:0}], [{path:attachment.path}]);
  add('a','assistant-step',2,answer('before'));
  add('gap','assistant-step',5,answer('standalone')).location = {};
  add('tail','turn-tail',7,{});
  contents.register({id:'pkg',kind:'deliverable',match:i=>i.kind==='deliverable' && i.file.seq===6,
    component:()=> <i>sheet</i>, layout:({children}:React.PropsWithChildren)=> <article aria-label="整轮业务布局">{children}</article>});
  const html = render(['a','gap','tail'].map(ref));
  assert.match(html,/before.*A\.xlsx.*standalone.*sheet/s);
  assert.doesNotMatch(html,/整轮业务布局|standalone.*A\.xlsx/s);
});

test('file-only reply, two source coordinates with same path, no last-writer layout', () => {
  const {add,render,contents} = fixture([attachment,{...attachment,index:1}]);
  add('tail','turn-tail',6,{});
  contents.register({id:'pkg',kind:'deliverable',match:()=>true,component:()=> <i>sheet</i>,layout:()=> <article/>});
  const html = render([ref('tail')]);
  assert.equal(html.split('sheet').length,3);
  assert.doesNotMatch(html,/article/);
});

test('an ambiguous source vetoes whole-reply selection even when another source matches uniquely', () => {
  const {add,render,contents} = fixture([attachment,{...attachment,path:'B.xlsx',index:1}]);
  add('tail','turn-tail',6,{});
  contents.register({id:'a',kind:'deliverable',match:()=>true,component:()=> <i>sheet</i>,layout:()=> <article/>});
  contents.register({id:'b',kind:'deliverable',match:i=>i.kind==='deliverable' && i.file.index===0,component:()=>null});
  const html = render([ref('tail')]);
  assert.match(html,/A.xlsx.*sheet/);
  assert.doesNotMatch(html,/article/);
});

test('partial Turn navigation, manual retry, sanitized errors and command outcomes remain meaningful', () => {
  const {add,render} = fixture();
  add('start','turn-process',1,{});
  add('trigger','turn-trigger',2,{source:{kind:'retry'},content:[]});
  add('error','turn-error',3,{code:'AUTH',message:''});
  const cmd = add('cmd','manual-compaction',4,{command:{outcome:null}});
  const html = () => render(['start','trigger','error','cmd'].map(ref));
  assert.match(html(),/data-chat-anchor-key="start".*已请求继续生成.*认证失败.*正在整理/);
  cmd.data.command = {outcome:{kind:'error'}};
  assert.match(html(),/整理失败/);
  assert.doesNotMatch(html(),/已整理会话上下文/);
});

test('automatic retries leave no status row after the countdown, including in restored history', () => {
  const {add,render,turn} = fixture();
  turn.status = 'open';
  add('u','user',1,{content:[{type:'text',text:'早班数据'}]});
  const current = {retryState:'scheduled'};
  add('retry','model-retry',2,{current});
  const entries = ['u','retry'].map(ref);
  assert.match(render(entries),/data-chat-flow-kind="model-retry".*等待重试/);
  current.retryState = 'started';
  assert.doesNotMatch(render(entries),/model-retry|bui-reply|bui-notice/);
  turn.status = 'closed';
  add('a','assistant-step',3,answer('计划达成率 95%'));
  add('tail','turn-tail',4,{});
  const completed = render([...entries,ref('a'),ref('tail')]);
  assert.match(completed,/早班数据.*计划达成率 95%/);
  assert.doesNotMatch(completed,/model-retry|bui-notice|已开始重试/);
  add('error','turn-error',3,{code:'TIMEOUT'});
  for (const state of ['cancelled','scheduled']) {
    current.retryState = state;
    const failed = render([...entries,ref('error')]);
    assert.match(failed,/请求超时/);
    assert.doesNotMatch(failed,/model-retry|等待重试|重试已取消/);
  }
  add('example','assistant-step',3,answer('已开始重试'));
  assert.match(render([ref('example')]),/data-business-assistant.*已开始重试/);
});

test('manual compaction uses a notice pill without treating matching assistant text as a host event', () => {
  const {add,render} = fixture();
  const cmd = add('cmd','manual-compaction',1,{command:{outcome:null}});
  const html = () => render([ref('cmd')]);
  assert.match(html(),/class="bui-notice" data-tone="neutral"><span>正在整理会话上下文…/);
  cmd.data.command = {outcome:{kind:'error'}};
  assert.match(html(),/class="bui-notice" data-tone="error".*会话上下文整理失败/);
  cmd.data.command = {outcome:{kind:'success'}};
  assert.match(html(),/data-tone="neutral"><span>命令已结束，未生成新的上下文摘要/);
  cmd.data.compaction = {summary:'not public'};
  assert.match(html(),/role="status" class="bui-notice" data-tone="neutral"><span>已整理会话上下文/);
  assert.doesNotMatch(html(),/not public|data-business-assistant|<small/);
  add('auto','compaction',2,{compaction:{summary:'also private'}});
  add('text','assistant-step',3,answer('已整理会话上下文'));
  const message = render([ref('auto'),ref('text')]);
  assert.match(message,/data-business-assistant.*已整理会话上下文/);
  assert.doesNotMatch(message,/bui-notice|also private/);
});

test('ordinary answers group all visible blocks with one copy icon; pending input has no actions', () => {
  const {add,render} = fixture();
  add('user','user',1,{content:[{type:'text',text:'你好'}]});
  add('reply','assistant-step',2,{status:'settled',finalNode:{messageId:'m'},blocks:[
    {kind:'text',text:'第一段'}, {kind:'reasoning',text:'secret'}, {kind:'text',text:'第二段'},
  ]});
  add('tail','turn-tail',3,{});
  const html = render(['user','reply','tail'].map(ref),[],[{requestId:'next',text:'pending'}]);
  assert.match(html,/<article[^>]*aria-label="助手回复"[^>]*>.*第一段.*第二段.*aria-label="复制".*<\/article>/);
  assert.equal(html.match(/<article/g)?.length,1);
  assert.equal(html.match(/<button[^>]*aria-label="复制"[^>]*><svg/g)?.length,2);
  assert.doesNotMatch(html,/secret|引用|分叉|>复制</);
});

test('a model-only reply has no empty copy action, even with multiple blocks or an incomplete fence', () => {
  const {add,render} = fixture();
  const card = {kind:'text',text:'```openui\nroot = Text("private")\n```'};
  const blocks = [card, {kind:'text',text:'  '}, card, {kind:'text',text:'~~~openui\nprivate'}];
  add('a','assistant-step',1,{blocks,status:'settled',finalNode:{messageId:'m'}});
  const html = render([ref('a')]);
  assert.match(html,/无法显示.*不完整/);
  assert.doesNotMatch(html,/复制|private/);
  blocks.push({kind:'text',text:'公开说明'});
  assert.match(render([ref('a')]),/公开说明.*aria-label="复制"/);
});

test('only public streaming content replaces the wait indicator, not reasoning or suggestions', () => {
  const {add,turn,render} = fixture();
  turn.status = 'open';
  const step = add('live','assistant-step',1,{status:'running'});
  const pending = [{requestId:'next',text:'接下来',placement:'steering' as const}];
  const html = () => render([ref('live')],[],pending);
  for (const text of ['', '  ', '```suggested-replies\n["继续"]']) {
    step.data.blocks = answer(text).blocks;
    assert.match(html(),/正在回复.*接下来/s);
  }
  step.data.blocks = answer('首段正文').blocks;
  assert.match(html(),/首段正文.*接下来/s);
  assert.doesNotMatch(html(),/bui-progress|SECRET/);
  step.data.status = 'settled';
  assert.match(html(),/正在回复/);
});

test('steering stays below running state after a synthetic length notice', () => {
  const {add,render} = fixture();
  add('reply','assistant-step',4,answer('done'));
  add('limit','turn-max-tokens',4.05,{});
  add('tail','turn-tail',6,{});
  const html = render(['reply','limit','tail'].map(ref),[],[
    {requestId:'open',text:'opening',placement:'transcript'}, {requestId:'extra',text:'follow-up',placement:'steering'},
  ]);
  assert.match(html,/done.*长度上限.*opening.*正在回复.*follow-up/);
});

test('stopped replies have one outcome even before any public text and without a tail', () => {
  const {add, turn, render} = fixture();
  const step = add('a', 'assistant-step', 1, {status:'interrupted', blocks:[{kind:'reasoning', text:'private'}]});
  add('tail', 'turn-tail', 2, {});
  const entries = [ref('a'), ref('tail')];
  for (const [kind, label] of [['aborted', '已停止'], ['interrupted', '已中断']]) {
    turn.end = {data:{reason:{kind}}};
    const html = render(entries);
    assert.deepEqual(html.match(/已停止|已中断/g), [label]);
    assert.doesNotMatch(html, /private|data-business-assistant|复制/);
  }
  turn.end = undefined;
  step.data = {status:'aborted', blocks:[]};
  assert.deepEqual(render([ref('a')]).match(/已停止|已中断/g), ['已停止']);
  step.data = {...answer('部分正文'), status:'interrupted'};
  turn.end = {data:{reason:{kind:'aborted'}}};
  const partial = render(entries);
  assert.match(partial, /部分正文.*已停止/s);
  assert.equal(partial.match(/bui-notice/g)?.length, 1);
  add('error', 'turn-error', 2, {code:'INTERRUPTED'});
  const detailed = render([ref('a'), ref('error'), ref('tail')]);
  assert.match(detailed, /会话进程退出，回复已中断/);
  assert.equal(detailed.match(/bui-notice/g)?.length, 1);
});

test('a split turn reports its outcome once at the tail unless another segment has the detailed error', () => {
  const {add, turn, render} = fixture();
  add('step','assistant-step',1,{...answer('部分正文'),status:'interrupted'});
  add('gap','assistant-step',2,answer('独立事件')).location = {};
  add('tail','turn-tail',3,{});
  const entries = ['step','gap','tail'].map(ref);
  assert.match(render(entries), /独立事件.*已停止/s);
  turn.end = {data:{reason:{kind:'interrupted'}}};
  const html = render(entries);
  assert.match(html, /独立事件.*已中断/s);
  assert.deepEqual(html.match(/已停止|已中断/g), ['已中断']);
  add('error','turn-error',1,{code:'INTERRUPTED'});
  assert.deepEqual(render([ref('error'),...entries]).match(/已停止|已中断/g), ['已中断']);
});

test('tool-only turns hide nested activity but keep the actual outcome', () => {
  const {add,turn,render} = fixture();
  const child = {phase:'start',callId:'nested',name:'child'};
  add('root','tool-call',1,{root:{phase:'start',callId:'parent',name:'parent',subCalls:[child]}});
  add('trigger','turn-trigger',2,{source:{kind:'subagent-settled'}});
  add('tail','turn-tail',3,{});
  const entries = ['root','trigger','tail'].map(ref);
  const live = render(entries,[],[{requestId:'next',text:'接下来',placement:'steering'}]);
  assert.match(live,/正在回复/);
  assert.doesNotMatch(live,/工具|过程|子智能体|parent|child/);
  for (const [kind, message] of [['interrupted','已中断'],['aborted','已停止'],['error','执行失败']]) {
    turn.end = {data:{reason:{kind}}};
    assert.ok(render(entries).includes(message));
  }
});

test('image-only user messages retain skills when the host skips the text bubble', () => {
  const {add, render} = fixture();
  const image = {type:'image', attachment:{name:'photo.png'}};
  add('user', 'user', 1, {content:[image, image], skillNames:['核对照片']});
  const html = render([ref('user')]);
  assert.match(html, /正在加载图片.*正在加载图片.*核对照片/s);
  assert.equal(html.match(/核对照片/g)?.length, 1);
  assert.doesNotMatch(html, /复制/);
});

test('user uploads retain file runs and separate galleries, with one bubble and references', () => {
  const {add, render} = fixture();
  const file = (name:string) => ({type:'file', attachment:{name}});
  const image = {type:'image', attachment:{name:'picture.png'}};
  add('user', 'user', 1, {
    content:[file('first.txt'), image, image, file('second.txt'), file('third.txt'), image, {type:'text', text:'请核对'}],
    referenceLabels:['原会话'], skillNames:['业务指南'],
  });
  const html = render([ref('user')]);
  assert.match(html, /first.txt.*正在加载图片.*正在加载图片.*second.txt.*third.txt.*正在加载图片.*请核对.*原会话.*业务指南/s);
  assert.equal(html.match(/data-business-card="images"/g)?.length, 2);
  for (const token of ['请核对','原会话','业务指南','aria-label="复制"']) assert.equal(html.split(token).length, 2);
  const pending = render([], [], [{requestId:'p', text:'发送中', attachments:[
    {type:'image', value:{name:'image.png'}}, {type:'file', value:{name:'file.txt'}}, {type:'image', value:{name:'last.png'}},
  ]}]);
  assert.match(pending, /图片预览.*file.txt.*图片预览.*发送中.*正在发送/s);
});
