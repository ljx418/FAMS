# 47e 全量回归 106 单元 · 原始结果可读聚合表

原始逐单元结果的原件 sha256 = 06d834ce9fed90d78be3c50966e151a26a999ac4fe7b53b031e3baa46e5f240d（133818 字节）；入包版本按运行时通用规则替换宿主标识 6 处，结构与数值不变。
本表由 47e 的逐单元汇总原始结果机械生成；原始逐单元结果见同目录 full-regress.txt，
机器可核版本见 REGRESS-106.json，复算器见 regress-106-recompute.mjs。
所有单元均为独立唯一 systemd unit；隔离声明、候选层挂载与补丁应用/核验次数均取自各单元自身的 TAP 与专项回执。

## 1. 聚合值（复算口径）

| 项 | 复算值 | 47e 记录值 | 一致 |
| --- | --- | --- | --- |
| 单元数 | 106 | 106 | 是 |
| 唯一单元数 | 106 | 106 | 是 |
| tests | 513 | 513 | 是 |
| pass | 513 | 513 | 是 |
| fail | 0 | 0 | 是 |
| skipped | 0 | 0 | 是 |
| todo | 0 | 0 | 是 |
| 最大峰值字节 | 813666304 | 813666304 | 是 |

附加复算项（47e 报告未直接给出）：rc 非零的单元数 = 0；ENOSPC 单元数 = 0；
层复核明确未 ok 的单元数 = 0；无层声明的单元数 = 4（--lifecycle 与 --source-check 模式按设计不载入层，属预期）。

## 2. 47e 新增三项并发控制回归用例在 106 单元中的落点

| 序号 | 单元标识 | 测试文件 | 补丁 | rc | result | tests/pass/fail | 峰值字节 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 103 | x5-d47c-formal-103 | d47e-formal-dual.test.ts | frozen | 0 | success | 1/1/0 | 399654912 |
| 104 | x5-d47e-formal-n-104 | d47e-formal-dual.test.ts | frozen | 0 | success | 1/1/0 | 402731008 |
| 105 | x5-d47e-queue-105 | d47e-queue.test.ts | frozen | 0 | success | 9/9/0 | 190275584 |
| 106 | x5-d47e-control-106 | d47e-queue-control.test.ts | control | 0 | success | 1/1/0 | 173563904 |

三项用例源码随本目录一并交付：d47e-queue.test.ts、d47e-queue-control.test.ts、d47e-formal-dual.test.ts。
它们不在 23 卷封版内，也不在增补包内：47e 的隔离内层在开跑前把工具目录下的 d47e-*.test.ts 复制进安装根的 C/backend/tests/ 后再执行。

## 3. 逐单元明细（106 行）

| # | 单元标识 | 测试文件 | 模式 | 补丁 | rc | result | tests | pass | fail | skip | todo | 隔离 | 候选层 | 补丁应用/核验 | 层 ok | 峰值字节 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | x5-fin-001 | m3r0-position-plan.test.ts | --candidate | frozen | 0 | success | 5 | 5 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 78942208 |
| 2 | x5-fin-002 | m3r0-position.test.ts | --candidate | frozen | 0 | success | 7 | 7 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 76972032 |
| 3 | x5-fin-003 | m3r0-recovery.test.ts | --candidate --decision | frozen | 0 | success | 3 | 3 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 217337856 |
| 4 | x5-fin-004 | m3r0-volatility.test.ts | --candidate | frozen | 0 | success | 9 | 9 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 85209088 |
| 5 | x5-fin-005 | r2a-lifecycle.test.ts | --candidate | frozen | 0 | success | 20 | 20 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 157229056 |
| 6 | x5-fin-006 | r2baseline.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 205041664 |
| 7 | x5-fin-007 | r2budget.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 75309056 |
| 8 | x5-fin-008 | r2health.test.ts | --candidate | frozen | 0 | success | 8 | 8 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 108797952 |
| 9 | x5-fin-009 | r2operation-race.test.ts | --candidate | frozen | 0 | success | 6 | 6 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 122368000 |
| 10 | x5-fin-010 | r2operation.test.ts | --candidate | frozen | 0 | success | 9 | 9 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 88580096 |
| 11 | x5-fin-011 | r2review.test.ts | --candidate | frozen | 0 | success | 11 | 11 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 110592000 |
| 12 | x5-fin-012 | r2route.test.ts | --candidate | frozen | 0 | success | 16 | 16 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 173248512 |
| 13 | x5-fin-013 | r2server.test.ts | --candidate | frozen | 0 | success | 2 | 2 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 563441664 |
| 14 | x5-fin-014 | r3auth-mcp.test.ts | --candidate | frozen | 0 | success | 4 | 4 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 160301056 |
| 15 | x5-fin-015 | r3auth.test.ts | --candidate | frozen | 0 | success | 7 | 7 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 256241664 |
| 16 | x5-fin-016 | r3dal.test.ts | --candidate | frozen | 0 | success | 10 | 10 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 178515968 |
| 17 | x5-fin-017 | r3facts.test.ts | --candidate | frozen | 0 | success | 6 | 6 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 101953536 |
| 18 | x5-fin-018 | r3intake.test.ts | --candidate | frozen | 0 | success | 8 | 8 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 201224192 |
| 19 | x5-fin-019 | r3ops-continuity.test.ts | --candidate | frozen | 0 | success | 5 | 5 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 112459776 |
| 20 | x5-fin-020 | r3ops-ledger.test.ts | --candidate | frozen | 0 | success | 6 | 6 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 201883648 |
| 21 | x5-fin-021 | r3perf.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 277798912 |
| 22 | x5-fin-022 | r3positionScope.test.ts | --candidate | frozen | 0 | success | 6 | 6 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 119844864 |
| 23 | x5-fin-023 | r3read.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 253296640 |
| 24 | x5-fin-024 | r3researchHistory.test.ts | --candidate | frozen | 0 | success | 8 | 8 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 92762112 |
| 25 | x5-fin-025 | r3researchSealed.test.ts | --candidate | frozen | 0 | success | 6 | 6 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 86716416 |
| 26 | x5-fin-026 | r3scope.test.ts | --candidate | frozen | 0 | success | 2 | 2 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 95408128 |
| 27 | x5-fin-027 | r4binding.test.ts | --candidate | frozen | 0 | success | 5 | 5 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 149688320 |
| 28 | x5-fin-028 | r4d-web.test.ts | --candidate | frozen | 0 | success | 4 | 4 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 396451840 |
| 29 | x5-fin-029 | r4entry.test.ts | --candidate | frozen | 0 | success | 2 | 2 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 498995200 |
| 30 | x5-fin-030 | r4historyDiff.test.ts | --candidate | frozen | 0 | success | 7 | 7 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 82939904 |
| 31 | x5-fin-031 | r4mcp.test.ts | --candidate | frozen | 0 | success | 6 | 6 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 432775168 |
| 32 | x5-fin-032 | r4positionRead.test.ts | --candidate | frozen | 0 | success | 6 | 6 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 180940800 |
| 33 | x5-fin-033 | r4positionStage.test.ts | --candidate | frozen | 0 | success | 18 | 18 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 113782784 |
| 34 | x5-fin-034 | r4vol-baseline.test.ts | --candidate | frozen | 0 | success | 8 | 8 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 89886720 |
| 35 | x5-fin-035 | r4vol-continuity.test.ts | --candidate | frozen | 0 | success | 8 | 8 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 63201280 |
| 36 | x5-fin-036 | r5aCatalog.test.ts | --candidate | frozen | 0 | success | 6 | 6 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 93118464 |
| 37 | x5-fin-037 | r5aIdentity.test.ts | --candidate | frozen | 0 | success | 4 | 4 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 110350336 |
| 38 | x5-fin-038 | r5b.test.ts | --candidate | frozen | 0 | success | 9 | 9 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 215752704 |
| 39 | x5-fin-039 | r5cArchive.test.ts | --candidate | frozen | 0 | success | 6 | 6 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 195952640 |
| 40 | x5-fin-040 | r5cRecovery.test.ts | --candidate | frozen | 0 | success | 4 | 4 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 192798720 |
| 41 | x5-fin-041 | r5dAdapters.test.ts | --candidate | frozen | 0 | success | 4 | 4 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 102436864 |
| 42 | x5-fin-042 | r5dAuthority.test.ts | --candidate | frozen | 0 | success | 17 | 17 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 112492544 |
| 43 | x5-fin-043 | r5dCache.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 176115712 |
| 44 | x5-fin-044 | r5dModels.test.ts | --candidate | frozen | 0 | success | 30 | 30 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 102625280 |
| 45 | x5-fin-045 | r5integration.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 212062208 |
| 46 | x5-fin-046 | r5web.test.ts | --candidate | frozen | 0 | success | 6 | 6 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 427896832 |
| 47 | x5-rollback-047 | r6rollbackBoot.test.ts | --candidate --rollback | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 360534016 |
| 48 | x5-rollback-048 | r6rollbackH.test.ts | --candidate --rollback | frozen | 0 | success | 6 | 6 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 303173632 |
| 49 | x5-rollback-049 | r6rollbackW.test.ts | --candidate --rollback | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 235732992 |
| 50 | x5-rollback-050 | r6rollbackAccount.test.ts | --candidate --rollback | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 188026880 |
| 51 | x5-rollback-051 | r6rollbackLedger.test.ts | --candidate --rollback | frozen | 0 | success | 9 | 9 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 107614208 |
| 52 | x5-rollback-052 | r6rollbackAnchor.test.ts | --candidate --rollback | frozen | 0 | success | 6 | 6 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 267259904 |
| 53 | x5-rollback-053 | r6rollbackAnchorNegative.test.ts | --candidate --rollback | frozen | 0 | success | 9 | 9 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 262098944 |
| 54 | x5-rollback-054 | r6rollbackMcp.test.ts | --candidate --rollback | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 189435904 |
| 55 | x5-rollback-055 | r6rollbackCapture.test.ts | --candidate --rollback | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 167202816 |
| 56 | x5-rollback-056 | r6taskRollback.test.ts | --candidate --rollback | frozen | 0 | success | 6 | 6 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 175128576 |
| 57 | x5-r6a-057 | r6journeyPosition.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 322420736 |
| 58 | x5-r6a-058 | r6journeyPositionObserved.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 300883968 |
| 59 | x5-r6a-059 | r6journeyVol.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 202358784 |
| 60 | x5-r6a-060 | r6journeyResearch.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 401805312 |
| 61 | x5-r6a-061 | r6stageBinding.test.ts | --candidate | frozen | 0 | success | 4 | 4 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 122425344 |
| 62 | x5-r6a-062 | r6stageKernel.test.ts | --candidate | frozen | 0 | success | 7 | 7 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 183848960 |
| 63 | x5-r6a-063 | r6weekOpening.test.ts | --candidate | frozen | 0 | success | 16 | 16 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 213975040 |
| 64 | x5-r6a-064 | r6reanchor.test.ts | --candidate | frozen | 0 | success | 15 | 15 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 216952832 |
| 65 | x5-r6a-065 | r6vol.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 256311296 |
| 66 | x5-r6a-066 | r6boundary.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 76587008 |
| 67 | x5-r6b-067 | r6position.test.ts | --candidate | frozen | 0 | success | 3 | 3 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 176414720 |
| 68 | x5-r6b-068 | r6positionActions.test.ts | --candidate | frozen | 0 | success | 5 | 5 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 242802688 |
| 69 | x5-r6b-069 | r6positionConsumer.test.ts | --candidate | frozen | 0 | success | 2 | 2 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 264589312 |
| 70 | x5-r6b-070 | r6positionProof.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 261775360 |
| 71 | x5-r6b-071 | r6positionRetry.test.ts | --candidate | frozen | 0 | success | 21 | 21 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 225382400 |
| 72 | x5-r6b-072 | r6positionWrite.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 141197312 |
| 73 | x5-r6b-073 | r6researchBuild.test.ts | --candidate | frozen | 0 | success | 8 | 8 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 279011328 |
| 74 | x5-r6b-074 | r6researchCompatibility.test.ts | --candidate | frozen | 0 | success | 8 | 8 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 318787584 |
| 75 | x5-r6b-075 | r6researchPreheat.test.ts | --candidate | frozen | 0 | success | 2 | 2 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 148684800 |
| 76 | x5-r6b-076 | r6contracts.test.ts | --candidate | frozen | 0 | success | 2 | 2 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 110239744 |
| 77 | x5-r6b-077 | r6contractsRoutes.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 149831680 |
| 78 | x5-r6b-078 | r6registration.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 242286592 |
| 79 | x5-r6b-079 | r6isolatedLock.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 151203840 |
| 80 | x5-r6b-080 | r6isolatedPhase.test.mjs | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 152895488 |
| 81 | x5-r6b-081 | r6isolatedReceipt.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 254640128 |
| 82 | x5-r6b-082 | r6isolatedRollback.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 151404544 |
| 83 | x5-r6b-083 | r6isolatedUnknown.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 149200896 |
| 84 | x5-r6b-084 | r6task.test.ts | --candidate | frozen | 0 | success | 5 | 5 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 154230784 |
| 85 | x5-r6b-085 | r6taskLegacy.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 157462528 |
| 86 | x5-r6b-086 | r6ppCompatibility.test.ts | --candidate | frozen | 0 | success | 3 | 3 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 160731136 |
| 87 | x5-r6b-087 | r6planContinuity.test.ts | --candidate | frozen | 0 | success | 8 | 8 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 182243328 |
| 88 | x5-r6b-088 | r6quote.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 212119552 |
| 89 | x5-r6c-089 | r6ui-api.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 346570752 |
| 90 | x5-r6c-source-090 | r6perfHistory.test.ts | --source-check | src-only | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 0 | 1/1 |  | 216268800 |
| 91 | x5-r6c-source-091 | r6perfHistoryCost.test.ts | --source-check | src-only | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 0 | 1/1 |  | 252465152 |
| 92 | x5-r6c-source-092 | r6perfPositions.test.ts | --source-check | src-only | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 0 | 1/1 |  | 222085120 |
| 93 | x5-switch-093 | r6journeySwitchCold.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 424689664 |
| 94 | x5-switch-094 | r6journeySwitchHot.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 400334848 |
| 95 | x5-switch-095 | r6journeySwitchPort.test.ts | --candidate --rollback | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 392388608 |
| 96 | x5-switch-096 | r6journeySwitchAck.test.ts | --candidate --rollback | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 411361280 |
| 97 | x5-switch-097 | r6journeySwitchInterrupt.test.ts | --candidate --rollback | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 439951360 |
| 98 | x5-switch-098 | r6journeySwitchDrain.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 813666304 |
| 99 | x5-d47c-099 | d47e-acceptance.test.ts | --candidate --rollback | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 405553152 |
| 100 | x5-lifecycle-100 | d47e-lifecycle.test.ts | --lifecycle | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 0 | 2/1 |  | 60620800 |
| 101 | x5-diag-101 | d47e-plancontrol-a.test.ts | --candidate | none | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 0/0 | true | 184627200 |
| 102 | x5-diag-102 | d47e-plancontrol-b.test.ts | --candidate | none | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 0/0 | true | 182079488 |
| 103 | x5-d47c-formal-103 | d47e-formal-dual.test.ts | --candidate --rollback | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 399654912 |
| 104 | x5-d47e-formal-n-104 | d47e-formal-dual.test.ts | --candidate | frozen | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 402731008 |
| 105 | x5-d47e-queue-105 | d47e-queue.test.ts | --candidate | frozen | 0 | success | 9 | 9 | 0 | 0 | 0 | 1 | 1 | 2/2 | true | 190275584 |
| 106 | x5-d47e-control-106 | d47e-queue-control.test.ts | --candidate | control | 0 | success | 1 | 1 | 0 | 0 | 0 | 1 | 1 | 1/1 | true | 173563904 |
