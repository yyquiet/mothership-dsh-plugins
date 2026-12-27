# 母舰 · Orbital

适用于 Mothership 控制台、登录页与受管工作台的静态主题。

- 包名：`orbital-theme`
- 版本：`1.5.0`

## 功能

- 控制台使用冷蓝背景、橙色主操作、蓝色链接、资源插画和图标遮罩。主题只提供视觉参数和素材。
- 登录页可使用公开色板、字体和尺寸。受管云端与本地 DSH 可使用明暗色板、字体和舷窗插画。
- 分组导航、分栏或独立表格、手机适配、顶栏、工具栏和抽屉由宿主统一维护。主题切换保留操作入口、筛选、选择和草稿。宿主与插件各自维护原生中英文。

## 安装与使用

使用支持精简视觉声明的宿主，扩展声明范围为 `^2.2.0`，主题接口为 `themeApiVersion: 1`。管理员从「控制台扩展」上传 ZIP、确认安装并重启控制层，核对运行摘要后设置默认或允许成员自选。已运行的主题之间可直接切换。

登录页跟随平台默认，保留部署品牌的 `loginHeading` 和 `loginCopy`。成员个人选择只影响已登录界面。工作台无需重复安装 ZIP。如需定制 Agent 快捷入口、欢迎语和会话署名，单独安装[母舰工作台插件](https://github.com/yyquiet/mothership-dsh-plugins/pull/23)。该插件自带母舰外观，无需安装本主题。

## 配置

[入口](extension.ts)仅声明 `contributes.theme`。[主题参数](theme.ts)包含两套完整色板、字体和尺寸，`targets.login`、`targets.workbench` 均开启。控制台使用以下 18 份静态素材。

| 来源 | 用途 |
| --- | --- |
| [art.ts](art.ts) | `scene` 舷窗和 `model`、`agent`、`skill`、`mcp`、`organization`、`user`、`workspace` 各一张 WebP 插画 |
| [icons.ts](icons.ts) | 以上七类资源以及 `brand`、`module`、`usage` 的十个 `Emblem` PNG 遮罩 |

登录页不接收主题图片，工作台仅接收 `scene`。独立导出应用只保留部署品牌快照。

## 权限与限制

安装与策略管理需要 `extension.manage`。主题不包含运行入口或业务权限。仅允许内嵌 PNG、WebP，最长边 2048 像素，总像素不超过 16,777,216，解码后合计不超过 1 MiB。装饰缺失时保留文字、操作和原生图标。

新版 SDK 严格校验字段。旧版 1.4.0 含已移除的布局、译文和多图声明，不能直接用于新契约。升级时请使用新版 ZIP。回退前核对宿主与主题版本，保留原制品和摘要。

## 开发与测试

在本目录执行 `bun test ../__tests__/themes.test.ts`，检查版本、目标端、字段、素材键、格式、尺寸和总预算。按[分区说明](../README.md)使用目标宿主 SDK 打包并检查深绿与母舰之间的切换。

修改遮罩时先运行 `npm ci`，再运行 `npm run icons`。同时维护 [生成脚本](generate-icons.mjs)与生成的 [icons.ts](icons.ts)。宿主只接收栅格化结果。修改发行内容时同步更新 `package.json`、锁文件、`extension.ts` 和本页版本。

## 分发

将 `MOTHERSHIP_DIR` 设为已安装依赖的目标宿主源码根目录，在本目录执行以下命令。只分发生成的 ZIP，保存 SDK 输出的摘要。不要打包源码、原型、依赖或本地配置。

```sh
src="$PWD"
(cd "${MOTHERSHIP_DIR:?请指定宿主源码根目录}" &&
  bun run extension:pack "$src" "$src/orbital-theme.zip")
```

## 更多文档

[设计总纲](../archive/issue-8/themes/mothership/DESIGN.md) · [控制台原型](../archive/issue-8/mothership.html) · [工作台原型](../archive/issue-8/mothership-workbench.html)

插画取自原型。舷窗为 1920 × 555，资源插画为 360 × 260，Agent 使用橙色舰船。每种资源复用一张图，不按列表顺序分配。
