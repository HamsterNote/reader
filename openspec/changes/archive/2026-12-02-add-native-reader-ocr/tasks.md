# Tasks

## 1. 原生模块与 provider 契约

- [x] 1.1 在 Apple Expo 模块接通 Vision 并在 podspec 链接 framework。用 Swift 编译与坐标契约测试验证语言配置、图像方向、左上原点及错误传播。
- [x] 1.2 注册 Android Expo 模块、引入 bundled ML Kit 中文依赖并用 Kotlin 实现页面 PNG 识别。以 Android 构建验证自动链接及 APK 打包，并用坐标边界夹具验证像素矩形归一化。
- [x] 1.3 为两端构建 `ReaderExtraOcr` adapter。Vitest 使用中英、多块及非 BMP 夹具验证 `getContent()`、四点坐标、唯一 ID、canonical UTF-16 末位 offset 和有限坐标，覆盖空结果及非法图像。

## 2. 宿主与阅读器集成

- [x] 2.1 在 iOS 原生 PDF 路径注入 provider，保留显式 provider 与开关优先级。用 iOS provider 和原生持久化回归用例确认在允许页识别，关闭、非目标页或已有文本不发请求，失败保留数据。
- [x] 2.2 实现 Android 宿主 RPC、可选能力协商及 WebView `extraOCR` provider。Vitest 用假时钟及传输替身覆盖 locale、单片和超过 1 MiB 总量的多片、大小边界、重复/冲突、错误映射、超时、取消及迟到响应，验证识别和结算各最多一次。
- [x] 2.3 为 Android PDF 宿主接通 OCR 开关、配置更新、结果和错误回传。用单测验证失败回调含页号、旧会话不回调、不写入，成功快照保留其他已确认数据、持久化确认后重开恢复且不重复识别。覆盖旧 bundle 和旧宿主兼容、未注入时走 Web 默认实现。
- [x] 2.4 为 iOS `ReaderWebView` 的 PDF 会话复用 v1 OCR 桥并协商 `vision`。单测覆盖平台模块接线、非 PDF、两种引擎的请求响应、引擎不匹配及旧 bundle 兼容。保存与 iOS 原生 PDF 可共用的归一化 OCR 坐标。

## 3. 回归与冒烟

- [x] 3.1 保留既有 OCR 测试，新增无 provider 仍调用 `ImageParser.encode` 的单测并校验首屏结果。对实现基线检查 `ocrContent.ts` 及 `vite.config.ts` 的冻结范围，按 proposal 用例 4 留存证据。
- [x] 3.2 准备 proposal 的位图扫描 PDF、文本层对照页和源图预期区域，实现 Chromium 入口 `node scripts/check-native-ocr-browser.mjs`，用模拟宿主或确定性 parser 断言用例 2、4 的 DOM 原图位置与选字。记录样本 SHA-256。
- [x] 3.3 在同一交付 SHA 运行 `yarn test:run`、`yarn typecheck`、`yarn host:check` 和新增 Chromium 入口并保留原始输出。按 proposal 用例 1、2、6 采集 iOS Vision 与 Android bundled ML Kit 及真实 RN↔WebView 往返的专项设备证据。设备暂不可用时记录未验证的具体断言和原因。
- [x] 3.4 在 Chromium 模拟 iOS PDF WebView 的早注入、v1 能力协商、Vision PNG 桥、坐标选区、快照重开和无 provider 时的 `ImageParser.encode` 兜底。
- [x] 3.5 由 Mac 操作员按 proposal 用例 7 采集 iOS WebView 实际 Vision 执行与 WKWebView↔RN 请求 ID 往返。Chromium 中的模拟引擎和消息事件无法执行 iOS 原生模块或验证这条真实宿主通道。

## 归档验收记录

- iPhone Air / iOS 27.2 模拟器的 Release 构建验证了 Vision 模块编译、简繁英识别和原图选区。provider 与适配单测覆盖归一化坐标、UTF-16 边界和错误传播。
- Pixel 7 AVD / Android 16 的离线 Release 验证了 bundled ML Kit、同请求 ID 桥接、`change/ack` 和重开恢复。样本中文误读保留在规格的已知限制中。
- iPhone Air / iOS 27.2 的 Web 对照验证了真实 Vision 请求及 WKWebView ↔ RN 往返，以及后续 OCR 触摸选区、高亮保存与影印页放大镜修复。修勾在 HAM-440 回评验收通过。
- `ed9a31f129aa0075766e5c822c7524106b66f018` 的全量单测、类型检查、`host:check` 和打包版 Chromium 回归均通过，工单已留存原始输出。iOS 专项取证未建立独立断网条件，原生 PDF 布局也未获得覆盖全部页的逐请求日志。
