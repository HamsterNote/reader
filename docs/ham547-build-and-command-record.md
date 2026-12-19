# HAM-547 6.1 构建与命令记录

## 取证元数据

首次文档提交完成后，在本交付分支 HEAD 上重新执行以下命令。文档中的提交 SHA、环境和退出码必须与日志文件一致。Mac/Xcode 构建单独由 Mac 操作员记录，不用 Linux 结果替代。

- 环境：Linux x86_64 / Ubuntu，Node v24.15.0，Yarn 1.22.22
- 运行时间：以 `docs/ham547-evidence/environment.log` 为准
- 测试提交：待本分支文档提交后回填
- 原始日志目录：`docs/ham547-evidence/`

## 五条命令

| 命令 | 环境 | 退出码 | 原始输出 |
| --- | --- | ---: | --- |
| `yarn test:run` | Linux x86_64，Node v24.15.0，Yarn 1.22.22 | 待回填 | [test-run.log](ham547-evidence/test-run.log) |
| `yarn typecheck` | Linux x86_64，Node v24.15.0，Yarn 1.22.22 | 待回填 | [typecheck.log](ham547-evidence/typecheck.log) |
| `yarn typecheck:host` | Linux x86_64，Node v24.15.0，Yarn 1.22.22 | 待回填 | [typecheck-host.log](ham547-evidence/typecheck-host.log) |
| `yarn host:check` | Linux x86_64，Node v24.15.0，Yarn 1.22.22 | 待回填 | [host-check.log](ham547-evidence/host-check.log) |
| `yarn build` | Linux x86_64，Node v24.15.0，Yarn 1.22.22 | 待回填 | [build.log](ham547-evidence/build.log) |

每个 `.exit` 文件保存命令的原始退出码。日志中的警告保留，不把警告改写成通过理由。Linux 结果只代表 TypeScript、Web 构建、宿主资源和仓内 JS 测试。

## Mac/Xcode 构建记录

- 状态：未执行于本 Linux 环境。
- 原因：当前环境没有 Xcode、iOS SDK、CocoaPods 的 Apple 构建链和真机设备。
- 归属：Mac 操作员补充构建命令、Xcode 版本、SDK、设备型号/iOS、产物路径、提交 SHA 和 fixture 哈希。
- 预期命令：`yarn install --frozen-lockfile && yarn host:ios`，真机使用 `yarn host:ios --device`。
- 判定边界：这条未补齐前，Linux 命令通过不能代表 Swift 编译或真机通过。

