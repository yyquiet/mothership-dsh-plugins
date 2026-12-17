# Peri for DSH

在 DSH 原生会话中运行 Peri，使用 DSH 已配置的模型、交互界面和历史记录。

- 包名：`@mothership/dsh-peri`
- 版本：`0.5.7`

## 功能

- 文本与图片多轮对话、原生工具记录、审批及单选问题。
- 安全恢复已确认空闲的 Peri 会话，保留原会话上下文。
- 输入、输出及缓存用量投影到 DSH 原生计账。
- 完整校验同一响应中的多工具调用后整批交付，不静默丢弃后续调用。
- 通过 DSH steer/next-step 在工具边界注入普通用户消息。
- 保留四个已适配命令：`/goal`、`/multitask`、`/ultracode`、`/compact`，不自动开放其他命令。

## 安装与使用

兼容 DSH `0.2.2-rc.5`、Peri `5.6.5`、Node.js `>=22.13.0`。本包未发布到 npm。

Windows x64 Host 默认下载并校验 Peri 5.6.5，使用系统的 `System32\tar.exe` 解压 ZIP。需要支持 Windows ACL 的 DSH Host。若已安装可信版本，可将 `DSH_PERI_EXECUTABLE` 设为 `peri.exe` 的绝对路径，并保留同目录的 `peri-resources`。Windows 不自动执行 PATH 中的同名程序，不支持原生 ARM64 自动安装。

插件随包提供微软 x64 版 `VCRUNTIME140.dll`。自动安装时，插件将校验过的 DLL 放在托管的 `peri.exe` 旁，无需向系统目录写入文件。升级会保留旧缓存，并优先复用校验通过的 Peri 文件。若设置了 `DSH_PERI_EXECUTABLE`，插件不会修改指定的安装目录，请自行准备相应依赖。

Linux 上优先使用 DSH 的完整文件沙箱。自 0.5.1 起，Linux 6.7 及以上也默认兼容 DSH 本地 Landlock 的部分限制。宿主机使用 Ubuntu 6.8 内核且 DSH 已启用 Landlock 时，无需额外配置。具体条件见[文件沙箱](./docs/DETAIL.zh.md#文件沙箱)。

1. 将本插件目录放在 DSH Host 可访问的位置，在插件管理页面添加目录绝对路径并启用；也可按下文打包后添加压缩包。
2. 新建会话，选择 **Peri**，使用 DSH 中已有的可用模型发送消息。
3. 在原生输入框输入 `/` 使用四个适配命令；图片问答需选择支持视觉的模型。
4. 运行中插话使用 DSH steer/next-step，普通 follow-up/next-turn 仍在下一轮处理。

Linux 和 macOS 优先复用 PATH 中可信的固定版本 Peri，否则下载并校验发布包。下载中断时自动重试最多 3 次，优先从断点续传。首次请求和重试共用 5 分钟。Linux/macOS 的 ARM64 和 x86_64 自动安装需要网络和 `/usr/bin/tar`。升级会替换驱动持有的执行器，宜先结束活动任务。命令、后台任务和恢复的完整行为见详细说明。

## 配置

默认沿用 DSH 会话选中的模型及审批设置，无需单独填写模型密钥。运行状态保存在 DSH 主目录的 `mothership/peri-bridge/`，不应放进插件源码目录。

自定义部署可使用以下环境变量，完整格式见 [部署覆盖](./docs/DETAIL.zh.md#可选的部署覆盖)：

| 变量 | 用途 |
| --- | --- |
| `DSH_PERI_EXECUTABLE` | 指定可信的 Peri 5.6.5 可执行文件 |
| `DSH_PERI_DOWNLOAD_BASE_URL` | 覆盖 HTTPS 发布包下载目录 |
| `DSH_PERI_STATE_DIR` | 工作区外的私有持久状态目录 |
| `DSH_PERI_WORKSPACE_ROOT` | 限制工作区根目录 |
| `DSH_PERI_CA_FILE` | Peri 使用的 CA 文件 |
| `DSH_PERI_REQUIRE_FULL_SANDBOX` | 设为 `1` 恢复仅接受完整文件沙箱的策略，默认未设置 |
| `DSH_PERI_ROUTES` | 显式模型路由兼容选项，通常无需设置 |

## 权限与限制

- 工具执行受 DSH 原生文件沙箱和桥接白名单约束。只读模式下插件只申请写入 Peri 私有 HOME，不额外申请写入工作区。DSH 自身的临时目录授权仍然生效。
- Windows 默认接受 DSH 0.2.2-rc.5 的本地 Windows ACL 部分限制。该沙箱限制写入，读取不隔离，NTFS 硬链接可能影响写入边界。仅接受完整沙箱时请设置 `DSH_PERI_REQUIRE_FULL_SANDBOX=1`，这会阻止使用本地 Windows ACL 启动。
- Landlock 仅部分生效时，设备 `ioctl` 等操作可能不受限制。插件仅在 Host 日志中记录警告。没有可用沙箱时拒绝启动。
- 安全恢复仅适用于状态明确的空闲会话；执行结果未知、旧执行器仍存活或身份不明时拒绝接管，不自动重放工具。历史分支仍只读。
- 图片支持 PNG/JPEG/WebP/GIF，经 DSH 附件服务传递内联数据，不读取模型提供的远程图片 URL 或本地路径。
- 插话投递未确认或与本轮结束竞态时，停止执行并提示核对，不自动重发。
- 用量以供应商和协议提供的数据为准，不编造缺失指标。供应商不支持视觉或缓存时，插件不能补足对应能力。
- Ultracode 使用固定只读阶段并在工作区保存运行记录，因此需要允许工作区修改；这不等于阶段 Agent 获得任意写入能力。

## 开发与测试

在匹配 DSH `0.2.2-rc.5` 的开发环境中安装或解析清单所列 peer dependencies，然后从本目录执行：

```sh
npm run build
npm test
```

- 当前直接维护并分发 `dist/0.3.3` 中的 JavaScript，`src` 是插件入口；构建脚本执行语法和清单验证，不从其他源码重新生成这些文件，因此两者都必须提交。
- 真实进程集成测试可通过 `DSH_PERI_TEST_EXECUTABLE` 指定 Peri `5.6.5` 路径；找不到测试可执行文件时该项跳过。该测试使用模拟模型和沙箱接口。
- 可将 `DSH_PERI_TEST_ZIP` 指向官方 `peri-windows-x86_64.zip`，在带 ZIP 解压能力的系统 tar 上验证安装、缓存和文件校验。未指定时跳过该项。
- 自动化测试不能替代真实供应商、沙箱强制执行和登录后 GUI 的验收。

## 分发

```sh
npm pack --pack-destination /tmp
```

分发前请核对 [Microsoft 运行库来源与再分发条件](./docs/VCRUNTIME.md)。构建和打包会校验 `vendor/win32-x64/VCRUNTIME140.dll` 的 SHA-256。

发布范围由 `package.json` 的 `files` 字段决定。运行代码、入口、清单和语言资源必须包含；不要提交依赖、私有 HOME、绑定数据库、日志、密钥或测试临时目录。完整 Bundle 检查会扫描来源项目，不能只依赖 npm 文件清单排除私有产物。

## 更多文档

- [详细使用、命令与部署说明](./docs/DETAIL.zh.md)
