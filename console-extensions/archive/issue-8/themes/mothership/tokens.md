# 母舰 · 设计参数到代码的映射

[主题总纲](DESIGN.md) · 评审稿。这里回答“开发时该取哪个值”，不新增主题包或运行时配置。**设计语义不是可直接复制进 CSS 的标识符。**

## 读表方式

原始值（例如 14px）→ 角色（例如 `radius.inspector`）→ 具体位置（资源档案卡的外轮廓）。同一原始值可以扮演多个角色。复用已有组件和语义角色，不继承其他主题的具体数值。下表用于查找实施位置，不是从现有实现反推母舰设计的取值表。颜色值见[色表](colors.md)，字阶见[字体](typography.md)，间距与尺寸见[几何](geometry.md)，过渡见[动效](motion.md)。

| 设计角色 | 对应的现有生产入口 | 需要评审的差异 |
| --- | --- | --- |
| `surface.canvas`、`surface.panel`、`surface.inset` | `--ms-paper`、`--ms-surface`、`--ms-subtle` | 原型的字段也常用卡面；正式字段使用 `--ms-field`，不混成同一种用途 |
| `surface.rail` 与导航选中 | `--ms-forest`、`--ms-forest-selected`、`--ms-on-forest`、`--ms-muted-on-forest` | 变量沿用历史命名。保留部署品牌推导，不据名称强制绿色或蓝色 |
| `text.main`、`text.secondary`、输入提示 | `--ms-ink`、`--ms-muted`、`--ms-placeholder` | 提示文本不可代替可访问标签 |
| `line.divider`、控件边界 | `--ms-divider`、`--ms-border` | 原型复用 `--line`，正式需区分装饰线与必要边界 |
| `action.primary`、`action.onPrimary` | `--ms-brand`、`--ms-on-brand`，悬停及按下看 `--ms-brand-hover`、`--ms-brand-active` | 不能只换主色不换前景。深色舰景中的亮橙是独立背景组合 |
| `action.link`、焦点、资源选中 | 现行由共享主题和组件处理 | 母舰主操作橙、交互蓝的拆分是提案。若已有变量不足，在共享主题评审补充，不用 `info`、警告色或私有蓝色冒充 |
| `state.*` | `--ms-success`、`--ms-warning`、`--ms-error`、`--ms-info`；组件使用语义状态 | 状态颜色不受舰体涂装控制 |
| `font.ui`、`type.*` | `--ms-font`、`fontFamily`、Ant Design 字阶、共享样式 | `font.mono` 和细分字阶是设计角色，不假定已有同名导出 |
| `radius.*`、间距、高度、层次 | `borderRadius`、`borderRadiusLG`、`controlHeight` 等共享主题参数和组件样式 | 按主题、端和角色映射，参见[母舰几何表](geometry.md)。缺少映射时标记缺口，不从深绿主题补值 |
| `motion.*` | 现有组件过渡和系统减少动画偏好 | [动效表](motion.md) 是待验目标，不是已存在的 `--ms-motion-*` API |

## 实施边界

- [theme.ts](https://github.com/yyquiet/mothership/blob/main/packages/ui/src/theme.ts) 负责现行颜色、品牌派生、CSS 变量与 Ant Design 主题；[Provider](https://github.com/yyquiet/mothership/blob/main/packages/ui/src/provider.tsx) 在根部装配。部署品牌、视觉主题、明暗模式是三个概念。母舰方向不授权覆盖客户标志或把默认深绿改成深空蓝。
- 正式引入新角色时，在共享层同时验证默认及自定义品牌、浅色与深色、根节点及弹出层、禁用与焦点、DSH 公开令牌映射。保留既有公开变量、语义和调用入口。若做不到，列出依赖方、迁移成本与需要授权的破坏性变更。
- DSH 只通过 `@mothership/ui/theme`、`@mothership/ui/brand` 等纯数据入口和原生外观能力映射；不加载控制台 React 组件。参考[现有映射](https://github.com/yyquiet/mothership/blob/main/packages/dsh-integration/image/appearance/palette.mjs)。
- 未来如需机器可读的 `tokens.ts` 或手册数据，应从共享实现导出或生成，而非同时手写 HTML、Markdown 和第二份生产主题。对外发布新名称前逐条核对清单；本稿没有新增导出、存储键、偏好或接口。
