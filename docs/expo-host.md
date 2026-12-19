# Expo 宿主（HAM-90, tasks 4.1–4.5）

> 下文的验证结果记录 HAM-90 诊断入口阶段。HAM-91 已接入真实阅读入口，并调整
> 文件级资源根；当前行为、命令和未通过门槛以 `integration-acceptance.md` 为准。

reader 的 Expo dev client 宿主与 WebView 桥接。Web 阅读层仍是原 reader 库的
消费方；宿主只负责选文件、受控缓存、文件级持久化、WebView 生命周期和安全边界。
EPUB/PDF 引擎由主线 A/B 通过 `ReaderEngineAdapter` 接入，本分支提供契约桩与
资源自检页。

## 固定版本

| 组件                               | 版本                                           |
| ---------------------------------- | ---------------------------------------------- |
| Expo SDK                           | 57.0.31                                        |
| React Native                       | 0.86.3                                         |
| React                              | 19.2.3                                         |
| expo-dev-client                    | ~57.0.20                                       |
| react-native-webview               | 13.16.1                                        |
| expo-file-system                   | ~57.0.7                                        |
| pdfjs-dist（worker/字体/CSS 来源） | 5.4.530（`@hamster-note/pdf-parser` 传递依赖） |
| foliate-js                         | `78914aef4466eb960965702401634c2cb348e9b1`     |

`npx expo install --check` 无过时依赖。foliate-js 源文件与本机 pin 记录在
`vendor/foliate-js/`（MIT，见同目录 `LICENSE`、`PIN.md`）；`pdfjs-dist`
（Apache-2.0）的 `LICENSE` 一并打包到 `webview-dist/pdfjs/`。

HAM-140 将宿主从 SDK 54 升级到 SDK 57，并通过 config plugin 启用 SDK 自带的
`ExpoAppSceneDelegate`。SDK 57 模板仍默认使用旧生命周期，必须重新 prebuild；
具体原理、验证范围和 macOS 验收步骤见 `ham140-ios-scene.md`。

## 启动 Metro

使用仓库根目录的 Yarn 1 lockfile 安装 reader 与宿主依赖。宿主入口
`app/index.js` 从根安装导入 Expo Router，Expo manifest 因此使用宿主目录内的
入口生成 bundle URL。Metro 通过现有的跨目录配置读取根依赖和共享源码。
无需在 `app/` 单独安装，也无需手工创建软链。

从仓库根目录运行：

```bash
yarn install --frozen-lockfile
yarn build:webview
yarn host:start                    # 可用 --port <port> 指定端口
```

已有 dev client 可以直接连接到此服务。从一份全新 clone 运行
`bash scripts/check-expo-host-start.sh`，可自动安装、构建并通过 HTTP 验证 iOS
manifest 和它声明的 bundle。脚本使用临时本地端口，在退出时关闭该 Metro 实例。

## 构建原生 dev client

```bash
yarn install --frozen-lockfile

# 1. 构建 Web 阅读入口 + Foliate ESM + PDF worker/字体/CSS，
#    生成清单与 app/assets/webreader.zip
yarn build:webview

# 2. 校验清单（缺任一必需资源即退出码 1）
yarn verify:webview

# 3. 生成原生工程（首次或配置变化后）
yarn host:prebuild

# 4. 构建并安装 dev client
yarn host:android   # 需要 Android SDK + JDK 17
yarn host:ios       # 需要 macOS + Xcode
```

`yarn build:webview` 的产物：

- `webview-dist/`：`index.html`、`assets/webview.{js,css}`、`foliate/*`、
  `pdfjs/{pdf.worker.min.mjs,pdf_viewer.mjs,pdf_viewer.css,standard_fonts,cmaps}`。
- `webview-dist/asset-manifest.json`：每个文件的 SHA-256、大小、Content-Type，
  以及 `buildId` 和必需资源列表。
- `app/assets/webreader.zip`：同一批文件的压缩包；Metro 只打包这一个资产。

应用启动时把 zip 解压到
`documentDirectory/webreader/<buildId>/`，WebView 从该目录加载；版本变化时
重新写入。阅读入口不依赖开发机 Vite 服务或 CDN。

## 数据与桥接

- `src/host/readerHostSession.ts`：绑定 HAM-87 契约状态机，固定
  `open → restore` 顺序，重载后重发最后确认快照。
- `app/src/components/ReaderWebView.tsx`：宿主会话随文档创建一次，WebView
  手动重载只重建页面；会话内的已确认快照、幂等表与在途持久化队列保持有效，
  重载后的 `ready` 总是拿到最新确认数据。
- `webview/src/hostMessageChannel.ts`：宿主 → Web 消息同时监听
  document（Android，不冒泡的 MessageEvent）与 window（iOS），按事件对象
  去重；缺一通道时 Android 上 Web 端收不到 open/restore/ack。
- `webview/src/bridgeClient.ts`：requestId 以每个 Web 上下文随机生成的
  clientId 为前缀；页面重载后的新客户端不会与宿主幂等表里的旧 requestId
  冲突，只有同一客户端重发同一消息才复用 requestId。
- `src/bridge/hostSession.ts`：增加异步持久化入口
  `handleWebMessageAsync`；ack 在落盘后返回，落盘失败回滚快照。
- `src/host/readerDataStore.ts`：每个文件一个键
  `reader.host.v1.doc.<fileId>`，索引单独存放；单文件索引损坏不影响其他文件。
- 文件 ID 由文件名、大小、修改时间与文件内容摘要（原生流式 MD5，
  `FileSystem.getInfoAsync(uri, { md5: true })`）经 SHA-256 生成，
  不把用户文件名拼进路径；同名同尺寸同时间但内容不同的文件得到不同 ID，
  不共用缓存副本与标注数据。
- 旧 JSON 导入支持 v2/v3/v4 顶层结构；原对象保留在 `snapshot.data.highlights`
  交给 Web 层现有 `parseHighlights`。
- 大文件只传递受控本地 URL；桥接消息上限 1 MiB，不会整包 base64 复制文档。

## 安全边界

- WebView 每个会话注入随机 `sourceToken`；宿主只接受带正确 token 的
  postMessage，伪造/缺失 token 不进入状态机。
- 包络、类型、会话、版本、revision 由契约状态机校验；未知类型和旧会话拒绝。
- 顶层导航仅允许阅读资源目录内的 `file://` 和 `about:blank`；http(s) 交给
  系统浏览器，`javascript:`/`data:`/`intent:`/`content:` 一律拦截。
- WebView 设置：`allowFileAccess=true`、`allowFileAccessFromFileURLs=true`、
  `allowUniversalAccessFromFileURLs=false`、`mixedContentMode=never`、
  `setSupportMultipleWindows=false`、`javaScriptCanOpenWindowsAutomatically=false`。
- 页面 CSP 禁止 object/表单/外部顶层提交；`frame-src` 限制为自身资源。
- 出版物脚本隔离由引擎适配层实现（Foliate sandboxed iframe）；本分支
  不直接渲染出版物 HTML，宿主只加载受控外层入口。

## 本地已验证

- `yarn test:run`：64 个文件、968 例通过（含宿主/桥接/安全测试，以及
  Android document 消息通道、两类 WebView 重载、同元数据异内容文件身份的
  回归测试）。
- `yarn typecheck`、`yarn typecheck:host`、`npx eslint .` 通过。
- `npx expo config --type public` 通过。
- `npx expo export --platform android` 成功，bundle 内含 `webreader.zip`。
- `npx expo prebuild --platform android` 成功生成原生工程。
- `yarn build:webview` 生成 233 个资源、`webreader.zip` 约 2.0 MiB。
- 删除 `foliate/epub.js` 后 `yarn verify:webview` 以退出码 1 失败。
- Chromium（HTTP 静态服务）加载阅读入口：ready/open/restore 状态更新正常；
  6 项资源自检全部通过（清单、PDF worker 脚本、viewer CSS、标准字体、
  Foliate ESM、PDF module worker 启动）。
- Chromium `file://`（`--allow-file-access-from-files`，对应 WebView
  `allowFileAccessFromFileURLs`）加载 `index.html?selftest=1`：classic 主脚本、
  CSP、相对资源、`file://` 模块读取与 Blob module worker 全部通过。PDF worker
  以 Blob URL 启动，避开 `file://` 下 module worker 被浏览器拒绝的问题。
- Android debug dev client：`./gradlew assembleDebug` 成功（Gradle 8.14.3、
  JDK 17、`compileSdk` 由 Expo 预构建生成），产物
  `app/android/app/build/outputs/apk/debug/app-debug.apk`（约 139 MB）。
- Android release APK：`./gradlew assembleRelease` 成功，`assets/index.android.bundle`
  与 `res/H_.zip`（2,016,518 B，SHA-256 与 `app/assets/webreader.zip` 完全一致）
  均在 APK 内，证明资源随应用交付。
- iOS 工程：`npx expo prebuild --platform ios` 成功生成工程；Linux 无 Xcode，
  未编译。

## WKWebView 本地资源状态 0 回归（2026-10-22）

iOS 26.5 设备验收中，桥接握手正常，但资源自检六项均报 HTTP 0。
根因是诊断页与 PDF worker 加载器把 `fetch(file://...)` 的
`response.ok === false` 当作 HTTP 错误。Linux WebKit 复现确认：清单、
Foliate、worker、CSS、字体的响应都有完整字节，但 `status=0, ok=false`。

- `webview/src/packagedAsset.ts` 统一资源读取：本地文件使用二进制 XHR，
  只在 `load`、状态 0/2xx、非空 ArrayBuffer 同时满足时成功；错误、取消、
  超时、缺失与空文件均失败。路径限制在当前阅读资源目录；HTTP 仍检查 `ok`。
- PDF worker 的 Blob URL 保留到收到 PDF.js 的
  `{ sourceName: 'worker', targetName: 'main', action: 'ready' }` 再释放；
  启动错误或 8 秒无响应会终止 worker 并报错。自检不再以静默等待代替启动确认。
- 新增 24 项回归测试（`webview-packaged-asset`、`webview-pdf-worker`）；
  全量 66 文件 / 992 项通过，类型检查、宿主类型检查、lint、资源构建/校验通过。
- Playwright WebKit/Chromium 的 `file://` 与 HTTP 自检均为 6/6，
  包含真实打包 PDF.js worker 的 ready。Chromium 使用
  `--allow-file-access-from-files`；Linux WebKit 测试为资源目录授予读取权限，
  并通过 Inspector 关闭 `WebSecurityEnabled` 以允许 file 源读取。
  这是浏览器中的传输/启动验证，不能替代 WKWebView 安全配置和 iOS 实机复验。

设备复验：拉取修复提交，运行 `yarn build:webview`，重启 Metro/重新加载
应用后，分别打开已有 EPUB、PDF 并点“运行资源自检”。预期六项通过，最后一项
显示“已收到 PDF.js ready”。资源 buildId 随内容更新，会解压到新的目录，
无需删除已导入文件或宿主数据。本修复没有引入原生依赖，无需因本次改动重做 prebuild。

当前入口仍为契约诊断桩（`webview/src/main.ts` 仅显示文档描述与 restore 摘要），
没有调用主线 A/B 的真实阅读引擎；资源自检通过不表示 EPUB/PDF 书页已渲染。

## 未验证 / 阻塞

- **Android dev client 真机/模拟器**：本机无 `/dev/kvm`、`adb devices` 为空，
  无法安装/启动 APK；设备上的 file:// 资源读取与真实文档引擎仍需实机验证。
- **Release APK 离线资源**：release 构建结果见交付评论；未在设备上断网验证。
- **iOS**：Linux 环境无法运行 Xcode，未构建、未验证。
- **真实 EPUB/PDF 打开**：依赖主线 A/B 的引擎适配器；当前 Web 入口为契约桩，
  尚未渲染真实文档。
- **伪造消息/外部导航的设备测试**：策略层与单元测试已覆盖；Android
  WebView/WKWebView 实机样本未运行。
- **大文件分块传输**：当前只传本地 URL，未实现/验证内存受限时的分块回退。
