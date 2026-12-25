import { Collapsible } from './controls'
import { Button, NoticePill } from './basic'
import React, { memo, useMemo, useSyncExternalStore } from 'react';
import { Copy } from './copy';
import type { ComponentType, ReactNode } from 'react';
import { BodyMarkdown } from './markdown';
import { classifyMessage, classifyNotice, publicMarkdown } from './message-classifier';
import { extractSuggestions, hideStreamingSuggestions } from './suggested-replies';
import type { SuggestionSession } from './suggestion-session';
import { ImageCard } from './image-card';
import { FileCard } from './file-card';
import { ReplyStatus } from './reply-status';
import { TranscriptLifetime } from './ui';
import type { CardProps, ContentDefinition, ContentInput } from './contract';
import { resolveContent } from './contents';
import type { Contents } from './contents';
import { combine, placements, project, select } from './transcript';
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
  suggestions?: SuggestionSession;
  useChat<T>(select: (state: {nodes: Nodes}) => T): T;
  useSession<T>(select: (state: {running: boolean}) => T): T;
  useSessionStatus<T>(select: (state: Map<string, {pendingInteraction?: unknown}>) => T): T;
}
interface Services { contents: Contents; groups?: Groups; fresh?: ReadonlySet<number>; MarkdownText: ComponentType<any>; Fence?: ComponentType<any>; TableCard?: ComponentType<CardProps> }
interface Context extends Actions, Services { store: Nodes; definitions: readonly ContentDefinition[] }

export class Boundary extends React.Component<{ children: ReactNode; fallback?: ReactNode; onError?: () => void }> {
  state = {failed: false};
  static getDerivedStateFromError() { return {failed: true}; }
  componentDidCatch() { this.props.onError?.(); }
  render() { return this.state.failed ? this.props.fallback ?? null : this.props.children; }
}

// Pending images already carry host previews. Only persisted, adjacent image
// attachments share a gallery, with file runs kept in their original positions.
function userAttachments(message: Pending) {
  const groups: {gallery: boolean; items: unknown[]; index: number}[] = [];
  if (message.attachments) {
    const items = message.attachments.map(({type, value}) => type === 'image'
      ? {type, image: {preview: {url: value.previewUrl, name: value.name, width: value.width, height: value.height}}}
      : {type, file: value});
    groups.push({gallery:false, items, index:0});
  } else message.content?.forEach(({type, attachment}, index) => {
    if (!attachment || (type !== 'image' && type !== 'file')) return;
    const gallery = type === 'image';
    const item = gallery ? attachment : {type, file:attachment};
    const last = groups.at(-1);
    if (last && last.gallery === gallery && last.index + last.items.length === index) last.items.push(item);
    else groups.push({gallery, items:[item], index});
  });
  return groups;
}

function User({message, actions, pending}: {message: Pending; actions: Actions; pending?: boolean}) {
  const text = message.text ?? message.content?.filter(b => b.type === 'text').map(b => b.text).join('') ?? '';
  const groups = userAttachments(message);
  // Place the bubble and references once, after all attachments, as in DSH.
  if (!groups.length || (groups.at(-1)?.gallery && (text || message.referenceLabels?.length))) {
    groups.push({gallery:false, items:[], index:-1});
  }
  return <div className="bui-user" data-business-user="" data-text-interaction-exclude="" data-business-pending={pending || undefined}>
    {groups.map(({gallery, items, index}, i) => {
      if (gallery) return <ImageCard key={index} attachments={items} load={actions.loadImage}/>;
      const last = i === groups.length - 1;
      const referenceLabels = last ? message.referenceLabels : undefined;
      return <React.Fragment key={index}>{actions.renderFactorySlot('conversation.chat.user.content', {
        content: {text:last ? text : '', attachments:items, extraBlocks:[], referenceLabels},
        loadImage: actions.loadImage, facts: {sessionLabels:referenceLabels, skillNames:last && text ? message.skillNames : undefined}, interactive: !pending,
      })}</React.Fragment>;
    })}
    {!text && !!message.skillNames?.length && <small>技能：{message.skillNames.join('、')}</small>}
    {pending ? <small>正在发送</small> : text.trim() && <Copy text={() => text}/>}
  </div>;
}

function PublicText({text}: {text:string}) {
  return <div style={{whiteSpace:'pre-wrap'}}>{publicMarkdown(text)}</div>;
}

// The card and progress indicator consume the same immutable streaming snapshot.
type Blocks = NonNullable<Node['data']['blocks']>;
const liveParts = new WeakMap<Blocks, ReturnType<typeof classifyMessage>>();
function streamingParts(blocks: Blocks) {
  let parts = liveParts.get(blocks);
  if (!parts) {
    parts = classifyMessage(hideStreamingSuggestions(blocks), false);
    liveParts.set(blocks, parts);
  }
  return parts;
}

const MessageCard = memo(function MessageCard({node, ctx, blocks = node.data.blocks ?? [], awaitingTail}: {
  node: Node; ctx: Context; blocks?: Node['data']['blocks']; awaitingTail: boolean;
}) {
  const {status} = node.data;
  const streaming = status === 'running';
  const settled = status === 'settled' && !!node.data.finalNode?.messageId;
  const parts = useMemo(() => {
    // assistant/message can settle before turn/end. Do not flash (or copy)
    // its protocol while the host is still deciding which step closes the turn.
    if (streaming) return streamingParts(blocks);
    return classifyMessage(settled && awaitingTail ? extractSuggestions(blocks).blocks : blocks, true);
  }, [blocks, streaming, settled, awaitingTail]);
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
    </div>
    {copyable && <Copy text={copyable}/>}
  </article>;
});

function renderNotice(node: Node) {
  const {kind, data} = node;
  if (kind === 'question-reply') return <section data-business-questions="">
    {data.questions?.length ? data.questions.map(q => {
      const answer = data.answers?.find(a => a.id === q.id);
      const values = [...answer?.selected ?? [], answer?.custom].filter(Boolean);
      return <p key={q.id}><strong>{q.question}</strong><br/>{values.join('、') || '已跳过'}</p>;
    }) : '已回答问题'}
  </section>;
  const notice = classifyNotice(node);
  return notice && <NoticePill error={notice.error}>{notice.text}</NoticePill>;
}

type Step = { name: string; state: '运行中' | '已完成' | '失败' | '已中断' };

// Project only the visible root call. Arguments, subcalls and output stay in the host inspector.
// Internal skill loading stays out of the business process summary.
function stepOf(call: Call, closed: boolean): Step | undefined {
  if (!call.callId || !call.name || call.name === 'skill') return;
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
  return <div className="bui-process" data-tone={tone} data-text-interaction-exclude="">
    <Collapsible trigger={<>处理过程 · {summary}</>}>
      <ol>{Array.from(steps, ([id, {name, state}]) => <li key={id}>
        <code>{name}</code><span>{state}</span>
        {inspect && <Button type="button" className="bui-button" aria-label={`检查 ${name}`} onClick={() => inspect(id)}>检查</Button>}
      </li>)}</ol>
    </Collapsible>
  </div>;
}

function Suggestions({session, tail, assistant, labels}: {session: SuggestionSession; tail: Node; assistant: Node; labels: readonly string[]}) {
  const read = () => {
    const current = session.state(tail, assistant);
    return current === 'sending' ? `sending\0${session.pendingText?.(tail, assistant) ?? ''}` : current;
  };
  const snapshot = useSyncExternalStore(session.subscribe, read, read);
  const sending = snapshot.startsWith('sending\0');
  const state = sending ? 'sending' : snapshot;
  const pendingText = sending ? snapshot.slice(8) : undefined;
  if (state === 'hidden') return null;
  if (state === 'unknown') return <div className="bui-suggestions-status" data-text-interaction-exclude="">
    <NoticePill error>发送结果不明，请先核对会话记录。</NoticePill>
    {session.dismiss && <Button type="button" className="bui-button bui-dismiss"
      onClick={() => session.dismiss?.(tail, assistant)}>知道了</Button>}
  </div>;
  return <div role="group" aria-label="推荐回复" className="bui-suggestions" data-text-interaction-exclude="">
    {labels.map(text => {
      const active = sending && pendingText === text;
      return <Button key={text} type="button" className="bui-button" disabled={sending}
        data-sending={active ? '' : undefined} aria-busy={active || undefined}
        onClick={() => void session.send(tail, assistant, text)}>
        {active && <span className="bui-spinner" aria-hidden="true"/>}
        {text}
      </Button>;
    })}
    {state === 'rejected' && <NoticePill error>消息未发送，请重试。</NoticePill>}
  </div>;
}

const emptySource = {subscribe: () => () => {}, getSnapshot: () => undefined};
const Reply = memo(function Reply({segment, ctx, suggestions}: {segment: Segment; ctx: Context; suggestions?: SuggestionSession}) {
  const source = useMemo(() => combine(segment.keys.map(key => ctx.store.source(key))), [segment, ctx.store]);
  const nodes = useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot).filter((n): n is Node => n?.visibility === 'visible');
  const tail = nodes.find(n => n.kind === 'turn-tail');
  const turn = (tail ?? nodes.at(-1))?.location.turn;
  const range = segment.fileRange;
  const otherTail = range && !tail ? ctx.store.source(range.tail) : emptySource;
  const sharedTail = useSyncExternalStore(otherTail.subscribe, otherTail.getSnapshot, otherTail.getSnapshot);
  // A standalone event can split the closing message and its footer across sections.
  const closing = (tail ?? sharedTail)?.data.closing?.finalNode.messageId;
  const finalSource = segment.assistant ? ctx.store.source(segment.assistant) : emptySource;
  const final = useSyncExternalStore(finalSource.subscribe, finalSource.getSnapshot, finalSource.getSnapshot);
  const assistant = !closing ? undefined : final?.data.finalNode?.messageId === closing ? final :
    nodes.find(n => n.kind === 'assistant-step' && n.data.finalNode?.messageId === closing);
  const parsed = useMemo(() => assistant?.data.status === 'settled' && assistant.data.blocks
    ? extractSuggestions(assistant.data.blocks) : undefined, [assistant]);
  const files = (tail ?? sharedTail)?.location.turn?.data.source('deliverables') ?? emptySource;
  const deliveries = useSyncExternalStore(files.subscribe, files.getSnapshot, files.getSnapshot);
  const fileList = useMemo(() => {
    const presented = deliveries?.presented;
    if (!presented?.length) return [];
    const local = range ? presented.filter(f => f.seq >= range.from && f.seq < range.before) : [...presented];
    return local.sort((a,b) => a.seq - b.seq || a.index - b.index);
  }, [deliveries?.presented, range]);
  if (!segment.keys.length && !fileList.length) return null;
  const head: ReactNode[] = [];
  let body: ReactNode[] = [];
  // Keep a stable container across streaming updates, splitting only at user interventions.
  const replies: ReactNode[] = [];
  let groupKey = 'initial';
  let steps: Map<string, Step> | undefined;
  function flushReply(owner?: ContentDefinition) {
    if (steps || body.length) {
      const Layout = owner?.layout;
      replies.push(<div className="bui-reply" key={groupKey} data-business-layout={Layout ? owner.id : undefined}>
        {steps && <Process steps={steps} inspect={ctx.inspectCall}/>}
        {Layout ? <Boundary key={owner.id} fallback={body}>
          <React.Suspense fallback={body}><Layout>{body}</Layout></React.Suspense>
        </Boundary> : body}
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
    if (ctx.fresh?.has(input.kind === 'deliverable' ? input.file.seq : input.block.seq)) input.fresh = true;
    const def = resolveContent(ctx.definitions, input);
    const fallback = input.kind === 'deliverable' ? <FileCard path={input.file.path} openFile={input.openFile}/> : null;
    if (def === null) ambiguous = true;
    if (!def) return fallback;
    matches.push(def);
    return <Boundary key={def.id} fallback={fallback}>
      <React.Suspense fallback={fallback}><div data-text-interaction-exclude=""><def.component {...input}/></div></React.Suspense>
    </Boundary>;
  };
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
    else if (kind === 'assistant-step') {
      content = <MessageCard node={node} ctx={ctx} blocks={node === assistant ? parsed?.blocks : undefined}
        awaitingTail={!tail && !sharedTail && turn?.status === 'open'}/>;
    } else if (kind === 'tool-call') {
      const block = data.root;
      if (!block) continue;
      const step = stepOf(block, turn?.status === 'closed');
      if (!step) continue;
      (steps ??= new Map()).set(block.callId, step);
      if (!block.kind || block.isError) continue;
      const {name: toolName, callId} = block;
      content = contribute({kind:'tool', sessionId, cwd, toolName, callId, phase:'result', block,
        inspect: ctx.inspectCall && (() => ctx.inspectCall?.(callId))}, `tool:${callId}`);
    } else content = renderNotice(node);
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
    const paths = new Set(deliveries.presented?.map(f => f.path));
    const group: ReactNode[] = [];
    for (const {path} of deliveries.produced) if (!paths.has(path)) {
      paths.add(path);
      group.push(<FileCard key={path} path={path} openFile={openFile}/>);
    }
    if (group.length) body.push(<div className="bui-files" key="produced">{group}</div>);
  }
  const owner = !range && !replies.length && !ambiguous && tail && turn?.start && turn.status === 'closed' && matches.length === 1 ? matches[0] : undefined;
  flushReply(owner);
  const showSuggestions = suggestions && tail && assistant && segment.outcome === 'ended' && !!parsed?.suggestions.length &&
    (matches.length > 0 || !!deliveries?.presented?.length || !!deliveries?.produced?.length ||
      parsed.blocks.some(b => b.kind === 'text' ? b.text?.trim() : b.kind === 'image' && b.attachment));
  // Emit one outcome even when the assistant had no public blocks to render.
  const reason = turn?.end?.data.reason.kind;
  const outcome = reason === 'interrupted' ? '已中断' : reason === 'error' ? '执行失败' : reason === 'aborted' || segment.outcome === 'stopped' ? '已停止' : null;
  return <section data-business-turn={segment.turn ?? 'notice'} className="bui-turn" data-chat-turn={segment.turn}
    data-chat-anchor-key={anchor} data-chat-node-key={anchor} data-chat-paging-anchor={anchor ? '' : undefined}>
    {head}
    {replies}
    {segment.outcome && outcome && <NoticePill error={reason === 'error'}>{outcome}</NoticePill>}
    {showSuggestions && <Suggestions session={suggestions} tail={tail} assistant={assistant} labels={parsed.suggestions}/>}
  </section>;
}, (prev, next) => prev.ctx === next.ctx && prev.segment.turn === next.segment.turn &&
  prev.suggestions === next.suggestions && prev.segment.assistant === next.segment.assistant && prev.segment.outcome === next.segment.outcome &&
  prev.segment.fileRange?.tail === next.segment.fileRange?.tail &&
  prev.segment.fileRange?.from === next.segment.fileRange?.from &&
  prev.segment.fileRange?.before === next.segment.fileRange?.before &&
  prev.segment.keys.length === next.segment.keys.length && prev.segment.keys.every((key,i) => key === next.segment.keys[i]));

function RunningStatus({store, assistant}: {store: Nodes; assistant?: string}) {
  // Subscribe only to visibility changes, not to each token or unrelated turns.
  const source = useMemo(() => assistant ? select(store.source(assistant), node =>
    node?.visibility === 'visible' && node.data.status === 'running' && !!node.data.blocks &&
    streamingParts(node.data.blocks).some(part => part.kind === 'images' || /\S/.test(part.text))
  ) : emptySource, [store, assistant]);
  const streaming = useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
  return streaming ? null : <ReplyStatus waiting={false}/>;
}

export function Transcript(props: FlowProps & Services) {
  const {contents, groups, MarkdownText, Fence, TableCard, entries, pendingInputs, sessionId, cwd, openFile, inspectCall, loadImage, renderFactorySlot} = props;
  const store = props.useChat(s => s.nodes);
  const running = props.useSession(s => s.running);
  const waiting = props.useSessionStatus(s => !!s.get(sessionId)?.pendingInteraction);
  const definitions = useSyncExternalStore(contents.subscribe, contents.snapshot, contents.snapshot);
  const ctx = useMemo(() => ({contents, groups, fresh: props.fresh, MarkdownText, Fence, TableCard, store, definitions, sessionId, cwd, openFile, inspectCall, loadImage, renderFactorySlot}),
    [contents, groups, props.fresh, MarkdownText, Fence, TableCard, store, definitions, sessionId, cwd, openFile, inspectCall, loadImage, renderFactorySlot]);
  const membership = useMemo(() => combine(entries.flatMap(e => {
    if (e.kind !== 'group' || !groups) return [];
    return [select(groups.groupSource(e.key), group => group?.members)];
  })), [entries, groups]);
  const members = useSyncExternalStore(membership.subscribe, membership.getSnapshot, membership.getSnapshot);
  const placement = useMemo(() => placements(entries, groups, store), [entries, groups, store, members]);
  const turns = useSyncExternalStore(placement.subscribe, placement.getSnapshot, placement.getSnapshot);
  const {segments, activeAssistant} = useMemo(() => project(entries, groups, store), [entries, groups, store, members, turns]);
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
    {segments.map(segment => <Reply key={segment.id} segment={segment} ctx={ctx}
      suggestions={segment === segments.at(-1) && !waiting && !running && !pendingInputs.length ? props.suggestions : undefined}/>)}
    {opening}
    {waiting ? <ReplyStatus waiting/> : running && <RunningStatus store={store} assistant={activeAssistant}/>}
    {steering}
  </TranscriptLifetime.Provider>;
}
