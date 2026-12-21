# HAM-547 Mac/Xcode 取证记录

- 结论：**环境受限无法评估**。本机未能完成 iOS dev client 构建，因此未生成可安装产物，也未进入 Vision OCR 运行阶段。
- 时间：2026-12-19 23:32 Asia/Shanghai
- 代码 commit：`19336434ccaf7bfcbb400b954cfa585c2742b655`
- 环境：macOS 27.2 (Build 26B123)，Apple silicon arm64，Xcode 27.3 (Build 27C47)，CoreSimulator 1174.21.0，Xcode build version 1215.3.0
- 工程：`app/ios/HamsterReader.xcworkspace`
- Scheme：`HamsterReader`，Configuration：`Debug`
- 目标：iOS Simulator，iPhone Air，iOS 27.2，UDID `912C5C39-6C58-4240-8215-BACE5F584E9F`

## 构建记录

命令：

```sh
xcodebuild -workspace app/ios/HamsterReader.xcworkspace -scheme HamsterReader -configuration Debug -sdk iphonesimulator -destination "platform=iOS Simulator,name=iPhone Air,OS=27.2" build
```

退出码：`70`

原始关键输出：

```text
Failed to load code for plug-in com.apple.dt.DVTCoreDeviceCore
Symbol not found: _$s10CoreDevice0aB5ErrorV0aB9UtilitiesE14deviceNotFoundACvgZ
CoreSimulator is out of date. Current version (1174.21.0) is older than build version (1215.3.0).
Unable to find a device matching the provided destination specifier:
{ platform:iOS Simulator, OS:27.2, name:iPhone Air }
```

完整原始输出见附件 `ham547-xcodebuild-final.log`。

## MobileBuildMCP 记录

调用：`build_run_sim`，同一 workspace / scheme / simulator defaults。

结果：失败，错误与上面的 Xcode/CoreSimulator 不兼容一致，未产生 `.app` 产物。完整日志见附件 `ham547-mobilebuildmcp.log`。

## 设备状态

`xcrun xctrace list devices` 原始结果显示：

```text
Dog iPhone (27.2.1) (00008140-000A543E0110801C)  [Offline]
```

可用模拟器由 `simctl` 列出，但 Xcode 的 CoreSimulator 服务因版本不兼容而禁用，不能作为构建或 OCR 运行证据。

## Vision OCR 记录

- 结论：**环境受限无法评估**。
- 目标样本：仓内 `test/fixtures/pdf/native-ocr-scan.pdf`，页面 OCR 输入应由 native PDF 页面图像 PNG 提供。
- provider 配置：`ReaderVisionOcr` 使用 Apple Vision `VNRecognizeTextRequest`，`recognitionLevel=.accurate`，`usesLanguageCorrection=true`，语言为 `zh-Hans`、`zh-Hant`、`en-US` 或 `en`。
- 识别文本：未产生。构建在 CoreSimulator 初始化阶段以退出码 70 失败，未安装或启动 dev client。
- 页码映射：未产生。未进入 `ReaderPdfModule.recognizePage` / `ReaderVisionOcr.recognize` 运行路径。
- 缺少前置条件：与 Xcode 27.3 匹配的 CoreSimulator 版本，以及一台在线、已授权的 iPhone dev client 设备。当前连接设备 `Dog iPhone` 为 Offline。
