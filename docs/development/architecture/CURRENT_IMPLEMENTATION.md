# FAMS 当前实现全景

本页是[顶层架构](../../FAMS_PLATFORM_TARGET_ARCHITECTURE.md)的当前实现正文，与[可缩放交互总图](fams-architecture-panorama.html)、[逐项源码清册](CURRENT_SOURCE_MAP.md)组成同一套设计。下列“已接线”只表示源码有调用路径；配置启用、生产部署、真实运行与策略资格要分别举证。生产和研究当前台账仍看[检查点](../../FAMS_PLATFORM_COORDINATION_CHECKPOINT.md)，本页不复制执行状态。

## P01｜前端壳、REST、MCP 和授权

- **入口**：`frontend/index.html → src/main.tsx → App.tsx → Layout/StrategyConflictGuard`，按资产、策略运行、研究、晋级、运维分路由。`navigation/strategyContext.ts` 分列展示、运行、历史链接。前端守卫不是服务端授权。
- **后端**：`backend/src/index.ts` 组成 Fastify、文档、健康、multipart、错误处理和业务路由，监听限制为 loopback。`platformWorkflowComposition.ts → platform/account-context/normalRegistration.ts → routes/platformWorkflow.ts` 受配置和运行条件约束，处理本机/浏览器会话、MCP 主体和固定账户。
- **传输**：区分 `/api/v1/mcp`、通用 stdio/streamable HTTP、组合 `portfolio{Stdio,Http}.ts`、OAuth/Token CLI、平台 `mcpServer/normalStdioProxy`。组合 HTTP `/mcp` 由开关控制；根 `mcp/*.json` 为发布描述，非客户实际注册证明。
- **安全落点**：宿主或会话、用途、账户、对象、版本、事务，不把 loopback 当万能鉴权。正常查询/草稿不加人批，金融状态变化才走适用确认，接口不提供自动下单权。事故隔离在目标架构独立说明。

## P02｜资产、仓位、交易和组合账本

`Dashboard/Assets/Positions/Transactions → routes/{asset,template,position,transaction,portfolio,tag}.ts → services/{asset,position,transaction,portfolio}`。持久实体为 `Asset/Position/Transaction/Portfolio/PortfolioAllocation/PositionSnapshot/DailySnapshot` 等。资产定义、数量、已发生交易、历史快照和组合归属分列；录入、模板、标签不授策略资格。事实供风险、绩效、计划及对账消费；研究不另造一套真实资产账。参见[核心数据模型](../../CORE_DATA_MODEL_ERD.md)，99 个当前 Prisma 模型以清册为准。

## P03｜行情、技术、筛选、估值和基金穿透

- `StockAnalysis/FundDetail/Analysis → routes/{price,stock,fund,analysis}.ts → services/{market-data,price,technical,screener,valuation,analysis}`。从原始/标准化行情，经交易日时效、覆盖、可交易性、来源健康形成证据；`MarketBarRaw/MarketBarCanonical/MarketDataCoverage/MarketFeatureDaily/StockFactSetCache` 等支持追溯。
- `analysis.ts → valueAssessmentService.ts → ValuationCards.tsx`：股票以 PE/PB 和同业证据做相对估值，结合质量、成长和财务风险；基金、债券、黄金、现金走净值、风险、宏观代理或流动性事实集，不叫统一公允价格模型，缺证据可以返回 unknown。 `fundExposureSnapshotService.ts` 和 `FundExposureSnapshot/PortfolioExposureSnapshot` 用于风险归类与穿透。
- `routes/sinaUsMarketData.ts → sinaUsMarketDataService.ts` 是单独的 QQQ/SPY 日行情读取面，不是 P06 封存结果 API，也不证明执行行情资格。[行情设计](../../MARKET_DATA_SERVICE_DESIGN.md) · [穿透设计](../../FUND_EXPOSURE_LOOKTHROUGH_DESIGN.md)。

## P04｜RRG、行业拥挤与行业 ETF

- `RelativeRotation.tsx/RelativeRotationResearchWorkbench.tsx/RotationChart.tsx → routes/relativeRotation.ts → relativeRotation{Service,UniverseService,ResearchStudyService}.ts`。持仓/自选、同市场基准、序列刷新、研究组分开；数据包括 `RelativeRotationPoint/RelativeRotationWatchlist*/RelativeRotationResearchStudy*`。样本不足、不可比或老化明确展示。
- `IndustryCrowdingWorkbench.tsx → industryCrowdingService.ts → IndustryCrowdingBoard/IndustryCrowdingDaily/IndustryCrowdingMarketDaily`，另有补数调度；拥挤数据不是轮动下单信号。
- `industryEtfRegistry.ts → industryEtfRotationBacktestService.ts → trend/guarded RRG 回测`。历史模型含相对趋势/动量、象限、绝对趋势和仓位约束。图表能显示、样本内回测、独立验证、同花顺核心仓资格分别判定。[RRG 自选规格](../../RRG_WATCHLIST_PRD.md) · [历史 RRG 模型](../../research/legacy-notes/industry-etf-guarded-rrg-strategy-v1.md)。

## P05｜历史回测、已存结果与实仓绩效

| 路径 | 代码与数据 |
| --- | --- |
| 新回测 | `Backtest.tsx → routes/{backtest,portfolioBacktest}.ts → portfolioBacktestInputBuilder/portfolioBacktestEngine/portfolioBenchmarkService`，配合 Operation 记录进度。区分输入、基准、费用假设、`Backtest/BacktestResult/TradeSignal`；部分专有研究另存封存产物。 |
| 历史读回 | `ResearchHistoryWorkspace.tsx` 和各策略查看器按 run ID 或固定制品还原结果；重连或查询不等于重新计算。候选归档读取路由和值的作用域分别验。 |
| 实仓绩效 | `ActualPerformance.tsx → actualPerformanceService.ts`／账户平台读模型，使用已确认的账户、来源、币种和区间，不从虚拟账、研究曲线或组合基准倒推。 |

沪深300价格指数不冒充全收益；来源代理、费用、假设可追溯。[回测研究标准](../../PORTFOLIO_BACKTEST_RESEARCH_STANDARD.md) · [组合回测计划](../../PORTFOLIO_STRATEGY_BACKTEST_PLAN.md)。

## P06｜五策略研究与美股股指

| 研究域 | 代码接线及判断边界 |
| --- | --- |
| 永久组合 | `alipayResearchWorkflowService.ts` 区分新比较运行与 `loadStudy` 存档回读；10/30/30/30 是长期目标，不是自动切换。 |
| 行业 ETF | P04 的 RRG、拥挤和行业 ETF 回测是不同模块；有结果不等于经济门槛通过。 |
| 红利低波 | `routes/researchDividendLowVolV{2,3}.ts`、`backend/src/research/dividend-low-vol-stock-v3` 与对应脚本。点时成员、行业、财务、价格及公司行动分开；前向影子与实际账户隔离。 |
| 龙头个股 | `EquityGridResearchResults.tsx`、`backend/src/research/equity-leader-grid-backtest`、`backend/scripts/research/{policy-cycle-leader,equity-leader-grid-backtest}`。还有独立 `frontend/research-results.html → researchResultsMain.tsx` 和 `scripts/leader-results-http-bridge.mjs`。政策周期、历史网格回放与结果发布不互相代替。 |
| 美股股指 QQQ | `App.tsx:/strategy-research/us-index → qqq-app-integration/UsIndexResearchPage.tsx → /api/qqq-fixed/identity → qqq-sealed-preview.mjs`。固定 API 是 Vite 封存读取，不是主 Fastify API，不重算。独立 `qqq-research/main.tsx`、`qqq-six-chart/main.tsx` 和 `six_chart/server.mjs` 是另外的查看器/研究宿主。 |

**股指不是一个图表。** 在总图选择“五策略隔离研究”或“历史回测与结果页”。[纳指移交](../../nasdaq_codex_handoff/HANDOFF.md) · [回测协议](../../nasdaq_codex_handoff/docs/05_BACKTEST_PROTOCOL.md)。NDX 价格指数、XNDX 全收益、QQQ 模拟交易腿、SPY 对照、QQQM 整股可行性分开。实际股指研究工具位于 `backend/scripts/research/qqq-research`，包括冻结运行、封存包装、六图、纸上状态机；主页面另有固定 E0–E3 入场研究。固定配置有买持、SMA200、滞回、波动仓位、S0–S2 网格/退出及现金/SPY 对照；没有证据把这些配置各自认成现役策略、生产订单或与沪深300及 RRG 合并。

## P07｜目录、策略晋级、前向观察与发布资格

`StrategyPromotion.tsx`、`routes/{strategy,assetStrategyRoutes,formalRelease}.ts` 和 `platform/strategy-release/{reader,readiness,validate}.ts` 分别处理目录版本、角色、研究准入与产品呈现。`c4ForwardShadowRunService.ts → forwardShadowVirtualEngine.ts → ForwardShadow{Run,Observation,Portfolio,VirtualExecution,NavSnapshot}` 是模拟账；不更新真实交易。正式证据层含来源授权、点时数据、候选集、验证、复核签字和打包。G0–G8 见[五策略晋级合同](../../FIVE_STRATEGY_RESEARCH_PROMOTION_PATH.md)，研究通过、可用人工计划、运行发布与正式交易权限须分开。

## P08｜政策、过渡、仓位与计划

`InvestmentPolicy.tsx/StrategyWorkspace.tsx/SbTransitionPolicyEditor.tsx → routes/{investmentPolicy,investmentWorkflow,platformWorkflow}.ts → allocationPolicyService/portfolioAllocationPlanService/twoStrategyApplicationService → account-context`。政策版本、过渡目标、份额切片、当期计划、预留、确认和事务各有实体。支付宝仓位接永久组合，同花顺候选只管合格核心，原波动切片独立但共享现金和可卖约束；港美股只接合格政策/证据。未到账不计可用，不跨户预支，不把迁移归属当成交。

## P09｜复盘、波动、采集与执行事实

`DailyReviews.tsx` 和采集组件 → `routes/{dailyReview,capture,tradeLedger,portfolioExecution}.ts → dailyReviewWorkflowService/volatilityWorkflowService/volatilitySleeveService/tradeLedgerService/planExecutionService`。复盘、建议、网格草稿、截图识别、外部委托、已成交、结算和对账分状态。主要持久实体是 `DailyReviewRun/Advice*/Grid*/ScreenshotCapture*/ExternalOrderObservation/TradeIngestion*/TradeReconciliationRun/ExternalFundLedgerEntry`。截图不是成交，条件单不是已转资现金，手工计划不是券商指令。

## P10｜任务、告警、完整性和调度

`Operations/Alerts → routes/{operation,alert}.ts → operationService/factsetRefreshScheduler/services/{alert,integrity,runtime}`。`Operation/OperationTask/SchedulerLease/AlertRule/AlertEvent` 对应运行、租约、进度、工件、回退、取消和告警。启动获取 writer、初始化 Prisma、有限恢复中断任务，然后启动行情事实、日复盘、支付宝研究、券商提醒、拥挤补数、V3 影子和备份。读取可能推进过期任务，必须按真实副作用审查；退役识别与全局 B 证据不从源码推断。

## P11｜Chat、External Brain、Agent、浏览器扩展

`agents/router.ts`、`workflow/router.ts`、`routes/{llm,chat,externalBrain}.ts` 分别承接 Agent、流程、会话/流式工具确认、来源/问答/trace/graph；由对应 services 支持。 `frontend/src/services/pxExternalBrainBridge.ts` 对接独立 `packages/fams-v2-px-extension` 的 background、sidepanel、workspace 和 FAMS adapter。扩展已打包、连接已启用、业务已授权是分开的验证结论。对话文本和事实、执行凭据不互相替代。

## P12｜部署、独立宿主与维护

| 形态 | 接线和边界 |
| --- | --- |
| 桌面与现役宿主 | `scripts/install-fams-desktop-shortcut.ps1`、`start-fams.{ps1,sh}` → 环境边界、生命周期、控制器、`fams-platform-backend.mjs` → 安装制品与 Vite preview。不同于开发服务器，不能用 Git 工作区推断安装状态。 |
| 数据恢复及发布执行 | Prisma/SQLite writer、备份和恢复 CLI、`fams-task-recovery-*`、发布安全 tooling。代码和配置回退不等于回滚账本，生产/开发/研究路径不共享写库。 |
| 独立行情和研究 | 根 `server.py` 是独立 FastAPI/AkShare 宿主，不能从主后端 loopback 限制推断它的宿主边界。QQQ/龙头研究另有 controller/bridge；`backend/scripts/research` 中的数据准备、回放、验证、包装不自动编入现役。 |

## P13｜FIVD-R 投资估值、纪律与回放模型（Five-D）

正式名是 **FAMS Investment Valuation, Discipline & Replay Model**，是横跨事实、估值、建议、研究和风控的模型体系，不是 P03 单一估值卡，也不是五策略之和。总图的“FIVD-R 分析与建议”流程展示它与仓位、研究及准入的连接。[原模型分解](../../fams_analysis_advice_core_docs/02_Model_Architecture_FIVD_R.md)含八个模块，后增数据缺口、能力状态/交易门和验证失败分类；[阶段验收审计](../../fams_analysis_advice_core_docs/34_FIVD_R_Phase23_27_Trade_Readiness_Gated_Execution_Audit.md)保留当时的验证与限制。现状见以下源码映射，不把历史审计等同现场结论。

| 模型环节 | 当前源码和数据流 | 边界 |
| --- | --- | --- |
| 分析入口、证据门和修复 | `Analysis.tsx → analysisService.ts（前端） → /api/v1/analysis/fivd-r*`；后端 `routes/analysis.ts → services/analysis/analysisService.ts`。资产身份、覆盖/时效与基本面事实映射成 `dataGapSummaryService.ts` 缺口和 `dataGapRemediationService.ts` 计划；按用途用 Operation 跟踪刷新与复验。 | 缺失、不适用、过期、口径冲突不互相替代。健康检查能报告 FIVD-R 刷新状态，不意味着建议可用。 |
| 估值、预期收益和交易纪律 | 后端 `analysisService.ts` 的持仓分析与候选评分，结合 `valueAssessmentService.ts`、`alternativeAssetFactsetService.ts` 与 `alternativeAssetHistoryBackfillService.ts`；模型返回证据、区间和约束。 `positionAdviceService.ts` 消费建议约束，`dividendLowVolFivdRAdapter.ts` 提供红利候选适配。 | 不把模型区间当可承诺收益；股票/基金/黄金等采用不同事实链，适配候选不自动影响底仓、波动仓或发布资格。 |
| 能力、动作及确认 | `fivdRCapabilityState.ts`、`fivdRProhibitedActions.ts`、`FivdRStatusBanner.tsx`；API 有观察、风险提示、候选研究及 `manual-trade-draft`。 | 草稿、审批、可建议和真实外部成交分开；已有模型能力不授权发送订单。 |
| 回放、调校、干预及审计 | `analysisService.ts` 的 snapshot、validation report/retest、infrastructure audit 与 `fivdRInterventionService.ts` 链式复核；关联 `FivdRInterventionReview`、`PositionAdviceCache`、`InvestmentResearchSnapshot` 和 Operation。 | 历史回放、失败分类、人工解释和模型调校不是自动晋级。Champion–Challenger 为原合同的治理设计，不据此声称现役存在自动切换。 |

**FIVD-R 的边界与修正方向。** 持仓建议读取估值并取最近的扫描/锦标赛验证结果；当前查询不按标的、策略版本或用途筛选。无可用通过结果时，当前建议将增减仓降为观察。每日复盘使用并展示这份建议；同花顺网格仍有自己的对账、额度、策略版本与草案安全检查，未证 FIVD-R 直接放行网格。红利候选 API 输出 FIVD-R 格式，不等于调用统一评分引擎或正式晋级。未证永久组合、通用回测和正式晋级以它为统一前置。

目标先在隔离夹具或已获准封存输入中完成红利低波候选的只读证据试点：引用须匹配标的、策略版本、数据时点和用途；缺失、过期或不匹配返回明确原因。对照证明不改变回测参数、晋级、网格草案、额度或交易状态，再沿 S-C/S-E 审议后续可选消费。替代验证前不撤现有降级，也不在仓位或波动恢复中新增 FIVD-R 前置。

**验证与授权。** 总图独立展示 [日常一次确认](../../FAMS_LOCAL_CONFIRMATION_POLICY.md)、[受影响工程验证](../../DEVELOPMENT_AND_ACCEPTANCE_WORKFLOW.md#6-test-strategy)、[精确发布及事故隔离](../RECOVERY_SIMPLIFICATION_AUDIT_20261209.md)。只读和未生效预览不加人批，生效交易事实或政策须确认差异且保留同户、版本和资金约束；GET 仍按实际副作用判断。工程复用未失效证据；发布才查现场目标、差量和回退；事故保护须另证新任务成功、旧对象未变、同 ID 读回和已确认事实保全。合成证据不代表已安装。

**维护验收。** 新入口、新接口、新模型及跨域调用变化，先归到对应 P 平面，再运行 `node docs/development/architecture/build-source-map.mjs`。`--check` 可发现文档清册与已扫描源码的差异。清册覆盖两棵 src 树并标注固定独立入口；不扫描业务数据、已编译制品、历史 staging、外部仓和机器部署状态。没有源码映射的历史业务要求只作历史/目标，不涂成已实现。
