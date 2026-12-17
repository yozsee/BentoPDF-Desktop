# 高级功能验收

2026-11-28，本机 macOS arm64，BentoPDF v2.8.12。测试使用公开的合成语料，在原版工具页面上传、点击、处理和下载；导出文件再由独立的 pypdf/OpenSSL 检查。测试结果不代表任意文档都能保持排版，也不作为 OCR 准确率基准。

| 任务 | 检查内容 | 本机结果 |
| --- | --- | --- |
| 压缩 | 扫描图 PDF 从 3,597,249 降至约 229,333 字节，保留文本层 | 通过 |
| 加密与解锁 | AES-256，拒绝错误密码，正确密码可重开，解锁后保留两页文字 | 通过 |
| 表单与扁平化 | 文本框/复选框的字段值、外观流；扁平化后零字段、零 widget，显示内容保留 | 通过 |
| Word 转 PDF | 中文、英文、表格与金额 | 通过 |
| Excel 转 PDF | 表格内容、合计 802.35、一页输出 | 通过 |
| PowerPoint 转 PDF | 两页顺序与标题/正文 | 通过 |
| 英文 OCR | 图片型输入，识别结果与可搜索 PDF 的实际文字 | 通过 |
| 中文 OCR | 图片型输入，中文结果、可搜索文字、嵌入字体格式 | 通过 |
| 原文编辑 | 英文标题替换；“嵌入字体保持清晰”改为“字体嵌入保持清晰”，导出后重开 | 通过 |
| PDF 数字签名 | 临时自签测试证书，ByteRange 覆盖、OpenSSL CMS 完整性验证、篡改后拒绝 | 通过；未验证公共 CA 信任链 |
| 工作流与真实遮盖 | 原版 UI 导入四节点工作流，遮盖指定文字、旋转 90°、下载；保留无关文字，解码 PDF 对象中无目标标记 | 通过 |

已使用 Poppler 渲染核对 Word、中文编辑、表单、遮盖、OCR 和压缩输出。中文 OCR 最初暴露的 CFF 子集字体格式问题，已通过随包 TrueType 字体修复；修复后渲染器无该警告。字体格式头检查是额外回归，不能代替完整的 PDF 标准符合性检查。

## 跨平台复验中的发现

首轮 Windows CI 检出时曾因 Git autocrlf 改写 PDF 字节，导致 xref 偏移错误；测试语料现强制 binary 属性，并在运行前验证全部 SHA-256。独立检查器使用 ASCII 转义 JSON，避免 Windows 控制台编码影响中文检查。

首轮 Mac arm64 CI 出现过一次 Excel 文档加载等待超时，本机复跑通过；该现象保留为 Office WASM 的稳定性观察项，后续运行结果以报告为准。中文 OCR 在该 CI 样本中有一字误识。OCR 验收现比较全部四行语料的字符误差率（忽略空白、标点，阈值 10%），并严格要求导出文字与本次识别结果一致；报告记录实际误差，不声明百分百识别正确。

## 桌面兼容补丁

上游 UI、HTML/CSS、工具布局保持原样。构建脚本仅对生成资源应用三项兼容适配：

1. LibreOffice worker 先获取随包 Noto Sans SC 字体，在 WASM preRun 阶段装入虚拟文件系统，再启动引擎，修复 Word 中文缺字。
2. 上游简体中文回退字体 URL 指向同一份本地 TrueType 字体，避免 CDN 等待及 OCR 的 CFF 子集兼容问题。
3. Office 转换超过 90 秒无返回时，实际终止旧 worker、拒绝并清理待处理请求、释放旧 Blob URL，重新启动引擎并重试一次；第二次仍超时则通过原版错误提示结束。此恢复不等于已查明或修复 WASM 内部挂起的根因。大文档可能触及该时间限制。

字体 Git blob、字节数、SHA-256 和 OFL 许可固定在 `fonts.lock.json`；补丁在 `patches/libreoffice-cjk-font.mjs`。Office 恢复补丁位于 `patches/office-recovery.mjs`。故障注入测试在首个真实 Office worker 的转换请求中执行无限循环，将第一次 90 秒期限临时加速为 1.2 秒；确认旧 worker 被终止、新 worker 成功导出中文 PDF。正常转换及第二次尝试保留原时间预算。功能样本共 11 项，另有这一项恢复测试。

每次应用核对完整上游文件 SHA-256，版本变化时停止构建，要求维护者复核。安装包内的 `site/desktop-upstream.json` 记录原始和修改后的文件校验和。未改根目录上游源码。

## 重跑

```sh
cd desktop
npm ci
npm run prepare:site
npm run build
python3 -m pip install -r tests/requirements.txt
npm run test:advanced
```

需要 Python 3.12+ 和 OpenSSL 命令。Windows 默认使用 Git for Windows 附带的 OpenSSL；也可用 `BENTOPDF_OPENSSL` 指定可执行文件。`BENTOPDF_PYTHON` 可指定 Python。用 `BENTOPDF_ADVANCED_CASES=word,ocr-chinese` 只重跑指定任务。

报告、截图和导出文件写入忽略目录 `artifacts/advanced/`。证书与私钥是测试运行时生成的临时身份，不提交到仓库，也不上传为发布资产。报告不包含私人文档。

CI 的三个安装包矩阵运行同一套高级回归，随后安装真实 DMG/NSIS、启动安装后的应用并执行离线 3+2 页合并，最后删除副本或卸载。具体成功状态以 [Verified desktop release installers](https://github.com/CherryYang05/bentopdf-desktop/actions/workflows/desktop-release.yml) 的运行报告为准。

## 边界

OCR 的 worker/core/语言包及部分高级 WASM 仍可能联网获取；本次 OCR、压缩和工作流遮盖允许相关引擎资源下载。离线合并另有阻断外部 HTTP 的安装包测试。不能据此宣称所有高级工具完全离线。

尚未覆盖大量复杂 Office 排版、所有字体与语言、XFA、所有签名算法/信任链/吊销/时间戳、超大扫描件峰值内存、逐个批注按钮及全部工具。自签 PDF 证书的完整性测试与应用代码签名是两件事。
