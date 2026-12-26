# Issue #86 · 主题声明契约与资产安全

[架构总览](README.md) · [运行与验收](lifecycle.md) · 本页保留评审背景，示例已按精简后的视觉契约更新。可打包源码见[母舰主题](../../orbital-theme/README.md)，当前字段与预算以目标宿主的 [主题扩展规范](https://github.com/yyquiet/mothership/blob/main/docs/developer/theme-extension.md) 为准。

## 1. 包形态

控制台扩展通过 `contributes.theme` 声明视觉配置。首版一包一主题，复用扩展稳定键、版本、宿主范围和安装身份；不允许同包混入 `appearance`、业务页面、挂载项、服务、操作、任务、目录或资源。这样换主题不会停掉同一个企业包里的其他业务。原有品牌与业务混合包仍按当前宿主的业务扩展契约处理，不因含品牌而享受纯主题的例外。

### 纯主题包的校验边界

- **作者声明与归档清单都只接受白名单。** [源码声明](https://github.com/yyquiet/mothership/blob/main/packages/console-sdk/src/declaration.ts)将 `contributes` 展开到清单；[清单校验](https://github.com/yyquiet/mothership/blob/main/packages/console-sdk/src/manifest.ts)在基线版本只允许有代码入口、品牌或目录的包。首版已在两处识别独立的主题分支，并在宿主加载时复验，不能用空 `appearance` 或占位脚本凑入口。
- **禁止业务能力。** 除入口和其他贡献外，还要检查[外层字段](https://github.com/yyquiet/mothership/blob/main/packages/console-sdk/src/definitions.ts)：主题不得声明 `features`、`capabilities` 或 `services`，不提供或消费服务，不申请模型、存储、调度或后台方法授权。遇到混入的声明直接拒绝，不静默剥离。静态资产由宿主管理，不是扩展文件空间。
- 图片与色板不授予业务能力。安装、修改策略与读取受限资产仍由宿主按身份和权限检查。

### 可以打包的样例

[extension.ts](../../orbital-theme/extension.ts) 引用同目录的 [theme.ts](../../orbital-theme/theme.ts)。在主题目录搭配完整的色板、尺寸和静态图片使用以下入口。构建与更新步骤见[主题说明](../../orbital-theme/README.md#开发与测试)。

```ts
import { visualTheme } from "./theme";

export { visualTheme };

export default {
  key: "orbital-theme",
  name: "母舰 · Orbital",
  version: "1.5.0",
  host: "^2.2.0",
  contributes: { theme: visualTheme },
} as const;
```

- 包键定位同一主题，版本与摘要定位不可变制品。宿主范围、归档格式、主题 API 和目标端能力分别检查。
- 必须声明两套完整色板和尺寸。自动模式选择浅色或深色。图片和两个目标端开关可选。未知字段、旧版布局选择或译文覆盖均会被拒绝，须递增版本并重新打包。

## 2. 视觉能力与非目标

| 主题提供 | 宿主与业务页面负责 |
| --- | --- |
| 配色、字体预设、字号、间距、控件高度和圆角 | 检查数值范围与色对对比度，映射到组件和浮层 |
| 舷窗、七类资源各一张插画和十个图标遮罩 | 按语义使用素材，缺图时仍保留操作和说明。列表顺序不影响装饰 |
| 登录和受管工作台的目标端开关 | 登录只取公开色板、字体及尺寸。工作台投影仅含色板、字体、版本与可选的 `scene` |

导航分组、操作入口、工具栏、分栏、独立表格、抽屉和移动端适配由宿主统一维护。业务页面、DSH 和独立插件各自提供译文。主题不接收脚本、HTML、任意 CSS、远程依赖或业务数据。

## 3. 开发资料与运行制品分离

| 位置（建议） | 内容 | 是否提供给运行时 |
| --- | --- | --- |
| 作者项目 `design/` | 总纲、字阶、几何、色彩、动效、插画、组件状态、正反例 | 否，供评审与开发查阅 |
| 作者项目 `preview/`、`SKILL.md` | 视觉手册、截图、开发 Agent 指引 | 否，不随安装自动注册或执行。示例预览只在开发环境查看 |
| `manifest.json` | SDK 将静态声明展开至 `manifest.theme`，内嵌图片 | 预检和激活后，按端投影获准字段 |
| `contracts.json` | 空操作和服务契约 | 归档校验 |

建议让作者在同一版本发布中附带设计资料和示例，但安装 ZIP 只有白名单运行数据。管理页预览由宿主用内置假数据、已校验参数和受控组件渲染，不打开包里的 HTML，不读取真实租户数据，不自动切换平台主题。

## 4. 归档与校验顺序

1. SDK 使用[确定性格式 2](https://github.com/yyquiet/mothership/blob/main/packages/console-sdk/src/archive.ts)打包上述两个文件。主题 ZIP 不带可执行入口、独立图片目录或字体文件。
2. 预检和激活时复核字段与素材。最多 18 张内嵌 PNG 或 WebP，最长边 2048 像素，总像素不超过 16,777,216，解码后合计不超过 1 MiB。原始 SVG 仅用于作者侧生成遮罩。
3. 公开登录、受管工作台和独立应用分别遵循[各端边界](targets.md)。相同包键和版本、不同摘要的制品会被拒绝。
4. 宿主按身份、策略和生效代次复核。客户端仅在本次交接仍保留有效图片且摘要命中时复用，不能将其他账号的内容用作回退。

## 5. 失败行为与契约测试

| 样例 | 预期 |
| --- | --- |
| 符合当前宿主契约的格式 2 纯品牌包、混合企业包 | 不因引入主题额外补字段或重打包；保持部署品牌互斥，业务能力仍逐入口校验 |
| 不符合 SDK 2.0 功能授权规则的历史混合包 | 不因含品牌而放行。保留包键、递增版本、修正声明并重新打包 |
| 主题夹带业务功能、文件空间或服务绑定，或伪造纯声明入口 | SDK 构建、宿主预检和启动加载均拒绝；不创建 Worker，不授予能力 |
| 主题含 `web.mjs`、远程字体、原始 HTML、未申报文件 | 预检拒绝，预览不执行内容，不改变当前版本 |
| 两种模式之一缺必需色对、使用已移除的声明 | 指出安全的字段位置与失败类别；不借另一套主题补齐 |
| 登录目标引用非公开图片、清单与实际摘要不符 | 拒绝发布；匿名请求不可借路径获取候选资产 |
| 旧 DSH 不支持完整舷窗，制品本身合法 | 仅降级工作台增强，控制台可继续使用；管理预览标明实际覆盖范围 |
| 运行中单个非关键装饰加载失败 | 保留可读文本、标准图标或无插画布局；关键令牌失败则整套回退，不展示半套混合主题 |

格式 2 只说明归档编码，不能证明业务声明兼容。历史包回归需覆盖间接引用 `features.*`、模型调用未关联对应用途、任务缺调度依赖、文件读写缺空间依赖四类拒绝，见[功能和能力范围](https://github.com/yyquiet/mothership/blob/main/docs/developer/console-plugin-development.md#功能和能力范围)与[现行升级说明](https://github.com/yyquiet/mothership/blob/main/docs/operations/console-extensions.md)。

实现时先核对既有错误目录和 API 规范；不得在本设计中虚构已注册的错误码、HTTP 入口、命令或权限键。SDK 与宿主两端使用同一组正反例验收。
