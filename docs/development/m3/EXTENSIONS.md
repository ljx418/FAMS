# M3-R1 第三稿｜扩展开发与历史兼容指南

[本轮 340 变化](#delta340) · [原 242 规模与架构复核](#scale242)。下文 X1–X5 是最初设计，实际路径、交付与缺口见复核表。

- **候选实际路径**见 [R4](R4.md)：`src/workflow/registry.ts` 登记，`src/services/review/historicalReviewDiff.ts` 比较，`scripts/workflow-client.ts` 为业务 CLI。下列路径保留为原设计对照。
2026-12-17 · 目标第七项，**设计待审，未进入 R2**。下文“现状”只表示工作树源码可见，不证明安装或授权。新增文件、接口、拒绝码和推演结果均为候选。状态以[检查点](../../FAMS_PLATFORM_COORDINATION_CHECKPOINT.md)为准（本次读取 12/17 11:06:51 CST 条目），不把任务或负责人登记当作接单。本文不改变[产品口径](../../FAMS_INVESTMENT_PLATFORM_PRD.md)、[研究结论](RESEARCH.md)或[阶段门](ROLLOUT.md)。

<a id="delta340"></a>
## 350 · 从 242 到候选 340 的架构变更

**比较的是两个封存的源码包，不是生产前像。** 242 未上线。对照[242 源码](r6/e48/release/README.md#source242)与[本轮三件](r6/e48/release/README.md#delivery345)，在内存里按 tar 成员路径和内容 SHA-256 逐件核回两个清单（627、628 件），再对同名源码逐行比较。605 件不变、22 件修改、1 件新增、0 件删除。程序安装用三段路径账，不把编译产物数量算成新增功能。

| 同一口径 | 242 | 340 | 净增 |
|---|---:|---:|---:|
| 后端源码件数 / 物理行 | 435 / 170,848 | 435 / 171,215 | 0 / 367 |
| 前端源码件数 / 物理行 | 166 / 73,552 | 167 / 73,842 | 1 / 290 |
| 合计 / 非空行 | 244,400 / 231,670 | 245,057 / 232,297 | 657 / 627 |

行数沿用[下表](#scale242)的 TS、TSX、CSS 口径。另有一个维护脚本只更新了两项绑定；逐文件完整安装差异见 NCR 包的 `changes.json`。以下 B、F 分别指候选的 `backend/src/`、`frontend/src/`，不是主目录。以职责列齐全部 23 个变更路径：

| 落点 | 改动的文件（相同前缀合并） | 改了什么，保持什么 |
|---|---|---|
| B · 账本查询与历史（9） | `db/detailReads.ts`、`routes/{dailyReview,operation,portfolioBacktest,taskRecovery}.ts`、`services/operation/operationService.ts`、`services/review/{dailyReviewService,alipayResearchWorkflowService}.ts`、`startupRecovery.ts` | 先限定用户、记录或当前页再计数，复用语句而非结果或权限；读取受原维护状态约束。未建表的原路径与真正损坏分开。重锚恢复只取所需凭据，不裁剪历史记录。 |
| B · 支付宝与行情（3） | `routes/position.ts`、`services/review/alipayTransitionAnalysis.ts`、`services/market-data/marketDataFreshnessService.ts` | 区分准备、声明、处理和丢响应查询；按范围与原号定位，不能用“最新一条”补办。空持仓不扩成全市场。保留风险冻结及不得签发新资格。 |
| B · 启动与备份（1） | `services/runtime/sqliteBackupService.ts` | 分组校验备份；同一文件有限并发、按顺序计摘要，完整读取并重新核身份。退出等待启动中的任务结束。 |
| F · 渠道与页面加载（5） | `App.tsx`、`components/investment-workflow/SbAccountWorkspace.{tsx,css}`、`components/layout/AppLayout.tsx`、`config/api.ts` | 并行装载必要代码，按渠道刷新状态和导航。体验地址用本源 API，绝不因未配置而回落到原服务。 |
| F · 复盘与任务（4） | `components/review/{TransitionAction,DailyReviewDecisionPanel}.tsx`、`pages/{DailyReviews,Operations}.tsx` | 新增过渡复盘组件，待定请求只查原件；区分有依据零操作、待重锚、已处理、失败与历史详情。 |
| 维护脚本（1） | `scripts/fams-task-recovery-lifecycle.mjs` | 更新编译文件身份，不增加新的策略执行器。 |

**另外区分三层。** 发布维护件 [343](r6/e48/controller/README.md#probe343) 识别各版前端清单；[双索引](r6/e48/controller/README.md#ddl314)是受控安装时单列的数据库变更，不是产品启动时自动迁移；体验横幅、合成行情和隔离账本只供验页，绝不装到生产。前述件数不计这些外部交接材料。

**收益和遗留。** [页面及旧端续办](r6/e48/navigation/README.md#bundle341)、[导航](r6/e48/navigation/README.md#paired340)、[同版八场](r6/e48/controller/README.md#cases349)已验证读取、恢复与隔离边界。新增策略仍须独立核资格、历史合同与当前用途；本轮没有重跑研究、扩展交易权限或消除[源码交接缺口](#source-gap242)。下一次改动从 340 私有源码和已核依赖接续，不能把本分支直接视为已安装产品。

**356 · 展示边界。** [从研究回测入口核对](r6/e48/navigation/README.md#host356)：复盘证据不是可展示的完整长期研究，指定入场日的 GET 不是单纯读取。只读封存、按起点重算、真实账户绩效分别核验；样例网关限制与临时挂载不属于 N/C/R，未改产品拓扑。

<a id="scale185"></a>
<a id="scale242"></a>
## 候选 242 实测：规模、复用和缺口

2026-12-30。**原双工作流的可靠性已有改善，通用扩展只完成了部分，暂不能据此声称维护总成本下降。** [R1 八域](README.md)是设计边界，并非磁盘目录。以下按每个文件的主要归属计一次，不把跨域调用再算一份代码。版本、依赖和生产签收以 [R6](R6.md#r6-original) 为准。

**相对 185。** [242 的独立装配](r6/e48/release/bplus/README.md#assembly242)与原始 185 源包逐件核对，后端不变，前端改 2 件增 1 件。净增 186 非空行：历史复盘页 +49、过渡复盘组件 +136、[账户选择](r6/e48/navigation/README.md#position242) +1。下表和引入关系均按新源包复算；本机全量盘点、补丁史与性能样本按各自快照标注。

### 产品源码

[候选 242 源包](r6/e48/release/README.md#source242)核压缩包、tar、清单、627 件内容，13,857,030 B。下表统计 `backend/src`、`frontend/src` 的 TS、TSX 和 CSS，含注释；行末换行不另计空行。**合计 601 件、244,400 物理行、231,670 非空行**（后端 435 / 161,822，前端 166 / 69,848）。对照采用 [R2 的 N](R2.md) 后端和 [R4 改动前保留的 R3](r4/prepare.sh) 前端源，不拿 Git 根目录替代原版或推定为线上字节。

| 模块 | 件 | 物理行 | 非空行 | 可比非空行变化 |
|---|---:|---:|---:|---:|
| 行情、估值、分析、筛选与 RRG | 51 | 37,926 | 36,001 | +329 |
| 工作流、复盘、规划与注册 | 72 | 34,251 | 32,710 | +4,432 |
| 回测、研究服务、红利与发布 | 86 | 29,997 | 28,406 | +399 |
| 账户、持仓、分仓、采集与流水 | 54 | 20,934 | 19,836 | +897 |
| HTTP 路由 | 51 | 12,070 | 11,388 | +577 |
| 任务、运行、告警和完整性 | 21 | 9,838 | 9,192 | +886 |
| MCP 与工具服务 | 18 | 6,596 | 6,247 | +299 |
| 策略、政策、资格与版本 | 23 | 6,355 | 6,020 | +550 |
| 聊天、外部解释与 LLM | 11 | 4,176 | 3,970 | +14 |
| 启动、恢复、工具、类型等 | 13 | 3,194 | 2,955 | +301 |
| 数据访问与数据库适配 | 8 | 1,494 | 1,396 | +268 |
| 单独随包的研究源码 | 27 | 4,017 | 3,701 | 范围改变 |
| 前端页面 | 24 | 29,105 | 27,751 | +896 |
| 前端组件 | 94 | 25,123 | 23,751 | +812 |
| 前端服务 | 15 | 8,463 | 8,013 | 0 |
| 研究读器与 QQQ 集成 | 15 | 5,680 | 5,652 | +203 |
| 导航、入口、样式、配置等 | 18 | 5,181 | 4,681 | +1,353 |

- **可比变化。** 两侧都扣除 `backend/src/research` 后，从 515 件 / 215,753 行变为 574 件 / 227,969 行（+12,216，+5.66%）。原 515 个路径仍在，418 件内容摘要相同，97 件改变，新增 59 件。净增量的 36.3% 在工作流组，现有投资流程 13,853 行、复盘 11,831、配置规划 6,311、注册决策路由 715。不能把合并目录当成低耦合。
- **研究从发版范围分离。** N 的该目录有 461 件 TS / 164,304 行，C 只随包 27 件 / 3,701 行。差额不是业务代码精简量，也不是历史成果已全部迁移或丢失的证据。离线研究源码、[保留依赖](r6/research.sha256)、结果库与部署包各有生命周期。历史可用性应以相同标识和版本读回判定。 [部署路径核对](r6/e48/release/README.md#removed185)：移出 978 项全是声明和映射，原研究 350 个 JS 路径保留，25 个内容有变化。
- **其余 26 件。** 9 件运维脚本 3,502 非空行；1 件 Prisma 模式 2,315 行；4 件公开 HTML 16,090 行（其中流程图 14,512 行）；12 件配置、包描述和锁文件 9,007 行。627 件总计 276,212 物理行、262,584 非空行，不能全作产品逻辑。未累计 npm 依赖、dist、库、图像、补丁或 N/R 副本。
- **归类复查。** 后端服务按目录：行情组 `market-data/technical/valuation/analysis/price/relative-rotation/screener`；工作流 `investment-workflow/review/allocation` 加 `src/workflow`；回测组 `research/formal-release/portfolio-backtest/backtest/dividend-low-vol`；账户 `asset/transaction/portfolio/position/trade-ledger/volatility-sleeve/capture` 加 `platform/account-context`；策略 `strategy/investment-policy` 加 `platform/strategy-*`；运行组 `operation/alert/integrity/runtime`；解释组 `llm/external-brain/chat`。MCP 合并两处同名目录。前端按第一层目录，研究组包括 `research` 和 `qqq-*`。混合文件只归一个模块。

<details>
<summary>目录明细：后端各服务、前端与共享入口（点击展开）</summary>

仍为上表源包口径。后端与前端分别从各自的 `src/` 起，`.` 只计直接文件。后端 `services` 单列直接文件，子目录各自汇总。新增、改动按路径和完整文件字节比较，不按提交笔数。研究源码的随包范围不等，不计算该项增减。

| 侧 / 相对目录 | 件 | 非空行 | 净增行 | 新文件 | 改文件 |
|---|---:|---:|---:|---:|---:|
| 后端 `services/investment-workflow` | 21 | 13,853 | +138 | 0 | 7 |
| 后端 `platform` | 50 | 12,165 | +1,037 | 9 | 15 |
| 后端 `services/review` | 27 | 11,831 | +3,765 | 11 | 12 |
| 后端 `routes` | 51 | 11,388 | +577 | 0 | 12 |
| 后端 `services/portfolio-backtest` | 24 | 11,049 | +389 | 5 | 1 |
| 后端 `services/relative-rotation` | 12 | 8,139 | 0 | 0 | 0 |
| 后端 `services/screener` | 1 | 7,545 | 0 | 0 | 0 |
| 后端 `services/analysis` | 9 | 6,869 | +296 | 2 | 1 |
| 后端 `services/allocation` | 21 | 6,311 | +244 | 3 | 7 |
| 后端 `services/market-data` | 15 | 5,792 | +23 | 0 | 2 |
| 后端 `services/backtest` | 21 | 5,712 | 0 | 0 | 0 |
| 后端 `services/operation` | 9 | 5,670 | +337 | 5 | 2 |
| 后端 `services/dividend-low-vol` | 15 | 4,978 | +10 | 0 | 1 |
| 后端 `mcp` | 13 | 4,871 | +226 | 3 | 5 |
| 后端 `services/formal-release` | 18 | 4,501 | 0 | 0 | 0 |
| 后端 `services/strategy` | 8 | 4,094 | +30 | 0 | 1 |
| 后端 `services/technical` | 10 | 3,837 | +6 | 0 | 1 |
| 后端 `research` | 27 | 3,701 | 不比 | 不比 | 不比 |
| 后端 `services/chat` | 4 | 2,823 | +14 | 0 | 1 |
| 后端 `services/position` | 2 | 2,443 | +35 | 0 | 2 |
| 后端 `services/valuation` | 3 | 2,342 | +4 | 0 | 1 |
| 后端 `services/research` | 8 | 2,166 | 0 | 0 | 0 |
| 后端 `services/capture` | 6 | 1,692 | +206 | 1 | 1 |
| 后端 `utils` | 5 | 1,676 | 0 | 0 | 0 |
| 后端 `services/runtime` | 7 | 1,505 | +549 | 3 | 1 |
| 后端 `services/price` | 1 | 1,477 | 0 | 0 | 0 |
| 后端 `db` | 8 | 1,396 | +268 | 1 | 6 |
| 后端 `services/mcp` | 5 | 1,376 | +73 | 0 | 2 |
| 后端 `services/integrity` | 4 | 1,313 | 0 | 0 | 0 |
| 后端 `services/asset` | 3 | 1,239 | 0 | 0 | 1 |
| 后端 `services/transaction` | 1 | 1,070 | 0 | 0 | 0 |
| 后端 `services/volatility-sleeve` | 2 | 986 | 0 | 0 | 0 |
| 后端 `services/trade-ledger` | 2 | 864 | +133 | 0 | 2 |
| 后端 `.` | 3 | 770 | +193 | 1 | 2 |
| 后端 `workflow` | 3 | 715 | +285 | 2 | 1 |
| 后端 `services/alert` | 1 | 704 | 0 | 0 | 0 |
| 后端 `services/investment-policy` | 2 | 655 | +6 | 0 | 1 |
| 后端 `services/portfolio` | 1 | 648 | 0 | 0 | 0 |
| 后端 `services/external-brain` | 5 | 639 | 0 | 0 | 0 |
| 后端 `services/llm` | 2 | 508 | 0 | 0 | 0 |
| 后端 `config` | 1 | 229 | +108 | 0 | 1 |
| 后端 `agents` | 1 | 192 | 0 | 0 | 0 |
| 后端 `middleware` | 1 | 53 | 0 | 0 | 0 |
| 后端 `workers` | 1 | 21 | 0 | 0 | 0 |
| 后端 `types` | 1 | 14 | 0 | 0 | 0 |
| 前端 `pages` | 24 | 27,751 | +896 | 0 | 2 |
| 前端 `components` | 94 | 23,751 | +812 | 6 | 2 |
| 前端 `services` | 15 | 8,013 | 0 | 0 | 0 |
| 前端 `qqq-app-integration` | 7 | 5,314 | 0 | 0 | 2 |
| 前端 `.` | 5 | 1,537 | 0 | 0 | 0 |
| 前端 `lib` | 3 | 1,353 | +1,353 | 3 | 0 |
| 前端 `navigation` | 3 | 701 | 0 | 0 | 0 |
| 前端 `content` | 2 | 365 | 0 | 0 | 0 |
| 前端 `utils` | 2 | 315 | 0 | 0 | 0 |
| 前端 `types` | 1 | 272 | 0 | 0 | 0 |
| 前端 `research` | 4 | 203 | +203 | 4 | 0 |
| 前端 `styles` | 1 | 137 | 0 | 0 | 0 |
| 前端 `qqq-research` | 2 | 72 | 0 | 0 | 1 |
| 前端 `qqq-six-chart` | 2 | 63 | 0 | 0 | 1 |
| 前端 `config` | 1 | 1 | 0 | 0 | 0 |

</details>

### 开发与交付的额外成本

另按 Git `03c5f0bc` 树中 TS/TSX/JS/MJS/CJS/MTS、CSS、Shell/PowerShell/CMD/BAT 和 Python 文件计数，不含补丁内嵌代码、生成结果、Markdown、JSON 或暂存的用户改动。这些数字**不与上表合计**。不把脚本当成独立测试数，也不代表所有历史测试资产。

| 位置 | 件 | 非空行 |
|---|---:|---:|
| docs/development/m3（含下两行） | 607 | 86,031 |
| 其中 r6 | 584 | 83,447 |
| 其中 r6/e48 | 434 | 68,718 |
| backend/scripts | 275 | 40,089 |
| 顶层 scripts | 23 | 5,009 |
| packages/fams-v2-px-extension（含测试与构建） | 51 | 7,395 |
| server.py | 1 | 1,018 |

与下节 `3950e1c7` 相比，36 件交付工具变动，净增 544 非空行，其中发布工具增 396。该差额不计入 242 的产品增量。

E48 发布 25,885、回归 16,894、控制器 11,698、导航 8,974、性能 3,483、业务/宿主/集成 1,784 行。其中按 `.test.*`、`.spec.*` 或 `_test.py` 文件名统计，107 件 / 23,212 行（33.8%），不含名字不符合该规则的验收驱动。其余 45,506 行仍包括装配、故障注入、核验和证据读取，不是纯部署代码。**交付成本偏高**：保留本次证据，但日常模块改动只做受影响用例与相邻合同；重型切换、回退及完整同版验收用于候选发布，不随每次研究迭代重跑。

### 仓库与候选不是同一个统计范围

Git 对照固定在 `3950e1c7` 和当时的暂存快照（原有 1,761 项差异，原始差异摘要 `51bf526da8ec`）。只按 Git 对象计，不含未跟踪文件、工作区未暂存文本或运行时依赖。按上节代码扩展名计，含测试和工具。后一列是快照全量，既不是增量，也不是本轮产出。

| 路径 | Git 已提交 件 / 非空行 | 暂存快照 件 / 非空行 |
|---|---:|---:|
| backend/src | 188 / 88,499 | 736 / 290,403 |
| backend/scripts | 275 / 40,089 | 1,221 / 250,155 |
| frontend/src | 80 / 38,310 | 139 / 64,029 |
| frontend/scripts | 10 / 1,555 | 20 / 3,433 |
| docs/development/m3 | 607 / 85,487 | 607 / 85,487 |
| 其余 docs | 19 / 2,080 | 19 / 2,080 |
| packages | 51 / 7,395 | 51 / 7,395 |
| scripts | 23 / 5,009 | 23 / 4,928 |
| 其余位置 | 4 / 1,145 | 6 / 1,309 |
| 总计 | 1,257 / 269,569 | 2,822 / 709,219 |

**候选直接取件核对。** 本表单独用 84196680 与 06:23 的暂存区逐路径比对 242 的 627 件封存源码 Git blob 内容，包括表外的配置和公开页，不解码改写换行。不同不等于丢失，候选由独立交付物装配，不可直接以 Git 主目录构建结果替代。

| 候选路径 | 已提交 相同 / 异文 / 缺路径 | 暂存快照 相同 / 异文 / 缺路径 |
|---|---:|---:|
| backend/src | 114 / 74 / 247 | 217 / 85 / 133 |
| frontend/src | 57 / 22 / 87 | 132 / 6 / 28 |
| scripts | 0 / 0 / 9 | 0 / 0 / 9 |
| 其余 | 6 / 4 / 7 | 16 / 0 / 1 |
| 总计 | 177 / 100 / 350 | 365 / 91 / 171 |

<a id="source-gap242"></a>
<details>
<summary>按产品模块核对 242 源码交接风险（601 件，不含脚本、配置及公开页等另列的 26 件）</summary>

12 月 30 日 07:30，再核 `e13b972f` 与原暂存快照。只读封存清单与 Git 对象，核对应路径的完整内容 SHA-256；627 件分类与上表一致。未计入补丁应用、仓外底料或其他路径中可能存在的副本。**下表是原文件可直接取用程度，不是功能完成率、丢失率或变更行数。** 不代表任一版本已获准公开。

| 模块 | 总件 | 提交：相同 / 异文 / 缺路径 | 暂存：相同 / 异文 / 缺路径 |
|---|---:|---:|---:|
| 后端 · 行情、估值、分析、筛选与 RRG | 51 | 24 / 11 / 16 | 35 / 5 / 11 |
| 后端 · 工作流、复盘、规划与注册 | 72 | 2 / 16 / 54 | 19 / 26 / 27 |
| 后端 · 回测、研究服务、红利与发布 | 86 | 46 / 5 / 35 | 56 / 3 / 27 |
| 后端 · 账户、持仓、分仓、采集与流水 | 54 | 6 / 7 / 41 | 24 / 20 / 10 |
| 后端 · HTTP 路由 | 51 | 16 / 10 / 25 | 21 / 11 / 19 |
| 后端 · 任务、运行、告警和完整性 | 21 | 0 / 4 / 17 | 5 / 3 / 13 |
| 后端 · MCP 与工具服务 | 18 | 5 / 9 / 4 | 7 / 7 / 4 |
| 后端 · 策略、政策、资格与版本 | 23 | 1 / 3 / 19 | 6 / 4 / 13 |
| 后端 · 聊天、外部解释与 LLM | 11 | 10 / 1 / 0 | 10 / 1 / 0 |
| 后端 · 启动、恢复、工具、类型等 | 13 | 4 / 5 / 4 | 7 / 2 / 4 |
| 后端 · 数据访问与数据库适配 | 8 | 0 / 3 / 5 | 0 / 3 / 5 |
| 后端 · 单独随包的研究源码 | 27 | 0 / 0 / 27 | 27 / 0 / 0 |
| 前端 · 页面 | 24 | 4 / 11 / 9 | 21 / 2 / 1 |
| 前端 · 组件 | 94 | 44 / 8 / 42 | 83 / 2 / 9 |
| 前端 · 服务 | 15 | 4 / 1 / 10 | 12 / 0 / 3 |
| 前端 · 研究读器与 QQQ 集成 | 15 | 0 / 0 / 15 | 4 / 2 / 9 |
| 前端 · 导航、入口、样式、配置等 | 18 | 5 / 2 / 11 | 12 / 0 / 6 |
| 合计 | 601 | 171 / 96 / 334 | 349 / 91 / 161 |

交接优先级按**能否复建和续办**排。先保存可用的编译底料、启动与数据访问合同，核对平台 50 件（账户 37、策略 13）及复盘和规划源码；再核前端入口与页面组件，最后区分独立研究输入与必须随包的读器。平台 50 件均不在提交的同路径；暂存里也只有 17 件字节相同。上述差异不靠整库强推、覆盖现役或删除旧文件解决。

</details>

原暂存快照中的研究部分计入上表，不再累计。按 `backend/{src,scripts}/research/` 第一层路径分，不含其它目录中的同名服务。“0”仅指该路径未见计数范围内的文件，不能据此推断研究未开展。

| 研究目录 | 件 | src 非空行 | scripts 非空行 | 合计 |
|---|---:|---:|---:|---:|
| `equity-leader-grid-backtest` | 467 | 129,304 | 86,625 | 215,929 |
| `dividend-low-vol-stock-v3` | 512 | 31,461 | 73,059 | 104,520 |
| `qqq-research` | 296 | 0 | 22,912 | 22,912 |
| `fact_source_node` | 55 | 0 | 9,375 | 9,375 |
| `dividend-low-vol-v2` | 16 | 3,539 | 1,412 | 4,951 |
| `policy-cycle-leader` | 6 | 0 | 2,726 | 2,726 |
| 总计 | 1,352 | 164,304 | 196,109 | 360,413 |

**工程结论。** 分支同步不等于从单次检出获得 242，提交全部暂存件也不能补齐。先用[封存源码和清单](r6/e48/release/README.md#source242)复建，不能以此覆盖原工作树。后续以隔离的候选源树建立可追溯基线，逐条核对三类差异：应随源码纳管、构建时生成、需保留为私有外部依赖。未审的旧研究、私有输入与部署物不进公开仓。

<a id="handover185"></a>
### 本机工作树和实际接手点

**不能拿主目录当作冻结版本。** 12 月 30 日 03:43–03:45，以下七个主要代码目录按 Git 已登记及未忽略、未跟踪的普通源码统计，扩展名同上。读本机实际文件，不按暂存区推断。仓外原料、运行数据、依赖、构建物和其它目录未计入。全仓未跟踪路径遍历耗时过长，已停止；下表是七目录实数，不能称为全盘总数。

| 目录 | 实有文件 | 非空行 | 其中未跟踪 文件 / 非空行 |
|---|---:|---:|---:|
| backend/src | 823 | 313,473 | 87 / 22,170 |
| frontend/src | 153 | 66,584 | 15 / 2,623 |
| backend/scripts | 1,304 | 257,830 | 83 / 7,437 |
| frontend/scripts | 20 | 3,433 | 0 / 0 |
| scripts | 206 | 30,567 | 183 / 25,634 |
| packages | 51 | 7,395 | 0 / 0 |
| docs/development/m3 | 608 | 85,550 | 1 / 63 |
| 合计 | 3,165 | 764,832 | 369 / 57,927 |

- 前后端源码合计 **976 件 / 380,057 行**，其中后端独立研究目录有 461 件 / 164,304 行。扣除后，362 件后端和 153 件前端文件分别与 N 和 R3 源逐字节相同。与候选 C 对照：419 件相同，96 件仍为原内容，58 件在主目录没有同路径文件。暂存索引中另有 `InvestmentWorkflowBar.tsx` 在磁盘上缺失，N 对照树和 C 都不含此路径；不能归因于重构。工作树未做同步或回填。
- **变更能否从仓内找回？** 对 154 项的每个路径，按 Git `3950e1c7` 的补丁前后对象标识从原内容或空起点串联，再在断网临时内存目录逐路径应用，保留原补丁字节，仅选择目标和剥去目录前缀。14 份补丁中 159 段文件差分还原了 **130 件**（新建 53、修改 77），均与封存源逐字节一致。另有 [applicationHost](r6/e48/host/backend/src/platform/account-context/applicationHost.ts) 和 [planExecutionService](r6/retirement/transaction/bundle/src/planExecutionService.ts) 两件完整源码在其他路径与 C 相同。
- **为什么还必须保留源包？** 上述 77 个修改的原文件中，当前 Git 树只含 25 件匹配的原内容，另外 52 件此次依赖原料；即使计入暂存树，仍缺 18 件。剩余 22 个目标文件的完整 SHA-256 均能在仓内记录中查到，涉及[读路径装配](r6/e48/performance/reads/overlay.mjs)、[启动读写边界](r6/e48/release/k11-image.json)、[历史投影](r6/e48/release/bplus/history-assembly.mjs)和[渠道修正](r6/e48/release/bplus/assembly-185.json)等；找到摘要不是从 Git 单独还原。这里是对照源文件，不等于从空目录安装成功。
- **交接动作。** 现阶段从[私有源码包](r6/e48/release/README.md#source242)在独立空目录核 627 项后开发；保留原版本及恢复物。下一次改动前将可公开的完整源码与私有输入边界分清，用干净检出和声明的外部依赖复建，再以同版清单验收。不要在原目录解包、全量暂存或覆盖任何未提交变更。

### 架构收益与剩余风险

1. **首办和重试。** [242 原路由实测](r6/e48/release/bplus/README.md#pair242)已覆盖两路隔离首次受理、同 ID 读回、重试无新增及改约束拒绝。解释模型不再是核心计算前置。不能以此声称真实账户已首办或已授权上线。
2. **扩展的实际边界。** X1 已有 `workflow/registry.ts:56` 至 `review-diff`、`historicalReviewDiff.ts:171` 的实例，说明增加只读工作流能复用注册、归属和读器；不证明新增写工作流只改一个文件。X2–X5 的[策略资格、实验封存、模型与撤包读回](R5.md)有隔离样例。旧 `portfolioStrategyRegistry.ts` 仍有预设分支，`researchHistoryService.ts:18` 仍声明策略键联合类型；新图形需要受信渲染器。新策略正式签发已另行延期，不阻塞原双路。
3. **耦合尚未下降。** 对照两树 TS/TSX，用 TypeScript 解析相对路径的导入、再导出、字面量动态导入和 require，跳过整条类型导入/导出，解析 .js 到 .ts/.tsx 和 index，同一对文件只计一次，不推算实际执行。扣除上述研究目录和 CSS，507→566 件，内部引用 1,328→1,544；按表跨组的引用 875→998。185→242 仅增加 DailyReviews 到 TransitionReview 的引用，没有消除旧引用。跨组占内部引用的 65.9% → 64.6%，但平均每个文件的跨组出边为 1.73 → 1.76。分母增大，不能据占比下降就断定改动波及面普遍缩小。[装配依赖](r6/e48/release/README.md#freeze242)另证常用服务可达脚本 308→348。候选中 `db/prisma.ts` 被 139 个源文件直接引用，不能认为数据访问已全部收口。旧清理路由依赖三个[保留的 JS](r6/legacy.sha256)，不能只带 TS 部署。

   对照后端可比范围，直接引用者 132 / 362 → 139 / 408（36.5% → 34.1%），从正常服务能到达的直接引用者 109 → 116。原 132 个都还在，新增 7 个：`db/detailReads`、`routes/operation`、`services/allocation/legacyRead`、`services/review/historicalReviewDiff`、`services/review/r4VolLedger`、`services/runtime/serverAdmission`、`workflow/router`。占比下降来自分母增长，不能说已消除旧依赖。直接引用并不证明写库，更不是违规计数。
4. **优先改哪里。** 原有两组双向引用仍在：`dailyReviewService.ts:1014` 与 `volatilityWorkflowService.ts:427`（动态导入），`SbAccountWorkspace.tsx:6` 与 `StrategyWorkspace.tsx:15`（静态导入）。可比范围中 43 件各 ≥1,000 非空行，共 93,796 行，占 41.1%。筛选服务 7,545、双策略应用服务 5,967、分析服务 5,723；前端分析页 4,629、操作页 4,069。不能把 4,846 行的 QQQ payload 当成同等复杂的控制逻辑。后续触及这两对模块时优先让共同能力单向被引用，当前不为拆文件重开已冻产品。
5. **如何判断是否省钱。** 下次真实扩展分别记录编辑的既有业务文件数、是否修改公共启动/账本、回归耗时和返工次数；与同类改动比较。优先做到新增只读流程不改账户写路径、研究结果扩展不改双路执行、退役不丢旧链接。没有跨迭代实测，不承诺百分比或回本日期。R6 的[功能证据](r6/e48/regression/MATRIX.md#matrix242)、[限版偏差](r6/e48/performance/README.md#gates242)、[切换结果](r6/e48/controller/README.md#series242)分别判定。

**首个维护样本（242 中的复盘修复，不含选户）。** [复盘展示修正](r6/e48/release/bplus/README.md#transition-post185)只改 1 个既有页面、新增 1 个组件，不动后端、账户写入或公共启动。页面 1,761 → 1,810 行，新组件 136 行，合计净增 **185 非空行**。原 62 个前端构建文件中 24 个变化，去掉资源名联动后仅页面脚本和样式两处变化。结论：小修可局限在前端，但通用复盘页仍要识别多种协议，产物更新范围远大于业务改动。下一次新增归档类型优先复用只读分流和反例，单测之外还应将“实际 API → 可见结论”列入对应页面验收。不能据一个样本声称全项目已经降本。

<a id="entry185"></a>
### 哪一处依赖让账户模块变重

[编译后的 JS 图](r6/e48/release/README.md#freeze185)显示：账户注册 59 → 159，工作流装配 62 → 161，完整服务 308 → 348。**不是多写了 100 个模块，也不是登录时要执行 159 个脚本。** 为定位原因，另在 N 和 C 的 `backend/src` 做上文的相对导入分析（只含 TS/TSX，保留字面量动态导入）。下表是源码可达数，含入口本身，和 JS 图的解析范围不同：

| 入口 | N → C | 新可达中原已存在 | 去掉动态加载边后 N → C | 仅在 C 图中忽略台账到工作流这一对引用 |
|---|---:|---:|---:|---:|
| 账户注册 normalRegistration | 40 → 152 | 87 / 112 | 40 → 74 | 85 |
| 工作流装配 platformWorkflowComposition | 43 → 154 | 85 / 111 | 43 → 76 | 87 |
| 正常服务 normalServer | 300 → 340 | 4 / 40 | 296 → 330 | 340 |

- **为什么会变大。** `platform/account-context/normalRegistration.ts:4` 引入台账读器，77 行登记。`services/review/r4VolLedger.ts:48` 和 72 行按需加载同一波动服务，52、79 行只用 `getExecutionBoundary()` 核确认摘要及执行边界。`volatilityWorkflowService.ts:169` 直接返回第 15 行冻结的对象。复用核验规则是对的，借整个服务取常量则扩大了依赖。
- **如何复核。** 从每个入口遍历相对引用，按文件去重。仅在内存图中忽略上述一对文件间的两处动态引用，再遍历。两个窄入口各减少的 67 个文件为同一集合，其中 60 个在 N 已存在。正常服务另有路径可达，不能把两个 67 相加，也不能推导出删文件数、启动提速或节省的内存。
- **最小后续改动。** 下次触及台账时，将不可变边界放到无服务依赖的小模块，台账和原服务共享，保留旧方法。对照原确认摘要字节、边界变化时拒绝、父腿和历史读回，再重算可达范围。表末列不含假设新文件，只是定位，不是已实施的优化。

<a id="domains185"></a>
### 八域设计对照

按 [R1 第三稿](README.md)核能力与责任。上表是文件归类，不能把前端、路由等集成代码直接按域相加。下列 R2–R5 为分段实证，242 为本次候选，185 的结果只供历史对照；“隔离通过”不等于现场通过。

| 设计域 | 实际收益与证据 | 仍需跨域处理或验证 |
|---|---|---|
| 用户交互 | [R4d](R4.md) 的同 ID 差异通过共用历史查询投影给 Web、CLI、MCP；[242 旧页面](r6/e48/navigation/README.md#received242)有重载、拒绝错渠道及续查实测 | R 保留未决标记但缺提示，须回 C 复核。组件互引仍在；导航、键盘、焦点与人工体验不能互相代验 |
| 账户资产 | [R3](R3.md) 的固定主体、并发结算及重复采集有拒绝和回滚验证；[242](r6/e48/release/bplus/README.md#pair242) 将长期持仓与实账首办分开 | 不能从长期持仓推算当日净值或新流水。实账首办和真实 ID 读回留待获批安装后 |
| 工作流 | [242 双路](r6/e48/release/bplus/README.md#pair242)可在隔离账本上首办，复用键与约束冲突有不同结果 | 只读差异展示的复用性最好；写流程仍需核受理键、任务、业务提交、失联续查及回退，不能只加注册项 |
| 策略管理 | [R5a/b](R5.md)拆开规则键、研究裁决、发布与账户激活，旧映射不自动获权 | 合成版本并存不证明所有生产资格可跨重启恢复；原过渡策略继续，新策略签发另列 |
| 研究回测 | [R5c](R5.md)有撤包、负结果和含单位可选指标的旧版本读回；缺值不补零 | 新指标可复用现有展示，新增图形仍要适配；[v3 读取](r6/e48/regression/MATRIX.md#matrix242)未通过全部时限，不代表研究结果丢失 |
| 模型与数据 | [R5d](R5.md)对既有行情、穿透、估值、股指、FivD-R 和 RRG 区分来源、时点与用途 | 合同验证不等于实盘模型验证。复用既有计算，不重写 RRG；改为生产决策输入须另验适用范围 |
| 基础设施 | [R2](R2.md)的任务认领、取消及恢复与 [R3b](R3.md) 的结算事务分开；[HTTP](r6/e48/performance/README.md#http250)核对实际服务，合并达标但两项单测超相对线 | 139 件直引 Prisma 是依赖面，不是 139 个违规点。优先在新增写路径复用事务边界，不一次性重写全库 |
| 质量与运维 | [242](r6/e48/release/README.md#parcel242)有源码复建与三段部署物；[控制器](r6/e48/controller/README.md#series242)写前退 N、写后退 R，同版 2 次校准、正常及失败各 3 次，最慢正常 45.552 秒，失败含回退 76.032 秒 | 技术验收、人工体验、生产切换和完整业务周期分开签收 |

**扩展目标还差什么。** [三项演练](PRD_REVIEW.md)已有分段能力证据：只读流程、合成候选、结果指标。没有三次均只加一个领域包、一个登记点且不改公共入口的同条件变更记录。因此只能判“接口可复用”，不能判“每个新功能只改一处”。按 [28 项 PRD 对照](r6/e48/release/coverage.md)逐项保留边界，不把未开始的研究和平台工作计入 M3 缺陷。

### 下一次扩展会改到哪里

按 Git 固定补丁逐路径检查，文件数和增删行以 `git apply --numstat` 交叉核对。[R4](r4/candidate.patch) 后端 23 件、[前端](r4/web.patch) 4 件，另有脚本 2、测试 15；[R5](r5/candidate.patch) 后端 32 件、[前端](r5/web.patch) 9 件，另有测试 14。它们包含首次搭建和存量迁移，不是新增一个功能的报价。下面列的是**有明确证据的接线点**，不是每次都必须改动的文件总数。

| 场景 | 已能复用 | 仍需处理的具体位置 | 下一项同类需求的验证 |
|---|---|---|---|
| 新只读流程 | 封存读取、跨户拒绝、共用投影 | R4 新增行中有 8 件直接写了 `review-diff` 或工具名：`registry`、`portfolioWorkflowFacade`、MCP 的 `r4Client/r4Contract/r4WorkflowTools`、Web 的 `SealedReviews/sealedWorkflow` 和 [CLI](r4/scripts.patch) 的 `workflow-client`。其中有类型、文案，不等于 8 套算法 | 从同一描述导出共用标识、参数与标签，检查 Web/CLI/MCP 一致性；写流程另核重试和业务事务 |
| 新候选 | 身份、用途、注册与撤回分开 | `strategy-spec/research.ts` 的 `syntheticSpec` 仅接受版本 1、2；`identity.ts` 固定合成键。证明两版能并存，不能证明任意新策略只改一次登记。限制是合成样例的保护，不能直接删掉 | 新包声明版本、资格和计算器；撤掉新包仍能查旧结果；未获用途资格时拒绝，不借用合成键 |
| 新回测指标 | 旧封存、版本分流、缺值留空 | `portfolioExperiment` 固定 `netGap / bp / gapLine@1`；`portfolioArchive` 生成指标，`archiveReader` 用单元素元组校验、`ArchiveEvidence` 按已知单位展示。未知类型或非 v2 返回元数据，不能直接画新指标 | 在结果合同中声明可选指标、单位和读器版本，验证旧数据不重算、未知项不当零；只有新图形才加受信渲染器 |

收尾顺序：保留 185 封存和失败证据；242 [功能矩阵](r6/e48/regression/MATRIX.md#matrix242) 553/553 通过不抵扣性能缺口；新需求首次触及时再收敛上述重复声明。用下一次可比变更的**公共文件数、受影响接口、回归耗时、撤包后读回**衡量节省，不能用目录数量或注册项数替代。

## 1. 从用例找到改动边界

单体内按域静态装配，研究仍在隔离进程和独立库。L0 是域，表中 `域:组件` 为 L1，后文文件中的处理步骤为 L2。X1–X5 是本文验收索引，EX-* 是候选合同键，不是新阶段、路由或另一套组件 ID。沿任一行可反查用户动作、责任和证据。

| 用例与需求 | 调用方 → 提供方（目标） | 实施责任、阶段与验收件 |
|---|---|---|
| X1 对比两次复盘，FIP-019、021–024，E7/E9 | ux:web/cli/mcp/skill → flow:registry → flow:runner → flow:review；ops:auth 校验 | 工作流负责人 R4d；工程复核四端字段、拒绝和零写对照 |
| X2 登记仅研究候选，FIP-005、008、027–028，E3/E10 | research:experiment → strategy:catalog；research:backtest → strategy:engine → strategy:risk；结果交 research:archive | 策略工程 R5a、研究负责人核用途；版本清单、资格隔离与撤包读回 |
| X3 新回测、结果和图，FIP-008、019–020、026，E3/E8/E9 | research:backtest → research:archive ← ux:web；历史读取依赖 infra:dal | 研究工程和前端 R5c，M5 复核展示；封存摘要、图表点及分页对照 |
| X4 模型供回测与解释，FIP-014、026，E3/E8 | model:market → model:quality → model:valuation → model:fivd；分别供 research:backtest、flow:review | 模型负责人 R5d，生产负责人核解释无决策副作用；时点反例及草案差分 |
| X5 退役后打开旧结果，FIP-005、019、027，E9/E10 | strategy:catalog 停新用；ux:web → research:archive → infra:dal，不经活动策略 | 工程 R3b 建读器，R5c 撤包，运维 R6a 验回退；旧链接与引用守恒表 |

X1–X5 均须经 ops:verify，实际切换归 ops:publish；ops:monitor 只记脱敏版本、延迟、拒绝类别及关联号。本文不负责发布总图。第二稿的 lab 拆为实验、回测、封存，promotion 单列；不是把研发组织建成运行服务。

### 现状约束与一次性接线

路径前缀 B = `backend/src/`，F = `frontend/src/`，T = `backend/tests/`。下表左栏是现物，右栏是**首次建设成本**，不能假定今天放入一个文件就能自动发现。

| 现物与缺口 | 建议首次增改文件 |
|---|---|
| [平台路由](../../../backend/src/routes/platformWorkflow.ts)按路径声明；[MCP](../../../backend/src/platform/account-context/mcpServer.ts)显式注册工具，平台 V2 经 [用例端口](../../../backend/src/platform/account-context/platformUseCases.ts)；[Skill](../../../skills/fams-daily-portfolio-review/SKILL.md)区分历史与新运行。没有据此证明通用第三流程或 CLI 已可用。 | R4 新增 B/flow/{registry,runner,reviewReader}.ts、B/cli/workflow.ts；一次修改上述路由、端口、MCP、F/services/platformWorkflowService.ts 和原 Skill 的发现入口。四端只投影同一受限描述与结果，既有工具继续工作；Skill 不自行计算。 |
| [组合预设表](../../../backend/src/services/portfolio-backtest/portfolioStrategyRegistry.ts)的 getPresetStrategy 是固定分支；[历史客户端](../../../frontend/src/services/researchHistoryService.ts)的 ResearchHistoryStrategyKey 是五键联合类型。客户端声明 /api/v1/research-history 不能证明当前根已挂载相应服务。 | R5 新增 B/strategy/{catalog,engine}.ts、B/research/{experiments,backtests,results,promotions}.ts、B/model/{sources,models}.ts 及各域 spec.ts。旧预设经显式映射接入，不改经典列表。F/services/researchHistoryService.ts 保留旧 DTO，新增独立的版本化描述解码；F/pages/ResearchHistoryWorkspace.tsx 一次接 F/research/charts.ts 的受信渲染表。先核工程候选路由再决定复用，不重复挂载。 |
| [历史 Operation](../../../backend/prisma/schema.prisma)含 resultJson 和工件引用，另有 PortfolioBacktestDefaultRun、InvestmentResearchSnapshot；它们不是同一个 ID 空间。 | R3b 新增 B/research/archive/{index,readers,readOnly}.ts，按来源适配，R5 再加写侧 seal.ts；读器只收限定查询端口，不接 Prisma 写客户端或在线研究。新旧实体不批量迁表。 |

每域只在本域目录显式导入本域包。描述与实现分离，先校验静态元数据和受信实现键，再按能力懒加载；生产构建不导入研究计算器。构建时拒绝重键、断引用、依赖环、缺执行器及未知权限；可选包运行时不可用只关闭依赖能力。不得扫描用户路径、执行结果中的脚本、让包自注册后台任务或在各端复制名单。下列“改”是完成首次接线后的增量；若还须动启动器、公共表或其他策略，先回报缺哪个公共合同。

## 2. 版本合同与副作用

统一信封 `{spec,id,version,inputSchema,outputSchema,purpose,requires,effect,implementationKey}`。主键为三元组 (spec,id,version)，不可变；规则版、结果格式版、实现摘要、数据版与资格版分开。只允许显式声明的可选展示字段向后兼容，单位、经济含义、权限或必填项变化必须新版本。旧读器不得忽略未知限制。实现键绑定构建时白名单函数而非输入文件名。样例中的 @ 表示精确版本，不支持 latest。

调用上下文由服务端注入主体、固定渠道与账户或隔离研究空间、用途授权引用、请求键、载荷摘要、asOf 与 observedAt（带时区）；逐项核范围和有效期。业务日、数据可得时点 availableAt、信号时点、成交时点分开。纯读/纯计算不认领任务，不刷新缓存、行情或资格。写命令由所属域经 infra:transaction 在本库单写，按主体、作用域、操作与键去重，同摘要返回原回执，异摘要拒绝 KEY_CONFLICT；未知提交查原键，不自动重放。长任务由 infra:tasks 记录固定版本、租约与取消终态；不跨库事务。可选 infra:cache 只缓存已校验投影，键含授权域、版本、摘要和时点，命中仍复核权限。

| 合同 ID / 类型 | 提供方持有的专用字段与输入 → 输出 | 权限、失败与验收 |
|---|---|---|
| EX-W WorkflowSpec | flow:registry 登记模式、步骤、恢复策略；flow:runner 收有序历史引用 → 差异与限制 | X1 history.read；只读，缺处理器 UNSUPPORTED，错户 SCOPE_DENIED |
| EX-S StrategySpec | strategy:catalog 持 strategyKey、规则版、市场、用途、参数约束、依赖、成本及基准；engine 收冻结快照 → 候选与风险说明 | X2 researchOnly 仅限研究计算，禁止草案和激活；PURPOSE_DENIED |
| EX-D SourceSpec | model:market 持提供方、数据集版、日历、时区、单位、复权、修订与许可；model:quality 核来源行键、发布时间、覆盖 → 只读快照、缺口与摘要 | X4 研究读取或解释引用分别授权；未来值 FUTURE_DATA，冲突 CONFLICT，缺口 INSUFFICIENT。采集写不在读取合同内 |
| EX-M ModelSpec | model:valuation 持特征定义、参数、输入版本、单位、有效窗、缺失策略；标的池与快照 → 数值、状态、证据引用 | X4 纯计算；错版 MODEL_MISMATCH，过期 STALE，解释用途不可进入决策 |
| EX-E ExperimentSpec | research:experiment 持假设、试验账、预算、曝光、窗口、规则与模型锁、基准及停止条件 → 不可变实验版和任务引用 | X2/X3 须独立 experiment.run 授权；越界或已曝光冒充未见拒绝，不重置预算 |
| EX-B BacktestSpec | research:backtest 持引擎版、信号与成交顺序、费用、滑点、可交易规则、种子及输出类型；实验版 → 路径或失败件 | X3 隔离任务只交工件，输入摘要不符 INPUT_MISMATCH；不能写账户或封存完成位 |
| EX-R ResultSpec | research:archive 持 kind、schemaVersion、校验器、读器、指标字典、单位、图表键；结果 → 封存引用或只读投影 | X3/X5 archive.seal 与 archive.read 分权；坏件 CORRUPT，未知版 METADATA_ONLY |
| EX-P PromotionSpec | research:promotion 持适配目标、所需门、允许市场与用途、有效期、撤销引用；封存摘要 → 资格建议与理由 | X2/X5 promotion.assess 只评估；缺证 NOT_QUALIFIED，不发布或激活 |

### 可复核的合成样例

以下为八个信封的**专用字段片段**，省略统一上下文及真实摘要，不是可提交请求。结果类型的 version 指格式版；生产解释只消费另行批准的投影。示例键不占真实注册表。

```json
[
  {"spec":"WorkflowSpec","id":"reviewDiff","version":1,"purpose":"history.read","effect":"read","inputs":["r1","r2"],"handler":"diff","resume":"sameRefs"},
  {"spec":"StrategySpec","id":"fixture","version":1,"purpose":"researchOnly","market":"synthetic","model":"spread@1","benchmark":"hold@1","cost":"fixed@1"},
  {"spec":"SourceSpec","id":"fixtureBars","version":1,"calendar":"test@1","zone":"UTC","adjustment":"none","revision":"a","availableAt":"2026-01-02T09:00:00Z"},
  {"spec":"ModelSpec","id":"spread","version":1,"source":"fixtureBars@1","unit":"bp","uses":["backtest","explain"],"missing":"unknown"},
  {"spec":"ExperimentSpec","id":"pair","version":1,"strategy":"fixture@1","backtest":"paired@1","asOf":"2026-01-02T10:00:00Z","exposure":"synthetic","arms":["off","on"]},
  {"spec":"BacktestSpec","id":"paired","version":1,"output":"gap@2","timing":"nextSession","seed":7},
  {"spec":"ResultSpec","id":"gap","version":2,"kind":"gap","schemaVersion":2,"metric":"netGap","unit":"bp","nullable":true,"chart":"gapLine@1"},
  {"spec":"PromotionSpec","id":"pairReview","version":1,"accepts":"gap@2","gates":["data","technical","economic","forward","manual"],"target":"assessmentOnly"}
]
```


## 3. 五个文件级推演

以下均为**预期行为**；测试文件是待增清单。每包由对应目录维护者提交增改清单、版本差分、故障前后写集合、撤回读回证据，另一责任人复核。R2–R5 只隔离验证；“启用”指未来 R6 获批后按用例放行，不是本轮操作。

### X1 新增第三条工作流：历史复盘差异

- **新增** B/flow/reviewDiff/{spec,compare}.ts、T/reviewDiff.contract.test.ts；**改** B/flow/registry.ts 一处挂 EX-W。输入限定同一主体、渠道、账户和实例下的两个已封存 runId，输出仅有日期、状态、变化字段、原值单位及证据引用，无新建议。
- **推演**：发现 → 服务端核两份归属 → reviewReader 按固定版本取两份 → compare 按稳定字段键和单位对齐 → 原顺序返回差异。复用 [getRunV2 的归属校验](../../../backend/src/services/investment-workflow/twoStrategyApplicationService.ts)，不照搬其中的当前规划求值；第二份越权时不返回第一份内容。缺一项给 unknown，不合并不同币种。断线按原二元引用重读，不生成第三个 run。
- **验收及撤回**：同一夹具 Web、CLI、MCP 输出字段一致，Skill 引用同一证据；倒序差异方向反转，跨户、缺执行器、过期授权拒绝。断网断研究进程仍可读本机封存；任务数、业务写、行情请求均为零。按只读能力启用，撤下发现和新请求，已接请求按原实现结束；flow:position、flow:volatility 及旧历史工具不变。

### X2 新增仅研究候选并接晋级适配器

- **新增** B/strategy/fixture/{spec,compute}.ts、B/research/experiments/pair.ts、T/fixture.contract.test.ts；**改** B/strategy/catalog.ts、B/research/experiments.ts 各登记本域一项。只增加候选、复用已有实验时省去实验文件和登记。冻结参数范围、市场、模型、数据版、对照及成本；缺 X3/X4 依赖时可展示描述，不得运行。
- **推演**：EX-E 校验预算、未见窗与授权 → EX-S 只接合成快照 → 风险输出附原因 → EX-B/EX-R 留存正负结果。合成或 researchOnly 包即使指标全好也不能进入生产可执行目录；不借经典预设、旧 C4、历史农业池或同名策略资格。验证同键异实现构建失败、生产目的拒绝、同名不同版并存、撤包后历史仍可读。
- **新晋级适配器**：另增 B/research/promotion/pairReview.ts、T/pairReview.contract.test.ts，改 B/research/promotions.ts 注册 EX-P。适配器只将认可格式映射到五项门和证据引用；按策略版、市场、样本、模型、用途、有效期和撤销状态核对，未知不算通过。合成、负面、截尾或资格过期均不给可发布结论。独立可发布版本还须经 [validateRelease](../../../backend/src/platform/strategy-release/validate.ts) 与 [readRelease](../../../backend/src/platform/strategy-release/reader.ts) 的适用格式、授权、摘要、期望投影和到期检查；不兼容时拒绝，不能调用 publishExclusive 冒充评审。ops:publish 交付后仍须 strategy:policy 对具体账户、原版本和确认单独生效，strategy:risk 仍可拒绝。研究资格、代码部署、策略发布、账户激活分别留据。
- **启撤**：研究进程单独启用。撤候选先禁新实验，核在途终态；撤适配器停新评估，保留旧裁决并追加失效引用。不得自动恢复上版资格、改活动政策或补交易。

### X3 新增配对回测、净差结果和图表

- **新增** B/research/backtest/paired.ts、B/research/results/gapV2.ts、F/research/GapLine.tsx、T/gapV2.contract.test.ts、F/research/GapLine.test.tsx；**改** B/research/{backtests,results}.ts 和 F/research/charts.ts。只加结果时复用兼容引擎；只加指标时复用现有图形投影，不动回测。新引擎由 EX-B 声明支持的结果版本，禁止结果反向加载引擎。
- **推演**：固定同一时钟、池、费用与成交假设，一臂开模型一臂关模型。按同一交易日及基准配对，净收益率差用小数差乘 10000 表示 bp；一臂缺失返回 null 和原因，禁止以 0 补齐。封存明细、核对点数与摘要，再由封存单写者提交不可变清单并原子暴露索引。中断残片不可见为完成；保留失败回执，恢复先核原键、清单和提交状态。
- **展示与验收**：沿 [storedCurve 和 ECharts](../../../frontend/src/pages/ResearchHistoryWorkspace.tsx) 的展示方式，读器返回场景、按时间排序的点、单位、来源行键与限制。分页游标绑定清单摘要、场景和排序键；跨版混页拒绝，缺口断线，键盘和窄屏可读表格替代，图点、提示、脱敏导出同源。测试空序列、重复日、单位错配、超长分页、坏明细和未知版本。只展示实际存储的点，不用绩效线代替回测。
- **启撤**：先读器及表格，再图表，最后允许新写。撤回反序，已发布 v2 保留解码器；图表失败退表格，旧 v1 缺新指标显示未知。不允许把 v2 强转成 v1。

### X4 新模型同时接回测与生产解释

- **新增** B/model/spread/{spec,compute,explain}.ts、T/spread.contract.test.ts；**改** B/model/models.ts。示例为相对同业中位数的收益差，单位 bp；按时点冻结同业分母，缺分母不计算。EX-M 明示只允许 backtest 和 explain；同一算法摘要，不同数据使用许可。model:exposure 的穿透、model:index 的价格/全收益口径、model:rrg 的排序均须独立版本，不能把同名指标当作已接入。
- **换行情或研究源**：另增 B/model/sources/fixtureBars.ts、T/fixtureBars.contract.test.ts，改 B/model/sources.ts 注册 EX-D。线上行情适配与离线研究输入按用途分开；复用 [formalProviderPreflight 的上市、停牌、涨跌停检查](../../../backend/src/services/market-data/formalProviderPreflight.ts)，另核来源许可、修订链、复权、交易日历、时区、覆盖、标的身份和原始摘要。后续修订另成快照，不回填旧日；重复冲突、停牌与缺行分开，缺源不自动联网、扩库或降级到另一供应商。
- **首次接线**：R5d 增 B/model/explanationReader.ts，改 B/services/position/positionAdviceService.ts 的解释投影边界一次。现有 [loadLatestFivdRValidationEvidence](../../../backend/src/services/position/positionAdviceService.ts) 取最近验证，不能代替精确匹配；[红利适配器](../../../backend/src/services/dividend-low-vol/dividendLowVolFivdRAdapter.ts) 仅作格式参考。后续模型只登记，不在建议服务逐个分支。
- **推演与验收**：回测按各决策日取 availableAt ≤ asOf 的已准版本，记录是否参与和开关差分。生产只读经批准的同标的、池、策略、模型、用途和有效期匹配证据，展示数值、单位、依据与“仅解释”；不调用实验进程。错版、未来值、过期或权限撤回不显示数值，原风控降级不放宽。启用顺序为隔离回测、影子解释、获准解释；逐字段比对 flow:draft、限额、父腿、风险与资格零变化。异常撤解释绑定并停该版新计算，保留旧证据。要影响决策必须另立策略版获审。

### X5 策略退役，原链接仍可查

- **新增** B/research/archive/alipayV1.ts、B/strategy/retired.ts、T/archiveCompatibility.contract.test.ts；**改** B/research/archive/readers.ts、B/strategy/catalog.ts。已有适配器时只追加退役记录（策略键、规则版、时间、原因、前后引用）。支付宝仅示范读器，不表示永久组合已退役。
- **定位**：[旧路由](../../../backend/src/routes/portfolioBacktest.ts)的 /alipay-comparison/runs/:operationId 和带 operationId 的 report 按原键解析；无 ID 的最新入口是另一语义，不能拿来恢复失效链接。实际 [loadStudy](../../../backend/src/services/review/alipayResearchWorkflowService.ts) 按 id、userId、类型取 Operation 并解码 resultJson；只投影获准字段，不能直接外发内部 tradeAdvice。runWindow 是另一次计算，历史查看不调用。旧来源参数只用于定位，不能代替主体校验。QQQ 固定预览、龙头独立结果桥与通用历史索引各留来源别名，不能默认同库或同一授权。
- **索引与兼容**：唯一键为 (来源域, runId)，清单另存 parentRunId、主体范围、策略与代码/配置摘要、数据和有序池摘要、参数、时钟、曝光、基准、费用与滑点、币种、复权、种子、状态、失败原因、kind、schemaVersion、工件长度及摘要。旧记录缺项标 unknown，不篡改原件。读前限目录、大小、归属、完整性及解码版；授权失败不泄露存在性。断开研究库仍可看已授权本地摘要；原件离线、格式未知或摘要损坏分别提示，不展示未核明细。
- **推演与验收**：查旧链接 → 查历史索引和封存读器 → 返回可查看、可复算、可晋级三个独立结论及原因。缺原始输入可保留查看；复算另需原代码和输入、可用环境及独立许可，新 ID 链接父记录；原负面、失败、截尾和试验次数不变。按来源比对 ID 集、数量、内容摘要、状态和引用闭合，覆盖同 ID 不同源、失联、权限撤回和旧 URL，确保不抓价、不建库、不派任务。
- **启撤**：先部署读器并核对归属，再禁新选用；旧任务固定原版，未结事项、影子、政策或持仓引用未清时不卸运行实现。退役不自动迁仓。撤回仅恢复兼容读路由和目录数据；恢复可执行权需重新核准。读器按引用存续，不随部署包一起删除。


## 4. 研究交接与兼容门

[PRD 复审 §1、§4](PRD_REVIEW.md)要求产品清单按 FIP-009–013 保留永久组合、行业 ETF、红利低波、QQQ、政策龙头。本期研究清单另版，按策略键和版本连接，不按位置互填，不以本期五份报告置位 fiveStrategyManualGuidanceReady。下表是[原研究队列](RESEARCH.md)的接口依赖索引，不新增席位、分派或事实。工时为齐件后首检估计，不含补样和试验。

| 原责任与接口 | 已知限制 → 首个恢复事件及交付 |
|---|---|
| 永久组合负责人，EX-W/EX-R，2–4 人时 | 风险依据不足；收同户阶段、实际净到账、估值和可用凭据后核过渡、批次去重及再平衡，不重开经典样本 |
| 研究负责人统筹波动，工作流负责人核 EX-S/EX-R，4–6 人时 | V5 回溯只过 5/8；收到冻结版本、曝光及用途凭据后交八门差异。运行成功不能代验研究，不借红利席位 |
| 行业 ETF 负责人，EX-D/EX-B，4–8 人时 | 旧收益未达标；原保管人交具名清单、规则与有序池、原序列化源行和许可后核 specificationHash 与 snapshotHash，不重搜参数 |
| 龙头负责人，EX-D/EX-E，1–2 人日 | 医药尚缺点时母集、入退与发行人证券桥、基准及许可；首包核分母和排除表，不预选现仓 |
| QQQ 负责人，EX-D/EX-M，4–8 人时 | 20 条回放非配置证明；收到 61 个共同月末同刻 ETF、在岸汇率、费用与授权后交对齐表，不重开 808 或 R-C |
| 历史独立 M4.2 红利负责人，EX-M/EX-P，2–4 人时 | 原开发窗负面保留；同版 28 键、300 池、分派更正、完整分母及许可到件才查首件；不恢复已退役候选 |

接件格式：策略键与版、来源保管人、可见时点、用途凭据、原件引用和 SHA-256、缺项、影响操作、恢复事件。缺项由原负责人补证或维持未知，研究负责人逐支汇总交审，用户可裁定后续范围但不能替代原始证据。M4.6 核有无模型及组合贡献，M4.7 独立保存支持、不支持、证据不足与准入限制；待件不算结案。新增数据另核许可、冷迁验收与容量配对，迁盘不抵新增。研究不在线不阻已证安全的历史读与双工作流。

**统一出门条件**：按[实施设计](ROLLOUT.md)在隔离夹具验证 N 读旧、N+1 读旧、N+1 写后 N 可安全续办，故障注入包括封存中断、回执丢失、研究进程失联、旧 UI 与新 API；若旧端忽略新写约束则禁止切换。正常与失败各三轮，120/300 秒和热读 P95 预算为待测指标。失败停止相关接单、查提交状态、回退代码与配置；不还原整库、不删唯一证据、不重放未知任务。原双路保护、已知缺陷和未通过项继续见[基线](BASELINE.md)。

## 5. 隔离合同样例

下面是可独立复核的纯 JavaScript 断言，参数 rows 为第 2 节 JSON。只检查样例引用与最小分支，**不是**完整 schema、产品调用、运行授权或各场景验收。固定测试日期只用于同格式 UTC 时间。

```js
function check(rows) {
  let count = 0
  const expect = ok => { if (!ok) throw Error("case " + (count + 1)); count++ }
  const [w, s, d, m, e, b, r, p] = rows
  const key = x => x.id + "@" + x.version
  const unique = xs => new Set(xs.map(x => x.spec + ":" + key(x))).size === xs.length
  expect(unique(rows) && rows.length === 8)
  expect(!unique([...rows, w]))
  expect(s.model === key(m) && m.source === key(d))
  expect(e.strategy === key(s) && e.backtest === key(b))
  expect(b.output === key(r) && p.accepts === key(r))
  const compare = (a, z) => a === z && w.effect === "read" && w.inputs.length === 2
  expect(compare("A", "A"))
  expect(!compare("A", "B"))
  const allow = use => s.purpose === "researchOnly" && use === "research"
  expect(allow("research") && !allow("production"))
  const display = (v, valid) => !valid ? "corrupt" : v === r.schemaVersion ? "table" : "metadata"
  expect(display(2, true) === "table" && r.unit === "bp")
  expect(display(3, true) === "metadata")
  expect(display(2, false) === "corrupt")
  const evidence = (at, use, ref) => at <= e.asOf && m.uses.includes(use) && ref === s.model
  expect(evidence(d.availableAt, "backtest", key(m)) && evidence(d.availableAt, "explain", key(m)))
  expect(!evidence("2026-01-02T11:00:00Z", "backtest", key(m)))
  expect(!evidence(d.availableAt, "decide", key(m)))
  expect(!evidence(d.availableAt, "explain", "spread@2"))
  const archive = new Map([["old:r1", "sealed"]])
  const active = new Set([key(s)])
  active.delete(key(s))
  expect(!active.has(key(s)) && archive.get("old:r1") === "sealed" && !archive.has("other:r1"))
  expect(p.target === "assessmentOnly" && p.gates.length === 5)
  return count
}
```

<details>
<summary>X5 成功分支 · Archify 时序图源（候选，非运行记录）</summary>

参与者使用固定组件短 ID，依次从属 ux、research、ops、infra。未获授权在 scope 处终止；仅持有历史索引时不返回明细。消息 ID 仅在 EX-R 内定位，不建立另一套架构节点。

```json
{
 "schema_version": 1,
 "diagram_type": "sequence",
 "meta": {
  "title": "旧策略退役后按原编号查证",
  "locale": "zh-CN",
  "viewBox": [
   1040,
   530
  ],
  "column_fit": "spread",
  "quality_profile": "showcase"
 },
 "participants": [
  {
   "id": "web",
   "type": "frontend",
   "label": "旧链接"
  },
  {
   "id": "archive",
   "type": "backend",
   "label": "封存读器"
  },
  {
   "id": "auth",
   "type": "security",
   "label": "权限校验"
  },
  {
   "id": "dal",
   "type": "database",
   "label": "只读仓储"
  }
 ],
 "messages": [
  {
   "id": "open",
   "from": "web",
   "to": "archive",
   "y": 165,
   "label": "来源与原编号",
   "variant": "emphasis"
  },
  {
   "id": "scope",
   "from": "archive",
   "to": "auth",
   "y": 213,
   "label": "核主体与用途",
   "variant": "security"
  },
  {
   "id": "allowed",
   "from": "auth",
   "to": "archive",
   "y": 261,
   "label": "授权范围",
   "variant": "return"
  },
  {
   "id": "lookup",
   "from": "archive",
   "to": "dal",
   "y": 309,
   "label": "按原版本定位"
  },
  {
   "id": "stored",
   "from": "dal",
   "to": "archive",
   "y": 357,
   "label": "清单与明细",
   "variant": "return"
  },
  {
   "id": "render",
   "from": "archive",
   "to": "web",
   "y": 405,
   "label": "核验后展示",
   "variant": "return"
  }
 ]
}
```

</details>
