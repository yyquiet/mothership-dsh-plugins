# Mothership DSH 插件

每个一级目录维护一个独立的 DSH bundle，包含自己的包清单、安装说明和测试。

## 插件

- [Peri](./peri/README.md)：`@mothership/dsh-peri`，当前版本 `0.5.0`。

## Peri 开发与测试

Peri 使用 DSH `0.2.2-rc.5` 的 SDK。请在匹配版本的 DSH 开发环境中解析其 peer dependencies，然后执行：

```sh
cd peri
npm run build
npm test
```

需要真实 Peri 进程的集成测试可通过 `DSH_PERI_TEST_EXECUTABLE` 指定 Peri `5.6.5` 可执行文件；未找到可执行文件时，该测试会跳过。其余测试使用测试替身，不调用付费模型。

Peri 当前直接维护和分发 `dist/0.3.3` 中的 JavaScript，`src` 是插件入口，因此这部分 `dist` 必须提交；构建脚本主要执行语法和清单验证。依赖、密钥、会话状态与本机临时探测文件不纳入仓库。
