# HAM-268 S14 Release 性能报告

## 同条件首页

| 项目 | 值 |
| --- | --- |
| 设备型号 | 待采集。原因是 Mac 磁盘满，且 `Dog iPhone (27.2.1) Offline`。 |
| iOS 版本 | 待采集。原因是 Mac 磁盘满，且 `Dog iPhone (27.2.1) Offline`。 |
| PDF SHA256 | `29bc4146372bea70b7e68e60cc32f91e5d1d4063aaa262f8b1296dd47eb7d705` |
| 构建配置 | Release |
| 代码 commit | 采集代码提交始于 `ca152833d834609f1cf84c6415f24d6970c96a00`，后续返修在同一分支。补测后登记两份 Release 的实际构建 SHA。 |
| 首屏门槛口径 | 同一条设备时间线上的宿主进程启动 → 首个出现非空 PDF 内容的可见屏幕帧，包含进程和宿主启动。两种 renderer 使用同样的帧证据。 |
| Instruments App Launch | 待采集。Mac 磁盘满，且 `Dog iPhone (27.2.1) Offline`，无法启动 Release 取证。 |
| App Launch 首帧与首个非空 PDF 帧差值 | 待采集。原因同上。分别记录进程启动到应用首帧，以及进程启动到 PDF 首帧。 |

旧 Web 对照与原生包必须来自同一 commit、同一签名配置、同一台真机和同一份 PDF。上述四项中任一项不一致，整份报告无效。

### 首帧取证

- 在同一冷开采集中保存 Instruments App Launch 的目标进程启动事件和带设备时钟时间戳的系统屏幕帧记录。两边均从应用启动前开始采集，记录 PID、时钟基准和采样帧率。用逐帧查看定位首张可辨识出 fixture 内容的画面，同时保留前一张无 PDF 内容的帧。启动页、工具栏、白底和页面占位都不计为 PDF 内容。
- 如果 trace 使用相对时间，导出 `com.hamsternote.reader` / `S14` 的 `Reader S14` signpost。其 `hostClockMs` 是设备 `CACurrentMediaTime()` 的毫秒值，可用同一 signpost 在 trace 中的时间换算到同一个设备时钟。屏幕帧记录须提供同一时钟基准或有共同锚点可换算。无法关联的普通录屏、命令发出时间和 App Launch 自身的应用首帧均不足以确定 PDF 帧的时间。同步关系或上一帧证据缺失时，当次首屏保留未验证。
- `reader-pdf-page-render-census` 的 `firstQueuedAt` 是队列时间。它的 `paintCandidateAt` 在成功的页面 canvas 绘制后跨过一次浏览器绘制机会，并确认视口内有 PDF 内容后推送。原生 `reader-pdf-visible-tile-drawn` 只说明已完成的 tile 与当前视口相交。两者都用于在设备时间线上找帧，系统屏幕帧证据决定门槛。RN 的 `runtimeTimeOriginMs` 仅用于诊断，在所用 RN 版本中近似系统开机时刻。

## 原始数据

原始记录保存在 `docs/ham268-s14-performance-data.json` 与
`docs/ham268-s14-performance-data.csv`。每个 renderer 必须列出 5 次冷开原始值，另列一条连续滚动至少 60 秒的记录。

### 冷开逐次记录

| renderer | run 1 | run 2 | run 3 | run 4 | run 5 | 中位数 | p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web/pdfjs | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 |
| Native/PDFKit | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 |

每次冷开记录设备时间线的 `processStartMs` 和 `firstPdfFrameMs`。脚本从两者相减得到 `firstVisibleMs`，并校验三个值一致。保留 5 次原始值、中位数和 p95。

### 60 秒连续滚动

| renderer | duration (s) | peak resident (MB) | cache peak pages | preview peak | texture bytes | PDF.js renders | memory growth | crash |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| Web/pdfjs | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 |
| Native/PDFKit | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 |

## 本轮执行状态

| 取证项 | 状态 | 原因 | 恢复条件 |
| --- | --- | --- | --- |
| 同一台真机的设备型号与 iOS 版本 | 未执行 | Mac 任务根目录创建失败，原始错误为 `mkdir /Users/zhangxiao/multica_workspaces/.task_roots/.pending-3253852098: no space left on device`。目标 `Dog iPhone (27.2.1)` 处于 `Offline`。 | 修勾清理 Mac 磁盘，并接上、解锁、信任 iPhone。 |
| Release 原生与 Web 对照构建 | 未执行 | Mac 磁盘满，无法完成构建环境准备。另有 `CoreSimulator is out of date. Current version (1174.21.0) is older than build version (1215.3.0)`。 | 清理磁盘后安装或使用匹配的 Xcode / Simulator 环境，并完成 Release 构建。 |
| 原生/Web 各 5 次冷开 | 未执行 | Release 包与真机不可用。 | A1 冒烟各 1 次确认日志出口成功后，按交替计划执行 5 次冷开。 |
| 原生/Web 各 60 秒连续滚动 | 未执行 | Release 包与真机不可用。 | 完成 5 次冷开后，按同一设备和 fixture 各滚动 60 秒。 |
| Instruments App Launch、Time Profiler、Allocations 与设备日志 | 未执行 | Mac 磁盘满且目标 iPhone 离线。 | 真机在线并完成 Release 构建后导出三类证据。 |

## 门槛结论

| 指标 | Web 基线 | Native | 判定 |
| --- | ---: | ---: | --- |
| 首屏中位耗时 | 未采集 | 未采集 | 未验证 |
| 峰值内存 | 未采集 | 未采集 | 未验证 |
| 至少一项改善 ≥20% | 未采集 | 未采集 | 未验证 |
| 总结 | — | — | 本轮真机数据未采集，性能门槛未验证 |

原生首屏中位耗时和峰值内存都必须不劣于 Web 基线，且至少一项改善达到 20%。本轮没有真机原始数据，因此不能判定通过或失败，也不能填入性能数值。

## 重跑步骤

1. 修勾清理 Mac 磁盘，并接上、解锁、信任 iPhone。确认目标设备不再是 `Offline`，且 Xcode / Simulator 版本匹配。
2. 检出 `ham-548/s14-perf` 经复核的采集代码。原采集代码提交为 `ca152833d834609f1cf84c6415f24d6970c96a00`，采集应使用包含返修的同一提交构建两份包。运行 `git rev-parse HEAD` 登记实际构建 SHA。核对 200 页 fixture 的 SHA256 与 `test/fixtures/native-pdf/hashes.json` 一致。
3. 使用 `EXPO_PUBLIC_HAM548_PERF_CAPTURE=1 yarn host:ios:offline` 构建 Release 原生包。
4. 使用同一 commit 和同一构建配置，再以 `EXPO_PUBLIC_HAM548_RENDERER=web EXPO_PUBLIC_HAM548_PERF_CAPTURE=1 yarn host:ios:offline` 构建 Release 旧 Web 对照包。
5. 确认样本为 Layout 模式且从同一页面打开。原生和 Web 各做 1 次 Release 冷开冒烟。分别核对实际首个非空 PDF 屏幕帧、同钟进程启动点、设备日志辅助标记，以及两次实际启用的 renderer。原生确认 `renderer=pdfkit` 和 `documentOpened=true`，Web 确认 canvas 绘制后的 `paintCandidateAt`。每组保留 App Launch、屏幕帧时间戳和辅助标记。时间线、日志或 renderer 未核对齐全时返回 A1 证据，暂停正式轮次。
6. 冒烟通过后运行 `node scripts/ham548-s14-performance.mjs plan`，按 Web、Native 交替顺序各完成 5 次冷开。每次终止应用后再启动，并保留同钟首帧证据。用 `record-cold --input ... --renderer web|native --run ... --order ... --processStartMs ... --firstPdfFrameMs ...` 录入每次实测值。
7. 各做一次 60 秒连续滚动。点击「开始滚动取证」，收到起点 census 后开始滚动。连续滚满 60 秒后停止滚动并点击「结束滚动取证」。取具有同一 renderer、session、WebView `surfaceTimeOriginMs` 和请求编号前缀的 `-start` / `-end` 两行。结束 `sampledAtMs` 减开始值应至少为 60000 ms，计数差 `end.pageCanvasRenders - start.pageCanvasRenders` 即区间 PDF.js 页面队列计数，按实际区间换算每分钟次数。页缓存、预览、纹理、临时文件释放、崩溃与持续增长分别保留原始证据。按既有 S02/S08 口径核对功能守门，采集 Time Profiler、Allocations 与每秒常驻内存。
8. 用 `record-scroll --input ... --renderer web|native --duration ... --peakResidentMb ...` 写入实际时长和峰值，并传入 `--cachePeakPages`、`--cachePeakPreviewCount`、`--cachePeakTextureBytes`、`--temporaryPreviewFilesAfterClose`、`--pdfjsPageRenderCalls`、`--pdfjsRenderCallsPerMinute`、`--continuousMemoryGrowth` 和 `--crashed`。两条录入命令均可加 `--csv docs/ham268-s14-performance-data.csv` 同步导出冷开和滚动记录。运行 `node scripts/ham548-s14-performance.mjs validate --input docs/ham268-s14-performance-data.json` 校验原始值及门槛。

## 证据清单

- Instruments App Launch / Time Profiler / Allocations 导出：未执行。原因是 Mac 磁盘满且 `Dog iPhone (27.2.1) Offline`。恢复条件是清理磁盘并接通设备后按上述步骤重跑。
- 设备日志：未执行。原因同上。
- 同钟屏幕帧与首屏同步证据：待 A1 真机采集。
- fixture 哈希：`test/fixtures/native-pdf/hashes.json`。
- 构建 commit：未执行。Release 构建尚未完成。
- 原始数据：`docs/ham268-s14-performance-data.json`、`docs/ham268-s14-performance-data.csv`。
