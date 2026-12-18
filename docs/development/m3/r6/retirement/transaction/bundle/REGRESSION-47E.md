# 47e 回归交付面：三项新增并发控制用例、106 单元原始结果与增补再生来源

本文件回答「D 不是只交 47f」这一条：47e 的可复用回归资产与 47f 增补包的再生来源，
在本包内一并保留，且全部以相对约定表述，不含历史绝对路径。

## 1. 47e 三项新增并发控制回归用例（源码随包交付）

| 文件（包内 `regression/`） | 字节 | 作用 |
| --- | --- | --- |
| `d47e-queue.test.ts` | 19,672 | 补丁后队列语义：真实嵌套 / 退出后代 / 异常释放 / 跨实例 / 原语义不变 |
| `d47e-queue-control.test.ts` | 5,611 | 已证故障保留：ui47d 候选在真实嵌套下仍开第二独立交易并超时（缺陷对照） |
| `d47e-formal-dual.test.ts` | 28,759 | 正式双路同账本验收：支付宝 one-click preflight+run；同花顺 reconcile + brokerWorkflow:true run |

三者在 106 单元中的落点（序号按 47e 回归配置 `d47e.config.json` 的套件顺序）：

| 序号 | 单元标识 | 套件 | 补丁 |
| --- | --- | --- | --- |
| 104 | `x5-d47e-formal-n-104` | `d47e-formal-n`（N 只作对照） | frozen |
| 105 | `x5-d47e-queue-105` | `d47e-queue` | frozen |
| 106 | `x5-d47e-control-106` | `d47e-control` | control |

精确逐单元结果（rc / result / tests / pass / fail / 峰值）见 `regression/REGRESS-106.md` §2 与 `regression/REGRESS-106.json`。

### 1.1 这三项用例**不在 23 卷封版内**（已实测，非推断）

- 对封版 `payload/C.tar.xz` 做完整条目列举：`/tests/` 成员共 254 条，其中 `d47e-*.test.ts` **命中 0 条**。
- 增补包 `payload/root` 只含 `C/backend/src/services/trade-ledger/planExecutionService.ts` 与
  `C/backend/tests/retire19/rows.json` 两项 C 侧文件，**不含任何 `.test.ts`**（见 `files.txt` 与 `manifest.json`）。
- 47e 的做法是**运行时注入**：隔离内层在开跑前把工具目录下的 `d47e-*.test.ts` 复制进安装根的
  `C/backend/tests/` 再执行（`d47e-isolate.sh` 第 188–190 行）。
- 因此：**E 若要复跑这三项，必须使用本包 `regression/` 内的源码**；仅凭 23 卷 + 增补包无法复现。

## 2. 覆盖 106 单元原始结果的可读脱敏聚合表 + 复算

| 包内路径 | 内容 |
| --- | --- |
| `regression/full-regress.txt` | 47e 全量回归逐单元原始结果（每单元一行：标识 / 测试文件 / 模式 / 补丁 / unit / rc / result / 峰值 / TAP 终值 / 专项回执）。入包版本按运行时通用规则替换宿主标识，结构与数值不变；原件 sha256 与字节数记录在 `REGRESS-106.json` 的 `sourceLog` 字段 |
| `regression/full-regress.log.report.json` | 47e 记录的报告值（106 单元 / 513 tests / 513 pass / 0 fail / 最大峰值 813,666,304） |
| `regression/REGRESS-106.md` | **可读脱敏聚合表**：聚合值对照、47e 三项落点、106 行逐单元明细 |
| `regression/REGRESS-106.json` | 同一数据的机器可核版本（含 `sourceLog` / `sourceReport` 原件摘要） |
| `regression/regress-106-recompute.mjs` | **复算器**：从同目录原始结果重算聚合并逐项断言 |

复算命令（在包根执行）：

```bash
node regression/regress-106-recompute.mjs
```

断言项：`units=106`、`uniqueUnits=106`、`tests=513`、`pass=513`、`fail=0`、`skipped=0`、`todo=0`、
`maxPeakBytes=813666304` 全部等于 47e 记录值；另断言 `duplicateUnits=0`、`notClean=[]`、
无 rc≠0 单元、无 ENOSPC 单元、无「层复核明确为 false」的单元。
按设计**无层声明**的单元共 4 个（`--lifecycle` 与 `--source-check` 模式不载入层），复算器如实计数为 `layersAbsent=4`，不判失败。

## 3. A→D 增补再生确切来源

| 环节 | 确切来源（脚本） | 输入 | 钉死产物 |
| --- | --- | --- | --- |
| 官方 A 重建（未改 `checkDelta`） | 47e 工具 `d47e-official-A.mjs`（隔离内执行官方 `compile.mjs`） | 封版 23 卷 | `pins.rows = 8da8a3eb83fa30bbfedace1efc191a5a95134ef26191eb1806c424ce14f559d9`；`pins.legs = 39702bc6… / d68a2bc5… / c213b3f6…`；`pins.counts = [1963,1921,1921]` |
| A→D 增量验证 | 47e 工具 `d47e-verify-ad.mjs` | 官方 A 重建结果 + 47e 薄增补 | ok=true：N/R 与 A 原 10 项 C 字节不动，C 仅 plan 三项 |
| A→D 反例 6 项 | 47e 工具 `d47e-negatives.mjs` | 别名 / 漏项 / 扩范围 / 混版 / N·R 篡改 / 冒充官方通过 | 6/6 全部拒绝 |
| 47e 薄增补构建 | 47e 工具 `d47e-increment-build.mjs` | 官方 A 基线增量 | `<会话目录>/ui47e/increment/{manifest.json,files.txt,payload/}` |
| **47f 增补包构建（本包交付版）** | 本包 `tools/d47f-increment-build.mjs` + 合同 `tools/d47f-contract.mjs` | `--src-root-inc <47e 薄增补 payload 目录>`、`--src-r-inc <D 的 R 增量目录>` | 19 条目（16 根侧 + 3 装配侧 R）；`manifest.json` = `33c8f332c6772fd2ef582f8c42e68b0fb1cbb3d5b613cc9d6a46d36e73039fad`；`files.txt` = `3db8706a483c5d52a39670966b84ff6614a2cd8921cd85b9da9a203e96b8c740` |
| 增补应用 | 本包 `tools/d47f-increment-apply.mjs` | 已安装根 + 增补包 | 16 项根侧写入；合并后 `root/build.ready` = `ace22aec…`（2,042 / 24,920,157） |

构建器逐项与 `d47f-contract.mjs` 内嵌合同比对字节与摘要，**不写任何摘要进合同**；
输出目录必须不存在或为空（不覆盖）。增补包的两项身份摘要是 47f/47g 全部入口与诊断的硬前置。

## 4. 完整回归环境需要的私有物（E 侧仓外/私有，本包不含）

| 私有物 | 为什么必须 | 相对定位约定 |
| --- | --- | --- |
| 封版 23 卷 `d47/bundle` | 唯一安装来源；不得重封、不得全包解压 | `<工作区根>/d47/bundle` |
| 47f 增补包 `d47/release-tools/increment` | 16 根侧 + 3 装配侧 R 增量 | `<工作区根>/d47/release-tools/increment` |
| 47e 补丁源与补丁产物 `patch/`、`patch-dist/`、`control-dist/` | 47e 回归的 frozen / control / none 三种候选层 | `<会话目录>/ui47e/` |
| 47e 层文件 `layers.json` 与装配根 | 47e 回归的层声明与候选层目录 | 47e 回归运行时由隔离内层合成 |
| 47e 回归配置 `d47e.config.json` | 106 单元的套件清单、模式与补丁类型（内嵌，无外置 sweep-list） | `<会话目录>/ui47e/tools/` |
| 47e 驱动 `d47e-regress.sh` / `d47e-heavy.sh` / `d47e-entry.sh` / `d47e-isolate.sh` / `d47e-tally.mjs` / `d47e-report.mjs` / `d47e-layer-virtual.mjs` | 每单元唯一 unit、TAP 核算、虚拟层摘要重算 | `<会话目录>/ui47e/tools/` |
| 47e 其它 4 项新增用例源码（`d47e-acceptance.test.ts`、`d47e-lifecycle.test.ts`、`d47e-plancontrol-a.test.ts`、`d47e-plancontrol-b.test.ts`） | 106 单元中的第 99–102 项；本包只交「并发控制」三项 | `<会话目录>/ui47e/tools/` |
| 官方 A 驱动 `d47e-official-A.mjs` / `d47e-rebuild.mjs` / `d47e-compile.mjs` | 官方 A 重建与 A→D 验证 | `<会话目录>/ui47e/tools/` |

**按 47e 配置明确不跑/排除的项**（E 若要补齐需另行授权与环境）：
`r6perf.test.ts`、`r6perfSource.test.ts`（裁决⑤排除，正式性能留 E）；
`r6switch.test.ts`、`r6roundCold.test.ts`、`r6roundDrain.test.ts`、`r6roundHot.test.ts`（依赖同类卷，闭包内不可用）；
`r6liveUi.test.ts`（需要浏览器）；`r6switchSource.test.ts`（需要 source 模式与同类卷）。

## 5. 与 47f 的关系

- 47f 的 `export`（69 文件 / 465,822 字节）**未被覆盖**，仍完整保留在 `<会话目录>/ui47f/export`。
- 47g 包 = 47f 已核内容的机械沿用 + 本文件所述新增/替换件；逐文件摘要见 `DIGESTS.md` 与 `SHA256SUMS.txt`。
- 47g **未重跑** 47e 的 106 单元全量回归、官方 A→D、冲突/后代、三并发；本包只交付其原始结果与复算器。

## 6. v3 公开投影

regression/full-regress.log 在公开投影中改名为 regression/full-regress.txt（Git 对 *.log 忽略），
复算器 regression/regress-106-recompute.mjs 同步改为读取 .txt；full-regress.log.report.json 名称不变。
真实根前缀已替换为固定 <WORK>/d47/（命中 6 处），数值与结构不变；
原始 sha256 与字节数保留在 REGRESS-106.json 的 sourceLog 与 evidence/projection-v3.json。
