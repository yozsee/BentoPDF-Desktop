# BentoPDF Desktop

将 [BentoPDF](https://github.com/alam00000/bentopdf) 官方网页版封装为 Windows / macOS 桌面应用。**直接复用原版 UI、工具布局和交互，不另外设计一套界面。**

![BentoPDF 原版中文界面在 Electron 中运行](desktop/assets/screenshot.png)

本仓库是社区桌面封装，不是 BentoPDF 官方桌面发行版。上游贡献者拥有其代码与品牌的相应权利。

## 下载

体验新版可下载 [0.1.1 预览版](https://github.com/CherryYang05/bentopdf-desktop/releases/tag/desktop-v0.1.1-preview.1)，提供 Apple Silicon Mac 和 Windows x64 安装包，附验证摘要与 SHA-256。Intel Mac 尚未通过本版完整验收，暂不提供 0.1.1 安装包。

从 [v0.1.0 Release](https://github.com/CherryYang05/bentopdf-desktop/releases/tag/desktop-v0.1.0) 获取安装包：Apple Silicon Mac 选 `mac-arm64.dmg`，Intel Mac 选 `mac-x64.dmg`，Windows 选 `win-x64.exe`。同一 Release 附带 SHA-256、源码提交及验收记录。

Mac 使用免费 ad-hoc 签名，尚未 Apple 公证；Windows 未做发布者证书签名。个人使用无需购买证书，但首次运行可能出现系统确认提示。

Windows x64、Mac arm64 / x64 均已通过 [发布前完整验收](https://github.com/CherryYang05/bentopdf-desktop/actions/runs/46129828736) 与 [发布后重新下载、安装、PDF 处理及卸载检查](https://github.com/CherryYang05/bentopdf-desktop/actions/runs/46131647730)。功能样本共 11 项，另有真实 Office worker 卡住后的恢复测试。中文 OCR 在 Mac arm64 的控制样本中有误识，仍需校对；各项结果与边界见 Release 附带的验收报告。

**2026-12-01 补测：**公开安装包在 Apple Silicon、Windows x64 和 Intel Mac 上的安装、启动及离线合并均通过。完整高级样本中，Apple Silicon 与 Windows 为 12/12；Intel Mac 为 8/12，Word、Excel、PPT 和 Office 恢复任务在引擎初始化 69% 超时。因此暂不承诺 Intel Mac 的 Office 转换正常。[Windows 复验](https://github.com/CherryYang05/bentopdf-desktop/actions/runs/46594605722/job/142460511711) · [Intel 失败记录](https://github.com/CherryYang05/bentopdf-desktop/actions/runs/46594605722/job/142460511552)。0.1.1 兼容修复现以预览版提供 Apple Silicon 与 Windows 安装包；Intel 完整验收尚未通过。预览版源码对应 `desktop-v0.1.1-preview.1`，正式版仍为 0.1.0。

## 采用的版本

| 项目 | 固定值 |
| --- | --- |
| BentoPDF | [v2.8.12](https://github.com/alam00000/bentopdf/releases/tag/v2.8.12) |
| 源码提交 | `f1d685bcf607c904f0c6fb385e8048974a2bc8b0` |
| 网页资源 | 官方 `dist-simple-2.8.12.zip`，134,181,686 字节 |
| SHA-256 | `6a8dde12dde0feb834a2bcd3d8d2f63eeda784fa3644b20a8b904a0d43c67334` |
| 桌面层 | Electron + TypeScript + electron-builder |
| 许可 | AGPL-3.0-only；第三方组件保留各自许可 |

Simple 是上游提供的自托管版本：保留全部 PDF 工具及其原版操作界面，精简官网宣传内容。网页资源在构建时下载并校验后随应用打包；另固定携带 CoherentPDF 2.5.5、Noto 中文字体与许可声明，桌面窗口加载本机资源。

## 功能

沿用上游已有的页面整理、合并/拆分、编辑/批注、表单、图片与 Office 转换、OCR、压缩、工作流等工具入口。完整工具说明见 [上游工具文档](https://www.bentopdf.com/docs/tools)。

已有压缩、加解密、表单与扁平化、Word/Excel/PPT、中文/英文 OCR、原文编辑、签名完整性、工作流与遮盖的合成样本验收，见 [高级功能记录](desktop/ADVANCED-VALIDATION.md)。这不表示已经逐项验证所有工具。部分功能需要额外引擎、语言包或联网，具体条件与桌面验证记录见 [desktop/README.md](desktop/README.md)。不将“存在工具入口”视为功能验收通过。

## 开发与运行

需要 Node.js 22 LTS / 24 LTS 与 npm。桌面层独立放在 `desktop/`，不要求安装根目录的整套网页开发依赖。

```sh
cd desktop
npm ci
npm run prepare:site
npm run build
npm start
```

`prepare:site` 会获取固定上游发布包并验证 SHA-256。也可使用已下载的文件，避免重复联网：

```sh
BENTOPDF_RELEASE_ZIP=/absolute/path/dist-simple-2.8.12.zip npm run prepare:site
```

Windows PowerShell：

```powershell
$env:BENTOPDF_RELEASE_ZIP = 'C:\Downloads\dist-simple-2.8.12.zip'
npm run prepare:site
```

没有改动上游页面时，直接使用官方发布包，可减少源码构建链的维护成本。需要修改网页逻辑时，在根目录按 [README.upstream.md](README.upstream.md) 安装和构建上游源码，通过 `BENTOPDF_SITE_DIR=../dist npm run pack` 打包对应的本地 `dist/`（路径相对于 `desktop/`）。脚本记录源码提交和工作区状态；不要把不同版本源码与发布包混用。

## 构建桌面应用

```sh
cd desktop
npm test
npm run test:desktop
npm run pack
npm run dist:mac   # 在 macOS 上构建 DMG / ZIP
npm run dist:win   # 在 Windows 上构建 NSIS 安装器
```

已通过 [Windows/macOS 桌面回归](https://github.com/CherryYang05/bentopdf-desktop/actions/runs/46122954069)。测试安装包在 [Desktop installers 构建产物](https://github.com/CherryYang05/bentopdf-desktop/actions/runs/46123047370) 下载，GitHub Actions 也提供后续手动打包流程。Mac 默认使用无需证书的 ad-hoc 签名，未做 Apple 公证；Windows 未做发布者证书签名。个人使用无需购买证书，但系统可能要求确认。三个原生平台/架构的安装、启动、PDF 处理和卸载检查由 [安装验收流程](https://github.com/CherryYang05/bentopdf-desktop/actions/workflows/desktop-release.yml) 执行。实际运行与打包状态记在 [desktop/VALIDATION.md](desktop/VALIDATION.md)。

## 桌面层的范围

- 统一 Chromium 运行环境，复用上游网页的文件选择与下载流程。
- 只提供窗口、菜单、回环静态资源路由、下载保存及生命周期处理。
- 使用端口持久化的本机回环 HTTP origin，支持上游本地偏好与缓存持久化。
- 启用渲染沙箱和上下文隔离，网页无法访问 Node.js；不注入通用文件系统或 IPC API。
- 为本地页面提供 COOP/COEP 等必要响应头，支持上游依赖的 Worker、WASM 与隔离环境。

## 体积与离线

Electron 自带 Chromium/Node.js，因此完整安装包会明显大于网页 ZIP。体积优化依靠原版 Simple 资源、明确的打包白名单、ASAR 与安装器压缩，不删除工具来缩小数字。ASAR 本身不是压缩格式。安装包、安装后体积与内存是不同口径，以具体平台构建记录为准。

**打包网页不等于所有高级功能都能完全离线运行。** 除已本地化的 CoherentPDF 与中文字体外，上游部分 WASM、OCR worker/core、语言数据和字体仍按配置加载；数字签名验证或证书链获取也可能联网。完全隔离网络前需按上游自托管文档准备相应资源并逐项验证。

## 二次开发与上游同步

1. 根目录保留上游源码，桌面适配集中在 `desktop/`。
2. `desktop/upstream.lock.json` 记录版本、资产与校验值。
3. 升级时同时核对源码提交、官方发布包、SHA-256 和第三方许可。
4. 保持上游 UI 原样；当前字体与 Office 恢复补丁对完整上游资源文件核对 SHA-256，升级需显式复核。
5. 上游文档保留于 [README.upstream.md](README.upstream.md)，桌面专属说明在 `desktop/`。

## 致谢与许可

核心功能和界面来自 [BentoPDF 及其贡献者](https://github.com/alam00000/bentopdf)，桌面运行与打包使用 [Electron](https://www.electronjs.org/) 和 [electron-builder](https://www.electron.build/)。保留上游署名、版权、许可及第三方声明，桌面新增代码同样以 **AGPL-3.0-only** 提供。分发应用时请同时提供对应源码和构建说明，详见 [LICENSE](LICENSE)。
