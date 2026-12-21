# HAM-268 S01–S13 与共享选区验收矩阵

本矩阵按 `add-ios-native-pdf-reading` 的 S01–S13 和
`reader-text-selection-interaction` 的全部场景建立。每行都保留九列，未执行项必须写明原因和后置单归属。Linux 证据只用于仓内逻辑、数据和 Web 对照验证，不替代 PDFKit、UIKit、触摸或真机证据。

## S01–S13

| 编号 | 步骤 | 期望 | 实际 | 设备 | 样本 | 截图/录屏 | 快照 diff | 判定 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S01 | 安装 iOS dev client，断网打开 PDF/EPUB，切换 PDF Layout/Text，并在 Web/Android 重开 PDF | iOS PDF Layout 使用 PDFKit，其他入口可读，首屏显示后才报告 ready | 未执行原生/设备闭环，页面阅读闭环取证归属 HAM-545 | 待 HAM-545 记录 | `positioned-runs.pdf`、EPUB fixture | 待 HAM-545 附件 | 待 HAM-545 记录 renderer 事件与页面渲染计数 | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| S02 | 打开多页 PDF，执行缩放、首末页/页码跳转、缩略图和内部/外部链接，并注入失败预览后重试 | 页码和边界正确，外链受控，失败不清正文或数据 | 未执行原生导航与预览闭环，页面阅读闭环取证归属 HAM-545 | 待 HAM-545 记录 | `two-hundred-pages.pdf`、outline PDF fixtures | 待 HAM-545 附件 | 待 HAM-545 记录页事件、预览和回调快照 | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| S03 | 选择 `[38,51)`，确认一次，激活、调整端点、改色、评论、删除并重开 | 无系统菜单/手柄，每次只提交一次，ID、createdAt、样式和评论关联保持 | 未执行原生手势与真机闭环，页面阅读闭环取证归属 HAM-545 | 待 HAM-545 记录 | `positioned-runs.pdf`、匹配 V5 快照 | 待 HAM-545 附件 | 待 HAM-545 导出 V5 与旧 blob 对比 | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| S04 | 从第 1 页拖到第 12 页，在上下边缘停留后释放，重新打开并检查中间页 | 自动滚动随距离变化，释放即停，中间页文字与矩形完整 | 未执行连续跨页原生选择，页面阅读闭环取证归属 HAM-545 | 待 HAM-545 记录 | `two-hundred-pages.pdf` | 待 HAM-545 录屏 | 待 HAM-545 记录端点、逐页矩形和页回收 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| S05 | 在 PDF Layout、PDF Text、EPUB 分别对草稿和已有高亮执行 touch/mouse/pen 端点拖动，覆盖缩放、双视口和 safe area | 三面共享手柄、镜片、命中、翻转和取消规则，mouse/pen 不显示镜片 | 未执行共享选区的设备组合，页面阅读闭环取证归属 HAM-545 | 待 HAM-545 记录 | 共享规格样本与各面 fixture | 待 HAM-545 逐帧录屏 | 待 HAM-545 记录几何、事件计数和渲染 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| S06 | 依次导入 PDF v2/v3/v4 两栏快照，原生读取/改色保存，再由旧 Web 读取，并覆盖连字、旋转和定位源区间 | ID、offset、单位、样式、评论关系保持，V5 双向恢复 | 仓内 v2/v3/v4→V5 兼容单测通过；原生→设备→旧 Web 闭环未执行，页面阅读闭环取证归属 HAM-545 | Linux 仅覆盖数据单测；设备待 HAM-545 | `pdf-two-column.v2/v3/v4.json`、`ligature.pdf`、`rotated.pdf` | 旧 Web 对照报告见 `ham547-evidence/old-web-v2-compatible/`，原生附件待 HAM-545 | `reader-snapshot-compat.test.ts` 10/10；设备双向快照待 HAM-545 | 部分证据：数据通过，整条未完成 + 原因：缺原生设备闭环 + 归属 HAM-545 |
| S07 | 用 V5 样本重放矩形、笔迹、擦除和页清空，与 Web 高亮交错提交后撤销、重做并重开。设备步骤覆盖缩放、裁切、旋转和双指操作。 | 高亮、矩形和绘图按提交顺序进入同一历史。取消零写入，删除后不复活，设备定位误差 ≤1 CSS px。 | 仓内通过矩形与笔迹几何、取消、清空重开、交错保存和统一历史断言。Web 受控与非受控回归通过。设备定位和手势未量测。 | Linux x86_64 / Vitest 3.2.4（含 jsdom 宿主集成）/ Node v24.15.0 / Yarn 1.22.22，GitHub Actions CI | V5 宿主样本 `v5-host-baselines.json`、模拟矩形和笔迹事件、带高亮及评论回复的 V5 快照 | 未执行，Mac 磁盘满且 iPhone 离线。归属 HAM-547 设备补证。 | 比较重开后的 V5 矩形页号、坐标单位、绘图及其他字段。Web→native→Web 比较评论绑定、父子关系、时间戳和未操作线程。 | 仓内通过，设备侧未执行。 |
| S08 | 注入 hiddenPages/edgeCrop，隐藏第 2–199 页，裁切/旋转/缩放后进入编辑并重开 | 只显示原始可见页，无隐藏占位，裁切后的覆盖坐标正确 | 既有 renderer geometry 证据不足以覆盖编辑、确认、撤销与重开，页面阅读闭环取证归属 HAM-545 | 待 HAM-545 记录 | `two-hundred-pages.pdf`、hiddenPages/edgeCrop fixture | 待 HAM-545 附件 | 待 HAM-545 提供布局高度、渲染请求和字段 diff | 未完成：部分几何证据，编辑闭环未执行 + 归属 HAM-545 |
| S09 | 注入 Layout 页内 35% 与安全首行 48% 的映射，切 Text 并更新阅读位置，再返回 Layout。复跑无文字页、迟到锚点与主动滚动。 | 有字时按源字符锚点切换，无文字时按比例续读。临时定位零写入，往返保留跨页高亮和历史，设备文字对齐误差 ≤2 CSS px。 | 仓内通过 35%/48% 切换、无文字比例回退、跨页高亮与历史交接。延迟 2100 ms 的临时比例零写入，最终锚点保存 65%，主动滚动保存 72%。设备对齐未量测。 | Linux x86_64 / Vitest 3.2.4（含 jsdom 宿主集成）/ Node v24.15.0 / Yarn 1.22.22，GitHub Actions CI | 注入的 35% 几何、48% UTF-16 锚点、无文字页和跨页高亮 fixture | 未执行，Mac 磁盘满且 iPhone 离线。归属 HAM-547 设备补证。 | 比较 Text 源字符位置、恢复前后 Layout 进度与 renderMode。最终锚点确认前保留原 Layout 进度与 Text 模式，无文字页正式比例保存 57%。 | 仓内通过，设备侧未执行。 |
| S10 | 推进假时钟穿越保存边界，模拟后台和关闭。注入 ACK 超时、写入拒绝和排队矩形，重试后重读存储。 | 100 ms 尾防抖、1000 ms 最长等待。关闭等停滚确认的最终几何与落盘 ACK。失败保留会话与上次确认快照，重试保存最新进度和标注。 | 仓内通过 99/100 ms、999/1000 ms 边界与后台冲刷。注入停滚确认、ACK 超时和写入拒绝后，会话保持可见，重试成功后才关闭。 | Linux x86_64 / Vitest 3.2.4（含 jsdom 宿主集成）/ Node v24.15.0 / Yarn 1.22.22，GitHub Actions CI | 模拟 PDFKit 几何事件、AppState、假时钟、带矩形的宿主 V5/v2 快照及 v1 原件 | 未执行，Mac 磁盘满且 iPhone 离线。归属 HAM-547 设备补证。 | 比对写入前后快照和确认顺序。54% 中间位置未提交，70% 最终位置与排队矩形在相应用例中落盘。原 v1 数据字节一致。 | 仓内通过，设备侧未执行。 |
| S11 | 打开坏 PDF、无权限 PDF、加密 PDF，加载中切换文件，使用缺少原生模块的 Expo Go | 错误分类明确并可重试，无旧页面/迟到写入，Expo Go 提示使用 dev client | 未执行原生错误与隔离设备闭环，页面阅读闭环取证归属 HAM-545 | 待 HAM-545 记录 | `corrupt.pdf`、`encrypted.pdf`、权限 fixture | 待 HAM-545 附件 | 待 HAM-545 提供 fileId/session 与磁盘 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| S12 | 扫描页关闭 OCR 长按，再注入既有 provider 后启用，并注入 provider 失败 | 关闭时无伪文字，启用后页码映射正确，失败回调不清数据 | 环境受限无法评估：Mac 构建退出码 70，未安装或启动 dev client，识别文本和页码映射未产生 | macOS 27.2 / Xcode 27.3；iPhone Air Simulator 不可用；Dog iPhone Offline | `test/fixtures/pdf/native-ocr-scan.pdf`；Vision `VNRecognizeTextRequest` accurate + `zh-Hans`/`zh-Hant`/`en-US` 或 `en` | `ham547-evidence/mac/ham547-mac-evidence.md` 与两份原始日志 | 识别文本：未产生；页码映射：未产生；原因：CoreSimulator 版本不兼容且真机 Offline | 未完成：环境受限无法评估；恢复条件：匹配 CoreSimulator + 在线授权 iPhone |
| S13 | 执行 A/B 往返、同文件双栏和跨存储同名同路径并发，注入加载失败与保存拒绝后尝试换源。 | 按 storageId/path/pane/session 隔离位置、历史与快照。仅活动栏保存最近位置，保存拒绝保留当前文件。 | 仓内通过文件往返、同文件双栏、跨存储会话和历史隔离。加载失败触发宿主重载并可重试，注入保存拒绝后保留当前文档和菜单项。 | Linux x86_64 / Vitest 3.2.4（含 jsdom 宿主集成）/ Node v24.15.0 / Yarn 1.22.22，GitHub Actions CI | 共享资源池中的 `local:/a` 与 `cloud:/a`（同为 `same-name`），同文件双栏及 A/B 会话 fixture | 未执行，Mac 磁盘满且 iPhone 离线。归属 HAM-547 设备补证。 | 对比两栏的 session ID、恢复页 4/7、独立撤销与持久矩形。非活动栏保存标注时保留原最近位置。 | 仓内通过，设备侧未执行。 |

## 共享选区规格场景

下表的“组合”是每个场景在 PDF Layout、PDF Text、EPUB 三个渲染面分别执行 touch、mouse、pen，并分别覆盖草稿端点和已有高亮端点。任一渲染面缺证据时，该场景不判通过。

| 编号 | 步骤 | 期望 | 实际 | 设备 | 样本 | 截图/录屏 | 快照 diff | 判定 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| SEL-01 | 三个渲染面 × 三种输入 × 草稿/已有高亮分别拖动起止手柄 | 所有组合采用同一显隐、位移、镜片、竖线和选区刷新规则 | 未执行，等待页面阅读闭环取证 | 待 HAM-545 记录 | 三面共享规格 fixture | 待 HAM-545 录屏 | 待 HAM-545 组合矩阵 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-02 | 三个渲染面分别连续拖动起点/终点并触发范围更新 | 两个可见端点始终显示，移动端点不隐藏、不透明、不被镜片遮住 | 未执行 | 待 HAM-545 记录 | 三面共享规格 fixture | 待 HAM-545 逐帧录屏 | 待 HAM-545 手柄可见性快照 | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-03 | 三个渲染面以 touch、mouse、pen 启动有效拖动和无效触碰 | 只有 touch 显示镜片，mouse/pen 保持既有端点生命周期 | 未执行 | 待 HAM-545 记录 | 三面共享规格 fixture | 待 HAM-545 输入录屏 | 待 HAM-545 输入类型事件 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-04 | 触摸取消、第二指、失焦、切工具、切模式、切文档和结束拖动 | 镜片及时关闭，无迟到镜片、旧端点或重复提交 | 未执行 | 待 HAM-545 记录 | 三面共享规格 fixture | 待 HAM-545 录屏 | 待 HAM-545 会话状态与提交计数 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-05 | 从手柄中心和热区边角分别拖到三行样本第二行同一字符间隙 | 结果命中第二行实际指针位置，抓取起点不增加偏移 | 未执行 | 待 HAM-545 记录 | 三行字符边界 fixture | 待 HAM-545 逐帧录屏 | 待 HAM-545 源端点 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-06 | 在非零阅读器/iframe 偏移、50/100/200% 缩放、旋转/裁切下重复拖动 | 端点对应指针下源字符间隙，不累积抓取、镜片或 safe area 偏移 | 未执行 | 待 HAM-545 记录 | 定位、缩放、旋转 fixture | 待 HAM-545 录屏 | 待 HAM-545 坐标变换与源端点 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-07 | 在同一字符命中区间连续小幅移动触点 | 镜片随每个呈现帧移动，不等待字符命中变化 | 未执行 | 待 HAM-545 记录 | 三面共享规格 fixture | 待 HAM-545 逐帧录屏 | 待 HAM-545 触点/镜片位置 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-08 | 从正文中部向顶部移动，再回到可放置位置 | 顺序为上方、下方、上方，翻转不改变文字命中 | 未执行 | 待 HAM-545 记录 | safe area fixture | 待 HAM-545 逐帧录屏 | 待 HAM-545 翻转边界与端点 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-09 | 在 375×667 和 390×844 视口通过 T+191、T+190、T+189 并返回 | 边界为 T+190，误差不超过 1 CSS px，镜片不越 safe area | 未执行 | 待 HAM-545 记录 | 两个 safe area 视口 fixture | 待 HAM-545 测量录屏 | 待 HAM-545 几何测量 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-10 | 改变阅读器偏移、视口尺寸、方向或宿主 safe area 后继续拖动 | 使用最新可见区域交集，不重复扣除 safe area，不改变采样端点 | 未执行 | 待 HAM-545 记录 | 方向/容器变化 fixture | 待 HAM-545 录屏 | 待 HAM-545 几何与端点 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-11 | 让上下候选均放不下或可用区域小于镜片尺寸 | 镜片尽可能完整可见，受限位置不作为标准中心距样本 | 未执行 | 待 HAM-545 记录 | 小视口 fixture | 待 HAM-545 录屏 | 待 HAM-545 夹取位置 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-12 | 从 A/B 间隙连续移动，越过 B/C 间隙 | 竖线离散切换到下一间隙，不出现插值过渡帧 | 未执行 | 待 HAM-545 记录 | 字符边界 fixture | 待 HAM-545 逐帧录屏 | 待 HAM-545 竖线端点 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-13 | 改变草稿色、拖已有 C 色高亮、再显式改为 D 色 | 竖线依次使用有效色 B、C、D，不重染其他高亮 | 未执行 | 待 HAM-545 记录 | 多色高亮 fixture | 待 HAM-545 录屏 | 待 HAM-545 颜色与范围 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-14 | 将触点移入页间隙或未就绪文字区域 | 镜片继续取景，无法定位时隐藏竖线，不伪造端点 | 未执行 | 待 HAM-545 记录 | 空白页/未就绪 fixture | 待 HAM-545 录屏 | 待 HAM-545 端点有效性 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-15 | 连续扩大/缩小范围并观察镜内内容和外部选区 | 镜内只有文字与竖线，选区变化不触发镜内重绘/重截图 | 未执行 | 待 HAM-545 记录 | 选区重绘计数 fixture | 待 HAM-545 逐帧录屏 | 待 HAM-545 渲染计数与镜内快照 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-16 | 跨页或改变正文位置/内容，随后取消或切换文档 | 镜内更新新页正文与竖线，不带入旧页选区或旧会话取景 | 未执行 | 待 HAM-545 记录 | 跨页与文档替换 fixture | 待 HAM-545 录屏 | 待 HAM-545 会话/页面快照 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-17 | 三面在两个视口、DPR 1/2/3、PDF 缩放 50/100/200% 测量草稿和已有高亮 | 半径 76±1 CSS px，中心距 114±2 CSS px，间隙约 38 px，三面同源 | 未执行 | 待 HAM-545 记录 | 几何测量 fixture | 待 HAM-545 逐帧录屏 | 待 HAM-545 几何数据与参数来源 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-18 | 将已知字符放入镜片并移动到下一个字符间隙 | 文字宽高为当前正文 2 倍，竖线始终对齐命中间隙 | 未执行 | 待 HAM-545 记录 | 字符宽高 fixture | 待 HAM-545 测量录屏 | 待 HAM-545 字体几何与竖线 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |
| SEL-19 | 三面执行拖动、释放、取消、确认，并覆盖 EPUB 长按后的首次手柄拖动 | 释放不回退，取消/确认遵循格式契约，结束后无迟到镜片和重复确认 | 未执行 | 待 HAM-545 记录 | EPUB/PDF 三面 fixture | 待 HAM-545 录屏 | 待 HAM-545 生命周期、提交计数和端点 diff | 未完成：未执行 + 原因：等待页面阅读闭环取证 + 归属 HAM-545 |

## 矩阵使用规则

- HAM-545 回填 S01–S06、S08、S11 及 SEL-01–SEL-19 的设备步骤、原始日志、截图/录屏和快照 diff。
- HAM-546 已提供下方四项仓内证据，设备侧由 HAM-547 补证。恢复条件为 Mac 有可用磁盘空间、iPhone 在线并已授权。
- S12 的真实 Vision OCR 结论为“环境受限无法评估”，原始 provider、样本、识别文本和页码映射已记录。不得用 Linux 测试或合成缓存替代真实 provider 识别质量。
- 当前仓内独立证据包括 `docs/ham547-evidence/test-run.log`、`snapshot-compat.log` 和旧 Web 对照报告。它们不把未执行的原生设备场景标记为通过。

## HAM-546 证据索引

- 验收标准 4.1–4.5、5.1–5.4 的逐项结论与合入记录见 [HAM-546](mention://issue/01a28ec7-6395-7388-96be-4d1ae241fde8) 完成评论 `01a2980a-0ff5-766a-94ce-16364b89be6c`。最终自测评论 `01a29803-681f-7205-949d-d737ac3036c6` 附有 [local-verification.log](https://api.multica.ai/api/attachments/01a29803-65f5-70c6-83ce-78285ef789fa/download) 与 [ci-steps.json](https://api.multica.ai/api/attachments/01a29803-671c-754b-904f-662b136cedf0/download)。
- 被测提交 `461d0ef285c0b3a5d04d94961d986eafa139cf27` 的仓内自测通过 198 个 Vitest 文件、2467 个 Vitest 用例及 6 个 Router 用例。CI 的 Test and Build 第 1–10 步均成功。合入提交为 `bd0bcb2b1c6cc4f38b8335212c98197c170447b3`。[PR #136](https://github.com/HamsterNote/reader/pull/136) · [CI run 50773125283](https://github.com/HamsterNote/reader/actions/runs/50773125283)
- **S07 · 4.1–4.5** 见 `test/reader-snapshot-coordinator.test.ts`、`test/reader-surface-history.test.tsx`、`test/native-pdf/{drawing,strokes,geometry}.test.ts` 与 `test/native-pdf/interleaved-saves.test.tsx`。评论互读和首笔 V5 快照见 `test/reader-screen-handoff.test.tsx` 与 `test/reader-surface-comment-history.test.tsx`。
- **S09 · 5.1–5.2** 见 `test/reader-screen-layout-progress.test.tsx` 的桥接事件注入、`test/reader-screen-handoff.test.tsx` 的历史交接及 `test/legacy-virtual-paper-progress.test.ts` 的旧位置兼容。
- **S10 · 5.3** 见 `test/reader-screen-layout-progress.test.tsx` 的假时钟、后台冲刷、注入失败和停滚确认断言。
- **S13 · 5.4** 见 `test/reader-file-session.test.ts` 的换源、加载失败、保存拒绝及跨存储并发测试，和 `test/reader-screen-handoff.test.tsx` 的同文件双栏与活动栏保存断言。
