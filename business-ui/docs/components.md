# Business UI 组件库

**一套入口、一套交互行为。** 可信业务包从 `api.controls` 或 `ViewProps.controls` 取组件。引擎统一使用 [Radix Primitives](https://www.radix-ui.com/primitives/docs/overview/introduction)，库中没有的能力在引擎内封装。主题、装饰、卡片层级和展示顺序可按[视觉规范](design-system.md)定制。无需给业务包安装 Radix、导入其他 bundle 或另建一套控件。

## 基础组件 1.0

安装引擎 `0.2.5` 后，注册前检查 `api.controls?.version === '1.0'`。能力缺失时不接管正文，保留普通文件和公开回复。组件由引擎注入受信任的视图与访问面板；模型只能使用 [OpenUI 白名单](openui.md)，不能直接调用本接口。类型见 [BusinessControls](../src/contract.ts)，实现见[基础元素](../src/basic.tsx)和[交互组件](../src/controls.tsx)。

| 组件 | 统一实现 | 约定 |
| --- | --- | --- |
| `Button` | Radix Primitive.button | 默认 `type="button"`；提交表单显式写 `type="submit"`。支持 `disabled`、可读名称、按下状态等按钮属性。 |
| `Input`、`Label` | Radix Primitive.input / label | 文本、搜索、字段标签等。使用原生输入事件，不用 Input 模拟其他已有控件。 |
| `Textarea` | 引擎封装多行输入 | 使用 `value`、`onChange`、`maxLength`，业务校验仍由动作契约负责。 |
| `Select` | [Radix Select](https://www.radix-ui.com/primitives/docs/components/select) | 模型表单、联动筛选和可信业务视图共用。`options` 提供唯一非空 `value` 与可读 `label`；`value` 为空表示未选。`placeholder` 默认「请选择」，筛选可设为「全部」；选回占位项回调空串。支持 `required`、`disabled`。 |
| `Checkbox` | [Radix Checkbox](https://www.radix-ui.com/primitives/docs/components/checkbox) | `checked` 和 `onCheckedChange(boolean)`，子内容为可读标签；整块可按，支持空格键。 |
| `Popover` | [Radix Popover](https://www.radix-ui.com/primitives/docs/components/popover) | 用 `trigger` 传入一个可接收 ref 的按钮，`label` 描述浮层，子内容为说明或轻量交互。由库处理定位、避让、Esc、外部点击和焦点返回，不另写浮层定位。 |
| `Collapsible` | [Radix Collapsible](https://www.radix-ui.com/primitives/docs/components/collapsible) | `trigger` 为标题内容，默认折叠；处理过程使用此组件。 |
| `Dialog` | [Radix Dialog](https://www.radix-ui.com/primitives/docs/components/dialog) + 浏览器顶层 | 挂载即打开，`label` 为可读标题，`onClose` 负责撤下组件；全屏和图片灯箱通过 `asChild` 复用原生顶层，避免被宿主移动侧栏遮挡。业务写入仍走引擎确认。 |

### 自适应交互

输入、排版和展示位置相互独立。引擎按主指针、触摸和悬停能力判断输入；触控与精细指针并存时按最近的指针或键盘选择弹层，固定导航按主指针展示，不在按下时替换按钮。小触屏指触控交互且视口宽不足 768px，或触控横屏宽不足 960px 且高不足 480px。卡片本身变窄不代表用户换了设备。

| 用途 | 桌面、宽平板 | 小触屏 |
| --- | --- | --- |
| `Select` | 锚定下拉 | 底部单选，点选即关闭，关闭或取消保留原值 |
| `Popover` | 锚定气泡 | 80 字以内的纯字符串仍为气泡；长说明或操作组从底部打开。可声明 `presentation="hint"` 或 `"panel"` 指明用途 |
| `Dialog` | 居中 | 默认样式下，带表单、文本框的内容全屏，简单确认居中；可显式指定 `presentation="form"` 或 `"confirm"`。自定义 `className` 时由调用方提供面板外观和关闭入口 |
| `BottomSheet` | 居中贴底，最大宽 600px | 贴底，保留安全区与关闭按钮，内容独立滚动。传 `label`、`onClose` 和子内容；操作菜单可放多个 `Button`，写入仍须引擎确认 |
| 业务详情 | 保留侧栏、全屏 | 查看详情直接进全屏，返回原卡；图片预览也使用全屏 |

`BottomSheet`、`DataTable` 是 1.0 的可选能力。注册前分别检查是否存在，不只看版本。数据分块加载失败时不提供 `DataTable`。新能力供可信代码使用，不扩展模型语法。

`DataTable` 示例：`<DataTable path="orders" columns={columns} rows={rows} compactLayout="auto" state={state} setState={setState} position={position} />`。每张表使用独立稳定的 `path`，列名用字符串数组，每行按列顺序提供等长的标量数组；排序、方向、页锚点存入该路径下的 `sort`、`direction`、`page`。提供 `disabled` 禁用操作。

- 容器不足 480px 时，`list` 按记录排列字段，`table` 保留横向比较。默认 `auto` 在至少两列含非数字文字且纯数字列不足两列时用列表；数值、百分比和千分位仍按数值判断。480px 起恢复表格，不重置排序。列表顶部仍可点列名排序。
- 联动 `FilterTable`、图表附表固定为表格。业务包需要跨行比较时显式选 `table`。

### 受控视图示例

下例放在已注册的原生视图中，筛选条件跟随同一业务实例。`state` 适用于分页与筛选，`draft` / `setField` 用于已注册的动作字段。视图自行根据筛选值更新本地列表，或按契约调用 `refresh()`；控件不会自动发起业务请求。

```tsx
function Filters({ controls, state, setState }: ViewProps) {
  if (!controls) return null
  const { Button, Label, Select, Checkbox, Popover } = controls
  return <div className="order-filters">
    <Label>班次
      <Select label="班次" placeholder="全部"
        options={[{ value: 'day', label: '早班' }, { value: 'night', label: '晚班' }]}
        value={String(state.shift ?? '')}
        onValueChange={shift => setState({ shift, page: 0 })} />
    </Label>
    <Checkbox checked={state.onlyIssues === true}
      onCheckedChange={onlyIssues => setState({ onlyIssues, page: 0 })}>仅异常</Checkbox>
    <Popover label="筛选说明" trigger={<Button>说明</Button>}>只影响本卡片。</Popover>
  </div>
}
```

`Select` 的触发器为 `combobox`，展开后是 `listbox` 和 `option`，不使用 `selectOption()`。通过组件回调读取真实业务值，不读取内部 DOM 或 Radix 编码值。锚定菜单与底部面板都挂到当前活动弹窗或页面内；Esc 先关闭最上层，返回触发点。底部选单支持方向键、Home、End 和 Enter。

## 原型与组件对照

下表中的源码是维护入口，不是业务包的运行时导入路径。除明确标注的契约入口外，组件、类名和 DOM 层次均为引擎内部实现。

| 原型组 | 首选模式与维护入口 | 使用边界 |
| --- | --- | --- |
| 1 信息字段 | [BodyMarkdown](../src/markdown.tsx) + [Copy](../src/copy.tsx) | 同一对象的少量键值对用字段网格；名称在上，值在下。字段复制只取值。重复记录用表格，叙述和复杂 Markdown 保留原文。 |
| 2 数据表 | [Markdown 表格](../src/markdown-table.tsx) + [Table](../src/data-table.tsx) | 排序放表头，标明 `aria-sort`；行数、翻页和复制放底栏。通用表内嵌 5 行、展开 15 行，复制全部匹配行的 TSV，不只复制当前页。业务专表可按实际查询分页，不套用此行数。 |
| 3 图片画廊 | [ImageCard](../src/image-card.tsx) | 真实会话图片才进画廊。单图宽至多 320，多图默认 4:3、间距 8；预留加载与失败位置。灯箱支持缩放、前后切换和 Esc。模型路径不是图片授权。 |
| 4 文件交付 | [FileCard](../src/file-card.tsx)；交付物贡献使用 `input.FileCard` 和 `input.openFile` | 文件类型图标、名称、可选路径、打开或预览。列表按约 260 宽自适应，间距 8；窄于此值不能溢出。自有业务视图接在原文件入口后，不再造下载卡或丢失原文件。 |
| 5 OpenUI | [ModelOpenUI](../src/openui-view.tsx) + [单系列图](../src/single-chart.tsx)和[多系列图](../src/multi-series-chart.tsx) | `Metric` 表示关键数值，`Status` 表示状态。`Form` 只做本地选择，联动用同一数据源的 `FilterTable`。图表保留单位、精确值与数据表。流式、未闭合、参数错误按围栏规则降级，绝不赋予业务动作。 |
| 6 混合实景 | [Transcript](../src/flow.tsx)、[ReplyStatus](../src/reply-status.tsx)、[视图容器](../src/ui.tsx) | 引擎统一提供回复外框和处理过程。唯一可信匹配可用专属 `layout` 重排卡内展示，完整呈现 `children` 一次。多来源退回通用布局，不自行拼第二条时间线。 |

等待回复时显示 `ReplyStatus`。当前助手开始流式展示正文或图片时收起等待提示；内部推理和隐藏的推荐围栏不算正文。需要用户回答或审批时，优先提示「请在输入区处理请求」。

原型第 6 组中的会话提示通过[事件分类](../src/message-classifier.ts)和 `NoticePill` 渲染。手动整理上下文、重试和长度提示使用中性底，整理失败及执行错误使用错误色。自动重试只在当前轮次等待重试时显示，开始重试、取消或轮次结束后不留提示。按宿主事件类型区分，助手正文出现同样的文字仍按正文处理；自动整理事件和摘要内容不展示。

## 扩展和验收

- `registerContent` 匹配来源，`registerView` 返回有效句柄后用 `handle.Card` 接入标题、展开、占位与返回。允许内嵌其他业务外框和标题。`position` 只改变展示；动作使用 `requestAction`。见[接入指南](integration.md)和[跨包契约](contract.md)。
- 有新需求先查 Radix Primitives。已有能力在引擎封装后暴露语义参数；缺失时新增引擎组件。同步更新接口类型、版本兼容说明、本目录、测试、构建产物和[第三方许可](../THIRD_PARTY_NOTICES.txt)。未列入接口的组件不能假设已经可用。
- 业务包不依赖引擎私有 CSS 类和 DOM 层次。局部样式限定在自己的根节点。独立包不打入另一份 React、React DOM 或 Radix。用[引擎验收](acceptance.md)检查桌面与触屏、切换展示位置、弹层 Esc 与焦点恢复。业务包另测失权及卸载。对照[原型](ui-prototype.html)检查视觉差异。
