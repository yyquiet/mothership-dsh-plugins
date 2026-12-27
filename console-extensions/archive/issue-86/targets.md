# Issue #86 · 跨端适配与独立应用外观

[架构总览](README.md) · [主题契约](contract.md) · [生命周期](lifecycle.md) · **评审稿，基线 `9fc117d`。** 首版已实现[受管主题](https://github.com/yyquiet/mothership/blob/main/packages/dsh-integration/README.md#受管主题)，独立导出保持仅品牌。下文的主题投影指宿主针对某一端筛选、校验后交付的参数和资产，不是主题 ZIP，也不是已发布的接口。

## 各端从哪里取得外观

| 使用场景 | 现行数据来源 | 主题接入提案与降级 |
| --- | --- | --- |
| 未登录的控制台 | 部署公开品牌，不依赖成员身份 | 仅平台默认主题中获准公开的登录子集。失败时仍能用安全登录页；不读上个账号的偏好 |
| 已登录的控制台 | [共享 Provider](https://github.com/yyquiet/mothership/blob/main/packages/ui/src/provider.tsx) 组合品牌与明暗模式 | 按当前身份和平台策略选择，根页面与浮层使用同一结果。没有可用选择时走[解析顺序](lifecycle.md#2-解析顺序) |
| 受管云端工作台 | 工作台网关按已建立的工作台会话提供品牌，管理插件读取，纯外观插件渲染 | 只交付该会话获准且运行包能识别的角色。缺少增强时保留原生布局、标志与配色 |
| 受管本地工作台 | 依设备版本及接入方式通过中转或本机直连；复用受管插件 | 外观能力按运行包核对，不从直连能力推断。旧启动器可用中转，不能因主题要求强制直连 |
| 独立导出应用 | 导出时生成的品牌快照、纯外观插件和匹配的运行模板 | 首版保持仅品牌。无平台会话、不查询在线主题、不随原部署切换；主题快照另行评审 |

## 受管工作台的交付路径

1. **交接先于外观。** [浏览器交接](https://github.com/yyquiet/mothership/blob/main/docs/arch/architecture.md#工作台浏览器交接)建立工作台身份。切换控制台账号不能改变旧工作台的归属；原身份已失效时按原流程拒绝访问，不能靠已有样式延长会话。
2. **管理插件取数据。** [管理插件](https://github.com/yyquiet/mothership/blob/main/packages/dsh-integration/image/workbench/client.mjs)读取现有 `GET /api/v1/workbench/appearance` 并发布品牌变化，同时负责账号、语言同步与连接恢复。旧响应保持不变。新客户端使用 `?visualTheme=1` 协商受限主题数据，详见[受管主题](https://github.com/yyquiet/mothership/blob/main/packages/dsh-integration/README.md#受管主题)。不把主题目录、票据或凭据交给渲染层。
3. **纯外观插件只呈现。** [外观插件](https://github.com/yyquiet/mothership/blob/main/packages/dsh-integration/image/appearance/client.mjs)接收品牌、映射原生 `theme.overrideTokens` 和公开插槽。只接受已验证的明暗色板、字体和可选场景图。原生端缺少舷窗能力时显示标志，不替换会话页面，不修改 DSH 源码。主题资产失败不触发重连或业务请求重放。
4. **分别验证版本。** 更新控制层不等于更新运行包。受管管理插件和纯外观插件按整代升级或回退，不能混装。两端均支持 `directApi: 2` 才提供本机直连；只升级运行包不能升级固定启动器的交接协议。见[应用导出运维](https://github.com/yyquiet/mothership/blob/main/docs/operations/deployment.md#应用导出运维)和[本地接入](https://github.com/yyquiet/mothership/blob/main/docs/operations/deployment.md#本地原生工作台接入)。

## 独立应用不继承受管权限

[现行导出边界](https://github.com/yyquiet/mothership/blob/main/docs/arch/system-resources.md#dsh-应用独立导出)与[品牌快照实现](https://github.com/yyquiet/mothership/blob/main/packages/dsh-integration/image/standalone.mjs)只从有效品牌中选取 `name`、`title`、`logo`、`favicon`、`preset`、`primary`。不导出登录文案和背景、工作台管理插件、平台登录、成员偏好、会话或平台资源服务。品牌无效时沿用现行默认品牌处理。独立应用的外观须能在原控制层不可达时启动，不代表业务插件无需外部服务。

| 交付方式 | 决策与约束 |
| --- | --- |
| 仅品牌 | 首版沿用，不把成员当前选中的主题、字体或舰景自动放进导出包 |
| 主题快照 | 待评审。若开放，导出时单独核准再分发权，按制品摘要固定可用角色和本地资产。无授权不得打包，缺必要素材不得宣称快照完整。导出前说明降级或阻止生成，不以在线地址补齐 |
| 应用专属外观 | 远期议题，不为此预建第二套主题 SDK 或管理入口 |

**资产的公开展示、受管工作台使用和独立再分发是三项独立许可。** 例如允许员工在工作台使用商业字体，不代表可把字体文件交给客户。登录页公开可见的插画也不自动具备再分发权。若将来开放快照，必须说明导出后原平台无法靠撤权收回离线副本，并解决许可凭证、版本追溯和体积预算问题。

## 验收用例

本机隔离验证见[实施记录](../issue-8/implementation.md#首版验证记录)。以下仍是每次部署的验收步骤，真实设备、部署域名、客户资源和人工读屏需在目标环境确认。

- 同一浏览器依次匿名、登录、切换账号、退出；旧请求晚到时不覆盖新身份的结果。已打开的工作台不随控制台换人。
- 分别验证旧运行包、新运行包缺插槽、新运行包支持增强。品牌响应保持兼容；云端与本地均能操作原生侧栏、输入和恢复入口。
- 在受管工作台启用[母舰工作台插件 1.0.10](https://github.com/yyquiet/mothership-dsh-plugins/blob/a97145cf67d22d1b8cca2c68450a33f33b89929e/orbital-workbench/README.md)，分别验证无主题键、母舰、深绿和撤回。切换时保持原生中英文、工具栏、问候语、会话署名、选择弹窗和草稿。核对图片摘要命中后保留装饰，换账号或撤权后清理旧图。
- 新运行包搭配旧启动器仍走中转；支持直连时再测直连。区分交接失败、会话失效和装饰图损坏，按 [#8 工作台模板](../issue-8/patterns/workbench.md)检查提示与动作。
- 导出后检查交付清单和品牌字段，断开原控制层验证独立外观。未获准再分发的主题资产、平台地址依赖和成员凭据不得由外观路径带入。
