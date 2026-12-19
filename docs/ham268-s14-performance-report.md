# HAM-268 S14 Release 性能报告

## 同条件首页

| 项目 | 值 |
| --- | --- |
| 设备型号 | 待 Mac 真机跑测后填写 |
| iOS 版本 | 待 Mac 真机跑测后填写 |
| PDF SHA256 | `29bc4146372bea70b7e68e60cc32f91e5d1d4063aaa262f8b1296dd47eb7d705` |
| 构建配置 | Release |
| 代码 commit | 待 Release 构建后填写 |
| 首屏起点口径 | 应用侧 `performance.timeOrigin`（JS 引擎初始化）到首个非空 PDF 像素。该值不包含 native 进程启动、桥接初始化和 JS bundle 加载。 |
| Instruments App Launch | 待 Mac 真机采集，作为进程启动到首帧的独立口径 |
| App Launch 与应用侧数字差值 | 待 Mac 真机采集 |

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

## 门槛结论

| 指标 | Web 基线 | Native | 判定 |
| --- | ---: | ---: | --- |
| 首屏中位耗时 | 待采集 | 待采集 | 待采集 |
| 峰值内存 | 待采集 | 待采集 | 待采集 |
| 至少一项改善 ≥20% | 待采集 | 待采集 | 待采集 |
| 总结 | — | — | 未完成真机数据前不得标为通过 |

原生首屏中位耗时和峰值内存都必须不劣于 Web 基线，且至少一项改善达到 20%。任一条件失败时，本报告结论必须为不通过并记录原因，不能降低门槛或静默切换路径。

## 重跑步骤

1. 在同一 commit 上生成 200 页 fixture，并核对 `test/fixtures/native-pdf/hashes.json` 中的 SHA256。
2. 使用 `EXPO_PUBLIC_HAM548_PERF_CAPTURE=1 yarn host:ios:offline` 构建 Release 原生包。
3. 使用同一 commit 和同一构建配置，再以 `EXPO_PUBLIC_HAM548_RENDERER=web EXPO_PUBLIC_HAM548_PERF_CAPTURE=1 yarn host:ios:offline` 构建 Release 旧 Web 对照包。
4. 运行 `node scripts/ham548-s14-performance.mjs plan`，按 Web、Native 交替顺序完成每个 renderer 的 5 次冷开。每次终止应用后再启动，保存设备日志和 Instruments 导出。
5. 第五次冷开结束后，对每个 renderer 连续滚动 60 秒，记录每秒内存样本、缓存峰值、render 调用数、崩溃和持续增长情况。
6. 用 `record-cold` 和 `record-scroll` 将原始值写入 JSON，再用 `node scripts/ham548-s14-performance.mjs validate --input docs/ham268-s14-performance-data.json` 检查数据完整性和门槛。

## 证据清单

- Instruments Time Profiler 导出：待 Mac 操作员提供。
- Instruments Allocations 导出：待 Mac 操作员提供。
- 设备日志：待 Mac 操作员提供。
- fixture 哈希：`test/fixtures/native-pdf/hashes.json`。
- 构建 commit：待 Release 构建后填写。
- 原始数据：`docs/ham268-s14-performance-data.json`、`docs/ham268-s14-performance-data.csv`。
