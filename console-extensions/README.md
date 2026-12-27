# 控制台扩展

| 扩展 | 控制台 | 登录 | 受管工作台 |
| --- | --- | --- | --- |
| [母舰](orbital-theme/README.md) | 明暗色板、字体、尺寸、资源插画与图标 | 色板、字体与尺寸 | 色板、字体、舷窗 |

深绿（Forest）随宿主提供。分组导航、分栏、独立表格、顶栏、工具栏和移动端响应式由宿主统一维护。核对两套主题时，同一账号和权限下的操作、筛选、草稿及中英文应一致。

主题通过控制台安装一次。登录页只读取允许公开的默认主题字段，受管的本地和云端 DSH 使用原生外观适配器。独立导出应用保留品牌快照。[母舰工作台插件](https://github.com/yyquiet/mothership-dsh-plugins/pull/23)通过工作台插件中心独立分发，启用时使用自带的母舰外观，停用后恢复宿主外观。

## 打包与验证

准备目标版本的 [Mothership](https://github.com/yyquiet/mothership) 仓库，按其说明安装 Bun 和依赖，将 `MOTHERSHIP_DIR` 设为该仓库绝对路径。契约以该版本的 `docs/developer/theme-extension.md` 为准。入口默认导出静态对象，不依赖两个仓库的相对位置或私有源码路径。打包器在开发机执行可信源码，最终 ZIP 只包含两份 JSON。

在本目录执行以下命令，验证母舰制品并运行控制台浏览器回归。浏览器检查需要 `agent-browser` 和 Chrome，使用内存数据，不安装或替换运行中的主题。

```sh
set -e
bun test __tests__/themes.test.ts
src="$PWD"
out=$(mktemp -d)
(
  cd "${MOTHERSHIP_DIR:?请指定宿主源码根目录}"
  bun run extension:pack "$src/orbital-theme" "$out/orbital.zip"
  bun run --cwd app build:web
  export ILLUSTRATED_THEME_ZIP="$out/orbital.zip"
  for page in appearance model-gateway resource-links; do
    bun "app/web/src/__tests__/$page.browser.mjs"
  done
)
```

按宿主 `packages/dsh-integration/README.md` 准备探针镜像并构建外观与工作台插件。运行 `runtime-workbench-recovery.mjs` 时传入相同的 `ILLUSTRATED_THEME_ZIP`，检查原生新会话插画、主题撤回和连接恢复。发布前还要验证中英文、明暗、窄屏、键盘、读屏及旧包升级回退。不要将自动测试通过当作全部部署验收。

[历史原型与评审材料](archive/README.md)供复查来源和待验事项使用。
