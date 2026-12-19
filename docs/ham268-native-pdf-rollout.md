# HAM-268 6.5：原生 PDF 灰度、回滚与宿主接入

这份指引对应当前 `main` 的 6.4 结果。iOS 本地 PDF 的 Layout 默认入口使用 PDFKit，PDF Text 继续使用 Web 重排，EPUB、Android 和 Web 入口继续使用现有 Web reader。PDF.js 页面渲染保留给 Web/Android、Text 和兼容性路径。

## 当前路由

`app/src/screens/ReaderScreen.tsx` 在创建会话时调用
`usesNativePdfLayout(Platform.OS, record)`。当平台是 iOS、文件是本地 PDF 且阅读模式是 Layout 时，`initialNative` 为 true，`NativePdfReader` 直接挂载。保存的 PDF Text 由 `ReaderWebView` 挂载。开发者可以使用页头的「Web 对照」按钮切到旧 Web 路径，再用「原生 PDF 验证」返回 PDFKit。

原生路径与 Web 路径共用 `ReaderDataStore`、fileId、paneId、sessionId 和快照交接屏障。切换前必须等待当前 reader 的 `close()` 返回 `status: 'closed'`。返回 `unconfirmed` 时保留当前页面和重试入口，不卸载当前 reader，也不写入空快照。

## 宿主构建

### iOS dev client

在仓库根目录执行：

```sh
yarn install --frozen-lockfile
yarn build:webview
yarn prepare:ios
cd app
npx expo prebuild --platform ios
npx expo run:ios
```

已安装包含 `ReaderPdf` 的 dev client 后，可以使用：

```sh
yarn host:ios
# 真机
yarn host:ios --device
# 已安装 dev client 时启动 Metro
yarn host:start --lan
```

Mac 记录必须包含 macOS、Xcode、iOS SDK、设备型号/iOS、构建命令、产物路径、提交 SHA 和 fixture 哈希。当前取证使用 macOS 27.2、Xcode 27.3 (27C47)、Apple silicon arm64，构建退出码为 70。CoreSimulator 1174.21.0 低于 Xcode build version 1215.3.0，导致 simulator destination 不可用，连接的 `Dog iPhone (27.2.1)` 也处于 Offline。完整记录见 `docs/ham547-evidence/mac/`。这条结论为环境受限无法评估，Linux 结果不能替代 Swift 或真机证据。

### Expo Go 与原生能力缺失

Expo Go 不包含 `ReaderPdf` 原生模块。缺少模块或 native view 时，`NativePdfReader` 显示：

> 原生 PDF 需要重新构建 iOS dev client：yarn host:ios（Expo Go 不支持）。

宿主应让用户使用包含该模块的 iOS dev client 并重新打开文件。缺失模块时不能静默换成 Web 继续宣称原生验收通过，也不能写入空快照。快照损坏时显示「快照损坏，已禁止编辑」并保留原数据，修复或重试后再继续。

## 灰度与观察

1. Release 和正式宿主按当前路由让 iOS 本地 PDF Layout 进入 PDFKit。EPUB、Android、PDF Text 和 Web demo 不改变入口。
2. 每个 fileId/paneId/sessionId 会话只选择一个 renderer。文件切换会关闭旧会话，再按新文件的格式、平台和 renderMode 重新选择。
3. 记录 renderer、app 版本、提交 SHA、fileId、paneId、sessionId、revision、错误码、close 状态和快照来源。
4. 设备放量判定需要 S01–S13 的适用项、共享选区场景、保存屏障、错误分类和 OCR 具备对应设备或配置注入证据。Linux 单测和浏览器 Web 证据不能替代 PDFKit 或 UIKit 证据。

## 回滚到旧 Web 对照构建

发生 PDFKit 显示错误、选择/OCR 异常、保存未确认或性能回归时：

1. 在 PDF 页面点击「Web 对照」，或让宿主的 debug renderer 开关选择 Web。切换动作先调用原生 `close()`，只有 `closed` 才挂载 `ReaderWebView`。
2. 如果关闭返回 `unconfirmed`，页面保持原生并显示「原生数据尚未保存」，点击「重试保存」后再次执行同一关闭屏障。不要强制卸载或清除待写入。
3. 新打开的 PDF 可以直接使用 Web reader。Web 路径的旧对照构建由 `yarn build:webview` 生成，并可用 `READER_BROWSER_OFFLINE=1 yarn check:browser` 在仓内 Chromium 中验证。
4. 回滚不删除 `reader.host.v2.snapshot.<fileId>`、`.pending`、`.bak`、旧 blob 或旧记录。数据写入仍由 `ReaderDataStore.updateSnapshot` 的 fileId 队列负责。

## 数据兼容边界与已执行证据

原生和 Web 共享 V5 envelope。原生新增的可选字段由旧 Web 忽略并保留，Web 只使用自己认识的字段。旧 Web 可以读取由 v2/v3/v4 快照迁移出的 `annotations.version=5`，但评论对象会按现行 Web 读入器升级为 version 3，内容、createdAt、highlightIds 和 parentId 保留。回滚是 renderer 选择变化，不是数据迁移，不得重写原始 v2/v3/v4 blob。

本分支已用仓内 pdfjs-dist Web 对照构建验证同一份 `pdf-two-column.v2.json` 快照。离线 Chromium 打开两页 PDF、迁移为 V5、增加高亮、刷新重开，重开后的 annotations 与保存快照相同，页面有可见高亮且没有网络请求。原始日志和 report 位于 `docs/ham547-evidence/old-web-v2-compatible/`。首次直接调用 `yarn check:browser` 暴露了现有脚本把 v2 评论对象与当前 Web 的 version 3 结构直接比较的问题，未将该失败当作通过。兼容性检查改为比较评论的稳定字段后通过，改动仅存在于本次取证时的临时脚本，没有修改仓内业务脚本。

同一仓内 `yarn test:run test/reader-snapshot-compat.test.ts` 的 10 个用例验证 v2/v3/v4 → V5 迁移、未知 envelope 字段保留和损坏 envelope 拒绝。该单测不替代旧 Web 页面重开证据。

## 待补证据

- Mac/Xcode dev client 构建未生成可安装产物，原因是 CoreSimulator 版本不兼容。恢复条件是安装匹配 Xcode 27.3 的 CoreSimulator，并连接、解锁、授权在线 iPhone 后重新构建。
- S01–S06、S08、S11 以及共享选区场景等待 HAM-545 的页面阅读闭环证据。
- S07、S09、S10、S13 等待 HAM-546 的工具与数据兼容证据。
- Vision OCR/extraOCR 历史上未覆盖。本轮样本为 `test/fixtures/pdf/native-ocr-scan.pdf`，provider 预期为 Apple Vision `VNRecognizeTextRequest`，accurate、语言 `zh-Hans`/`zh-Hant`/`en-US` 或 `en`。构建未进入运行阶段，识别文本和页码映射均未产生，结论为「环境受限无法评估」。恢复前置条件是可用的 iOS dev client、真实扫描样本、已配置 provider 和在线授权设备。不得使用合成缓存或 Linux 测试改写此结论。

