# Design

## Context

WebBase 的旧桌面浏览页和 JSON 处理器位于 `lib/lan-server/`。其文本分页消费惰性页面，原生宿主直接调用 parser。重构后的交互式 reader 使用 `src/host/openReaderDocument.ts` 中的 PDF.js 与 EPUB 兼容模型，包含浏览器运行时依赖。相关基线见 WebBase 同名 change 的 proposal。

## Goals / Non-Goals

**Goals**

- 独立子路径可在无 DOM 的宿主实例化，同一实例处理一个服务会话。
- 浏览页与 API 共用一套只读协议，在 reader 内统一管理文本和偏移转换。

**Non-Goals**

- 交互式编辑、宿主文件写入和公网部署在本设计范围之外。

## Decisions

1. 增加独立构建入口 `@hamster-note/reader/lan`，导出 `createLanReaderHandler(options)` 及其类型。React、WebView、DOM、PDF.js worker 和原生 HTTP 模块留在各自运行路径。现有根入口带有交互组件依赖，因此单独构建并验证实际打包产物。
2. 工厂返回异步 HTTP 处理器。宿主按请求提供当前存储的只读数据视图，视图应在一次请求中保持同一存储。共享接口草案如下，具体联合类型在实现中补齐。

   ```ts
   type LanReaderOptions = {
     password: string
     getSource: () => Promise<LanReaderSource>
   }
   type LanReaderSource = {
     listRecentFiles: () => Promise<readonly LanRecentFile[]>
     openDocument: (id: string) => Promise<LanReaderDocumentInput | null>
     listSearchEntries: () => Promise<readonly LanSearchEntry[]>
   }
   declare function createLanReaderHandler(
     options: LanReaderOptions
   ): (request: LanRequest) => Promise<LanResponse>
   ```

   请求携带 method、path、headers，响应携带 statusCode、headers、body。最近文件条目提供不暴露路径的 ID、文件名、扩展名和打开时间。文档输入包含格式、惰性字节读取和可选的已保存阅读位置与高亮。搜索条目只包含可展示的来源标题及文本。处理器在授权后按当前目录校验文档 ID，再调用数据源。
3. 页面及协议从 WebBase 迁移，沿用 `/`、`/api/recent-files`、`/api/documents`、`/api/document-page` 和 `/api/highlights`。沿用 Basic 认证、私网 Host 与同源 Origin 规则、错误密码限流和禁止缓存。凭证由宿主生成或恢复。页面将文档和搜索文本作为文本渲染。公开页面壳体仅包含界面资源。
4. 将现有 PDF/EPUB/TXT 的解析、文本归一化与惰性分页放入 reader。保留可在宿主运行的 parser 入口，复用 reader 中可独立调用的坐标兼容逻辑。用重构前后样本核对页号、标识和字符偏移。EPUB 需核对章节空白投影，PDF 需核对 text item 与页内字符偏移。无法核实的锚点回到可识别页首或文档起始。不可映射的高亮跳过，避免按相同片段猜测位置。会话内复用同一文档的在途解析，失败后允许重试，缓存以服务会话和授权后文档身份为边界。

## Risks / Trade-offs

- parser 可在浏览器运行，但宿主可能缺少解码能力。保留 WebBase 的 Hermes 解码初始化，并在打包及无 DOM 导入测试中覆盖入口边界。
- 两套解析器生成的文本及偏移可能不同。用包含重复文本和跨段空白的样本断言迁移效果，避免静默错位。

## Migration Plan

先通过库构建、类型和包边界测试，再按 reader 发布流程由 tag 触发 npm 发版。WebBase 在发布版本可安装后切换，回退由 WebBase 恢复原依赖、处理器和适配器版本。
