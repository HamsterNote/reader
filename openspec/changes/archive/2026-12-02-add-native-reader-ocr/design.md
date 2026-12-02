# Design

## Context

`ReaderScreen` 已接收 OCR 配置与回调。`NativePdfReader` 已能取得页面 PNG、调用 iOS 版 `fetchOcrContent` 并交付 canonical 数据。`ReaderSurface` 当前未传 OCR props。共享 v1 宿主桥已有 `ready/open/restore`、`sessionId`、来源令牌、1 MiB 单消息上限和持久化确认。

## Goals / Non-Goals

- 在现有页面图像、选择层与快照上接入原生识别。跨 RN/WebView 只传 JSON；`IntermediatePage` 由调用侧适配。
- 原生入口只接收当前页面 PNG，不包含文档 URL、路径、额外权限或远程识别。

## Decisions

### 原生 provider 与入口

- iOS 在 `app/modules/reader-pdf` 的 Swift 模块中导出异步识别，podspec 链接 Vision。使用 `VNRecognizeTextRequest`，配置 `zh-Hans`、`zh-Hant` 和支持的英文 locale（Vision 使用支持表中的 `en` 或 `en-US`）、`.accurate` 和语言纠正。使用实际图像方向，按方向校正归一化框并把 Vision 的左下原点翻为左上。RN 在 iOS 原生 PDF 路径为 `NativePdfReader` 组装默认 provider；保留调用方显式传入的 iOS provider 优先级。
- Android 在该 Expo module 注册 `android` 平台和 Kotlin 识别入口，保留 Apple 注册，按平台隔离 iOS PDF API 与 Android OCR API。使用 `com.google.mlkit:text-recognition-chinese` bundled 识别器，支持中文与拉丁字符混排，APK 首次离线运行即可使用。基于正向位图的实际宽高，把像素矩形四角按 x/width、y/height 归一化。识别在非 UI 工作线程执行，释放位图和识别资源。平台代码拒绝无法获得有效尺寸的图片。
- 两端 adapter 使用稳定的页内 ID 与原图坐标，按同一固定四角顺序（左上、右上、右下、左下）返回文字。边缘微小舍入偏差裁至 `[0,1]`，无效或退化的文字框不进入结果。把普通 JSON 文字块包装成现有类型可消费的 `IntermediatePage.getContent()`，复用现有源页 ID 前缀。iOS 沿用 `nativeCanonicalPageFromOcr` 与现有交付，Android 使用现有 PDF.js OCR 文字层，同一 canonical 转换在契约测试覆盖两端。

### PDF WebView 能力协商、开关与结果回传

- `ReaderWebView` 只为 PDF 接入 OCR 桥。iOS WebView PDF 绘制路径（包括原生 PDF 的 Web 比较入口）复用 `ReaderPdf.recognizePage`，Android 继续调用 `ReaderOcr.recognizePage`。
- 新 WebView 的 v1 `ready.payload` 附带 `ocrProtocol: 1` 和 `ocrEngines: ['mlkit-chinese-bundled', 'vision']`。收到后，宿主为活跃 PDF 会话在 `open.payload` 附带 `ocrProtocol: 1` 和 `ocr?: boolean | { enabled?: boolean, pages?: number[] }`。模块可用且 WebView 支持该引擎时附带 `nativeOcr: { protocol: 1, locale: 'multilingual', engine }`。旧 v1 `ready` 省略 `ocrEngines` 时只兼容 ML Kit，旧 `open.nativeOcr` 省略 `engine` 时也按 ML Kit 处理。缺少可用 `nativeOcr` 时，`ReaderSurface` 的 `extraOCR` 为 `undefined`，启用的 OCR 可走 image-parser。下行 `ocr-config`（`payload: { ocr }`）只发给协商过 `ocrProtocol: 1` 的 WebView。宿主沿用 OCR 关闭默认值和页范围语义。当前请求失败走现有错误回调。
- Web 继续通过 Reader 的 `onOcrTextsChange(pageNumber, texts)` 接收页码及文本，合并到当前文件快照的 `readerData.ocrTexts`（保留其他页的最新数据），从快照恢复后作为 `ocrTexts` 输入。Vision 结果保持归一化坐标并携带 `ocrNormalized: true`，WebView 仅在绘制 OCR 文字层时将其投影为页面坐标。iOS WebView 也识别旧原生 PDF 缓存里未标记的归一化框。持久化沿用 `change/ack`、会话写权及快照合并规则。OCR RPC 不参与存储 revision，也不直接写入。Web→RN `ocr-event` 的 payload 为 `{ kind: 'texts', pageNumber, texts }` 或 `{ kind: 'error', pageNumber, error }`。事件 ID 去重，页码为 1 起始的原页码，按现有回调签名交付一次。成功回调代表识别完成，保存确认仍以 `ack` 为准。启停、换书、重载或失去会话后清理旧任务，事件不得触发文档故障重载。

### WebView OCR 协议 v1

复用传输包络 `{ version: 1, sessionId, requestId, type, payload }`，Web→RN 仍附带由宿主注入的 `sourceToken`，两端校验方向、当前 PDF 会话及消息结构。每次识别使用当前 Web 上下文唯一的请求 ID，所有分片与最终响应使用同一个 ID。OCR 消息与现有 `change/ack` 队列独立。

| 方向与类型 | payload | 行为 |
| --- | --- | --- |
| Web→RN `ocr-request` | `{ mimeType: 'image/png', locale: 'multilingual', chunkIndex: number, chunkCount: number, imageBase64: string }` | 去除 data URL 前缀。即便单片也提供从 0 开始的索引与总片数，同一 ID 元数据一致。宿主在所有有效片到齐后识别一次。 |
| RN→Web `ocr-response` 成功 | `{ ok: true, engine: 'mlkit-chinese-bundled' \| 'vision', locale: 'multilingual', texts: [{ id, content, polygon }] }` | 与原请求的 `sessionId/requestId` 和协商好的引擎对应。Reader adapter 将 `texts: []` 作为 `OCR_NO_TEXT`，不持久化空集合。 |
| RN→Web `ocr-response` 失败 | `{ ok: false, error: { code, message } }` | 带原会话和请求 ID。错误消息面向调用方且不含图片、文件路径或来源令牌。 |
| Web→RN `ocr-cancel` | `{}` | 使用原请求 ID。宿主丢弃未拼完输入，停止可取消的识别；无法取消的原生完成结果直接丢弃。幂等。 |

`locale` 是协议内的固定识别模式 `multilingual`，与 UI locale 无关。它表示预置的中英混合能力，ML Kit 中文客户端无需动态下载或接收语言参数。其他值返回 `OCR_UNSUPPORTED_LOCALE`。iOS 对外 provider 签名同样只接收图片，由原生请求固定配置语言。

规格采用 30 秒端到端超时，从请求端派发首片起计时。宿主从首个有效分片起用同一时限回收拼装与识别状态。分片每片最多 256 KiB ASCII base64，非末片须占满并对齐 4 字符，解码后的 PNG 文件最多 16 MiB（最多 86 片），其尺寸上限为总像素数 16,777,216。传输原始输入。单会话保留一个在途识别。成功响应仍受单条消息 1 MiB 上限约束，超限返回小错误响应。先检查长度、编码和 PNG 尺寸，再分配像素内存。相同分片可去重，同一索引的冲突内容报错。已结算 ID 在会话期间去重以避免重复执行，跟踪状态须有界，可使用现有请求 ID 的单调序号和已结算水位。关闭、重载、换书或停用时主动清理在途状态。超时后丢弃迟到结果，正常取消不触发用户错误回调。

| 错误码 | 触发条件 |
| --- | --- |
| `OCR_INVALID_REQUEST` | 分片字段、格式、base64 或 PNG 无效，分片内容冲突。 |
| `OCR_UNSUPPORTED_LOCALE` | 请求 locale 不是 `multilingual`。 |
| `OCR_INPUT_TOO_LARGE` / `OCR_RESULT_TOO_LARGE` | 输入超出传输或解码资源上限，或响应无法在单条上限内传送。 |
| `OCR_UNAVAILABLE` / `OCR_BUSY` | 已协商能力在请求前失效，或会话已有另一任务。 |
| `OCR_RECOGNITION_FAILED` | 原生识别调用失败。 |
| `OCR_TIMEOUT` | 未在 30 秒内收到有效响应，或宿主拼装/识别超时。 |
| `OCR_INVALID_RESPONSE` / `OCR_NO_TEXT` | Web adapter 收到可关联但结构无效的响应，或成功响应无文字。 |

不可信来源在传输层拒绝并且不发送 OCR 响应。旧会话、无法关联的响应和已结算 ID 均不触发当前回调，也不写入快照。日志仅记录识别引擎、请求 ID、阶段、耗时、计数及错误码。

## Risks / Trade-offs

- 页面原始 PNG 可能超过宿主既有消息上限。分片复用原传输及校验边界，并在首片、累计大小、结束和迟到响应处验证失败路径。
- OCR 框方向错误会让显示文字与选区错位。用上下非对称布局、正向和旋转坐标夹具、以及真实引擎扫描页对照。
- 设备专项遇到 Expo dev client 依赖 Metro 时，使用预打包可离线启动的安装包。记录设备环境和是否离线，已有合成 OCR 日志只作为桥接/排障参考。

## Migration Plan

宿主 JS 与 WebView 资源配套交付。可选能力字段兼容旧宿主，未协商原生能力时仍走默认 OCR。复用当前文件快照和现有 OCR 文本字段，无存储迁移。回滚随宿主和资源包同版本回退，保留已确认的快照。
