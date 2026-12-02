# Tasks

## 1. 局域网处理器与文本

- [x] 1.1 从 WebBase 迁移只读页面、请求分派和会话访问校验，通过单测核对协议响应、鉴权、限流和只读行为。
- [x] 1.2 在 reader 接入 PDF/EPUB/TXT 字节解析、惰性分页及缓存重试，通过格式夹具断言可见文本和前后翻页。
- [x] 1.3 对齐旧版与当前版阅读锚点和高亮，覆盖 EPUB 空白差异、PDF 字符偏移和无法映射时的回退。

## 2. 包入口与交接

- [x] 2.1 添加 `@hamster-note/reader/lan` 的打包配置、类型声明与用法说明，以无 DOM 导入测试和 `yarn pack:check` 验证实际包。
- [x] 2.2 执行 `yarn test:run`、`yarn typecheck`、`yarn build:lib`、`yarn check:browser`，记录结果并为 WebBase 提供对应版本和已验证的入口。

验收采用已通过的 LAN 专项浏览器用例及库发布检查。全量浏览器回归中的评论快照与 EPUB 目录问题由 HAM-453 单独记录。WebBase 接入版本为 `3.2.0`，入口为 `@hamster-note/reader/lan`。
