# 编码 Agent 入口

先读 [仓库协作约束](CLAUDE.md)，遵守其中的插件结构、文档、构建、验证与提交要求。

修改 `business-ui/`、任何 `business-ui-*/` 或新增 Business UI 业务包的界面前，必须先读 [视觉规范与验收](business-ui/docs/design-system.md) 和 [组件目录与用法](business-ui/docs/components.md)，对照[原型](business-ui/docs/ui-prototype.html)中对应场景。先说明复用哪个组件，再写代码；基础控件统一使用引擎提供的 Radix 封装；允许定制主题、卡片层级和视觉顺序。交付时列明验证结果及未验证项。
