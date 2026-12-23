# Business UI 联合验收

验收目标是在不修改 DSH、不改引擎安装包的情况下，从工序核对扩展到真实工单转派。测试只在本机回环地址使用合成数据；不要对已登录的生产工作台运行。以下命令从仓库中的 `business-ui` 目录执行，不能仅靠已发布的插件包运行。

## 环境与运行

- Node.js 24、npm、Bun、支持 `req -addext` 的 OpenSSL、tar、Google Chrome，以及本地可解析的 `playwright-core`。引擎的开发依赖已包含 `playwright-core`，也可通过 `PLAYWRIGHT_CORE` 指向其他已安装模块的绝对目录；`CHROME_CHANNEL` 默认 `chrome`。
- `MOTHERSHIP_DIR` 默认是当前仓库的同级 `mothership` 目录。需要已安装依赖的 Mothership 源码，含 `packages/plugins`、`packages/dsh-integration` 和 `packages/local-workbench-launcher/node_modules/.bin/dsh`。验收使用的 DSH 与镜像清单均为 `0.2.2-rc.5`。
- 联合验收使用回环端口 `18632` 和 `18634`，两个变体需依次运行。`npm run dev` 使用独立的 `18622` 和 `18624`。脚本不会连接已运行的工作台，也不改系统 DNS、证书信任或现有 DSH 配置。

```sh
npm ci --ignore-scripts
npm run typecheck
npm run build
npm test
npm --prefix ../business-ui-work-steps ci --ignore-scripts
npm --prefix ../business-ui-work-steps run build
npm --prefix ../business-ui-work-steps test
npm --prefix ../business-ui-tickets ci --legacy-peer-deps --ignore-scripts
npm --prefix ../business-ui-tickets run build
npm --prefix ../business-ui-tickets test
npm --prefix ../business-ui-tickets/example-service test
node test/acceptance/run.mjs
BUI_NARROW=1 TICKETS_RENDERER=native node test/acceptance/run.mjs
```

## 通过条件

桌面按侧栏、全屏原路往返；下述侧栏流程在小触屏改为「查看详情」直接进全屏、「返回」回原卡。独立控件页另测 375px 鼠标与触屏差异、底部面板取消、嵌套焦点、表单横屏保留输入、宽平板锚定选择，以及 479/480px 记录列表与表格切换后排序不变。

启动业务流程前，测试脚本在独立浏览器页用合成数据检查 `controls`：Dialog 内打开 Popover，Esc 只关闭浮层并恢复焦点；Select 选择与清除项同名的业务值、切换并清空，关闭后没有残留浮层。在 DSH 全屏中还会用 Enter 打开班次选择，验证列表位于活动 dialog 内，Esc 返回触发器。设置 `BUI_SHOTS` 为已存在的本地输出目录可保存 `select.png` 等截图，勿提交。

基础卡片验收还会检查普通 Markdown 表头排序、上传图片解码与缩放、信息字段、历史横条图语法和折线图选点。`demo-dashboard` 使用固定数据，晚班加异常只剩焊接 12 件；侧栏和全屏保留选择，切换到早班后应清空结果而不是保留旧图。工序卡内嵌由 5 行展开到 50 行，在侧栏选中预览范围外的行再返回，预览应定位到所选行。

1. 为实际 DSH Web 启动临时 HOME、profile 和工作区。为 `workbench.bui.test` 和 `tickets.bui.test` 创建临时证书，只有本次 Chromium 实例把这两个同站不同主机名解析到回环地址、接受测试证书。示例服务用临时 SQLite 和随机测试账号。模型响应由本地 Messages 夹具提供；工具注册、调用、权限、会话保存、插件和 UI 均由 DSH 运行，不连接模型供应商。
2. 在无插件工作台创建普通会话，再单独加载引擎，检查历史 Markdown、用户及助手图标复制、多段回复单卡展示、原版恢复、草稿、流式停止和刷新。回答宿主提问，拒绝测试写入并检查无文件落盘；中断本地模型响应后通过「继续生成」恢复；上传图片和文本附件。随后为工序与引擎生成 `.tgz`，用目标 Mothership `inspectPluginArchive` 检查后展开到临时 profile，按工序包、引擎顺序启动。验证同一回复的两个相同流式围栏互不影响，内嵌直接进入全屏再返回。确认模型通过技能目录发现 `openui-views` 并调用真实 `skill` 工具，系统提示不含组件说明。实际 `present` 两份 600 行工作簿，只对第一张筛选 86 项异常，检查请求期间焦点和节点连续性，再翻页、选行；经过侧栏、全屏、退出、收起后仍保留选择。
3. 保留冻结引擎的 SHA-256，在副本中把工单包编译为固定的测试 HTTPS Origin。检查其归档，按引擎、工序包、工单包顺序重启同一 profile。单文件使用整轮布局；多工具通用回复默认折叠「处理过程」，展开后显示两步的工具名和状态，不显示参数或原始返回值。工单专属布局内不重复展示处理过程和 `ticket_reference`。在未登录和首次 401 时确认不显示错误和退出按钮；模拟断网后重试，跨客户登录检查无权提示，再从登录链接进入服务，登录并主动查询。切回原版并返回后检查选人草稿。在内嵌选人、侧栏填原因、全屏核对。修改草稿使旧确认失效，取消不写入；重新确认后必须显示周明远（Bob），版本为 2，审计只有一条。
4. 再次转派时，浏览器在收到服务响应头后主动断开。刷新并重新授权，使用原键核对回执；版本必须为 3。让当前处理人和候选人同名，选择与确认时均须能按账号区分；取消后整个流程仅两次转派 POST。退出后清除详情并显示普通登录入口；只读账号无可用转派按钮；在临时数据库禁用账号，触发联网恢复并检查详情清理与重新登录入口。此处 `ERR_CONNECTION_RESET` 和失权 `401` 为预期注入，不能仅凭控制台报错判断测试失败。
5. 不启用引擎重新启动 DSH，历史工具记录仍在，不再出现增强视图，聊天 DOM 不含受保护的标题、原因或测试密码。重新启用引擎，切回原版从首轮分支，再返回 Business UI，子会话只保留该轮。
6. 桌面额外检查正文可选中但不弹引用菜单，并验证剪贴板；构造 27 轮历史，刷新、加载更早、核对消息顺序。滚轮停在中间时往返切换原版，检查阅读位置偏差小于 10 像素；继续生成时上滚不被抢回底部。右侧打开仅有 OpenUI 回答的子智能体会话，检查两个视口一起切回原版并恢复，且子会话仍能阅读本地内容。脚本以 `PASS: isolated Business UI acceptance` 结束，退出时关闭测试进程并清理临时目录。

## 验证边界

本地验收覆盖上述桌面默认声明式视图及 390 × 844 深色触屏仿真的原生 React 变体。独立包的单元测试补充验证冲突、跨客户、服务重启、原键去重、损坏/超限文件、来源拒绝与注册释放等故障路径。

本地 profile 装载不等于托管控制台在线上传和热升级；窄屏仿真不是物理手机。发布前仍需在目标部署验证实际登录域、代理与 Cookie 范围、热停用/升级、长期历史窗口回收、原文件系统应用打开、主题和设备性能。模型围栏不承诺跨刷新找回输入。客户环境不应复用本脚本的临时证书、测试域名或测试数据库。
