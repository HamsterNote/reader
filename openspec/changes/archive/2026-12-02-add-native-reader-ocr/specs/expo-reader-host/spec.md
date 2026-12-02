# Spec Delta

## ADDED Requirements

### Requirement: Native OCR for scanned PDF pages

当 App 为扫描 PDF 的目标页开启 OCR 时，iOS 原生 PDF SHALL 通过 Vision provider 离线识别。使用 `ReaderWebView` 显示 PDF 页面时，Reader 的 `extraOCR` SHALL 经 RN 宿主调用当前平台已安装的识别器，iOS 使用 Vision，Android 使用随应用打包的 ML Kit 中文识别器。两端 SHALL 支持同一页面的简体、繁体和英文识别，并让用户在原图位置选中文字。系统 SHALL 复用既有 OCR 开关、页范围和回传契约，且无需新增权限。

**已知限制**。Android 内置 ML Kit 中文识别器在 `native-ocr-scan.pdf` 第 1 页的 512×420 原始位图上可能误识别中文。内嵌位图和 Chromium 捕获的桥接 PNG 解码后逐像素一致，两者直接交给识别器均实测 `简体 中文` → `筒体中文`、`繁體 測試` → `繁體測测試`，与 Android App 离线识别的输出一致。此样本的 Android 冒烟验收仍检查中英文识别结果、原图位置、桥接和恢复，已记录的中文误识别不阻塞验收。

#### Scenario: First recognition of a scanned page on each platform
- **WHEN** iOS 与 Android 首次打开同一份无文本层扫描 PDF，离线开启 OCR 并在简体、繁体和英文原图区域选字
- **THEN** 各平台原生 provider 返回相应的可选中文字且位置对齐，Android 桥接请求与识别响应可关联，iOS 无缺少 provider 错误

#### Scenario: OCR is disabled, excluded or previously confirmed
- **WHEN** OCR 关闭、页面在配置范围外、该页已有可恢复的已确认 OCR 数据，或 iOS 原生路径判断该页已有文本层
- **THEN** 当前页面不启动新原生 OCR；已有文本可正常选择，启用 OCR 且在范围内的已确认结果可恢复。Android 沿用 PDF.js Reader 的现有目标页选择规则

#### Scenario: iOS PDF displayed in the WebView
- **WHEN** iOS 在 WebView 中以 PDF 布局显示扫描页，已开启该页 OCR，且当前会话协商到 `vision` provider
- **THEN** Reader 将页面 PNG 经与 Android 共用的 v1 OCR 桥交给宿主 Vision，识别成功后在 PDF.js 原图位置提供选区，并通过 `change/ack` 保存能由两种 iOS PDF 布局恢复的归一化文字框

### Requirement: Compatible OCR page result and data handling

两端 provider SHALL 接受已有页面 PNG 并返回兼容 `ReaderExtraOcr` 的页面结果。每个非空文字块 SHALL 有页内唯一的 `id`、`content` 及四点 `polygon`，坐标 SHALL 相对于正向页面归一化至 `[0,1]`，原点位于左上。统一转换后文本的 UTF-16 长度 MUST 等于最后一个边界的 offset，且所有边界和字块坐标均为有限数。成功结果 SHALL 通过既有文字回调及会话持久化流程交付；失败 SHALL 通过当前页既有错误回调上报，并保留最后确认的数据和标注。

#### Scenario: Normalize mixed-script output
- **WHEN** 两个平台分别交付中英混合、多块的识别结果，且样本包含多 UTF-16 单元的字符
- **THEN** 坐标为正向页面的有效四点，统一转换后的末边界精确匹配文本 UTF-16 长度，几何坐标全部有限

#### Scenario: Recognize, reopen and encounter an error
- **WHEN** 一页识别成功并完成持久化后重开文件，随后另一页识别失败或返回空白结果
- **THEN** 已确认文字和标注仍可恢复并使用；当前失败页上报错误，空白响应不生成伪造选区或清空已确认数据

### Requirement: Bounded and session-scoped WebView OCR exchange

iOS 和 Android 宿主 SHALL 只为具备原生 OCR 能力的当前活动 PDF WebView 会话启用桥接 provider。宿主 SHALL 通过共用的 v1 能力协商声明当前引擎，成功响应 MUST 与协商的引擎一致。请求与响应 SHALL 有明确的协议版本、来源校验、会话 ID、请求 ID、页面 PNG 格式、识别 locale 及可识别的结果或错误。请求 MUST 在有限时间内结算，重复消息 MUST 至多结算一次。宿主 MUST 拒绝非受信来源，关闭、重载、换书或停用 OCR 后的旧结果 MUST 无法回写其他会话或触发当前会话的回调。

#### Scenario: Native OCR capability is unavailable or incompatible
- **WHEN** 宿主缺少识别模块，文档不是 PDF，或 WebView bundle 不支持宿主的识别引擎
- **THEN** 宿主不为当前会话声明该原生 provider，WebView 不发送原生 OCR 请求，原有 Web 默认 OCR 在适用时可继续使用

#### Scenario: A valid response matches only its live request
- **WHEN** 合法请求收到重复响应，随后会话切换并收到旧会话响应
- **THEN** 只有当前会话的原始请求结算一次，迟到及重复响应不会触发新回调或修改数据

#### Scenario: Android provider failure and timeout
- **WHEN** 已启用的 provider 收到非法图片、原生失败或在协议超时内未返回
- **THEN** 当前 OCR 任务产生可识别的错误并释放请求状态，既有错误回调收到页码与错误，当前请求不会改走 Web 识别

### Requirement: Preserve the default Web OCR path

桌面 Web 与没有注入原生 provider 的 WebView SHALL 延续原有的 image-parser/Paddle OCR 默认路径。已有默认函数、Web 端 onnxruntime/image-parser 的处理以及桌面 Web 无 provider 时的 OCR 行为和结果 MUST 保持原样。

#### Scenario: OCR without a provider in the browser
- **WHEN** 桌面 Reader 开启 OCR 且没有注入 provider，扫描页提供可读的 PNG
- **THEN** 默认实现将图像 Blob 交给 `ImageParser.encode` 并返回首个识别页面的内容，页面不发出原生 OCR 桥接消息
