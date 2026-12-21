# Mothership ACP Onboarding

从 DeepSeek Harness 会话连接当前工作台所在电脑或沙盒里的 Codex、Claude Code 和 Antigravity。可以沿用本机 CLI 配置，也可以在插件中单独配置账号或 API。

- 包名：`@mothership/dsh-acp-onboarding`
- 版本：`0.2.12`

## 功能

- 输入工具栏在使用外部 Agent 时显示其名称，菜单按会话绑定的具体连接显示勾选。删除绑定的连接后，旧会话显示「需重新连接」，点击可管理连接，不会自动切换到同一 Agent 的其他账号。CLI 安装、认证来源、ACP 握手、模型调用和会话选择分别判断。打开菜单不会发送推理请求，握手成功仅表示 ACP 检查通过。
- 复用目标工作台 PATH 和已有安装。缺少凭据时可选择连接方式或「稍后配置」。安装结束不会自动发起官方登录。可识别 Codex 顶层 `model_provider` 自定义服务商配置，包括采用这一格式的 CC Switch 配置。
- Codex 和 Claude Code 支持多份独立的官方账号、API Key 和自定义网关连接。各连接使用不同的模型路由和 CLI 配置目录，保留原有设置。已保存多份连接时可分别选用和重命名。Antigravity 使用工作台共享的 Google 登录，重新登录可能影响其他会话。
- 模型优先采用 CLI 返回的当前选择。没有匹配项时沿用当前配置，不按模型列表顺序猜测默认模型。API 连接需明确填写模型 ID。
- 安装 Codex 时优先复用适配器附带且支持设备授权的官方 CLI，缺失或不兼容时再安装独立 CLI。不同 Agent 的安装在同一个 Host 内排队执行，等待时可以取消。
- 同一会话的选择列表会合并并发登录检查，最多复用 10 秒的检查结果。安装完成后立即更新 CLI 状态，取消授权后仍可继续配置。点击已选中的 Agent 可管理连接。
- Codex 可一键复制设备码并打开授权页，也能单独复制。Claude Code 和 Antigravity 提供专用授权码输入框。倒计时显示本次工作台登录请求的剩余时间。
- 授权后重新检查 ACP 连接，并在发起操作的空白会话里选中 Agent。已有消息的会话直接打开切换确认框，选择新建空白会话或交接，取消时保留原会话。
- 首次安装区分适配器、CLI 和凭据检查。Antigravity 显示实际下载量，有文件大小时显示百分比。持续下载时会延长安装等待时间。安装和授权期间可以收起弹窗，在工具栏查看进度。后台进入授权阶段时，可从提示直接返回。弹窗提供取消和重试入口，重试复用已完成的安装。
- 对支持查询的本机账号，选中 Agent 或返回工作台标签页时会预取套餐与额度。独立 ChatGPT 连接只查询对应账号的套餐与额度，凭据缺失或绑定不符时不回退到工作台默认账号。API 和自定义网关不显示 ChatGPT 额度。成功结果在 Host 内存里保留，60 秒内直接复用，5 分钟内可先显示带时间的结果再刷新。点「刷新账户信息」可立即重新查询。重新登录后会清空对应缓存。
- Linux 和 Windows 上的 Antigravity 通过 `agy usage --json` 读取额度，仅显示官方命令返回的额度与重置时间。macOS 沿用打开面板时的本地终端查询。

## 安装与使用

面向 DSH Web `0.2.2-rc.5`。宿主需要 Node.js 24.9 以上版本、npm 和联网能力。安装器覆盖 Linux、macOS 和 Windows 的 arm64、x64。Linux 和 macOS 安装 Antigravity 时需要 `tar`。Windows 可复用 Mothership 本地工作台启动器附带的 Node 和 npm，Antigravity 使用 Google 发布的 Windows 可执行文件。

1. 从本目录构建，或拿到已构建的 `mothership-dsh-acp-onboarding-0.2.12.tgz`。
2. 在 DSH 插件管理页添加并启用该 bundle。
3. 打开有工作区的会话，点击输入工具栏的「选择 Agent」或当前 Agent 名称，然后点选要使用的 Agent。在「添加连接」中，可为 Codex 和 Claude Code 选择「添加 ChatGPT 账号」或「添加 Claude 账号」，也可以添加官方 API Key 或自定义网关。如果已在目标电脑完成配置，点「重新检测」，再选「沿用工作台 CLI」。通过「管理连接」可主动切换方式。
4. 空白会话连接成功后会自动选中 Agent，可以直接发送消息。已有消息的会话从「选择 Agent」直接进入切换确认。「新建空白会话」会在同一工作区打开所选 Agent。对于未分组的会话，确认新建后用原目录注册或复用工作区，取消时不做变更。「交接会话」先生成可编辑的摘要，再由你决定是否发送。

本 bundle 提供自己的 ACP 服务。用于已有上游 ACP 插件的工作台时，应先在插件管理页停用上游 bundle。

## 配置

管理页顶部只显示当前会话所选连接的状态。例如，独立 ChatGPT 账号已登录时显示「已连接 · ChatGPT」，可查看 CLI 返回的邮箱和套餐。工作台默认账号的状态在「沿用工作台 CLI」下方显示。默认 CLI 未登录不影响独立账号。「重新检测」会更新连接状态，并在可用时同步插件管理的默认 CLI 启动路径，保留自定义配置和当前会话。登录状态由 CLI 报告，不能保证所选模型有可用额度。

已保存的 API 连接只读取网关域名和模型等信息。通过「测试连接」确认后才会发送一次简短的模型请求，可能计费。验证通过只代表本次测试成功。可从连接旁的「•••」重命名或移除。名称在工作台内可见，自动读取的登录邮箱不会写入共享名称。重新授权或添加新密钥会创建一条独立连接，原对话保留。

收起安装窗口时，工具栏保留当前使用的 Agent，并单独提示待连接的目标。网关表单会预览实际请求地址。验证失败可以在原表单修改并重试，已提交后编辑地址将清空旧密钥，离开表单时也会清空。

使用官方 API 时填写模型 ID 和 Key。自定义网关还需填写基础地址，支持 HTTPS，只有回环地址可使用 HTTP。地址从 DSH Host 访问，`localhost` 指向运行 CLI 的电脑。Codex 要求 OpenAI Responses 协议（如 `https://api.openai.com/v1`），Claude Code 要求 Anthropic Messages 协议（如 `https://api.anthropic.com`），可选择 Bearer Token。仅支持 Chat Completions 的平台网关无法直接复用。插件不会自动读取平台供应商密钥或 CC Switch 数据库。

「测试并连接」会向所填端点发送一条简短的无历史消息，收到完整的 JSON 或 SSE 文本回复后保存新的连接，再检查 ACP。测试可能计费，超时不会自动重发。首次实际对话还需网关支持 CLI 使用的流式接口和工具参数。CLI 可能针对标题、摘要等追加请求或使用不同辅助模型，费用按网关实际请求结算。请在网关设置模型白名单和预算。

组件安装到 DSH Host 的 `~/.local/share/mothership-acp`，Windows 使用 `%LOCALAPPDATA%\Mothership\ACP`。独立连接位于安装目录下的 `connections/<连接引用>/`。Codex 使用独立的 `CODEX_HOME`，Claude Code 使用独立的 `CLAUDE_CONFIG_DIR`。沿用本机 CLI 时仍遵循该电脑上的配置变化。Linux 和 macOS 缺少系统 CA 文件时，可用 Node 内置的 CA 根证书启动原生 CLI。托管容器的 HOME 需要持久化。

## 权限与限制

工作台的 DSH Host 和 CLI 需要处于同一执行环境。云工作台可在自己的容器内运行，连接本地电脑时由该电脑的 Host 执行。使用非本地子进程后端时，插件拒绝在 Host 上安装、登录和读取独立凭据。独立密钥仅注入对应的适配器进程，宿主终端和文件工具不接收该连接的密钥或私有 CLI 目录。

服务启动期间如果暂时找不到活动会话，插件会在约 170 毫秒内重查三次。仍未就绪时请重新打开会话再试，插件不会自动重发消息。恢复会话时会按文件系统实际解析的目录比较状态路径。旧版仅保存路径摘要，无法确认旧别名时仍需重新连接。更换目录、连接或启动参数可能需要新建会话。

操作绑定当前会话，仅限能管理 Host 设置且拥有会话访问权限的 Host 所有者。依赖在 DSH Host 上以该进程的系统用户权限运行。官方授权码只交给本次登录进程。浏览器完成登录后，工作台 CLI 仍需访问厂商授权服务。授权失败时分别提示服务拒绝、网络异常、授权码失效或未能完成授权码交换，保留原有连接。API 密钥通过 DSH RPC 送达目标 Host，当地 `connection.json` 为明文文件，Unix 文件权限为 0600，Windows 依赖用户目录 ACL。DSH 配置保存引用，启动 ACP 时才注入该连接的密钥。请仅在可信工作台和可信传输链路中使用，同一系统用户下的进程可能访问凭据。

在管理连接或插件设置页确认移除 API 连接会核实归属并移除对应密钥文件，保留 CLI 和历史目录。工作台持久目录仅记录待清理的引用。注册或移除中断时，插件会在下次启动时复核，保留仍被引用的凭据。删除连接可能使绑定它的会话无法继续。切换或移除官方账号连接不会注销 CLI，独立登录目录保留在工作台。不要将密钥写入高级环境变量、模型名、网关地址或聊天内容。外部 CLI 自身的重试、工具执行、登录存储及账号有效期由厂商控制。

## 开发与测试

需要 Git、Node.js 24.9+ 和 pnpm。构建检出上游 v0.2.2-rc.5.7 对应的固定提交，应用 `upstream.patch`，使用上游锁文件构建并校验 DSH bundle。可以将 `DSH_ACP_SOURCE` 指向已获取该标签的本地 Git 仓库。

```sh
npm test
npm run build
```

自动化测试覆盖冷启动等待与取消、跨 Agent 安装排队、密钥清理中断与恢复、API 协议和错误分类、连接隔离、凭据文件权限、授权链接校验、会话归属、取消、重试和过期。构建时还会测试宿主工具环境隔离、非本地执行限制、目录别名与会话恢复、额度缓存、登录失效、超时重试、Linux 额度解析，以及有历史消息时的取消、新建、交接和失效检查。已有 Mothership 工作台底座镜像时，可运行原生 DSH 冒烟测试。`codex` 可换成 `claude` 或 `antigravity`。

```sh
docker run --rm --user node --env HOME=/data/home --workdir /data/workspace \
  -v "$PWD:/trial:ro" --entrypoint node mothership-dsh:cloud-base-1 \
  /trial/test/host-smoke.mjs /trial/dist/mothership-dsh-acp-onboarding-0.2.12.tgz codex
```

该测试验证真实依赖安装、授权提示、取消和重试。在上述命令的 `codex` 或 `claude` 后加 `--gateway`，可用回环模拟网关、两套测试密钥和真实 CLI 验证从 DSH 选择连接、删除旧连接到发送首条消息的路径。该模式只用于临时测试容器。真实厂商登录和付费推理需单独验收。

## 分发

构建在 `dist/` 生成安装包，其中包含 Host、浏览器和 Typert 产物，以及上游 MIT 许可证。安装包和本地运行数据应与源码分开保存。

### 图标来源

图标仅用于标识对应产品，权利归各自厂商所有。构建时从 `assets/` 嵌入 PNG，运行时无需请求外部图标。

- [Codex](https://openai.com/codex/) 使用 OpenAI 桌面应用 26.1212.41730 内的 `icon-codex-light.png`。
- [Claude Code](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code) 使用 Anthropic 官方 VS Code 扩展 2.1.351 的图标。
- [Antigravity](https://antigravity.google/assets/image/antigravity-logo.png) 使用 Google 产品官网的彩色标志。

## 更多文档

参见 [Issue #4](https://github.com/yyquiet/mothership-dsh-plugins/issues/4) 和 [上游固定版本](https://github.com/zaimokuza-yoshiteru/dsh-acp-adapter/tree/v0.2.2-rc.5.7)。
