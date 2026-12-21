# Business UI 联合验收

验收目标是在不修改 DSH、不改引擎安装包的情况下，从工序核对扩展到真实工单转派。测试只在本机回环地址使用合成数据；不要对已登录的生产工作台运行。以下命令从仓库中的 `business-ui` 目录执行，不能仅靠已发布的插件包运行。

## 环境与运行

- Node.js 24、npm、Bun、支持 `req -addext` 的 OpenSSL、tar、Google Chrome，以及本地可解析的 `playwright-core`。可通过 `PLAYWRIGHT_CORE` 指向已安装模块的绝对目录；`CHROME_CHANNEL` 默认 `chrome`。
- `MOTHERSHIP_DIR` 默认是当前仓库的同级 `mothership` 目录。需要已安装依赖的 Mothership 源码，含 `packages/plugins`、`packages/dsh-integration` 和 `packages/local-workbench-launcher/node_modules/.bin/dsh`。验收使用的 DSH 与镜像清单均为 `0.2.2-rc.5`。
- 保持回环端口 `18622` 和 `18624` 可用；两个变体需依次运行。脚本不会连接已运行的工作台，也不改系统 DNS、证书信任或现有 DSH 配置。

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

1. 为实际 DSH Web 启动临时 HOME、profile 和工作区。为 `workbench.bui.test` 和 `tickets.bui.test` 创建临时证书，只有本次 Chromium 实例把这两个同站不同主机名解析到回环地址、接受测试证书。示例服务用临时 SQLite 和随机测试账号。模型响应由本地 Messages 夹具提供；工具注册、调用、权限、会话保存、插件和 UI 均由 DSH 运行，不连接模型供应商。
2. 先生成两个 `.tgz`，用目标 Mothership `inspectPluginArchive` 检查后展开到临时 profile，按工序包、引擎顺序启动。验证同一回复的两个相同流式围栏互不影响，内嵌直接进入全屏再返回。实际 `present` 两份 600 行工作簿，只对第一张筛选 86 项异常、翻页、选行；经过侧栏、全屏、退出、收起后仍保留选择。
3. 保留冻结引擎的 SHA-256，在副本中把工单包编译为固定的测试 HTTPS Origin。检查其归档，按引擎、工序包、工单包顺序重启同一 profile。真实浏览器登录、展开工具结果并主动查询。在内嵌选人、侧栏填原因、全屏核对。修改草稿使旧确认失效，取消不写入；重新确认后必须显示 Bob，版本为 2，审计只有一条。
4. 再次转派时，浏览器在收到服务响应头后主动断开。刷新并重新授权，使用原键核对回执；版本必须为 3，整个流程仅两次转派 POST。退出后清除详情；只读账号无可用转派按钮；在临时数据库禁用账号，触发联网恢复并检查失权清理。此处 `ERR_CONNECTION_RESET` 和失权 `401` 为预期注入，不能仅凭控制台报错判断测试失败。
5. 不启用引擎重新启动 DSH，历史工具记录仍在，不再出现增强视图，聊天 DOM 不含受保护的标题、原因或测试密码。脚本以 `PASS: isolated Business UI acceptance` 结束，退出时关闭测试进程并清理临时目录。

## 验证边界

本地验收覆盖上述桌面默认声明式视图及 390 × 844 深色触屏仿真的原生 React 变体。独立包的单元测试补充验证冲突、跨客户、服务重启、原键去重、损坏/超限文件、来源拒绝与注册释放等故障路径。

本地 profile 装载不等于托管控制台在线上传和热升级；窄屏仿真不是物理手机。发布前仍需在目标部署验证实际登录域、代理与 Cookie 范围、热停用/升级、分叉与历史窗口卸载、原文件系统应用打开、主题和设备性能。模型围栏只提供挂载期状态，不承诺卸载后找回输入。客户环境不应复用本脚本的临时证书、测试域名或测试数据库。
