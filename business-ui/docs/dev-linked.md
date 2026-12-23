# 在已登录的工作台热加载 Business UI

`dev:linked` 是安装包随附的开发命令，不是网页里的开关。它让你保留当前 Chrome 标签页、登录身份、真实模型与会话，在本机编辑源码。无需浏览器扩展、远程调试端口或复制 Cookie。正常安装不会启动监听器。

**只用于你有管理权限、本人独占的本机开发工作台。** 所有连接该工作台的页面都可能运行调试代码，调试代码拥有与插件相同的页面权限。真实模型调用可能计费，业务提交会实际生效。只使用可信源码，避开提交中的操作，不要在共享或生产工作台使用。只有网页访问权限时，无法从浏览器直接联调。

## 一、准备开发副本

1. 安装并启用 Business UI。打开工作台中的一个会话，确认右上角已有 Business UI 按钮。需要 DSH Web `0.2.2-rc.5`、已启用的原生客户端 HMR，以及本机 Node.js 24、npm。
2. 保留安装用的 `.tgz`，解压到一个**新的、空的开发目录**，不要在 DSH 安装目录内编辑或安装依赖。例如在安装包所在目录执行：

```sh
mkdir bui-dev
tar -xzf local-business-ui-0.2.5.tgz -C bui-dev --strip-components=1
cd bui-dev
npm install --include=dev --ignore-scripts
npm run dev:linked -- --help
```

已有相同版本仓库源码时，可直接进入 `business-ui`，执行 `npm ci --ignore-scripts`。后续命令均从开发副本或仓库的引擎目录运行。仅调试引擎不需要克隆 Mothership，不需要安装工单或工序包。

## 二、连接工作台（两种方式选一）

### 本机 Docker 版 Mothership

保持工作台运行。复制**工作台**地址栏的协议、域名和端口，不要使用管理控制台地址，不要带登录参数、路径或会话链接。在终端执行，按提示粘贴地址：

```sh
printf '工作台地址：'; read -r WORKBENCH
npm run dev:linked -- --workbench "$WORKBENCH"
```

要求本机 Docker CLI 能访问本地 socket。命令只接受 `<工作台 UUID>.localhost`，按 `/workspace/workspaces/<工作台 UUID>/data` 精确匹配挂载到 `/data` 的运行中沙箱，在其中以 `node` 用户运行。默认节点容器是 `mothership-sandbox-node-1`，Compose 项目名不同时通过 `--node 容器名` 指定。找不到唯一匹配时不会选择其他沙箱。不支持远程集群。

### 本机原生 DSH Web

以运行 DSH 的同一用户提供该实例实际的 `DSH_HOME`（包含 `profiles/web` 的目录，不是工作区项目目录）：

```sh
npm run dev:linked -- --home "${DSH_HOME:?请先设置目标实例的 DSH_HOME}"
```

两种方式均要求目标包在 `profiles/web/node_modules` 中独立安装，包名和入口匹配，允许创建硬链接并原子替换文件。符号链接安装、只读目录和非标准入口不适用。

默认严格要求安装包与源码版本相同。直接用仓库源码预览下一补丁版时，确认宿主、补丁、Host、Worker、客户端分块和服务地址兼容后，可以追加 `--installed @local/business-ui@0.2.4` 精确指定已安装的基线。每个版本不同的业务包单独重复 `--installed 包名@版本`，只接受同一主次版本的较早补丁版，目标版本不匹配时拒绝覆盖。仅更新浏览器客户端，不改安装清单或企业发布版本。

## 三、确认生效和联调业务包

终端出现 `已同步 @local/business-ui` 后，原页面标题栏应多出 **联调**。打开开发副本中的 `src/host.tsx`，把 `<strong>联调</strong>` 暂时改为 `<strong>调试中</strong>` 并保存。无需手动刷新就能看到变化；撤销并保存即可改回。已同步只表示文件就绪，页面标记才表示浏览器已加载。

默认只监听引擎。若要一起开发业务包，先停止原命令，在工作台安装并启用同版本业务包，在本机准备各自的开发副本及依赖，再重复使用 `--package`。以下示例使用仓库内两个相邻目录，工单服务需要已启动、允许该工作台来源，并使用与安装包一致的地址和渲染模式：

```sh
npm --prefix ../business-ui-work-steps ci --ignore-scripts
npm --prefix ../business-ui-tickets ci --legacy-peer-deps --ignore-scripts
printf '工单服务 Origin：'; read -r TICKETS_SERVICE_ORIGIN
export TICKETS_SERVICE_ORIGIN
npm run dev:linked -- --workbench "$WORKBENCH" \
  --package ../business-ui-work-steps --package ../business-ui-tickets
```

- 工单包必须显式设置 `TICKETS_SERVICE_ORIGIN`，不含路径或凭据。`TICKETS_RENDERER` 默认 `openui`，原生模式用 `native`。只联调工序时省略工单参数及其依赖和环境变量即可。
- 自有业务包使用[业务包接入指南](integration.md)的注册方式。联调命令支持作用域包名、`./client` 导出为 `./client.js`、`src/` 源码、`scripts/build.mjs` 构建入口及 `cordis.patch.yml`。构建在副本运行，可用输入为上述目录、清单、可选 `index.js` 及已安装依赖。产物为根目录 `client.js` 与已安装的 `client.<名称>.js` 分块。
- 保存 `src/` 后只重建对应包。编译失败保留上一版，修复后保存重试；首次引擎构建失败需重新启动命令。重挂载会清空受影响插件的组件状态和未提交表单。Host、Worker、服务端、清单及新增分块需正式构建更新。这里不提供隔离环境的 `demo-ticket`、`alice` 等模拟指令。

## 四、退出和恢复

在运行命令的终端输入 `q` 回车或按 `Ctrl+C`。看到 `已恢复原版客户端`，页面上的“联调”字样消失，即恢复安装版本。不会卸载插件、改变企业安装来源或回滚已提交的业务数据。发布、升级、卸载或切换工作台实例前先退出联调。

命令临时替换目标客户端文件，在 `profiles/web/.business-ui-linked` 保留原件和恢复记录。连接中断时目标端会在输入关闭或约 30 秒收不到心跳后尝试恢复。如果沙箱也被强制停止，待工作台重新运行、确认没有其他联调进程后执行：

```sh
npm run dev:linked -- --workbench "$WORKBENCH" --restore
```

原生模式改用 `--home "$DSH_HOME" --restore`。恢复不需要重新传入业务包。若检测到安装文件被其他操作替换，命令会拒绝覆盖，保留备份供核对；不要直接删除备份。页面未更新时，请检查该工作台是否在线、插件是否启用，以及「设置 → 插件 → 插件列表」中的客户端同步错误。运行时激活失败不同于编译错误，修复后再次保存或退出联调。
