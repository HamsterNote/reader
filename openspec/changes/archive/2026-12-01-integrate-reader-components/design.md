# Design

## Context

reader 的 Vite 库构建将 `@hamster-note/` 依赖外部化。demo 与 WebView 的浏览器构建负责实际解析 JS，`scripts/build-styles.mjs` 独立解析并内联 `@hamster-note/components/styles.css` 到 reader 的 `dist/style.css`。依赖升级须覆盖三条路径。组件迁移及冒烟基线见 [proposal.md](./proposal.md)。

## Goals / Non-Goals

- 保证干净 checkout 能以锁定依赖构建，并由 Web 入口实际加载新版控件和样式。
- 保留 reader 公共库入口、宿主传入的主题色、控件交互及既有数据契约。正式 npm 发布和 WebBase 集成归 HAM-447。

## Decisions

1. **可复现的 tarball 依赖。** HAM-443 附件 `01a231bc-1be0-7b72-a695-bad9c5bece47` 为 `hamster-note-components-0.4.0-beta.0.tgz`，SHA-256 是 `937b399484d89f4c8b5fc11982c336dd491c8d5ece8a90280bf393047e7b5b2a`，提案阶段已下载并校验。交接提供的临时安装方式是 `npm install ./hamster-note-components-0.4.0-beta.0.tgz`，可在隔离目录检查安装。reader CI 使用 Yarn Classic 和 `yarn install --frozen-lockfile`，阶段内拟沿用仓内 `vendor/` 的 tarball 先例，将该附件放入 `vendor/`，用 repo-relative `file:` 依赖生成 `yarn.lock`。干净 checkout 验证安装并留存 `package.json`、锁 diff 和包版本。发布阶段按 HAM-447 的已发布版本切换依赖。根锁里另有传递依赖使用 `0.3.0`，逐一确认导入来自哪个消费者，保留各消费者现有解析并记录构建中的样式或实例重叠情况。
2. **按现有 import 逐项验收。** 附件 Web 声明已列出 proposal 第 2 节的现有符号，`exports["."]` 的 `browser` 和 `import` 均指向 `dist/index.js`，`react-native` 指向 `dist-native/index.js`，样式子路径指向 `dist/hamster-note-components.css`。保留可用的现有导入以控制改动面。对每个调用检查 variant、ref、事件、DOM 属性、菜单焦点和 confirm 结果。类型检查当前导入及新引入 API，检查 Vite demo/WebView 实际模块解析和生产产物，确认它们走 Web 分支，并验证样式子路径在 Node 构建脚本及浏览器入口均可用。实际安装与运行验证留给开发阶段。
3. **组件渲染与阅读逻辑分别处理。** 通用按钮、图标等优先直接复用。复用 `Button` 的关闭按钮仍须支持 React 19 ref 和开关后的焦点恢复。使用 `TextField` 时保留 number 类型、min/max/step、`valueAsNumber` 更新及「绘图笔宽」可访问名称。对书签实心／空心用同一图标的标准能力验证；状态表达不足时保留既有图形。缩略图、tablist、选区定位、跨分栏弹层和进度 slider 延续已有容器与交互，避免替换组件时丢失局部拖拽、选中或定位语义。平板和宽窄视口沿用现有模式及布局分支。
4. **按 CSS 语义去重。** 先删已由新版 `.hn-button`、菜单、Popover、Loading 提供的通用默认外观和状态覆盖，例如底栏通用按钮和 hover 样式。剩余阅读控件中，`reader.scss` 的侧栏／书签面板及 `pdf-viewer.scss` 的同类控件按语义引用 `--hn-color-surface`、`--hn-color-surface-hover`、`--hn-color-text`、`--hn-color-text-muted`、`--hn-color-border`、`--hn-radius-md` 和 `--hn-focus-ring`。只在默认组件强调色的语义下使用 `--hn-color-accent`。继续保留由 `Reader.tsx` 赋值的 `--hamster-reader-theme-color`，以及文档白底、标注与绘画色、OCR 遮罩混色、各控件布局和定位的专用值。扫查 `engine-viewer.scss` 的同语义值。用正常、hover、focus-visible、disabled、选中以及浅色／深色的浏览器状态核对 computed style。检查 `dist/style.css` 中 components 样式内联一次。

## Risks / Trade-offs

- 条件导出或传递版本导致 Web 构建选错入口 → 在真实 Vite 构建链检查模块解析，并从干净 checkout 安装验证，也比对库产物和样式定位。
- Button 自带 padding、字体、边框或 hover 改动影响小屏命中区 → 保留必要的界面布局规则，并对窄屏、键盘焦点、书签开关和翻页器指针事件做 Chromium 断言。
- 附件尚未发布 → 阶段内用固定校验值与仓内相对引用交付。阶段 3 集成前确认 registry 可安装并切换声明。

## Migration Plan

先以附件隔离检查及 Yarn 冻结安装验证新依赖，记录升级前 Chromium 基线。随后按 proposal 的映射逐项迁移、清理 SCSS 并跑完整验证。若升级回退，依赖声明、锁、附件和依赖新版 API 的调用改动一并撤回，保持构建一致性。
