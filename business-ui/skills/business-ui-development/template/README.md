# 班次日报交付卡

为实际交付的 `shift-report.csv` 增加只读卡片，示范独立业务包如何接入 Business UI。

- 包名：`@local/shift-report`
- 版本：`0.1.0`

## 功能

「日报交付」标题、原文件入口、班次日报卡和助手正文与处理过程共用引擎的一张回复卡。`layout` 只排列内部内容，不另画整轮边框。可展开本次交付的事件序号和文件索引。再次交付同名文件时使用独立状态。

## 安装与使用

目标 DSH Web `0.2.2-rc.5`。将本目录单独打包，在同一工作台启用本包及 `@local/business-ui`（注册 API 2.0、控件 1.0）。用 `present` 交付一个名为 `shift-report.csv` 的文件，点击「查看坐标」。只提及名称不会生成卡片。

## 配置

无插件专属用户配置。默认 `client.js` 中的 `const updateFeed = null;` 表示不检查更新。未启用更新或引擎未提供 `api.supportsModuleUpdates` 时，注册随包视图。

### 开发者可选：启用公开更新源

在工作区副本中将 `null` 换成包含以下字段的对象，随外壳首次打包安装。使用支持模块更新的 `@local/business-ui`（从 `0.2.8` 起）。

| 字段 | 填写内容 |
| --- | --- |
| `manifest` | 固定的 HTTPS 清单地址，例如 `https://reports.example.org/stable/manifest.json`。 |
| `publicKey` | 下方 `keygen` 输出的 Ed25519 原始 32 字节公钥的标准 Base64 字符串。不要从清单或消息取公钥。 |
| `intervalMs` | 可选的后台检查间隔，单位毫秒，例如 `1800000`。 |

模板将 `shift-report`、`stable`、外壳 `0.1.0` 和能力 `summary` 固定在本地。远程资源 `{"parts":["summary","details"]}` 让新卡片先显示「班次日报摘要」，再展示原有文件名和坐标操作。两个组件都随包提供，不从网络加载 React 代码。

## 权限与限制

只展示公开交付元数据。不解析文件、不写入业务数据。文件名仅用于选择展示方式，不授予读取权限。默认不联网；启用更新后引擎在浏览器后台取清单和声明式资源。变更信任源、公钥、组件代码、Host 工具、权限或认证逻辑须正式升级外壳；引擎升级也走正常安装流程。

本示例仅适合公开资源：`scope()` 用 `location.origin`、包名加版本和固定的 `public` 租户及账号；公开示例的作用域固定，不发送身份变化通知。私有业务必须改用可信工作台、安装实例、租户和账号标识；无权时返回 `null`，切换身份、退出或撤权时立即调用订阅回调，释放时解除监听。资源服务仍须逐次鉴权，不能把缓存当作授权。

## 开发与测试

无依赖安装和编译步骤。修改工作区副本的 `client.js`，改名时同步更新清单、补丁、Host 短名、客户端模块和注册标识。运行 `node --check client.js`。无独立自动化测试：手动核对其他文件不匹配、原件可打开、展开坐标后切换侧栏和全屏再返回不丢选择、停用后恢复通用文件卡。

启用更新时，先展开一张旧卡的坐标，再发布新版。工作台后台校验通过后，不刷新页面再次交付同名文件，检查新卡出现摘要、旧卡仍展开。只有宿主实际观察到的新交付才可标为新来源；原样转交 `input.fresh` 到 `handle.Card`，不要从文件名、挂载时间或历史消息推断。断网、验签失败或版本不兼容时应保留可用版本；历史版本无法可信恢复时保留原文件和只读提示。

## 分发

在本目录运行 `npm pack --dry-run` 和 `npm pack`。只分发清单、补丁、两个 JS 入口和说明，不包含引擎、业务文件或凭据。

### 单独发布展示配置

使用 Node.js 24 从 **Business UI 引擎的工作区副本根目录** 执行，不在安装目录或模板目录操作。在仓库外准备 `$HOME/bui-release/app.json`，内容为 `{"parts":["summary","details"]}`。首次生成私钥并将输出的公钥写入外壳；后续发布复用受保护的私钥。

```sh
node scripts/publish-module.mjs keygen --key "$HOME/.config/bui-release/shift-report.pem"
node scripts/publish-module.mjs publish --out "$HOME/bui-release/public" --key "$HOME/.config/bui-release/shift-report.pem" --app shift-report --channel stable --shell 0.1.0 --version 1.2.0 --revision 42 --input "$HOME/bui-release/app.json" --capabilities summary
```

只托管 `$HOME/bui-release/public` 的内容，先上传不可变的 `releases/1.2.0/app.json`，再发布 `manifest.json`。私钥不得提交、上传或打包。外壳版本保持 `0.1.0`，模块内容变化时另取 `x.y.z` 版本，每次发布都提高 `revision`。清单签名和资源摘要通过校验后，新来源才使用新版本，不重装插件。

用 `--rollout 20` 灰度到 20%，`--rollout 0` 暂停。调整比例或回滚时保留输出目录，省略 `--input`，指定已发布的目标版本和更高的 `--revision`，重新声明该版本所需能力及仍需禁用的版本（如 `--disabled 1.3.0`）。不要覆盖同版本资源或重放旧清单。

## 更多文档

参阅安装的 Business UI 引擎中的 `docs/integration.md`、`docs/contract.md` 和 `docs/business-module-updates.zh.md`。
