# Mothership 插件

本仓库收录为 [Mothership](https://github.com/yyquiet/mothership) 开发的 DeepSeek Harness（DSH）工作台插件和控制台扩展。

按安装入口选择目录。原有一级插件目录仍是 DSH bundle，通过工作台插件中心分发 `.tgz`。[控制台扩展](./console-extensions/README.md) 位于 `console-extensions/` 下，上传 ZIP 到「控制台扩展」。同一主题 ZIP 可覆盖控制台、登录页和受管工作台的基础外观。配套工作台插件可按需独立安装。

## 插件索引

### 控制台扩展

| 主题 | 扩展键 | 说明 |
| --- | --- | --- |
| 母舰 | `orbital-theme` | [主题 README](./console-extensions/orbital-theme/README.md) |

深绿（Forest）由 Mothership 内置，无需安装。

### DSH 工作台插件

| 插件 | 包名 | 说明 |
| --- | --- | --- |
| 母舰工作台 | `@mothership/dsh-orbital-workbench` | [插件 README](./orbital-workbench/README.md) |
| Business UI 交互引擎 | `@local/business-ui` | [插件 README](./business-ui/README.md) |
| Peri | `@mothership/dsh-peri` | [插件 README](./peri/README.md) |
| File Preview Plus | `@local/file-preview-plus` | [插件 README](./file-preview-plus/README.md) |
| Workspace Files Plus | `@local/workspace-files-plus` | [插件 README](./workspace-files-plus/README.md) |

### 外部维护插件

DS Bot（`ds-bot`）的 Mothership 版本在 [KonghaYao/DS-Bot 的 `mothership` 分支](https://github.com/KonghaYao/DS-Bot/tree/mothership) 独立维护。插件源码位于 [`ds-bot/` 目录](https://github.com/KonghaYao/DS-Bot/tree/mothership/ds-bot)，上游同步策略和离线打包步骤见 [MOTHERSHIP.md](https://github.com/KonghaYao/DS-Bot/blob/mothership/MOTHERSHIP.md)。

## 插件规范

以下检查仅适用于 DSH 工作台插件。控制台扩展遵循[独立打包与验证流程](./console-extensions/README.md)。

**直接上传 `.tgz` 时，Mothership 会检查包内 `package.json` 的 `engines.dsh`。** 字段缺失、为空或范围不包含目标 DSH 版本，都会提示“插件与当前 DSH 版本不兼容”。仅在 README 中写明版本无法通过检查。

### 清单与目录

- 每个插件独立维护 `package.json` 和 `README.md`。发布新版本时同步更新 `version`、插件 README 和已有的锁文件。新增、重命名或移除插件时更新上方索引。
- 在顶层 `engines.dsh` 声明已验证的 DSH 版本。预发布版本要包含完整后缀，例如 `0.2.2-rc.5`。升级宿主后先验证再调整范围。
- `dsh.bundle.patch` 指向包内实际存在的补丁文件。核对补丁引用的模块名、`exports` 入口和 `files` 清单，确保安装包包含运行所需的脚本、异步分块、样式和语言资源。

以下是 `package.json` 的局部示例。按插件实际情况合并字段，保留已有的 `engines.node`、`dsh.client` 等配置。

```json
{
  "engines": { "dsh": "0.2.2-rc.5" },
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } }
}
```

### 上传前检查

1. 在插件目录按本插件 README 运行构建和测试。没有构建步骤的插件直接运行检查和测试。
2. 用下列命令生成安装包并检查包内清单和文件列表。确认包名、版本、`engines.dsh` 和补丁路径正确，且未包含密钥、私有配置、会话数据或日志。

```sh
out=$(mktemp -d)
npm pack --pack-destination "$out"
tar -xOzf "$out"/*.tgz package/package.json
tar -tzf "$out"/*.tgz
```

3. 用目标 Mothership 版本的上传检查器验证同一个 `.tgz`。`npm pack` 成功只说明打包完成。若本地已安装 Bun 并准备好对应版本的 Mothership 源码和依赖，可将 `MOTHERSHIP_DIR` 设为该仓库的绝对路径，在同一终端执行离线检查。

```sh
(
  cd "${MOTHERSHIP_DIR:?请设置 Mothership 仓库路径}" || exit 1
  bun -e '
    import { inspectPluginArchive } from "./packages/plugins/src/services/archive.ts"
    import { pluginCompatibility as compatibility } from "./packages/dsh-integration/plugin-compatibility.ts"
    const { dshVersion } = compatibility
    const { definition } = await inspectPluginArchive(await Bun.file(process.argv[1]).bytes(), { compatibility, dshVersion })
    console.log(definition.packageName, definition.packageVersion, definition.dshRange, dshVersion)
  ' "$out"/*.tgz
)
```

检查通过后上传刚验证的安装包。若修改了清单或运行文件，重新打包并检查。插件文档模板和提交要求见[仓库协作约束](./CLAUDE.md)。
