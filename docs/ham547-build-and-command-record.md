# HAM-547 6.1 构建与命令记录

## 取证元数据

本次五条命令均在本交付分支 HEAD `866f6d6e7ff792dd0efffa49b337a7b43fcbd2c7` 上执行。文档提交后的日志更新不会改变被测试提交，日志中的环境和退出码与下表一致。Mac/Xcode 构建单独由 Mac 操作员记录，不用 Linux 结果替代。

- 环境：Linux x86_64 / Ubuntu，Node v24.15.0，Yarn 1.22.22
- 运行时间：2026-12-19T15:26:46Z，完整记录见 [environment.log](ham547-evidence/environment.log)
- 测试提交：`866f6d6e7ff792dd0efffa49b337a7b43fcbd2c7`
- 原始日志目录：`docs/ham547-evidence/`

## 五条命令

| 命令 | 环境 | 退出码 | 原始输出 |
| --- | --- | ---: | --- |
| `yarn test:run` | Linux x86_64，Node v24.15.0，Yarn 1.22.22 | 0 | [test-run.log](ham547-evidence/test-run.log)，195 files / 2447 tests |
| `yarn typecheck` | Linux x86_64，Node v24.15.0，Yarn 1.22.22 | 0 | [typecheck.log](ham547-evidence/typecheck.log) |
| `yarn typecheck:host` | Linux x86_64，Node v24.15.0，Yarn 1.22.22 | 0 | [typecheck-host.log](ham547-evidence/typecheck-host.log) |
| `yarn host:check` | Linux x86_64，Node v24.15.0，Yarn 1.22.22 | 0 | [host-check.log](ham547-evidence/host-check.log) |
| `yarn build` | Linux x86_64，Node v24.15.0，Yarn 1.22.22 | 0 | [build.log](ham547-evidence/build.log) |

每个 `.exit` 文件保存命令的原始退出码。日志中的警告保留，不把警告改写成通过理由。Linux 结果只代表 TypeScript、Web 构建、宿主资源和仓内 JS 测试。

## Mac/Xcode 构建记录

- 状态：未执行于本 Linux 环境。
- 原因：当前环境没有 Xcode、iOS SDK、CocoaPods 的 Apple 构建链和真机设备。
- 归属：Mac 操作员补充构建命令、Xcode 版本、SDK、设备型号/iOS、产物路径、提交 SHA 和 fixture 哈希。
- 预期命令：`yarn install --frozen-lockfile && yarn host:ios`，真机使用 `yarn host:ios --device`。
- 判定边界：这条未补齐前，Linux 命令通过不能代表 Swift 编译或真机通过。

