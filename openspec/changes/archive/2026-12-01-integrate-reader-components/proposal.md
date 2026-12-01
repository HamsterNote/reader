# Proposal

## 1. Why

reader 已部分使用 `@hamster-note/components`，侧栏、书签和底栏仍有等价的自写控件和 SCSS。HAM-443 已交付新版 Web 构建，本次统一可复用的控件和主题样式，保留既有阅读交互。

## 2. What Changes

- 将 reader 的直接依赖从 `0.2.1-beta.3` 升到 HAM-443 的 `0.4.0-beta.0` tarball。核对现有根入口的 `Button`、`Icon`、`Menu`、`MenuItem`、`Popover`、`PopoverSeparator`、`Loading`、`confirm`、类型 `IconName`、`PopoverTheme`，以及 `@hamster-note/components/styles.css` 的解析、签名和 Web 运行行为。Vite 浏览器构建选中 Web 产物。
- 按第 5 节接入通用控件并删除等价实现。保留性能、定位、键盘、无障碍和数据语义，逐项记录剩余自写控件及原因。
- 移除已由 components 控件提供的默认样式。其余自写控件中语义相同的面板颜色、边框、圆角与焦点样式使用 components token。宿主传入的 reader 主题色、页面和分栏布局、预览遮罩与内容标注色继续按现有语义处理。

## 3. Capabilities

### New Capabilities

无。

### Modified Capabilities

无。本次复用已有 Web UI 契约。阅读行为仍由 `reader-data-compatibility`、`pdfjs-web-reader`、`epub-web-reader` 和 `reader-text-selection-interaction` 定义。变更元数据设置 `skip_specs: true`。

## 4. Impact

范围为 reader Web 库、demo 和 WebView 构建，包括依赖清单及 Yarn 锁、通用阅读控件、SCSS 与浏览器验证。HAM-447 负责正式发布和 WebBase 集成。验收材料包括 PR 控件接入清单与保留理由、SCSS 和依赖 diff、构建及类型检查、现有测试与下面四项 Chromium 的命令和原始输出。

## 5. 组件映射清单

| reader 当前实现及入口 | 接入 components 后的处理 |
| --- | --- |
| `DefaultBottomBar` 原生目录按钮和已有 `Icon`、分隔线；`DefaultBottomBarControls` 自写色板按钮和笔宽数字输入 | 目录和色块按钮改用 `Button`，保留色样、选中语义和可访问名称。笔宽用 `TextField` 的数字输入，保留范围、步进和既有提交语义，验证标签和紧凑布局。 |
| `DefaultBottomBar` 的模式、字体、缩放、绘图控件与工具菜单 | 沿用并复核 `Button`、`Icon`、`Menu`、`MenuItem`、`Popover`、`PopoverSeparator`。保留 painting 的 `ToolbarPopover` 与文件切换工具栏，继续由它们约束分栏边界、定位及焦点恢复。 |
| `PageBrowser` 关闭、预览重试、高亮跳转和删除按钮，关闭符号及评论／删除图标 | 改用 `Button` 和 `Icon` 的 `close`、`comment`、`delete`。已有删除确认继续用 `confirm`。保留 tablist 键盘模型、侧栏拖拽、缩略图整块跳转、错误占位和精确锚点。 |
| `PageBrowserBookmarks` 行内／浮层切换、书签列表跳转、添加和删除按钮、自写图标 | 通用按钮改用 `Button`，删除图标用 `Icon` 的 `delete`。书签图形优先验证 `Icon` 的 `bookmark` 能否重现空心／实心状态，经验证存在状态表达缺口才保留并说明。列表删除继续用 `confirm`，保留行内直接切换、页码和精确文字书签语义。 |
| `ReadingProgress` 进度轨、滑块和预览 | 保留定制 slider 及其坐标映射、键盘、缩略图与标注提示。复用已有 `Loading`，对齐通用样式。components 当前无等价阅读进度控件。 |
| `IntermediateDocumentViewer` 的 OCR 遮罩、选区浮层、高亮评论按钮 | 保留 `Loading` 与按页 OCR 生命周期，评论按钮改用 `Button`。保留选区 `PopoverPortal`，它依赖选区归属、页内坐标、缩放时序与命中层。 |
| `ViewportPaginationControls` 翻页器 | 沿用 `Button`、`Popover` 并将字符箭头对齐到 `Icon` 的 `arrow-left`、`arrow-right`。保留指针捕获、重排期间单次补发、键盘激活以及文档切换清理。当前入口由 Chromium fixture 挂载，维持各正文模式现有控件显示规则。 |
| 其余阅读界面 | 将选区工具条、树形目录、裁切、引擎工具及工作区入口的通用按钮、图标和状态纳入同一次逐文件核对。继续保留文档几何、选区手柄、树形导航和文件输入等领域交互，逐项在 PR 记录接入结果和保留原因。 |

## 6. 冒烟 / 自测用例

使用 reader 仓 Vite + Playwright Chromium。复用下列现有入口和 fixture，补齐缺失的断言后执行。所有场景以自动断言和退出码判定，记录实际命令、Chromium 版本及原始结果。

| 场景 | 可执行步骤 | 通过标准 |
| --- | --- | --- |
| 底栏 | 在 `scripts/check-reader-browser.mjs` 的 Chromium 场景载入多页 PDF。分别在宽、窄视口显示底栏，点「目录」再点「关闭页面浏览」。窄视口点「工具菜单」，用键盘选择可用工具，再打开菜单并按 Escape。 | 侧栏打开和关闭时可见性与目录按钮的 `aria-expanded` 一致。菜单选择后目标工具处于选中状态。Escape 收起菜单，焦点回到触发按钮。 |
| 翻页器 | 执行 `yarn check:pagination-input`。在既有 fixture 按住「下一页」，模拟重排禁用，释放后解禁。再执行 Enter、Space 和程序化 click。刷新后按住按钮拖出再释放。补测首页「上一页」和末页「下一页」的禁用状态。 | 重排手势仅提交一次，后续三次独立激活各加一。界外释放计数保持零，随后键盘仍可翻页。到边界时对应按钮禁用。 |
| Loading | 扩展 `node scripts/check-review-regressions.mjs` 的 Chromium fixture，沿用扫描页样本，在 fixture 增加挂载 `IntermediateDocumentViewer` 的 Layout 路径。启用第 1 页 OCR，将回调挂起再显式 resolve，检查 `intermediate-page-ocr-loading-1` 及「OCR 识别中…」文案。用受控 Layout 预览数据延迟目标页图片，保持进度条指针交互直到图片就绪。 | OCR 待完成时仅目标页显示遮罩，完成后遮罩消失并出现识别结果。进度预览等待时显示小号 Loading，图片可用后同一反馈区显示对应页图片且 Loading 消失。 |
| confirm | 复用真实 reader 的 Chromium 回归入口，给多页 PDF 准备两个具名书签或高亮。在侧栏点击目标条目的删除，先点「取消」再重开并点「删除」。检查对话框文本、目标与非目标行和删除回调计数。 | 显示对应危险操作对话框。取消后列表原样且回调为零，确认后对话框关闭、仅目标移除且删除回调恰好一次。至少覆盖书签和一种高亮。 |
