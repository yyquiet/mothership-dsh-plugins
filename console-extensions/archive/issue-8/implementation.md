# Issue #8 / #86 · 组件盘点与实施计划

[设计系统](README.md) · [组件手册](styleguide.md) · [主题交付](../issue-86/README.md) · 2026-12-23，盘点基线 `9fc117d`。**五阶段已有首版实现，以下为设计清单，不代替部署验收。** 本页统一维护两个 Issue 的实施顺序；下文的候选组件名、契约示例均不是现行 API。

**先把同一业务用两套主题做出来，再决定哪些能力值得对外开放。** 沿用 Ant Design 和 `@mothership/ui`；主题只能从宿主支持且页面允许的布局中选择。手册直接运行真实 React 组件。独立交付复用控制台扩展体系，不新建主题 SDK、打包工具或安装流程。

## 盘点依据

静态扫描 `app/web/src` 和 12 个业务包的 `web/`，排除测试、构建产物及独立 Cluster。94 份 TSX 中，90 份引用 Ant Design，88 份引用 `@mothership/ui`，27 份引用 `@mothership/publications/web`，范围有重叠。下表是直接 JSX 标签出现次数，不是页面数或运行次数。

| 现有实现 | 盘点结果 | 对改造的影响 |
| --- | --- | --- |
| Ant Design | `Button` 385、`Alert` 333、`Tag` 142、`Table` 31 | 优先通过主题配置和共享样式覆盖，不逐页替换控件 |
| [共享 UI](https://github.com/yyquiet/mothership/blob/main/packages/ui/src/index.ts) | `FailureText` 164、`WorkDrawer` 46、`TableDateTime` 23、`PageHeader` 17 | 保留既有调用、翻译、错误展示、提交与离开保护 |
| [发布与授权](https://github.com/yyquiet/mothership/blob/main/packages/publications/web/index.tsx) | `SystemResourceDrawer` 和 `OrganizationGrantDrawer` 各 7 处 | 影响模型、Skill、MCP、Agent、知识库、工作台插件和扩展资源。新增快速浏览层，不重做七套详情与授权 |
| [主题配置](https://github.com/yyquiet/mothership/blob/main/packages/ui/src/theme.ts)与[共享样式](https://github.com/yyquiet/mothership/blob/main/packages/ui/src/styles.css) | 现有品牌派生已覆盖颜色；含应用、业务和共享 UI 的 11 份 CSS 中，86 处字号、42 处圆角声明含固定 px 值 | 按用途识别跨主题需要变化的角色。不要把每个像素值都变成公开参数 |

## 组件取舍与归属

| 处理 | 范围 | 边界 |
| --- | --- | --- |
| 直接复用 | Ant Design 按钮、输入、选择、表单、表格、弹窗、页签及浮层；现有日期、文件、错误和离开保护组件 | 不加只转发属性的包装层。交互、键盘与可访问性不得因换主题改变 |
| 优先扩展 | `@mothership/ui` 的主题映射、`ThemeProvider`、`PageHeader`、`Brand` 与 `BrandMark`；`app/web` 的 `ConsoleSidebar` | 先走现有接口。品牌身份由部署决定，场景与图标按语义角色取值；导航与权限仍归应用壳 |
| 首批验证 | `ResourceBrowser`、`ResourceListItem`、`ResourceInspector`、`ResourceIcon`、`SceneIllustration`、`StatusBadge` | 候选名称。通用布局、视觉和插槽归共享 UI；资源数据、状态判断、翻译与动作由业务包提供。禁止按主题名分叉业务页面 |
| 按试点结果决定 | `ReadinessList`、`ResourceToolbar`、`ResourceSummary`；现有 `WorkDrawer`、综合详情和授权抽屉的视觉调整 | 有重复需求再独立导出。发布、依赖和授权留在 `publications`，不让通用 UI 读取业务数据 |
| 后续接入 | 主题选择、工作台入口与原生工作台外观 | `AppearanceSwitcher` 现为明暗选择，主题选择受平台策略约束；`WorkbenchCard` 留在应用壳，DSH 走[原生适配](../issue-86/targets.md) |

## 五阶段实施顺序

| 阶段 | 主要工作 | 进入下一阶段的条件 |
| --- | --- | --- |
| 1 · #8 共享基础 | 在现有 [Provider](https://github.com/yyquiet/mothership/blob/main/packages/ui/src/provider.tsx) 和共享主题映射中分开品牌、主题、明暗模式。先处理试点需要的字阶、几何、密度、色对与资产角色。用开发样本对照母舰和深绿，逐项补深绿独立规范 | 既有部署不选择新主题时外观和品牌不变；两套样本各自提供视觉值，深浅模式、根页面与挂到 `body` 的浮层一致，不新增业务页 Provider |
| 2 · #8 组件与手册 | 扩展页面头，组合首批候选组件；按[真实组件手册](styleguide.md#真实组件手册)补样例和状态。优先评估现有 Vite 开发入口 | 手册与页面从相同公开入口取组件，可对照两主题、中英文、桌面和手机；无生产预览路由或真实业务写入 |
| 3 · #8 双页面试点 | 在模型网关和定制 Agent 的真实调用方验证表格与主从布局，共用查询、选择、权限与操作，不依赖主题安装功能 | 通过下方试点清单；记录哪些差异用现有参数即可表达、哪些需要共享组件或模板，未验证的字段不进入插件契约 |
| 4 · #86 独立交付 | 将已验证的视觉角色和变体纳入现有 `console-sdk` 的主题贡献，`console-extensions` 负责预检、安装、启停及恢复；母舰和深绿分别打包 | 同一宿主可安装两包。按[生命周期验收](../issue-86/lifecycle.md#6-实施验收清单)验证兼容、拒绝、撤权、换代与安全外观；跨端未验项保留至第五阶段，不据此宣告完成 |
| 5 · #8 / #86 推广 | 先补 Skill、MCP 和四类授权对照，再扩展到组织、用户、成员工作台、知识库、插件、控制台扩展、调度和沙盒管理；覆盖登录、邀请、个人工作台及受管 DSH | 每批核对受影响页面、旧包和直达路径。完成[跨端验收](../issue-86/targets.md)、独立示例、开发与运维说明；落地结论迁入现行文档 |

前三阶段使用本地开发样本，不要求预先发布主题包。开发样本不能变成生产默认值，也不能成为绕过安装、授权和资产审核的第二条交付路径。

## 母舰 1.2.0 原型复核

控制台扩展 SDK 的可选变体由宿主实现。母舰选择分组导航、叠放顶栏、舰队图标、内嵌工具栏、分列资源行、分区档案和授权抽屉。旧包省略这些字段时保留原布局，深绿沿用表格。详见[主题贡献](https://github.com/yyquiet/mothership/blob/main/docs/developer/console-plugin-development.md#声明式视觉主题)。

- 模型、定制 Agent、Skill、MCP 复用快速浏览、完整详情和授权操作。组织、用户和成员工作台支持按已授权资源 ID 定位，窄屏改用单独的档案页。资源为空时保留工具栏，不生成档案。
- 个人工作台按成员权限读取[当前生效模型和授权来源](https://github.com/yyquiet/mothership/blob/main/docs/arch/model-gateway.md)。用量仍按组织与模型汇总。真实权限、设备、模型版本和状态决定展示内容，原型中的人物、示例流水和假设备不进入业务数据。
- 原生 DSH 仅在空白新对话加载主题舷窗。通过[原生页面探针](https://github.com/yyquiet/mothership/blob/main/packages/dsh-integration/__tests__/runtime-workbench-recovery.mjs)检查 1440、390、320 像素和 1280 × 600 矮屏，保留原生会话、文件、输入和账号操作。已运行的工作台单独升级运行包。

## 首版验证记录

以下是开发分支的验证范围，不代表生产发布。当前角色、边界和使用方式以[组件手册](https://github.com/yyquiet/mothership/blob/main/docs/developer/ui-guidelines.md#主题组件与开发手册)、[SDK 字段](https://github.com/yyquiet/mothership/blob/main/docs/developer/console-plugin-development.md#声明式视觉主题)及[运维说明](https://github.com/yyquiet/mothership/blob/main/docs/operations/console-extensions.md#主题安装与恢复)为准。

- [真实组件手册测试](https://github.com/yyquiet/mothership/blob/main/app/web/src/__tests__/design.browser.mjs)：两套独立样本共用查询、操作和完整抽屉。模型、Agent、Skill、MCP 均验证授权收窄预览、保留待确认修改、切换主题和内存提交；检查中英文、明暗、长文本、只读、错误、加载和空态，手机 320 / 390 / 768px 验证返回和焦点。该测试不调用业务接口。
- [生产构建浏览器测试](https://github.com/yyquiet/mothership/blob/main/app/web/src/__tests__/appearance.browser.mjs)验证登录、邀请、换账号、暗色浮层和品牌回退；[扩展管理](https://github.com/yyquiet/mothership/blob/main/app/web/src/__tests__/extension-navigation.browser.mjs)覆盖策略保存和重开、重启恢复、权限变动及直达入口。浏览器服务使用测试数据。
- [隔离 PostgreSQL 集成测试](https://github.com/yyquiet/mothership/blob/main/app/server/__tests__/console-extensions.test.ts)在同一宿主安装两份 ZIP，验证策略版本冲突、待生效和运行版本、显式回滚、原账号选择、安全模式、撤权、停用、卸载及重装。多包独立交付不要求业务页面认识主题键。
- [跨页浏览器测试](https://github.com/yyquiet/mothership/blob/main/app/web/src/__tests__/resource-links.browser.mjs)使用生产构建和模拟接口，覆盖同名成员、组织到用户再到工作台、目标移除、权限变化和实例运行但 DSH 不可访问。组件手册用 12 条样本验证跨页选中，第四条模型同时展示活动版本与候选失败。
- [工作台网关](https://github.com/yyquiet/mothership/blob/main/app/server/workbench/__tests__/appearance.test.ts)覆盖旧协议、原交接身份及慢查询回退。[本地原生启动器](https://github.com/yyquiet/mothership/blob/main/app/server/__tests__/local-workbench-native.test.ts)通过临时数据库和独立测试账号验证同一交接会话的品牌、主题和 Agent 的授权前、授权后与撤销后可见性。[云端升级](https://github.com/yyquiet/mothership/blob/main/app/server/workbench/__tests__/cloud-update.integration.test.ts)在本机隔离容器中验证真实运行包的升级、中断及回滚。[原生页面探针](https://github.com/yyquiet/mothership/blob/main/packages/dsh-integration/__tests__/runtime-workbench-recovery.mjs)使用真实 DSH 前端和模拟身份、网关依赖核对主题撤回、场景图、侧栏和重连。物理设备、正式部署和人工读屏仍须独立验收。
- [主题契约与落点](https://github.com/yyquiet/mothership/blob/main/docs/developer/console-plugin-development.md#声明式视觉主题)列出允许值和缺失行为。深绿使用表格、标准页头及标准摘要，母舰使用主从、插画页头和档案卡。共享组件只负责视觉和浏览，稳定资源 ID、权限、版本、动作由业务页面传入。密集数据表只继承主题。

## 双页面试点清单

下列勾选范围是当前源码、隔离数据库和浏览器夹具。正式部署放行仍按 [#86 验收清单](../issue-86/lifecycle.md#6-实施验收清单)单独核对。浏览器用例只打开并取消模型测试、切换、停用和删除确认，不调用计费模型。

- [模型行为测试](https://github.com/yyquiet/mothership/blob/main/packages/models/web/__tests__/gateway-view.test.ts)覆盖候选验证规则。[Agent 依赖测试](https://github.com/yyquiet/mothership/blob/main/app/server/__tests__/agents.test.ts)覆盖草稿、发布、历史版本、依赖固定和授权收窄。四类授权的请求与只读边界由[生产构建测试](https://github.com/yyquiet/mothership/blob/main/app/web/src/__tests__/permissions.browser.mjs)和[手册测试](https://github.com/yyquiet/mothership/blob/main/app/web/src/__tests__/design.browser.mjs)分别覆盖，后者用内存记录演示。
- 手册对照 1440×900、1280×720、768、390、320 像素视口，含缺图、候选失败、只读、长文本和英文窄屏。实际模型后端计费、不同厂商设备、系统读屏不在这些用例内。


- [x] [模型网关](https://github.com/yyquiet/mothership/blob/main/packages/models/web/model-access.tsx)：模型页用深绿表格与母舰主从对照。核对测试、授权、启用或切换版本、停用及删除的权限和确认；候选失败不误报当前版本失效。个人配额、扩展预算和用量记录保留全宽表格。
- [x] [定制 Agent](https://github.com/yyquiet/mothership/blob/main/packages/agents/web/index.tsx)：列表与卡头按同一稳定 `id` 取图，搜索或重排不换机型。核对草稿、固定依赖、版本、历史、编辑与授权；无权动作在两种布局下都不可用。
- [x] 对同一账号、组织与数据切换布局，按[浏览模板](patterns/resource-management.md)检查筛选、选中、焦点、手机返回与滚动。打开授权或编辑后切换主题，不丢草稿或重放请求；不能安全切换时保留编辑器并提示延后。撤权优先于保留界面。
- [x] 记录两套主题的中英文、明暗、桌面、手机及浮层证据，包括缺图、长文本、加载、空态和失败。按 [Agent 交付检查](agent-guide.md)运行受影响检查，区分真实业务验证和手册演示。
- [x] 提交给 #86 的每个候选项注明：使用位置、两套呈现、类型或允许值、缺失行为及权限边界。纯业务判断、React 组件实现和只用于排版的局部常量不进入主题包。
