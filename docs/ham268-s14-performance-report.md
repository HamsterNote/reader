# HAM-268 S14 Release 性能报告

## 同条件首页

| 项目 | 值 |
| --- | --- |
| 设备型号 | 待采集。原因是 Mac 磁盘满，且 `Dog iPhone (27.2.1) Offline`。 |
| iOS 版本 | 待采集。原因是 Mac 磁盘满，且 `Dog iPhone (27.2.1) Offline`。 |
| PDF SHA256 | `29bc4146372bea70b7e68e60cc32f91e5d1d4063aaa262f8b1296dd47eb7d705` |
| 构建配置 | Release |
| 代码 commit | 待采集。Release 构建尚未完成。仓内交付分支当前 SHA 为 `ca152833d834609f1cf84c6415f24d6970c96a00`。 |
| 首屏起点口径 | 应用侧 `performance.timeOrigin`（JS 引擎初始化）到首个非空 PDF 像素。该值不包含 native 进程启动、桥接初始化和 JS bundle 加载。 |
| Instruments App Launch | 待采集。Mac 磁盘满，且 `Dog iPhone (27.2.1) Offline`，无法启动 Release 取证。 |
| App Launch 与应用侧数字差值 | 待采集。原因同上。 |

旧 Web 对照与原生包必须来自同一 commit、同一签名配置、同一台真机和同一份 PDF。上述四项中任一项不一致，整份报告无效。

## 原始数据

原始记录保存在 `docs/ham268-s14-performance-data.json` 与
`docs/ham268-s14-performance-data.csv`。每个 renderer 必须列出 5 次冷开原始值，另列一条连续滚动至少 60 秒的记录。

### 冷开逐次记录

| renderer | run 1 | run 2 | run 3 | run 4 | run 5 | 中位数 | p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web/pdfjs | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 |
| Native/PDFKit | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 | 待采集 |

每次记录首屏非空 PDF 像素耗时、峰值常驻内存、页面缓存峰值、临时预览文件、PDF.js 页面 render 调用数、持续内存增长和崩溃情况。门槛中的首屏数使用应用侧口径，Instruments App Launch 单独记录并填写差值。原始值不能只保留中位数。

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
2. 在分支 `ham-548/s14-perf` 的 commit `ca152833d834609f1cf84c6415f24d6970c96a00` 上生成 200 页 fixture，并核对 `test/fixtures/native-pdf/hashes.json` 中的 SHA256。
3. 使用 `EXPO_PUBLIC_HAM548_PERF_CAPTURE=1 yarn host:ios:offline` 构建 Release 原生包。
4. 使用同一 commit 和同一构建配置，再以 `EXPO_PUBLIC_HAM548_RENDERER=web EXPO_PUBLIC_HAM548_PERF_CAPTURE=1 yarn host:ios:offline` 构建 Release 旧 Web 对照包。
5. 先各做 1 次 Release 冷开冒烟，确认设备日志可见 `reader-pdf-first-pixel`、`reader-pdf-page-render-census` 和 `renderer=pdfkit`，并各导出一次 Instruments App Launch。冒烟未通过时停止，不进入正式轮次。
6. 冒烟通过后运行 `node scripts/ham548-s14-performance.mjs plan`，按 Web、Native 交替顺序完成每个 renderer 的 5 次冷开。每次终止应用后再启动，保存设备日志、Time Profiler、Allocations 和 App Launch 导出。
7. 第五次冷开结束后，对每个 renderer 连续滚动 60 秒，记录每秒内存样本、缓存峰值、render 调用数、崩溃和持续增长情况。
8. 用 `record-cold` 和 `record-scroll` 将原始值写入 JSON，再用 `node scripts/ham548-s14-performance.mjs validate --input docs/ham268-s14-performance-data.json` 检查数据完整性和门槛。

## 证据清单

- Instruments App Launch / Time Profiler / Allocations 导出：未执行。原因是 Mac 磁盘满且 `Dog iPhone (27.2.1) Offline`。恢复条件是清理磁盘并接通设备后按上述步骤重跑。
- 设备日志：未执行。原因同上。
- fixture 哈希：`test/fixtures/native-pdf/hashes.json`。
- 构建 commit：未执行。Release 构建尚未完成。
- 原始数据：`docs/ham268-s14-performance-data.json`、`docs/ham268-s14-performance-data.csv`。
