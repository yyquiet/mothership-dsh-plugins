# Issue #8 · 控制台与工作台设计系统

**状态：设计评审稿，2026-12-23。** [Issue #8](https://github.com/yyquiet/mothership/issues/8) 的第一套主题是「母舰」。控制台与工作台的视觉方向、组件优先的实施顺序已确认；首版交付参见[真实手册](https://github.com/yyquiet/mothership/blob/main/docs/developer/ui-guidelines.md#主题组件与开发手册)和[深绿基线](themes/forest/DESIGN.md)。这里不改变正式产品的默认外观，也不代表 Issue 已完成。

**从哪里动手？** 见 [组件盘点与五阶段实施计划](implementation.md)。保留 Ant Design，先扩展共享组件、建立真实组件手册，再用模型网关和定制 Agent 验证两套主题。试点通过后，才把可复用的视觉能力交给 #86 独立打包。

**主题如何交付？** 见 [Issue #86 · 声明式主题插件架构](../issue-86/README.md)。本目录规定主题的视觉与交互，#86 规定主题包、宿主共享组件与原生工作台的分工。下文的设计参数不是可直接安装的插件契约。

**开发 Agent 从这里开始：** [任务指引与交付检查](agent-guide.md) → [母舰设计总纲](themes/mothership/DESIGN.md) → 下表所列业务模板。只需评审效果时，按 [视觉样本与操作脚本](styleguide.md) 走一遍。

## 先看实物

| 要看什么 | 本地 HTML 原型 | 对应规则 |
| --- | --- | --- |
| 标题、选中行、右侧档案卡 | [模型网关](mothership.html#models) · [定制 Agent](mothership.html#agents) | [资源管理](patterns/resource-management.md) |
| 同一授权流程的四种业务差异 | [模型](mothership.html#models) · [Skill](mothership.html#skills) · [MCP](mothership.html#mcp) · [Agent](mothership.html#agents) → 管理授权 | [授权工作抽屉](patterns/authorization.md) |
| 目录与跨页定位 | [组织](mothership.html#orgs) · [用户](mothership.html#users) · [成员工作台](mothership.html#members) | [资源管理](patterns/resource-management.md) |
| 成员侧与全宽数据页 | [我的工作台](mothership.html#work) · [我的用量](mothership.html#usage) | [布局与断点](foundations/layout.md) |
| 登舰、会话与文件预览 | [工作台](mothership-workbench.html) · [模拟本地模式](mothership-workbench.html?mode=local) | [工作台](patterns/workbench.md) |
| 现有字号、色样和控件 | [控制台样本页](mothership.html#spec) | [母舰组件规范](themes/mothership/components.md) |

用浏览器打开同目录下的 HTML。工作台依赖 [舷窗场景](mothership-deck.webp) 和 [舰载机图集](mothership-squad.webp)，不要只移动 HTML。样本为中文、内存数据；刷新复原，授权、启用、重连、发送及文件操作均为模拟。`index.html` 及其他风格样稿不是这套主题的实现依据。

## 三层约定

1. **全局基础**决定用户能做什么、操作后发生什么。[交互与状态](foundations/interaction.md) · [布局与断点](foundations/layout.md) · [可访问性和双语](foundations/accessibility.md)。主题不改变权限、数据、保存方式或键盘语义。
2. **主题语言**决定用户看到什么。[设计总纲与反例](themes/mothership/DESIGN.md) · [色彩](themes/mothership/colors.md) · [字体](themes/mothership/typography.md) · [棱角、间距与层次](themes/mothership/geometry.md) · [图标](themes/mothership/iconography.md) · [插画](themes/mothership/illustration.md) · [动效](themes/mothership/motion.md)。深色和浅色是同一主题的两种外观。
3. **组件与业务模板**决定哪些结构要复用。[基础组件与状态矩阵](themes/mothership/components.md) 描述控件；三个业务模板分别说明资源浏览、授权和成员工作台的组合方式。新页面先选模板，再选组件，最后取语义参数。

## 主题之间不继承视觉参数

**共享组件定义用途与行为，主题决定呈现。** 例如，标准按钮都必须可聚焦、可辨认、能反馈提交状态；它的圆角、字重、内边距和色彩由所在主题决定。共享组件和统一主题入口不等于所有主题共用一套数值。

| 主题 | 当前依据 | 下一步 |
| --- | --- | --- |
| 母舰 | [母舰总纲](themes/mothership/DESIGN.md)、本主题各专题及两端原型 | 独立评审控制台与工作台的组件参数，不要求向深绿主题对齐 |
| 现有深绿 / 暖白 | [现行界面规范](https://github.com/yyquiet/mothership/blob/main/docs/developer/ui-guidelines.md) 和 [主题实现](https://github.com/yyquiet/mothership/blob/main/packages/ui/src/theme.ts) 记录当前产品；[深绿样本](current.html) 仅供对照 | **后续单独补齐主题约束**：盘点实际视觉值，区分设计意图与历史实现，补齐字阶、几何、配色、资产、动效、组件状态和验收样本。现值不是自动批准的终稿 |

其他主题只复用文档结构和验收场景。任何主题缺少某个视觉角色时，记录该主题的缺口，不跨主题借值，也不取多套数值的折中值。

## 怎么读数值

| 标记 | 含义 | 遇到冲突怎么办 |
| --- | --- | --- |
| 跨主题约束 | 权限、业务语义、交互保护、国际化、可访问性和共享实现边界 | 正式开发遵循 [界面规范](https://github.com/yyquiet/mothership/blob/main/docs/developer/ui-guidelines.md)、[开发规范](https://github.com/yyquiet/mothership/blob/main/docs/developer/development.md) 和 [目录架构](https://github.com/yyquiet/mothership/blob/main/docs/arch/architecture.md) |
| 已有主题现值 | 现有深绿主题在正式产品中的视觉取值 | 只用于该主题维护及回归对照，不作为新主题的默认值、上下限或兜底 |
| 原型 | 当前母舰 HTML 的可复现样式或交互 | 继续母舰原型时沿用。具体页面的最终渲染优先于通用样本或早期 CSS 声明 |
| 提案 | 本主题的候选值、未验证状态 | 与原型基准分开记录；经该主题评审确认后更新，不自动替换其他主题 |

表中的点分名称是**设计语义索引**，不是可导入的 TypeScript 字段、已注册 CSS 变量或新接口。数值未注明单位时一律为 CSS px。不要将 HTML 内联样式、文案和假数据直接移植到生产。

## 交付物与后续主题

| 载体 | 这次可用 | 实施时的边界 |
| --- | --- | --- |
| 设计说明 | 本目录的 Markdown 与原型 | 已实现的结论迁至 `docs/developer/` 或相应架构专题，清理过期草案 |
| 设计参数 | 各专题的语义表和[映射原则](themes/mothership/tokens.md) | 正式配色唯一来源仍是 [theme.ts](https://github.com/yyquiet/mothership/blob/main/packages/ui/src/theme.ts)，不是设计目录里的第二份运行时主题 |
| 可视化手册 | [样本索引](styleguide.md) 与两份可交互原型 | 后续用[真实 React 组件](styleguide.md#真实组件手册)建立开发预览，不再手写第二套 HTML。现有原型只作视觉对照 |
| Agent 工作约定 | [可直接引用的任务指引](agent-guide.md) | 还未注册开发 Skill；待规则稳定再提炼，不让草案自动覆盖项目指令 |

以后新增主题时，从 `themes/mothership/` 的专题目录和表头开始，**不复制业务逻辑**。每套主题给出独立字体、配色、棱角、材质、资产、动效、正反例和例外；同一批角色、数据、状态、视口与操作路径并排比较。缺失项标记待评审，不从别的主题拼凑。本轮不定义其他主题。
