# Business UI 业务模块无感更新与签名发布

[Issue #19](https://github.com/yyquiet/mothership-dsh-plugins/issues/19) · 从 `@local/business-ui@0.2.8` 起，**每个业务插件独立安装一次，后续单独发布展示配置**。发布方更新一份签名清单，在线工作台自动检查。用户不必打开插件中心、重登、刷新页面或向 Agent 发指令。工作台关闭时不检查。

例如，工单查询已经支持优先级筛选。业务方新增一组本地筛选组件的展示配置后，下一次查询可以使用它，正在填写的转派表单仍按原流程提交。若需求变成新增「批量关单」工具，仍须正式升级业务包。

## 1. 安装与更新边界

| 交付物 | 可以做什么 | 发布方式 |
| --- | --- | --- |
| Business UI 引擎 | 统一检查、验签、缓存、选版、渲染与确认 | 通过宿主正式升级 |
| 独立业务包（外壳） | 自带基础视图，固定来源、能力、工具、身份接入、业务回调和验签公钥 | 首次安装，改代码或信任边界时正式升级 |
| 声明式业务模块 | 选择和排列已安装组件，或调整受限表单、展示字段和已注册操作入口 | 发布签名清单和不可变 JSON，自动更新 |
| 业务服务 | 逐次鉴权，核实对象、字段、业务版本和幂等键 | 按服务端流程部署；兼容旧模块或明确拒绝过期操作 |

现有业务包不声明 `updates` 就不检查更新。首次接入须正式安装具备此能力的引擎和外壳。宿主继续负责授权、启停和卸载，安装版本始终是外壳版本。更新器不改写受管文件、不自动安装依赖，也不需要 Mothership API。[开发热加载](dev-linked.md)不是生产分发通道。

## 2. 用日报模板发布一次

1. 按[业务包接入指南](integration.md)将[模板](../skills/business-ui-development/template/README.md)复制到独立工作区。以下命令用 Node.js 24 从引擎的开发副本运行，使用仓库外独立的发布目录与密钥目录。发布工具使用本机 SQLite 文件锁，多机流水线须按渠道串行发布。仅分发清单和资源，不复制发布目录下的隐藏文件。不要在安装目录操作。
2. 生成一次发布密钥。将输出的**公钥**及清单地址填入业务外壳的 `client.js`，替换 `const updateFeed = null;`。将外壳打包并安装。私钥只留在发布端，不放入项目、静态目录、安装包或会话。

```sh
mkdir -p "$HOME/bui-release"
node scripts/publish-module.mjs keygen --key "$HOME/.config/bui-release/shift-report.pem"
```

```js
const updateFeed = {
  manifest: 'https://reports.example.org/stable/manifest.json',
  publicKey: '填入 keygen 输出的原始公钥 Base64'
};
```

3. 在 `$HOME/bui-release/app.json` 写入以下内容。模板已提供 `summary` 和 `details` 两个本地组件，未安装的名字不会加载。

```json
{"parts":["summary","details"]}
```

4. 用同一把私钥签名。一次发布只更新本机输出目录；将 `$HOME/bui-release/public/` 中的 `releases/1.2.0/app.json` 先上传至 HTTPS 服务的 `stable/` 下对应路径，最后更新 `stable/manifest.json`。若直接托管输出目录，发布工具会在写入资源后原子替换清单。每个应用和渠道使用独立目录，保留已有版本。

```sh
node scripts/publish-module.mjs publish --out "$HOME/bui-release/public" --key "$HOME/.config/bui-release/shift-report.pem" \
  --app shift-report --channel stable --shell 0.1.0 --capabilities summary \
  --version 1.2.0 --revision 42 --input "$HOME/bui-release/app.json"
```

5. 启用更新的工作台检查通过后，再交付 `shift-report.csv`。新卡显示「班次日报摘要」，旧卡保留原状。未启用更新时原模板仍可离线展示交付坐标。测试不要使用生产渠道。

清单和资源均由工作台浏览器读取。部署前确认 HTTPS 证书、宿主 CSP 和 CORS 放行指定工作台来源，不要让认证中间件重定向到登录页。默认不携带 Cookie、凭据或 Referer。私有资源由本地外壳提供 `fetch(url, init)`，仅向已核准目标附加必要授权，保留取消信号、禁止重定向，返回原生 `Response`。无权访问返回 HTTP 401/403。不要把访问令牌放进 URL。

## 3. 业务包接入契约

使用 `api.supportsModuleUpdates` 判断能力。向 `api.registerView` 传入 `updates`，**在同一个注册中**维护随包视图和可选的远程展示配置。不要为每个版本重新注册或注销视图。完整类型见 [ModuleUpdates](../src/contract.ts)，可运行示例见[模板客户端](../skills/business-ui-development/template/client.js)。

| `updates` 字段 | 本地外壳负责的约束 |
| --- | --- |
| `appId`、`channel`、`shell` | 应用、渠道及外壳精确版本（`x.y.z`），不跟随远程变更。每个独立更新视图使用独立发布源。 |
| `manifest`、`publicKey` | 固定 HTTPS 清单地址和 Ed25519 原始 32 字节公钥的标准 Base64。地址使用简单 ASCII 路径，不含账号、查询或片段。更换信任根需正式升级。 |
| `capabilities` | 本地已支持的能力名列表；清单所需能力必须是其子集。 |
| `scope()`、`subscribe(listener)` | 由外壳提供当前工作台、安装实例、租户和账号的非秘密稳定标识 `workbench/installation/tenant/account`。失权返回 `null`；身份变化、撤权和退出时同步通知，并返回解除监听函数。公开模板不能直接用于私有资源。 |
| `parts` | `native` 视图提供的本地组件表。每个组件接收原有 `ViewProps`；由本地代码负责数据和交互，远程只决定使用哪些组件及顺序。 |
| `intervalMs`、`fetch` | 可选。默认 30 分钟错峰检查，允许 1 秒至 24 小时；短周期只用于测试。默认使用浏览器 Fetch。 |

在正文贡献中把 `input.fresh` 原样转交 `handle.Card` 的 `fresh` 属性，用会话 ID 和文件 `seq:index` 或工具 `callId` 作为稳定来源。只有浏览器在当前会话收到的新增交付或工具结果可以首次绑定版本。挂载、历史分页和重放都不是新交付。不要自行设置 `fresh: true`，也不要把它写进 `source` 或当作授权。

**两种展示配置**：

- `native`：资源只含 `parts`，按顺序列出 1–32 个不重复的本地组件名。基础 `component` 保留在安装包内。组合中的动作仍走原视图的 `requestAction` 和本地确认。
- `openui`：资源是完整的[可信配置](openui.md)，不是模型围栏。沿用本地注册的 `view`、来源、读取路径、动作和字段白名单。不能降低本地必填约束或把已限定选项改成自由输入；业务规则始终由本地动作和服务端复核。

不接受远程脚本、React 包、任意地址或请求回调。自定义代码只随正式安装包发布。[隔离验收](acceptance.md)单独研究受限通信与执行边界，不构成生产接口或开放远程代码的依据。

## 4. 签名清单与发布控制

外层 JSON 是 `{payload, signature}`。`payload` 是签名时的原始 JSON 字符串，按 UTF-8 原字节验签；`signature` 是标准 Base64 的 Ed25519 签名。不要重新序列化载荷。以下仅展示解码后的结构，不是可上传的签名文件。

```json
{
  "appId": "shift-report",
  "channel": "stable",
  "revision": 42,
  "version": "1.2.0",
  "requires": {"shell":"0.1.0","contract":"2.0","capabilities":["summary"]},
  "resource": {
    "kind": "declarative",
    "path": "releases/1.2.0/app.json",
    "sha256": "6bcdadf683f41f1215036db732e4f11555f374fc2ae75a18f84a8b9317cdce16"
  },
  "rollout": 100,
  "disabled": []
}
```

清单上限 16 KiB，资源上限 128 KiB。资源必须位于清单目录的 `releases/<version>/app.json`，按实际字节计算 SHA-256。签名验证发布者；摘要只验证资源一致性。`version` 指模块版本，`revision` 是递增的正整数发布序号。旧序号、同序号不同清单、已见过的同版本不同资源都不能激活。

| 目的 | 发布操作 |
| --- | --- |
| 灰度 | `--rollout 20`。按应用、渠道和工作台身份范围稳定分桶；未命中者保留现有版本。 |
| 暂停或放量 | 在同一输出目录省略 `--input`，指定已有目标版本并提高 `--revision`，设 `--rollout 0` 或 `--rollout 100`。暂停不撤销已激活的版本。 |
| 回滚 | 提高发布序号并指向已有稳定版本，省略 `--input`。新来源改用指定版本，绝不重放旧清单。 |
| 禁用问题版本 | `--disabled 1.1.0,1.1.1`。显式禁用优先于历史绑定和灰度；与普通回滚不同，已打开的对应视图也会失效。每次发布重新声明完整禁用列表和目标所需能力。 |

## 5. 缓存、故障与诊断

启用时、网络恢复时和定时器到期时异步检查；同一注册合并并发检查，失败后退避。绑定新卡不等待网络下载。需要安全上下文、Web Crypto（Ed25519）、Web Locks 和可写的浏览器本地存储。更新日志按应用、视图、发布配置和身份范围隔离，跨标签页串行提交。每个范围保留最近 4 个模块资源、至多 1024 个来源关联和发布序号、摘要等元数据。活动实例持有自己的视图定义，不因缓存轮换而重挂。

| 场景 | 行为 |
| --- | --- |
| 编辑、确认、提交或核对中收到新版 | 旧实例不切换，内嵌、侧栏、全屏共用原绑定。写入结果未知只按原幂等键核对，不自动重试。 |
| 更新源断线、签名错误、资源截断、不兼容或写入失败 | 不激活候选。优先使用可验证的稳定版本；没有可用更新时新来源可用随包视图。离线可用的展示配置不等于离线拥有业务授权。 |
| 视图渲染抛错 | 隔离故障模块，新实例回到可用稳定版或随包视图。修复后用新的模块版本发布。业务请求失败不视为模块故障。 |
| 刷新或重开历史 | 按原版本与摘要恢复并重新查询业务数据。无可信绑定、资源被回收、跨设备或版本失效时保留原始内容和只读提示，不用新版解释旧动作。 |
| 身份切换、撤权、停用或卸载 | 终止对应加载，使旧回调和旧视图失效。重新授权后使用新查询；若有未决操作，先在原业务系统核对。 |

用 `handle.moduleStatus?.()` 读取外壳版本 `shell`、当前新卡默认模块 `version`（`null` 表示无远程默认版本）、已接受的清单 `revision` 和状态 `state`。不要记录访问凭据、草稿或业务数据。本地存储不是保密或防篡改设施；清除站点数据也会清除本地版本记录。发布资源应只含展示定义，禁止嵌入业务数据。私有部署必须由可信外壳提供有效权限范围并由服务端逐次鉴权。

复现步骤与测试边界见[引擎验收](acceptance.md)。
