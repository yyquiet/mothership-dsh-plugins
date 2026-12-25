# Business UI 2.0 跨包契约

目标 DSH `0.2.2-rc.5`；隔离 Web 的测试范围见[引擎验收](acceptance.md)。`@local/business-ui` 可独立使用。自有业务包通过宿主插槽发现引擎，不跨包导入运行时代码。接口详见 [`src/contract.ts`](../src/contract.ts)，开发时可通过 `import type` 引用 `@local/business-ui/contract`；发布后不依赖引擎文件。React 使用宿主共享模块，运行时不依赖外部校验或模板库。

## 发现与生命周期

引擎注册 `shell.overlay` list entry（id `business-ui.engine.v2`），声明 root list 子插槽 `business-ui.registry.v2`。该 entry 的 component 函数带只读属性 `businessUI: EngineAPI`，通过宿主 `ctx.slots.entries('shell.overlay')` 的 `entry.component` 读取。rc.5 `SlotRegistry.entries` / `inject` 源码提供该发现机制，不需要等待 React 渲染。示意：

```ts
ctx.slots.inject('business-ui.registry.v2', () => {
  const entry = ctx.slots.entries('shell.overlay').find(e => e.options.id === 'business-ui.engine.v2');
  const api = (entry?.component as { businessUI?: EngineAPI })?.businessUI;
  if (api?.version !== '2.0') return () => {};
  const handle = api.registerView(definition);
  if (!handle) return () => {};
  const stop = api.registerContent(makeContentDefinition(handle));
  if (!stop) { handle.dispose(); return () => {}; }
  return () => { stop(); handle.dispose(); };
});
```

若重复/不兼容/配置非法，`registerView` 返回 null；不得安装业务工具视图。子插槽声明撤销、业务包停用均释放，handle 幂等。Host 工具注册独立。业务包从正文贡献的工具/附件输入校验来源后渲染 `handle.Card`，原生 fallback 由包提供。`handle.invalidate()` 清空该视图下所有实例的授权、状态和待核对键，适用于确认的账号切换或退出。仅收到失效通知、尚不能确认身份变化时，`handle.invalidate(true)` 立即清理详情和确认，但保留待核对键，重新查询后再比对登录代次。`handle.release(source)` 用于不再存在的来源；`dispose()` 永久作废 handle。不得在组件 render 内注册能力。

注册内容、视图、动作和渲染器时可使用类实例。注册时固定接口字段及回调引用，后续替换原定义的方法或修改字段白名单不会改变已注册能力；方法调用保留原实例的 `this`，业务包仍负责管理自身状态。变更注册契约需先释放再注册。

## 正文贡献

`registerContent({id, kind, toolName?, match, component, layout?})` 返回释放函数或 `null`。`id` 是包内外唯一的贡献名；重复名拒绝。`match` 为无副作用的同步判断，组件接收同一输入，不能发起自动写入。来源均带 `sessionId` 和可选 `cwd`。

- `deliverable`：`file:{seq,index,path}`、`openFile` 和引擎提供的 `FileCard`。用 `<FileCard path={file.path} openFile={openFile}/>` 在业务视图前保留原文件入口，不需跨包导入。旧引擎未提供 `FileCard` 时，依赖该组件的贡献应返回不匹配，保留引擎原文件入口。同路径不同坐标独立。
- `tool`：必须指定精确 `toolName`。只有配对成功的根调用才会传入 `toolName,callId,phase:'result',block,inspect?`。`block` 为宿主结果，包须再次核对公开引用，不能显示原始参数或借此授权。未匹配时不在业务正文显示调用记录，需要检查时切回原版。
- 多包同时命中同一来源时不选择任一组件。回合完整、有唯一业务来源且提供 `layout` 时，引擎在统一回复卡内、处理过程下方挂载布局。`children` 包含合法段落、文件和业务组件，不包含处理过程、用户消息、等待与中断提示或卡片下方的推荐。`layout` 可重排内部内容，每个原始块展示一次，保留来源键及动作绑定，不改写宿主历史。布局加载或渲染失败时在同一外框内展示通用正文。多来源或历史缺头时使用通用布局。

### 可选的业务模块更新

从 `0.2.8` 起检查 `api.supportsModuleUpdates`。`registerView` 的 `updates?: ModuleUpdates` 由本地外壳提供。适配器仍在注册时固定，只有新来源的展示定义会切换。`ContentInput.fresh` 表示当前工作台观察到的新增工具结果或文件交付，原样传给 `handle.Card` 的 `fresh`，不能用它证明身份或权限。历史来源没有已保存的版本关联时只提供回退。当前默认版本及发布状态用 `handle.moduleStatus?.()` 读取。详见[版本策略与发布契约](business-module-updates.zh.md)。

## 业务视图

主会话和右侧打开的子会话按各自的 `context.sessionId` 绑定卡片。业务包使用正文传入的会话 ID，不借用主会话身份。子会话只提供内嵌和全屏，来源按只读传递，仍可用 `setState` 维护本地选择；服务端仍需核验查看权限。关闭子会话标签页释放对应实例，切换主会话释放原会话及其子会话实例。

`EngineAPI.controls`、`ViewProps.controls` 和 `accessPanel` 的 `controls` 提供同一套 [BusinessControls 1.0](components.md)，只供可信代码使用。依赖该能力的业务包在注册前检查 `api.controls?.version === '1.0'`，旧引擎缺少该能力时保留通用正文。控件不改变注册 API 和动作契约的版本。

`ViewProps.position` 指示当前展示位置：`inline`、`sidebar` 或 `fullscreen`。兼容未提供此字段的引擎时，按 `inline` 处理。业务包可以据此调整预览行数和布局；不要把位置放进来源键或重置用户选择。

打开宿主预览时，业务包完成授权后可调用 `await props.handoffToHost(open)`，把实际打开操作放在 `open` 回调内。引擎会跳过过期视图的回调并返回 `false`；回调返回 `true`（或其 Promise）才将当前展开的业务视图收回内嵌，保留实例状态，不抢回焦点。返回 `false` 或抛错时不收起，由业务包提示用户。旧引擎可能不提供此方法，全屏下应提示用户退出全屏再打开侧栏预览。

`ViewDefinition` 包含 `packageId, viewId, contractVersion:'1.0', title, sourceKinds, renderer:{id,version:'1.0'}, validateSource(source):boolean`；`source` 为 `{kind,id,context,reference,writable?}`，context 为 `{sessionId,workspaceId?,agentId?,workbenchId?,accountId?,customerId?}`。`id` 必须稳定（工具 callId；附件 seq:index）；`reference` 仅放可信来源的最小 JSON 引用。`writable` 默认 false，必须由业务包确认归属后设 true；分叉/历史回放无法确认时不允许动作。context 缺少 host 可得字段时不要伪造。业务账号改变必须 invalidate；引擎另监视活动 session。

`load({source,signal,state}) -> Promise<Snapshot>`，`validateSnapshot(snapshot):boolean`。Snapshot 为 `{data, identity?:{accountId,customerId,sessionId?}, target?:string, version?:string|number, allowedActions?:string[], expiresAt?:number}`；开放写操作必须有 identity、target、version、allowedActions 和 expiresAt（Unix 毫秒时间戳，有效期最多 60 秒）；即使视图注册了动作，`source.writable` 省略或为 `false` 时也可仅返回 `{data}`，不读取待核对键；提供的身份、过期时间、动作列表仍须有效。受保护的只读数据应提供过期时间，或在授权变化时主动失效；无过期时间的已加载数据不会自动定时核验。load 失败抛异常（引擎仅展示通用错误）。初次交互型业务登录可设 `autoLoad:false`，由包外部可信登录界面控制账号，Card 内按钮刷新/查询。`Card` props `{source, fallback?:ReactNode}`。原生组件由 `component: ComponentType<ViewProps>` 提供（可 React.lazy）；声明 renderer 使用 `configuration`。原生和声明式使用一样的 ViewProps、数据加载与动作接口。

`ViewProps` 包含 `source, snapshot, draft, state, status, message, setField(name,value), setState(patch), refresh(), requestAction(id), configuration?`；snapshot 未加载时引擎展示初始/刷新入口，自带加载按钮的原生组件可用 `ownLoadControl:true` 关闭通用加载入口。组件不要把必须持久的状态存在自身，筛选页码等用 state、setState；Host 查询使用 refresh（读取最新 state）。组件不能直接提交动作。动作 `actions` 字典每项 `fields:string[]`, `validate(fields,snapshot):boolean`, `describe(confirmation,snapshot): {title, lines:string[]}`, `submit(confirmation,signal):Promise<ActionResult>`, 可选 `recover(confirmationRef,signal):Promise<ActionResult>`。确认快照不可变 `{source,identity,target,version,actionId,fields,idempotencyKey}`；恢复引用 `{sourceId,identity,target,actionId,idempotencyKey}` 由当前已授权快照与会话存储中的身份、动作 ID、幂等键组合，不存目标详情、草稿或凭据；引擎不会自动重发写请求。业务 identity 可另外提供非凭据的 `sessionId`，用于绑定业务登录代次。

结果为 `{status:'success'|'rejected'|'conflict'|'unknown'|'unauthorized',message?:string}`。`success`、`conflict`、`rejected` 是明确结果，会重新加载。结果未定一律返回 `unknown`，只能核对。`submit` 仅在明确因失权未执行时返回 `unauthorized`，此时清除详情和待核对键。`recover` 返回 `unauthorized` 只说明无权读取回执：清空快照、草稿、筛选和确认，保留原键。同一身份与登录代次重新授权后，先按原键核对，不能发起新写入。业务服务对提交复核身份、目标、版本、动作、参数和幂等键，对核对请求同样复核身份与目标；引擎不透传业务异常或结果消息。

提交和回执核对共用同一套结果展示规则。收到明确结果后，重新查询期间 `status` 为 `loading`，暂时禁止写入，不提前展示旧结果。新快照的来源、目标、客户、账号和业务登录代次都相同时才展示本次结果，允许对象版本正常变化。目标或身份变化时，新快照按自身状态展示。读取失败时 `snapshot` 为空、`status` 为 `error`，引擎在 `message` 中同时提示已知结果和读取失败。连续读取失败会保留提示，重新查询成功、更换来源、确认身份变更或撤销授权后清除旧提示。恢复前台会替换尚未完成的查询，即使原快照已经过期。

引擎 `0.2.1` 起，`api.supportsAccessPanel` 为真时，可信业务包可提供 `accessPanel({source,status,authorized,refresh})`，在内嵌、侧栏、全屏共用账号与查询操作。`authorized` 仅表示该实例已有通过校验的快照，不代表有写权限。面板替换默认查询按钮和通用读取失败提示，不接收异常或服务响应；提交结果、未知回执和确认仍由引擎展示。无此面板的视图沿用原加载方式。

同一来源可能先后对应多个业务对象。引擎按来源和 `target` 的 SHA-256 指纹分开保存待核对键，版本变化不改变目标。重新授权给对象 B 时不使用或覆盖 A 的键；回到 A 后仍可核对。旧版未绑定目标的记录不能据当前快照推断目标，请到业务系统人工核对。指纹只用于区分对象，不能替代服务端鉴权。

切换会话、工作区、Agent 或其他来源上下文会撤销原实例的授权，原请求迟到也不再生效，但不会删除原上下文的待核对键。返回原上下文须重新授权。确认退出或切换业务账号时使用 `handle.invalidate()` 清除该视图各上下文的待核对键；这不会撤销服务端可能已执行的操作。不同客户、账号或业务登录代次不得沿用旧键。查询不会清除其他登录代次留下的记录；发现冲突时撤销当前确认，重新查询只允许查看。先在业务系统核对原操作，再由业务包确认切换并调用 `handle.invalidate()`。读取待核对记录失败时禁止写入，存储恢复后重新查询。会话存储仅限当前标签页，不能充当鉴权、审计或跨标签页的防重机制；退出、清空存储或丢失原身份后，结果仍不明时应在业务系统核对。

## 渲染器与低代码

内置 `native` v1.0：component；`openui` v1.0：configuration。`configuration` 格式为 `{schemaVersion:'1.0', view:string, renderer:'openui',source:string,fields:[{component:'Text', bind:string,label?:string}|{component:'Select',field:string,options:string,required?:boolean,label?:string}|{component:'Textarea'|'Input',field:string,required?:boolean,label?:string}], actions:[{action:string,label:string}]}`。view=definition.viewId，source 是 definition.sourceKinds 中一项；`readablePaths:string[]` 精确允许的点分隔数据路径，输入 field 只能属于动作.fields；options 为 `{value:string,label:string}[]`。配置无表达式、脚本、动态地址或模块。引擎注册先校验字段、组件、路径、动作和版本，渲染器只消费合法配置；配置 required 可加强校验但不能代替动作校验。

`ViewProps.actionFields?.(id)` 返回注册动作的只读字段白名单。OpenUI 按动作检查必填、选项和输入长度，确认时引擎再次校验且仅传递该动作声明的字段。例如 `approve` 的 `fields: []` 不依赖驳回原因，`reject` 的 `fields: ['reason']` 只接收原因。业务包仍须用 `validate` 校验业务规则，服务端独立复核。

受信任的 OpenUI 业务包可在视图定义中提供可选的 `fieldLayout({values, readOnly, children})`。引擎在校验全部绑定后，把开头连续的 Text 字段按 bind 路径整理成显示字符串映射，交给布局组件。其余字段和动作控件保留在 children 中，布局应在可编辑时完整展示 children。无写入来源或没有已授权动作时 readOnly 为真。布局属于受信任代码，不接受模型或 JSON 注入，未提供时沿用默认顺序渲染。

OpenUI 模块 `src/openui.tsx` 导出 `openuiAdapter: RendererAdapter`（`id:'openui',version:'1.0',component:ComponentType<ViewProps>`）和 `registerOpenUI(api)` 返回的 `Fence` 和 `dispose` 接入模型围栏。模型围栏不注入业务动作、工具或数据：用只读的内部注册（`presentationOnly:true`，仅允许 native 且无动作），使用正文来源键与围栏序号区分实例，不依赖原版 fence 插槽。引擎总入口加载 DSH 原生异步分块并调用 registerOpenUI；解析使用本地安全的 OpenUI Lang 字面量子集，不声称完整协议兼容；无工具运行时或遥测依赖。安装使用 `npm ci --ignore-scripts`。

## 实例与展示

引擎持有实例而非组件。上下文+包/视图+source.id 唯一；同次工具或附件切换位置时保留 state/draft/pending。切回原版会关闭展开视图、取消待确认操作，未失效的草稿可在返回时恢复。正文仍在、来源失效或匹配冲突导致最后一个挂载点消失时，撤销该业务实例和旧确认；同次布局切换中重新挂载不视作来源删除。切换会话、账号失权和释放也会清理实例或授权。三位置共用同一实例，统一确认 UI；侧栏单卡，全屏返回上一步。上下文、来源、快照版本或草稿改变作废确认。服务端权限为最终边界。若真实宿主无法验证来源，保持只读或回退到原内容。
