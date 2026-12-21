# Business UI 1.0 跨包契约

目标 DSH `0.2.2-rc.5`；隔离 Web 实测范围见[联合验收](acceptance.md)。三个独立包 `@local/business-ui`、`@local/business-ui-work-steps`、`@local/business-ui-tickets` 不相互导入运行时代码。接口详见 [`src/contract.ts`](../src/contract.ts)，业务包可以在开发时 import type；发布后不依赖引擎文件。React 使用宿主共享模块，运行时不依赖外部校验或模板库。

## 发现与生命周期

引擎注册 `shell.overlay` list entry（id `business-ui.engine.v1`），声明 root list 子插槽 `business-ui.registry.v1`。该 entry 的 component 函数带只读属性 `businessUI: EngineAPI`，通过宿主 `ctx.slots.entries('shell.overlay')` 的 `entry.component` 读取。rc.5 `SlotRegistry.entries` / `inject` 源码提供该发现机制，不需要等待 React 渲染。示意：

```ts
ctx.slots.inject('business-ui.registry.v1', () => {
  const entry = ctx.slots.entries('shell.overlay').find(e => e.options.id === 'business-ui.engine.v1');
  const api = (entry?.component as { businessUI?: EngineAPI })?.businessUI;
  if (api?.version !== '1.0') return () => {};
  const handle = api.registerView(definition);
  if (!handle) return () => {};
  // 在此注册自己的准确工具名、turnTail 等，取得清理函数 stop。
  const stop = installOwnSlots(handle);
  return () => { handle.dispose(); stop(); };
});
```

若重复/不兼容/配置非法，`registerView` 返回 null；不得安装业务工具视图。子插槽声明撤销、业务包停用均释放，handle 幂等。Host 工具注册独立。业务包从工具/附件 slot 校验来源后渲染 `handle.Card`，原生 fallback 由包提供。`handle.invalidate()` 清空该视图下所有实例的授权、状态和待核对键，适用于确认的账号切换或退出。仅收到失效通知、尚不能确认身份变化时，`handle.invalidate(true)` 立即清理详情和确认，但保留待核对键，重新查询后再比对登录代次。`handle.release(source)` 用于不再存在的来源；`dispose()` 永久作废 handle。不得在组件 render 内注册能力。

## 业务视图

`ViewDefinition` 包含 `packageId, viewId, contractVersion:'1.0', title, sourceKinds, renderer:{id,version:'1.0'}, validateSource(source):boolean`；`source` 为 `{kind,id,context,reference,writable?}`，context 为 `{sessionId,workspaceId?,agentId?,workbenchId?,accountId?,customerId?}`。`id` 必须稳定（工具 callId；附件 seq:index）；`reference` 仅放可信来源的最小 JSON 引用。`writable` 默认 false，必须由业务包确认归属后设 true；分叉/历史回放无法确认时不允许动作。context 缺少 host 可得字段时不要伪造。业务账号改变必须 invalidate；引擎另监视活动 session。

`load({source,signal,state}) -> Snapshot`，`validateSnapshot(snapshot):boolean`。Snapshot 为 `{data, identity?:{accountId,customerId}, target?:string, version?:string|number, allowedActions?:string[], expiresAt?:number}`；带动作必须有 identity,target,version,expiresAt（最多60s）；无业务写权限的附件可省略。load 失败抛异常（引擎仅展示通用错误）。初次交互型业务登录可设 `autoLoad:false`，由包外部可信登录界面控制账号，Card 内按钮刷新/查询。`Card` props `{source, fallback?:ReactNode}`。原生组件由 `component: ComponentType<ViewProps>` 提供（可 React.lazy）；声明 renderer 使用 `configuration`。原生和声明式使用一样的 ViewProps、数据加载与动作接口。

`ViewProps` 包含 `source, snapshot, draft, state, status, message, setField(name,value), setState(patch), refresh(), requestAction(id), configuration?`；snapshot 未加载时引擎展示初始/刷新入口，自带加载按钮的原生组件可用 `ownLoadControl:true` 关闭通用加载入口。组件不要把必须持久的状态存在自身，筛选页码等用 state、setState；Host 查询使用 refresh（读取最新 state）。组件不能直接提交动作。动作 `actions` 字典每项 `fields:string[]`, `validate(fields,snapshot):boolean`, `describe(confirmation,snapshot): {title, lines:string[]}`, `submit(confirmation,signal):Promise<ActionResult>`, 可选 `recover(confirmationRef,signal):Promise<ActionResult>`。确认快照不可变 `{source,identity,target,version,actionId,fields,idempotencyKey}`；恢复引用 `{sourceId,identity,target,actionId,idempotencyKey}` 由当前已授权快照与会话存储中的身份、动作 ID、幂等键组合，不存目标详情、草稿或凭据；引擎不会自动重发写请求。业务 identity 可另外提供非凭据的 `sessionId`，用于绑定业务登录代次。结果 `{status:'success'|'rejected'|'conflict'|'unknown'|'unauthorized',message?:string}`；success/conflict/rejected 重新 load，unknown 只能核对；unauthorized 清除。最终 submit 由业务服务复核身份、版本、动作和参数；recover 也必须校验身份和目标。引擎不透传业务异常或结果消息。

## 渲染器与低代码

内置 `native` v1.0：component；`openui` v1.0：configuration。`configuration` 格式为 `{schemaVersion:'1.0', view:string, renderer:'openui',source:string,fields:[{component:'Text', bind:string,label?:string}|{component:'Select',field:string,options:string,required?:boolean,label?:string}|{component:'Textarea'|'Input',field:string,required?:boolean,label?:string}], actions:[{action:string,label:string}]}`。view=definition.viewId，source 是 definition.sourceKinds 中一项；`readablePaths:string[]` 精确允许的点分隔数据路径，输入 field 只能属于动作.fields；options 为 `{value:string,label:string}[]`。配置无表达式、脚本、动态地址或模块。引擎注册先校验字段、组件、路径、动作和版本，渲染器只消费合法配置；配置 required 可加强校验但不能代替动作校验。

OpenUI 模块 `src/openui.tsx` 导出 `openuiAdapter: RendererAdapter`（`id:'openui',version:'1.0',component:ComponentType<ViewProps>`）和 `registerOpenUI(ctx, api: EngineAPI): () => void` 接入模型围栏。模型围栏不注入业务动作、工具或数据：用只读的内部注册（`presentationOnly:true`，仅允许 native 且无动作），使用挂载期生成 id；rc.5 fence owner 无稳定 id，卸载立刻清理，不承诺重挂载恢复。引擎总入口加载 DSH 原生异步分块并调用 registerOpenUI；解析使用本地安全的 OpenUI Lang 字面量子集，不声称完整协议兼容；无工具运行时或遥测依赖。安装使用 `npm ci --ignore-scripts`。

## 实例与展示

引擎持有实例而非组件。上下文+包/视图+source.id 唯一；同次工具或附件的重新挂载恢复 state/draft/pending，组件卸载不释放实例；切换会话、账号失权和释放除外。三位置共用同一实例，统一确认 UI；侧栏单卡，全屏返回上一步。上下文、来源、快照版本或草稿改变作废确认。服务端权限为最终边界。若真实宿主无法验证来源，保守只读/原内容回退，不声称通过 M0。
