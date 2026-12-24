# 母舰 · Orbital

适用于 Mothership 控制台、登录页与受管工作台的静态主题。

- 包名：`orbital-theme`
- 版本：`1.4.0`

## 功能

冷蓝背景、橙色主操作、分类全景、档案插画和可随主题变色的图标。控制台采用分组导航、主从列表、分区操作和抽屉。受管工作台使用明暗色板、字体和舷窗。

Brings the [Mothership prototype](../archive/issue-8/themes/mothership/DESIGN.md) to the console with cool blue surfaces, orange primary actions, blue links, master-detail browsing, illustrated headers, and dossier summaries. `theme.ts` exports the static theme, `art.ts` supplies inline scene and resource artwork, and `extension.ts` declares only the theme for host `^2.3.0`. Artwork must use self-contained PNG/WebP data URLs and total no more than 1 MiB decoded.

## 安装与使用

先将控制层和 Web 升级至支持 `^2.3.0` 契约的版本。未升级的环境继续使用不含主题文案的 1.3.0。管理员从「控制台扩展」上传 ZIP、确认安装并重启控制层，核对运行摘要后设置默认或允许成员自选。已运行的主题之间可直接切换。工作台无需重复安装主题 ZIP。

平台默认使用母舰时，登录页显示「欢迎登舰」或「Welcome aboard」。成员个人自选不改变公开登录页。工作台建议搭配[母舰工作台](../../orbital-workbench/README.md) 1.0.9 和支持 `visualTheme.copy` 展示词条白名单的受管运行包。未安装插件或运行包未传递 `themeKey` 时，不显示母舰欢迎区。已识别母舰主题但未下发有效覆盖时，显示插件内置译文。旧运行包若已支持文案覆盖，也可能显示自定义欢迎语；要启用新的白名单限制，需同步升级运行包。

## 配置

`theme.ts` 提供明暗色板、尺寸和布局，`targets` 显式开启登录页与受管工作台。部署品牌优先，独立导出应用只保留品牌快照。

[copy.json](copy.json) 随主题内联，不单独安装。`console` 覆盖登录标题 `identity.welcomeBack`；`workbench` 使用完整命名空间 `mothership.orbital`，展示事件的 `name` 为空时用 `hello`，否则用 `welcome`（保留 `{name}`；宿主优先传姓名，缺失时回退到邮箱）。两端同步维护 `zh-CN` 和 `en-US`。宿主只允许显式登记的展示词条。此包仅声明以上三个欢迎词条，不覆盖任何操作、身份输入或状态。

## 权限与限制

安装与策略管理需要 `extension.manage`。主题不包含运行入口或业务权限。登录页不接收图片。静态图片仅允许 PNG 和 WebP，最长边 2048，合计不超过 1 MiB。

## 开发与测试

从 1.3.0 起用 `custom` 和静态图标蒙版替代 1.2.0 的内置 `fleet` 选项。新版宿主拒绝 1.2.0 的图标声明。登录页不接收图标，优先用部署标志，无部署标志时用宿主默认标志。

修改图标时在本目录执行 `npm ci` 和 `npm run icons`，提交作者源文件 `generate-icons.mjs` 和生成的 `icons.ts`。构建时栅格化，宿主不解析 SVG。无需重新生成现有图标即可打包。

在本目录执行 `bun test ../__tests__/themes.test.ts` 检查母舰主题的版本、使用端、图片和配套插件词典的键与占位符。按[分区说明](../README.md)准备目标宿主及浏览器工具，验证内置深绿和外置母舰的显示与切换。修改声明时同步更新 `package.json`、`extension.ts`、README 和已有锁文件中的版本。

## 分发

在本目录运行以下命令。只分发生成的 ZIP，保留摘要以核对安装版本。不要打包源码、原型、依赖或本地配置。

```sh
src="$PWD"
(cd "${MOTHERSHIP_DIR:?请指定宿主源码根目录}" &&
  bun run theme:copy-catalog --check "$src" &&
  bun run extension:pack "$src" "$src/orbital-theme.zip")
```

## 更多文档

[设计总纲](../archive/issue-8/themes/mothership/DESIGN.md) · [控制台原型](../archive/issue-8/mothership.html) · [工作台原型](../archive/issue-8/mothership-workbench.html)

五幅全景来自原型的 `orbit()` 与 `paint()`，将 models、agents、skills、mcp、station 的 1440 × 380 视框按比例导出为 2016 × 532 WebP。行首使用模型标记与旋转 −45° 的 112 × 112 舰体小图。档案保留 −21° 工程图。图片移除 ICC 元数据后嵌入 `art.ts`。舷窗使用 `scene`。
