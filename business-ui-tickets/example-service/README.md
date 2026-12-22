# 工单独立示例服务

本目录不是 DSH Bundle。它是 `business-ui-tickets` 的独立 Node.js 24 / SQLite 演示服务，只保存虚构样例数据；不接收 DSH 平台的 Cookie、Token、工作台身份或 Agent 调用凭据。

## 启动与重置

在本目录中执行（无第三方依赖、无构建步骤）：

```sh
npm run seed
npm start
```

`seed` 首次初始化数据库、生成随机演示密码（只输出到当前终端），创建如下账号和工单。已初始化数据库不重复生成密码。退出服务后，可执行 `npm run reset` 明确删除本演示库中的业务数据及会话，生成新的样例和密码；不使用生产数据。

| 登录名 | 客户 ID | 权限 |
| --- | --- | --- |
| alice | customer-a | 可读取、转派本客户工单 |
| bob | customer-a | 可读取本客户工单，不可转派 |
| carol | customer-b | 可读取、转派本客户工单 |
| dave | customer-b | 可读取、转派本客户工单 |

公开工单引用：`TKT-1001`、`TKT-1002` 属于 customer-a，`TKT-2001` 属于 customer-b。候选处理人限于同一客户的启用账号。登录名同时是账号 ID；密码不是样例源码的一部分。

本地服务默认 `http://127.0.0.1:8787`。从浏览器打开 `/login`，输入演示账号和密码；回到工单卡片重新查询。浏览器打开 `/logout` 并确认退出，也可由卡片调用退出 API。切换账号重新登录即撤销同一浏览器的旧登录会话。服务重启不丢失工单、版本、操作回执和审计记录。

## 配置

| 环境变量 | 默认值 / 意义 |
| --- | --- |
| `TICKETS_PORT` | `8787`，只监听 `127.0.0.1` |
| `TICKETS_ORIGIN` | `http://127.0.0.1:8787`，服务精确来源；若改端口则相应修改；HTTP 仅允许 `127.0.0.1` 或独立 `.localhost` 子域名，HTTPS 配置时必须是 HTTPS 来源 |
| `TICKETS_ALLOWED_ORIGINS` | 空，逗号分隔的额外工作台精确来源（协议、主机、端口），不允许通配符或 `null` |
| `TICKETS_DB` | 本目录 `.data/tickets.sqlite` |
| `TICKETS_TLS_CERT`、`TICKETS_TLS_KEY` | 两者同时设置时启用 HTTPS，输入本地 PEM 证书和私钥路径；由操作者提供浏览器信任的证书 |

HTTP 仅用于无真实平台凭据的本机回环演示。会话 Cookie 在 HTTP 下为 `SameSite=Lax`，HTTPS 下为 `__Host-` 前缀、`Secure`、`SameSite=None`；均为 `HttpOnly` 且无 `Domain`。跨站 Cookie 仍受浏览器策略限制，推荐同站 HTTPS。Cookie 不按端口隔离，真实工作台必须使用与工单服务不同的专属主机名，并保证平台 Cookie 不会发送到业务服务（例如平台和业务服务使用同站不同子域、各自 host-only Cookie）。同主机不同端口仅适用于隔离演示。不得以关闭浏览器安全机制的方式解决 CORS 或 Cookie 问题。示例服务不接受代理转发身份，始终只监听回环地址。

## HTTP 契约（v1）

所有 `/api/` 响应均为 JSON（无正文的预检请求除外）、`Cache-Control: no-store`；浏览器客户端固定服务来源，并使用 `credentials: 'include'`。不将账号密码、CSRF、受保护信息、幂等键或原始错误写入聊天工具参数、结果或模型历史。所有响应中的 ID 为字符串，版本为正整数。以下四类成功响应（session、ticket、transfer、operation）额外包含顶层 `sessionId` 字符串：每次登录产生的新会话比较标识，不是授权凭据。浏览器可将 GET 读取结果与当前会话标识比较，拒绝身份变化后迟到的结果；写请求仍必须携带确认时冻结的 CSRF。

| 方法/路径 | 请求 | 成功响应 |
| --- | --- | --- |
| `GET /login` | 浏览器顶层导航 | 服务自身的登录表单 |
| `POST /login` | 表单 `username`、`password`、登录 CSRF 字段 | 登录后回到服务自己的页面（不接受外部重定向地址） |
| `GET /logout` | 浏览器顶层导航 | 退出确认表单 |
| `GET /api/session` | 会话 Cookie | `{"account":{"id":"alice","customerId":"customer-a","name":"Alice"},"csrfToken":"..."}` |
| `GET /api/tickets/:ticketId` | 会话 Cookie；如 `TKT-1001` | `{"account":{"id":"alice","customerId":"customer-a","name":"Alice"},"ticket":{"id":"TKT-1001","title":"...","version":1,"status":"open","currentAssignee":{"id":"alice","name":"Alice"},"availableAssignees":[{"id":"bob","name":"Bob"}],"canTransfer":true}}` |
| `POST /api/tickets/:ticketId/transfer` | 会话 Cookie、`X-CSRF-Token`、JSON 正文（详见下方） | `{"receipt":{"idempotencyKey":"...","ticketId":"TKT-1001","version":2,"assigneeId":"bob","operationId":"...","committedAt":"..."}}` |
| `GET /api/operations/:idempotencyKey?ticketId=...&accountId=...&customerId=...` | 会话 Cookie，原操作的身份和目标 | 同一原回执；不存在且当前有权操作该目标时为 `OPERATION_NOT_FOUND` |
| `POST /api/logout` | 会话 Cookie、`X-CSRF-Token`、JSON 身份正文 `{"accountId":"alice","customerId":"customer-a"}` | `{"ok":true}` |

转派正文（仅这六个字段）：

```json
{
  "accountId": "alice",
  "customerId": "customer-a",
  "expectedVersion": 1,
  "assigneeId": "bob",
  "reason": "演示交接",
  "idempotencyKey": "e56c5979-cbe5-4735-83e3-4ba8c40db117"
}
```

前端必须冻结确认时的账号/客户、工单 ID（路由）、版本、接手人、原因、幂等键和 CSRF；身份变化、目标或输入变化使旧确认失效。服务端从自身会话验证真实账号与客户，不能信任客户端声明。原因去除首尾空白后必须非空，原始字符串最多 500 UTF-16 代码单元；幂等键允许 16-128 个 ASCII 字母、数字、下划线及连字符（推荐 `crypto.randomUUID()`）。同一客户/账号/键仅接受同一请求内容；同键同参已提交时返回原回执，不再修改版本、写审计。对已授权且格式正确的请求，版本冲突和候选人不合法的结果也按键保存，核对时返回相同错误；修改输入须新确认及新键。转派后重新 GET 工单验证最新处理人；原回执不代表当前状态。

错误统一形如 `{"error":{"code":"VERSION_CONFLICT","message":"Ticket version changed."}}`。客户端应仅根据稳定错误码映射公开提示，不自动展示或保存服务原始正文。

| HTTP | 错误码 | 处理 |
| --- | --- | --- |
| 400 | `INVALID_REQUEST` | 请求格式或参数错误 |
| 401 | `UNAUTHENTICATED` | 登录或重新登录，清理旧快照 |
| 403 | `FORBIDDEN`、`ORIGIN_DENIED`、`CSRF_INVALID` | 不开放写入；重新核验权限和身份 |
| 404 | `NOT_FOUND` | 不可读取或不存在的工单；不泄露跨客户存在性 |
| 404 | `OPERATION_NOT_FOUND` | 当前有权操作原目标，但该键尚无已记录结果；仅原确认仍在且身份有效时可用原键重试同一请求，不自动重发 |
| 409 | `IDENTITY_CHANGED` | 确认或核对的身份与会话不一致；清理旧内容 |
| 409 | `VERSION_CONFLICT`、`IDEMPOTENCY_CONFLICT`、`INVALID_ASSIGNEE` | 刷新并要求新的确认，不自动重发 |
| 500/503 | `INTERNAL_ERROR`、`SERVICE_BUSY` | 结果可能未知，按原键核对 |

## 权限与限制

- 会话 Cookie 为 HttpOnly；HTTPS 使用 Secure。写请求需明确允许的 Origin 和会话 CSRF。服务仅对显式允许的来源返回带凭据的 CORS 响应，拒绝其他来源。
- 每次请求从 SQLite 会话重新确定未过期（登录后 8 小时绝对过期）、启用的账号，重新检查工单客户归属、账号读写权限与工单状态。样例账号拥有本客户的统一工单读取权限，没有逐工单授权管理界面。旧确认在身份切换后即使新账号也有转派权仍被拒绝。候选处理人由数据库重新检查，限本客户启用且有读取权的其他账号，不允许转给当前处理人；只读账号没有转派权限。
- 测试外部撤权时，可在服务运行期间使用同一 `TICKETS_DB` 配置执行 `npm run account -- alice reader`（撤销写权限）、`npm run account -- alice no-read`（撤销读写权限）、`npm run account -- alice disabled`（禁用并撤销已有会话），用 `npm run account -- alice writer` 恢复权限；禁用后仍需重新登录。此命令仅供本机演示操作者使用，未开放管理 API。
- 变更、版本、原回执及审计记录在同一 SQLite 事务中保存；使用当前版本条件更新。同键不同请求拒绝，同版本不同键竞争只允许一次成功。回执再次查询也重新检查转派和目标读取权限。
- 前台快照 60 秒有效期、多标签页通知、刷新后待核对键的管理由工单客户端实现；服务本身不推送撤权消息。
- 这是本机隔离示例服务，不是面向互联网的认证系统。没有企业 SSO、账号管理界面、多实例高可用、完整防暴力破解或生产运维保障，不公开部署。

## 开发与测试

```sh
npm test
```

使用 Node 内置测试运行器、临时 SQLite 数据库和本机临时端口；不依赖已安装 DSH、不修改用户数据。覆盖登录退出、逐次鉴权、CORS/CSRF、身份切换、幂等并发和版本冲突、撤权、重启和重置；若本机有支持 `req -addext` 的 OpenSSL，还会生成临时证书并用显式信任的 CA 验证 HTTPS 和 Secure Cookie，不会关闭证书验证。源码、文档和测试可分发；禁止分发 `.data`、数据库、密码、私钥、环境配置和测试产物。本服务不必随 DSH 插件安装包一起打包。

### 隔离浏览器验证边界

在 Node 24.21.0、独立 Chrome 会话、两个 `127.0.0.1` 临时端口（无真实平台凭据）中已验证：服务登录表单，另一来源带凭据的查询与 Alice 转派给 Bob、重新查询版本 2，另一标签页登录 Bob 后旧 Alice 确认返回 `IDENTITY_CHANGED`、Bob 只读，退出后其他标签页再次查询返回 `UNAUTHENTICATED`。这不代表已在真实工作台验证跨源 Cookie 策略、客户端 60 秒有效期、通知或离线行为。HTTPS 测试为 Node TLS 客户端验证，真实工作台 HTTPS 和浏览器跨站 Cookie 仍需交付环境验收。
