# 业务包接入指南

Business UI 不提供业务 Host、登录 SDK 或通用服务调用。业务包独立编译、安装、升级；引擎提供正文布局、浏览器端视图和受控操作协调器。本指南与 [2.0 契约](contract.md) 配合使用。

| 目标 | 最少需要什么 |
| --- | --- |
| 排序、复制回复中的表格，展示图表或本地筛选 | 只装 `@local/business-ui`，看[基础卡片](../README.md#直接试用基础卡片)与[模型围栏](openui.md)。模型不能提交业务动作。 |
| 给已交付的文件加入口 | 引擎 + 自建业务包。第 2 节提供可直接打包的只读示例。 |
| 查询企业数据或提交操作 | 另接逐次鉴权的业务服务。先验证只读，再按第 3 节开放写入。 |

先对照[原型](ui-prototype.html)第 4、6 组，按[视觉规范](design-system.md)与[组件目录](components.md)复用 `FileCard`、`handle.Card` 和 `controls.Button`。业务包可以调整主题与布局，动作确认由引擎负责。

## 1. 独立建包

建立独立 DSH bundle：`package.json` 声明已验证的 `engines.dsh`、Host 与 client exports，以及 `cordis.patch.yml`。客户端根据实际用到的宿主能力声明 `dsh.client.inject`；**不要声明另一个安装包为客户端模块外部依赖，也不要 require Business UI**。在开发目录 import type `business-ui/src/contract.ts` 中的接口，或者复制该类型声明；编译时不会产生跨包运行时引用。

使用 TypeScript 或 JSX 时，可用 esbuild 构建 classic CJS bundle，外部 `react`、`react/jsx-runtime` 和实际用到的宿主模块由 DSH 加载器提供。用 `window.__ModuleLoader__.load({ id, factory(require) {...} })` 包装，重型模块可独立为 `client.<name>.js`，用字面量 `require.async('./client.<name>.js')` 加载。发布前执行包自己的构建和测试，运行 `npm pack --dry-run` 并检查宿主归档扫描结果。不要分发开发依赖和 `node_modules`。

有 `src/` 和 `scripts/build.mjs` 的业务包可按[热加载指南](dev-linked.md)用 `--package` 指向已安装的包。以终端「已同步」为准，标题栏只显示当前模式。仅更新客户端；Host、工具和新增分块须正式部署。下一节是直接打包的纯 JS 示例，不使用此命令。

## 2. 做一张可打包的日报交付卡

目标：在 DSH Web `0.2.2-rc.5` 上为真实交付的 `shift-report.csv` 保留「打开文件」，并显示可展开的交付坐标。示例只用公开的交付元数据，不读 CSV、不联网、不注册业务工具。仓库只提供引擎，下面的 `@local/shift-report` 是你在**独立空目录**中创建的包，不是另一个待下载的插件。

### 准备入口

包名、补丁中的 `name` 和客户端模块 `id` 必须一致。创建 `package.json`：

```json
{
  "name": "@local/shift-report",
  "version": "0.1.0",
  "description": "班次日报交付信息卡",
  "type": "module",
  "engines": { "dsh": "0.2.2-rc.5" },
  "exports": { ".": "./index.js", "./client": "./client.js" },
  "files": ["index.js", "client.js", "cordis.patch.yml", "README.md"],
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": {
      "platform": "web", "immediately": true,
      "inject": ["@deepseek-ai/dsh-client-ui-layout"]
    }
  }
}
```

`cordis.patch.yml`：

```yaml
- insert:
    - id: shift-report
      name: '@local/shift-report'
```

`index.js` 是宿主入口。本例没有服务端逻辑：

```js
export const name = 'shift-report';
export function apply() {}
```

另写 `README.md`，说明安装方式、匹配的文件名、只读边界和下文的手工验收步骤。本例直接使用宿主模块格式，无需另装 React、Radix 或构建工具。

### 注册视图并保留原件入口

将下列完整代码保存为 `client.js`。先检查注册 API `2.0` 和控件 `1.0`，再注册视图与正文贡献。`match` 只判断来源，缺少 `FileCard` 时保留普通文件；卸载时先撤销贡献，再释放视图。

```js
window.__ModuleLoader__.load({
  id: '@local/shift-report',
  factory(require) {
    const h = require('react').createElement;
    const pkg = '@local/shift-report';
    const filename = 'shift-report.csv';
    const coordinate = n => Number.isSafeInteger(n) && n >= 0;

    function sourceOf({ file, sessionId }) {
      const { seq, index, path } = file;
      return {
        kind: 'deliverable', id: `${seq}:${index}`,
        context: { sessionId }, writable: false,
        reference: { seq, index, name: path.split(/[\\/]/).pop() }
      };
    }
    function valid(s) {
      const r = s.reference;
      return s.kind === 'deliverable' && s.writable === false &&
        typeof s.context?.sessionId === 'string' && !!s.context.sessionId &&
        r?.name === filename && coordinate(r.seq) && coordinate(r.index) &&
        s.id === `${r.seq}:${r.index}`;
    }
    const view = {
      packageId: pkg, viewId: 'shift.delivery', contractVersion: '1.0',
      title: '班次日报', sourceKinds: ['deliverable'],
      renderer: { id: 'native', version: '1.0' },
      validateSource: valid, autoLoad: true,
      async load({ source }) {
        return { data: { name: source.reference.name } };
      },
      validateSnapshot: s => s.data?.name === filename,
      component({ source, snapshot, state, setState, controls }) {
        if (!snapshot || !controls) return null;
        return h('div', null, snapshot.data.name, ' ',
          h(controls.Button, {
            type: 'button', 'aria-expanded': !!state.expanded,
            onClick: () => setState({ expanded: !state.expanded })
          }, state.expanded ? '收起坐标' : '查看坐标'),
          state.expanded && h('p', null, `交付坐标：${source.id}`));
      }
    };

    function apply(ctx) {
      ctx.effect(() => ctx.slots.inject('business-ui.registry.v2', () => {
        const entry = ctx.slots.entries('shell.overlay')
          .find(e => e.options.id === 'business-ui.engine.v2');
        const api = entry?.component?.businessUI;
        if (api?.version !== '2.0' || api.controls?.version !== '1.0') return () => {};
        const handle = api.registerView(view);
        if (!handle) return () => {};
        let off;
        try {
          off = api.registerContent({
            id: pkg, kind: 'deliverable',
            match: p => !!p.FileCard && typeof p.file?.path === 'string' &&
              valid(sourceOf(p)),
            component(p) {
              const source = sourceOf(p);
              return h('div', null,
                h(p.FileCard, { path: p.file.path, openFile: p.openFile }),
                h(handle.Card, { source, key: source.id }));
            },
            layout: ({ children }) => h('section', null,
              h('h2', null, '日报交付'), children)
          });
        } finally {
          if (!off) handle.dispose();
        }
        return () => { try { off(); } finally { handle.dispose(); } };
      }));
    }
    return { name: 'shift-report', inject: ['slots'], apply };
  }
});
```

### 打包和验收

在日报包目录运行：

```sh
npm pack --dry-run
npm pack
```

检查归档中的清单、补丁、两个入口和说明。将引擎和日报包的 `.tgz` 分别上传到 Mothership 插件中心，分别发布、授权、上架，在同一试点工作台安装并启用。仓库合并不代表已发布；若需自己构建引擎，见 [开发与测试](../README.md#开发与测试)和[分发](../README.md#分发)。

| 操作 | 预期 |
| --- | --- |
| 让助手只提及 `shift-report.csv`，不调用工具 | 仍为普通文本。交付其他文件也不出现日报卡。 |
| 让助手创建 `shift-report.csv`，用 `present` 只交付这一个文件，前后各写一句说明 | 回复完成、来源唯一时出现「日报交付」，说明各一次，原文件可打开。 |
| 点「查看坐标」，桌面依次切换侧栏、全屏并返回；小触屏用「查看详情」后返回 | 同一实例仍显示 `seq:index`。再次交付同名文件，新卡片单独展开。 |
| 只停用日报包 | 通用文件入口仍在，业务标题和坐标消失。 |

### 换成自己的来源

- **交付物**：文件名只是候选条件。读文件前由业务 Host 用会话、事件 `seq` 和原始 `index` 回查交付记录，核验工作区、文件权限和版本。不能拿模型写出的路径当授权。
- **工具结果**：将贡献改为 `kind:'tool'`，指定精确 `toolName`。以 `callId` 标识调用，在同步、无副作用的 `match` 内核对配对调用头及成功结果中的公开引用。无效结果不接管，查看原工具记录时切回原版。
- **整轮回复**：多个贡献争用同一来源时都不接管；多份来源分别命中时使用通用布局。只有完整且唯一匹配才使用 `layout`。允许调整同轮 `children` 的视觉顺序，每块只展示一次，保留来源键、动作绑定和原始历史。

主会话与右侧子会话都使用输入自己的 `sessionId`，不能借用主会话身份。仅补充宿主或业务服务已验证的工作区、Agent、客户和账号。子会话只读，支持内嵌和全屏，不再打开侧栏；关闭子标签释放对应实例，切换主会话释放原主、子实例。`position` 只改变布局，不加入来源键。

`state` 保存筛选和页码；`setState` 后紧接 `refresh()` 会用新状态查询。`draft` 只保存动作允许的字段。组件可能重挂载，不要靠 React 局部状态跨位置保存选择。若需从全屏打开宿主预览，授权后把实际打开操作放入 `handoffToHost(open)`；成功返回 `true` 才收起当前展开视图，失败保留原位置。

## 3. 增加受控动作

只读来源（省略 `writable` 或设为 `false`）即使注册了动作，也能只返回 `{ data }`。此时不读取待核对键。受保护数据仍需鉴权；提供 `expiresAt` 或在授权变化时主动失效，无到期时间不会定时复核。写入快照的有效期最长 60 秒，`expiresAt` 用 Unix 毫秒时间戳。

对于业务服务写操作，首先设定 `autoLoad:false`，由当前用户点击查询建立新授权；业务包确定当前会话来源可发起请求后，才设 `source.writable:true`。服务返回 `identity:{accountId,customerId,sessionId?}`、`target`、`version`、`allowedActions`、`expiresAt`，以及严格校验的数据。`sessionId` 在 identity 中指服务登录代次（非凭据）；source.context.sessionId 指 DSH 会话。未登录、失权、权限校验失败或参数非法时不得开放写操作。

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

待核对键按来源和目标指纹隔离，不要用对象 B 的授权核对对象 A。`submit` 只有确认因失权未执行才返回 `unauthorized`，此时清除详情和原键；`recover` 无权读回执时也返回 `unauthorized`，但引擎保留原键，待同一身份与登录代次重新授权后核对。明确结果后的刷新失败会隐藏详情、保留结果提示，不应据此重发。

## 4. 用配置替换 React 视图

以下是另一个带 `description` 字段和 `example.update` 动作的业务视图（`viewId:'detail'`、`sourceKinds:['example.ref']`），不是日报包的配置。将 `renderer` 改为 `{id:'openui',version:'1.0'}`、移除 `component`，声明允许读取的路径及配置。标签一旦提供就不能是空白；可信代码可用 `fieldLayout` 重排开头的只读字段，保留后续表单和动作控件：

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
- 主、子会话分别修改选择，子卡全屏返回不串状态、没有写入口；关闭子标签不影响主卡。打开宿主预览失败时原卡仍可操作。
- 缺少调用头、历史或分叉、身份切换、撤权、过期、延迟返回；无效授权没有写能力。
- 冻结确认后改草稿或刷新版本、取消、重复点击、服务拒绝、断网、刷新页面、按原键查回执；服务验证审计归属、版本和幂等性。
- 对业务包执行自身测试，对工作台做隔离安装与真实浏览器验收，核对会话记录无业务详情及凭据。此清单不代表这些场景已在真实宿主通过。
