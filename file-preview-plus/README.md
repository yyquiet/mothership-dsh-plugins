# File Preview Plus

DSH 右侧栏文件预览与文本编辑插件。

- 包名：`@local/file-preview-plus`
- 版本：`1.3.2`

## 功能

- 在浏览器内预览 Office 文档，不依赖 Host 安装 LibreOffice；渲染器按需加载。
- 预览正文选区支持复制、引用到聊天并添加可选评论；桌面使用右键，手机使用临时触控入口。
- 对工作区内受支持的文本、代码和配置文件提供 CodeMirror 源码编辑。
- Markdown 编辑提供源码与只读实时预览；保存时检查文件修订，避免覆盖外部修改。
- 图片、PDF 和电子表格继续使用内置预览，不开放编辑。

更完整的格式清单、交互与限制见 [中文详细说明](./docs/DETAIL.zh.md) / [English details](./docs/DETAIL.md)。

## 安装与使用

这是 DSH bundle，不是独立网页应用。当前实现使用 DSH Web 的模块加载器和右侧栏注入接口。

1. 将本目录放到 DSH Host 可访问的位置。
2. 在 DSH 的插件管理页面添加本插件目录的绝对路径并启用整个 bundle；也可在本目录执行 `npm pack` 后添加生成的安装包。
3. 打开会话中的文件，在右侧预览区域查看内容；选择正文可复制或添加到对话。受支持的工作区文本文件可点击预览工具栏中的编辑入口。
4. 停用整个 bundle 后恢复内置预览行为。

本插件已在 DSH `0.2.2-rc.5` 上验证。Mothership 上传时会检查安装包中 `package.json` 的 `engines.dsh` 字段，当前仅声明支持该版本。

## 配置

无插件专属用户配置。模型、工作区和文件访问权限沿用 DSH 会话设置。

## 权限与限制

- 仅编辑工作区内现存的 UTF-8 普通文件，大小不超过 2 MiB；只读会话不能保存。
- 不开放二进制、符号链接、Windows 目录联接、工作区外文件、Office、PDF、图片或电子表格编辑。
- Linux 使用目录描述符定位文件。Windows 和 macOS 逐级检查目录，核对实际路径和文件标识，再用同目录临时文件替换原文件。路径检查与替换之间仍有时间窗口，请避免在其他进程可随意替换目录的工作区中编辑。
- 保存为显式操作；修订冲突保留草稿，不强制覆盖原文件。未保存草稿仅存在当前页面内存中，不提供持久恢复。
- HTML 不执行，Markdown 预览不加载远程图片、不执行原始 HTML。
- 旧 Office 格式尽力渲染；加密文档、依赖宏的文档，以及未打包的 TIFF/EMF 可选解码能力不保证可用。

## 开发与测试

在支持项目依赖的 Node.js 环境中运行：

```sh
npm ci
npm run build
node --test test/*.test.mjs
```

- `npm run build` 根据 `vendor/viewer.js` 生成 DSH 异步预览分块，并从 `src` 构建编辑器分块与样式。
- 只重建编辑器可运行 `npm run build:editor`。
- `client.viewer.js`、`client.editor.js` 与相关 vendor 资源随插件分发；修改构建源后同步重建，勿只提交源文件而漏掉运行产物。
- 客户端集成测试需要 DSH 前端的源码映射。若未在默认的 Linux 全局目录安装 DSH，可将环境变量 `DSH_FRONTEND_ASSETS` 设为 `@deepseek-ai/dsh-web-frontend` 的 `dist/assets` 目录。单独验证编辑接口可运行 `node test/editing.test.mjs`。
- 测试覆盖预览交互、编辑接口、冲突与权限保护、异步分块和路由。自动化测试不替代真实浏览器的主题、触控与布局验收。

## 分发

```sh
npm pack
```

分发文件范围由本目录 `package.json` 的 `files` 字段决定。不要将依赖目录、凭据或本地临时产物加入插件项目。

## 更多文档

- [中文详细说明](./docs/DETAIL.zh.md)
- [English details](./docs/DETAIL.md)
