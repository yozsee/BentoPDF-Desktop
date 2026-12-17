# 桌面验证记录

验证日期：2026-11-28。上游基线为 BentoPDF v2.8.12 / `f1d685bcf607c904f0c6fb385e8048974a2bc8b0`。官方 Simple ZIP 的字节数、SHA-256 固定在 `upstream.lock.json`。

## 代码与运行环境

- 根目录的上游 `src/`、`public/`、网页 package/lock、Vite 配置与 LICENSE 保持原样，原 README 完整存于 `README.upstream.md`。
- 生成的站点有三项明确记录的桌面兼容补丁：LibreOffice 加载本地字体，简体中文回退字体改为本地 TrueType，Office worker 超时终止与一次重试。完整文件校验、来源与许可见 [高级验收](ADVANCED-VALIDATION.md)。
- TypeScript 编译、4 项路径/安全头/HTTP 服务单测、2 项真实 Electron 回归通过。
- 原版中文首页在 Electron 中显示。静态服务只监听 `127.0.0.1`，端口写入 userData；安全上下文、crossOriginIsolated、SharedArrayBuffer、本地偏好持久化检查通过。
- 沿用上游 `_headers` 的 CSP 与隔离头，renderer 无 Node 全局，无通用 IPC/preload。
- 固定 CoherentPDF 2.5.5 随包提供并保留许可，使用上游已有设置键配置本地 URL，不覆盖用户自定义地址。
- 原版合并工具在临时 profile、阻断外部 HTTP/HTTPS 的条件下，3+2 页输入经实际下载保存后重开为 5 页，来源顺序与页面尺寸保留。
- 11 项高级任务的合成样本验收、独立文件检查及限制见 [ADVANCED-VALIDATION.md](ADVANCED-VALIDATION.md)。

测试自动指定下载保存路径，未人工点选所有系统保存对话框。测试使用公开合成样本，不作为性能或 OCR 准确率基准。

## 平台与安装器

早期壳基线提交 `c6fc41f` 的 [Windows/macOS CI](https://github.com/CherryYang05/bentopdf-desktop/actions/runs/46122954069) 已通过；[早期安装器构建](https://github.com/CherryYang05/bentopdf-desktop/actions/runs/46123047370) 已完成。它们不包含后续中文修复，不作为本次发布资产。

当前 [安装验收工作流](https://github.com/CherryYang05/bentopdf-desktop/actions/workflows/desktop-release.yml) 分别在原生 macOS arm64、macOS x64、Windows x64 runner 执行：

1. 干净安装依赖、校验上游资源与字体、类型/协议/桌面/高级功能检查。
2. 构建对应架构 DMG 或 NSIS，记录字节数、SHA-256、源码提交。
3. Mac 只读挂载 DMG 并复制 .app；Windows 在临时目录进行当前用户安装。
4. 启动安装后的应用，检查原版 UI、安全隔离、本地引擎；阻断外网并完成真实 3+2 页合并。
5. 关闭应用、删除副本或卸载，检查临时 profile 与安装目录清理。
6. 仅上传成功验收的安装器，聚合时再次核对原清单 SHA-256。

Mac 默认 ad-hoc 签名，不需证书，验收要求 `codesign --verify --deep --strict` 成功；没有 Apple Developer ID/公证。Windows 未做发布者证书签名。自动验收不修改 quarantine、Gatekeeper、SmartScreen 或系统执行策略，也不等同于浏览器下载后的首次 Finder/交互式 SmartScreen 打开。

## 发布与体积

正式安装包与 SHA-256 从 [GitHub Releases](https://github.com/CherryYang05/bentopdf-desktop/releases) 获取；各平台字节数及源码提交以对应 Release 的 `package-manifest.json` 为准。早期本机包已被后续字体修复替代，不再在这里列旧体积。

安装器下载体积、安装后应用体积、运行内存是不同口径。完整安装包包含 Electron、官方工具资源、本地 CoherentPDF 与中文字体；保留功能，未通过删工具缩减体积。

## 未覆盖

全部工具逐项验收、任意复杂 Office 文档保真、所有中文字体/语言、XFA、完整证书链/吊销/时间戳、超大扫描件峰值内存、所有批注按钮、人工交互式安装、公证与应用商店上架。部分高级引擎与 OCR 资源仍需联网，不能据此宣称所有工具完全离线。
