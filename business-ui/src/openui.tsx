import * as React from 'react'
import type { CardProps, Data, EngineAPI, RendererAdapter, Source, ViewDefinition, ViewHandle, ViewProps } from './contract'
import { OPENUI_LIMITS } from './openui-model'
import { buttonStyle, controlStyle, ModelOpenUI, SafeSource, stackStyle } from './openui-view'
import { advanceFence, boundFence, FENCE_KIND as KIND, fenceSource, nextFenceId, readFenceReference, validateFenceSource, type FenceReference } from './openui-fence'
import { resolveTrustedFields, validateTrustedConfiguration, validTrustedDraft } from './openui-trusted'

// Adapter for installed, engine-validated business package configurations only.
function TrustedOpenUI({ source, snapshot, draft, status, configuration, setField, requestAction }: ViewProps) {
  if (!configuration || !validateTrustedConfiguration(configuration) || configuration.source !== source.kind) return <p role="alert">业务模板不兼容，无法显示。</p>
  if (!snapshot) return <p role="status">尚未获取业务数据，请查询或刷新。</p>
  if (snapshot.expiresAt !== undefined && snapshot.expiresAt <= Date.now()) return <p role="status">数据已过期，请重新查询。</p>
  const fields = resolveTrustedFields(configuration, snapshot.data)
  if (!fields) return <p role="alert">业务模板的数据绑定不匹配，请刷新或联系管理员。</p>
  const actions = configuration.actions.filter(a => snapshot.allowedActions?.includes(a.action))
  const canEdit = source.writable === true && actions.length > 0 && ['ready', 'success', 'rejected', 'conflict', 'confirming'].includes(status)
  const valid = validTrustedDraft(fields, draft)
  const canRequest = canEdit && valid && status !== 'confirming'
  return <section style={stackStyle} aria-label="已注册的业务模板">
    {fields.map((f, i) => {
      if (f.component === 'Text') return <div key={i} style={{ display: 'grid', gap: 2, minWidth: 0 }}>
        <span style={{ fontSize: '0.9em', color: 'var(--dsw-alias-label-secondary, inherit)' }}>{f.label}</span>
        <span style={{ whiteSpace: 'pre-wrap', fontWeight: 500 }}>{f.value}</span>
      </div>
      const raw = draft[f.field]
      const value = typeof raw === 'string' ? raw : ''
      return <label key={f.field} style={{ display: 'grid', gap: 4, minWidth: 0 }}>
        <span>{f.label}{f.required ? ' *' : ''}</span>
        {f.component === 'Select' ? <select style={controlStyle} value={f.options.some(o => o.value === value) ? value : ''} required={f.required} disabled={!canEdit} onChange={e => setField(f.field, e.target.value)}>
          <option value="">请选择</option>{f.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select> : f.component === 'Textarea' ? <textarea style={{ ...controlStyle, minHeight: 92, resize: 'vertical' }} value={value} required={f.required} disabled={!canEdit} maxLength={8_000} onChange={e => setField(f.field, e.target.value)} /> :
          <input type="text" style={controlStyle} value={value} required={f.required} disabled={!canEdit} maxLength={8_000} onChange={e => setField(f.field, e.target.value)} />}
        {f.component === 'Select' && value && !f.options.some(o => o.value === value) && <small role="status">原选择已不再可用，请重新选择。</small>}
      </label>
    })}
    {actions.length > 0 && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {actions.map(a => <button key={a.action} type="button" style={buttonStyle} disabled={!canRequest} onClick={() => { if (canRequest) requestAction(a.action) }}>{a.label}</button>)}
    </div>}
    {canEdit && !valid && <small>请填写所有必填项并选择有效的选项。</small>}
    {source.writable !== true || !actions.length ? <small>当前为只读状态。</small> : null}
  </section>
}

export const openuiAdapter: RendererAdapter = { id: 'openui', version: '1.0', component: TrustedOpenUI, validateConfiguration: validateTrustedConfiguration }

function ModelView({ source, state, setState }: ViewProps) {
  const reference = readFenceReference(source.reference)
  if (!reference) return <p role="alert">无效的 OpenUI 围栏。</p>
  return <ModelOpenUI reference={reference} state={state} setState={setState} />
}

export const modelViewDefinition: ViewDefinition = {
  packageId: '@local/business-ui', viewId: KIND, contractVersion: '1.0', title: 'OpenUI',
  sourceKinds: [KIND], renderer: { id: 'native', version: '1.0' }, component: ModelView, presentationOnly: true,
  validateSource: validateFenceSource,
  load: async () => ({ data: {} }),
  validateSnapshot: snapshot => Object.keys(snapshot.data).length === 0 && snapshot.identity === undefined &&
    snapshot.target === undefined && snapshot.version === undefined && !snapshot.allowedActions?.length,
}

// Merge streaming changes at most once per interval; completion and oversize
// are published immediately. Revision separates local state for replaced text.
function useBoundFence(code: string, streaming: boolean): FenceReference {
  const latest = React.useRef(boundFence(code, streaming))
  const [shown, setShown] = React.useState<FenceReference>(() => ({ ...latest.current, revision: 1 }))
  const published = React.useRef(shown)
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const flush = () => {
    const value = advanceFence(published.current, latest.current)
    if (value === published.current) return
    published.current = value
    setShown(value)
  }
  React.useEffect(() => {
    latest.current = boundFence(code, streaming)
    if (!streaming || (latest.current.limited && !published.current.limited)) {
      if (timer.current !== null) clearTimeout(timer.current)
      timer.current = null
      flush()
    } else if (timer.current === null) {
      timer.current = setTimeout(() => { timer.current = null; flush() }, OPENUI_LIMITS.updateMs)
    }
  }, [code, streaming])
  React.useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current); timer.current = null }, [])
  // A previously finished card becomes noninteractive as soon as a new stream starts.
  const pending = streaming || shown.code !== code.slice(0, OPENUI_LIMITS.source) || shown.limited !== (code.length > OPENUI_LIMITS.source)
  return pending && !shown.streaming ? { ...shown, streaming: true } : shown
}

class FenceBoundary extends React.Component<{ fallback: React.ReactNode; resetKey: number; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidUpdate(previous: Readonly<{ resetKey: number }>) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false })
  }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

function InlineOnly({ reference }: { reference: FenceReference }) {
  const [state, setState] = React.useState<Data>({})
  return <ModelOpenUI reference={reference} state={state} setState={patch => setState(s => ({ ...s, ...patch }))} />
}

interface FenceProps { lang: string; code: string; streaming: boolean; sessionId?: unknown; children?: React.ReactNode }
function createFenceLayer(handle: ViewHandle) {
  const Card: React.ComponentType<CardProps> = handle.Card
  function MountedFence({ code, streaming, sessionId }: { code: string; streaming: boolean; sessionId?: string }) {
    // The HOC owner exposes no reliable message-node ID or fence ordinal. An ID
    // belongs to this mount, not to the contents, meta, or guessed DOM ancestry.
    const [id] = React.useState(nextFenceId)
    const reference = useBoundFence(code, streaming)
    const source = React.useMemo<Source | null>(() => fenceSource(id, sessionId, reference), [id, sessionId, reference])
    React.useLayoutEffect(() => {
      if (source) return () => handle.release(source)
      // Content/stream updates are not source removals; only mount/context changes are.
    }, [id, sessionId])
    const fallback = <SafeSource code={reference.code} reason={reference.limited ? '内容超过长度限制' : 'OpenUI 无法展开或渲染，请查看源文本。'} />
    return <FenceBoundary resetKey={reference.revision} fallback={fallback}>
      {source ? <Card source={source} fallback={fallback} /> : <InlineOnly reference={reference} />}
    </FenceBoundary>
  }
  return function FenceLayer(props: FenceProps) {
    if (props.lang !== 'openui' || typeof props.code !== 'string') return props.children ?? null
    const sessionId = typeof props.sessionId === 'string' && props.sessionId.length > 0 ? props.sessionId : undefined
    return <MountedFence key={sessionId === undefined ? 'inline-only' : `session:${sessionId}`} code={props.code} streaming={props.streaming === true} sessionId={sessionId} />
  }
}

/** Register only the language-keyed fence, leaving ordinary Markdown intact. */
export function registerOpenUI(ctx: any, api: EngineAPI): () => void {
  const unregister = api.registerRenderer(openuiAdapter)
  if (!unregister) return () => {}
  const handle = api.registerView(modelViewDefinition)
  if (!handle) { unregister(); return () => {} }
  let stop: (() => void) | undefined
  try {
    stop = ctx.slots.inject('conversation.chat.markdown.fence', () => ctx.slots.register({
      name: 'conversation.chat.markdown.fence', key: 'openui', id: '@local/business-ui/fence/openui',
      // The slot is session-scoped; this is the host's injection argument, not meta.
      inject: (sessionId: unknown) => ({ sessionId }),
    }, createFenceLayer(handle)))
  } catch (error) {
    handle.dispose(); unregister()
    throw error
  }
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    try { stop?.() } finally { try { handle.dispose() } finally { unregister() } }
  }
}
