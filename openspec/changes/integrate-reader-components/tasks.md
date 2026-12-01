# Tasks

## 1. 依赖和兼容性基线

- [x] 1.1 按 proposal 第 6 节建立迁移前 Chromium 基线，复用已有 fixture，补齐断言缺口。留存各用例在原依赖下的命令和输出。
- [x] 1.2 取 HAM-443 附件，核对 SHA-256，按设计更新直接依赖和 Yarn 锁。用干净 checkout 的 `yarn install --frozen-lockfile`、实际包版本与依赖 diff 验证。
- [x] 1.3 核对 proposal 第 2 节全部现有 import，记录符号、调用点和结果。用 `yarn typecheck`、`yarn build:all` 和 `yarn build:webview` 验证，附 Vite Web 模块解析或产物证据，并检查 `dist/style.css` 的内联来源。

## 2. 控件和样式

- [x] 2.1 迁移 DefaultBottomBar 系列的等价控件并复核 painting 弹层边界、菜单焦点与笔宽数字输入。用 proposal 第 6 节底栏 Chromium 用例及笔宽更新断言验证。
- [x] 2.2 迁移 PageBrowser、PageBrowserBookmarks 的通用控件，验证标签页键盘导航、缩略图跳转和书签锚点，执行 confirm Chromium 用例。
- [x] 2.3 统一 ReadingProgress、IntermediateDocumentViewer 的状态控件及通用操作，以 Loading Chromium 用例和既有选区／进度回归验证。
- [x] 2.4 对齐 ViewportPaginationControls 的通用控件，用 `yarn check:pagination-input` 验证，确认正文模式保持其既有显示规则。
- [x] 2.5 扫查其余自写通用 UI，补齐等价项迁移。依设计清除重复 SCSS，检查主题、焦点、选中和禁用状态。交付逐项映射、保留理由及 SCSS diff。

## 3. 验收证据

- [x] 3.1 执行 `yarn build:all`、`yarn build:webview`、`yarn verify:webview`、`yarn typecheck`、`yarn test:run`、`yarn test:router` 及四条 Chromium 冒烟用例，逐项核对退出码和行为判据。
- [ ] 3.2 在 PR 记录接入清单、保留项和理由、依赖和 SCSS diff、命令及原始结果。证据注明提交 SHA、环境和时间，确认安装包标识到阶段 1 的 `0.4.0-beta.0`。
