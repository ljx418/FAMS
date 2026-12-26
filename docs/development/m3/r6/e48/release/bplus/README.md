# R6a · B+ 复盘候选

**2026-12-26，定向验证，不能安装。** [任务与边界](../../../../R6.md#r6-fast) · [验收定义](../../../../ROLLOUT.md#r6-bplus) · [基线](../README.md#inputs84)

## BP1/2：不等模型的复盘

[候选差分](candidate.patch)只用于 C84 的**有效源码**。后端把业务判定、保存和解释状态分开，Web 和 MCP 按原结果读回。未知、过期、未完成、风险或重锚未解除的报告不能被改写成可用草案。不能据此认定当期输入齐备。

- 基线：七处编译替换后的 [621 件](../c84-source-scope.sha256)，摘要 `f22766e133ecf06166828b50b68b4382702db44b9124667f3b5485c92381ddf8`。不在日常主工作树、N、R 或安装目录套补丁。
- 首次交件：9 改、3 增，补丁 `936c728a8f8d13996a1a1e4b25fbf347c35fed02d2a2b6d6fedb899ae4bd71ce`。624 件清单 `06e07a9f804841e4c1c4f313eda1145fc86100837367a6414b6c636bced5f38a`。算法沿用 C84：按相对路径排序，每行 SHA-256、两个空格、去掉 C/ 的路径和 LF。
- 复现：在新私有空目录下放 `tests/` 和 `work/`，后者为已按上述清单核过的 C84 内容（不含 C/ 前缀）。将 `PATCH` 设为本次补丁的绝对路径，进入 work，用 `git apply --no-index -p2 --check "$PATCH"`、`git apply --no-index -p2 "$PATCH"`。逐项重算清单后才测试。结束在副本里加 `--reverse` 先检查再撤回，重新核基线。此步骤只证明源码往返，不代表服务回退。
- 最小重放：只取变更前像和未变的 `backend/src/services/allocation/portfolioPublicProjection.ts` 即可跑四组作者测试。离线 Node 22.22.1，在 work 上一层逐个执行 `timeout 20 unshare -Urn -- node --permission --allow-fs-read="$PWD" --max-old-space-size=128 --experimental-strip-types tests/文件名.test.mjs`。历史投影用 [两个替身](tests/support/hooks.mjs)，不算数据库或模型集成。兼容只读的单文件调用，不需额外安装。

| 证据 | 实测 | 不能替代 |
| --- | --- | --- |
| M4 交件，Codex 从补丁重放 | 33 内核、11 历史投影、13 展示合同、3 结果文案通过。最小重放初漏原版投影依赖，补齐后只重跑 11 项。源文件正反向与摘要一致 | 不能当成新增 60 个独立用例 |
| source-92 | TypeScript 5.9.3 严格编译后端 406、前端 157 根零诊断；[独立 14 组](../bplus-release.mjs) 读写判据一致。359 同花顺跨批重锚、续办及下一笔；658 支付宝冻结历史读回通过 | 359 额外行情请求在隔离网解析失败，专用行情夹具仍工作。未接外部服务 |
| source-92，整批退出 1 | 458 的未知实例预览提前报 PLATFORM_REQUEST_INVALID。独验脚本只发射 TS，未装正式构建额外提供的 currentAdviceReadKernel.js | 不计 458 通过；保留首次失败，不用重试覆盖 |
| source-93，退出 0 | 同一源码，[验收装配](../bplus-verify.mjs) 按正式 build/rows.json 核 340 个保留件及内核、阶段清单。仅补后端与 458，预检只缺 CURRENT_ADVICE_ACTIVE_PLAN_REQUIRED，运行 409，原副作用断言通过。359、458 内置 HTTP/Undici 请求观察均为 0 | 非全部进程网络计数；非支付宝当期正例、非最终同版回归 |

原始管道 SHA-256：92 `b8e05b774cdc5a749de42a4b76546796ae32fb3fa836b0ee6a5abfa2aaa26048`，93 `fd89c15f6d712581a544c96472b60d6f6b612cf068f6f8df288c63dcdaff59f8`。留在私有验收区。两次单元内存峰值 3,068,379,136 / 3,078,692,864 B，单元交换峰值均 0。使用 [定向驱动](../bplus-check.mjs) 时仅限已有 D47f 隔离根、原资源预算、独占空编号。先 `--check` 再 `--stage`、`--verify`，`--position` 只复验 458，`--probes` 包含 359/658/458。不能复用历史编号；不是安装器。

**仍缺**：同账户、同实例、同快照的有效 S1 规划、独立资格和真实风险证据；两入口同结果实测、授权解释路径与浏览器交互、回退客户端读法、最终验收。只查新增正式来源，不用历史样例替代。

## 验收空间

第 93 批后，在原串行锁内确认无活动占用，仅压缩已证明与 run-1 重复的纯合成自测 run-8。原编号及空目录保留。私有 `e4-selftest/run-8.tar.gz` 45,740 B，摘要 `8f712f5577a73ea1e5febf3d40b6c9d78eeb091dc43d09f97b86eaa8a14f1a60`。解包核回 518 项、308 文件 150,884 B；含工程包完整预留起始 141,184、峰 141,232、终 139,120 KiB，净减 2,064 KiB。保留原 6,072 KiB。需要时另备 2,116 KiB，核 SHA 后仅向私有空目录 `tar --keep-old-files -xzf "$ARCHIVE" -C "$ISOLATED_EMPTY"`，对照 run-1，不覆盖原件。
