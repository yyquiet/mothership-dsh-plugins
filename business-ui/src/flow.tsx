import React, { memo, useMemo, useSyncExternalStore } from 'react';
import { Copy } from './copy';
import type { ComponentType, ReactNode } from 'react';
import { BodyMarkdown } from './markdown';
import { classifyMessage, publicMarkdown } from './message-classifier';
import { ImageCard } from './image-card';
import { FileCard } from './file-card';
import { ReplyStatus } from './reply-status';
import { TranscriptLifetime } from './ui';
import type { CardProps, ContentDefinition, ContentInput } from './contract';
import { resolveContent } from './contents';
import type { Contents } from './contents';
import { combine, project } from './transcript';
import type { Call, Entry, Groups, Node, Nodes, Pending, Segment } from './transcript';

interface Actions {
  sessionId: string; cwd?: string; openFile(path: string): void; inspectCall?(id: string): void;
  loadImage(attachment: unknown): Promise<string>;
  renderFactorySlot(name: 'conversation.chat.user.content', props: {
    content: {text: string; attachments: unknown[]; extraBlocks: unknown[]; referenceLabels?: readonly string[]};
    loadImage: Actions['loadImage']; facts: {sessionLabels?: readonly string[]; skillNames?: readonly string[]}; interactive: boolean;
  }): ReactNode;
}
export interface FlowProps extends Actions {
  entries: readonly Entry[]; pendingInputs: readonly Pending[];
  useChat<T>(select: (state: {nodes: Nodes}) => T): T;
  useSession<T>(select: (state: {running: boolean}) => T): T;
  useSessionStatus<T>(select: (state: Map<string, {pendingInteraction?: unknown}>) => T): T;
}
interface Services { contents: Contents; groups?: Groups; MarkdownText: ComponentType<any>; Fence?: ComponentType<any>; TableCard?: ComponentType<CardProps> }
interface Context extends Actions, Services { store: Nodes; definitions: readonly ContentDefinition[] }

export class Boundary extends React.Component<{ children: ReactNode; fallback?: ReactNode; onError?: () => void }> {
  state = {failed: false};
  static getDerivedStateFromError() { return {failed: true}; }
  componentDidCatch() { this.props.onError?.(); }
  render() { return this.state.failed ? this.props.fallback ?? null : this.props.children; }
}

function User({message, actions, pending}: {message: Pending; actions: Actions; pending?: boolean}) {
  const text = message.text ?? message.content?.filter(b => b.type === 'text').map(b => b.text).join('') ?? '';
  const attachments: unknown[] = [];
  const images: unknown[] = [];
  if (message.attachments) for (const {type, value} of message.attachments) {
    attachments.push(type === 'image' ? {type, image: {preview: {url: value.previewUrl, name: value.name, width: value.width, height: value.height}}} : {type, file: value});
  } else for (const {type, attachment} of message.content ?? []) {
    if (type === 'file' && attachment) attachments.push({type, file: attachment});
    if (type === 'image' && attachment) images.push(attachment);
  }
  return <div className="bui-user" data-business-user="" data-text-interaction-exclude="" data-business-pending={pending || undefined}>
    {images.length > 0 && <ImageCard attachments={images} load={actions.loadImage}/>}
    {(text || attachments.length || !images.length) ? actions.renderFactorySlot('conversation.chat.user.content', {
      content: {text, attachments, extraBlocks: [], referenceLabels: message.referenceLabels},
      loadImage: actions.loadImage, facts: {sessionLabels: message.referenceLabels, skillNames: message.skillNames}, interactive: !pending,
    }) : null}
    {pending ? <small>正在发送</small> : text.trim() && <Copy text={() => text}/>}
  </div>;
}

function PublicText({text}: {text:string}) {
  return <div style={{whiteSpace:'pre-wrap'}}>{publicMarkdown(text)}</div>;
}

const MessageCard = memo(function MessageCard({node, ctx}: {node: Node; ctx: Context}) {
  const {blocks = [], status} = node.data;
  const streaming = status === 'running';
  const settled = status === 'settled' && !!node.data.finalNode?.messageId;
  const parts = useMemo(() => classifyMessage(blocks, !streaming), [blocks, streaming]);
  const copyable = useMemo(() => {
    if (!settled) return;
    const texts: string[] = [];
    for (const part of parts) {
      if (part.kind !== 'text') continue;
      const value = publicMarkdown(part.text, part.cards);
      if (value.trim()) texts.push(value);
    }
    return texts.length ? () => texts.join('\n\n') : undefined;
  }, [parts, settled]);
  if (!parts.length) return null;
  return <article className="bui-answer" aria-label="助手回复" data-business-card="message" data-business-assistant="" data-text-interaction-exclude="" data-streaming={streaming || undefined}>
    <span className="bui-assistant-icon" aria-hidden="true">
      <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10 5V2H8M1 10v2m18-2v2M7.5 10v2m5-2v2"/><rect x="3" y="5" width="14" height="11.5" rx="3"/>
      </svg>
    </span>
    <div className="bui-message-body">
      {parts.map(block => {
        const blockKey = JSON.stringify([node.key, block.index]);
        if (block.kind === 'images') return <ImageCard key={blockKey} attachments={block.attachments} load={ctx.loadImage}/>;
        return <div key={blockKey}>
          <Boundary fallback={<PublicText text={block.text}/>}>
            <BodyMarkdown text={block.text} cards={block.cards} streaming={streaming} sessionId={ctx.sessionId}
              blockKey={blockKey} MarkdownText={ctx.MarkdownText} Fence={ctx.Fence} TableCard={ctx.TableCard}/>
          </Boundary>
        </div>;
      })}
      {status === 'interrupted' && <small>已停止</small>}
    </div>
    {copyable && <Copy text={copyable}/>}
  </article>;
});

const triggerNames: Record<string,string> = {
  goal:'继续执行目标', 'agent-message':'收到任务消息', 'team-message':'收到团队消息',
  webhook:'收到外部事件', schedule:'自动化任务',
};
const failures: Record<string,string> = {
  AUTH:'认证失败，请检查 API 密钥。', ACCOUNT_SIGNED_OUT:'已退出账号，任务已停止。',
  ACCOUNT_SIGN_IN_REQUIRED:'请先登录账号。', QUOTA:'当前请求的额度已用尽。',
  ACCOUNT_QUOTA:'当前请求的额度已用尽。', INTERRUPTED:'会话进程退出，回复已中断。',
  TIMEOUT:'请求超时，可稍后重试。', RATE_LIMIT:'请求过于频繁，请稍后再试。',
  DISCONNECTED:'连接已断开，请检查网络或重新连接。', PAYLOAD_TOO_LARGE:'消息内容过大，请精简后重试。',
  CONFIG_ERROR:'模型或服务配置异常，请检查设置。', OUTCOME_UNKNOWN:'操作结果未确认，请刷新核对。',
};
function label(table: Record<string,string>, key?: string) {
  return key && Object.hasOwn(table, key) ? table[key] : undefined;
}

function Notice({node}: {node: Node}) {
  const {kind, data} = node;
  switch (kind) {
    case 'question-reply': return <section data-business-questions="">
      {data.questions?.length ? data.questions.map(q => {
        const answer = data.answers?.find(a => a.id === q.id);
        const values = [...answer?.selected ?? [], answer?.custom].filter(Boolean);
        return <p key={q.id}><strong>{q.question}</strong><br/>{values.join('、') || '已跳过'}</p>;
      }) : '已回答问题'}
    </section>;
    case 'turn-trigger': {
      const source = data.source?.kind ?? '';
      if (source === 'retry' && !data.content?.length) return <small>已请求继续生成</small>;
      if (source === 'subagent-settled' || source === 'tool-jobs' || source === 'cordis-host-runner') return null;
      return <small>{label(triggerNames, source) ?? '收到执行请求'}</small>;
    }
    case 'turn-error': return <div className="bui-error" role="status">
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="8" cy="8" r="6.2"/><path d="M8 5v3.5M8 11h.01"/>
      </svg>
      <span>{label(failures, data.code) ?? (data.message ? `执行失败：${data.message}` : '执行失败')}</span>
    </div>;
    case 'turn-max-tokens': return <p>已达到本次回复长度上限。</p>;
    case 'model-retry': return <p>{data.current?.retryState === 'scheduled' ? '等待重试' : data.current?.retryState === 'cancelled' ? '重试已取消' : '已开始重试'}</p>;
    case 'compaction': return null;
    case 'manual-compaction': {
      const outcome = data.command?.outcome;
      return <small>{data.compaction ? '已整理会话上下文' : !outcome ? '正在整理会话上下文…' :
        outcome.kind === 'error' ? '会话上下文整理失败' : '命令已结束，未生成新的上下文摘要'}</small>;
    }
    case 'command': return <p>/{data.name} · {data.outcome ? data.outcome.kind === 'success' ? '已完成' : '失败' : '运行中'}{data.outcome?.text && `：${data.outcome.text}`}</p>;
    case 'context': case 'system-prompt': case 'turn-process': case 'turn-tail': case 'tool-call': return null;
    default: return <small>此记录需切换到原版查看。</small>;
  }
}

type Step = { name: string; state: '运行中' | '已完成' | '失败' | '已中断' };

// Project only the visible root call. Arguments, subcalls and output stay in the host inspector.
function stepOf(call: Call, closed: boolean): Step | undefined {
  if (!call.callId || !call.name) return;
  if (call.kind === 'tool-result') {
    if (call.parentCallId || call.call?.name !== call.name) return;
    return {name:call.name, state:!call.isError ? '已完成' : call.error?.code === 'interrupted' ? '已中断' : '失败'};
  }
  if (call.phase === 'start' && !closed) return {name:call.name, state:'运行中'};
}

function Process({steps, inspect}: {steps: Map<string, Step>; inspect: Actions['inspectCall']}) {
  const counts = {'已完成':0, '运行中':0, '失败':0, '已中断':0};
  for (const step of steps.values()) counts[step.state]++;
  const summary = Object.entries(counts).filter(([, n]) => n).map(([label, n]) => `${label} ${n} 步`).join('，');
  const tone = counts['失败'] || counts['已中断'] ? 'error' : counts['运行中'] ? 'running' : 'done';
  return <details className="bui-process" data-tone={tone} data-text-interaction-exclude="">
    <summary>处理过程 · {summary}</summary>
    <ol>{Array.from(steps, ([id, {name, state}]) => <li key={id}>
      <code>{name}</code><span>{state}</span>
      {inspect && <button type="button" className="bui-button" aria-label={`检查 ${name}`} onClick={() => inspect(id)}>检查</button>}
    </li>)}</ol>
  </details>;
}

const noFiles = {subscribe: () => () => {}, getSnapshot: () => undefined};
const Reply = memo(function Reply({segment, ctx}: {segment: Segment; ctx: Context}) {
  const source = useMemo(() => combine(segment.keys.map(key => ctx.store.source(key))), [segment, ctx.store]);
  const nodes = useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot).filter((n): n is Node => n?.visibility === 'visible');
  const tail = nodes.find(n => n.kind === 'turn-tail');
  const turn = (tail ?? nodes.at(-1))?.location.turn;
  const files = turn?.data.source('deliverables') ?? noFiles;
  const deliveries = useSyncExternalStore(files.subscribe, files.getSnapshot, files.getSnapshot);
  const head: ReactNode[] = [];
  let body: ReactNode[] = [];
  // Keep a stable container across streaming updates, splitting only at user interventions.
  const replies: ReactNode[] = [];
  let groupKey = 'initial';
  let steps: Map<string, Step> | undefined;
  function flushReply() {
    if (steps || body.length) {
      replies.push(<div className="bui-reply" key={groupKey}>
        {steps && <Process steps={steps} inspect={ctx.inspectCall}/>}
        {body}
      </div>);
    }
    steps = undefined;
  }
  const consumed = new Set<string>();
  const matches: ContentDefinition[] = [];
  let ambiguous = false;
  const contribute = (input: ContentInput, id: string) => {
    if (consumed.has(id)) return null;
    consumed.add(id);
    const def = resolveContent(ctx.definitions, input);
    const fallback = input.kind === 'deliverable' ? <FileCard path={input.file.path} openFile={input.openFile}/> : null;
    if (def === null) ambiguous = true;
    if (!def) return fallback;
    matches.push(def);
    return <Boundary key={def.id} fallback={fallback}>
      <React.Suspense fallback={fallback}><div data-text-interaction-exclude=""><def.component {...input}/></div></React.Suspense>
    </Boundary>;
  };
  const fileList = tail ? [...deliveries?.presented ?? []].sort((a,b) => a.seq - b.seq || a.index - b.index) : [];
  const {sessionId, cwd, openFile} = ctx;
  let index = 0;
  function deliver(before: number) {
    if (index >= fileList.length || fileList[index].seq >= before) return;
    const group: ReactNode[] = [];
    const first = fileList[index];
    while (index < fileList.length && fileList[index].seq < before) {
      const file = fileList[index++];
      const id = `file:${file.seq}:${file.index}`;
      if (consumed.has(id)) continue;
      const content = contribute({kind:'deliverable', file, sessionId, cwd, openFile, FileCard}, id);
      group.push(<div key={id} data-business-file={id}>{content}</div>);
    }
    if (group.length) body.push(<div className="bui-files" key={`files:${first.seq}:${first.index}`}>{group}</div>);
  }
  let anchor: string | undefined = nodes[0]?.key;
  let leading = true;
  for (const node of nodes) {
    const {key, kind, data} = node;
    const human = kind === 'user' || kind === 'steering';
    if (kind === 'turn-process' || kind === 'turn-tail') continue;
    if (!human) leading = false;
    deliver(node.anchorSeq);
    let content: ReactNode;
    if (human) content = <User message={data} actions={ctx}/>;
    else if (kind === 'assistant-step') content = <MessageCard node={node} ctx={ctx}/>;
    else if (kind === 'tool-call') {
      const block = data.root;
      if (!block) continue;
      const step = stepOf(block, turn?.status === 'closed');
      if (!step) continue;
      (steps ??= new Map()).set(block.callId, step);
      if (!block.kind || block.isError) continue;
      const {name: toolName, callId} = block;
      content = contribute({kind:'tool', sessionId, cwd, toolName, callId, phase:'result', block,
        inspect: ctx.inspectCall && (() => ctx.inspectCall?.(callId))}, `tool:${callId}`);
    } else content = <Notice node={node}/>;
    if (content && key === anchor) anchor = undefined;
    if (!content) continue;
    const row = <div key={key} data-chat-node-key={key} data-chat-anchor-key={key} data-chat-flow-key={key}
      data-chat-flow-kind={kind} data-chat-turn={segment.turn} data-chat-paging-anchor="">{content}</div>;
    if (leading) head.push(row);
    else if (human || kind === 'question-reply') {
      flushReply();
      replies.push(row);
      groupKey = `after:${key}`;
      body = [];
    } else body.push(row);
  }
  deliver(Infinity);
  if (tail && deliveries?.produced?.length) {
    const paths = new Set(fileList.map(f => f.path));
    const group: ReactNode[] = [];
    for (const {path} of deliveries.produced) if (!paths.has(path)) {
      paths.add(path);
      group.push(<FileCard key={path} path={path} openFile={openFile}/>);
    }
    if (group.length) body.push(<div className="bui-files" key="produced">{group}</div>);
  }
  const Layout = !replies.length && !ambiguous && tail && turn?.start && turn.status === 'closed' && matches.length === 1 ? matches[0].layout : undefined;
  if (!Layout) flushReply();
  const reason = turn?.end?.data.reason.kind;
  const outcome = reason === 'aborted' ? '已停止' : reason === 'interrupted' ? '已中断' : reason === 'error' ? '执行失败' : null;
  return <section data-business-turn={segment.turn ?? 'notice'} className="bui-turn" data-chat-turn={segment.turn}
    data-chat-anchor-key={anchor} data-chat-node-key={anchor} data-chat-paging-anchor={anchor ? '' : undefined}>
    {head}
    {Layout && steps && <Process steps={steps} inspect={ctx.inspectCall}/>}
    {Layout ? <Boundary key={matches[0].id} fallback={body}>
      <React.Suspense fallback={body}><Layout>{body}</Layout></React.Suspense>
    </Boundary> : replies}
    {outcome && !nodes.some(n => n.kind === 'turn-error' || n.data.status === 'interrupted') && <small role="status">{outcome}</small>}
  </section>;
}, (prev, next) => prev.ctx === next.ctx && prev.segment.turn === next.segment.turn &&
  prev.segment.keys.length === next.segment.keys.length && prev.segment.keys.every((key,i) => key === next.segment.keys[i]));

export function Transcript(props: FlowProps & Services) {
  const {contents, groups, MarkdownText, Fence, TableCard, entries, pendingInputs, sessionId, cwd, openFile, inspectCall, loadImage, renderFactorySlot} = props;
  const store = props.useChat(s => s.nodes);
  const running = props.useSession(s => s.running);
  const waiting = props.useSessionStatus(s => !!s.get(sessionId)?.pendingInteraction);
  const definitions = useSyncExternalStore(contents.subscribe, contents.snapshot, contents.snapshot);
  const ctx = useMemo(() => ({contents, groups, MarkdownText, Fence, TableCard, store, definitions, sessionId, cwd, openFile, inspectCall, loadImage, renderFactorySlot}),
    [contents, groups, MarkdownText, Fence, TableCard, store, definitions, sessionId, cwd, openFile, inspectCall, loadImage, renderFactorySlot]);
  const membership = useMemo(() => combine(entries.flatMap(e => {
    if (e.kind !== 'group' || !groups) return [];
    const source = groups.groupSource(e.key);
    return [{subscribe: source.subscribe, getSnapshot: () => source.getSnapshot()?.members}];
  })), [entries, groups]);
  const members = useSyncExternalStore(membership.subscribe, membership.getSnapshot, membership.getSnapshot);
  const segments = useMemo(() => project(entries, groups, store), [entries, groups, store, members]);
  const lifetime = React.useRef(false);
  React.useLayoutEffect(() => {
    lifetime.current = true;
    return () => { lifetime.current = false; };
  }, []);
  const opening: ReactNode[] = [], steering: ReactNode[] = [];
  const first = pendingInputs.findIndex(item => item.placement === 'transcript');
  pendingInputs.forEach((item, i) => {
    const target = i <= first || item.placement === 'transcript' ? opening : steering;
    target.push(<User key={item.requestId ?? item.id} message={item} actions={ctx} pending/>);
  });
  return <TranscriptLifetime.Provider value={lifetime}>
    {segments.map(segment => <Reply key={segment.id} segment={segment} ctx={ctx}/>)}
    {opening}
    {(waiting || running) && <ReplyStatus waiting={waiting}/>}
    {steering}
  </TranscriptLifetime.Provider>;
}
