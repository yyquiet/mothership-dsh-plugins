# Peri for DSH 0.5.7

0.5.7 随包提供 Windows x64 版 `VCRUNTIME140.dll`，仅在插件管理的 Windows x64 运行时中部署。

0.5.6 修复 Windows 下载时对只追加句柄执行截断引发的 `EPERM`。下载器改用独占写入和明确的文件偏移量，首次写入前无需截断。

0.5.5 增加 Windows x64 安装、PowerShell 命令、进程管理和 DSH Windows ACL 兼容处理。

0.5.4 将 Landlock 部分生效的警告仅写入 Host 日志。

0.5.3 支持在下载中断后自动重试并续传，保留 0.5.2 的 5 分钟下载时限。

0.5.1 增加 Linux 上的 Landlock 兼容处理，保留 0.5.0 的命令、审批与会话恢复行为。

兼容范围：DSH `0.2.2-rc.5`、Peri `5.6.5`、Node.js `>=22.13.0`。本包未发布到 npm；请通过下述本地压缩包方式分发安装。

在 DeepSeek Harness 的原生会话里使用 Peri，支持文本与图片多轮、单选问题、逐次审批、原生工具记录、用量统计、安全恢复和工具边界消息注入。

## 使用

适配 DSH `0.2.2-rc.5` 和 Peri `5.6.5`。

1. 把 `mothership-dsh-peri-0.5.7.tgz` 放到 DSH Host 能读取的位置。Mothership 工作台可放到 `/data/workspace/`。
2. 在 DSH 的 **插件 → 已安装 → 添加插件** 中输入压缩包绝对路径，安装并启用。
3. 新建会话，在模式选择器中选择 **Peri**，使用 DSH 中已经配置的模型发送消息。

插件在 Host 启用时检查 Peri。如果已指定可信的 `5.6.5` 或已有完整的安装缓存就直接复用，否则从配置的镜像下载固定发布包，校验内置的 SHA-256 后缓存。首条消息会等待安装完成。Linux 和 macOS 的 ARM64、x86_64 自动安装需要 `/usr/bin/tar`。Windows x64 自动安装使用 `%SystemRoot%\System32\tar.exe` 解压官方 ZIP。

Peri 使用当前会话的工作区，运行时和会话绑定保存在 DSH 主目录下的 `mothership/peri-bridge/`。Mothership 中默认为 `/data/home/mothership/peri-bridge/`。在 Linux 和 macOS 上，如果系统 PATH 有可安全写入的常规目录，插件会创建 `peri` 链接。已有其他版本继续保留，DSH Host 优先调用验证过的版本。

### Windows 部署

- 以运行 DSH Host 的系统及 Node.js 架构为准。Windows 上默认使用校验过的 `peri.exe` 绝对路径，跳过 PATH 查找和软链接。手动安装时请保留同目录的 `peri-resources`，并配置 `DSH_PERI_EXECUTABLE`。
- 插件在新缓存中将 [x64 运行库](./VCRUNTIME.md) 与 `peri.exe` 放在同一目录，使用前核对 DLL 的 SHA-256。升级时仅从旧缓存复用符合官方 5.6.5 文件哈希的程序和工作流资源。旧目录和其中手动添加的 DLL 保持不变。无法复用时重新下载并校验官方 ZIP。
- 配置了 `DSH_PERI_EXECUTABLE` 的外部安装需要自行提供依赖。若仍遇到 `0xC0000135`，请检查其他缺失的 DLL，必要时安装或修复 [Microsoft Visual C++ x64 运行库](https://learn.microsoft.com/zh-cn/cpp/windows/latest-supported-vc-redist?view=msvc-170)。
- Peri 的会话数据库、机器标识和日志使用会话私有目录或该目录的身份。前台命令使用 Windows PowerShell，子进程只继承插件指定的环境变量和工具目录。
- Windows 和 macOS 会在恢复前检查原进程号是否仍在使用。即使系统已将该编号分给其他进程，插件也会拒绝接管，直到该编号空闲。Linux 继续核对进程启动时间。

### 发布包下载与重试

首次请求和最多 3 次重试共用 5 分钟。网络连接中断、响应提前结束或镜像返回 HTTP 408、429、500、502、503、504 时，插件依次等待 0.5、1、2 秒再试。会话取消时，Host 已经开始的共享下载可以继续。

插件根据临时文件中已经写入的字节数请求续传。镜像返回完整文件时从头覆盖，续传范围不匹配时丢弃该响应并在剩余次数内重新请求。插件只在同一次安装中保留断点。最终失败后会清理临时文件，下次安装从头下载。

本地写入失败、超过 128 MiB 或整包 SHA-256 校验失败时立即停止。成功安装后复用缓存，无需重新下载。

## 文件沙箱

Peri 启动 ACP 进程时使用 DSH 返回的沙箱命令。DSH 本地沙箱在 Linux 上先探测 `bwrap`，不可用时再探测 Landlock。Docker 使用宿主机的内核，安装了 `bwrap` 也需要容器允许实际运行它。

| DSH 结果 | 插件行为 |
| --- | --- |
| `full` | 正常启动。Linux 上通常由可用的 `bwrap` 或启用了 Landlock ABI 5 及以上的内核提供。 |
| `partial`（Linux） | 仅在 Linux 6.7 及以上接受 DSH 0.2.2-rc.5 的本地 `landlock-run` 命令，核对授权目录和完整参数。 |
| `partial`（Windows） | 仅接受 DSH 0.2.2-rc.5 的本地 Windows ACL 启动器，核对工作区、临时目录、两个安全标识符和完整命令。 |
| `SANDBOX_UNAVAILABLE`、未知结果或不匹配的部分限制 | 拒绝启动。检查 DSH Host 的沙箱后端、内核和容器权限。 |

两种部分限制都会在 Host 日志中记录警告。Windows ACL 不隔离读取，NTFS 硬链接可能影响写入边界。请将系统临时目录放在工作区外，并确保 Host 可以在工作区和私有目录设置 ACL。工作区修改模式下，插件使用该会话临时目录的安全标识符对私有 HOME 追加写入授权，关闭执行器时撤销。只读模式下仅将私有 HOME 作为可写根目录，DSH 仍提供会话临时目录。ACL 准备失败时拒绝启动。

上游 Linux 6.8 对应 Landlock ABI 4，缺少 ABI 5（上游 Linux 6.10）引入的设备 `ioctl` 限制。DSH 的 `partial` 结果不包含具体 ABI。插件以 6.7 作为兼容下限，无法仅凭版本号确认定制内核具备哪些限制。需要完整限制时，在 DSH Host 设置 `DSH_PERI_REQUIRE_FULL_SANDBOX=1` 并重启 Host。这个设置会拒绝所有 `partial`，包括 Ubuntu 6.8 内核上的 Landlock ABI 4。

只读模式下插件不会申请工作区写权限。DSH 的 Landlock 配置仍允许写入 `/tmp`，请把需要只读保护的工作区放在该目录之外。更改会话为完整访问也不会取消 Peri 的沙箱。

## 热更新

从 0.3.1 起，DSH 主 Loader 负责 Peri 驱动的热更新。升级会结束由被替换驱动持有的 Peri 运行，保留只读对话历史。工作台的其他模式可继续运行。升级完成后新建 Peri 会话使用新版本。

从 0.3.0 或更早版本迁移时，若 Host 仍加载着旧 preset 驱动，DSH 可能显示待重启。新建 Peri 会话即可使用新架构，已经绑定到旧 preset 的会话仍由原驱动处理。旧驱动卸载后，相关提示会在下一次插件配置重算时清除。

## DSH 斜杠命令

在 Peri 会话的原生输入框输入 `/`，选择命令后提交。
Peri 的四条命令位于「指令」分组。更新后刷新网页以加载新版菜单。
从 goal-fix.5 起，确认是 Peri 会话时不再额外展示 DSH Goal 投影生成的孤立 `/goal` 气泡，完整请求与命令状态仍保留。其他会话的原生 Goal 展示不变。命令的「已完成」表示转交完成，不代表目标或工作流已完成。

| 命令 | 用法 |
| --- | --- |
| `/goal <目标>` | 让 Peri 创建和推进目标。运行中的续跑可以请求 DSH 审批。通过 `/goal` 询问当前状态，或用文字要求 Peri 清理目标。 |
| `/multitask <任务>` | 让 Peri 把独立的只读调查委派给子 Agent，并汇总结果。后续消息沿用此模式，输入 `/multitask off` 退出。 |
| `/ultracode <任务>` | 让 Peri 规划只读阶段与依赖，由原生 Workflow 并行或依次执行。 |
| `/compact` | 压缩 Peri 模型上下文。DSH 保留原生会话历史。 |

委派和工作流使用当前 DSH 模型。主链与子 Agent 的文件工具限于读取与搜索。DSH 在运行过程中展示工具调用、子 Agent 启动和工作流状态。后台任务在发起的 DSH 轮次内收尾，用户可继续排队输入。通过 DSH 停止正在运行的委派或工作流时，插件关闭此次 Peri 执行并保留只读历史。

网页搜索复用 DSH 的搜索服务和凭据，搜索工具仍按原 DSH 审批流程处理。只有聊天模型的工作台需要在 DSH 中另行启用网页搜索服务，才能查询实时信息。

从 goal-fix.4 起，`/multitask` 中经桥接严格验证的新建只读 Agent 委派不再重复弹出审批，因此初始 `danger-full-access` / 审批 `never` 也可启动此类委派。桥接按本轮模型调用的原始 ID 与完整参数一次性匹配请求；未知、修改或重复调用均拒绝。此变更不修改 DSH 审批策略，不批准写入、命令、Workflow 或搜索，不允许子 Agent 恢复其他线程。子模型仍通过只读工具白名单，进程仍受 DSH 沙盒约束；实际文件模式发生变化时仍需新建 Peri 会话。

从 goal-fix.7 起，固定阶段脚本不再强制文章正文符合内部 summary JSON schema，而使用 Peri 原生文本结果交接；下游接收上游全文。工具拒绝提示包含工具名，并区分「执行失败」与「另一次工具请求被拦截」，不再掩盖实际阶段错误。

从 goal-fix.6 起，`/ultracode` 的固定只读阶段脚本也使用本轮桥接调用 ID 与完整参数的一次性授权，不再因审批 `never` 重复询问而自动拒绝。只允许精确重编译一致的固定脚本、工作区可写模式；不允许任意脚本、额外参数、跨会话请求、重放或子线程请求。阶段 Agent 仍只读，运行引擎会保存记录，普通工具和搜索审批不变。只读文件模式会在转交前明确报错，模式实际变更后仍需新会话。重复调用提示不再把「已转交」误说成「已启动」；审批拒绝须如实报告，不应归因于 schema。

从 goal-fix.5 起，Ultracode 阶段支持中文、数字和英文字符串 ID，独立阶段遗漏 dependsOn 时补为空数组，合法无环依赖自动排序。参数错误会指出具体阶段及字段；循环依赖、自定义脚本和多余字段仍拒绝。历史失败的原始参数未留存，这些兼容性修复不能代替真实模型重测。

Ultracode 通过插件提供的固定脚本执行最多六个阶段。Peri 在 `.claude/workflow-runs/` 保存运行记录，因此命令需要允许工作区修改的会话。插件关闭自动 Git 探测。若 Peri 已完成阶段执行但无法验证 Git 交付，DSH 会保留阶段结果和检查状态，会话可以继续。Goal 的阻塞状态可在活动会话中查看，DSH 轮次之外的定时唤醒会被取消。

## 原生后台任务适配（goal-fix.3）

Peri 公布的 Agent / Workflow 后台任务会登记到 DSH 原生后台任务列表，类型为 `peri`。可查看状态及带标记的结果预览、请求停止单个任务；任务完成由 Peri 的实时状态确认，父会话结果仍由 Peri 回收，不额外启动 DSH 模型执行。任务列表属于当前 DSH 会话的存活周期，不是可独立恢复的子会话。没有后台任务事件的同步工具调用仍显示为普通工具记录。

停止操作只发给对应 root manager 下的原始 task ID。如果取消状态无法确认，为防止遗留执行会关闭整个 Peri 连接（包括同一连接中的其他子任务），相关历史保留。输出是 Peri 提供的预览，不是完整子线程 transcript。

本版不把 Peri 线程伪装为可续聊 DSH 子智能体：DSH rc.5 的 external 子智能体目录绑定父会话自动通知，与 Peri 自有结果交付重复；而 caller-only 模式不进入目录。要支持完整子会话，需要另行实现可持久恢复的 driver 和身份、消息及取消协议。

## 模型与会话

Peri 默认把模型请求交给 DSH Host，沿用会话所选模型的 adapter、鉴权和推理强度。用户在会话中切换模型后，从下一轮起生效，活动 Peri Session 和此前的上下文仍会继续。Peri 负责执行工具，DSH 负责请求模型、呈现交互与历史。

DSH 本身需要已有可用模型。已确认空闲的 Peri 会话在重启后会从原私有 HOME、原 Peri ID 恢复上下文；旧执行器仍存活、执行结果未知或状态缺失时拒绝自动接管，不重放工具。文件访问模式改变后，在下一轮关闭旧进程、重新施加 DSH 文件沙箱并加载同一个会话。历史分支目前仍只读，不把分叉历史误接到原执行线程。上下文窗口按进程启动时模型配置，切到容量显著较小的模型时需注意长历史容量。

DSH 会显示模型请求的鉴权、权限、限流或连接错误，以及 Peri 的重试状态。Peri 确认本轮已经结束且插件尚未派发任何工具时，可在当前会话继续输入。结果未知的执行仍保留为只读。

模型桥接支持文本、PNG/JPEG/WebP/GIF 图片和函数工具。图片通过 DSH 附件服务读写，只传内联数据，不读取模型提供的远程 URL 或本地路径。并行工具响应完整校验整批后，在同一响应中交付全部调用；不跨模型轮次缓冲或静默丢弃调用。工作区内修改模式会申请写入会话目录和私有 Peri HOME，具体限制见[文件沙箱](#文件沙箱)。Peri 会拒绝会自动加载 `.mcp.json` 的工作目录。

已启用 Peri tokenStats，将上报的输入、输出和缓存用量写入原生 DSH assistant/message usage 与流；缓存计数与未缓存输入分开，按模型 requestId 去重。供应商不提供的指标不编造，缺少 requestId 的报告暂不计账。

运行中通过 DSH next-step/steer 提交的普通用户消息会进入 Peri 的工具边界输入队列，同一请求内消费；next-turn follow-up 和四个已适配命令仍按下一轮处理。只做 enqueue，不调用会取消当前执行的 dispatch。若消息与本轮结束竞态、投递未确认或出现独立队列执行，关闭执行器并标记结果待核对，不自动重发。命令菜单仍只有 /goal、/multitask、/ultracode、/compact。

## 可选的部署覆盖

正常使用只需安装插件和一个可用的 DSH 模型。以下环境变量供自定义部署使用。

| 变量 | 用途 |
| --- | --- |
| `DSH_PERI_EXECUTABLE` | 可信 Peri 5.6.5 或启动器的绝对路径，优先于自动安装 |
| `DSH_PERI_DOWNLOAD_BASE_URL` | HTTPS 发布包目录。缺省使用 `https://github-proxy-5ad00a.netlify.app/konghayao/peri/releases/download` |
| `DSH_PERI_STATE_DIR` | 工作区外的私有持久目录，用于缓存、Peri HOME 和绑定库 |
| `DSH_PERI_WORKSPACE_ROOT` | 限制工作区的绝对根目录 |
| `DSH_PERI_CA_FILE` | Peri 可用的 CA PEM 绝对路径 |
| `DSH_PERI_REQUIRE_FULL_SANDBOX` | 设为 `1` 时只接受 `full`，默认未设置 |
| `DSH_PERI_ROUTES` | 显式接管模型路由的兼容选项。JSON 数组支持最多四组 `provider`、`model`、`baseUrl` 和可选的 `tokenEnv`、`maxTokens`。填入的模型对需与 DSH 选择匹配，`baseUrl` 是 `/chat/completions` 之前的地址，远程地址需使用 HTTPS |

## 开发

```sh
npm test
npm pack --pack-destination /tmp
```
