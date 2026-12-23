# Business UI 引擎验收

在隔离的 DSH Web 中只安装 `@local/business-ui`，检查会话正文、基础卡片、模型围栏和原版切换。测试只在本机回环地址使用合成数据，不需要业务包、业务账号或外部业务服务。以下命令从仓库中的 `business-ui` 目录执行，不能仅靠已发布的插件包运行。

## 环境与运行

- Node.js 24、npm、Bun、支持 `req -addext` 的 OpenSSL、tar、Google Chrome，以及本地可解析的 `playwright-core`。引擎的开发依赖已包含 `playwright-core`，也可通过 `PLAYWRIGHT_CORE` 指向其他已安装模块的绝对目录；`CHROME_CHANNEL` 默认 `chrome`。
- `MOTHERSHIP_DIR` 默认是当前仓库的同级 `mothership` 目录。需要已安装依赖的 Mothership 源码，含 `packages/plugins`、`packages/dsh-integration` 和 `packages/local-workbench-launcher/node_modules/.bin/dsh`。验收使用的 DSH 与镜像清单均为 `0.2.2-rc.5`。
- 桌面和窄屏验收共用回环端口 `18632`，需依次运行。`npm run dev` 使用独立的 `18622`。脚本不会连接已运行的工作台，也不改系统 DNS、证书信任或现有 DSH 配置。

```sh
npm ci --ignore-scripts
npm run typecheck
npm run build
npm test
node test/acceptance/run.mjs
BUI_NARROW=1 node test/acceptance/run.mjs
```

## 通过条件

桌面按侧栏、全屏原路往返；下述侧栏流程在小触屏改为「查看详情」直接进全屏、「返回」回原卡。独立控件页另测 375px 鼠标与触屏差异、底部面板取消、嵌套焦点、表单横屏保留输入、宽平板锚定选择，以及 479/480px 记录列表与表格切换后排序不变。

测试脚本在独立浏览器页用合成数据检查 `controls`：Dialog 内打开 Popover，Esc 只关闭浮层并恢复焦点；Select 选择与清除项同名的业务值、切换并清空，关闭后没有残留浮层。在 DSH 全屏中还会检查班次选择列表位于活动 dialog 内，Esc 返回触发器。设置 `BUI_SHOTS` 为已存在的本地输出目录可保存 `select.png` 等截图，勿提交。

另一独立页面挂载合成业务视图，验证同一来源的两个挂载点只保留一份确认面板。操作返回成功后连续两次读取失败，访问面板仍可重新查询，详情隐藏且保留成功提示。此用例使用内存模拟回执。

1. 为实际 DSH Web 启动临时 HOME、profile 和工作区。为 `workbench.bui.test` 创建临时证书，只有本次 Chromium 实例把测试域名解析到回环地址并接受测试证书。模型响应由本地 Messages 夹具提供；工具注册、调用、权限、会话保存、插件和 UI 均由 DSH 运行，不连接模型供应商。
2. 在无插件工作台创建普通会话。引擎 `.tgz` 经目标 Mothership 的 `inspectPluginArchive` 检查后展开到临时 profile。加载引擎后检查历史 Markdown、用户及助手图标复制、多段回复单卡展示、原版恢复、草稿、流式停止和刷新。回答宿主提问，拒绝测试写入并检查无文件落盘；中断本地模型响应后通过「继续生成」恢复；上传文本附件和两张图片，检查原始顺序和画廊切换。用同一张含自动链接和删除线的表格对照原版与引擎。
3. 检查普通 Markdown 表头排序、图片解码与缩放、信息字段、历史横条图语法和折线图选点。`demo-dense` 提供两条折线、40 个横轴分类，逐一点击全部 80 个圆心并核对选中项和两组数值，再检查键盘选点、图内滚动与 PNG 导出。验证同一回复的两个相同流式围栏互不影响，内嵌直接进入全屏再返回。确认模型通过技能目录发现 `openui-views` 并调用真实 `skill` 工具，系统提示不含组件说明。
4. `demo-dashboard` 使用固定数据，晚班加异常只剩焊接 12 件；展开再返回仍保留选择，切换到早班后应清空结果而不是保留旧图。
5. 桌面额外检查正文可选中但不弹引用菜单，并验证剪贴板；构造 27 轮历史，刷新、加载更早、核对消息顺序。滚轮停在中间时往返切换原版，检查阅读位置偏差小于 10 像素；继续生成时上滚不被抢回底部。右侧打开仅有 OpenUI 回答的子智能体会话，检查两个视口一起切回原版并恢复，且子会话仍能阅读本地内容。

脚本以 `PASS: isolated Business UI acceptance` 结束，退出时关闭测试进程并清理临时目录。手动调试请按[开发与测试](../README.md#开发与测试)运行 `npm run dev`，不替代自动验收。

## 验证边界

默认测试桌面，`BUI_NARROW=1` 使用 390 × 844 深色触屏仿真，不代表物理手机。以上命令只验收引擎，不验证独立业务包的注册、授权、写入或回执；接入方应按[业务包接入指南](integration.md)另行验收。

本地 profile 装载不等于托管控制台在线上传和热升级。发布前仍需在目标部署验证热停用/升级、长期历史窗口回收、原文件系统应用打开、主题和设备性能。模型围栏不承诺跨刷新找回输入。客户环境不应复用本脚本的临时证书或测试域名。
