# HAM-547 6.1 构建与命令记录

## 取证元数据

本次五条 Linux 命令均在本交付分支 HEAD `866f6d6e7ff792dd0efffa49b337a7b43fcbd2c7` 上执行。Mac/Xcode 记录来自 Mac 操作员，测试代码 commit 为 `19336434ccaf7bfcbb400b954cfa585c2742b655`。文档提交后的日志更新不会改变被测试提交，日志中的环境和退出码与下表一致。

- 环境：Linux x86_64 / Ubuntu，Node v24.15.0，Yarn 1.22.22
- 运行时间：2026-12-19T15:26:46Z，完整记录见 [environment.log](ham547-evidence/environment.log)
- 测试提交：`866f6d6e7ff792dd0efffa49b337a7b43fcbd2c7`
- 原始日志目录：`docs/ham547-evidence/`

## 五条命令

| 命令 | 环境 | 退出码 | 原始输出 |
| --- | --- | ---: | --- |
| `yarn test:run` | Linux x86_64，Node v24.15.0，Yarn 1.22.22 | 0 | [test-run.log](ham547-evidence/test-run.log)，195 files / 2447 tests |
| `yarn typecheck` | Linux x86_64，Node v24.15.0，Yarn 1.22.22 | 0 | [typecheck.log](ham547-evidence/typecheck.log) |
| `yarn typecheck:host` | Linux x86_64，Node v24.15.0，Yarn 1.22.22 | 0 | [typecheck-host.log](ham547-evidence/typecheck-host.log) |
| `yarn host:check` | Linux x86_64，Node v24.15.0，Yarn 1.22.22 | 0 | [host-check.log](ham547-evidence/host-check.log) |
| `yarn build` | Linux x86_64，Node v24.15.0，Yarn 1.22.22 | 0 | [build.log](ham547-evidence/build.log) |

每个 `.exit` 文件保存命令的原始退出码。日志中的警告保留，不把警告改写成通过理由。Linux 结果只代表 TypeScript、Web 构建、宿主资源和仓内 JS 测试。

## Mac/Xcode 构建记录

- 结论：环境受限无法评估。Mac 已执行构建，但未生成可安装 dev client。
- 环境：macOS 27.2 Build 26B123，Apple silicon arm64，Xcode 27.3 Build 27C47，CoreSimulator 1174.21.0，Xcode build version 1215.3.0。
- 工程与目标：`app/ios/HamsterReader.xcworkspace`，scheme `HamsterReader`，Debug，iPhone Air Simulator / iOS 27.2。
- 构建命令：`xcodebuild -workspace app/ios/HamsterReader.xcworkspace -scheme HamsterReader -configuration Debug -sdk iphonesimulator -destination "platform=iOS Simulator,name=iPhone Air,OS=27.2" build`
- 退出码：**70**。
- 根因：`CoreSimulator is out of date. Current version (1174.21.0) is older than build version (1215.3.0)`，随后 `Unable to find a device matching`。MobileBuildMCP 使用同一环境也失败。
- 真机：`Dog iPhone (27.2.1)` 为 `Offline`，没有可运行 dev client 的在线真机。
- 原始记录：[ham547-mac-evidence.md](ham547-evidence/mac/ham547-mac-evidence.md)、[ham547-xcodebuild-final.log](ham547-evidence/mac/ham547-xcodebuild-final.log)、[ham547-mobilebuildmcp.log](ham547-evidence/mac/ham547-mobilebuildmcp.log)。
- 恢复条件：安装与 Xcode 27.3 匹配的 CoreSimulator，连接、解锁并授权在线 iPhone 后重新运行 `yarn host:ios --device` 或对应 `xcodebuild` 命令。

## Vision OCR 识别质量结论

- 结论：**环境受限无法评估**。历史“未覆盖”保持原结论。
- 样本：`test/fixtures/pdf/native-ocr-scan.pdf`。
- provider 配置：Apple Vision `VNRecognizeTextRequest`，`.accurate`，`usesLanguageCorrection=true`，语言为 `zh-Hans`、`zh-Hant`、`en-US` 或 `en`。
- 识别文本：未产生。构建在 CoreSimulator 初始化阶段以退出码 70 失败，未安装或启动 dev client。
- 页码映射：未产生，未进入 `ReaderPdfModule.recognizePage` / `ReaderVisionOcr.recognize`。
- 恢复条件：先修复 CoreSimulator 版本兼容并让在线 iPhone 完成信任授权，再使用该样本执行 Vision OCR，记录逐页文本和页码映射。Linux 测试与合成缓存不替代真实识别质量。

