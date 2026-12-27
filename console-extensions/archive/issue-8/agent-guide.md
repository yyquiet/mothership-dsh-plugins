# 开发 Agent 任务指引

[设计系统入口](README.md) · **评审稿**。这是给开发者和 Agent 的工作清单，不是已安装的 Skill。仅在任务明确针对母舰主题时采用该视觉方向。

## 先选复用方式

按[实施计划](implementation.md)确认所处阶段。先查 Ant Design 主题配置与共享样式，再查现有组件及组合方式；只有新的交互职责或已验证的复用需求才增加组件。不要为基础控件批量套壳，也不要创建按主题命名的业务卡片。

新增或调整共享组件时，同步补[真实组件手册](styleguide.md#真实组件手册)的状态样例。主题只能选择页面允许的宿主模板，不能自行提供业务页面。模型网关与定制 Agent 试点前不冻结主题包字段；独立交付扩展现有 `console-sdk`，不另建 SDK。

## 先选主题，再查参数

先写明目标主题、端（控制台 / 工作台）和组件角色。**视觉取值顺序：本主题已确认的规则 → 本主题同端同角色原型 → 标记待设计。** 提案不是默认值；不从当前上线主题、组件库默认值或另一个主题推算。不同端若需统一，也要在本主题内说明理由并评审。

例如开发母舰控制台标准按钮：原型基准为 6px；8px 是母舰工作台样本值，也是控制台待评审的候选值；深绿控制台的 9px 不参加母舰取值决策。给深绿主题补规范时也不能反向套用母舰数字。

## 接任务先做四个判断

1. **范围**：改设计稿，还是生产代码？原型只改对应 HTML 和资产；生产先读项目 `CLAUDE.md`、[目录架构](https://github.com/yyquiet/mothership/blob/main/docs/arch/architecture.md)、[现行界面规范](https://github.com/yyquiet/mothership/blob/main/docs/developer/ui-guidelines.md)。不要把原型目录当组件库。
2. **位置**：控制台共用外观、业务页面、控制台扩展、原生 DSH 分别归谁？先找到已有公开入口。Cluster 不在本设计范围。控制台扩展先读[控制台扩展架构](https://github.com/yyquiet/mothership/blob/main/docs/arch/console-extensions.md)。
3. **模式**：浏览并切换对象用[主从模板](patterns/resource-management.md)；范围编辑用[授权模板](patterns/authorization.md)；额度、用量、批量比较用全宽表格；工作台见[成员模板](patterns/workbench.md)。不要把每一页都做成左右两栏。
4. **依据**：看[母舰总纲](themes/mothership/DESIGN.md)、[语义映射](themes/mothership/tokens.md)和[组件矩阵](themes/mothership/components.md)，找到同状态的[可操作样本](styleguide.md)。视觉差异本身不是违规。已有共享组件不能表达目标主题时，列出共享层需支持的角色，不修改已有主题的值来迁就新主题。未经授权不改变生产行为或默认主题。

## 按职责找实现

| 需要 | 先查 | 不要做 |
| --- | --- | --- |
| 主题、品牌、字体、浮层 | [共享主题](https://github.com/yyquiet/mothership/blob/main/packages/ui/src/theme.ts)、[Provider](https://github.com/yyquiet/mothership/blob/main/packages/ui/src/provider.tsx)、[共享样式](https://github.com/yyquiet/mothership/blob/main/packages/ui/src/styles.css) | 给单页套第二个 Provider，写死主题色，绕过部署品牌 |
| 页面头、日期、错误、工作抽屉 | `@mothership/ui` 的 `PageHeader`、`TableDateTime`、`FailureText`、`WorkDrawer`；[组件源](https://github.com/yyquiet/mothership/blob/main/packages/ui/src/components.tsx)和[工作抽屉](https://github.com/yyquiet/mothership/blob/main/packages/ui/src/work-drawer.tsx) | 用一组 div 模拟交互或重写确认、离开保护 |
| 导航、页面装配 | [控制台外壳](https://github.com/yyquiet/mothership/blob/main/app/web/src/console.tsx)、[页面登记](https://github.com/yyquiet/mothership/blob/main/app/web/src/business-pages.tsx)、[导航登记](https://github.com/yyquiet/mothership/blob/main/app/web/src/business-navigation.ts) | 根据角色名自行展示入口，按原型删减导航 |
| 资源授权 | `@mothership/publications/web` 的 `OrganizationGrantDrawer`；[现有实现](https://github.com/yyquiet/mothership/blob/main/packages/publications/web/organization-grant.tsx) | 按模型、Skill、MCP、Agent 各抄一套表单；用数组下标定位真实资源 |
| 控制台扩展 | [开发指南](https://github.com/yyquiet/mothership/blob/main/docs/developer/console-plugin-development.md)、[开发 Skill](https://github.com/yyquiet/mothership/blob/main/skills/mothership-console-plugin-development/SKILL.md)、[#86 主题契约提案](../issue-86/contract.md) | 把视觉变体当作业务 `feature`，给主题申请 Worker、模型、文件空间或服务绑定，或把草案当作已发布 SDK |
| DSH 视觉 | [纯外观插件](https://github.com/yyquiet/mothership/blob/main/packages/dsh-integration/image/appearance/client.mjs)、[令牌映射](https://github.com/yyquiet/mothership/blob/main/packages/dsh-integration/image/appearance/palette.mjs)、[跨端适配](../issue-86/targets.md) | 改上游、依赖散列类名、移植模拟会话 UI，或把成员主题资产随独立应用导出 |
| 工作台接入与恢复 | [交接协议](https://github.com/yyquiet/mothership/blob/main/docs/arch/architecture.md#工作台浏览器交接)、[管理插件](https://github.com/yyquiet/mothership/blob/main/packages/dsh-integration/image/workbench/client.mjs)、[集成说明](https://github.com/yyquiet/mothership/blob/main/packages/dsh-integration/README.md) | 照搬 HTML 直接跳转登录、把票据拼进 URL、让主题接管身份、语言同步或重连 |

链接只用于查阅。跨包调用使用公开入口，不从上表源码路径导入实现。缺组件先记录已有样例、复用范围和缺口；没有第二个真实用例时不要为未来主题造一套框架。

## 一次任务怎么交付

**例：新增一种可授权资源。** 先核实服务端能力和已有资源契约。选一个最接近的现有页面作为对照。名称、状态、版本、主体、依赖、空态、失败和下一步动作先排好，再选用现有资产；图标缺失时退回该类资源的语义图标。不要用随机飞船、随机颜色或新造一套授权步骤填空。

可粘贴到任务描述：

> 目标主题 / 端 / 所属包：____。参考原型与具体状态：____。复用组件与语义参数：____。业务差异、权限拒绝和恢复路径：____。本次不调整的现行行为：____。仍需评审的差异：____。

完成后逐项核对：

- [ ] 视觉参数均能追溯到目标主题；未拿既有主题做兜底。母舰样本：选中菜单无竖线；列表有完整选中轮廓；键盘焦点独立。卡头是对象信息，不是装饰横幅。核对[反例](themes/mothership/DESIGN.md)。
- [ ] 使用真实长名称、版本、空数据、无命中、部分失败、无权限、忙碌和重试状态；资源授权走[四类对照](patterns/authorization.md)。
- [ ] 做[双语、可访问性与视口检查](foundations/accessibility.md)。保留截图或可复现步骤，写明未覆盖的状态。静态通过不能替代浏览器验证。
- [ ] 正式界面改动按现行规范运行 `bun run check:ui`、`bun run check:i18n`、`bun run typecheck`、`bun run --cwd app build:web` 和受影响测试；涉及 HTTP 或业务错误另按项目规则运行 `bun run check:api`，DSH 执行对应独立检查。纯文档至少核对链接、路径和列出的命令。
- [ ] 写明影响的主题、页面、交互和已验证项，披露兼容处理的原因与成本、破坏性变更的原因与范围。没有也明说。实现落地后更新生效文档，不把草案当作发布记录。
