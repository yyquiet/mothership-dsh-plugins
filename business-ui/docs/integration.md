# 业务包接入指南

Business UI 不提供业务 Host、登录 SDK 或通用服务调用。业务包独立编译、安装、升级；引擎提供正文布局、浏览器端视图和受控操作协调器。本指南与 [2.0 契约](contract.md) 配合使用。

在写视图前先对照[基础卡片原型](ui-prototype.html)，按[视觉规范与验收](design-system.md)和[组件目录](components.md)选择复用入口。下文的最小示例只演示 API，不是样式模板。可自定义主题、重复标题和卡片层级；基础控件用 `controls`，动作确认仍由引擎负责。

## 1. 独立建包

建立独立 DSH bundle：`package.json` 声明已验证的 `engines.dsh`、Host 与 client exports，以及 `cordis.patch.yml`。客户端根据实际用到的宿主能力声明 `dsh.client.inject`；**不要声明另一个安装包为客户端模块外部依赖，也不要 require Business UI**。在开发目录 import type `business-ui/src/contract.ts` 中的接口，或者复制该类型声明；编译时不会产生跨包运行时引用。

使用 esbuild classic CJS bundle，外部 `react`、`react/jsx-runtime` 和实际用到的宿主模块由 DSH 加载器提供；使用 DSH native `window.__ModuleLoader__.load({ id, factory(require) {...} })` 包装，重型模块可以独立 `client.<name>.js`，用字面量 `require.async('./client.<name>.js')` 加载。发布前运行构建、自动测试和 `npm pack --dry-run`，检查宿主归档扫描通过。开发依赖不应进入 bundle 的 `dependencies` 或包内 `node_modules`。

工作台已启用对应版本后，按[已登录工作台热加载指南](dev-linked.md)使用 `dev:linked -- --package` 加入业务包；联调范围只包括浏览器端，Host 与工具变更仍须重新部署。

## 2. 注册最小业务视图

如下是一个只读原生视图的最小注册对象（其数据仅用于测试）：

```tsx
import type { ViewDefinition } from '../business-ui/src/contract';
import React from 'react';

const definition: ViewDefinition = {
  packageId: '@local/example', viewId: 'detail', contractVersion: '1.0',
  title: '示例卡片', sourceKinds: ['example.ref'],
  renderer: { id: 'native', version: '1.0' },
  validateSource: source => source.kind === 'example.ref' && !!source.id,
  load: async ({ source, signal, state }) => {
    // 这里替换成业务包自己的固定数据查询；以服务端授权为准。
    return { data: { text: 'Hello' } };
  },
  validateSnapshot: snapshot => typeof snapshot.data.text === 'string',
  component: ({ controls, snapshot, state, setState }) => controls ? <div>
    <p>{String(snapshot?.data.text ?? '')}</p>
    <controls.Button type="button" onClick={() => setState({ page: Number(state.page ?? 1) + 1 })}>下一页</controls.Button>
  </div> : null,
};
```

插槽发现与释放：

```ts
ctx.slots.inject('business-ui.registry.v2', () => {
  const entry = ctx.slots.entries('shell.overlay').find(e => e.options.id === 'business-ui.engine.v2');
  const api = entry?.component?.businessUI;
  if (api?.version !== '2.0' || api.controls?.version !== '1.0') return () => {};
  const handle = api.registerView(definition);
  if (!handle) return () => {};
  const off = api.registerContent({
    id: '@local/example', kind: 'tool', toolName: 'example_lookup',
    match: input => readVerifiedReference(input) !== null,
    component: makeDetailComponent(handle), layout: DetailReply,
  });
  if (!off) { handle.dispose(); return () => {}; }
  return () => { off(); handle.dispose(); };
});
```

业务包实现 `readVerifiedReference` 校验来源，`DetailReply` 接收并展示完整 `children`。在 `makeDetailComponent` 返回的组件中使用 `handle.Card`：

```tsx
<handle.Card source={{
  kind: 'example.ref', id: verifiedEventId,
  context: { sessionId: trustedSessionId },
  reference: { id: verifiedReference },
  writable: false,
}} fallback={<span>可公开的原内容</span>} />
```

正文贡献的输入由宿主会话提供 sessionId。还应从已验证的宿主/业务身份上下文获取适用的工作区、Agent、客户与账号等信息，不用模型文本推断。工序类业务引用 `seq:index`，Host 再核对事件归属和文件权限；工具视图用精确工具名与 callId，校验配对调用头和结果。注册工具视图之前确认引擎已兼容；准备/失败/无效结果自行展示公开 fallback，停用移除注册让宿主原工具记录恢复。

`state` 是视图局部业务状态（例如页码、筛选）；`setState` 同步更新，紧接着 `refresh()` 查询会读取新状态。`draft` 仅保存注册动作允许的字段。不要将必须跨位置保留的值放在 React component state；组件有可能重挂载。组件可以 React.lazy 加载，加载或渲染失败保留原内容。模型生成本地展示只使用白名单 `presentationOnly` 视图，无动作或凭据。

## 3. 增加受控动作

对于业务服务写操作，首先设定 `autoLoad:false`，由当前用户点击查询建立新授权；业务包确定当前会话来源可发起请求后，才设 `source.writable:true`。服务返回 `identity:{accountId,customerId,sessionId?}`、`target`、`version`、`allowedActions`、`expiresAt`，以及严格校验的数据。`sessionId` 在 identity 中指服务登录代次（非凭据）；source.context.sessionId 指 DSH 会话。未登录、失权、权限校验失败或候选人非法不得开放写操作。

动作包含可编辑字段白名单、参数校验、确认说明、提交与可选结果核对。确认说明从冻结的 `confirmation` 和当前验证过的 `snapshot` 计算，列出原值、拟变更值及原因。`submit` 只接收冻结确认内容与 abort signal，业务服务解析实际会话身份并在同一事务校验与更新；不要从动态 React state 重新读取操作字段。服务器以业务账号、客户、幂等键、请求内容判定重复操作。引擎只把公开的状态标签显示给用户，不透传服务器错误文本。

```ts
const actions = {
  'example.update': {
    fields: ['description'],
    validate: (fields, snapshot) => typeof fields.description === 'string' && !!fields.description.trim(),
    describe: (confirmation, snapshot) => ({
      title: '确认更新',
      lines: [String(snapshot.data.description), String(confirmation.fields.description)],
    }),
    submit: (confirmation, signal) => fixedBusinessService.update(confirmation, signal),
    recover: (reference, signal) => fixedBusinessService.lookupReceipt(reference, signal),
  },
};
```

以上 `fixedBusinessService` 为业务包应实现的固定、逐次鉴权的 API 适配，不是引擎提供的网络对象。确认写请求尚未发出时返回 `rejected`；写请求发出后得到超时、断网或未知回执时返回 `unknown`；不得自动重试写请求。引擎存原键；用户重新查询后点击「核对原操作结果」，recover 必须比对客户、账号、目标和服务登录代次，不匹配返回 unauthorized。确认服务账号变化或退出时调用 `handle.invalidate()`；跨标签页失效通知等尚未确认身份变化的情况调用 `handle.invalidate(true)` 保留待核对键，同时业务包清理自身会话凭据、取消请求。引擎自动对前台有到期时间的快照再验证，到期不继续展示。

## 4. 用配置替换 React 视图

将 `renderer` 改为 `{id:'openui',version:'1.0'}`、移除 `component`，声明允许读取的路径及配置：

```json
{
  "schemaVersion": "1.0",
  "view": "detail",
  "renderer": "openui",
  "source": "example.ref",
  "fields": [
    { "component": "Text", "bind": "description", "label": "当前说明" },
    { "component": "Textarea", "field": "description", "label": "新说明", "required": true }
  ],
  "actions": [{ "action": "example.update", "label": "更新" }]
}
```

上述 view/source 与 definition 一一对应，`readablePaths` 包含 `description`，`actions` 使用前节同一动作对象。`Select` 的 options 路径指向已验证快照的 `{value,label}[]`。即使没有 required 配置，动作的业务校验仍必须通过；不允许配置任意地址、代码、未知组件或动作。不需要变更后端即可替换视图，但不迁移正在进行的旧确认或草稿，应先释放旧 handle 再重新注册。

## 5. 验证清单

- 两种安装顺序、引擎/业务包分别停用、再次启用和未知契约版本；普通工具和附件原内容不受影响。
- 两个来源独立、同一来源重挂载、位置切换、侧栏换卡、窄屏和按原路径返回；确认不串卡，筛选、页码、草稿保持。
- 缺少调用头、历史或分叉、身份切换、撤权、过期、延迟返回；无效授权没有写能力。
- 冻结确认后改草稿或刷新版本、取消、重复点击、服务拒绝、断网、刷新页面、按原键查回执；服务验证审计归属、版本和幂等性。
- 对业务包执行自身测试，对工作台做隔离安装与真实浏览器验收，核对会话记录无业务详情及凭据。此清单不代表这些场景已在真实宿主通过。
