# Issue #86 · 声明式主题插件架构

**状态：设计评审稿，2026-12-23，对照主线 `9fc117d`，首版已落地，当前接口见[架构](https://github.com/yyquiet/mothership/blob/main/docs/arch/console-extensions.md#视觉主题解析)和[开发指南](https://github.com/yyquiet/mothership/blob/main/docs/developer/console-plugin-development.md#声明式视觉主题)。** [GitHub #86](https://github.com/yyquiet/mothership/issues/86) 负责把 [#8 组件试点](../issue-8/implementation.md)验证过的视觉能力独立交付。**主题是现有控制台扩展 SDK 的一种新贡献类型，不是独立 SDK。** 本文不改变正式产品默认外观，不发布新接口，也不授权迁移现有部署。

| 先解决的问题 | 阅读入口 |
| --- | --- |
| 主题、品牌、宿主、工作台如何分工？ | 本页：架构与接入条件 · [实施顺序](../issue-8/implementation.md#五阶段实施顺序) |
| 一个主题能带什么？SDK 如何验证？ | [声明契约与资产安全](contract.md) |
| 用户选到哪套主题？失败时谁负责恢复？ | [运行、兼容与验收](lifecycle.md) |
| 各端如何取数？独立应用能带走什么？ | [跨端适配与独立应用外观](targets.md) |
| 母舰主题应该长什么样？ | [母舰总纲](../issue-8/themes/mothership/DESIGN.md) · [可操作样本](../issue-8/styleguide.md) |

## 核心决定

**宿主内置主题引擎和最小安全外观，具体主题使用同一公开契约独立交付。** 已支持的呈现方式可以通过装包获得，不要求重新构建宿主。需要一种全新的交互或布局能力时，先由宿主实现并公开契约，不能让主题绕过宿主替换业务页面。

- **预装不等于特权。** 母舰、现有深绿和第三方主题平级。官方可以随发行包预装，但不能调用私有组件或读取内部表。安全外观只保证登录、管理、恢复和基本可用，不是其他主题的设计基准。
- **共享语义，不继承数值。** 字体、字阶、圆角、密度、配色、资产、动效和布局选择由主题独立声明。缺必填项拒绝激活；可选项必须有明确的退化规则。不能用现有深绿主题的参数隐式补齐母舰，反之亦然。
- **只声明，不执行。** 首版建议使用专用的纯声明式主题包，复用控制台扩展的打包、信任确认、安装、版本、代次和卸载机制。主题不创建 Worker、不注册业务路由、不运行脚本，不新建另一套插件管理系统。
- **一包多端，能力有别。** 控制台、登录页和受管 DSH 读取同一主题的不同安全投影。工作台仍由原生适配插件渲染；不要求在工作台另装一份主题，不要求两端逐像素一致。独立导出应用首版只保留品牌快照，不继承受管工作台的在线主题。独立 OpenSandbox Cluster 不参与。

## 从现状到目标

| 已有能力（当前依据） | 缺口与拟议变化 |
| --- | --- |
| [控制台扩展](https://github.com/yyquiet/mothership/blob/main/docs/arch/console-extensions.md) 已支持声明式贡献、期望与生效版本、受控启停；一个部署只选一个品牌 | 声明独立的主题贡献。允许多套主题同时可选，一个界面上下文只解析出一套。不能把主题做成第二个互斥品牌 |
| 宿主已支持[功能级授权、服务绑定与审计](https://github.com/yyquiet/mothership/blob/main/docs/arch/console-extensions.md) | 复用安装身份与管理事件，不给纯主题分配业务功能、服务代理或后台权限。视觉能力只判断宿主能否呈现 |
| [SDK 清单](https://github.com/yyquiet/mothership/blob/main/packages/console-sdk/src/manifest.ts) 的 `appearance` 描述名称、主色或预设、标志、登录文案和背景 | 保留旧字段和旧包解析。新增主题契约，不把完整设计数据塞进 `appearance` |
| [归档实现](https://github.com/yyquiet/mothership/blob/main/packages/console-sdk/src/archive.ts) 使用确定性格式 2，严格限制条目并验证重新编码的字节 | 现有 ZIP 不能直接添加 `assets/`。SDK 和宿主需共同支持显式版本化的新资产规则，旧包仍须通过当前宿主的功能授权校验 |
| [共享主题](https://github.com/yyquiet/mothership/blob/main/packages/ui/src/theme.ts) 和 [Provider](https://github.com/yyquiet/mothership/blob/main/packages/ui/src/provider.tsx) 生成 Ant Design 与 `--ms-*`，已有部署品牌和个人明暗偏好 | 在共享层将已验证的主题角色映射到组件、布局和变量；统一处理挂载到 `body` 的浮层。业务包不另建 Provider |
| [工作台网关](https://github.com/yyquiet/mothership/blob/main/app/server/workbench/gateway.ts) 提供品牌，[管理插件](https://github.com/yyquiet/mothership/blob/main/packages/dsh-integration/image/workbench/client.mjs)读取并传递，[纯外观插件](https://github.com/yyquiet/mothership/blob/main/packages/dsh-integration/image/appearance/client.mjs)映射配色和插槽 | 旧品牌响应不变。向能识别主题的受管客户端提供受限数据；不识别时继续现有品牌路径 |

## 三个独立维度

| 维度 | 谁决定 | 可以改变 | 不能改变 |
| --- | --- | --- | --- |
| 品牌 Brand | 部署管理员 | 企业名称、标题、Logo、站点图标、登录文案、品牌素材和主色意图 | 个人明暗偏好、授权、会话身份 |
| 主题 Theme | 平台指定默认，按策略允许成员选择 | 四层视觉能力及各端适配 | 企业身份、业务文案、数据、权限、提交和恢复语义 |
| 模式 Mode | 使用者，沿用现有偏好 | 浅色、深色、跟随系统 | 已选主题、部署品牌、账号和组织归属 |

**冲突建议**：名称、Logo 和登录文案始终由品牌及宿主控制；品牌显式提供的合规登录背景优先于主题场景，缺失时才使用允许公开的主题素材。主题定义语义色对，品牌主色只作用于契约允许的强调角色，并由宿主重新验证前景、悬停、禁用、焦点和两个模式的对比度。冲突时保留合格的主题色对并说明未应用的品牌色，不把一条主色强灌到全部组件。没有显式品牌配色时，不用历史默认绿色覆盖主题。未采用主题机制的旧部署保留当前品牌派生结果。

## 职责与数据流

```text
独立主题源码和设计资料
    → console-sdk：构建、契约与资产校验
    → console-extensions：预检、信任、版本选择、激活、有效主题目录
    → 宿主按目标端、当前身份和平台策略解析主题
        ├─ 未登录：公开登录外观，不下发目录和成员偏好
        ├─ 控制台：共享 UI → 根主题、组件、布局、浮层
        └─ 受管工作台：网关 → 工作台管理插件 → 纯外观插件 → 原生令牌与插槽
```

| 归属 | 拟承担的职责 | 边界 |
| --- | --- | --- |
| `packages/console-sdk` | 声明类型、静态约束、版本与资产打包、面向作者的诊断 | 保持独立，不引用平台内部包；SDK 校验不能代替宿主复验 |
| `packages/console-extensions` | 复用归档和安装身份、校验激活、列出可用主题、托管资产与失效处理 | 不执行主题内容，不绕过现有启停和清理流程 |
| `packages/ui` | 主题角色、品牌组合、明暗映射、可访问性保护、共享组件变体及安全外观 | 仍在共享层集中生成生产配色；不按包名编写 `if orbital` 分支 |
| `app/` 与业务包 | 应用装配与网关传递已校验投影；业务包提供对象、状态、能力、动作和翻译 | 跨包只走公开入口。主题不知道用户数据，业务页不知道当前安装的主题 ID |
| `packages/dsh-integration` | 管理插件负责受管身份下的数据读取和同步；纯外观插件通过 `theme.overrideTokens` 和公开插槽呈现，也能独立使用品牌快照 | 不改上游，不复制控制台脚本、React、路由或会话实现 |

## 用同一个业务场景检验边界

以[模型、Skill、MCP、Agent 授权](../issue-8/patterns/authorization.md)为例：业务包提供真实 `id`、名称、版本、访问范围、能力与合法动作；共享浏览组件根据主题选择表格或主从呈现。表格里的“授权”和档案卡中的“管理授权”必须打开同一个 `OrganizationGrantDrawer`，由相同业务代码校验版本、影响与依赖。更换主题不应使用户获得额外入口、丢掉范围草稿或把授权变成自动启用。

同样，[舷窗工作台](../issue-8/patterns/workbench.md)可以声明欢迎场景和 Agent 图像，但实际能显示哪些 Agent、如何发送消息、怎样预览文件仍由原生工作台决定。插槽不够时降级到徽记或现有结构，记录能力缺口，不注入 DOM。

## 接入条件与实施边界

[五阶段实施计划](../issue-8/implementation.md#五阶段实施顺序)统一维护顺序。#86 的插件实现从第四阶段开始，**不是 #8 开发共享组件的前置依赖**。前三阶段可并行评审资产安全和兼容性，但不根据原型直接冻结清单字段。

- **输入**：模型网关与定制 Agent 已在深绿、母舰两套样本上验证。逐项核对组件手册中的参数、资产、允许的变体和缺失处理。只开放宿主已实现且页面允许的布局；首批为表格与主从，配额、预算和用量仍用全宽表格。
- **交付**：在现有 `console-sdk` 增加主题贡献及确定性归档支持，复用 `console-extensions` 现有预检、信任、版本和生命周期。用母舰与深绿两个独立包验证安装、选用、降级、安全登录和显式回滚，不改变已有部署默认外观。
- **兼容**：主题声明与业务扩展使用的 [host.ui](https://github.com/yyquiet/mothership/blob/main/packages/console-sdk/src/web.ts) 是两份不同的契约。[宿主](https://github.com/yyquiet/mothership/blob/main/packages/console-extensions/web/loader.tsx)继续提供 `Button`、`Input`、`Alert`、`Space`、`Card`、`Typography`、`Form`。共享组件不会因出现在手册中就自动成为扩展 API；新增公开组件须单独评审宿主版本和旧包兼容性。

## 首版决策与后续边界

- 现行方案为确定性格式 2 加 `themeApiVersion: 1`，用受限内嵌图片替代独立资产目录；不允许 SVG、字体文件和任意样式。见[实际契约](https://github.com/yyquiet/mothership/blob/main/docs/developer/console-plugin-development.md#声明式视觉主题)。
- 身份与品牌独立；启用主题时不把部署主色混入其色对。账号维度的选择、撤权和策略修订见[当前架构](https://github.com/yyquiet/mothership/blob/main/docs/arch/console-extensions.md#视觉主题解析)。
- 页面按业务允许的模板切换。受管工作台保留上游结构，独立导出不携带主题。见[首版验证记录](../issue-8/implementation.md#首版验证记录)。本目录保留设计推演；更细的资产授权、更多模板和独立导出主题仍须单独评审。
