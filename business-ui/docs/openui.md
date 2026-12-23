# OpenUI 适配器与模型围栏

Business UI 提供两条独立的渲染路径：模型输出的 `openui` Markdown 围栏，以及安装的业务包注册的 `openui` v1.0 声明式配置。两者不共享权限、绑定、字段命名空间或动作能力。

## 模型围栏

启用插件即注册 `openui-views`，通过 DSH 原生技能目录供模型按需调用，无需用户先加载，不注册系统提示。渲染已有围栏不依赖技能。用户输入里的代码、示例外层的 Markdown 代码块和原版模式都不会触发本插件的模型视图。

来源：[LangChain Open SWE 的 openui-views](https://github.com/langchain-ai/open-swe/tree/b606122053bb48be04a2d63e8dbd6b153b0d64aa/mda/skills/openui-views)，随包保留[未修改的原件](../skills/openui-views/SKILL.md)及 [MIT 许可](../skills/openui-views/LICENSE)。宿主注册时从原件选取展示决策、真实数据和指标标注规则，搭配下方从「会话组件」到「资源限制」的本地契约，不使用上游的语法或组件目录。无需远程下载、外部网关或 API Key。

### 会话组件

需要比较、查看趋势、排序或筛选时，优先用能回答问题的最简单视图。单张图可以直接作为根组件，多项内容可用 `Stack` 或 `Card` 组合。

直接在助手回复中输出独立的 `openui` 围栏，结束标记独占一行。不要套外层代码块或创建文件。示例仅说明格式，按实际请求选择组件，用用户提供或已核实的数据替换示例值。

````markdown
```openui
root = Card("月度核对", [summary, sales, trend, pick])
summary = Table("订单明细", ["月份", "订单数"], [["一月", 24], ["二月", 31]])
sales = BarChart("订单数", ["一月", "二月"], [24, 31])
trend = LineChart("变化趋势", ["一月", "二月", "三月"], [24, 31, 28])
pick = Form("查看偏好", [Select("地区", ["华东", "华北"]), Checkbox("包含归档")])
```
````

语法为 **OpenUI Lang 的受限本地声明式子集**：

- 用换行分隔 `名称 = 值` 语句，每个名称只定义一次。名称由 1–64 个英文字母、数字或下划线组成，不能以数字开头，不能使用组件名、`true`、`false`、`null`、`__proto__`、`prototype` 或 `constructor`。
- 必须定义 `root`，解析后为一个非表单字段的组件。其余定义必须由 `root` 直接或间接引用。可以前向引用；未使用的语句、未定义的引用或循环引用都会拒绝整个围栏。
- 只用下表中的组件，按签名顺序传入位置参数，不写参数名。值可以是组件、引用、JSON 双引号字符串、有限的数字、布尔值、`null` 或数组。没有对象字面量、注释、单引号字符串、运算符、变量求值或内置函数。

| 组件 | 参数与功能 |
| --- | --- |
| `Card(title, children)` | 有标题的容器；`children` 是组件数组 |
| `Stack(children)` | 顺序排列组件 |
| `Heading(text)`、`Text(text)` | 纯文本，不解析 HTML 或 Markdown |
| `Metric(label, value, tone)` | 非空指标名称、数值或非空字符串、状态语义；相邻指标并排，空间不足时换行 |
| `Status(text, tone)` | 非空状态文字及状态语义；与指标共用 `neutral`（中性）、`success`（正常）、`warning`（注意）、`danger`（风险），不接受任意颜色 |
| `Table(title, columns, rows)` | 至少一列，表头是字符串数组，行是同宽的二维字面量数组；单元格允许字符串、数字、布尔值和 `null`。按列排序，内嵌每页 5 行、展开每页 15 行，可按当前排序复制全部行 |
| `BarChart(title, labels, values)` | 单序列水平条形图，支持正负值，显示精确值及数据表。历史消息的第 4 参数 `"horizontal"` 与省略相同，不支持其他方向 |
| `LineChart(title, labels, values)`、`ColumnChart`、`AreaChart` | 单系列折线图、柱状图、面积图；与横条图相同，传入等长的字符串标签和数字数组 |
| `PieChart(title, labels, values)`、`DonutChart` | 饼图、环图；非空且唯一的标签与非负值一一对应，最多 32 项 |
| `StackedBarChart(title, labels, series, rows)`、`MultiLineChart` | 堆叠柱状图、多系列折线图；1–12 个非空且唯一的系列名，每个系列一行，每行按横轴标签顺序填数值，合计最多 80 点 |
| `FilterTable(title, columns, rows, filterColumn, flagColumn, flagValue, labelColumn, valueColumn)` | 同一份数据的下拉筛选、复选筛选、明细表和水平条形图。只认明确提供的列名，不关联其他表单、表格或图表 |
| `Form(title, fields)` | 本地选择表单，`fields` 仅允许 `Select` 和 `Checkbox` |
| `Select(label, options)`、`Checkbox(label)` | 只能作为 `Form` 字段。下拉选项至少一个，均为非空且唯一的字符串；复选框只传标签。输入只保存在本卡片内存中 |

模型表单故意**没有**自由文本、密码、账号输入、文件选择、提交按钮、事件回传或网络请求。“本地选择”不会自动改变业务数据、发送聊天或调用工具，排序、分页、选择的状态只在当前卡片有效。模型文本可以描述任意内容，但没有链接、图片、HTML 属性、任意样式、脚本、工具与业务动作能力；仍应将模型文本视为不可信内容，不能当作业务身份或可信业务事实。

### 联动筛选示例

需要用选择结果同时改变表格和图表时，用一个 `FilterTable`，而不是在普通 `Form` 旁放一个 `Table`。例如，让助手输出：

````markdown
```openui
root = Card("交付核对", [Metric("全部订单", 3, "neutral"), Metric("逾期订单", 1, "warning"), Status("请先核对逾期订单", "warning"), orders])
orders = FilterTable("客户交付", ["客户", "地区", "进度", "件数"], data, "地区", "进度", "逾期", "客户", "件数")
data = [["甲厂", "华南", "正常", 12], ["乙厂", "华南", "逾期", 7], ["丙厂", "华北", "正常", 5]]
```
````

- 列名必须非空、唯一。四个 `Column` 参数是已有列的准确名称，不是序号、表达式或路径。`filterColumn` 单元格用非空字符串，选项按首次出现顺序去重；`flagColumn` 单元格用字符串，勾选时只保留与非空字符串 `flagValue` 完全相等的行。两个条件同时生效。
- `labelColumn` 是非空文本或数字，`valueColumn` 是数字（不是带单位的文本）。每行对应一个条形，不推断汇总、单位、阈值或关联键。图表使用全部筛选结果，表格翻页、排序不会删减或重排图表。更改筛选会回到第一页、清除旧数据点选择，保留排序。

### 资源限制

围栏必须显式闭合。流式回复会先显示已到达的正文和生成提示，不会执行看似完整但仍未闭合的程序。闭合后先限制源码长度和语法结构，再按展开后的节点数量和深度限制引用，校验组件参数及数据形状。通过校验后才显示卡片，生成期间禁止修改本地输入。复制回复时跳过模型卡片的程序，保留普通代码示例。

已知子组件的参数数量、类型或列映射错误时，只在它的位置显示提示，保留其他合法组件。根组件参数无效、围栏未闭合、语法错误、未知组件、动作调用、无效引用或任何资源超限都会拒绝整个围栏，不输出源程序，不影响其余正文。即使错误组件被替换，原参数和引用仍计入资源限制。`FilterTable` 同时占用一张表、一张图和两个表单字段，按未筛选的数据计数（最多 80 行、40 个不同筛选值）。

| 项目 | 上限 |
| --- | ---: |
| 源码长度（UTF-16 代码单元） | 24,000 |
| 语法值与展开值数量（各自限制） | 2,500 |
| 定义语句及展开组件数量（各自限制） | 64 |
| 原始及展开结构深度（含数组/引用） | 12 |
| 单字符串长度 | 1,000 |
| 数值绝对值 | 10^15 |
| 单表行/列 | 100 / 10 |
| 全卡片表格单元格总数 | 2,500（同时受展开值上限约束） |
| 单图/全卡片图表数据点 | 80 / 200 |
| 本地表单字段总数、每个选择选项数 | 16 / 40 |

不使用一般表达式解释器，引用展开具有显式数量和深度限制；不接受查询、变更、函数调用（除组件调用外）、条件表达式、循环、动态组件、原型属性或任意数据绑定。

## 正文接入与位置限制

Business UI 正文只在助手文本中处理语言标识为 `openui` 的 Markdown 围栏，支持反引号和波浪号，语言标识不区分大小写。显示围栏语法示例时，像本文一样使用更长的外层代码围栏。普通 Markdown 表格也可使用表格卡片，无需写成 OpenUI，不显示模型 OpenUI 声明。建议把模型卡片写作独立块，引用式链接与定义放在同一段 Markdown 中，不要让列表或脚注跨越卡片。

`registerOpenUI(api)` 注册声明式适配器与只读模型视图，返回正文可用的 `Fence` 和 `dispose()`；不注册 `conversation.chat.markdown.fence`。切回原版后由 DSH 显示原始消息，不再显示模型卡片。

会话、助手文本块键和块内 OpenUI 围栏序号共同区分卡片。内容完全相同的两个围栏仍有独立的选择、排序和分页。内嵌、侧栏和全屏共用[引擎契约](./contract.md)中的同一实例；引擎仍保有该来源时，同一来源重新挂载可恢复本地状态。视图数据改变会重置状态。没有可靠会话或块标识时仅在原位置显示，不参与跨位置恢复。状态不写入会话或持久存储，不承诺在切换会话、引擎卸载或重载工作台后恢复。

## 可信业务包配置

安装且启用的业务包在注册视图时指定 `renderer: { id: 'openui', version: '1.0' }`，传入受信任的 `configuration`，并提供自己的 `readablePaths`、数据校验器和受控动作。配置不从会话围栏读取。以下为自有业务包的配置示意，数据源和动作需由接入方[自行注册](integration.md)：

```json
{
  "schemaVersion": "1.0",
  "view": "detail",
  "renderer": "openui",
  "source": "example.ref",
  "fields": [
    { "component": "Text", "bind": "record.name", "label": "名称" },
    { "component": "Select", "field": "category", "options": "record.categories", "required": true, "label": "分类" },
    { "component": "Textarea", "field": "description", "required": true, "label": "说明" }
  ],
  "actions": [{ "action": "example.save", "label": "保存" }]
}
```

适配器支持 `Text`（只读标量绑定）、`Select`（`{value,label}[]`）、`Input` 与 `Textarea`。注册先由引擎验证版本、配置与当前业务视图是否匹配，`bind`/`options` 是否在明示的 `readablePaths` 中、`field` 是否为已注册动作字段、动作是否已注册。适配器进一步限制 32 个字段、8 个动作、200 个候选项/选择框、8,000 个代码单元/文本值或草稿，并拒绝未知字段、非法路径、重复选项及加载不匹配的数据。只读取数据对象的自有属性、不执行表达式。

上例中，`readablePaths` 应包含 `record.name` 和 `record.categories`，`example.save` 的 `fields` 应包含 `category` 和 `description`。受保护的快照由引擎根据业务包的可信加载器获取。视图只通过 `setField` 更新草稿，通过 `requestAction` 请求引擎进入确认；`required` 和选项校验用于输入提示，不能放宽动作参数校验。业务服务仍逐次鉴权、检查对象版本与允许的分类。视图不保存凭据，不直接调用业务服务，不展示已过期数据。当前来源不可写、快照没有允许动作或提交尚未结束时禁用编辑。模型模仿这段 JSON、包名或动作名没有注册能力，即使文本拼写相同也只能作为模型内容展示或失败回退。

## 自动测试与待验证事项

联动筛选示例验收：初始应有 3 行、3 根条形。选择「华南」剩甲厂、乙厂，勾选只看逾期后，表格和图表都只剩乙厂 7 件。切到侧栏、全屏并返回，选择和结果应一致。保持勾选改选「华北」，应显示无匹配提示且不保留旧图表；取消勾选后仅显示丙厂 5 件。顶部两项指标始终是全量值。

在插件目录执行 `npm ci --ignore-scripts`、`npm run typecheck`、`npm test`。仅运行 Markdown 与 OpenUI 用例可执行：

```sh
node --import tsx --test test/markdown.test.tsx test/openui.test.ts test/openui-render.test.tsx
```

- `test/markdown.test.tsx`：混排顺序、示例代码、围栏闭合、复制内容、错误隔离与适配器不可用时的显示。
- `test/openui.test.ts`：注册技能的说明和示例解析、历史横条图、局部回退与来源重验、列映射、语法与资源限制、引用膨胀、危险语法拒绝、同内容不同来源隔离、声明模板路径与候选项校验。
- `test/openui-render.test.tsx`：指标、状态、联动筛选与空结果、跨位置状态渲染、表格、图表、表单、转义、流式禁用输入、无效程序不挂载、只读来源、适配器注销、可信模板动作及失权状态。

浏览器范围及复现方法见[引擎验收](acceptance.md)。仅凭组件测试不能确认真实工作台中的侧栏、全屏、焦点恢复或历史前插行为。
