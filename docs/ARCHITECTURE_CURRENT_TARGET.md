# FAMS 当前架构与下一阶段目标架构

更新时间：2026-10-23

## 1. 架构结论

FAMS 当前是 React/Vite + Fastify + Prisma/SQLite 的模块化单体。已完成 ChatBox、普通用户工作台、专家多 Tab、资产 Excel、三类资产策略路由、行业轮动网格、红利低波建议、组合策略、统一场景比较、冻结策略逐时点模拟、每日持仓复盘、RRG、真实数据研究回测、Operation 审计、Formal Release Readiness 工程服务和交易阻断。2026-10-08 又完成了关键读取性能预算、行情 provider/freshness 可靠性快照、LLM 真实调用状态和 MCP OAuth resource-server 合同。FTR 与原投资工作流的文档支撑自动化范围均已实现；但 2026-10-23 复核确认支付宝配置计算仍是“整只产品归桶”，不能正确表达混合基金的股债经济暴露。基金穿透因此成为新的未实现 Major 规格，旧验收不得覆盖它。

```text
当前能力：research / formal-review-ready / manual draft / paper-sandbox audit / FTR engineering complete
当前自动化结果：FTR provisional chain passed + investment workflow WF-0..8 passed + 原 PRD 19/20
新增已文档化缺口：DPR-031..035 / LT-0..LT-3 基金资产大类穿透（0/5 实现）
剩余目标：先完成穿透开发与真实数据验收，再进入 batch human acceptance -> final review package
不在本阶段：production order enablement / AUTO_TRADE / unattended release
```

权威状态：`docs/current-stage-state.json`。

架构决策：`docs/adr/ADR-2026-07-16-formal-release-readiness-modular-monolith.md`、`docs/adr/ADR-2026-10-23-portfolio-lookthrough-effective-exposure.md`。

## 2. 当前运行架构

### 2.1 体验层

| 实体 | 当前状态 | 职责 |
| --- | --- | --- |
| `frontend/src/components/chat/FamsChatBox.tsx` | 已开发并验收 | 普通用户第一入口、受控 intent、结构化结果、数据健康和交易阻断解释 |
| `frontend/src/pages/Dashboard.tsx` | 已开发并验收 | 普通用户工作台、资产/任务/风险摘要 |
| `frontend/src/pages/Assets.tsx` | 已开发并验收 | 本地资产账本、Excel 模板/预览/导入/导出 |
| `frontend/src/pages/Backtest.tsx` | 已开发并验收，release 视图待增强 | 组合比较、收益/回撤、数据等级、validation 和 release blockers |
| `frontend/src/pages/DividendLowVol.tsx` | 已开发并验收，正式证据待增强 | 候选、观察区间、回测和人工计划草案 |
| `frontend/src/pages/Operations.tsx` | 已开发并验收，签核视图待增强 | Operation、artifactRefs、失败原因和审计报告 |
| `frontend/src/pages/Analysis.tsx` | 已开发并验收 | 专家分析和 gate 解释 |
| `frontend/src/pages/DailyReviews.tsx` | 已开发并自动验收，人工体验待执行 | 每日持仓复盘、支付宝一键复核、审计 DAG 和人工计划决定 |
| `frontend/src/pages/PortfolioComparison.tsx` | 已开发并自动验收，人工体验待执行 | 持久化十组组合比较和连续/重启双窗口径 |
| `frontend/src/pages/RelativeRotation.tsx` | 已开发并自动验收 | 观察池、组合 RRG、研究工作台和行业拥挤度 |
| `frontend/src/pages/Positions.tsx` | 已开发并自动验收旧产品桶口径；穿透待修改 | 账户分组、配置偏离和资产明细；目标为默认经济暴露饼图、产品归类切换及基金贡献下钻；不创建订单 |
| `frontend/src/components/investment-workflow/*` | 已开发并自动验收，人工语义确认待执行 | 三类资产归属、策略入口、场景比较、数据健康和受控阻断 |

ChatBox 是第一入口但不是唯一入口；上述专家页必须继续保留。

### 2.2 API 与应用层

| 实体 | 当前状态 | 职责 |
| --- | --- | --- |
| `backend/src/routes/chat.ts` | 已开发并验收 | ChatBox 消息、SSE、确认和会话 |
| `backend/src/routes/portfolioBacktest.ts` | 已开发并验收 | 回测、review、Operation artifact 和 13-18 audit 输出 |
| `backend/src/routes/strategy.ts` | 已开发并验收 | 红利低波候选、观察区间、rolling validation |
| `backend/src/routes/operation.ts` | 已开发并验收 | 任务与 artifact 追溯 |
| `backend/src/routes/dailyReview.ts` | 已开发并自动验收旧产品桶口径；穿透待修改 | 每日复盘、一键研究、工作流授权、调度和人工计划决定；新运行目标强制 allocation plan v4 |
| `backend/src/routes/relativeRotation.ts` | 已开发并自动验收 | 观察池、组合 RRG、研究运行和行业拥挤度 |
| `backend/src/routes/formalRelease.ts` | 已开发，业务 gate blocked | 正式 provider 授权、Benchmark 导入、签核和 review package 受控 API |
| `backend/src/routes/investmentWorkflow.ts` | 已开发并自动验收 | readiness、策略归属、策略运行和场景比较；不创建订单 |
| `backend/src/routes/price.ts` + `marketDataReliabilityService.ts` | 已开发并专项验收 | 聚合 provider 运行统计与 canonical freshness，输出 healthy/degraded/blocked、恢复动作和明确的非实时保证 |
| `backend/src/routes/llm.ts` + `llmRuntimeStatusService.ts` | 已开发并专项验收 | 区分 configured 与真实 available；将鉴权、配额、超时、网络和无效响应映射为稳定失败码，不泄露密钥或原始错误 |
| `backend/src/mcp/portfolioOAuthMetadata.ts` + `portfolioMcpOAuthService.ts` | 已开发并专项验收，公网部署待外部配置 | RFC 9728 protected-resource metadata、RS256/JWKS、issuer/audience/scope 校验及标准 401/403 challenge；不包含授权服务器或公网部署 |
| `PortfolioBacktestInputBuilder` | 已开发并验收 | 构建持仓、永久组合、全天候、红利低波和自定义输入 |
| `portfolioBacktestReviewService` | 已开发，签核能力不足 | 保存复核材料；不能创建订单 |
| `operationService` | 已开发并验收 | 持久化任务状态和 artifact refs |

### 2.3 回测、数据与 Gate

| 实体 | 当前状态 | 职责/缺口 |
| --- | --- | --- |
| `PortfolioBacktestEngine` | 已开发并验收 | 计算策略曲线、成本、收益与回撤；正式 release 决策由独立服务复核 |
| `portfolioBenchmarkService` | 已开发，formal trading blocked | 提供 price index、research proxy、free-source total return |
| `formalProviderIngestionService` | 已开发基础，已被正式链编排 | 红利低波 provider 导入；组合级正式证据由 `FormalDataProviderService` 和 point-in-time 服务治理 |
| `marketDataFreshnessService` | 已开发并进入 FTR-1 | 本地缓存 freshness 与正式时点门禁；当前冻结候选已通过，不能外推到任意新输入 |
| `market_bar_canonical` | 已开发 | 历史行情缓存和 evidence |
| `market_tradeability_daily` | 已开发 | 停牌/涨跌停/可交易性研究证据 |
| `DividendLowVolDaily` | 已开发 | 红利低波候选与研究级分红/质量证据 |
| `buildDataGovernanceAudit` | 历史内嵌实现，已由 FTR-1 服务链取代 | 当前正式链为 5216/5216、六时点 6/6 ready；新输入必须重新验证 |
| `buildBenchmarkQualificationAudit` | 历史内嵌实现，已由 FTR-2 服务链取代 | H00300 `trusted_total_return` 已通过冻结重放，不宣称商业授权 |
| `buildFormalValidationAudit` | 历史内嵌实现，已由 FTR-3 服务链取代 | 当前产品候选 5/6 窗口、53 路径，`wf-04` 失败保留 |
| `buildManualSignoffAudit` | 历史内嵌实现；正式签核仍 pending | A6 反馈草稿不可代替 `ManualSignoffRecord` |
| `buildExecutionIsolationAudit` | 历史内嵌实现，已由 FTR-5 服务链取代 | 隔离回归通过；paper/sandbox only，生产适配器 disabled |
| `buildReleaseGateAudit` | 历史内嵌实现，已由 FTR-6 provisional package 取代 | 28 个来源 artifact 已冻结；业务 release 仍因人工门禁 blocked |
| `AlipayOneClickReviewService` / `AlipayResearchWorkflowService` | 已开发并自动验收旧产品桶口径；穿透待修改 | 私有真实账户输入上的一键复核、持久化研究、调度与双窗口径；目标增加穿透预检和失败关闭 |
| `portfolioRelativeRotationService` / `relativeRotationResearchStudyService` | 已开发并自动验收 | 当前组合 RRG 与研究运行；研究结果不进入正式交易 |
| `sqliteWriterLock` | 已开发并回归 | SQLite 单写者租约、陈旧锁恢复和启动保护 |
| `PositionStrategyAssignmentService` | 已开发并自动验收，人工确认待执行 | 将同花顺轮动/红利资产与支付宝组合资产映射到默认策略；16 个真实持仓当前待确认 |
| `RotationVolatilityStrategyService` | 已开发并自动验收 | RRG + MACD + 均线 + 成交量，输出研究级波动交易网格 |
| `AlipayAllocationStrategy` | 已开发并自动验收目标合同；当前暴露输入需修改 | 年前高防御、年后永久组合的受控配置策略；目标只消费经济暴露快照 |
| `ScenarioComparisonService` | 已开发并自动验收 | 统一比较 actual/hold/follow_advice；带冻结 `fams.grid-strategy.v2` 时使用真实 canonical OHLC 逐日动态重算 |
| `pointInTimeGridSimulation` | 已开发并自动验收 | 逐日维护网格档位、父子激活、T+1、现金、仓位和费用；输出可见截止日、决策、事件、曲线与哈希 |
| `portfolioBacktest.ts` 读取缓存 | 已开发并专项验收 | 60 秒进程内 read-through cache；新持久化回测后失效；`latest-compatible` 先筛轻量候选再读取完整结果 |

上述运行可信能力的边界：本地专项通过只证明当前真实账户和测试环境中的预算、失败分类与协议合同；它不证明免费行情为实时 SLA，不证明 LLM 配额可用，也不证明 MCP 已部署到公网或已经完成人工 ChatGPT 连接。

### 2.4 基金穿透当前到目标实体

| 分层 | 当前实体与状态 | 目标实体 | 强关联交互 | 用户结果 |
| --- | --- | --- | --- | --- |
| 数据采集 | `alternativeAssetFactsetService.ts::parseLatestAssetAllocation` 已存在，只供估值研究 | `FundExposureSnapshotService` 未开发 | 解析官方/可信报告 -> 校验来源和日期 -> 追加不可变快照 | 能看到每只基金引用哪期报告 |
| 数据持久化 | 仅运行时 `bondRiskProxy.latestAllocation`，无调仓级持久化 | Prisma `FundExposureSnapshot` 未开发 | 原始比例、归一化比例、publishedAt、hash、confidence、evidenceRefs | 历史运行可按当时已知事实重放 |
| 领域计算 | `classifyAlipayBucket` / `buildAllocationPlanFromPositions` 已实现整只归桶 | `PortfolioExposureCalculator` 未开发 | 持仓金额 × 穿透向量 -> 逐持仓贡献 -> 四桶区间 | 红利低波不再被当成 100% 债券 |
| 运行快照 | 无统一经济暴露快照 | Prisma `PortfolioExposureSnapshot` 未开发 | 固定持仓、基金快照、政策版本、输入 hash 和阻断项 | 页面/ChatBox/MCP 数值一致 |
| 预检 | 一键工作流只检查标签分类 | `ExposurePreflightService` 未开发 | 检查 135 天、publishedAt<=asOf、80%～130%、来源、账户对账 | 数据不够时明确阻断，不给伪精确交易金额 |
| 策略 | `AllocationPolicyService` 已实现，输入为产品桶 | 修改为只以 `effectiveExposure` 判断偏离 | 偏离区间整体超过 ±3pp -> 交易向量模拟 -> 人工草案 | 3% 门槛与真实风险暴露一致 |
| API/MCP | 现有 allocation plan v3 和 MCP 复用旧结果 | allocation plan v4，`rebalanceDecisionBasis=effectiveExposure` | 工作流保存一次，多入口只读同一快照 | 可追溯模式、政策 hash 与证据 |
| 体验 | `Positions.tsx`/`DailyReviews.tsx` 仅显示产品桶 | 默认经济暴露、切换产品归类、下钻贡献与报告时点 | UI 不自行计算，只渲染 v4 | 用户能理解“买的产品”和“承担的风险”差异 |
| 历史研究 | `alipayPortfolioComparisonService.ts::bucketFromLabels` 使用产品桶 | LT-3 point-in-time 穿透，待历史快照覆盖审计后开发 | 每个调仓日只取当时已发布报告 | 覆盖不足时诚实显示旧口径，不冒充穿透回测 |

目标保持模块化单体，不新增微服务。详细口径、数据模型、阻断码和验收场景见 `FUND_EXPOSURE_LOOKTHROUGH_DESIGN.md`。

## 3. Formal Release Readiness 工程实现状态

以下应用/领域服务已在模块化单体内实现。表中的待办是外部数据或人工业务门禁，不是“服务文件尚未开发”：

| 目标实体 | 来源 | 输入 | 输出 | 状态 |
| --- | --- | --- | --- | --- |
| `FormalDataProviderService` | `formalProviderIngestionService` + free-source adapters | candidate、字段、日期范围、冻结用途上下文 | `FormalDataSnapshot` | 当前候选 FTR-1 point-in-time v2 已通过；只对冻结输入成立 |
| `PointInTimeDataProviderService` / `FreePointInTimeSnapshotService` | provider contract + 开源数据湖 | 六个冻结决策日、5,216 标的、直接历史状态和公告日截断 | 单日历史 universe、行情、状态、公告日前财务/分红、行业和 raw hash | 免费来源正式回填 6/6 ready；Tushare 路线保留但不再是当前前置依赖 |
| `FormalDataFreshnessPolicy` | `marketDataFreshnessService` | 市场日历、provider SLA、asOfDate | freshness decision | 工程已实现；当前冻结证据通过 |
| `FieldEvidenceValidator` | data governance builder | snapshot、coverage、evidenceRefs | FTR-1 gate result | 工程已实现；当前冻结证据通过 |
| `FormalBenchmarkService` | `portfolioBenchmarkService` + benchmark builder | benchmark snapshot、授权证据 | FTR-2 gate result | 工程已实现；H00300 trusted total-return provisional 通过，不宣称商业授权 |
| `FormalValidationService` | validation builder | A0-v2 candidate/profile、FTR-1-v2、FTR-2-v2、R1 六时点结果 | FTR-3 point-in-time v2 gate result | 正式链已通过：5/6 窗口、53 条动态路径、6/3/3 分组；人工模型复核 pending |
| `FTR-3R0 Point-in-time Data Gate` | `freePointInTimeSnapshotService.ts` + FREE-P1/R0/R1 scripts | 六个冻结决策点、5,216 标的开源湖、直接历史状态和公告日截断 | 历史覆盖/前视偏差/准入 artifact | 免费来源回填与独立验收 6/6 ready；不再依赖 Tushare token |
| `DeferredHumanReviewQueueService` | A0、FTR-1..5 artifact | 8 类证据引用、SHA-256、失败归属 | FTR-4 queue | 工程已实现；8 pending、0 approved |
| `HumanAcceptanceDraftService` + `/human-review-drafts/current` | FTR-6 provisional manifest + FTR-4 queue | 人类反馈、证据相对路径、乐观锁 revision | `.verification/private` A6 草稿 | 工程与 32/32 步配图工作台已验收；28 张证据图、4 张非证据操作示意；只生成草稿，不创建官方签核 |
| `ManualSignoffService` | review service + signoff builder | immutable artifacts、授权 reviewer context | FTR-4 signoff records | 工程已实现；正式签核仍 pending |
| `ExecutionIsolationService` | isolation builder + blocker | paper intents、runtime route | FTR-5 gate result | 工程已实现并通过；production disabled |
| `ReleaseGateService` / `FormalReleasePackageService` | release gate builder | FTR-1 至 FTR-5 结果 | review package | 工程已实现；业务 gate blocked |

`PortfolioBacktestEngine` 目标只负责输入重放、交易约束、成本、收益、回撤和策略结果，不再自行决定 provider 授权、人工签核或 release 状态。

## 4. 交互与依赖方向

```text
FamsChatBox / Backtest / DividendLowVol
  -> chat.ts / portfolioBacktest.ts / strategy.ts
  -> PortfolioBacktestInputBuilder
  -> PortfolioBacktestEngine
  -> FormalDataProviderService
  -> FormalBenchmarkService.qualificationAudit
  -> FormalValidationService
  -> DeferredHumanReviewQueueService（已实现，冻结 8 类证据引用、哈希和 rollbackStage）
  -> HumanAcceptanceDraftService（已实现，仅保存私有 A6 反馈草稿）
  -> ManualSignoffService
  -> ExecutionIsolationService
  -> ReleaseGateService
  -> operationService / 13-18 audit / HTML report
  -> Operations / Backtest / ChatBox explanation

Assets / Positions / RelativeRotation / DividendLowVol / Backtest / DailyReviews
  -> position.ts / investmentWorkflow.ts / investmentPolicy.ts / backtest.ts / dailyReview.ts
  -> InvestmentPolicyVersion / InvestmentPolicyAssetOverride / InvestmentPolicyEvaluationSnapshot
  -> InvestmentPolicyService（草案、显式激活、真实持仓评估、新增风险容量）
  -> PositionStrategyAssignmentService
  -> RotationVolatilityStrategyService / DividendLowVolStrategyService / AlipayAllocationStrategy
  -> InvestmentPolicyService.getBuyCapacity（轮动网格 + 红利人工草案新增风险门禁）
  -> ScenarioComparisonService
  -> Operation / WF audit artifacts
  -> ChatBox / expert pages / DailyReviews explanation

支付宝仓位穿透新运行（目标，尚未开发）
  -> 已确认账户总额 / PositionSnapshot
  -> FundExposureSnapshotService -> FundExposureSnapshot
  -> ExposurePreflightService（来源/时点/覆盖/账户对账）
  -> PortfolioExposureCalculator -> PortfolioExposureSnapshot
  -> AllocationPolicyService（仅 effectiveExposure + uncertainty）
  -> AlipayOneClickReviewService / AlipayResearchWorkflowService
  -> allocation plan v4 / Operation artifact
  -> Positions / DailyReviews / ChatBox / Portfolio MCP
```

依赖规则：

- `ReleaseGateService` 只消费 gate result，不调用外部 provider，不重新计算回测。
- `ManualSignoffService` 只允许授权用户写入，不接受 LLM/Agent 自签核。
- provider secret 只存在于服务配置，不进入 DTO、日志和 artifact。
- 前端只显示 gate 结果和可执行的恢复动作，不根据 UI 状态自行推导交易权限。
- 任一入口都必须读取同一交易边界合同。
- 场景比较只消费已声明的数据与冻结策略 artifact；无冻结版本时继续阻断，禁止把保存建议回放冒充逐日动态模拟。
- 统一投资政策先识别组合外备用现金，再以首次草案 `50/30/20` 管理三类策略预算；目标与用户警示区间只产生告警，不自动再平衡。
- 活动投资政策不可原地修改；单标的覆盖必须绑定草案版本和审计理由。单标的或行业容量耗尽时只阻断新增买入研究草案，不自动卖出现有仓位。
- 每用户同时最多一份草案和一份活动政策；激活、旧版替换与评估快照必须在同一事务中完成。
- 全局行业上限与红利低波专属行业上限分别计算；缺行业事实时不做“未分类行业”伪聚合，并阻断该标的的新增风险。
- 当前支付宝高防御/永久组合合同在用户显式激活统一政策前继续生效；投资政策激活不解锁任何交易权限。
- 新工作流的 `AllocationPolicyService` 只消费已保存的 `PortfolioExposureSnapshot`，不得直接抓取外部基金页面，也不得由标签推断混合基金成分。
- `FundExposureSnapshotService` 只负责事实取得与 as-of 选择，不决定目标权重或交易；`PortfolioExposureCalculator` 必须是无外部 I/O 的可复算纯计算器。
- 账户现金与基金内部现金语义分离；基金内部现金只保存原始证据，不占用四资产策略中的可调度现金目标。
- v3 历史结果只读并标记 `product_bucket_legacy`；新运行无法生成 v4 时失败关闭，不允许静默降级。

## 5. 状态演进关系

```text
S0-S8 accepted + FTR services implemented
  -> A0 provider/benchmark authorization and candidate set frozen
  -> A1 FTR-1 formal data automated checks
  -> A2 FTR-2 benchmark automated checks
  -> A3 FTR-3 point-in-time v2 validation (5/6, automated pass, human review pending)
  -> A3R0A open-source source feasibility (live probes complete)
  -> A3R0B open-source batch adapter and full backfill (complete)
  -> A3R0C six-date point-in-time backfill (complete, 6/6 ready)
  -> A3R1 redesigned candidate and validation rerun (complete)
  -> A4 FTR-5 execution isolation regression, production disabled
  -> A5 provisional review package + DeferredHumanReviewQueue
  -> A6 one consolidated human acceptance batch
  -> A7 final formal-release review package
  -> separate future production-unlock stage

WF-0..WF-8 documented automated scope (complete, PRD 19/20)
  -> frozen-strategy point-in-time dynamic replay (automated accepted)
  -> LT-0 基金穿透合同冻结（文档已完成，待审查）
  -> LT-1 不可变基金配置快照与纯计算器（未开发）
  -> LT-2 工作流、v4、调仓向量与 MCP 强制接入（未开发）
  -> LT-3 双口径 UI 与历史 point-in-time 边界（未开发）
  -> concentrated human correction/assignment/UX review (pending, final 1/20)
  -> PRD traceability rerun（原 UX 需达到 20/20，穿透 DPR-031..035 需达到 5/5，方可声明全完成）
```

自动化目标状态：

```text
batchHumanReviewReady=true before A6
finalFormalReleaseReviewPackageReady=true only after A6 passes
releaseApprovalStatus=pending_human_approval for separate production unlock
productionAdapterEnabled=false
formalTradingUnlocked=false
autoTradeUnlocked=false
canCreateOrder=false
orderCreateAllowed=false
```

## 6. 风险与技术路线

| 风险 | 影响 | 采用路线 | 未采用路线及原因 |
| --- | --- | --- | --- |
| 正式 provider 或授权不可获得 | FTR-1 不能通过 | 免费源继续研究，正式 gate 保持 blocked | 伪装为 official 会造成虚假验收 |
| 官方 total-return benchmark 不可获得 | FTR-2 不能通过 | 允许经授权复核的 trusted benchmark | research proxy 不能用于 formal pass |
| 统计结果长期不足 | FTR-3 不能通过 | v2 已通过 5/6，但 `wf-04` 失败继续保留并进入人工模型复核 | 降低阈值、挑选窗口或替换 benchmark 只为判绿不可接受 |
| 历史 point-in-time 数据不足 | 候选重构会产生前视/幸存者偏差 | 六个冻结决策点分别补历史 universe、公告日前事实、状态、行情和快照，全部 >=80% 后才编码策略 | 用 2026-09 当前 8 只回填过去不可接受 |
| 多角色签核打断自动化开发 | 无法连续完成 A1-A5 | 先冻结 provisional artifact，A6 集中签核；失败按依赖图打回 | 自动签核或删除人工 gate 不允许 |
| 生产订单风险 | 真实资金风险 | 生产适配器保持 disabled | 在同阶段启用会把评审与执行混在一起 |
| 引擎职责过重 | 维护和测试耦合 | 模块化单体内拆服务 | 立即微服务化扩大风险且不关闭 blocker |
| 静态 advice 冒充历史动态 advice | 产生前视偏差和虚假回测 | 已实现冻结策略、逐日输入、每日决策、未来数据不变性和 artifact hash；无版本 Advice 继续阻断 | 用当前建议回填整个历史区间不可接受 |
| 持仓策略归属误判 | 错误策略作用于真实资产 | 自动建议 + 人工逐持仓确认；确认前保持 pending | 根据账户来源直接永久写死归属不可接受 |
| 混合基金整只归入单一资产桶 | 四资产比例、3pp 门槛和交易金额方向错误 | 产品归类与经济暴露双口径；调仓只认不可变穿透快照 | 继续用标签或名称推断成分不可接受 |
| 季报滞后被伪装为实时暴露 | 点估计产生伪精确交易 | 135 天门槛、不确定区间和报告日期可见；区间跨线时零草案 | 隐藏报告期或由 LLM 补齐比例不可接受 |
| 历史穿透使用未来报告 | 回测前视偏差 | 仅取 `publishedAt <= rebalanceDate`；覆盖不足保持旧口径标签 | 用当前配置回填过去不可接受 |

## 7. 架构出门条件

人类必须能从文档和 drawio 回答：

1. 哪些实体已经存在，哪些只是引擎内嵌实现，哪些尚未开发。
2. 每个目标 Service 从哪个当前实体演进而来。
3. 用户从哪个页面触发、看见什么结果、在哪里追溯证据。
4. 每个 FTR gate 的机器门槛、集中人工门槛、证据失效规则和失败归属。
5. 为什么 release review ready 仍不等于正式交易 unlocked。
6. 为什么 WF-0..WF-8 自动通过仍不等于投资工作流 PRD 20/20，以及最后一项集中人工体验如何验收。
7. 为什么产品归类不能触发调仓、哪个实体计算经济暴露、数据不足时在哪一层阻断。
8. 为什么旧回测不能证明穿透策略，以及 LT-3 需要什么 point-in-time 数据才能出门。

无法回答任一问题，架构文档不得出门。
