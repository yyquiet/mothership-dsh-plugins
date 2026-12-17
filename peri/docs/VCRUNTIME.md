# Microsoft Visual C++ 运行库

`vendor/win32-x64/VCRUNTIME140.dll` 是 Microsoft Corporation 的 Windows x64 运行库文件，随 Peri 插件提供，保留微软签名和原始文件内容。仅用于插件管理的 Windows x64 版 Peri。Linux 和 macOS 不加载该文件。

## 来源与校验

- 微软官方 [Visual C++ 运行库下载页](https://learn.microsoft.com/zh-cn/cpp/windows/latest-supported-vc-redist?view=msvc-170)及本次使用的 [14.52.37025 x64 安装包](https://download.visualstudio.microsoft.com/download/pr/c5d455ba-0384-409f-a5c4-c8faba4b0205/7ACA0477C32519E54D888102ECF02495C8C05F83D61858A73BF75958DDC29835/VC_redist.x64.exe)。
- 安装包 SHA-256 为 `7aca0477c32519e54d888102ecf02495c8c05f83d61858a73bf75958ddc29835`。
- 从 x64 Minimum Runtime 的 `cab1.cab` 提取 `vcruntime140.dll_amd64`，以运行时文件名 `VCRUNTIME140.dll` 原样保存。文件大小为 176496 字节。
- DLL SHA-256 为 `79fff492268d30dd8a9b0d36ad40f9fb1128fe9c94f3b1fb5059f31a38584055`。

## 再分发和维护

该文件适用微软许可。发布含此文件的插件前，发布方需持有适用的 Visual Studio 许可并遵守相应的再分发条款。请参阅[微软可再分发文件清单](https://learn.microsoft.com/en-us/visualstudio/releases/2026/redistribution#visual-c-runtime-files)及[许可条款目录](https://visualstudio.microsoft.com/license-terms/)。

更新时请核对微软来源、签名和 x64 架构，同步更新安装器、测试及本说明中的哈希。运行 `npm run build` 和 `npm test`，并在最终的 `.tgz` 中复核 DLL。
