import * as React from 'react'
import type { BusinessControls, Data, EngineAPI, RendererAdapter, ViewDefinition, ViewHandle, ViewProps } from './contract'
import { parseModelOpenUI } from './openui-model'
import { ModelOpenUI, stackStyle } from './openui-view'
import { FENCE_KIND as KIND, fenceSource, validateFenceSource, type FenceReference } from './openui-fence'
import { resolveTrustedFields, validateTrustedConfiguration } from './openui-trusted'
import { checkConfiguredFields } from './validation'
export { markdownTableView } from './markdown-table'
export { DataTable } from './data-cards'

// Adapter for installed, engine-validated business package configurations only.
function TrustedOpenUI({ controls, source, snapshot, draft, status, configuration, fieldLayout: Layout, setField, requestAction, actionFields }: ViewProps) {
  if (!controls || !configuration || !validateTrustedConfiguration(configuration) || configuration.source !== source.kind) return <p role="alert">业务模板不兼容，无法显示。</p>
  if (!snapshot) return <p role="status">尚未获取业务数据，请查询或刷新。</p>
  if (snapshot.expiresAt !== undefined && snapshot.expiresAt <= Date.now()) return <p role="status">数据已过期，请重新查询。</p>
  const { Button, Label, Select, Input, Textarea } = controls
  const fields = resolveTrustedFields(configuration, snapshot.data)
  if (!fields) return <p role="alert">业务模板的数据绑定不匹配，请刷新或联系管理员。</p>
  const actions = configuration.actions.filter(a => snapshot.allowedActions?.includes(a.action))
  const canEdit = source.writable === true && actions.length > 0 && ['ready', 'success', 'rejected', 'conflict', 'confirming'].includes(status)
  const invalid = actions.filter(a => !checkConfiguredFields(configuration, actionFields?.(a.action), draft, snapshot.data))
  const values: Record<string, string> = Object.create(null)
  let start = 0
  if (Layout) {
    for (const field of fields) {
      const spec = configuration.fields[start]
      if (field.component !== 'Text' || spec?.component !== 'Text') break
      values[spec.bind] = field.value
      start++
    }
  }
  const form = <section style={stackStyle} aria-label="已注册的业务模板">
    {fields.slice(start).map((f, i) => {
      if (f.component === 'Text') return <div key={i} style={{ display: 'grid', gap: 2, minWidth: 0 }}>
        <span style={{ fontSize: '0.9em', color: 'var(--dsw-alias-label-secondary, inherit)' }}>{f.label}</span>
        <span style={{ whiteSpace: 'pre-wrap', fontWeight: 500 }}>{f.value}</span>
      </div>
      const raw = draft[f.field]
      const value = typeof raw === 'string' ? raw : ''
      return <Label key={f.field} style={{ display: 'grid', gap: 4, minWidth: 0 }}>
        <span>{f.label}{f.required ? ' *' : ''}</span>
        {f.component === 'Select' ? <Select label={f.label} value={value} options={f.options} required={f.required}
          disabled={!canEdit} onValueChange={next => setField(f.field, next)} /> : f.component === 'Textarea' ? <Textarea value={value} required={f.required} disabled={!canEdit} maxLength={8_000} onChange={e => setField(f.field, e.target.value)} /> :
          <Input type="text" value={value} required={f.required} disabled={!canEdit} maxLength={8_000} onChange={e => setField(f.field, e.target.value)} />}
        {f.component === 'Select' && value && !f.options.some(o => o.value === value) && <small role="status">原选择已不再可用，请重新选择。</small>}
      </Label>
    })}
    {actions.length > 0 && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {actions.map(a => <Button key={a.action} data-business-action={a.action} type="button" disabled={!canEdit || status === 'confirming' || invalid.includes(a)} onClick={() => requestAction(a.action)}>{a.label}</Button>)}
    </div>}
    {canEdit && status !== 'confirming' && invalid.length > 0 && <small>请核对「{invalid.map(a => a.label).join('」「')}」所需的必填项和选项。</small>}
    {source.writable !== true || !actions.length ? <small>当前为只读状态。</small> : null}
  </section>
  return Layout ? <Layout values={values} readOnly={!source.writable || !actions.length}>{form}</Layout> : form
}

export const openuiAdapter: RendererAdapter = { id: 'openui', version: '1.0', component: TrustedOpenUI, validateConfiguration: validateTrustedConfiguration }

function ModelView({ controls, source, state, setState, position }: ViewProps) {
  // The engine checks the tree with validateFenceSource before mounting a view.
  return controls && <ModelOpenUI controls={controls} reference={source.reference as FenceReference} state={state} setState={setState} position={position} />
}

export const modelViewDefinition: ViewDefinition = {
  packageId: '@local/business-ui', viewId: KIND, contractVersion: '1.0', title: '模型生成内容',
  sourceKinds: [KIND], renderer: { id: 'native', version: '1.0' }, component: ModelView, presentationOnly: true,
  validateSource: validateFenceSource,
  load: async () => ({ data: {} }),
  validateSnapshot: snapshot => Object.keys(snapshot.data).length === 0 && snapshot.identity === undefined &&
    snapshot.target === undefined && snapshot.version === undefined && !snapshot.allowedActions?.length,
}

function InlineOnly({ controls, reference }: { controls: BusinessControls; reference: FenceReference }) {
  const [state, setState] = React.useState<Data>({})
  return <ModelOpenUI controls={controls} reference={reference} state={state} setState={patch => setState(s => ({ ...s, ...patch }))} />
}

interface FenceProps { code: string; streaming: boolean; sessionId: string; blockKey: string; index: number }
function createFence({ Card }: ViewHandle, controls: BusinessControls) {
  return React.memo(function Fence({ code, streaming, sessionId, blockKey, index }: FenceProps) {
    const parsed = React.useMemo(() => parseModelOpenUI(code), [code])
    if (!parsed.ok) return <p className="bui-openui-state" data-state="error" role="status">无法显示这张卡片：{parsed.reason}。</p>
    const reference = { root: parsed.root, streaming }
    const source = fenceSource(blockKey, index, sessionId, reference)
    const fallback = <InlineOnly controls={controls} key={JSON.stringify([sessionId, blockKey, index, code])} reference={reference} />
    if (!source) return fallback
    // A viewport unmount is not a source deletion. The engine owns the
    // session-scoped instance and clears its state on reference changes.
    return <Card source={source} fallback={fallback} />
  })
}

/** Only the replacement flow receives Fence; original DSH has no model layer. */
export function registerOpenUI(api: EngineAPI): { Fence: React.ComponentType<any>; dispose(): void } | null {
  if (!api.controls) return null
  let unregister: (() => void) | null = null
  let handle: ViewHandle | null
  try {
    unregister = api.registerRenderer(openuiAdapter)
    if (!unregister) return null
    handle = api.registerView(modelViewDefinition)
  } catch {
    unregister?.()
    return null
  }
  if (!handle) { unregister(); return null }
  return registeredFence(handle, unregister, api.controls)
}

function registeredFence(handle: ViewHandle, unregister: () => void, controls: BusinessControls) {
  let disposed = false
  return {
    Fence: createFence(handle, controls),
    dispose() {
      if (disposed) return
      disposed = true
      try { handle.dispose() } finally { unregister() }
    },
  }
}
