# Proposal

## Why

iOS 原生 PDF 扫描页缺少 Vision provider，iOS 和 Android 的 WebView 阅读器缺少访问宿主原生 OCR 的通道。HAM-440 通过现有 `extraOCR` 契约补齐两端的离线识别、原图定位与选字能力。

## What Changes

- iOS 原生 PDF 给 `NativePdfReader` 注入 Vision provider。识别现有页面 PNG，输出可用于原图选字的归一化文字框。
- Android PDF 继续由 WebView 阅读。WebView 内 Reader 的 `extraOCR` 经 RN 桥调用随 APK 交付的 ML Kit 中文识别器，并接回识别结果。Android 原生 PDF 阅读不在本次范围。
- iOS 使用 WebView 绘制 PDF 时，Reader 通过同一 v1 OCR 桥调用已有的 Vision 模块。
- 宿主沿用现有 OCR 开关、页范围、`onOcrTextsChange`、持久化及 `onOcrError`；识别失败或旧会话结果不得清除已确认的阅读数据。识别仅使用已有页面图像，无新增相机或相册权限。
- **Web 默认路径冻结**。冻结 `src/components/IntermediateDocumentViewer/ocrContent.ts` 的默认实现、`vite.config.ts` 中 Web OCR 的 onnxruntime/image-parser 处理、以及桌面 Web 在无 provider 时的行为与结果。保留现有 OCR 单测，新增直接调用 Web 版 `fetchOcrContent` 且省略 provider 的回归断言，验证仍调用 `@hamster-note/image-parser` 的 `ImageParser.encode` 并返回既有结果。iOS 和 Android 的 WebView 无原生 provider 时同样沿用此默认实现。

## Capabilities

### New Capabilities

### Modified Capabilities

- `expo-reader-host` 增加 iOS 原生 PDF、iOS WebView PDF 及 Android WebView PDF 的 OCR provider 行为、共用的 WebView 宿主 OCR 协议、结果及数据兼容约束。

## Impact

- 影响 Reader 仓库的 `app/modules/reader-pdf`、Expo Reader 宿主、共享桥接协议和 `webview/` bundle。iOS 链接 Vision，Android 通过 Gradle 打包 ML Kit `text-recognition-chinese`。
- 公共 `ReaderExtraOcr` 签名保持原样。已有宿主桥版本和存储路径继续兼容，新增内部 OCR 消息只在能力协商成功后启用。
- 与进行中的 `add-ios-native-pdf-reading` 共用 iOS provider 和 canonical 入口。本 change 交付已确认的具体 Vision provider，沿用该 change 的选择、写权和快照约束。

## 冒烟 / 自测用例

使用同一份由位图嵌入生成的扫描 PDF。首页包含上下分离的高对比简体、繁体和英文文本行，如 `简体 中文`、`繁體 測試`、`OCR TEST 123`，保留每行在源图上的预期区域。另备空白页和带文本层的对照页。先确认扫描页 PDF.js `getTextContent().items` 为空，记录最终样本 SHA-256。设备验证使用干净文档缓存，核对设备日志、识别文本和截图时使用同一 SHA 的构建。

| 工单目标 | 步骤 | 期望与判定 | 验证入口 |
| --- | --- | --- | --- |
| 1. iOS 扫描页 | 在 Expo iOS 宿主打开样本的原生 PDF 布局，确认关闭 OCR 时扫描页无伪造选区，开启后等待 Vision 返回。在原图的三行位置分别选字，再在相邻空白点尝试选择。 | Vision 结果含三个预期片段（允许去除空白后比较），各行选区中心位于预登记的同一行源图区域，空白不能命中样本文字。留存识别来源、选区截图、选中文字和首轮原始日志，确认无「需要配置 extraOCR provider」错误。 | 构建用 `yarn host:ios`，验收在 iOS 模拟器或真机。Chromium 可以断言注入文字后的 Web 选区行为，无法执行 PDFKit 页面图像、Vision 模块和实际 iOS 原生 PDF 文字交付。 |
| 2. Android 扫描页 | 安装随 APK 带识别器和 WebView 资源的构建，首次识别前断开网络并保持离线。打开同一 PDF，在宿主现有 OCR 配置入口启用，采集请求 ID 的 Web→RN→ML Kit→Web 记录，在原图相同行位置选字并关闭重开。 | 同一 ID 的请求、ML Kit 成功和 Web 收到结果可对应。三行预期片段与各自预登记区域匹配，空白不误命中，重开恢复已确认 OCR 数据；日志/桥接证据确认原生引擎。 | 构建用 `yarn host:android`，离线步骤使用可脱离 Metro 的安装包。真实 WebView/RN/ML Kit 往返仅 Android 模拟器或真机可测。Chromium 用模拟宿主在同样的位图上断言 DOM OCR 层与原图位置、选中文字和空白命中行为。 |
| 3. 统一输出 | 分别把两平台的中英混合结果夹具交给 provider adapter，再把 `getContent()` 交给 `nativeCanonicalPageFromOcr`。用多块及非 BMP 字符的夹具复测 UTF-16。 | 输出四点坐标有限且在 `[0,1]` 内，框与源图区同向。canonical 非空，`boundaries.at(-1)?.offset === text.length`，逐项检查边界和 glyph 的矩形坐标有限。 | 单测 `yarn test:run`。 |
| 4. Web 无 provider | 调用 Web 版 `fetchOcrContent`，省略 provider，用可观测的 `ImageParser.encode` 和固定首屏结果。同时用 Chromium 打开桌面 Reader 的扫描页，启用 OCR 时不传 `extraOCR`，在 Playground 测试页使用确定性 parser 测试替身。 | 单测断言原图片 Blob 交给 `ImageParser.encode`、首屏内容按既有默认实现返回。Chromium 断言无 RN OCR 消息、预期 OCR DOM 文本可在原图位置选中。用 `git diff <基线SHA> -- src/components/IntermediateDocumentViewer/ocrContent.ts vite.config.ts` 核对冻结文件无改动。 | 单测 `yarn test:run`，新增 Chromium 入口 `node scripts/check-native-ocr-browser.mjs`。该入口在开发阶段实现。 |
| 5. 质量门槛 | 同一交付 SHA 顺序运行 `yarn test:run`、`yarn typecheck`、`yarn host:check`。 | 各命令退出码 0，保留原始输出。现有 OCR 用例继续通过，`host:check` 的 `build:webview`、`verify:webview` 和 `typecheck:host` 全部完成。 | 无设备，Vitest、类型和构建校验。 |
| 6. 验证分工及取证 | 先运行第 3 至 5 项及第 2、7 项的 Chromium 断言，再执行第 1、2、7 项的专项设备断言。回评逐条填写验证环境、实际执行命令、SHA、时间和原始结果。 | 设备证据逐条写明「断言、已查 Web 入口、Chromium 的覆盖缺口和原因」。iOS 聚焦实际 Vision 识别与交付，Android 聚焦离线 ML Kit，两端 WebView 路径取证实际 RN↔WebView 往返。设备不可用时记录具体未覆盖项和原因，保留已通过的 Web 结果。 | Web 用 `yarn test:run` 和新增 Chromium 入口，并参考现有 `yarn check:web-selection`。设备补足第 1、2、7 项的宿主及原生断言。 |
| 7. iOS WebView 扫描页 | 在 iOS 用 Web 渲染打开样本，启用 OCR，在第 1 页的中英原图位置选字，确认保存后重开。 | 同一请求 ID 对应 Vision 请求与成功响应，OCR 文字对准原图，重开恢复已确认数据。 | Chromium 模拟 iOS 宿主，断言能力协商、PNG、响应、无 provider 兜底、选区及重开。实际 Vision 识别和 WKWebView↔RN 往返由 iOS 模拟器或真机取证。 |
