# 业务模板 · 统一资源授权

[设计系统入口](../README.md) · 评审稿。Issue #8 的首个跨业务对照。**复用授权流程，不抹平授权语义。** 正式控制台已有 `@mothership/publications/web` 的 `OrganizationGrantDrawer`，不是新建四套表单。参考[授权实现](https://github.com/yyquiet/mothership/blob/main/packages/publications/web/organization-grant.tsx)和[成员与授权](https://github.com/yyquiet/mothership/blob/main/docs/arch/authorization.md)。

## 一套抽屉

从档案卡或表格的“管理授权”进入。常规抽屉宽 560，手机不超过视口。不要将 1080 的系统资源综合详情当授权抽屉。正文滚动、底部取消和保存始终可达。

| 顺序 | 内容 | 关键约束 |
| --- | --- | --- |
| 1. 识别目标 | 资源类型、名称、当前授权摘要、必要的版本提示 | 打开时冻结原始版本和已保存范围；刷新不能暗中替换草稿基线 |
| 2. 组织授权 | 不授权组织 / 全部启用组织 / 指定组织 | 三者互斥。指定组织支持搜索、多选和清除，零项不能保存。明确全部模式包含未来新增或重新启用的组织 |
| 3. 个人与扩展 | 指定用户；适用时才显示扩展 | 个人与组织独立；不授权组织不等于清空个人。扩展不是成员，只有受支持的资源才显示 |
| 4. 当前与变更 | 分别列组织、用户、扩展的新增和撤销，必要时说明未来范围变化 | 结果要能回答“谁会新增、谁会失去、为何需要确认”。仅展示选择总数不够 |
| 5. 影响与依赖 | 收窄影响、依赖资源缺口、不可提交的原因 | 预览也会失败，失败不得按无影响继续。改动任何会影响结论的选择后作废旧预览 |
| 6. 提交 | 取消、保存授权；复核时明确最终动作 | 无变化、主体未就绪、指定范围为空、业务条件不满足或正在提交时，不能重复保存 |

现行组织值以 `organizationIds` 表示：`null` 是全部，空数组是不授权组织，非空数组是指定组织。`userIds` 与可选的 `extensionIds` 分别处理。HTML 的 `some`、数组序号和模拟计时均不是接口契约。正式授权必须核实身份、归属、资源和版本；控件可见性不代替服务端校验。

## 四类资源对照

| 对照样本 | 共同流程之外必须看到的差异 | 正式调用方 |
| --- | --- | --- |
| [模型](../mothership.html#models) | 适用时列出声明模型访问需求的控制台扩展；撤销扩展属于收窄。保存授权不自动测试或启用候选版本 | [模型授权](https://github.com/yyquiet/mothership/blob/main/packages/models/web/model-access.tsx) |
| [Skill](../mothership.html#skills) | 收窄时核对依赖此技能的资源及受影响范围；不出现模型扩展字段 | [Skill 页面](https://github.com/yyquiet/mothership/blob/main/packages/skills/web/index.tsx) |
| [MCP](../mothership.html#mcp) | 收窄时核对服务引用影响。连接诊断与访问授权分别呈现 | [MCP 页面](https://github.com/yyquiet/mothership/blob/main/packages/mcp/web/index.tsx) |
| [定制 Agent](../mothership.html#agents) | 检查固定依赖及授权缺口；即使扩大范围也可能需要依赖复核。展示警告不代表授予依赖 | [Agent 页面](https://github.com/yyquiet/mothership/blob/main/packages/agents/web/index.tsx) |

## 模型授予扩展，不等于功能可用

模型抽屉回答“哪些安装实例获准访问这个模型”，不回答“这个扩展的所有入口能否执行”。保存不自动分配预算、不授予服务方法权限，也不替其他功能补声明。拟议的[纯主题包](../../issue-86/contract.md)不声明模型用途，不应成为授权候选。

例如，同一扩展有资料浏览和模型问答。撤销问答所需的模型授权后，保留不依赖该模型的浏览入口；问答按宿主返回的[功能状态](../themes/mothership/components.md#扩展功能可用性)展示。不能仅凭一次授权保存结果把整包标为可用或停用。

正式验收分别核对入口关联的[直接能力声明](https://github.com/yyquiet/mothership/blob/main/docs/developer/console-plugin-development.md#功能和能力范围)、实际授权与预算配置、目标模型状态和实时余额。功能预览不预扣额度，不能代替服务端执行检查。授权撤回后，即使旧页面尚未刷新，也不能靠旧状态继续调用。

## 状态转换与退出

- 打开 → 读取主体 → 编辑草稿 → 校验 → 必要时预览并复核 → 提交一次 → 成功后回到原位置。生产可在抽屉内承载领域复核；独立的二次确认垂直居中，不叠工作抽屉。
- 从“全部”改为“指定当前全部”仍会丢失未来覆盖范围。通过用户或扩展撤销也可能收窄。必须以业务差异和实际影响判断，不用人数增减猜。
- 继续编辑、取消复核或检查失败时保留草稿。脏表单关闭遵循[离开保护](../foundations/interaction.md)。提交冲突不能借用刷新后的版本强行写入；明确提示核对最新结果。失败展示结构化原因，保留安全的重试入口。
- 成功后列表、档案摘要和再次打开时的值一致。切换到别的资源类型，前一个资源的勾选不能串入。不得把保存成功文案写成“所有成员均可使用”。

## 同状态评审脚本

分别打开四个样本，每轮从同一组织和同一初始范围开始。先截“当前授权”，再改指定组织、添加个人，检查变更摘要与取消。重新打开，撤销原范围，核对影响、继续编辑、最终保存；随后验证手机底栏和返回焦点。额外检查模型的扩展撤销、Agent 的依赖不足、Skill / MCP 的被引用影响。

保存、放弃和选择可在 HTML 演示；版本冲突、真实依赖预览、失权、网络失败、重试和双语必须在正式环境另验。浏览器回归入口见[控制台权限测试](https://github.com/yyquiet/mothership/blob/main/app/web/src/__tests__/permissions.browser.mjs)。
