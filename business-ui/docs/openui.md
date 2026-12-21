# OpenUI 适配器与模型围栏

Business UI 提供两条独立的渲染路径：模型输出的 `openui` Markdown 围栏，以及安装的业务包注册的 `openui` v1.0 声明式配置。两者不共享权限、绑定、字段命名空间或动作能力。

## 模型围栏

让模型生成如下围栏（复制围栏内容到会话回复即可；模型需要知道组件签名）：

````markdown
```openui
root = Card("月度核对", [summary, sales, trend, pick])
summary = Table("订单明细", ["月份", "订单数"], [["一月", 24], ["二月", 31]])
sales = BarChart("订单数", ["一月", "二月"], [24, 31])
trend = LineChart("变化趋势", ["一月", "二月", "三月"], [24, 31, 28])
pick = Form("查看偏好", [Select("地区", ["华东", "华北"]), Checkbox("包含归档")])
```
````

语法为 **OpenUI Lang 的受限本地声明式子集**：一条换行分隔的 `名称 = 值` 语句可以定义组件、字面量或引用；必须有 `root`，命名引用可前向引用但不能循环。支持 JSON 双引号字符串、有限的数字、布尔值、`null` 和数组。没有对象字面量、注释、单引号字符串、运算符、变量求值或内置函数。不承诺兼容任意 OpenUI Lang 文档或上游组件库。首版使用本地解析器；未运行外部解析包，避免其动作运行时与遥测路径，也无需额外运行时依赖。

| 组件 | 参数与功能 |
| --- | --- |
| `Card(title, children)` | 有标题的容器；`children` 是组件数组 |
| `Stack(children)` | 顺序排列组件 |
| `Heading(text)`、`Text(text)` | 纯文本，不解析 HTML 或 Markdown |
| `Table(title, columns, rows)` | 表头字符串数组，行是同宽的二维字面量数组；列排序、每页 15 行；单元格允许字符串、数字、布尔值和 `null` |
| `BarChart(title, labels, values)` | 单序列水平条形图，支持正负值，显示精确值及数据表 |
| `LineChart(title, labels, values)` | 单序列折线图，按标签顺序等距排列；键盘聚焦或点击数据点查看值，并提供数据表 |
| `Form(title, fields)` | 本地选择表单，`fields` 仅允许 `Select` 和 `Checkbox` |
| `Select(label, options)`、`Checkbox(label)` | 字符串选项数组或布尔状态，输入只保存在本卡片内存中 |

模型表单故意**没有**自由文本、密码、账号输入、文件选择、提交按钮、事件回传或网络请求。“本地选择”不会自动改变业务数据、发送聊天或调用工具，排序、分页、选择的状态只在当前卡片有效。模型文本可以描述任意内容，但没有链接、图片、HTML 属性、任意样式、脚本、工具与业务动作能力；仍应将模型文本视为不可信内容，不能当作业务身份或可信业务事实。

### 资源限制

解析前限制原始内容和语法结构；命名引用按展开后的节点数和深度再次限制，然后校验组件参数及数据形状。流式内容最多约每 120 毫秒合并发布一次；结束与首次超限立即发布。未完成/不合法的程序显示安全的纯源文本；流式期间先显示合法的完整树（如果有），但禁止修改本地输入。过长源码最多保留前 24,000 个 UTF-16 代码单元作为回退，尾部不执行、不继续解析。发生异常只影响当前卡片。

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

## DSH 围栏接入与位置限制

在 `@deepseek-ai/dsh-client-ui-chat@0.2.2-rc.5` 的包内源码 `src/client/chat/ChatView.tsx` 中，围栏通过 `renderSlot('conversation.chat.markdown.fence', fence, {entryKey: fence.lang, children: ...})` 分派；`src/client/contract/slots.ts` 定义该 HOC slot 的 scope 为 `session`，`src/client/fence/register.ts` 提供按语言注册的实例。`src/client/chat/register-node-renderers.ts` 也示范了 session-scope entry 的 `inject: (sessionId) => (...)`。

本插件仅注册 `conversation.chat.markdown.fence` 的 `openui` key，其他 Markdown 原样交给宿主。围栏 owner 没有可验证的消息节点 ID 或围栏序号。即使 `meta` 里碰巧存在某个字段，也不用于猜测身份；不从 DOM 或内容哈希反推来源。同样内容的两个挂载各自分配 ID，流式更新仍使用原挂载 ID；源实例引用内容变化时不改变键。使用 session-scope 的可信 `sessionId` 进行会话隔离，若未提供有效的会话标识，就降级为挂载期内嵌视图，不使用引擎展开。

会话内嵌、侧栏、全屏通过 [引擎契约](./contract.md) 的同一 `Card`/实例及 `setState` 实现。具备宿主 session 标识且原围栏挂载仍有效时，置于不同位置的组件可以重挂载而复用排序、分页与选择状态。原围栏真正卸载时调用 `handle.release(source)` 作废该实例并关闭展开视图；再次挂载会分配新 ID，**不保证原消息被虚拟列表卸载、折叠、切换、刷新、重连后恢复模型卡片状态**。这是目前已识别的宿主缺口，而不是稳定来源 ID 的实现。真实宿主的强制卸载、展开与返回焦点仍需 M0 浏览器测试，不能用上述源码分析或单元测试替代。

## 可信业务包配置

安装且启用的业务包在注册视图时指定 `renderer: { id: 'openui', version: '1.0' }`，传入受信任的 `configuration`，并提供自己的 `readablePaths`、数据校验器和受控动作。配置不从会话围栏读取。例如工单包可注册以下字段：

```json
{
  "schemaVersion": "1.0",
  "view": "ticket.detail",
  "renderer": "openui",
  "source": "ticket.reference",
  "fields": [
    { "component": "Text", "bind": "ticket.currentAssignee", "label": "当前处理人" },
    { "component": "Select", "field": "assigneeId", "options": "ticket.availableAssignees", "required": true, "label": "接手人" },
    { "component": "Textarea", "field": "reason", "required": true, "label": "转派原因" }
  ],
  "actions": [{ "action": "ticket.transfer", "label": "确认转派" }]
}
```

适配器支持 `Text`（只读标量绑定）、`Select`（`{value,label}[]`）、`Input` 与 `Textarea`。注册先由引擎验证版本、配置与当前业务视图是否匹配，`bind`/`options` 是否在明示的 `readablePaths` 中、`field` 是否为已注册动作字段、动作是否已注册。适配器进一步限制 32 个字段、8 个动作、200 个候选项/选择框、8,000 个代码单元/文本值或草稿，并拒绝未知字段、非法路径、重复选项及加载不匹配的数据。只读取数据对象的自有属性、不执行表达式。

受保护的快照由引擎根据业务包的可信加载器获取。视图只通过 `setField` 更新草稿，通过 `requestAction` 请求引擎进入确认；`required` 和选项校验用于输入提示，不能放宽动作参数校验。业务服务仍逐次鉴权、检查工单版本与接手人资格。视图不保存凭据，不直接调用业务服务，不展示已过期数据。当当前来源不可写、快照没有允许动作或提交尚未结束时禁用编辑。模型模仿这段 JSON、包名或动作名没有注册能力，即使文本拼写相同也只能作为模型内容展示或失败回退。

## 自动测试与待验证事项

在插件目录执行 `npm ci --ignore-scripts`、`npm run typecheck`、`npm test`。`test/openui.test.ts` 覆盖声明式解析、临界限制、循环/引用膨胀、危险语法拒绝、同内容挂载隔离、流式引用变化、声明模板路径与候选人校验；`test/openui-render.test.tsx` 通过实际 React 服务端渲染和模拟 slot 注册，检查表格/图表/表单标记、文本逃逸、非 OpenUI 原样保留、缺失 session 标识的降级、适配器注销、可信模板动作及失权状态。两组测试共 10 项，在隔离目录使用引擎的 TypeScript 配置和依赖通过；不是目标工作台、浏览器或宿主安装验证。

另在临时目录以实际引擎及 React 渲染器构建静态浏览器夹具，用模拟 slot 与侧栏宿主承载两份相同模型围栏。实测第一张选择地区、勾选选项、按数量排序后，移到侧栏及全屏仍保留输入和排序，第二张仍保持初始状态；退出全屏回侧栏，强制卸载第一张时侧栏关闭，再挂载后恢复初始状态。检查了浅色模式条形图和折线图的实际显示；单序列标记色在白色/深色参考表面通过对比度检查。这是**独立夹具**验证，不是 DSH 工作台验证，未覆盖真实宿主位置管理或主题变量。夹具及截图未入库。

在隔离 DSH Web 中另行验证了流式围栏与普通 Markdown 混排、同内容两个表单独立交互和内嵌直接全屏再返回。范围及复现方法见[联合验收](acceptance.md)。真实虚拟列表强制卸载、物理设备和极限数据的渲染成本仍需单独验证。
