# 控制台扩展

| 扩展 | 控制台 | 登录 | 受管工作台 |
| --- | --- | --- | --- |
| [母舰](orbital-theme/README.md) | 插画页头、主从列表、档案与图标 | 色板与布局 | 色板、字体、舷窗 |

深绿（Forest）随宿主提供，标准布局回归直接使用宿主内置声明。

主题通过控制台安装一次。登录页只读取允许公开的默认主题字段，受管的本地和云端 DSH 使用原生外观适配器。独立导出应用保留品牌快照。工作台插件中心的投稿与安装仅用于 DSH bundle。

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
