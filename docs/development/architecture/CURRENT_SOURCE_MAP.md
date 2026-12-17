# 当前源码映射清册（生成）

从仓库工作区的源码生成。分类对应[架构平面](CURRENT_IMPLEMENTATION.md)。不读取业务库、不证明安装、启用或任务已经成功。遇到未归类的直接入口、服务目录或 Prisma 模型，生成器失败，先在架构上归属再更新清册。

## 前端路由
| 路由 | 页面或导航组件 | 平面 |
| --- | --- | --- |
| `/` | `Layout` | P01 |
| `(index)` | `Navigate` | P05 |
| `dashboard` | `Dashboard` | P02 |
| `user-guide` | `UserGuide` | P11 |
| `assets` | `Assets` | P02 |
| `positions` | `Positions` | P02 |
| `investment-policy` | `InvestmentPolicy` | P08 |
| `daily-reviews` | `DailyReviews` | P09 |
| `daily-reviews/:reviewId` | `DailyReviews` | P09 |
| `fund/:code` | `FundDetail` | P03 |
| `stock/:code` | `StockAnalysis` | P03 |
| `transactions` | `Transactions` | P02 |
| `analysis` | `Analysis` | P03 / P13 |
| `dividend-low-vol` | `DividendLowVol` | P06 |
| `relative-rotation` | `RelativeRotation` | P04 |
| `strategy-run` | `StrategyLanding` | P08 |
| `strategy-run/portfolio` | `StrategyWorkspace` | P08 |
| `strategy-run/dividend-low-vol-v3` | `StrategyWorkspace` | P08 |
| `strategy-run/:strategyId` | `UnknownStrategyRoute` | P08 |
| `strategy-research` | `ResearchLanding` | P06 |
| `strategy-research/equity-grid` | `EquityGridResearchResults` | P06 |
| `strategy-research/hk-us` | `StrategyWorkspace` | P08 |
| `strategy-research/us-index` | `UsIndexResearchPage` | P06 |
| `strategy-research/history` | `ResearchHistoryWorkspace` | P06 |
| `research-development` | `ResearchScopeNotice` | P06 |
| `strategy-promotion` | `StrategyPromotion` | P07 |
| `alerts` | `Alerts` | P10 |
| `operations` | `Operations` | P10 |
| `backtest` | `Backtest` | P05 |
| `actual-performance` | `ActualPerformance` | P05 |
| `portfolio-comparison` | `Navigate` | P05 |
| `portfolios` | `Navigate` | P05 |
| `*` | `UnknownRoute` | P01 |

## 后端入口
直接注册前缀不等于暴露权限；还有健康/文档宿主路由及组合根内部子路由。
| 前缀 | 注册实体 | 平面 | 接线状态 |
| --- | --- | --- | --- |
| `/api/v1/assets` | [assetRoutes](../../../backend/src/routes/asset.ts) | P02 | 启动组合根登记 |
| `/api/v1/assets` | [templateRoutes](../../../backend/src/routes/template.ts) | P02 | 启动组合根登记 |
| `/api/v1/positions` | [positionRoutes](../../../backend/src/routes/position.ts) | P02 | 启动组合根登记 |
| `/api/v1/transactions` | [transactionRoutes](../../../backend/src/routes/transaction.ts) | P02 | 启动组合根登记 |
| `/api/v1/portfolios` | [portfolioRoutes](../../../backend/src/routes/portfolio.ts) | P02 | 启动组合根登记 |
| `/api/v1/analysis` | [analysisRoutes](../../../backend/src/routes/analysis.ts) | P03 / P13 | 启动组合根登记 |
| `/api/v1/backtest` | [backtestRoutes](../../../backend/src/routes/backtest.ts) | P05 | 启动组合根登记 |
| `/api/v1/portfolio-backtest` | [portfolioBacktestRoutes](../../../backend/src/routes/portfolioBacktest.ts) | P05 | 启动组合根登记 |
| `/api/v1/formal-release` | [formalReleaseRoutes](../../../backend/src/routes/formalRelease.ts) | P07 | 启动组合根登记 |
| `/api/v1/alerts` | [alertRoutes](../../../backend/src/routes/alert.ts) | P10 | 启动组合根登记 |
| `/api/v1/operations` | [operationRoutes](../../../backend/src/routes/operation.ts) | P10 | 启动组合根登记 |
| `/api/v1/prices` | [priceRoutes](../../../backend/src/routes/price.ts) | P03 | 启动组合根登记 |
| `/api/v1/stocks` | [stockRoutes](../../../backend/src/routes/stock.ts) | P03 | 启动组合根登记 |
| `/api/v1/strategy` | [strategyRoutes](../../../backend/src/routes/strategy.ts) | P07 | 启动组合根登记 |
| `/api/v1/relative-rotation` | [relativeRotationRoutes](../../../backend/src/routes/relativeRotation.ts) | P04 | 启动组合根登记 |
| `/api/v1/external-brain` | [externalBrainRoutes](../../../backend/src/routes/externalBrain.ts) | P11 | 启动组合根登记 |
| `/api/v1/fund` | [fundRoutes](../../../backend/src/routes/fund.ts) | P03 | 启动组合根登记 |
| `/api/v1/tags` | [tagRoutes](../../../backend/src/routes/tag.ts) | P02 | 启动组合根登记 |
| `/api/v1/daily-reviews` | [dailyReviewRoutes](../../../backend/src/routes/dailyReview.ts) | P09 | 启动组合根登记 |
| `/api/v1/captures` | [captureRoutes](../../../backend/src/routes/capture.ts) | P09 | 启动组合根登记 |
| `/api/v1/investment-workflow` | [investmentWorkflowRoutes](../../../backend/src/routes/investmentWorkflow.ts) | P08 | 启动组合根登记 |
| `/api/v1/investment-workflow` | [assetStrategyRoutes](../../../backend/src/routes/assetStrategyRoutes.ts) | P07 | 启动组合根登记 |
| `/api/v1/investment-policy` | [investmentPolicyRoutes](../../../backend/src/routes/investmentPolicy.ts) | P08 | 启动组合根登记 |
| `/api/v1/trade-ledger` | [tradeLedgerRoutes](../../../backend/src/routes/tradeLedger.ts) | P09 | 启动组合根登记 |
| `/api/v1/portfolio-execution` | [portfolioExecutionRoutes](../../../backend/src/routes/portfolioExecution.ts) | P09 | 启动组合根登记 |
| `/api/v1/research/dividend-low-vol-v2` | [researchDividendLowVolV2Routes](../../../backend/src/routes/researchDividendLowVolV2.ts) | P06 | 启动组合根登记 |
| `/api/v1/research/dividend-low-vol-v3` | [researchDividendLowVolV3Routes](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 | 启动组合根登记 |
| `/api/v1/market-data/sina-us` | [sinaUsMarketDataRoutes](../../../backend/src/routes/sinaUsMarketData.ts) | P03 | 启动组合根登记 |
| `/api/v1/mcp` | [mcpRouter](../../../backend/src/mcp/index.ts) | P01 | 启动组合根登记 |
| `(内部前缀／无前缀)` | [portfolioMcpOAuthMetadataRouter](../../../backend/src/mcp/portfolioOAuthMetadata.ts) | P01 | 启动组合根登记 |
| `/api/v1/auth` | [authRoutes](../../../backend/src/routes/auth.ts) | P01 | 启动组合根登记 |
| `/mcp` | [publicPortfolioMcpHttpRouter](../../../backend/src/mcp/portfolioHttp.ts) | P01 | 受配置开关控制 |
| `/api/v1/agents` | [agentRouter](../../../backend/src/agents/router.ts) | P11 | 启动组合根登记 |
| `/api/v1/workflows` | [workflowRouter](../../../backend/src/workflow/router.ts) | P11 | 启动组合根登记 |
| `/api/v1/llm` | [llmRoutes](../../../backend/src/routes/llm.ts) | P11 | 启动组合根登记 |
| `/api/v1/chat` | [chatRoutes](../../../backend/src/routes/chat.ts) | P11 | 启动组合根登记 |
| (平台组合根) | [backend/src/routes/platformWorkflow.ts](../../../backend/src/routes/platformWorkflow.ts) | P08 | 通过应用组合根，受启动条件约束 |

### 静态 HTTP 处理点
只列源码中显式的字符串路径，路径为文件局部声明；结合上表前缀读取。动态注册、宿主插件和选配代码若未逐行解析，仍在组/源码索引中定位。这里不是已启用路由表。
| 方法 | 局部路径 | 注册文件和行 | 平面 |
| --- | --- | --- | --- |
| `GET` | `/` | [asset.ts:8](../../../backend/src/routes/asset.ts) | P02 |
| `GET` | `/export` | [asset.ts:30](../../../backend/src/routes/asset.ts) | P02 |
| `GET` | `/:id` | [asset.ts:43](../../../backend/src/routes/asset.ts) | P02 |
| `POST` | `/` | [asset.ts:52](../../../backend/src/routes/asset.ts) | P02 |
| `PUT` | `/:id` | [asset.ts:58](../../../backend/src/routes/asset.ts) | P02 |
| `PATCH` | `/:id` | [asset.ts:64](../../../backend/src/routes/asset.ts) | P02 |
| `DELETE` | `/:id` | [asset.ts:71](../../../backend/src/routes/asset.ts) | P02 |
| `POST` | `/parse` | [asset.ts:78](../../../backend/src/routes/asset.ts) | P02 |
| `POST` | `/import` | [asset.ts:89](../../../backend/src/routes/asset.ts) | P02 |
| `GET` | `/resolve` | [asset.ts:116](../../../backend/src/routes/asset.ts) | P02 |
| `GET` | `/template` | [template.ts:6](../../../backend/src/routes/template.ts) | P02 |
| `GET` | `/` | [position.ts:103](../../../backend/src/routes/position.ts) | P02 |
| `POST` | `/manual-buy` | [position.ts:108](../../../backend/src/routes/position.ts) | P02 |
| `GET` | `/allocation-plan/:userId` | [position.ts:115](../../../backend/src/routes/position.ts) | P02 |
| `POST` | `/allocation-policy/:userId/confirm-permanent` | [position.ts:120](../../../backend/src/routes/position.ts) | P02 |
| `GET` | `/:id/sleeves` | [position.ts:143](../../../backend/src/routes/position.ts) | P02 |
| `POST` | `/:id/sleeves/activate` | [position.ts:149](../../../backend/src/routes/position.ts) | P02 |
| `POST` | `/:id/sleeves/transfer` | [position.ts:161](../../../backend/src/routes/position.ts) | P02 |
| `GET` | `/:id/sleeves/ledger` | [position.ts:178](../../../backend/src/routes/position.ts) | P02 |
| `GET` | `/:id` | [position.ts:189](../../../backend/src/routes/position.ts) | P02 |
| `POST` | `/` | [position.ts:195](../../../backend/src/routes/position.ts) | P02 |
| `PUT` | `/:id` | [position.ts:203](../../../backend/src/routes/position.ts) | P02 |
| `PATCH` | `/:id` | [position.ts:211](../../../backend/src/routes/position.ts) | P02 |
| `DELETE` | `/:id` | [position.ts:220](../../../backend/src/routes/position.ts) | P02 |
| `DELETE` | `/` | [position.ts:228](../../../backend/src/routes/position.ts) | P02 |
| `POST` | `/save` | [position.ts:239](../../../backend/src/routes/position.ts) | P02 |
| `POST` | `/sync` | [position.ts:250](../../../backend/src/routes/position.ts) | P02 |
| `POST` | `/:id/close` | [position.ts:259](../../../backend/src/routes/position.ts) | P02 |
| `POST` | `/refresh-prices` | [position.ts:267](../../../backend/src/routes/position.ts) | P02 |
| `GET` | `/targets/:userId` | [position.ts:275](../../../backend/src/routes/position.ts) | P02 |
| `PUT` | `/targets/:userId/:tag` | [position.ts:280](../../../backend/src/routes/position.ts) | P02 |
| `GET` | `/:id/analysis` | [position.ts:289](../../../backend/src/routes/position.ts) | P02 |
| `GET` | `/by-tag/:userId` | [position.ts:295](../../../backend/src/routes/position.ts) | P02 |
| `GET` | `/` | [transaction.ts:31](../../../backend/src/routes/transaction.ts) | P02 |
| `POST` | `/` | [transaction.ts:45](../../../backend/src/routes/transaction.ts) | P02 |
| `PUT` | `/:id` | [transaction.ts:64](../../../backend/src/routes/transaction.ts) | P02 |
| `DELETE` | `/:id` | [transaction.ts:70](../../../backend/src/routes/transaction.ts) | P02 |
| `POST` | `/import` | [transaction.ts:76](../../../backend/src/routes/transaction.ts) | P02 |
| `GET` | `/` | [portfolio.ts:5](../../../backend/src/routes/portfolio.ts) | P02 |
| `POST` | `/` | [portfolio.ts:10](../../../backend/src/routes/portfolio.ts) | P02 |
| `GET` | `/analysis` | [portfolio.ts:15](../../../backend/src/routes/portfolio.ts) | P02 |
| `GET` | `/fivd-r` | [analysis.ts:12](../../../backend/src/routes/analysis.ts) | P13 |
| `GET` | `/fivd-r/summary` | [analysis.ts:22](../../../backend/src/routes/analysis.ts) | P13 |
| `POST` | `/fivd-r/refresh-operation` | [analysis.ts:29](../../../backend/src/routes/analysis.ts) | P13 |
| `POST` | `/fivd-r/candidates` | [analysis.ts:36](../../../backend/src/routes/analysis.ts) | P13 |
| `POST` | `/fivd-r/snapshots` | [analysis.ts:45](../../../backend/src/routes/analysis.ts) | P13 |
| `GET` | `/fivd-r/snapshots` | [analysis.ts:54](../../../backend/src/routes/analysis.ts) | P13 |
| `POST` | `/fivd-r/watch` | [analysis.ts:65](../../../backend/src/routes/analysis.ts) | P13 |
| `GET` | `/fivd-r/watch` | [analysis.ts:84](../../../backend/src/routes/analysis.ts) | P13 |
| `POST` | `/fivd-r/risk-alert` | [analysis.ts:115](../../../backend/src/routes/analysis.ts) | P13 |
| `POST` | `/fivd-r/validation-retest` | [analysis.ts:127](../../../backend/src/routes/analysis.ts) | P13 |
| `GET` | `/fivd-r/validation-report/latest` | [analysis.ts:135](../../../backend/src/routes/analysis.ts) | P13 |
| `POST` | `/fivd-r/asset-identity-resolution` | [analysis.ts:140](../../../backend/src/routes/analysis.ts) | P13 |
| `POST` | `/fivd-r/data-gap-remediation-plan` | [analysis.ts:149](../../../backend/src/routes/analysis.ts) | P13 |
| `POST` | `/fivd-r/data-gap-remediation-operation` | [analysis.ts:165](../../../backend/src/routes/analysis.ts) | P13 |
| `POST` | `/fivd-r/infrastructure-audit` | [analysis.ts:280](../../../backend/src/routes/analysis.ts) | P13 |
| `POST` | `/fivd-r/manual-trade-draft` | [analysis.ts:285](../../../backend/src/routes/analysis.ts) | P13 |
| `POST` | `/fivd-r/interventions` | [analysis.ts:293](../../../backend/src/routes/analysis.ts) | P13 |
| `GET` | `/fivd-r/interventions` | [analysis.ts:309](../../../backend/src/routes/analysis.ts) | P13 |
| `GET` | `/fivd-r/interventions/audit` | [analysis.ts:318](../../../backend/src/routes/analysis.ts) | P13 |
| `GET` | `/suggestions` | [analysis.ts:328](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `GET` | `/investment-suggestions` | [analysis.ts:334](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `GET` | `/investment-suggestions/search` | [analysis.ts:343](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `GET` | `/target-research` | [analysis.ts:352](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `POST` | `/target-research` | [analysis.ts:357](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `POST` | `/stock-screener` | [analysis.ts:362](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `GET` | `/holdings-research` | [analysis.ts:367](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `GET` | `/position-advice` | [analysis.ts:372](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `GET` | `/position-advice/:positionId` | [analysis.ts:380](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `GET` | `/value-assessments` | [analysis.ts:389](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `GET` | `/value-assessments/:positionId` | [analysis.ts:394](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `GET` | `/advice-summaries` | [analysis.ts:399](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `GET` | `/advice/:id` | [analysis.ts:406](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `POST` | `/trading-plan` | [analysis.ts:413](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `POST` | `/advice-actions/:id/execute` | [analysis.ts:419](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `POST` | `/advice-actions/:id/confirm-notional` | [analysis.ts:426](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `GET` | `/daily-snapshot` | [analysis.ts:439](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `GET` | `/risk` | [analysis.ts:445](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `GET` | `/portfolio` | [analysis.ts:451](../../../backend/src/routes/analysis.ts) | P03 / P13 |
| `GET` | `/strategies` | [backtest.ts:8](../../../backend/src/routes/backtest.ts) | P05 |
| `POST` | `/strategies` | [backtest.ts:14](../../../backend/src/routes/backtest.ts) | P05 |
| `POST` | `/run` | [backtest.ts:20](../../../backend/src/routes/backtest.ts) | P05 |
| `POST` | `/run-from-advice` | [backtest.ts:24](../../../backend/src/routes/backtest.ts) | P05 |
| `POST` | `/scenario-comparison` | [backtest.ts:28](../../../backend/src/routes/backtest.ts) | P05 |
| `GET` | `/scenario-comparison/point-in-time-sources` | [backtest.ts:44](../../../backend/src/routes/backtest.ts) | P05 |
| `GET` | `/grid-replay/sources` | [backtest.ts:49](../../../backend/src/routes/backtest.ts) | P05 |
| `POST` | `/grid-replay` | [backtest.ts:54](../../../backend/src/routes/backtest.ts) | P05 |
| `GET` | `/advice-execution-review` | [backtest.ts:70](../../../backend/src/routes/backtest.ts) | P05 |
| `GET` | `/results` | [backtest.ts:75](../../../backend/src/routes/backtest.ts) | P05 |
| `GET` | `/results/:id` | [backtest.ts:81](../../../backend/src/routes/backtest.ts) | P05 |
| `POST` | `/lookthrough-long-horizon/run` | [portfolioBacktest.ts:129](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `GET` | `/lookthrough-long-horizon/runs` | [portfolioBacktest.ts:177](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `GET` | `/lookthrough-long-horizon/default` | [portfolioBacktest.ts:185](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `PUT` | `/lookthrough-long-horizon/default` | [portfolioBacktest.ts:194](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `GET` | `/lookthrough-long-horizon/runs/:operationId/entry-cohort` | [portfolioBacktest.ts:213](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `GET` | `/lookthrough-long-horizon/runs/:operationId` | [portfolioBacktest.ts:240](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `POST` | `/alipay-comparison/run` | [portfolioBacktest.ts:259](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `GET` | `/alipay-comparison/report` | [portfolioBacktest.ts:298](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `GET` | `/alipay-comparison/runs` | [portfolioBacktest.ts:313](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `GET` | `/alipay-comparison/active-plan` | [portfolioBacktest.ts:321](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `POST` | `/alipay-comparison/active-plan/manual-review-decision` | [portfolioBacktest.ts:369](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `GET` | `/alipay-comparison/runs/:operationId` | [portfolioBacktest.ts:409](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `GET` | `/alipay-comparison/runs/:operationId/report` | [portfolioBacktest.ts:440](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `POST` | `/alipay-comparison/runs/:operationId/window` | [portfolioBacktest.ts:455](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `GET` | `/templates` | [portfolioBacktest.ts:473](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `POST` | `/run` | [portfolioBacktest.ts:501](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `POST` | `/fixed-rule-detail` | [portfolioBacktest.ts:875](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `GET` | `/runs` | [portfolioBacktest.ts:911](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `GET` | `/runs/latest-compatible` | [portfolioBacktest.ts:963](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `GET` | `/runs/:operationId` | [portfolioBacktest.ts:1032](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `GET` | `/reviews/:runId` | [portfolioBacktest.ts:1059](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `POST` | `/reviews/:runId` | [portfolioBacktest.ts:1064](../../../backend/src/routes/portfolioBacktest.ts) | P05 |
| `GET` | `/human-review-drafts/current` | [formalRelease.ts:41](../../../backend/src/routes/formalRelease.ts) | P07 |
| `PUT` | `/human-review-drafts/current` | [formalRelease.ts:46](../../../backend/src/routes/formalRelease.ts) | P07 |
| `GET` | `/reviewer-context` | [formalRelease.ts:56](../../../backend/src/routes/formalRelease.ts) | P07 |
| `GET` | `/providers/authorizations` | [formalRelease.ts:68](../../../backend/src/routes/formalRelease.ts) | P07 |
| `POST` | `/providers/authorizations` | [formalRelease.ts:79](../../../backend/src/routes/formalRelease.ts) | P07 |
| `GET` | `/benchmarks` | [formalRelease.ts:126](../../../backend/src/routes/formalRelease.ts) | P07 |
| `POST` | `/benchmarks/import` | [formalRelease.ts:137](../../../backend/src/routes/formalRelease.ts) | P07 |
| `GET` | `/runs/:operationId` | [formalRelease.ts:152](../../../backend/src/routes/formalRelease.ts) | P07 |
| `POST` | `/runs/:operationId/signoffs` | [formalRelease.ts:178](../../../backend/src/routes/formalRelease.ts) | P07 |
| `GET` | `/runs/:operationId/package` | [formalRelease.ts:206](../../../backend/src/routes/formalRelease.ts) | P07 |
| `GET` | `/market-watch/rules` | [alert.ts:35](../../../backend/src/routes/alert.ts) | P10 |
| `PUT` | `/market-watch/rules` | [alert.ts:41](../../../backend/src/routes/alert.ts) | P10 |
| `GET` | `/market-watch/evaluations` | [alert.ts:47](../../../backend/src/routes/alert.ts) | P10 |
| `POST` | `/market-watch/check` | [alert.ts:53](../../../backend/src/routes/alert.ts) | P10 |
| `GET` | `/` | [alert.ts:63](../../../backend/src/routes/alert.ts) | P10 |
| `GET` | `/:id` | [alert.ts:69](../../../backend/src/routes/alert.ts) | P10 |
| `POST` | `/` | [alert.ts:75](../../../backend/src/routes/alert.ts) | P10 |
| `POST` | `/:id/acknowledge` | [alert.ts:80](../../../backend/src/routes/alert.ts) | P10 |
| `POST` | `/:id/resolve` | [alert.ts:86](../../../backend/src/routes/alert.ts) | P10 |
| `POST` | `/:id/snooze` | [alert.ts:91](../../../backend/src/routes/alert.ts) | P10 |
| `DELETE` | `/:id/snooze` | [alert.ts:108](../../../backend/src/routes/alert.ts) | P10 |
| `DELETE` | `/:id` | [alert.ts:115](../../../backend/src/routes/alert.ts) | P10 |
| `GET` | `/stats/active-count` | [alert.ts:121](../../../backend/src/routes/alert.ts) | P10 |
| `GET` | `/unread` | [alert.ts:127](../../../backend/src/routes/alert.ts) | P10 |
| `POST` | `/batch/acknowledge` | [alert.ts:133](../../../backend/src/routes/alert.ts) | P10 |
| `POST` | `/batch/resolve` | [alert.ts:139](../../../backend/src/routes/alert.ts) | P10 |
| `POST` | `/risk-check` | [alert.ts:145](../../../backend/src/routes/alert.ts) | P10 |
| `POST` | `/holdings-history-refresh` | [operation.ts:211](../../../backend/src/routes/operation.ts) | P10 |
| `GET` | `/holdings-history-refresh/:id` | [operation.ts:222](../../../backend/src/routes/operation.ts) | P10 |
| `GET` | `/schedulers/factset-refresh` | [operation.ts:229](../../../backend/src/routes/operation.ts) | P10 |
| `GET` | `/market-bar-freshness` | [operation.ts:233](../../../backend/src/routes/operation.ts) | P10 |
| `GET` | `/` | [operation.ts:253](../../../backend/src/routes/operation.ts) | P10 |
| `GET` | `/artifacts/:ref` | [operation.ts:276](../../../backend/src/routes/operation.ts) | P10 |
| `GET` | `/:id` | [operation.ts:281](../../../backend/src/routes/operation.ts) | P10 |
| `POST` | `/:id/retry` | [operation.ts:286](../../../backend/src/routes/operation.ts) | P10 |
| `POST` | `/:id/cancel` | [operation.ts:291](../../../backend/src/routes/operation.ts) | P10 |
| `POST` | `/refresh-prices` | [operation.ts:296](../../../backend/src/routes/operation.ts) | P10 |
| `POST` | `/check-alerts` | [operation.ts:312](../../../backend/src/routes/operation.ts) | P10 |
| `POST` | `/generate-daily-advice` | [operation.ts:324](../../../backend/src/routes/operation.ts) | P10 |
| `POST` | `/run-backtest` | [operation.ts:338](../../../backend/src/routes/operation.ts) | P10 |
| `POST` | `/stock-screener-full-scan` | [operation.ts:357](../../../backend/src/routes/operation.ts) | P10 |
| `POST` | `/strategy-tournament-run` | [operation.ts:372](../../../backend/src/routes/operation.ts) | P10 |
| `POST` | `/refresh-factsets` | [operation.ts:391](../../../backend/src/routes/operation.ts) | P10 |
| `POST` | `/refresh-due-factsets` | [operation.ts:406](../../../backend/src/routes/operation.ts) | P10 |
| `POST` | `/quote-list-market-cap-warmup` | [operation.ts:422](../../../backend/src/routes/operation.ts) | P10 |
| `POST` | `/market-bar-cache-preheat` | [operation.ts:437](../../../backend/src/routes/operation.ts) | P10 |
| `POST` | `/dividend-low-vol-daily-scan` | [operation.ts:456](../../../backend/src/routes/operation.ts) | P10 |
| `GET` | `/providers` | [price.ts:9](../../../backend/src/routes/price.ts) | P03 |
| `GET` | `/reliability` | [price.ts:13](../../../backend/src/routes/price.ts) | P03 |
| `GET` | `/trend` | [price.ts:27](../../../backend/src/routes/price.ts) | P03 |
| `GET` | `/realtime` | [price.ts:38](../../../backend/src/routes/price.ts) | P03 |
| `POST` | `/batch` | [price.ts:94](../../../backend/src/routes/price.ts) | P03 |
| `POST` | `/refresh` | [price.ts:100](../../../backend/src/routes/price.ts) | P03 |
| `GET` | `/history/:assetId` | [price.ts:106](../../../backend/src/routes/price.ts) | P03 |
| `GET` | `/gold` | [price.ts:113](../../../backend/src/routes/price.ts) | P03 |
| `GET` | `/:code/trend` | [stock.ts:16](../../../backend/src/routes/stock.ts) | P03 |
| `GET` | `/:code` | [stock.ts:38](../../../backend/src/routes/stock.ts) | P03 |
| `GET` | `/:code/indicators` | [stock.ts:60](../../../backend/src/routes/stock.ts) | P03 |
| `POST` | `/dividend-low-vol/scan` | [strategy.ts:1017](../../../backend/src/routes/strategy.ts) | P07 |
| `GET` | `/dividend-low-vol/candidates` | [strategy.ts:1028](../../../backend/src/routes/strategy.ts) | P07 |
| `GET` | `/dividend-low-vol/data-readiness` | [strategy.ts:1061](../../../backend/src/routes/strategy.ts) | P07 |
| `GET` | `/dividend-low-vol/v2/research-validation` | [strategy.ts:1065](../../../backend/src/routes/strategy.ts) | P07 |
| `GET` | `/dividend-low-vol/manual-draft-readiness` | [strategy.ts:1088](../../../backend/src/routes/strategy.ts) | P07 |
| `GET` | `/dividend-low-vol/manual-trade-draft` | [strategy.ts:1092](../../../backend/src/routes/strategy.ts) | P07 |
| `POST` | `/dividend-low-vol/manual-trade-draft` | [strategy.ts:1107](../../../backend/src/routes/strategy.ts) | P07 |
| `POST` | `/dividend-low-vol/manual-trade-draft/:draftId/review` | [strategy.ts:1129](../../../backend/src/routes/strategy.ts) | P07 |
| `GET` | `/dividend-low-vol/manual-watchlist` | [strategy.ts:1145](../../../backend/src/routes/strategy.ts) | P07 |
| `POST` | `/dividend-low-vol/manual-watchlist/pretrade-check` | [strategy.ts:1161](../../../backend/src/routes/strategy.ts) | P07 |
| `POST` | `/dividend-low-vol/manual-watchlist/pretrade-check/review` | [strategy.ts:1179](../../../backend/src/routes/strategy.ts) | P07 |
| `GET` | `/dividend-low-vol/manual-workflow-audit` | [strategy.ts:1196](../../../backend/src/routes/strategy.ts) | P07 |
| `GET` | `/dividend-low-vol/manual-acceptance-review` | [strategy.ts:1200](../../../backend/src/routes/strategy.ts) | P07 |
| `POST` | `/dividend-low-vol/manual-acceptance-review/decision` | [strategy.ts:1229](../../../backend/src/routes/strategy.ts) | P07 |
| `GET` | `/dividend-low-vol/manual-acceptance-decision` | [strategy.ts:1245](../../../backend/src/routes/strategy.ts) | P07 |
| `POST` | `/dividend-low-vol/trading-zones` | [strategy.ts:1258](../../../backend/src/routes/strategy.ts) | P07 |
| `POST` | `/dividend-low-vol/rolling-backtest` | [strategy.ts:1284](../../../backend/src/routes/strategy.ts) | P07 |
| `GET` | `/dividend-low-vol/:assetId/factset` | [strategy.ts:1297](../../../backend/src/routes/strategy.ts) | P07 |
| `GET` | `/dividend-low-vol/:assetId/history` | [strategy.ts:1307](../../../backend/src/routes/strategy.ts) | P07 |
| `GET` | `/dividend-low-vol/alerts` | [strategy.ts:1313](../../../backend/src/routes/strategy.ts) | P07 |
| `POST` | `/dividend-low-vol/alerts/check` | [strategy.ts:1321](../../../backend/src/routes/strategy.ts) | P07 |
| `POST` | `/dividend-low-vol/audit-package` | [strategy.ts:1327](../../../backend/src/routes/strategy.ts) | P07 |
| `POST` | `/dividend-low-vol/backtest` | [strategy.ts:1334](../../../backend/src/routes/strategy.ts) | P07 |
| `POST` | `/dividend-low-vol/validation-retest` | [strategy.ts:1344](../../../backend/src/routes/strategy.ts) | P07 |
| `POST` | `/dividend-low-vol/validation-gap-diagnostics` | [strategy.ts:1356](../../../backend/src/routes/strategy.ts) | P07 |
| `POST` | `/dividend-low-vol/fivd-r/candidates` | [strategy.ts:1362](../../../backend/src/routes/strategy.ts) | P13 |
| `GET` | `/industry-crowding` | [relativeRotation.ts:16](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `POST` | `/industry-crowding/refresh` | [relativeRotation.ts:28](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `POST` | `/industry-crowding/backfill` | [relativeRotation.ts:36](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `POST` | `/industry-crowding/market-flow/refresh` | [relativeRotation.ts:48](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `GET` | `/portfolio-universe` | [relativeRotation.ts:53](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `POST` | `/portfolio-universe/refresh` | [relativeRotation.ts:61](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `GET` | `/research/studies` | [relativeRotation.ts:69](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `POST` | `/research/studies` | [relativeRotation.ts:74](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `PATCH` | `/research/studies/:studyId` | [relativeRotation.ts:84](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `DELETE` | `/research/studies/:studyId` | [relativeRotation.ts:94](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `POST` | `/research/timeline` | [relativeRotation.ts:100](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `POST` | `/research/refresh` | [relativeRotation.ts:108](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `POST` | `/research/refresh-operation` | [relativeRotation.ts:116](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `GET` | `/watchlist` | [relativeRotation.ts:130](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `POST` | `/watchlist` | [relativeRotation.ts:135](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `DELETE` | `/watchlist/:itemId` | [relativeRotation.ts:150](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `GET` | `/universe/timeline` | [relativeRotation.ts:156](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `POST` | `/universe/refresh` | [relativeRotation.ts:165](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `GET` | `/holdings` | [relativeRotation.ts:177](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `GET` | `/timeline` | [relativeRotation.ts:184](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `POST` | `/timeline/refresh` | [relativeRotation.ts:191](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `POST` | `/backtests` | [relativeRotation.ts:204](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `GET` | `/backtests/latest` | [relativeRotation.ts:214](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `POST` | `/daily-analysis` | [relativeRotation.ts:231](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `POST` | `/drafts/:draftId/confirm` | [relativeRotation.ts:241](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `POST` | `/drafts/:draftId/dismiss` | [relativeRotation.ts:255](../../../backend/src/routes/relativeRotation.ts) | P04 |
| `GET` | `/sources` | [externalBrain.ts:95](../../../backend/src/routes/externalBrain.ts) | P11 |
| `GET` | `/sources/:sourceRef` | [externalBrain.ts:110](../../../backend/src/routes/externalBrain.ts) | P11 |
| `POST` | `/ask` | [externalBrain.ts:119](../../../backend/src/routes/externalBrain.ts) | P11 |
| `GET` | `/traces/:operationId` | [externalBrain.ts:133](../../../backend/src/routes/externalBrain.ts) | P11 |
| `GET` | `/graphs/:scope/:id` | [externalBrain.ts:142](../../../backend/src/routes/externalBrain.ts) | P11 |
| `GET` | `/:code` | [fund.ts:26](../../../backend/src/routes/fund.ts) | P03 |
| `GET` | `/history/:code` | [fund.ts:50](../../../backend/src/routes/fund.ts) | P03 |
| `GET` | `/realtime/:code` | [fund.ts:65](../../../backend/src/routes/fund.ts) | P03 |
| `GET` | `/holdings/:code` | [fund.ts:88](../../../backend/src/routes/fund.ts) | P03 |
| `GET` | `/holdings-realtime/:code` | [fund.ts:99](../../../backend/src/routes/fund.ts) | P03 |
| `GET` | `/by-stock/:stockCode` | [fund.ts:163](../../../backend/src/routes/fund.ts) | P03 |
| `GET` | `/` | [tag.ts:66](../../../backend/src/routes/tag.ts) | P02 |
| `POST` | `/` | [tag.ts:71](../../../backend/src/routes/tag.ts) | P02 |
| `PUT` | `/:id` | [tag.ts:76](../../../backend/src/routes/tag.ts) | P02 |
| `DELETE` | `/:id` | [tag.ts:82](../../../backend/src/routes/tag.ts) | P02 |
| `POST` | `/reconcile` | [dailyReview.ts:14](../../../backend/src/routes/dailyReview.ts) | P09 |
| `GET` | `/alipay-research-workflow/config` | [dailyReview.ts:29](../../../backend/src/routes/dailyReview.ts) | P09 |
| `PUT` | `/alipay-research-workflow/config` | [dailyReview.ts:34](../../../backend/src/routes/dailyReview.ts) | P09 |
| `POST` | `/alipay-research-workflow/snapshot-authorization` | [dailyReview.ts:43](../../../backend/src/routes/dailyReview.ts) | P09 |
| `POST` | `/alipay-research-workflow/snapshot-authorization/revoke` | [dailyReview.ts:48](../../../backend/src/routes/dailyReview.ts) | P09 |
| `POST` | `/alipay-research-workflow/run` | [dailyReview.ts:53](../../../backend/src/routes/dailyReview.ts) | P09 |
| `GET` | `/alipay-research-workflow/scheduler/status` | [dailyReview.ts:78](../../../backend/src/routes/dailyReview.ts) | P09 |
| `POST` | `/alipay-one-click/preflight` | [dailyReview.ts:83](../../../backend/src/routes/dailyReview.ts) | P09 |
| `POST` | `/alipay-one-click/run` | [dailyReview.ts:91](../../../backend/src/routes/dailyReview.ts) | P09 |
| `POST` | `/alipay-one-click/:id/retry-llm` | [dailyReview.ts:104](../../../backend/src/routes/dailyReview.ts) | P09 |
| `POST` | `/alipay-one-click/:id/actions/:actionId/decision` | [dailyReview.ts:109](../../../backend/src/routes/dailyReview.ts) | P09 |
| `POST` | `/run` | [dailyReview.ts:121](../../../backend/src/routes/dailyReview.ts) | P09 |
| `POST` | `/:id/reanchor-decisions` | [dailyReview.ts:154](../../../backend/src/routes/dailyReview.ts) | P09 |
| `GET` | `/latest` | [dailyReview.ts:170](../../../backend/src/routes/dailyReview.ts) | P09 |
| `GET` | `/` | [dailyReview.ts:175](../../../backend/src/routes/dailyReview.ts) | P09 |
| `GET` | `/scheduler/status` | [dailyReview.ts:186](../../../backend/src/routes/dailyReview.ts) | P09 |
| `POST` | `/scheduler/run-once` | [dailyReview.ts:187](../../../backend/src/routes/dailyReview.ts) | P09 |
| `GET` | `/broker-reminders/status` | [dailyReview.ts:188](../../../backend/src/routes/dailyReview.ts) | P09 |
| `POST` | `/broker-reminders/run-once` | [dailyReview.ts:189](../../../backend/src/routes/dailyReview.ts) | P09 |
| `GET` | `/strategy/templates` | [dailyReview.ts:191](../../../backend/src/routes/dailyReview.ts) | P09 |
| `POST` | `/strategy/drafts` | [dailyReview.ts:192](../../../backend/src/routes/dailyReview.ts) | P09 |
| `POST` | `/strategy/downtrend-drafts` | [dailyReview.ts:193](../../../backend/src/routes/dailyReview.ts) | P09 |
| `POST` | `/strategy/versions/:versionId/validate` | [dailyReview.ts:197](../../../backend/src/routes/dailyReview.ts) | P09 |
| `POST` | `/strategy/versions/:versionId/activate` | [dailyReview.ts:201](../../../backend/src/routes/dailyReview.ts) | P09 |
| `GET` | `/:id/workflow` | [dailyReview.ts:205](../../../backend/src/routes/dailyReview.ts) | P09 |
| `GET` | `/:id/report.html` | [dailyReview.ts:209](../../../backend/src/routes/dailyReview.ts) | P09 |
| `GET` | `/:id` | [dailyReview.ts:217](../../../backend/src/routes/dailyReview.ts) | P09 |
| `GET` | `/vision/status` | [capture.ts:6](../../../backend/src/routes/capture.ts) | P09 |
| `POST` | `/screenshots` | [capture.ts:8](../../../backend/src/routes/capture.ts) | P09 |
| `POST` | `/screenshots/base64` | [capture.ts:24](../../../backend/src/routes/capture.ts) | P09 |
| `POST` | `/screenshots/:id/extractions` | [capture.ts:29](../../../backend/src/routes/capture.ts) | P09 |
| `POST` | `/screenshots/:id/vision-extract` | [capture.ts:42](../../../backend/src/routes/capture.ts) | P09 |
| `GET` | `/screenshots/:id/preview` | [capture.ts:47](../../../backend/src/routes/capture.ts) | P09 |
| `PATCH` | `/screenshots/:id/rows/:rowId` | [capture.ts:52](../../../backend/src/routes/capture.ts) | P09 |
| `POST` | `/screenshots/:id/confirm` | [capture.ts:70](../../../backend/src/routes/capture.ts) | P09 |
| `GET` | `/readiness` | [investmentWorkflow.ts:6](../../../backend/src/routes/investmentWorkflow.ts) | P08 |
| `GET` | `/assignments` | [investmentWorkflow.ts:11](../../../backend/src/routes/investmentWorkflow.ts) | P08 |
| `PUT` | `/assignments/:positionId` | [investmentWorkflow.ts:16](../../../backend/src/routes/investmentWorkflow.ts) | P08 |
| `GET` | `/strategy-assignments` | [investmentWorkflow.ts:27](../../../backend/src/routes/investmentWorkflow.ts) | P08 |
| `POST` | `/strategy-assignments/suggest` | [investmentWorkflow.ts:32](../../../backend/src/routes/investmentWorkflow.ts) | P08 |
| `POST` | `/strategy-assignments/:positionId/confirm` | [investmentWorkflow.ts:37](../../../backend/src/routes/investmentWorkflow.ts) | P08 |
| `POST` | `/research-snapshots` | [investmentWorkflow.ts:48](../../../backend/src/routes/investmentWorkflow.ts) | P08 |
| `GET` | `/research-snapshots/:snapshotId` | [investmentWorkflow.ts:58](../../../backend/src/routes/investmentWorkflow.ts) | P08 |
| `POST` | `/strategy-runs` | [investmentWorkflow.ts:64](../../../backend/src/routes/investmentWorkflow.ts) | P08 |
| `GET` | `/strategy-runs/:runId` | [investmentWorkflow.ts:109](../../../backend/src/routes/investmentWorkflow.ts) | P08 |
| `GET` | `/strategy-performance` | [assetStrategyRoutes.ts:48](../../../backend/src/routes/assetStrategyRoutes.ts) | P07 |
| `GET` | `/asset-strategy-config/templates` | [assetStrategyRoutes.ts:49](../../../backend/src/routes/assetStrategyRoutes.ts) | P07 |
| `GET` | `/asset-strategy-config/:strategyKey/versions` | [assetStrategyRoutes.ts:50](../../../backend/src/routes/assetStrategyRoutes.ts) | P07 |
| `POST` | `/asset-strategy-config/:strategyKey/drafts` | [assetStrategyRoutes.ts:51](../../../backend/src/routes/assetStrategyRoutes.ts) | P07 |
| `POST` | `/asset-strategy-config/:strategyKey/versions/:version/activate` | [assetStrategyRoutes.ts:56](../../../backend/src/routes/assetStrategyRoutes.ts) | P07 |
| `POST` | `/asset-strategy-config/:strategyKey/versions/:version/status` | [assetStrategyRoutes.ts:61](../../../backend/src/routes/assetStrategyRoutes.ts) | P07 |
| `GET` | `/asset-strategies` | [assetStrategyRoutes.ts:67](../../../backend/src/routes/assetStrategyRoutes.ts) | P07 |
| `GET` | `/asset-strategy-accounts` | [assetStrategyRoutes.ts:74](../../../backend/src/routes/assetStrategyRoutes.ts) | P07 |
| `GET` | `/asset-strategy-migration` | [assetStrategyRoutes.ts:81](../../../backend/src/routes/assetStrategyRoutes.ts) | P07 |
| `POST` | `/asset-strategy-assignments` | [assetStrategyRoutes.ts:136](../../../backend/src/routes/assetStrategyRoutes.ts) | P07 |
| `POST` | `/c4-forward-shadow/runs` | [assetStrategyRoutes.ts:184](../../../backend/src/routes/assetStrategyRoutes.ts) | P07 |
| `GET` | `/c4-forward-shadow/readiness` | [assetStrategyRoutes.ts:221](../../../backend/src/routes/assetStrategyRoutes.ts) | P07 |
| `POST` | `/c4-forward-shadow/virtual-ledger/advance` | [assetStrategyRoutes.ts:225](../../../backend/src/routes/assetStrategyRoutes.ts) | P07 |
| `GET` | `/tonghuashun-workflow` | [assetStrategyRoutes.ts:272](../../../backend/src/routes/assetStrategyRoutes.ts) | P07 |
| `POST` | `/c4-forward-shadow/daily-cycle/run` | [assetStrategyRoutes.ts:294](../../../backend/src/routes/assetStrategyRoutes.ts) | P07 |
| `GET` | `/current` | [investmentPolicy.ts:5](../../../backend/src/routes/investmentPolicy.ts) | P08 |
| `POST` | `/drafts` | [investmentPolicy.ts:10](../../../backend/src/routes/investmentPolicy.ts) | P08 |
| `PUT` | `/drafts/:policyId` | [investmentPolicy.ts:19](../../../backend/src/routes/investmentPolicy.ts) | P08 |
| `POST` | `/:policyId/activate` | [investmentPolicy.ts:28](../../../backend/src/routes/investmentPolicy.ts) | P08 |
| `GET` | `/evaluation` | [investmentPolicy.ts:38](../../../backend/src/routes/investmentPolicy.ts) | P08 |
| `POST` | `/evaluation` | [investmentPolicy.ts:43](../../../backend/src/routes/investmentPolicy.ts) | P08 |
| `PUT` | `/:policyId/overrides/:positionId` | [investmentPolicy.ts:52](../../../backend/src/routes/investmentPolicy.ts) | P08 |
| `GET` | `/ingestion-batches` | [tradeLedger.ts:11](../../../backend/src/routes/tradeLedger.ts) | P09 |
| `GET` | `/ingestion-batches/:id` | [tradeLedger.ts:22](../../../backend/src/routes/tradeLedger.ts) | P09 |
| `POST` | `/reconciliations` | [tradeLedger.ts:26](../../../backend/src/routes/tradeLedger.ts) | P09 |
| `GET` | `/reconciliations` | [tradeLedger.ts:47](../../../backend/src/routes/tradeLedger.ts) | P09 |
| `GET` | `/reconciliations/:id` | [tradeLedger.ts:58](../../../backend/src/routes/tradeLedger.ts) | P09 |
| `POST` | `/execution-links/suggest` | [tradeLedger.ts:62](../../../backend/src/routes/tradeLedger.ts) | P09 |
| `GET` | `/execution-links/pending` | [tradeLedger.ts:72](../../../backend/src/routes/tradeLedger.ts) | P09 |
| `POST` | `/execution-links/:id/decision` | [tradeLedger.ts:91](../../../backend/src/routes/tradeLedger.ts) | P09 |
| `GET` | `/plans/:planId/lifecycle` | [tradeLedger.ts:104](../../../backend/src/routes/tradeLedger.ts) | P09 |
| `POST` | `/order-drafts/:draftId/events` | [tradeLedger.ts:108](../../../backend/src/routes/tradeLedger.ts) | P09 |
| `POST` | `/batches` | [portfolioExecution.ts:37](../../../backend/src/routes/portfolioExecution.ts) | P09 |
| `POST` | `/batches/:batchId/events` | [portfolioExecution.ts:65](../../../backend/src/routes/portfolioExecution.ts) | P09 |
| `GET` | `/batches/:batchId` | [portfolioExecution.ts:93](../../../backend/src/routes/portfolioExecution.ts) | P09 |
| `GET` | `/batches` | [portfolioExecution.ts:103](../../../backend/src/routes/portfolioExecution.ts) | P09 |
| `GET` | `/spec` | [researchDividendLowVolV2.ts:93](../../../backend/src/routes/researchDividendLowVolV2.ts) | P06 |
| `POST` | `/interactive-backtest` | [researchDividendLowVolV2.ts:107](../../../backend/src/routes/researchDividendLowVolV2.ts) | P06 |
| `GET` | `/runs` | [researchDividendLowVolV2.ts:167](../../../backend/src/routes/researchDividendLowVolV2.ts) | P06 |
| `POST` | `/runs` | [researchDividendLowVolV2.ts:186](../../../backend/src/routes/researchDividendLowVolV2.ts) | P06 |
| `GET` | `/runs/:jobId` | [researchDividendLowVolV2.ts:207](../../../backend/src/routes/researchDividendLowVolV2.ts) | P06 |
| `GET` | `/runs/:jobId/artifacts` | [researchDividendLowVolV2.ts:223](../../../backend/src/routes/researchDividendLowVolV2.ts) | P06 |
| `GET` | `/runs/:jobId/artifacts/:artifactId` | [researchDividendLowVolV2.ts:239](../../../backend/src/routes/researchDividendLowVolV2.ts) | P06 |
| `POST` | `/runs/:jobId/verify` | [researchDividendLowVolV2.ts:260](../../../backend/src/routes/researchDividendLowVolV2.ts) | P06 |
| `GET` | `/backtest/dashboard` | [researchDividendLowVolV3.ts:36](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `GET` | `/backtest/cohort` | [researchDividendLowVolV3.ts:42](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `GET` | `/backtest/instruments/:symbol` | [researchDividendLowVolV3.ts:48](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `GET` | `/maintenance/catalog` | [researchDividendLowVolV3.ts:55](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `GET` | `/maintenance/versions/:versionId/evidence` | [researchDividendLowVolV3.ts:61](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `POST` | `/maintenance/evaluate` | [researchDividendLowVolV3.ts:68](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `POST` | `/runtime/shadow-runs` | [researchDividendLowVolV3.ts:74](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `POST` | `/runtime/shadow-runs/:operationId/execute` | [researchDividendLowVolV3.ts:78](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `GET` | `/runtime/instances/:instanceId/active-plan` | [researchDividendLowVolV3.ts:86](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `POST` | `/studies` | [researchDividendLowVolV3.ts:90](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `POST` | `/studies/:studyId/retry` | [researchDividendLowVolV3.ts:105](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `GET` | `/releases/current` | [researchDividendLowVolV3.ts:114](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `POST` | `/releases/:auditHash/transitions` | [researchDividendLowVolV3.ts:121](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `GET` | `/studies` | [researchDividendLowVolV3.ts:137](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `GET` | `/studies/:studyId` | [researchDividendLowVolV3.ts:147](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `GET` | `/studies/:studyId/artifacts` | [researchDividendLowVolV3.ts:155](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `GET` | `/studies/:studyId/artifacts/:artifact` | [researchDividendLowVolV3.ts:163](../../../backend/src/routes/researchDividendLowVolV3.ts) | P06 |
| `GET` | `/status` | [sinaUsMarketData.ts:13](../../../backend/src/routes/sinaUsMarketData.ts) | P03 |
| `GET` | `/daily/:symbol` | [sinaUsMarketData.ts:14](../../../backend/src/routes/sinaUsMarketData.ts) | P03 |
| `GET` | `/domain-pack` | [index.ts:34](../../../backend/src/mcp/index.ts) | P01 |
| `GET` | `/tools` | [index.ts:36](../../../backend/src/mcp/index.ts) | P01 |
| `POST` | `/call` | [index.ts:38](../../../backend/src/mcp/index.ts) | P01 |
| `POST` | `/batch` | [index.ts:58](../../../backend/src/mcp/index.ts) | P01 |
| `GET` | `/.well-known/oauth-protected-resource` | [portfolioOAuthMetadata.ts:15](../../../backend/src/mcp/portfolioOAuthMetadata.ts) | P01 |
| `GET` | `/.well-known/oauth-protected-resource/mcp` | [portfolioOAuthMetadata.ts:16](../../../backend/src/mcp/portfolioOAuthMetadata.ts) | P01 |
| `GET` | `/api/v1/mcp/public-release-readiness` | [portfolioOAuthMetadata.ts:17](../../../backend/src/mcp/portfolioOAuthMetadata.ts) | P01 |
| `POST` | `/register` | [auth.ts:10](../../../backend/src/routes/auth.ts) | P01 |
| `POST` | `/login` | [auth.ts:29](../../../backend/src/routes/auth.ts) | P01 |
| `GET` | `/me` | [auth.ts:51](../../../backend/src/routes/auth.ts) | P01 |
| `GET` | `/` | [portfolioHttp.ts:25](../../../backend/src/mcp/portfolioHttp.ts) | P01 |
| `DELETE` | `/` | [portfolioHttp.ts:26](../../../backend/src/mcp/portfolioHttp.ts) | P01 |
| `POST` | `/` | [portfolioHttp.ts:28](../../../backend/src/mcp/portfolioHttp.ts) | P01 |
| `GET` | `/agents` | [router.ts:92](../../../backend/src/agents/router.ts) | P11 |
| `GET` | `/agents/:name/capabilities` | [router.ts:105](../../../backend/src/agents/router.ts) | P11 |
| `POST` | `/agents/:name/:capability` | [router.ts:123](../../../backend/src/agents/router.ts) | P11 |
| `POST` | `/tasks` | [router.ts:151](../../../backend/src/agents/router.ts) | P11 |
| `GET` | `/tasks/:id` | [router.ts:176](../../../backend/src/agents/router.ts) | P11 |
| `GET` | `/tasks` | [router.ts:184](../../../backend/src/agents/router.ts) | P11 |
| `GET` | `/templates` | [router.ts:163](../../../backend/src/workflow/router.ts) | P11 |
| `GET` | `/templates/:id` | [router.ts:175](../../../backend/src/workflow/router.ts) | P11 |
| `POST` | `/execute` | [router.ts:186](../../../backend/src/workflow/router.ts) | P11 |
| `GET` | `/executions/:id` | [router.ts:226](../../../backend/src/workflow/router.ts) | P11 |
| `GET` | `/executions` | [router.ts:238](../../../backend/src/workflow/router.ts) | P11 |
| `POST` | `/executions/:id/cancel` | [router.ts:247](../../../backend/src/workflow/router.ts) | P11 |
| `GET` | `/status` | [llm.ts:14](../../../backend/src/routes/llm.ts) | P11 |
| `GET` | `/capabilities` | [chat.ts:5](../../../backend/src/routes/chat.ts) | P11 |
| `POST` | `/sessions` | [chat.ts:9](../../../backend/src/routes/chat.ts) | P11 |
| `GET` | `/sessions/:id` | [chat.ts:14](../../../backend/src/routes/chat.ts) | P11 |
| `POST` | `/sessions/:id/messages` | [chat.ts:19](../../../backend/src/routes/chat.ts) | P11 |
| `POST` | `/messages/stream` | [chat.ts:30](../../../backend/src/routes/chat.ts) | P11 |
| `POST` | `/messages` | [chat.ts:53](../../../backend/src/routes/chat.ts) | P11 |
| `POST` | `/tool-confirmations` | [chat.ts:63](../../../backend/src/routes/chat.ts) | P11 |
| `GET` | `/api/v1/platform-workflow/v2/capabilities` | [platformWorkflow.ts:47](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/v2/data-operations` | [platformWorkflow.ts:50](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/v2/operation-audit` | [platformWorkflow.ts:54](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/v2/transition-workspaces` | [platformWorkflow.ts:55](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/v2/transition` | [platformWorkflow.ts:59](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/v2/transition-history` | [platformWorkflow.ts:64](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/v2/transition-history/:id` | [platformWorkflow.ts:69](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `POST` | `/api/v1/platform-workflow/v2/session/logout` | [platformWorkflow.ts:74](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `POST` | `/api/v1/platform-workflow/v2/session/local` | [platformWorkflow.ts:80](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/v2/observations` | [platformWorkflow.ts:86](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/v2/context` | [platformWorkflow.ts:93](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/v2/performance` | [platformWorkflow.ts:97](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `POST` | `/api/v1/platform-workflow/v2/intake/prepare` | [platformWorkflow.ts:99](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `POST` | `/api/v1/platform-workflow/v2/capture/prepare` | [platformWorkflow.ts:101](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/v2/readiness` | [platformWorkflow.ts:108](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/v2/history` | [platformWorkflow.ts:113](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/v2/history/:id` | [platformWorkflow.ts:118](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `POST` | `/api/v1/platform-workflow/v2/actions` | [platformWorkflow.ts:123](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/v2/account-history` | [platformWorkflow.ts:127](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/accounts` | [platformWorkflow.ts:131](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/context` | [platformWorkflow.ts:134](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/readiness` | [platformWorkflow.ts:135](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/history` | [platformWorkflow.ts:136](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/api/v1/platform-workflow/history/:id` | [platformWorkflow.ts:140](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `POST` | `/api/v1/platform-workflow/actions` | [platformWorkflow.ts:141](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `POST` | `/mcp` | [platformWorkflow.ts:143](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/mcp` | [platformWorkflow.ts:151](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `DELETE` | `/mcp` | [platformWorkflow.ts:152](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/*` | [platformWorkflow.ts:180](../../../backend/src/routes/platformWorkflow.ts) | P08 |
| `GET` | `/health` | [index.ts:99](../../../backend/src/index.ts) | P10 |

## 启动器
| 对象 | 源码 |
| --- | --- |
| `factsetRefreshScheduler` | [backend/src/services/operation/factsetRefreshScheduler.ts](../../../backend/src/services/operation/factsetRefreshScheduler.ts) |
| `dailyReviewScheduler` | [backend/src/services/review/dailyReviewScheduler.ts](../../../backend/src/services/review/dailyReviewScheduler.ts) |
| `alipayResearchWorkflowScheduler` | [backend/src/services/review/alipayResearchWorkflowScheduler.ts](../../../backend/src/services/review/alipayResearchWorkflowScheduler.ts) |
| `brokerReviewReminderScheduler` | [backend/src/services/review/brokerReviewReminderScheduler.ts](../../../backend/src/services/review/brokerReviewReminderScheduler.ts) |
| `industryCrowdingBackfillScheduler` | [backend/src/services/relative-rotation/industryCrowdingBackfillScheduler.ts](../../../backend/src/services/relative-rotation/industryCrowdingBackfillScheduler.ts) |
| `dividendLowVolV3ShadowScheduler` | [backend/src/services/research/dividendLowVolV3ShadowScheduler.ts](../../../backend/src/services/research/dividendLowVolV3ShadowScheduler.ts) |
| `sqliteBackupService` | [backend/src/services/runtime/sqliteBackupService.ts](../../../backend/src/services/runtime/sqliteBackupService.ts) |

## 服务模块
| 目录 | 架构平面 | 源码文件数（不含测试） |
| --- | --- | --- |
| [backend/src/services/alert](../../../backend/src/services/alert) | P10 | 1 |
| [backend/src/services/allocation](../../../backend/src/services/allocation) | P08 | 14 |
| [backend/src/services/analysis](../../../backend/src/services/analysis) | P13 | 7 |
| [backend/src/services/asset](../../../backend/src/services/asset) | P02 | 3 |
| [backend/src/services/backtest](../../../backend/src/services/backtest) | P05 | 21 |
| [backend/src/services/capture](../../../backend/src/services/capture) | P09 | 2 |
| [backend/src/services/chat](../../../backend/src/services/chat) | P11 | 4 |
| [backend/src/services/dividend-low-vol](../../../backend/src/services/dividend-low-vol) | P06 | 15 |
| [backend/src/services/external-brain](../../../backend/src/services/external-brain) | P11 | 5 |
| [backend/src/services/formal-release](../../../backend/src/services/formal-release) | P07 | 18 |
| [backend/src/services/integrity](../../../backend/src/services/integrity) | P10 | 4 |
| [backend/src/services/investment-policy](../../../backend/src/services/investment-policy) | P08 | 2 |
| [backend/src/services/investment-workflow](../../../backend/src/services/investment-workflow) | P08 | 21 |
| [backend/src/services/llm](../../../backend/src/services/llm) | P11 | 2 |
| [backend/src/services/market-data](../../../backend/src/services/market-data) | P03 | 12 |
| [backend/src/services/mcp](../../../backend/src/services/mcp) | P01 | 4 |
| [backend/src/services/operation](../../../backend/src/services/operation) | P10 | 2 |
| [backend/src/services/portfolio](../../../backend/src/services/portfolio) | P02 | 1 |
| [backend/src/services/portfolio-backtest](../../../backend/src/services/portfolio-backtest) | P05 | 18 |
| [backend/src/services/position](../../../backend/src/services/position) | P02 | 2 |
| [backend/src/services/price](../../../backend/src/services/price) | P03 | 1 |
| [backend/src/services/relative-rotation](../../../backend/src/services/relative-rotation) | P04 | 10 |
| [backend/src/services/research](../../../backend/src/services/research) | P06 | 8 |
| [backend/src/services/review](../../../backend/src/services/review) | P09 | 13 |
| [backend/src/services/runtime](../../../backend/src/services/runtime) | P10 | 3 |
| [backend/src/services/screener](../../../backend/src/services/screener) | P03 | 1 |
| [backend/src/services/strategy](../../../backend/src/services/strategy) | P07 | 8 |
| [backend/src/services/technical](../../../backend/src/services/technical) | P03 | 10 |
| [backend/src/services/trade-ledger](../../../backend/src/services/trade-ledger) | P09 | 2 |
| [backend/src/services/transaction](../../../backend/src/services/transaction) | P02 | 1 |
| [backend/src/services/valuation](../../../backend/src/services/valuation) | P03 | 3 |
| [backend/src/services/volatility-sleeve](../../../backend/src/services/volatility-sleeve) | P09 | 2 |

## 持久化模型
| Prisma 模型 | 主要平面 |
| --- | --- |
| `User` | P01 |
| `McpAccessToken` | P01 |
| `Asset` | P02 |
| `Position` | P02 |
| `PositionStrategyAssignment` | P08 |
| `InvestmentResearchSnapshot` | P07 |
| `InvestmentStrategyRun` | P07 |
| `InvestmentPolicyVersion` | P08 |
| `InvestmentPolicyAssetOverride` | P08 |
| `InvestmentPolicyEvaluationSnapshot` | P08 |
| `Transaction` | P02 |
| `Advice` | P09 |
| `AdviceAction` | P09 |
| `AdviceExecution` | P09 |
| `AdviceInputSnapshot` | P09 |
| `PositionSnapshot` | P02 |
| `MarketSnapshot` | P03 |
| `PriceHistory` | P03 |
| `Tag` | P02 |
| `AssetTag` | P02 |
| `Portfolio` | P02 |
| `PortfolioAllocation` | P02 |
| `Strategy` | P07 |
| `StrategyVersion` | P07 |
| `ManagedStrategyConfigVersion` | P07 |
| `PortfolioBacktestDefaultRun` | P05 |
| `Backtest` | P05 |
| `BacktestResult` | P05 |
| `TradeSignal` | P05 |
| `DailySnapshot` | P02 |
| `Alert` | P10 |
| `AlertSnooze` | P10 |
| `AlertRule` | P10 |
| `AlertEvent` | P10 |
| `Suggestion` | P09 |
| `Operation` | P10 |
| `OperationTask` | P10 |
| `SchedulerLease` | P10 |
| `AnalysisWorkflowProfile` | P10 |
| `PositionSleeveAllocation` | P08 |
| `PositionSleeveLedgerEntry` | P08 |
| `RelativeRotationPoint` | P04 |
| `RelativeRotationWatchlistItem` | P04 |
| `RelativeRotationWatchlistSeries` | P04 |
| `RelativeRotationWatchlistPoint` | P04 |
| `RelativeRotationWatchlistRefreshRun` | P04 |
| `RelativeRotationResearchStudy` | P04 |
| `RelativeRotationResearchStudyTarget` | P04 |
| `VolatilityStrategyBacktest` | P05 |
| `VolatilityTradeDraft` | P09 |
| `MarketBarRaw` | P03 |
| `MarketBarCanonical` | P03 |
| `MarketDataCoverage` | P03 |
| `IndustryCrowdingBoard` | P04 |
| `IndustryCrowdingDaily` | P04 |
| `IndustryCrowdingMarketDaily` | P04 |
| `MarketFeatureDaily` | P03 |
| `SecurityStatusDaily` | P03 |
| `MarketTradeabilityDaily` | P03 |
| `ProviderHealth` | P03 |
| `PositionAdviceCache` | P13 |
| `FivdRInterventionReview` | P13 |
| `FormalProviderAuthorization` | P07 |
| `FormalDataSnapshot` | P07 |
| `ReleaseCandidateSet` | P07 |
| `FormalReleaseSignoff` | P07 |
| `StockFactSetCache` | P03 |
| `DividendLowVolDaily` | P06 |
| `DailyReviewRun` | P09 |
| `FundExposureSnapshot` | P03 |
| `PortfolioExposureSnapshot` | P03 |
| `GridPlan` | P09 |
| `GridOrderDraft` | P09 |
| `GridOrderDraftEvent` | P09 |
| `ScreenshotCapture` | P09 |
| `ScreenshotCaptureRow` | P09 |
| `ExternalOrderObservation` | P09 |
| `TradeIngestionBatch` | P09 |
| `TradeIngestionRow` | P09 |
| `TradeReconciliationRun` | P09 |
| `PlanExecutionLink` | P09 |
| `ExternalFundLedgerEntry` | P09 |
| `Dlv3IndexMembershipInterval` | P06 |
| `Dlv3SecurityDailyState` | P06 |
| `Dlv3PointInTimeFundamentalFact` | P06 |
| `Dlv3CorporateActionFact` | P06 |
| `Dlv3ResearchRunManifest` | P06 |
| `Dlv3HistoricalIndustryInterval` | P06 |
| `AssetStrategyAssignment` | P07 |
| `ForwardShadowRun` | P07 |
| `ForwardShadowObservation` | P07 |
| `ForwardShadowPortfolio` | P07 |
| `ForwardShadowVirtualExecution` | P07 |
| `ForwardShadowNavSnapshot` | P07 |
| `PlatformCandidateMutex` | P08 |
| `PlatformAccountContext` | P08 |
| `PlatformAccountEntity` | P08 |
| `PlatformAccountCommand` | P08 |
| `PlatformAccountAudit` | P08 |

## 补充实现面
| 源码目录 | 源码文件数（不含测试） |
| --- | --- |
| [backend/src/agents](../../../backend/src/agents) | 1 |
| [backend/src/config](../../../backend/src/config) | 1 |
| [backend/src/db](../../../backend/src/db) | 3 |
| [backend/src/mcp](../../../backend/src/mcp) | 10 |
| [backend/src/middleware](../../../backend/src/middleware) | 1 |
| [backend/src/platform](../../../backend/src/platform) | 38 |
| [backend/src/research](../../../backend/src/research) | 460 |
| [backend/src/routes](../../../backend/src/routes) | 32 |
| [backend/src/types](../../../backend/src/types) | 1 |
| [backend/src/utils](../../../backend/src/utils) | 5 |
| [backend/src/workers](../../../backend/src/workers) | 1 |
| [backend/src/workflow](../../../backend/src/workflow) | 1 |
| [frontend/src/components](../../../frontend/src/components) | 88 |
| [frontend/src/config](../../../frontend/src/config) | 1 |
| [frontend/src/navigation](../../../frontend/src/navigation) | 3 |
| [frontend/src/pages](../../../frontend/src/pages) | 24 |
| [frontend/src/qqq-app-integration](../../../frontend/src/qqq-app-integration) | 7 |
| [frontend/src/qqq-research](../../../frontend/src/qqq-research) | 2 |
| [frontend/src/qqq-six-chart](../../../frontend/src/qqq-six-chart) | 2 |
| [frontend/src/services](../../../frontend/src/services) | 15 |
| [packages/fams-v2-px-extension](../../../packages/fams-v2-px-extension) | 2704 |

| 独立宿主、桥接或分发定义 | 架构平面 |
| --- | --- |
| [scripts/start-fams.ps1](../../../scripts/start-fams.ps1) | P12 |
| [scripts/start-fams.sh](../../../scripts/start-fams.sh) | P12 |
| [scripts/fams-environment-boundary.mjs](../../../scripts/fams-environment-boundary.mjs) | P12 |
| [scripts/fams-lifecycle-coordination.mjs](../../../scripts/fams-lifecycle-coordination.mjs) | P12 |
| [scripts/fams-service-controller.mjs](../../../scripts/fams-service-controller.mjs) | P12 |
| [scripts/fams-platform-backend.mjs](../../../scripts/fams-platform-backend.mjs) | P12 |
| [server.py](../../../server.py) | P03 / P12 |
| [frontend/qqq-sealed-preview.mjs](../../../frontend/qqq-sealed-preview.mjs) | P06 |
| [frontend/research-results.html](../../../frontend/research-results.html) | P06 |
| [scripts/leader-results-http-bridge.mjs](../../../scripts/leader-results-http-bridge.mjs) | P06 |
| [backend/scripts/research/qqq-research/six_chart/server.mjs](../../../backend/scripts/research/qqq-research/six_chart/server.mjs) | P06 |
| [packages/fams-v2-px-extension/entrypoints/background.ts](../../../packages/fams-v2-px-extension/entrypoints/background.ts) | P11 |
| [mcp/fams-domain-pack.json](../../../mcp/fams-domain-pack.json) | P01 |
| [mcp/financial-mcp.json](../../../mcp/financial-mcp.json) | P01 |
| [mcp/portfolio-management-mcp.json](../../../mcp/portfolio-management-mcp.json) | P01 |
| [mcp/harnessos-connector.json](../../../mcp/harnessos-connector.json) | P01 |

## 核心入口源码身份
| 文件 | SHA-256（工作区实际内容） |
| --- | --- |
| [frontend/src/App.tsx](../../../frontend/src/App.tsx) | `c0812d8622d2e234fd561ccb2860f8fd863e64192eece906808eaea519f3c332` |
| [backend/src/index.ts](../../../backend/src/index.ts) | `f5471e5444f131ad200825ecec9a77ae6329ef39da809f0190a74ea8e2479ecf` |
| [backend/prisma/schema.prisma](../../../backend/prisma/schema.prisma) | `00cda8317398815efb1cd70350ce6fda989192f4454ace34cf779e20af97c164` |
| [backend/src/services/investment-workflow/platformWorkflowComposition.ts](../../../backend/src/services/investment-workflow/platformWorkflowComposition.ts) | `00024ac5bf4b615da80b9acf037b0c053fd8aeb7e74d09f9fb26692fb3c75c26` |
| [backend/src/platform/account-context/normalRegistration.ts](../../../backend/src/platform/account-context/normalRegistration.ts) | `04e23fd13b427f337e8868cb1b90a500eeb2ee62c6e694b4930e6563a29ec21f` |
| [frontend/vite.config.ts](../../../frontend/vite.config.ts) | `91ee8f3f2ecb544a351e6a77ba4ebf8eb9825eac69e13797368283e6d4c356e2` |

## 前后端源码路径索引
以下覆盖两个 src 树中的 TS/JS/Python/Prisma/CSS 源码，排除测试、数据、资源、依赖与编译产物。文件存在不证明被入口调用；语义走上方注册表和架构正文。

- [router.ts](../../../backend/src/agents/router.ts) · P11 · `backend/src/agents/router.ts`
- [llmConfig.ts](../../../backend/src/config/llmConfig.ts) · 共享基础 · `backend/src/config/llmConfig.ts`
- [databaseUrl.ts](../../../backend/src/db/databaseUrl.ts) · P02 / P12 · `backend/src/db/databaseUrl.ts`
- [prisma.ts](../../../backend/src/db/prisma.ts) · P02 / P12 · `backend/src/db/prisma.ts`
- [sqliteWriterLock.ts](../../../backend/src/db/sqliteWriterLock.ts) · P02 / P12 · `backend/src/db/sqliteWriterLock.ts`
- [index.ts](../../../backend/src/index.ts) · P01 · `backend/src/index.ts`
- [index.ts](../../../backend/src/mcp/index.ts) · P01 · `backend/src/mcp/index.ts`
- [portfolioHttp.ts](../../../backend/src/mcp/portfolioHttp.ts) · P01 · `backend/src/mcp/portfolioHttp.ts`
- [portfolioOAuthMetadata.ts](../../../backend/src/mcp/portfolioOAuthMetadata.ts) · P01 · `backend/src/mcp/portfolioOAuthMetadata.ts`
- [portfolioStdio.ts](../../../backend/src/mcp/portfolioStdio.ts) · P01 · `backend/src/mcp/portfolioStdio.ts`
- [portfolioTokenCli.ts](../../../backend/src/mcp/portfolioTokenCli.ts) · P01 · `backend/src/mcp/portfolioTokenCli.ts`
- [publicPortfolioServer.ts](../../../backend/src/mcp/publicPortfolioServer.ts) · P01 · `backend/src/mcp/publicPortfolioServer.ts`
- [registry.ts](../../../backend/src/mcp/registry.ts) · P01 · `backend/src/mcp/registry.ts`
- [server.ts](../../../backend/src/mcp/server.ts) · P01 · `backend/src/mcp/server.ts`
- [stdio.ts](../../../backend/src/mcp/stdio.ts) · P01 · `backend/src/mcp/stdio.ts`
- [streamableHttp.ts](../../../backend/src/mcp/streamableHttp.ts) · P01 · `backend/src/mcp/streamableHttp.ts`
- [errorHandler.ts](../../../backend/src/middleware/errorHandler.ts) · P01 · `backend/src/middleware/errorHandler.ts`
- [accountObservations.ts](../../../backend/src/platform/account-context/accountObservations.ts) · P08 · `backend/src/platform/account-context/accountObservations.ts`
- [accountRisk.ts](../../../backend/src/platform/account-context/accountRisk.ts) · P08 · `backend/src/platform/account-context/accountRisk.ts`
- [accountTransition.ts](../../../backend/src/platform/account-context/accountTransition.ts) · P08 · `backend/src/platform/account-context/accountTransition.ts`
- [applicationHost.ts](../../../backend/src/platform/account-context/applicationHost.ts) · P08 · `backend/src/platform/account-context/applicationHost.ts`
- [assignmentHistory.ts](../../../backend/src/platform/account-context/assignmentHistory.ts) · P08 · `backend/src/platform/account-context/assignmentHistory.ts`
- [capture.ts](../../../backend/src/platform/account-context/capture.ts) · P08 · `backend/src/platform/account-context/capture.ts`
- [contracts.ts](../../../backend/src/platform/account-context/contracts.ts) · P08 · `backend/src/platform/account-context/contracts.ts`
- [coreSwingContracts.ts](../../../backend/src/platform/account-context/coreSwingContracts.ts) · P08 · `backend/src/platform/account-context/coreSwingContracts.ts`
- [entryGuard.ts](../../../backend/src/platform/account-context/entryGuard.ts) · P08 · `backend/src/platform/account-context/entryGuard.ts`
- [industryEtfAdapter.ts](../../../backend/src/platform/account-context/industryEtfAdapter.ts) · P08 · `backend/src/platform/account-context/industryEtfAdapter.ts`
- [instances.ts](../../../backend/src/platform/account-context/instances.ts) · P08 · `backend/src/platform/account-context/instances.ts`
- [intake.ts](../../../backend/src/platform/account-context/intake.ts) · P08 · `backend/src/platform/account-context/intake.ts`
- [ledgerPersistence.ts](../../../backend/src/platform/account-context/ledgerPersistence.ts) · P08 · `backend/src/platform/account-context/ledgerPersistence.ts`
- [mcpServer.ts](../../../backend/src/platform/account-context/mcpServer.ts) · P08 · `backend/src/platform/account-context/mcpServer.ts`
- [normalRegistration.ts](../../../backend/src/platform/account-context/normalRegistration.ts) · P08 · `backend/src/platform/account-context/normalRegistration.ts`
- [normalSources.ts](../../../backend/src/platform/account-context/normalSources.ts) · P08 · `backend/src/platform/account-context/normalSources.ts`
- [normalStdioProxy.ts](../../../backend/src/platform/account-context/normalStdioProxy.ts) · P08 · `backend/src/platform/account-context/normalStdioProxy.ts`
- [operationAudit.ts](../../../backend/src/platform/account-context/operationAudit.ts) · P08 · `backend/src/platform/account-context/operationAudit.ts`
- [operationDiagnostics.ts](../../../backend/src/platform/account-context/operationDiagnostics.ts) · P08 · `backend/src/platform/account-context/operationDiagnostics.ts`
- [performance.ts](../../../backend/src/platform/account-context/performance.ts) · P08 · `backend/src/platform/account-context/performance.ts`
- [performanceSeries.ts](../../../backend/src/platform/account-context/performanceSeries.ts) · P08 · `backend/src/platform/account-context/performanceSeries.ts`
- [planCoordination.ts](../../../backend/src/platform/account-context/planCoordination.ts) · P08 · `backend/src/platform/account-context/planCoordination.ts`
- [platformUseCases.ts](../../../backend/src/platform/account-context/platformUseCases.ts) · P08 · `backend/src/platform/account-context/platformUseCases.ts`
- [ppStageEvidence.ts](../../../backend/src/platform/account-context/ppStageEvidence.ts) · P08 · `backend/src/platform/account-context/ppStageEvidence.ts`
- [project.ts](../../../backend/src/platform/account-context/project.ts) · P08 · `backend/src/platform/account-context/project.ts`
- [repository.ts](../../../backend/src/platform/account-context/repository.ts) · P08 · `backend/src/platform/account-context/repository.ts`
- [roleAllocation.ts](../../../backend/src/platform/account-context/roleAllocation.ts) · P08 · `backend/src/platform/account-context/roleAllocation.ts`
- [transition.ts](../../../backend/src/platform/account-context/transition.ts) · P08 · `backend/src/platform/account-context/transition.ts`
- [transitionContracts.ts](../../../backend/src/platform/account-context/transitionContracts.ts) · P08 · `backend/src/platform/account-context/transitionContracts.ts`
- [transitionPlanning.ts](../../../backend/src/platform/account-context/transitionPlanning.ts) · P08 · `backend/src/platform/account-context/transitionPlanning.ts`
- [userAttachmentObservations.ts](../../../backend/src/platform/account-context/userAttachmentObservations.ts) · P08 · `backend/src/platform/account-context/userAttachmentObservations.ts`
- [volatilityAdapter.ts](../../../backend/src/platform/account-context/volatilityAdapter.ts) · P08 · `backend/src/platform/account-context/volatilityAdapter.ts`
- [contracts.ts](../../../backend/src/platform/strategy-release/contracts.ts) · P07 · `backend/src/platform/strategy-release/contracts.ts`
- [legacyIndustryEtf.ts](../../../backend/src/platform/strategy-release/legacyIndustryEtf.ts) · P07 · `backend/src/platform/strategy-release/legacyIndustryEtf.ts`
- [legacyPermanentPortfolio.ts](../../../backend/src/platform/strategy-release/legacyPermanentPortfolio.ts) · P07 · `backend/src/platform/strategy-release/legacyPermanentPortfolio.ts`
- [reader.ts](../../../backend/src/platform/strategy-release/reader.ts) · P07 · `backend/src/platform/strategy-release/reader.ts`
- [readiness.ts](../../../backend/src/platform/strategy-release/readiness.ts) · P07 · `backend/src/platform/strategy-release/readiness.ts`
- [validate.ts](../../../backend/src/platform/strategy-release/validate.ts) · P07 · `backend/src/platform/strategy-release/validate.ts`
- [breakers.ts](../../../backend/src/research/dividend-low-vol-stock-v3/adaptive/breakers.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/adaptive/breakers.ts`
- [contracts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/adaptive/contracts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/adaptive/contracts.ts`
- [index.ts](../../../backend/src/research/dividend-low-vol-stock-v3/adaptive/index.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/adaptive/index.ts`
- [state-machine.ts](../../../backend/src/research/dividend-low-vol-stock-v3/adaptive/state-machine.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/adaptive/state-machine.ts`
- [targets.ts](../../../backend/src/research/dividend-low-vol-stock-v3/adaptive/targets.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/adaptive/targets.ts`
- [attempts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/attempts/attempts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/attempts/attempts.ts`
- [contracts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/contracts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/contracts.ts`
- [authority-lifecycle.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/authority-lifecycle.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/authority-lifecycle.ts`
- [contracts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/contracts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/contracts.ts`
- [execution.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/execution.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/execution.ts`
- [fact-adapter.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/fact-adapter.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/fact-adapter.ts`
- [identity.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/identity.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/identity.ts`
- [index.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/index.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/index.ts`
- [network-attempt-authority.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/network-attempt-authority.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/network-attempt-authority.ts`
- [paths.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/paths.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/paths.ts`
- [prediction.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/prediction.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/prediction.ts`
- [production-guard.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/production-guard.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/production-guard.ts`
- [provider-authorization.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/provider-authorization.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/provider-authorization.ts`
- [provider-identity.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/provider-identity.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/provider-identity.ts`
- [qualification.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/qualification.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/qualification.ts`
- [realization.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/realization.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/realization.ts`
- [replay-verifier.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/replay-verifier.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/replay-verifier.ts`
- [request-projection.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/request-projection.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/request-projection.ts`
- [scale-sensitivity.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/scale-sensitivity.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/scale-sensitivity.ts`
- [startup.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/startup.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/startup.ts`
- [store.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/store.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/store.ts`
- [plan.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/plan.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/plan.ts`
- [annual-verdict.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/annual-verdict.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/annual-verdict.ts`
- [baostock-projection.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/baostock-projection.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/baostock-projection.ts`
- [benchmark-coverage.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/benchmark-coverage.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/benchmark-coverage.ts`
- [csi-projection.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/csi-projection.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/csi-projection.ts`
- [decision-capsule.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/decision-capsule.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/decision-capsule.ts`
- [decision-evaluation.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/decision-evaluation.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/decision-evaluation.ts`
- [decision-market-projection.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/decision-market-projection.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/decision-market-projection.ts`
- [e16-projection.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/e16-projection.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/e16-projection.ts`
- [execution.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/execution.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/execution.ts`
- [financial-projection.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/financial-projection.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/financial-projection.ts`
- [first-benchmark-proof.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/first-benchmark-proof.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/first-benchmark-proof.ts`
- [first-decision.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/first-decision.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/first-decision.ts`
- [frozen-selector.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/frozen-selector.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/frozen-selector.ts`
- [independent-first-opening.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/independent-first-opening.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/independent-first-opening.ts`
- [opening-evidence.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/opening-evidence.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/opening-evidence.ts`
- [opening-slice.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/opening-slice.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/opening-slice.ts`
- [sealed-lineage.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/sealed-lineage.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/sealed-lineage.ts`
- [slice-projection.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/slice-projection.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/slice-projection.ts`
- [technical-warmup.ts](../../../backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/technical-warmup.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/technical-warmup.ts`
- [baostock-semantics.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/baostock-semantics.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/baostock-semantics.ts`
- [contracts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/contracts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/contracts.ts`
- [corporate-action-semantics.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/corporate-action-semantics.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/corporate-action-semantics.ts`
- [daily-state.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/daily-state.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/daily-state.ts`
- [field-semantics.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/field-semantics.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/field-semantics.ts`
- [gate-coverage.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/gate-coverage.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/gate-coverage.ts`
- [hashing.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/hashing.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/hashing.ts`
- [industry-accessor.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/industry-accessor.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/industry-accessor.ts`
- [l1-field-evaluation.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.ts`
- [l1-field-registry.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/l1-field-registry.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/l1-field-registry.ts`
- [l1-identities.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/l1-identities.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/l1-identities.ts`
- [l1-integrity-guards.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/l1-integrity-guards.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/l1-integrity-guards.ts`
- [l1-scope.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/l1-scope.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/l1-scope.ts`
- [l1-temporal-scope.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/l1-temporal-scope.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/l1-temporal-scope.ts`
- [l2-access-policy.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/l2-access-policy.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/l2-access-policy.ts`
- [l2-gates.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/l2-gates.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/l2-gates.ts`
- [membership.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/membership.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/membership.ts`
- [pit-accessors.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/pit-accessors.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/pit-accessors.ts`
- [publication-state-transaction.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/publication-state-transaction.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/publication-state-transaction.ts`
- [raw-ohlc-acquisition.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/raw-ohlc-acquisition.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/raw-ohlc-acquisition.ts`
- [release-metadata.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/release-metadata.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/release-metadata.ts`
- [release-validators.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/release-validators.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/release-validators.ts`
- [run-corpus.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/run-corpus.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/run-corpus.ts`
- [source-checksum-verifier.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/source-checksum-verifier.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/source-checksum-verifier.ts`
- [stage7a-adapter.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/stage7a-adapter.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/stage7a-adapter.ts`
- [stage7a-command-record.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/stage7a-command-record.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/stage7a-command-record.ts`
- [stage7a-command-trace.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/stage7a-command-trace.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/stage7a-command-trace.ts`
- [stage7a-contract.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/stage7a-contract.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/stage7a-contract.ts`
- [stage7a-frozen-input.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/stage7a-frozen-input.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/stage7a-frozen-input.ts`
- [stage7a-owner-lock.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/stage7a-owner-lock.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/stage7a-owner-lock.ts`
- [stage7a-partitions.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/stage7a-partitions.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/stage7a-partitions.ts`
- [stage7a-safe-output.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/stage7a-safe-output.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/stage7a-safe-output.ts`
- [stage7a-seal-guard.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/stage7a-seal-guard.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/stage7a-seal-guard.ts`
- [stage7a-source-closure.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/stage7a-source-closure.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/stage7a-source-closure.ts`
- [stage7a1-input-enhancement.ts](../../../backend/src/research/dividend-low-vol-stock-v3/data/stage7a1-input-enhancement.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/data/stage7a1-input-enhancement.ts`
- [index.ts](../../../backend/src/research/dividend-low-vol-stock-v3/efficiency/index.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/efficiency/index.ts`
- [targets.ts](../../../backend/src/research/dividend-low-vol-stock-v3/efficiency/targets.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/efficiency/targets.ts`
- [featureFlags.ts](../../../backend/src/research/dividend-low-vol-stock-v3/featureFlags.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/featureFlags.ts`
- [contracts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/forward-prep/contracts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/forward-prep/contracts.ts`
- [decision-clock.ts](../../../backend/src/research/dividend-low-vol-stock-v3/forward-prep/decision-clock.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/forward-prep/decision-clock.ts`
- [execution.ts](../../../backend/src/research/dividend-low-vol-stock-v3/forward-prep/execution.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/forward-prep/execution.ts`
- [physical.ts](../../../backend/src/research/dividend-low-vol-stock-v3/forward-prep/physical.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/forward-prep/physical.ts`
- [store.ts](../../../backend/src/research/dividend-low-vol-stock-v3/forward-prep/store.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/forward-prep/store.ts`
- [targets.ts](../../../backend/src/research/dividend-low-vol-stock-v3/forward-prep/targets.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/forward-prep/targets.ts`
- [index.ts](../../../backend/src/research/dividend-low-vol-stock-v3/index.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/index.ts`
- [build-state-machine.ts](../../../backend/src/research/dividend-low-vol-stock-v3/ledger/build-state-machine.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/ledger/build-state-machine.ts`
- [contracts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/ledger/contracts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/ledger/contracts.ts`
- [core-satellite.ts](../../../backend/src/research/dividend-low-vol-stock-v3/ledger/core-satellite.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/ledger/core-satellite.ts`
- [corporate-actions.ts](../../../backend/src/research/dividend-low-vol-stock-v3/ledger/corporate-actions.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/ledger/corporate-actions.ts`
- [costs.ts](../../../backend/src/research/dividend-low-vol-stock-v3/ledger/costs.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/ledger/costs.ts`
- [exit.ts](../../../backend/src/research/dividend-low-vol-stock-v3/ledger/exit.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/ledger/exit.ts`
- [fills.ts](../../../backend/src/research/dividend-low-vol-stock-v3/ledger/fills.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/ledger/fills.ts`
- [index.ts](../../../backend/src/research/dividend-low-vol-stock-v3/ledger/index.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/ledger/index.ts`
- [journal.ts](../../../backend/src/research/dividend-low-vol-stock-v3/ledger/journal.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/ledger/journal.ts`
- [ledger.ts](../../../backend/src/research/dividend-low-vol-stock-v3/ledger/ledger.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/ledger/ledger.ts`
- [orders.ts](../../../backend/src/research/dividend-low-vol-stock-v3/ledger/orders.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/ledger/orders.ts`
- [p4-ledger.ts](../../../backend/src/research/dividend-low-vol-stock-v3/ledger/p4-ledger.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/ledger/p4-ledger.ts`
- [scheduler.ts](../../../backend/src/research/dividend-low-vol-stock-v3/ledger/scheduler.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/ledger/scheduler.ts`
- [sub-ledger.ts](../../../backend/src/research/dividend-low-vol-stock-v3/ledger/sub-ledger.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/ledger/sub-ledger.ts`
- [upstream-gates.ts](../../../backend/src/research/dividend-low-vol-stock-v3/ledger/upstream-gates.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/ledger/upstream-gates.ts`
- [artifact-validator.ts](../../../backend/src/research/dividend-low-vol-stock-v3/long25-replay/artifact-validator.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/long25-replay/artifact-validator.ts`
- [semantic-adapter.ts](../../../backend/src/research/dividend-low-vol-stock-v3/long25-replay/semantic-adapter.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/long25-replay/semantic-adapter.ts`
- [catalog.ts](../../../backend/src/research/dividend-low-vol-stock-v3/maintenance/catalog.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/maintenance/catalog.ts`
- [contracts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/maintenance/contracts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/maintenance/contracts.ts`
- [export.ts](../../../backend/src/research/dividend-low-vol-stock-v3/maintenance/export.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/maintenance/export.ts`
- [health.ts](../../../backend/src/research/dividend-low-vol-stock-v3/maintenance/health.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/maintenance/health.ts`
- [index.ts](../../../backend/src/research/dividend-low-vol-stock-v3/maintenance/index.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/maintenance/index.ts`
- [index.ts](../../../backend/src/research/dividend-low-vol-stock-v3/orthogonal-alpha/index.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/orthogonal-alpha/index.ts`
- [targets.ts](../../../backend/src/research/dividend-low-vol-stock-v3/orthogonal-alpha/targets.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/orthogonal-alpha/targets.ts`
- [attribution.ts](../../../backend/src/research/dividend-low-vol-stock-v3/performance/attribution.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/performance/attribution.ts`
- [benchmark-binding.ts](../../../backend/src/research/dividend-low-vol-stock-v3/performance/benchmark-binding.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/performance/benchmark-binding.ts`
- [contracts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/performance/contracts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/performance/contracts.ts`
- [fact-adapter.ts](../../../backend/src/research/dividend-low-vol-stock-v3/performance/fact-adapter.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/performance/fact-adapter.ts`
- [fen.ts](../../../backend/src/research/dividend-low-vol-stock-v3/performance/fen.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/performance/fen.ts`
- [identity.ts](../../../backend/src/research/dividend-low-vol-stock-v3/performance/identity.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/performance/identity.ts`
- [index.ts](../../../backend/src/research/dividend-low-vol-stock-v3/performance/index.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/performance/index.ts`
- [manifest.ts](../../../backend/src/research/dividend-low-vol-stock-v3/performance/manifest.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/performance/manifest.ts`
- [metrics.ts](../../../backend/src/research/dividend-low-vol-stock-v3/performance/metrics.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/performance/metrics.ts`
- [p4-guards.ts](../../../backend/src/research/dividend-low-vol-stock-v3/performance/p4-guards.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/performance/p4-guards.ts`
- [p4-registry.ts](../../../backend/src/research/dividend-low-vol-stock-v3/performance/p4-registry.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/performance/p4-registry.ts`
- [policy.ts](../../../backend/src/research/dividend-low-vol-stock-v3/performance/policy.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/performance/policy.ts`
- [run-config.ts](../../../backend/src/research/dividend-low-vol-stock-v3/performance/run-config.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/performance/run-config.ts`
- [status.ts](../../../backend/src/research/dividend-low-vol-stock-v3/performance/status.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/performance/status.ts`
- [window-access.ts](../../../backend/src/research/dividend-low-vol-stock-v3/performance/window-access.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/performance/window-access.ts`
- [protocol-v2.ts](../../../backend/src/research/dividend-low-vol-stock-v3/protocol/protocol-v2.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/protocol/protocol-v2.ts`
- [protocol-v3.ts](../../../backend/src/research/dividend-low-vol-stock-v3/protocol/protocol-v3.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/protocol/protocol-v3.ts`
- [protocol.v1.ts](../../../backend/src/research/dividend-low-vol-stock-v3/protocol/protocol.v1.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/protocol/protocol.v1.ts`
- [contracts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/qualification/contracts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/qualification/contracts.ts`
- [metadata-plan.ts](../../../backend/src/research/dividend-low-vol-stock-v3/qualification/metadata-plan.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/qualification/metadata-plan.ts`
- [replay.ts](../../../backend/src/research/dividend-low-vol-stock-v3/qualification/replay.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/qualification/replay.ts`
- [x2q.ts](../../../backend/src/research/dividend-low-vol-stock-v3/qualification/x2q.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/qualification/x2q.ts`
- [binding.ts](../../../backend/src/research/dividend-low-vol-stock-v3/release/binding.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/release/binding.ts`
- [manifest.ts](../../../backend/src/research/dividend-low-vol-stock-v3/release/manifest.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/release/manifest.ts`
- [seal.ts](../../../backend/src/research/dividend-low-vol-stock-v3/release/seal.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/release/seal.ts`
- [strategy-release.ts](../../../backend/src/research/dividend-low-vol-stock-v3/release/strategy-release.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/release/strategy-release.ts`
- [contracts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/runtime/contracts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/runtime/contracts.ts`
- [production-authority.ts](../../../backend/src/research/dividend-low-vol-stock-v3/runtime/production-authority.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/runtime/production-authority.ts`
- [production-canary.ts](../../../backend/src/research/dividend-low-vol-stock-v3/runtime/production-canary.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/runtime/production-canary.ts`
- [shadow-engine.ts](../../../backend/src/research/dividend-low-vol-stock-v3/runtime/shadow-engine.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/runtime/shadow-engine.ts`
- [snapshot.ts](../../../backend/src/research/dividend-low-vol-stock-v3/runtime/snapshot.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/runtime/snapshot.ts`
- [allocator.ts](../../../backend/src/research/dividend-low-vol-stock-v3/selection/allocator.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/selection/allocator.ts`
- [applicability.ts](../../../backend/src/research/dividend-low-vol-stock-v3/selection/applicability.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/selection/applicability.ts`
- [contracts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/selection/contracts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/selection/contracts.ts`
- [eligibility.ts](../../../backend/src/research/dividend-low-vol-stock-v3/selection/eligibility.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/selection/eligibility.ts`
- [pit-adapter.ts](../../../backend/src/research/dividend-low-vol-stock-v3/selection/pit-adapter.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/selection/pit-adapter.ts`
- [ranking.ts](../../../backend/src/research/dividend-low-vol-stock-v3/selection/ranking.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/selection/ranking.ts`
- [scoring.ts](../../../backend/src/research/dividend-low-vol-stock-v3/selection/scoring.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/selection/scoring.ts`
- [signal-history.ts](../../../backend/src/research/dividend-low-vol-stock-v3/selection/signal-history.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/selection/signal-history.ts`
- [snapshot.ts](../../../backend/src/research/dividend-low-vol-stock-v3/selection/snapshot.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/selection/snapshot.ts`
- [contracts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/structural-alpha/contracts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/structural-alpha/contracts.ts`
- [portfolio.ts](../../../backend/src/research/dividend-low-vol-stock-v3/structural-alpha/portfolio.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/structural-alpha/portfolio.ts`
- [scoring.ts](../../../backend/src/research/dividend-low-vol-stock-v3/structural-alpha/scoring.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/structural-alpha/scoring.ts`
- [analytics.ts](../../../backend/src/research/dividend-low-vol-stock-v3/studies/analytics.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/studies/analytics.ts`
- [artifact.ts](../../../backend/src/research/dividend-low-vol-stock-v3/studies/artifact.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/studies/artifact.ts`
- [contracts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/studies/contracts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/studies/contracts.ts`
- [counterfactual-replay.ts](../../../backend/src/research/dividend-low-vol-stock-v3/studies/counterfactual-replay.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/studies/counterfactual-replay.ts`
- [denominators.ts](../../../backend/src/research/dividend-low-vol-stock-v3/studies/denominators.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/studies/denominators.ts`
- [input-adapter.ts](../../../backend/src/research/dividend-low-vol-stock-v3/studies/input-adapter.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/studies/input-adapter.ts`
- [operation-contract.ts](../../../backend/src/research/dividend-low-vol-stock-v3/studies/operation-contract.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/studies/operation-contract.ts`
- [replay-contracts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/studies/replay-contracts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/studies/replay-contracts.ts`
- [statistics.ts](../../../backend/src/research/dividend-low-vol-stock-v3/studies/statistics.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/studies/statistics.ts`
- [window-study.ts](../../../backend/src/research/dividend-low-vol-stock-v3/studies/window-study.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/studies/window-study.ts`
- [contracts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/tail-risk/contracts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/tail-risk/contracts.ts`
- [engine.ts](../../../backend/src/research/dividend-low-vol-stock-v3/tail-risk/engine.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/tail-risk/engine.ts`
- [metrics.ts](../../../backend/src/research/dividend-low-vol-stock-v3/tail-risk/metrics.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/tail-risk/metrics.ts`
- [overlays.ts](../../../backend/src/research/dividend-low-vol-stock-v3/tail-risk/overlays.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/tail-risk/overlays.ts`
- [contracts.ts](../../../backend/src/research/dividend-low-vol-stock-v3/training/contracts.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/training/contracts.ts`
- [search-space.ts](../../../backend/src/research/dividend-low-vol-stock-v3/training/search-space.ts) · P06 · `backend/src/research/dividend-low-vol-stock-v3/training/search-space.ts`
- [engine.ts](../../../backend/src/research/dividend-low-vol-v2/backtest/engine.ts) · P06 · `backend/src/research/dividend-low-vol-v2/backtest/engine.ts`
- [pit-data.schema.ts](../../../backend/src/research/dividend-low-vol-v2/contracts/pit-data.schema.ts) · P06 · `backend/src/research/dividend-low-vol-v2/contracts/pit-data.schema.ts`
- [sources.ts](../../../backend/src/research/dividend-low-vol-v2/data/sources.ts) · P06 · `backend/src/research/dividend-low-vol-v2/data/sources.ts`
- [index.ts](../../../backend/src/research/dividend-low-vol-v2/index.ts) · P06 · `backend/src/research/dividend-low-vol-v2/index.ts`
- [capital-recovery.ts](../../../backend/src/research/dividend-low-vol-v2/ledger/capital-recovery.ts) · P06 · `backend/src/research/dividend-low-vol-v2/ledger/capital-recovery.ts`
- [cost.ts](../../../backend/src/research/dividend-low-vol-v2/models/cost.ts) · P06 · `backend/src/research/dividend-low-vol-v2/models/cost.ts`
- [events.ts](../../../backend/src/research/dividend-low-vol-v2/models/events.ts) · P06 · `backend/src/research/dividend-low-vol-v2/models/events.ts`
- [protocol.v1.ts](../../../backend/src/research/dividend-low-vol-v2/protocol/protocol.v1.ts) · P06 · `backend/src/research/dividend-low-vol-v2/protocol/protocol.v1.ts`
- [seed.v1.ts](../../../backend/src/research/dividend-low-vol-v2/protocol/seed.v1.ts) · P06 · `backend/src/research/dividend-low-vol-v2/protocol/seed.v1.ts`
- [bollinger.ts](../../../backend/src/research/dividend-low-vol-v2/signals/bollinger.ts) · P06 · `backend/src/research/dividend-low-vol-v2/signals/bollinger.ts`
- [spec.ts](../../../backend/src/research/dividend-low-vol-v2/tests/spec.ts) · P06 · `backend/src/research/dividend-low-vol-v2/tests/spec.ts`
- [analytics.ts](../../../backend/src/research/dividend-low-vol-v2/validation/analytics.ts) · P06 · `backend/src/research/dividend-low-vol-v2/validation/analytics.ts`
- [stage4-validation-tests.ts](../../../backend/src/research/dividend-low-vol-v2/validation/tests/stage4-validation-tests.ts) · P06 · `backend/src/research/dividend-low-vol-v2/validation/tests/stage4-validation-tests.ts`
- [arms.ts](../../../backend/src/research/equity-leader-grid-backtest/contract/arms.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/contract/arms.ts`
- [canonical.ts](../../../backend/src/research/equity-leader-grid-backtest/contract/canonical.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/contract/canonical.ts`
- [coverage.ts](../../../backend/src/research/equity-leader-grid-backtest/contract/coverage.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/contract/coverage.ts`
- [dataset.ts](../../../backend/src/research/equity-leader-grid-backtest/contract/dataset.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/contract/dataset.ts`
- [denominators.ts](../../../backend/src/research/equity-leader-grid-backtest/contract/denominators.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/contract/denominators.ts`
- [execution.ts](../../../backend/src/research/equity-leader-grid-backtest/contract/execution.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/contract/execution.ts`
- [identity.ts](../../../backend/src/research/equity-leader-grid-backtest/contract/identity.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/contract/identity.ts`
- [index.ts](../../../backend/src/research/equity-leader-grid-backtest/contract/index.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/contract/index.ts`
- [json-schema.ts](../../../backend/src/research/equity-leader-grid-backtest/contract/json-schema.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/contract/json-schema.ts`
- [package.ts](../../../backend/src/research/equity-leader-grid-backtest/contract/package.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/contract/package.ts`
- [provenance.ts](../../../backend/src/research/equity-leader-grid-backtest/contract/provenance.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/contract/provenance.ts`
- [schemas.ts](../../../backend/src/research/equity-leader-grid-backtest/contract/schemas.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/contract/schemas.ts`
- [verifier.ts](../../../backend/src/research/equity-leader-grid-backtest/contract/verifier.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/contract/verifier.ts`
- [api.ts](../../../backend/src/research/equity-leader-grid-backtest/results-product/api.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/results-product/api.ts`
- [contracts.ts](../../../backend/src/research/equity-leader-grid-backtest/results-product/contracts.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/results-product/contracts.ts`
- [packet.ts](../../../backend/src/research/equity-leader-grid-backtest/results-product/packet.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/results-product/packet.ts`
- [prepare.ts](../../../backend/src/research/equity-leader-grid-backtest/results-product/prepare.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/results-product/prepare.ts`
- [selection-diagnostic.ts](../../../backend/src/research/equity-leader-grid-backtest/results-product/selection-diagnostic.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/results-product/selection-diagnostic.ts`
- [server.ts](../../../backend/src/research/equity-leader-grid-backtest/results-product/server.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/results-product/server.ts`
- [source-reader.ts](../../../backend/src/research/equity-leader-grid-backtest/results-product/source-reader.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/results-product/source-reader.ts`
- [canonical.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/canonical.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/canonical.ts`
- [contracts.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/contracts.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/contracts.ts`
- [index.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/index.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/index.ts`
- [observer.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/observer.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/observer.ts`
- [publication.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/publication.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/publication.ts`
- [schemas.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/schemas.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/schemas.ts`
- [session-verifier.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/session-verifier.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/session-verifier.ts`
- [source-guard.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/source-guard.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/source-guard.ts`
- [arms.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/arms.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/arms.ts`
- [canonical.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/canonical.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/canonical.ts`
- [data-units.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/data-units.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/data-units.ts`
- [duration.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/duration.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/duration.ts`
- [identity.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/identity.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/identity.ts`
- [index.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/index.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/index.ts`
- [json-schema.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/json-schema.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/json-schema.ts`
- [matrix.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/matrix.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/matrix.ts`
- [metrics.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/metrics.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/metrics.ts`
- [payload.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/payload.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/payload.ts`
- [risk-state-machine.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/risk-state-machine.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/risk-state-machine.ts`
- [schemas.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/schemas.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/schemas.ts`
- [trial-ledger.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/trial-ledger.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/trial-ledger.ts`
- [validation.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/validation.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/validation.ts`
- [admission.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/admission.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/admission.ts`
- [contracts.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/contracts.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/contracts.ts`
- [decision.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/decision.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/decision.ts`
- [independent-audit.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/independent-audit.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/independent-audit.ts`
- [session.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/session.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/session.ts`
- [state.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/state.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/state.ts`
- [actions.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/actions.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/actions.ts`
- [admission.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/admission.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/admission.ts`
- [contracts.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/contracts.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/contracts.ts`
- [decision.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/decision.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/decision.ts`
- [independent-audit.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/independent-audit.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/independent-audit.ts`
- [session.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/session.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/session.ts`
- [state.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/state.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/state.ts`
- [capacity.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/capacity.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/capacity.ts`
- [contracts.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/contracts.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/contracts.ts`
- [index.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/index.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/index.ts`
- [counting.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/counting.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/counting.ts`
- [envelope.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/envelope.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/envelope.ts`
- [loader.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/loader.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/loader.ts`
- [phase.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/phase.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/phase.ts`
- [publish.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/publish.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/publish.ts`
- [readback.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/readback.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/readback.ts`
- [counting.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/counting.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/counting.ts`
- [envelope.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/envelope.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/envelope.ts`
- [loader.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/loader.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/loader.ts`
- [phase.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/phase.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/phase.ts`
- [rebuild.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/rebuild.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/rebuild.ts`
- [third-stream.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/third-stream.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/third-stream.ts`
- [writer.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/writer.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/writer.ts`
- [activation.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/activation.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/activation.ts`
- [contracts.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/contracts.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/contracts.ts`
- [destination.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/destination.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/destination.ts`
- [entry.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/entry.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/entry.ts`
- [envelope.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/envelope.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/envelope.ts`
- [io.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/io.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/io.ts`
- [ipc.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/ipc.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/ipc.ts`
- [plan.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/plan.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/plan.ts`
- [loader.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/producer/loader.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/producer/loader.ts`
- [phase.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/producer/phase.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/producer/phase.ts`
- [candidate.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/publish/candidate.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/publish/candidate.ts`
- [negative-controls.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/readback/negative-controls.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/readback/negative-controls.ts`
- [plan.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/readback/plan.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/readback/plan.ts`
- [readback.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/readback/readback.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/readback/readback.ts`
- [stream.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/stream.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/stream.ts`
- [fixture.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/testing/fixture.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/testing/fixture.ts`
- [local-writer.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/testing/local-writer.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/testing/local-writer.ts`
- [universe.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/universe.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/universe.ts`
- [loader.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/verifier/loader.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/verifier/loader.ts`
- [phase.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/verifier/phase.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/verifier/phase.ts`
- [plan.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/verifier/plan.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/verifier/plan.ts`
- [wire.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/wire.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/wire.ts`
- [writer-client.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/writer-client.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/writer-client.ts`
- [acceptance.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/acceptance.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/acceptance.ts`
- [action-controls.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/action-controls.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/action-controls.ts`
- [authority.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/authority.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/authority.ts`
- [budget.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/budget.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/budget.ts`
- [calendar.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/calendar.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/calendar.ts`
- [contracts.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/contracts.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/contracts.ts`
- [controls.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/controls.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/controls.ts`
- [diagnostics.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/diagnostics.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/diagnostics.ts`
- [final-evidence.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/final-evidence.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/final-evidence.ts`
- [fixtures.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/fixtures.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/fixtures.ts`
- [io-controls.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/io-controls.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/io-controls.ts`
- [io.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/io.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/io.ts`
- [ledger.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/ledger.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/ledger.ts`
- [plan.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/plan.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/plan.ts`
- [loader.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/loader.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/loader.ts`
- [normalize.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/normalize.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/normalize.ts`
- [parse.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/parse.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/parse.ts`
- [phase.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/phase.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/phase.ts`
- [publication-boundary-controls.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/publication-boundary-controls.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/publication-boundary-controls.ts`
- [publication.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/publication.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/publication.ts`
- [readback.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/readback.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/readback.ts`
- [roots.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/roots.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/roots.ts`
- [seals.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/seals.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/seals.ts`
- [shards.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/shards.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/shards.ts`
- [streaming-io.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/streaming-io.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/streaming-io.ts`
- [streaming-publication-verifier.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/streaming-publication-verifier.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/streaming-publication-verifier.ts`
- [streaming-publication.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/streaming-publication.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/streaming-publication.ts`
- [transport.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/transport.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/transport.ts`
- [loader.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/loader.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/loader.ts`
- [parse.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/parse.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/parse.ts`
- [phase.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/phase.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/phase.ts`
- [rebuild.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/rebuild.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/rebuild.ts`
- [requests.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/requests.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/requests.ts`
- [write-guard.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/write-guard.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/write-guard.ts`
- [canonical.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/canonical.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/canonical.ts`
- [company-actions.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/company-actions.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/company-actions.ts`
- [engine-contract.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/engine-contract.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/engine-contract.ts`
- [fixtures-bundles.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/fixtures-bundles.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/fixtures-bundles.ts`
- [fixtures.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/fixtures.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/fixtures.ts`
- [grid.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/grid.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/grid.ts`
- [index.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/index.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/index.ts`
- [ledger.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/ledger.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/ledger.ts`
- [metrics.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/metrics.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/metrics.ts`
- [orders.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/orders.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/orders.ts`
- [parity.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/parity.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/parity.ts`
- [publication.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/publication.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/publication.ts`
- [reducer.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/reducer.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/reducer.ts`
- [risk.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/risk.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/risk.ts`
- [runner.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/runner.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/runner.ts`
- [schemas.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/schemas.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/schemas.ts`
- [types.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/types.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/types.ts`
- [verifier.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/verifier.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/verifier.ts`
- [canonical.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/canonical.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/canonical.ts`
- [contract.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/contract.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/contract.ts`
- [decisions.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/decisions.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/decisions.ts`
- [economics.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/economics.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/economics.ts`
- [engine.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/engine.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/engine.ts`
- [event-schemas.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/event-schemas.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/event-schemas.ts`
- [fixture.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/fixture.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/fixture.ts`
- [hand-vectors.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/hand-vectors.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/hand-vectors.ts`
- [index.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/index.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/index.ts`
- [runner.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/runner.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/runner.ts`
- [schemas.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/schemas.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/schemas.ts`
- [session.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/session.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/session.ts`
- [source-guard.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/source-guard.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/source-guard.ts`
- [types.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/types.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/types.ts`
- [decision.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/decision.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/decision.ts`
- [economics.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/economics.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/economics.ts`
- [index.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/index.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/index.ts`
- [projector.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/projector.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/projector.ts`
- [resolution.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/resolution.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/resolution.ts`
- [runner.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/runner.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/runner.ts`
- [session.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/session.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/session.ts`
- [source-guard.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/source-guard.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/source-guard.ts`
- [adapter.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/adapter.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/adapter.ts`
- [authority.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/authority.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/authority.ts`
- [axes.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/axes.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/axes.ts`
- [capacity.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/capacity.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/capacity.ts`
- [constants.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/constants.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/constants.ts`
- [dag.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/dag.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/dag.ts`
- [dataset.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/dataset.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/dataset.ts`
- [date-rules.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/date-rules.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/date-rules.ts`
- [dual-root.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/dual-root.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/dual-root.ts`
- [fixtures.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/fixtures.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/fixtures.ts`
- [group-series.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/group-series.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/group-series.ts`
- [launcher-compatibility.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/launcher-compatibility.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/launcher-compatibility.ts`
- [legacy-parity.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/legacy-parity.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/legacy-parity.ts`
- [manifest.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/manifest.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/manifest.ts`
- [parent-set.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/parent-set.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/parent-set.ts`
- [decision.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/producer/decision.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/producer/decision.ts`
- [economics.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/producer/economics.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/producer/economics.ts`
- [runner.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/producer/runner.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/producer/runner.ts`
- [session.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/producer/session.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/producer/session.ts`
- [publication.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/publication.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/publication.ts`
- [qualification.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/qualification.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/qualification.ts`
- [producer-session.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/rational-cash-v1/producer-session.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/rational-cash-v1/producer-session.ts`
- [real-fields.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/real-fields.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/real-fields.ts`
- [sealed-verifier.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/sealed-verifier.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/sealed-verifier.ts`
- [shard-stream.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/shard-stream.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/shard-stream.ts`
- [signal.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/signal.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/signal.ts`
- [source-closure.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/source-closure.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/source-closure.ts`
- [streaming.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/streaming.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/streaming.ts`
- [strict-json.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/strict-json.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/strict-json.ts`
- [economic-replay.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/economic-replay.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/economic-replay.ts`
- [formulas.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/formulas.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/formulas.ts`
- [economics.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/economics.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/economics.ts`
- [intents.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/intents.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/intents.ts`
- [projector.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/projector.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/projector.ts`
- [rational-cash-intents.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/rational-cash-intents.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/rational-cash-intents.ts`
- [rational-cash-replay.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/rational-cash-replay.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/rational-cash-replay.ts`
- [replay.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/replay.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/replay.ts`
- [resolution.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/resolution.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/resolution.ts`
- [schemas.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/schemas.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/schemas.ts`
- [types.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/types.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/types.ts`
- [signal.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/signal.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/signal.ts`
- [verify.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/verify.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/verify.ts`
- [contracts.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/input-admission/contracts.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/input-admission/contracts.ts`
- [index.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/input-admission/index.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/input-admission/index.ts`
- [qualification.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/input-admission/qualification.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/input-admission/qualification.ts`
- [request.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/input-admission/request.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/input-admission/request.ts`
- [bridge.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/modelled-account-v1/bridge.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/modelled-account-v1/bridge.ts`
- [plan.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/modelled-account-v1/plan.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/modelled-account-v1/plan.ts`
- [policy.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/modelled-account-v1/policy.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/modelled-account-v1/policy.ts`
- [contracts.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/policy-baseline-v1/contracts.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/policy-baseline-v1/contracts.ts`
- [dataset.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/policy-baseline-v1/dataset.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/policy-baseline-v1/dataset.ts`
- [dependencies.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/policy-baseline-v1/dependencies.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/policy-baseline-v1/dependencies.ts`
- [execution.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/policy-baseline-v1/execution.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/policy-baseline-v1/execution.ts`
- [rights-decline.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/policy-baseline-v1/rights-decline.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/policy-baseline-v1/rights-decline.ts`
- [core.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/price-diagnostic-v1/core.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/price-diagnostic-v1/core.ts`
- [fs-guard.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/publication/fs-guard.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/publication/fs-guard.ts`
- [hash.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/publication/hash.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/publication/hash.ts`
- [index.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/publication/index.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/publication/index.ts`
- [publish.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/publication/publish.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/publication/publish.ts`
- [verify.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/publication/verify.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/publication/verify.ts`
- [work-root.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/publication/work-root.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/publication/work-root.ts`
- [authority.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/authority.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/authority.ts`
- [index.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/index.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/index.ts`
- [publication.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/publication.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/publication.ts`
- [runner.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/runner.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/runner.ts`
- [snapshot.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/snapshot.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/snapshot.ts`
- [verification.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/verification.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/verification.ts`
- [actions.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/actions.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/actions.ts`
- [admission.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/admission.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/admission.ts`
- [contracts.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/contracts.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/contracts.ts`
- [decision.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/decision.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/decision.ts`
- [independent-audit.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/independent-audit.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/independent-audit.ts`
- [session.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/session.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/session.ts`
- [state.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/state.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/state.ts`
- [contracts.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/rights-lifecycle-v1/contracts.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/rights-lifecycle-v1/contracts.ts`
- [independent-audit.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/rights-lifecycle-v1/independent-audit.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/rights-lifecycle-v1/independent-audit.ts`
- [state.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/rights-lifecycle-v1/state.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/rights-lifecycle-v1/state.ts`
- [canonical.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/canonical.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/canonical.ts`
- [constants.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/constants.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/constants.ts`
- [schemas.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/schemas.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/schemas.ts`
- [types.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/types.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/types.ts`
- [contracts.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/ten-year-wiring-v1/contracts.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/ten-year-wiring-v1/contracts.ts`
- [execution.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/ten-year-wiring-v1/execution.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/ten-year-wiring-v1/execution.ts`
- [independent-audit.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/ten-year-wiring-v1/independent-audit.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/ten-year-wiring-v1/independent-audit.ts`
- [positions.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/ten-year-wiring-v1/positions.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/ten-year-wiring-v1/positions.ts`
- [session.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/ten-year-wiring-v1/session.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/ten-year-wiring-v1/session.ts`
- [canonical.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/canonical.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/canonical.ts`
- [closed-schemas.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/closed-schemas.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/closed-schemas.ts`
- [derive.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/derive.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/derive.ts`
- [economics.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/economics.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/economics.ts`
- [index.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/index.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/index.ts`
- [publication.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/publication.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/publication.ts`
- [replay.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/replay.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/replay.ts`
- [source-guard.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/source-guard.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/source-guard.ts`
- [state.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/state.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/state.ts`
- [types.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/types.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/types.ts`
- [economics.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/economics.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/economics.ts`
- [index.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/index.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/index.ts`
- [projector.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/projector.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/projector.ts`
- [publication.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/publication.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/publication.ts`
- [replay.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/replay.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/replay.ts`
- [resolution.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/resolution.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/resolution.ts`
- [schemas.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/schemas.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/schemas.ts`
- [source-guard.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/source-guard.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/source-guard.ts`
- [types.ts](../../../backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/types.ts) · P06 · `backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/types.ts`
- [alert.ts](../../../backend/src/routes/alert.ts) · P10 · `backend/src/routes/alert.ts`
- [analysis.ts](../../../backend/src/routes/analysis.ts) · P03 / P13 · `backend/src/routes/analysis.ts`
- [asset.ts](../../../backend/src/routes/asset.ts) · P02 · `backend/src/routes/asset.ts`
- [assetStrategyRoutes.ts](../../../backend/src/routes/assetStrategyRoutes.ts) · P07 · `backend/src/routes/assetStrategyRoutes.ts`
- [auth.ts](../../../backend/src/routes/auth.ts) · P01 · `backend/src/routes/auth.ts`
- [backtest.ts](../../../backend/src/routes/backtest.ts) · P05 · `backend/src/routes/backtest.ts`
- [capture.ts](../../../backend/src/routes/capture.ts) · P09 · `backend/src/routes/capture.ts`
- [chat.ts](../../../backend/src/routes/chat.ts) · P11 · `backend/src/routes/chat.ts`
- [dailyReview.ts](../../../backend/src/routes/dailyReview.ts) · P09 · `backend/src/routes/dailyReview.ts`
- [externalBrain.ts](../../../backend/src/routes/externalBrain.ts) · P11 · `backend/src/routes/externalBrain.ts`
- [formalRelease.ts](../../../backend/src/routes/formalRelease.ts) · P07 · `backend/src/routes/formalRelease.ts`
- [fund.ts](../../../backend/src/routes/fund.ts) · P03 · `backend/src/routes/fund.ts`
- [investmentPolicy.ts](../../../backend/src/routes/investmentPolicy.ts) · P08 · `backend/src/routes/investmentPolicy.ts`
- [investmentWorkflow.ts](../../../backend/src/routes/investmentWorkflow.ts) · P08 · `backend/src/routes/investmentWorkflow.ts`
- [llm.ts](../../../backend/src/routes/llm.ts) · P11 · `backend/src/routes/llm.ts`
- [operation.ts](../../../backend/src/routes/operation.ts) · P10 · `backend/src/routes/operation.ts`
- [platformWorkflow.ts](../../../backend/src/routes/platformWorkflow.ts) · P08 · `backend/src/routes/platformWorkflow.ts`
- [portfolio.ts](../../../backend/src/routes/portfolio.ts) · P02 · `backend/src/routes/portfolio.ts`
- [portfolioBacktest.ts](../../../backend/src/routes/portfolioBacktest.ts) · P05 · `backend/src/routes/portfolioBacktest.ts`
- [portfolioExecution.ts](../../../backend/src/routes/portfolioExecution.ts) · P09 · `backend/src/routes/portfolioExecution.ts`
- [position.ts](../../../backend/src/routes/position.ts) · P02 · `backend/src/routes/position.ts`
- [price.ts](../../../backend/src/routes/price.ts) · P03 · `backend/src/routes/price.ts`
- [relativeRotation.ts](../../../backend/src/routes/relativeRotation.ts) · P04 · `backend/src/routes/relativeRotation.ts`
- [researchDividendLowVolV2.ts](../../../backend/src/routes/researchDividendLowVolV2.ts) · P06 · `backend/src/routes/researchDividendLowVolV2.ts`
- [researchDividendLowVolV3.ts](../../../backend/src/routes/researchDividendLowVolV3.ts) · P06 · `backend/src/routes/researchDividendLowVolV3.ts`
- [sinaUsMarketData.ts](../../../backend/src/routes/sinaUsMarketData.ts) · P03 · `backend/src/routes/sinaUsMarketData.ts`
- [stock.ts](../../../backend/src/routes/stock.ts) · P03 · `backend/src/routes/stock.ts`
- [strategy.ts](../../../backend/src/routes/strategy.ts) · P07 · `backend/src/routes/strategy.ts`
- [tag.ts](../../../backend/src/routes/tag.ts) · P02 · `backend/src/routes/tag.ts`
- [template.ts](../../../backend/src/routes/template.ts) · P02 · `backend/src/routes/template.ts`
- [tradeLedger.ts](../../../backend/src/routes/tradeLedger.ts) · P09 · `backend/src/routes/tradeLedger.ts`
- [transaction.ts](../../../backend/src/routes/transaction.ts) · P02 · `backend/src/routes/transaction.ts`
- [alertService.ts](../../../backend/src/services/alert/alertService.ts) · P10 · `backend/src/services/alert/alertService.ts`
- [alipayAllocationStrategy.ts](../../../backend/src/services/allocation/alipayAllocationStrategy.ts) · P08 · `backend/src/services/allocation/alipayAllocationStrategy.ts`
- [allocationPolicyService.ts](../../../backend/src/services/allocation/allocationPolicyService.ts) · P08 · `backend/src/services/allocation/allocationPolicyService.ts`
- [fundExposureContracts.ts](../../../backend/src/services/allocation/fundExposureContracts.ts) · P08 · `backend/src/services/allocation/fundExposureContracts.ts`
- [fundExposureSnapshotService.ts](../../../backend/src/services/allocation/fundExposureSnapshotService.ts) · P08 · `backend/src/services/allocation/fundExposureSnapshotService.ts`
- [portfolioAllocationPlanService.ts](../../../backend/src/services/allocation/portfolioAllocationPlanService.ts) · P08 · `backend/src/services/allocation/portfolioAllocationPlanService.ts`
- [portfolioDecisionKernel.ts](../../../backend/src/services/allocation/portfolioDecisionKernel.ts) · P08 · `backend/src/services/allocation/portfolioDecisionKernel.ts`
- [portfolioDecisionSnapshotService.ts](../../../backend/src/services/allocation/portfolioDecisionSnapshotService.ts) · P08 · `backend/src/services/allocation/portfolioDecisionSnapshotService.ts`
- [portfolioDisasterRiskPolicy.ts](../../../backend/src/services/allocation/portfolioDisasterRiskPolicy.ts) · P08 · `backend/src/services/allocation/portfolioDisasterRiskPolicy.ts`
- [portfolioExecutionFactService.ts](../../../backend/src/services/allocation/portfolioExecutionFactService.ts) · P08 · `backend/src/services/allocation/portfolioExecutionFactService.ts`
- [portfolioExecutionState.ts](../../../backend/src/services/allocation/portfolioExecutionState.ts) · P08 · `backend/src/services/allocation/portfolioExecutionState.ts`
- [portfolioExposureCalculator.ts](../../../backend/src/services/allocation/portfolioExposureCalculator.ts) · P08 · `backend/src/services/allocation/portfolioExposureCalculator.ts`
- [portfolioPriceAwareExecutionPolicy.ts](../../../backend/src/services/allocation/portfolioPriceAwareExecutionPolicy.ts) · P08 · `backend/src/services/allocation/portfolioPriceAwareExecutionPolicy.ts`
- [portfolioPublicProjection.ts](../../../backend/src/services/allocation/portfolioPublicProjection.ts) · P08 · `backend/src/services/allocation/portfolioPublicProjection.ts`
- [portfolioStrategyAdviceService.ts](../../../backend/src/services/allocation/portfolioStrategyAdviceService.ts) · P08 · `backend/src/services/allocation/portfolioStrategyAdviceService.ts`
- [analysisService.ts](../../../backend/src/services/analysis/analysisService.ts) · P13 · `backend/src/services/analysis/analysisService.ts`
- [dataGapRemediationService.ts](../../../backend/src/services/analysis/dataGapRemediationService.ts) · P13 · `backend/src/services/analysis/dataGapRemediationService.ts`
- [dataGapSummaryService.ts](../../../backend/src/services/analysis/dataGapSummaryService.ts) · P13 · `backend/src/services/analysis/dataGapSummaryService.ts`
- [dataGapTypes.ts](../../../backend/src/services/analysis/dataGapTypes.ts) · P13 · `backend/src/services/analysis/dataGapTypes.ts`
- [fivdRCapabilityState.ts](../../../backend/src/services/analysis/fivdRCapabilityState.ts) · P13 · `backend/src/services/analysis/fivdRCapabilityState.ts`
- [fivdRInterventionService.ts](../../../backend/src/services/analysis/fivdRInterventionService.ts) · P13 · `backend/src/services/analysis/fivdRInterventionService.ts`
- [fivdRProhibitedActions.ts](../../../backend/src/services/analysis/fivdRProhibitedActions.ts) · P13 · `backend/src/services/analysis/fivdRProhibitedActions.ts`
- [assetIdentityResolver.ts](../../../backend/src/services/asset/assetIdentityResolver.ts) · P02 · `backend/src/services/asset/assetIdentityResolver.ts`
- [assetService.ts](../../../backend/src/services/asset/assetService.ts) · P02 · `backend/src/services/asset/assetService.ts`
- [researchAssetIdentityService.ts](../../../backend/src/services/asset/researchAssetIdentityService.ts) · P02 · `backend/src/services/asset/researchAssetIdentityService.ts`
- [ashareOrderQuantity.ts](../../../backend/src/services/backtest/ashareOrderQuantity.ts) · P05 · `backend/src/services/backtest/ashareOrderQuantity.ts`
- [backtestService.ts](../../../backend/src/services/backtest/backtestService.ts) · P05 · `backend/src/services/backtest/backtestService.ts`
- [breadthWeighting.ts](../../../backend/src/services/backtest/breadthWeighting.ts) · P05 · `backend/src/services/backtest/breadthWeighting.ts`
- [cashActionLedger.ts](../../../backend/src/services/backtest/cashActionLedger.ts) · P05 · `backend/src/services/backtest/cashActionLedger.ts`
- [confirmedMarketBudget.ts](../../../backend/src/services/backtest/confirmedMarketBudget.ts) · P05 · `backend/src/services/backtest/confirmedMarketBudget.ts`
- [distributionCoverage.ts](../../../backend/src/services/backtest/distributionCoverage.ts) · P05 · `backend/src/services/backtest/distributionCoverage.ts`
- [equityOptimizationService.ts](../../../backend/src/services/backtest/equityOptimizationService.ts) · P05 · `backend/src/services/backtest/equityOptimizationService.ts`
- [explainableEquityStrategyResearchService.ts](../../../backend/src/services/backtest/explainableEquityStrategyResearchService.ts) · P05 · `backend/src/services/backtest/explainableEquityStrategyResearchService.ts`
- [explainableEquityUniverse.ts](../../../backend/src/services/backtest/explainableEquityUniverse.ts) · P05 · `backend/src/services/backtest/explainableEquityUniverse.ts`
- [goalConstrainedPortfolioResearchService.ts](../../../backend/src/services/backtest/goalConstrainedPortfolioResearchService.ts) · P05 · `backend/src/services/backtest/goalConstrainedPortfolioResearchService.ts`
- [gridReplayService.ts](../../../backend/src/services/backtest/gridReplayService.ts) · P05 · `backend/src/services/backtest/gridReplayService.ts`
- [hierarchicalEquityRotationResearchService.ts](../../../backend/src/services/backtest/hierarchicalEquityRotationResearchService.ts) · P05 · `backend/src/services/backtest/hierarchicalEquityRotationResearchService.ts`
- [pointInTimeGridSimulation.ts](../../../backend/src/services/backtest/pointInTimeGridSimulation.ts) · P05 · `backend/src/services/backtest/pointInTimeGridSimulation.ts`
- [profitTierPolicy.ts](../../../backend/src/services/backtest/profitTierPolicy.ts) · P05 · `backend/src/services/backtest/profitTierPolicy.ts`
- [reentryPriceGate.ts](../../../backend/src/services/backtest/reentryPriceGate.ts) · P05 · `backend/src/services/backtest/reentryPriceGate.ts`
- [scenarioComparisonService.ts](../../../backend/src/services/backtest/scenarioComparisonService.ts) · P05 · `backend/src/services/backtest/scenarioComparisonService.ts`
- [tonghuashunStrategyClosureService.ts](../../../backend/src/services/backtest/tonghuashunStrategyClosureService.ts) · P05 · `backend/src/services/backtest/tonghuashunStrategyClosureService.ts`
- [trailingScoreMean.ts](../../../backend/src/services/backtest/trailingScoreMean.ts) · P05 · `backend/src/services/backtest/trailingScoreMean.ts`
- [verifiedCashActions.ts](../../../backend/src/services/backtest/verifiedCashActions.ts) · P05 · `backend/src/services/backtest/verifiedCashActions.ts`
- [volatilityGridResearchService.ts](../../../backend/src/services/backtest/volatilityGridResearchService.ts) · P05 · `backend/src/services/backtest/volatilityGridResearchService.ts`
- [volatilityGridV4ResearchService.ts](../../../backend/src/services/backtest/volatilityGridV4ResearchService.ts) · P05 · `backend/src/services/backtest/volatilityGridV4ResearchService.ts`
- [screenshotCaptureService.ts](../../../backend/src/services/capture/screenshotCaptureService.ts) · P09 · `backend/src/services/capture/screenshotCaptureService.ts`
- [visionCaptureService.ts](../../../backend/src/services/capture/visionCaptureService.ts) · P09 · `backend/src/services/capture/visionCaptureService.ts`
- [chatLlmPlannerService.ts](../../../backend/src/services/chat/chatLlmPlannerService.ts) · P11 · `backend/src/services/chat/chatLlmPlannerService.ts`
- [famsChatService.ts](../../../backend/src/services/chat/famsChatService.ts) · P11 · `backend/src/services/chat/famsChatService.ts`
- [famsChatTypes.ts](../../../backend/src/services/chat/famsChatTypes.ts) · P11 · `backend/src/services/chat/famsChatTypes.ts`
- [piAgentCoreAdapter.ts](../../../backend/src/services/chat/piAgentCoreAdapter.ts) · P11 · `backend/src/services/chat/piAgentCoreAdapter.ts`
- [dividendFactSetService.ts](../../../backend/src/services/dividend-low-vol/dividendFactSetService.ts) · P06 · `backend/src/services/dividend-low-vol/dividendFactSetService.ts`
- [dividendLowVolAlertService.ts](../../../backend/src/services/dividend-low-vol/dividendLowVolAlertService.ts) · P06 · `backend/src/services/dividend-low-vol/dividendLowVolAlertService.ts`
- [dividendLowVolBacktestService.ts](../../../backend/src/services/dividend-low-vol/dividendLowVolBacktestService.ts) · P06 · `backend/src/services/dividend-low-vol/dividendLowVolBacktestService.ts`
- [dividendLowVolDataReadinessService.ts](../../../backend/src/services/dividend-low-vol/dividendLowVolDataReadinessService.ts) · P06 · `backend/src/services/dividend-low-vol/dividendLowVolDataReadinessService.ts`
- [dividendLowVolFivdRAdapter.ts](../../../backend/src/services/dividend-low-vol/dividendLowVolFivdRAdapter.ts) · P06 · `backend/src/services/dividend-low-vol/dividendLowVolFivdRAdapter.ts`
- [dividendLowVolInputBuilderService.ts](../../../backend/src/services/dividend-low-vol/dividendLowVolInputBuilderService.ts) · P06 · `backend/src/services/dividend-low-vol/dividendLowVolInputBuilderService.ts`
- [dividendLowVolRejectionTaxonomy.ts](../../../backend/src/services/dividend-low-vol/dividendLowVolRejectionTaxonomy.ts) · P06 · `backend/src/services/dividend-low-vol/dividendLowVolRejectionTaxonomy.ts`
- [dividendLowVolScoringService.ts](../../../backend/src/services/dividend-low-vol/dividendLowVolScoringService.ts) · P06 · `backend/src/services/dividend-low-vol/dividendLowVolScoringService.ts`
- [dividendLowVolStrategyService.ts](../../../backend/src/services/dividend-low-vol/dividendLowVolStrategyService.ts) · P06 · `backend/src/services/dividend-low-vol/dividendLowVolStrategyService.ts`
- [dividendLowVolTradingZoneService.ts](../../../backend/src/services/dividend-low-vol/dividendLowVolTradingZoneService.ts) · P06 · `backend/src/services/dividend-low-vol/dividendLowVolTradingZoneService.ts`
- [dividendLowVolTypes.ts](../../../backend/src/services/dividend-low-vol/dividendLowVolTypes.ts) · P06 · `backend/src/services/dividend-low-vol/dividendLowVolTypes.ts`
- [dividendLowVolUniverseService.ts](../../../backend/src/services/dividend-low-vol/dividendLowVolUniverseService.ts) · P06 · `backend/src/services/dividend-low-vol/dividendLowVolUniverseService.ts`
- [dividendTotalReturnAuditService.ts](../../../backend/src/services/dividend-low-vol/dividendTotalReturnAuditService.ts) · P06 · `backend/src/services/dividend-low-vol/dividendTotalReturnAuditService.ts`
- [formalProviderIngestionService.ts](../../../backend/src/services/dividend-low-vol/formalProviderIngestionService.ts) · P06 · `backend/src/services/dividend-low-vol/formalProviderIngestionService.ts`
- [freeSourceBenchmarkService.ts](../../../backend/src/services/dividend-low-vol/freeSourceBenchmarkService.ts) · P06 · `backend/src/services/dividend-low-vol/freeSourceBenchmarkService.ts`
- [externalBrainAskService.ts](../../../backend/src/services/external-brain/externalBrainAskService.ts) · P11 · `backend/src/services/external-brain/externalBrainAskService.ts`
- [externalBrainPolicyService.ts](../../../backend/src/services/external-brain/externalBrainPolicyService.ts) · P11 · `backend/src/services/external-brain/externalBrainPolicyService.ts`
- [externalBrainReadService.ts](../../../backend/src/services/external-brain/externalBrainReadService.ts) · P11 · `backend/src/services/external-brain/externalBrainReadService.ts`
- [externalBrainTypes.ts](../../../backend/src/services/external-brain/externalBrainTypes.ts) · P11 · `backend/src/services/external-brain/externalBrainTypes.ts`
- [sourceRef.ts](../../../backend/src/services/external-brain/sourceRef.ts) · P11 · `backend/src/services/external-brain/sourceRef.ts`
- [deferredHumanReviewQueueService.ts](../../../backend/src/services/formal-release/deferredHumanReviewQueueService.ts) · P07 · `backend/src/services/formal-release/deferredHumanReviewQueueService.ts`
- [executionIsolationService.ts](../../../backend/src/services/formal-release/executionIsolationService.ts) · P07 · `backend/src/services/formal-release/executionIsolationService.ts`
- [formalBenchmarkService.ts](../../../backend/src/services/formal-release/formalBenchmarkService.ts) · P07 · `backend/src/services/formal-release/formalBenchmarkService.ts`
- [formalDataEvidenceBuilderService.ts](../../../backend/src/services/formal-release/formalDataEvidenceBuilderService.ts) · P07 · `backend/src/services/formal-release/formalDataEvidenceBuilderService.ts`
- [formalDataProviderService.ts](../../../backend/src/services/formal-release/formalDataProviderService.ts) · P07 · `backend/src/services/formal-release/formalDataProviderService.ts`
- [formalReleaseHash.ts](../../../backend/src/services/formal-release/formalReleaseHash.ts) · P07 · `backend/src/services/formal-release/formalReleaseHash.ts`
- [formalReleasePackageService.ts](../../../backend/src/services/formal-release/formalReleasePackageService.ts) · P07 · `backend/src/services/formal-release/formalReleasePackageService.ts`
- [formalReviewerAuth.ts](../../../backend/src/services/formal-release/formalReviewerAuth.ts) · P07 · `backend/src/services/formal-release/formalReviewerAuth.ts`
- [formalValidationProfileService.ts](../../../backend/src/services/formal-release/formalValidationProfileService.ts) · P07 · `backend/src/services/formal-release/formalValidationProfileService.ts`
- [formalValidationService.ts](../../../backend/src/services/formal-release/formalValidationService.ts) · P07 · `backend/src/services/formal-release/formalValidationService.ts`
- [freePointInTimeSnapshotService.ts](../../../backend/src/services/formal-release/freePointInTimeSnapshotService.ts) · P07 · `backend/src/services/formal-release/freePointInTimeSnapshotService.ts`
- [humanAcceptanceDraftService.ts](../../../backend/src/services/formal-release/humanAcceptanceDraftService.ts) · P07 · `backend/src/services/formal-release/humanAcceptanceDraftService.ts`
- [manualSignoffService.ts](../../../backend/src/services/formal-release/manualSignoffService.ts) · P07 · `backend/src/services/formal-release/manualSignoffService.ts`
- [pointInTimeCandidateEvidenceService.ts](../../../backend/src/services/formal-release/pointInTimeCandidateEvidenceService.ts) · P07 · `backend/src/services/formal-release/pointInTimeCandidateEvidenceService.ts`
- [pointInTimeDataProviderService.ts](../../../backend/src/services/formal-release/pointInTimeDataProviderService.ts) · P07 · `backend/src/services/formal-release/pointInTimeDataProviderService.ts`
- [publicSourceEvidenceService.ts](../../../backend/src/services/formal-release/publicSourceEvidenceService.ts) · P07 · `backend/src/services/formal-release/publicSourceEvidenceService.ts`
- [releaseCandidateSetService.ts](../../../backend/src/services/formal-release/releaseCandidateSetService.ts) · P07 · `backend/src/services/formal-release/releaseCandidateSetService.ts`
- [releaseGateService.ts](../../../backend/src/services/formal-release/releaseGateService.ts) · P07 · `backend/src/services/formal-release/releaseGateService.ts`
- [databaseIntegrity.ts](../../../backend/src/services/integrity/databaseIntegrity.ts) · P10 · `backend/src/services/integrity/databaseIntegrity.ts`
- [eligibility.ts](../../../backend/src/services/integrity/eligibility.ts) · P10 · `backend/src/services/integrity/eligibility.ts`
- [identity.ts](../../../backend/src/services/integrity/identity.ts) · P10 · `backend/src/services/integrity/identity.ts`
- [integrityEvidence.ts](../../../backend/src/services/integrity/integrityEvidence.ts) · P10 · `backend/src/services/integrity/integrityEvidence.ts`
- [investmentPolicyContract.ts](../../../backend/src/services/investment-policy/investmentPolicyContract.ts) · P08 · `backend/src/services/investment-policy/investmentPolicyContract.ts`
- [investmentPolicyService.ts](../../../backend/src/services/investment-policy/investmentPolicyService.ts) · P08 · `backend/src/services/investment-policy/investmentPolicyService.ts`
- [accountScopeResolver.ts](../../../backend/src/services/investment-workflow/accountScopeResolver.ts) · P08 · `backend/src/services/investment-workflow/accountScopeResolver.ts`
- [arc1C4SignalEngine.ts](../../../backend/src/services/investment-workflow/arc1C4SignalEngine.ts) · P08 · `backend/src/services/investment-workflow/arc1C4SignalEngine.ts`
- [arc1MarketSnapshot.ts](../../../backend/src/services/investment-workflow/arc1MarketSnapshot.ts) · P08 · `backend/src/services/investment-workflow/arc1MarketSnapshot.ts`
- [assetStrategyAssignmentService.ts](../../../backend/src/services/investment-workflow/assetStrategyAssignmentService.ts) · P08 · `backend/src/services/investment-workflow/assetStrategyAssignmentService.ts`
- [c4ForwardDailyCycleService.ts](../../../backend/src/services/investment-workflow/c4ForwardDailyCycleService.ts) · P08 · `backend/src/services/investment-workflow/c4ForwardDailyCycleService.ts`
- [c4ForwardShadowRunService.ts](../../../backend/src/services/investment-workflow/c4ForwardShadowRunService.ts) · P08 · `backend/src/services/investment-workflow/c4ForwardShadowRunService.ts`
- [c4ForwardVirtualLedgerService.ts](../../../backend/src/services/investment-workflow/c4ForwardVirtualLedgerService.ts) · P08 · `backend/src/services/investment-workflow/c4ForwardVirtualLedgerService.ts`
- [c4SignalBackfill.ts](../../../backend/src/services/investment-workflow/c4SignalBackfill.ts) · P08 · `backend/src/services/investment-workflow/c4SignalBackfill.ts`
- [forwardPerformanceService.ts](../../../backend/src/services/investment-workflow/forwardPerformanceService.ts) · P08 · `backend/src/services/investment-workflow/forwardPerformanceService.ts`
- [forwardProvenance.ts](../../../backend/src/services/investment-workflow/forwardProvenance.ts) · P08 · `backend/src/services/investment-workflow/forwardProvenance.ts`
- [forwardSessionLedger.ts](../../../backend/src/services/investment-workflow/forwardSessionLedger.ts) · P08 · `backend/src/services/investment-workflow/forwardSessionLedger.ts`
- [forwardShadowVirtualEngine.ts](../../../backend/src/services/investment-workflow/forwardShadowVirtualEngine.ts) · P08 · `backend/src/services/investment-workflow/forwardShadowVirtualEngine.ts`
- [investmentStrategyResultContract.ts](../../../backend/src/services/investment-workflow/investmentStrategyResultContract.ts) · P08 · `backend/src/services/investment-workflow/investmentStrategyResultContract.ts`
- [investmentWorkflowService.ts](../../../backend/src/services/investment-workflow/investmentWorkflowService.ts) · P08 · `backend/src/services/investment-workflow/investmentWorkflowService.ts`
- [migrationReadiness.ts](../../../backend/src/services/investment-workflow/migrationReadiness.ts) · P08 · `backend/src/services/investment-workflow/migrationReadiness.ts`
- [operationalReadinessService.ts](../../../backend/src/services/investment-workflow/operationalReadinessService.ts) · P08 · `backend/src/services/investment-workflow/operationalReadinessService.ts`
- [platformWorkflowComposition.ts](../../../backend/src/services/investment-workflow/platformWorkflowComposition.ts) · P08 · `backend/src/services/investment-workflow/platformWorkflowComposition.ts`
- [rotationVolatilityStrategyService.ts](../../../backend/src/services/investment-workflow/rotationVolatilityStrategyService.ts) · P08 · `backend/src/services/investment-workflow/rotationVolatilityStrategyService.ts`
- [strategyAssignmentResolver.ts](../../../backend/src/services/investment-workflow/strategyAssignmentResolver.ts) · P08 · `backend/src/services/investment-workflow/strategyAssignmentResolver.ts`
- [tonghuashunWorkflowDescriptor.ts](../../../backend/src/services/investment-workflow/tonghuashunWorkflowDescriptor.ts) · P08 · `backend/src/services/investment-workflow/tonghuashunWorkflowDescriptor.ts`
- [twoStrategyApplicationService.ts](../../../backend/src/services/investment-workflow/twoStrategyApplicationService.ts) · P08 · `backend/src/services/investment-workflow/twoStrategyApplicationService.ts`
- [llmRuntimeStatusService.ts](../../../backend/src/services/llm/llmRuntimeStatusService.ts) · P11 · `backend/src/services/llm/llmRuntimeStatusService.ts`
- [llmService.ts](../../../backend/src/services/llm/llmService.ts) · P11 · `backend/src/services/llm/llmService.ts`
- [assetTrendService.ts](../../../backend/src/services/market-data/assetTrendService.ts) · P03 · `backend/src/services/market-data/assetTrendService.ts`
- [completedSessionFreshness.ts](../../../backend/src/services/market-data/completedSessionFreshness.ts) · P03 · `backend/src/services/market-data/completedSessionFreshness.ts`
- [formalProviderPreflight.ts](../../../backend/src/services/market-data/formalProviderPreflight.ts) · P03 · `backend/src/services/market-data/formalProviderPreflight.ts`
- [holdingsHistoryPreheatService.ts](../../../backend/src/services/market-data/holdingsHistoryPreheatService.ts) · P03 · `backend/src/services/market-data/holdingsHistoryPreheatService.ts`
- [marketBarCacheService.ts](../../../backend/src/services/market-data/marketBarCacheService.ts) · P03 · `backend/src/services/market-data/marketBarCacheService.ts`
- [marketDataFreshnessService.ts](../../../backend/src/services/market-data/marketDataFreshnessService.ts) · P03 · `backend/src/services/market-data/marketDataFreshnessService.ts`
- [marketDataReliabilityService.ts](../../../backend/src/services/market-data/marketDataReliabilityService.ts) · P03 · `backend/src/services/market-data/marketDataReliabilityService.ts`
- [marketDataService.ts](../../../backend/src/services/market-data/marketDataService.ts) · P03 · `backend/src/services/market-data/marketDataService.ts`
- [marketFeatureDailyService.ts](../../../backend/src/services/market-data/marketFeatureDailyService.ts) · P03 · `backend/src/services/market-data/marketFeatureDailyService.ts`
- [quoteEvidence.ts](../../../backend/src/services/market-data/quoteEvidence.ts) · P03 · `backend/src/services/market-data/quoteEvidence.ts`
- [securityStatusService.ts](../../../backend/src/services/market-data/securityStatusService.ts) · P03 · `backend/src/services/market-data/securityStatusService.ts`
- [sinaUsMarketDataService.ts](../../../backend/src/services/market-data/sinaUsMarketDataService.ts) · P03 · `backend/src/services/market-data/sinaUsMarketDataService.ts`
- [portfolioMcpAuthService.ts](../../../backend/src/services/mcp/portfolioMcpAuthService.ts) · P01 · `backend/src/services/mcp/portfolioMcpAuthService.ts`
- [portfolioMcpOAuthService.ts](../../../backend/src/services/mcp/portfolioMcpOAuthService.ts) · P01 · `backend/src/services/mcp/portfolioMcpOAuthService.ts`
- [portfolioMcpScopes.ts](../../../backend/src/services/mcp/portfolioMcpScopes.ts) · P01 · `backend/src/services/mcp/portfolioMcpScopes.ts`
- [portfolioWorkflowFacade.ts](../../../backend/src/services/mcp/portfolioWorkflowFacade.ts) · P01 · `backend/src/services/mcp/portfolioWorkflowFacade.ts`
- [factsetRefreshScheduler.ts](../../../backend/src/services/operation/factsetRefreshScheduler.ts) · P10 · `backend/src/services/operation/factsetRefreshScheduler.ts`
- [operationService.ts](../../../backend/src/services/operation/operationService.ts) · P10 · `backend/src/services/operation/operationService.ts`
- [portfolioService.ts](../../../backend/src/services/portfolio/portfolioService.ts) · P02 · `backend/src/services/portfolio/portfolioService.ts`
- [alipayPortfolioComparisonHtml.ts](../../../backend/src/services/portfolio-backtest/alipayPortfolioComparisonHtml.ts) · P05 · `backend/src/services/portfolio-backtest/alipayPortfolioComparisonHtml.ts`
- [alipayPortfolioComparisonService.ts](../../../backend/src/services/portfolio-backtest/alipayPortfolioComparisonService.ts) · P05 · `backend/src/services/portfolio-backtest/alipayPortfolioComparisonService.ts`
- [alipayThresholdSensitivityHtml.ts](../../../backend/src/services/portfolio-backtest/alipayThresholdSensitivityHtml.ts) · P05 · `backend/src/services/portfolio-backtest/alipayThresholdSensitivityHtml.ts`
- [classicPortfolioStudyService.ts](../../../backend/src/services/portfolio-backtest/classicPortfolioStudyService.ts) · P05 · `backend/src/services/portfolio-backtest/classicPortfolioStudyService.ts`
- [dividendLowVolPortfolioBasketService.ts](../../../backend/src/services/portfolio-backtest/dividendLowVolPortfolioBasketService.ts) · P05 · `backend/src/services/portfolio-backtest/dividendLowVolPortfolioBasketService.ts`
- [lookthroughLongHorizonEngine.ts](../../../backend/src/services/portfolio-backtest/lookthroughLongHorizonEngine.ts) · P05 · `backend/src/services/portfolio-backtest/lookthroughLongHorizonEngine.ts`
- [lookthroughLongHorizonService.ts](../../../backend/src/services/portfolio-backtest/lookthroughLongHorizonService.ts) · P05 · `backend/src/services/portfolio-backtest/lookthroughLongHorizonService.ts`
- [portfolioBacktestEngine.ts](../../../backend/src/services/portfolio-backtest/portfolioBacktestEngine.ts) · P05 · `backend/src/services/portfolio-backtest/portfolioBacktestEngine.ts`
- [portfolioBacktestInputBuilder.ts](../../../backend/src/services/portfolio-backtest/portfolioBacktestInputBuilder.ts) · P05 · `backend/src/services/portfolio-backtest/portfolioBacktestInputBuilder.ts`
- [portfolioBacktestResearchStandard.ts](../../../backend/src/services/portfolio-backtest/portfolioBacktestResearchStandard.ts) · P05 · `backend/src/services/portfolio-backtest/portfolioBacktestResearchStandard.ts`
- [portfolioBacktestReviewService.ts](../../../backend/src/services/portfolio-backtest/portfolioBacktestReviewService.ts) · P05 · `backend/src/services/portfolio-backtest/portfolioBacktestReviewService.ts`
- [portfolioBacktestTypes.ts](../../../backend/src/services/portfolio-backtest/portfolioBacktestTypes.ts) · P05 · `backend/src/services/portfolio-backtest/portfolioBacktestTypes.ts`
- [portfolioBenchmarkService.ts](../../../backend/src/services/portfolio-backtest/portfolioBenchmarkService.ts) · P05 · `backend/src/services/portfolio-backtest/portfolioBenchmarkService.ts`
- [portfolioFixedRuleStudyService.ts](../../../backend/src/services/portfolio-backtest/portfolioFixedRuleStudyService.ts) · P05 · `backend/src/services/portfolio-backtest/portfolioFixedRuleStudyService.ts`
- [portfolioProxyMarketDataService.ts](../../../backend/src/services/portfolio-backtest/portfolioProxyMarketDataService.ts) · P05 · `backend/src/services/portfolio-backtest/portfolioProxyMarketDataService.ts`
- [portfolioScenarioEngine.ts](../../../backend/src/services/portfolio-backtest/portfolioScenarioEngine.ts) · P05 · `backend/src/services/portfolio-backtest/portfolioScenarioEngine.ts`
- [portfolioStrategyRegistry.ts](../../../backend/src/services/portfolio-backtest/portfolioStrategyRegistry.ts) · P05 · `backend/src/services/portfolio-backtest/portfolioStrategyRegistry.ts`
- [portfolioWorkflowStressEngine.ts](../../../backend/src/services/portfolio-backtest/portfolioWorkflowStressEngine.ts) · P05 · `backend/src/services/portfolio-backtest/portfolioWorkflowStressEngine.ts`
- [positionAdviceService.ts](../../../backend/src/services/position/positionAdviceService.ts) · P02 · `backend/src/services/position/positionAdviceService.ts`
- [positionService.ts](../../../backend/src/services/position/positionService.ts) · P02 · `backend/src/services/position/positionService.ts`
- [priceService.ts](../../../backend/src/services/price/priceService.ts) · P03 · `backend/src/services/price/priceService.ts`
- [industryCrowdingBackfillScheduler.ts](../../../backend/src/services/relative-rotation/industryCrowdingBackfillScheduler.ts) · P04 · `backend/src/services/relative-rotation/industryCrowdingBackfillScheduler.ts`
- [industryCrowdingService.ts](../../../backend/src/services/relative-rotation/industryCrowdingService.ts) · P04 · `backend/src/services/relative-rotation/industryCrowdingService.ts`
- [industryEtfGuardedRrgBacktest.ts](../../../backend/src/services/relative-rotation/industryEtfGuardedRrgBacktest.ts) · P04 · `backend/src/services/relative-rotation/industryEtfGuardedRrgBacktest.ts`
- [industryEtfRegistry.ts](../../../backend/src/services/relative-rotation/industryEtfRegistry.ts) · P04 · `backend/src/services/relative-rotation/industryEtfRegistry.ts`
- [industryEtfRotationBacktestService.ts](../../../backend/src/services/relative-rotation/industryEtfRotationBacktestService.ts) · P04 · `backend/src/services/relative-rotation/industryEtfRotationBacktestService.ts`
- [industryEtfTrendBacktest.ts](../../../backend/src/services/relative-rotation/industryEtfTrendBacktest.ts) · P04 · `backend/src/services/relative-rotation/industryEtfTrendBacktest.ts`
- [portfolioRelativeRotationService.ts](../../../backend/src/services/relative-rotation/portfolioRelativeRotationService.ts) · P04 · `backend/src/services/relative-rotation/portfolioRelativeRotationService.ts`
- [relativeRotationResearchStudyService.ts](../../../backend/src/services/relative-rotation/relativeRotationResearchStudyService.ts) · P04 · `backend/src/services/relative-rotation/relativeRotationResearchStudyService.ts`
- [relativeRotationService.ts](../../../backend/src/services/relative-rotation/relativeRotationService.ts) · P04 · `backend/src/services/relative-rotation/relativeRotationService.ts`
- [relativeRotationUniverseService.ts](../../../backend/src/services/relative-rotation/relativeRotationUniverseService.ts) · P04 · `backend/src/services/relative-rotation/relativeRotationUniverseService.ts`
- [dividendLowVolV2InteractiveBacktestService.ts](../../../backend/src/services/research/dividendLowVolV2InteractiveBacktestService.ts) · P06 · `backend/src/services/research/dividendLowVolV2InteractiveBacktestService.ts`
- [dividendLowVolV2ResearchService.ts](../../../backend/src/services/research/dividendLowVolV2ResearchService.ts) · P06 · `backend/src/services/research/dividendLowVolV2ResearchService.ts`
- [dividendLowVolV3BacktestDashboardService.ts](../../../backend/src/services/research/dividendLowVolV3BacktestDashboardService.ts) · P06 · `backend/src/services/research/dividendLowVolV3BacktestDashboardService.ts`
- [dividendLowVolV3EvidencePaths.ts](../../../backend/src/services/research/dividendLowVolV3EvidencePaths.ts) · P06 · `backend/src/services/research/dividendLowVolV3EvidencePaths.ts`
- [dividendLowVolV3MaintenanceService.ts](../../../backend/src/services/research/dividendLowVolV3MaintenanceService.ts) · P06 · `backend/src/services/research/dividendLowVolV3MaintenanceService.ts`
- [dividendLowVolV3RuntimeService.ts](../../../backend/src/services/research/dividendLowVolV3RuntimeService.ts) · P06 · `backend/src/services/research/dividendLowVolV3RuntimeService.ts`
- [dividendLowVolV3ShadowScheduler.ts](../../../backend/src/services/research/dividendLowVolV3ShadowScheduler.ts) · P06 · `backend/src/services/research/dividendLowVolV3ShadowScheduler.ts`
- [dividendLowVolV3StudyService.ts](../../../backend/src/services/research/dividendLowVolV3StudyService.ts) · P06 · `backend/src/services/research/dividendLowVolV3StudyService.ts`
- [alipayOneClickReviewService.ts](../../../backend/src/services/review/alipayOneClickReviewService.ts) · P09 · `backend/src/services/review/alipayOneClickReviewService.ts`
- [alipayResearchWorkflowScheduler.ts](../../../backend/src/services/review/alipayResearchWorkflowScheduler.ts) · P09 · `backend/src/services/review/alipayResearchWorkflowScheduler.ts`
- [alipayResearchWorkflowService.ts](../../../backend/src/services/review/alipayResearchWorkflowService.ts) · P09 · `backend/src/services/review/alipayResearchWorkflowService.ts`
- [brokerReviewReconciliationService.ts](../../../backend/src/services/review/brokerReviewReconciliationService.ts) · P09 · `backend/src/services/review/brokerReviewReconciliationService.ts`
- [brokerReviewReminderScheduler.ts](../../../backend/src/services/review/brokerReviewReminderScheduler.ts) · P09 · `backend/src/services/review/brokerReviewReminderScheduler.ts`
- [dailyReviewHtmlService.ts](../../../backend/src/services/review/dailyReviewHtmlService.ts) · P09 · `backend/src/services/review/dailyReviewHtmlService.ts`
- [dailyReviewScheduler.ts](../../../backend/src/services/review/dailyReviewScheduler.ts) · P09 · `backend/src/services/review/dailyReviewScheduler.ts`
- [dailyReviewService.ts](../../../backend/src/services/review/dailyReviewService.ts) · P09 · `backend/src/services/review/dailyReviewService.ts`
- [dailyReviewSynthesisService.ts](../../../backend/src/services/review/dailyReviewSynthesisService.ts) · P09 · `backend/src/services/review/dailyReviewSynthesisService.ts`
- [dailyReviewWorkflowService.ts](../../../backend/src/services/review/dailyReviewWorkflowService.ts) · P09 · `backend/src/services/review/dailyReviewWorkflowService.ts`
- [positionEvidenceWorker.ts](../../../backend/src/services/review/positionEvidenceWorker.ts) · P09 · `backend/src/services/review/positionEvidenceWorker.ts`
- [volatilityDraftSafetyService.ts](../../../backend/src/services/review/volatilityDraftSafetyService.ts) · P09 · `backend/src/services/review/volatilityDraftSafetyService.ts`
- [volatilityWorkflowService.ts](../../../backend/src/services/review/volatilityWorkflowService.ts) · P09 · `backend/src/services/review/volatilityWorkflowService.ts`
- [runtimeHealthService.ts](../../../backend/src/services/runtime/runtimeHealthService.ts) · P10 · `backend/src/services/runtime/runtimeHealthService.ts`
- [sqliteBackupService.ts](../../../backend/src/services/runtime/sqliteBackupService.ts) · P10 · `backend/src/services/runtime/sqliteBackupService.ts`
- [sqliteRestoreService.ts](../../../backend/src/services/runtime/sqliteRestoreService.ts) · P10 · `backend/src/services/runtime/sqliteRestoreService.ts`
- [stockScreenerService.ts](../../../backend/src/services/screener/stockScreenerService.ts) · P03 · `backend/src/services/screener/stockScreenerService.ts`
- [actualPerformanceContracts.ts](../../../backend/src/services/strategy/actualPerformanceContracts.ts) · P07 · `backend/src/services/strategy/actualPerformanceContracts.ts`
- [actualPerformanceReadModel.ts](../../../backend/src/services/strategy/actualPerformanceReadModel.ts) · P07 · `backend/src/services/strategy/actualPerformanceReadModel.ts`
- [assetStrategyCatalog.ts](../../../backend/src/services/strategy/assetStrategyCatalog.ts) · P07 · `backend/src/services/strategy/assetStrategyCatalog.ts`
- [automaticReanchorPolicy.ts](../../../backend/src/services/strategy/automaticReanchorPolicy.ts) · P07 · `backend/src/services/strategy/automaticReanchorPolicy.ts`
- [downtrendReanchorService.ts](../../../backend/src/services/strategy/downtrendReanchorService.ts) · P07 · `backend/src/services/strategy/downtrendReanchorService.ts`
- [gridStrategyService.ts](../../../backend/src/services/strategy/gridStrategyService.ts) · P07 · `backend/src/services/strategy/gridStrategyService.ts`
- [managedStrategyConfigService.ts](../../../backend/src/services/strategy/managedStrategyConfigService.ts) · P07 · `backend/src/services/strategy/managedStrategyConfigService.ts`
- [strategyPerformanceReadModel.ts](../../../backend/src/services/strategy/strategyPerformanceReadModel.ts) · P07 · `backend/src/services/strategy/strategyPerformanceReadModel.ts`
- [externalTechnicalDataProvider.ts](../../../backend/src/services/technical/externalTechnicalDataProvider.ts) · P03 · `backend/src/services/technical/externalTechnicalDataProvider.ts`
- [fundamentalDataProvider.ts](../../../backend/src/services/technical/fundamentalDataProvider.ts) · P03 · `backend/src/services/technical/fundamentalDataProvider.ts`
- [newsDataProvider.ts](../../../backend/src/services/technical/newsDataProvider.ts) · P03 · `backend/src/services/technical/newsDataProvider.ts`
- [stockAnalysisFactSet.ts](../../../backend/src/services/technical/stockAnalysisFactSet.ts) · P03 · `backend/src/services/technical/stockAnalysisFactSet.ts`
- [stockAnalysisService.ts](../../../backend/src/services/technical/stockAnalysisService.ts) · P03 · `backend/src/services/technical/stockAnalysisService.ts`
- [stockAnalysisSummaryService.ts](../../../backend/src/services/technical/stockAnalysisSummaryService.ts) · P03 · `backend/src/services/technical/stockAnalysisSummaryService.ts`
- [stockMarketTrendService.ts](../../../backend/src/services/technical/stockMarketTrendService.ts) · P03 · `backend/src/services/technical/stockMarketTrendService.ts`
- [technicalAdviceModelRegistry.ts](../../../backend/src/services/technical/technicalAdviceModelRegistry.ts) · P03 · `backend/src/services/technical/technicalAdviceModelRegistry.ts`
- [technicalIndicatorService.ts](../../../backend/src/services/technical/technicalIndicatorService.ts) · P03 · `backend/src/services/technical/technicalIndicatorService.ts`
- [technicalService.ts](../../../backend/src/services/technical/technicalService.ts) · P03 · `backend/src/services/technical/technicalService.ts`
- [planExecutionService.ts](../../../backend/src/services/trade-ledger/planExecutionService.ts) · P09 · `backend/src/services/trade-ledger/planExecutionService.ts`
- [tradeLedgerService.ts](../../../backend/src/services/trade-ledger/tradeLedgerService.ts) · P09 · `backend/src/services/trade-ledger/tradeLedgerService.ts`
- [transactionService.ts](../../../backend/src/services/transaction/transactionService.ts) · P02 · `backend/src/services/transaction/transactionService.ts`
- [alternativeAssetFactsetService.ts](../../../backend/src/services/valuation/alternativeAssetFactsetService.ts) · P03 · `backend/src/services/valuation/alternativeAssetFactsetService.ts`
- [alternativeAssetHistoryBackfillService.ts](../../../backend/src/services/valuation/alternativeAssetHistoryBackfillService.ts) · P03 · `backend/src/services/valuation/alternativeAssetHistoryBackfillService.ts`
- [valueAssessmentService.ts](../../../backend/src/services/valuation/valueAssessmentService.ts) · P03 · `backend/src/services/valuation/valueAssessmentService.ts`
- [volatilityBacktestService.ts](../../../backend/src/services/volatility-sleeve/volatilityBacktestService.ts) · P09 · `backend/src/services/volatility-sleeve/volatilityBacktestService.ts`
- [volatilitySleeveService.ts](../../../backend/src/services/volatility-sleeve/volatilitySleeveService.ts) · P09 · `backend/src/services/volatility-sleeve/volatilitySleeveService.ts`
- [js-yaml.d.ts](../../../backend/src/types/js-yaml.d.ts) · 共享基础 · `backend/src/types/js-yaml.d.ts`
- [fundUtils.ts](../../../backend/src/utils/fundUtils.ts) · 共享基础 · `backend/src/utils/fundUtils.ts`
- [httpJson.ts](../../../backend/src/utils/httpJson.ts) · 共享基础 · `backend/src/utils/httpJson.ts`
- [logger.ts](../../../backend/src/utils/logger.ts) · 共享基础 · `backend/src/utils/logger.ts`
- [stockUtils.ts](../../../backend/src/utils/stockUtils.ts) · 共享基础 · `backend/src/utils/stockUtils.ts`
- [user.ts](../../../backend/src/utils/user.ts) · 共享基础 · `backend/src/utils/user.ts`
- [dailyReviewEvidenceWorker.ts](../../../backend/src/workers/dailyReviewEvidenceWorker.ts) · P09 / P10 · `backend/src/workers/dailyReviewEvidenceWorker.ts`
- [router.ts](../../../backend/src/workflow/router.ts) · P11 · `backend/src/workflow/router.ts`
- [App.tsx](../../../frontend/src/App.tsx) · P01 / 共享界面 · `frontend/src/App.tsx`
- [CandidateScoreBreakdown.tsx](../../../frontend/src/components/analysis/CandidateScoreBreakdown.tsx) · P03 / P13 · `frontend/src/components/analysis/CandidateScoreBreakdown.tsx`
- [DataGapPanel.tsx](../../../frontend/src/components/analysis/DataGapPanel.tsx) · P03 / P13 · `frontend/src/components/analysis/DataGapPanel.tsx`
- [FivdRStatusBanner.tsx](../../../frontend/src/components/analysis/FivdRStatusBanner.tsx) · P03 / P13 · `frontend/src/components/analysis/FivdRStatusBanner.tsx`
- [DividendLowVolV2BacktestWorkspace.tsx](../../../frontend/src/components/backtest/DividendLowVolV2BacktestWorkspace.tsx) · P05 · `frontend/src/components/backtest/DividendLowVolV2BacktestWorkspace.tsx`
- [DividendLowVolV3BacktestDashboard.tsx](../../../frontend/src/components/backtest/DividendLowVolV3BacktestDashboard.tsx) · P05 · `frontend/src/components/backtest/DividendLowVolV3BacktestDashboard.tsx`
- [DividendLowVolV3Workspace.tsx](../../../frontend/src/components/backtest/DividendLowVolV3Workspace.tsx) · P05 · `frontend/src/components/backtest/DividendLowVolV3Workspace.tsx`
- [GridReplayPanel.tsx](../../../frontend/src/components/backtest/GridReplayPanel.tsx) · P05 · `frontend/src/components/backtest/GridReplayPanel.tsx`
- [LongHorizonLookthroughPanel.tsx](../../../frontend/src/components/backtest/LongHorizonLookthroughPanel.tsx) · P05 · `frontend/src/components/backtest/LongHorizonLookthroughPanel.tsx`
- [LongHorizonResearchDashboard.tsx](../../../frontend/src/components/backtest/LongHorizonResearchDashboard.tsx) · P05 · `frontend/src/components/backtest/LongHorizonResearchDashboard.tsx`
- [PortfolioBacktestSummaryCard.tsx](../../../frontend/src/components/backtest/PortfolioBacktestSummaryCard.tsx) · P05 · `frontend/src/components/backtest/PortfolioBacktestSummaryCard.tsx`
- [StrategyComparisonExplainer.tsx](../../../frontend/src/components/backtest/StrategyComparisonExplainer.tsx) · P05 · `frontend/src/components/backtest/StrategyComparisonExplainer.tsx`
- [ScreenshotCapturePanel.tsx](../../../frontend/src/components/capture/ScreenshotCapturePanel.tsx) · P09 · `frontend/src/components/capture/ScreenshotCapturePanel.tsx`
- [AllocationPieChart.tsx](../../../frontend/src/components/charts/AllocationPieChart.tsx) · P03 · `frontend/src/components/charts/AllocationPieChart.tsx`
- [EquityCurveChart.tsx](../../../frontend/src/components/charts/EquityCurveChart.tsx) · P03 · `frontend/src/components/charts/EquityCurveChart.tsx`
- [GaugeChart.tsx](../../../frontend/src/components/charts/GaugeChart.tsx) · P03 · `frontend/src/components/charts/GaugeChart.tsx`
- [HeatmapChart.tsx](../../../frontend/src/components/charts/HeatmapChart.tsx) · P03 · `frontend/src/components/charts/HeatmapChart.tsx`
- [index.ts](../../../frontend/src/components/charts/index.ts) · P03 · `frontend/src/components/charts/index.ts`
- [KLinedChart.tsx](../../../frontend/src/components/charts/KLinedChart.tsx) · P03 · `frontend/src/components/charts/KLinedChart.tsx`
- [YieldCurveChart.tsx](../../../frontend/src/components/charts/YieldCurveChart.tsx) · P03 · `frontend/src/components/charts/YieldCurveChart.tsx`
- [FamsChatBox.tsx](../../../frontend/src/components/chat/FamsChatBox.tsx) · P11 · `frontend/src/components/chat/FamsChatBox.tsx`
- [CompactStatusTicker.tsx](../../../frontend/src/components/common/CompactStatusTicker.tsx) · P01 · `frontend/src/components/common/CompactStatusTicker.tsx`
- [EditableCell.tsx](../../../frontend/src/components/common/EditableCell.tsx) · P01 · `frontend/src/components/common/EditableCell.tsx`
- [EditAssetModal.tsx](../../../frontend/src/components/common/EditAssetModal.tsx) · P01 · `frontend/src/components/common/EditAssetModal.tsx`
- [ExperienceModeToggle.tsx](../../../frontend/src/components/common/ExperienceModeToggle.tsx) · P01 · `frontend/src/components/common/ExperienceModeToggle.tsx`
- [GlobalRequestProgress.tsx](../../../frontend/src/components/common/GlobalRequestProgress.tsx) · P01 · `frontend/src/components/common/GlobalRequestProgress.tsx`
- [OperationTimeline.tsx](../../../frontend/src/components/common/OperationTimeline.tsx) · P01 · `frontend/src/components/common/OperationTimeline.tsx`
- [PlainLanguageHelp.tsx](../../../frontend/src/components/common/PlainLanguageHelp.tsx) · P01 · `frontend/src/components/common/PlainLanguageHelp.tsx`
- [ProviderHealthSummary.tsx](../../../frontend/src/components/common/ProviderHealthSummary.tsx) · P01 · `frontend/src/components/common/ProviderHealthSummary.tsx`
- [RefreshFailureTable.tsx](../../../frontend/src/components/common/RefreshFailureTable.tsx) · P01 · `frontend/src/components/common/RefreshFailureTable.tsx`
- [ReliabilityWarnings.tsx](../../../frontend/src/components/common/ReliabilityWarnings.tsx) · P01 · `frontend/src/components/common/ReliabilityWarnings.tsx`
- [TagSelector.tsx](../../../frontend/src/components/common/TagSelector.tsx) · P01 · `frontend/src/components/common/TagSelector.tsx`
- [WorkflowOverview.tsx](../../../frontend/src/components/dashboard/WorkflowOverview.tsx) · P02 · `frontend/src/components/dashboard/WorkflowOverview.tsx`
- [DividendLowVolDecisionCard.tsx](../../../frontend/src/components/dividend-low-vol/DividendLowVolDecisionCard.tsx) · P06 · `frontend/src/components/dividend-low-vol/DividendLowVolDecisionCard.tsx`
- [OpenInExternalBrainButton.tsx](../../../frontend/src/components/external-brain/OpenInExternalBrainButton.tsx) · P11 · `frontend/src/components/external-brain/OpenInExternalBrainButton.tsx`
- [FundDetailModal.tsx](../../../frontend/src/components/fund/FundDetailModal.tsx) · P03 · `frontend/src/components/fund/FundDetailModal.tsx`
- [GoldWeightConfirmModal.tsx](../../../frontend/src/components/gold/GoldWeightConfirmModal.tsx) · P03 · `frontend/src/components/gold/GoldWeightConfirmModal.tsx`
- [c4ShadowDisplay.ts](../../../frontend/src/components/investment-workflow/c4ShadowDisplay.ts) · P08 · `frontend/src/components/investment-workflow/c4ShadowDisplay.ts`
- [C4ShadowStrategyPanel.tsx](../../../frontend/src/components/investment-workflow/C4ShadowStrategyPanel.tsx) · P08 · `frontend/src/components/investment-workflow/C4ShadowStrategyPanel.tsx`
- [PositionStrategyAssignmentPanel.tsx](../../../frontend/src/components/investment-workflow/PositionStrategyAssignmentPanel.tsx) · P08 · `frontend/src/components/investment-workflow/PositionStrategyAssignmentPanel.tsx`
- [RotationStrategyDecisionPanel.tsx](../../../frontend/src/components/investment-workflow/RotationStrategyDecisionPanel.tsx) · P08 · `frontend/src/components/investment-workflow/RotationStrategyDecisionPanel.tsx`
- [sbAccountCandidate.ts](../../../frontend/src/components/investment-workflow/sbAccountCandidate.ts) · P08 · `frontend/src/components/investment-workflow/sbAccountCandidate.ts`
- [SbAccountCandidateView.tsx](../../../frontend/src/components/investment-workflow/SbAccountCandidateView.tsx) · P08 · `frontend/src/components/investment-workflow/SbAccountCandidateView.tsx`
- [SbAccountWorkspace.css](../../../frontend/src/components/investment-workflow/SbAccountWorkspace.css) · P08 · `frontend/src/components/investment-workflow/SbAccountWorkspace.css`
- [SbAccountWorkspace.tsx](../../../frontend/src/components/investment-workflow/SbAccountWorkspace.tsx) · P08 · `frontend/src/components/investment-workflow/SbAccountWorkspace.tsx`
- [SbFactsIntake.tsx](../../../frontend/src/components/investment-workflow/SbFactsIntake.tsx) · P08 · `frontend/src/components/investment-workflow/SbFactsIntake.tsx`
- [SbOperationAuditPanel.tsx](../../../frontend/src/components/investment-workflow/SbOperationAuditPanel.tsx) · P08 · `frontend/src/components/investment-workflow/SbOperationAuditPanel.tsx`
- [SbRoleAllocationPanel.tsx](../../../frontend/src/components/investment-workflow/SbRoleAllocationPanel.tsx) · P08 · `frontend/src/components/investment-workflow/SbRoleAllocationPanel.tsx`
- [SbTransitionHistoryView.tsx](../../../frontend/src/components/investment-workflow/SbTransitionHistoryView.tsx) · P08 · `frontend/src/components/investment-workflow/SbTransitionHistoryView.tsx`
- [SbTransitionPanel.tsx](../../../frontend/src/components/investment-workflow/SbTransitionPanel.tsx) · P08 · `frontend/src/components/investment-workflow/SbTransitionPanel.tsx`
- [SbTransitionPlanEditor.tsx](../../../frontend/src/components/investment-workflow/SbTransitionPlanEditor.tsx) · P08 · `frontend/src/components/investment-workflow/SbTransitionPlanEditor.tsx`
- [SbTransitionPolicyEditor.tsx](../../../frontend/src/components/investment-workflow/SbTransitionPolicyEditor.tsx) · P08 · `frontend/src/components/investment-workflow/SbTransitionPolicyEditor.tsx`
- [SbTransitionReconciliationEditor.tsx](../../../frontend/src/components/investment-workflow/SbTransitionReconciliationEditor.tsx) · P08 · `frontend/src/components/investment-workflow/SbTransitionReconciliationEditor.tsx`
- [AppLayout.tsx](../../../frontend/src/components/layout/AppLayout.tsx) · P01 · `frontend/src/components/layout/AppLayout.tsx`
- [GlobalWorkflowMap.tsx](../../../frontend/src/components/layout/GlobalWorkflowMap.tsx) · P01 · `frontend/src/components/layout/GlobalWorkflowMap.tsx`
- [FormalReleaseReviewPanel.tsx](../../../frontend/src/components/operations/FormalReleaseReviewPanel.tsx) · P10 · `frontend/src/components/operations/FormalReleaseReviewPanel.tsx`
- [AlipayAllocationDonut.tsx](../../../frontend/src/components/position/AlipayAllocationDonut.tsx) · P02 · `frontend/src/components/position/AlipayAllocationDonut.tsx`
- [PositionBin.tsx](../../../frontend/src/components/position/PositionBin.tsx) · P02 · `frontend/src/components/position/PositionBin.tsx`
- [IndustryCrowdingWorkbench.tsx](../../../frontend/src/components/relative-rotation/IndustryCrowdingWorkbench.tsx) · P04 · `frontend/src/components/relative-rotation/IndustryCrowdingWorkbench.tsx`
- [industryRotationAnalysis.ts](../../../frontend/src/components/relative-rotation/industryRotationAnalysis.ts) · P04 · `frontend/src/components/relative-rotation/industryRotationAnalysis.ts`
- [IndustryRotationHistoryPanel.tsx](../../../frontend/src/components/relative-rotation/IndustryRotationHistoryPanel.tsx) · P04 · `frontend/src/components/relative-rotation/IndustryRotationHistoryPanel.tsx`
- [industryRotationPresets.ts](../../../frontend/src/components/relative-rotation/industryRotationPresets.ts) · P04 · `frontend/src/components/relative-rotation/industryRotationPresets.ts`
- [RelativeRotationResearchWorkbench.tsx](../../../frontend/src/components/relative-rotation/RelativeRotationResearchWorkbench.tsx) · P04 · `frontend/src/components/relative-rotation/RelativeRotationResearchWorkbench.tsx`
- [RotationChart.tsx](../../../frontend/src/components/relative-rotation/RotationChart.tsx) · P04 · `frontend/src/components/relative-rotation/RotationChart.tsx`
- [C4SealedPriceReport.tsx](../../../frontend/src/components/research-results/C4SealedPriceReport.tsx) · P06 · `frontend/src/components/research-results/C4SealedPriceReport.tsx`
- [ResearchCurves.tsx](../../../frontend/src/components/research-results/ResearchCurves.tsx) · P06 · `frontend/src/components/research-results/ResearchCurves.tsx`
- [ResearchDrilldown.tsx](../../../frontend/src/components/research-results/ResearchDrilldown.tsx) · P06 · `frontend/src/components/research-results/ResearchDrilldown.tsx`
- [ResearchEvidence.tsx](../../../frontend/src/components/research-results/ResearchEvidence.tsx) · P06 · `frontend/src/components/research-results/ResearchEvidence.tsx`
- [ResearchGridPanel.tsx](../../../frontend/src/components/research-results/ResearchGridPanel.tsx) · P06 · `frontend/src/components/research-results/ResearchGridPanel.tsx`
- [ResearchOverview.tsx](../../../frontend/src/components/research-results/ResearchOverview.tsx) · P06 · `frontend/src/components/research-results/ResearchOverview.tsx`
- [researchResults.css](../../../frontend/src/components/research-results/researchResults.css) · P06 · `frontend/src/components/research-results/researchResults.css`
- [selectionDiagnostic.css](../../../frontend/src/components/research-results/selectionDiagnostic.css) · P06 · `frontend/src/components/research-results/selectionDiagnostic.css`
- [SelectionDiagnosticPanel.tsx](../../../frontend/src/components/research-results/SelectionDiagnosticPanel.tsx) · P06 · `frontend/src/components/research-results/SelectionDiagnosticPanel.tsx`
- [BrokerReconciliationPanel.tsx](../../../frontend/src/components/review/BrokerReconciliationPanel.tsx) · P09 · `frontend/src/components/review/BrokerReconciliationPanel.tsx`
- [DailyReviewAuditDrawer.tsx](../../../frontend/src/components/review/DailyReviewAuditDrawer.tsx) · P09 · `frontend/src/components/review/DailyReviewAuditDrawer.tsx`
- [DailyReviewDecisionPanel.tsx](../../../frontend/src/components/review/DailyReviewDecisionPanel.tsx) · P09 · `frontend/src/components/review/DailyReviewDecisionPanel.tsx`
- [DailyReviewWorkflowDag.tsx](../../../frontend/src/components/review/DailyReviewWorkflowDag.tsx) · P09 · `frontend/src/components/review/DailyReviewWorkflowDag.tsx`
- [FinancialTable.tsx](../../../frontend/src/components/stock/FinancialTable.tsx) · P03 · `frontend/src/components/stock/FinancialTable.tsx`
- [InvestmentAdvice.tsx](../../../frontend/src/components/stock/InvestmentAdvice.tsx) · P03 · `frontend/src/components/stock/InvestmentAdvice.tsx`
- [MACDChart.tsx](../../../frontend/src/components/stock/MACDChart.tsx) · P03 · `frontend/src/components/stock/MACDChart.tsx`
- [StockAIAnalysis.tsx](../../../frontend/src/components/stock/StockAIAnalysis.tsx) · P03 · `frontend/src/components/stock/StockAIAnalysis.tsx`
- [StockDetailModal.tsx](../../../frontend/src/components/stock/StockDetailModal.tsx) · P03 · `frontend/src/components/stock/StockDetailModal.tsx`
- [TechnicalEvaluationCard.tsx](../../../frontend/src/components/stock/TechnicalEvaluationCard.tsx) · P03 · `frontend/src/components/stock/TechnicalEvaluationCard.tsx`
- [TechnicalIndicators.tsx](../../../frontend/src/components/stock/TechnicalIndicators.tsx) · P03 · `frontend/src/components/stock/TechnicalIndicators.tsx`
- [ValuationCards.tsx](../../../frontend/src/components/stock/ValuationCards.tsx) · P03 · `frontend/src/components/stock/ValuationCards.tsx`
- [PortfolioExecutionObservability.tsx](../../../frontend/src/components/strategy/PortfolioExecutionObservability.tsx) · P07 · `frontend/src/components/strategy/PortfolioExecutionObservability.tsx`
- [PageLoadNotice.tsx](../../../frontend/src/components/system/PageLoadNotice.tsx) · P10 · `frontend/src/components/system/PageLoadNotice.tsx`
- [ServiceControlMenu.tsx](../../../frontend/src/components/system/ServiceControlMenu.tsx) · P10 · `frontend/src/components/system/ServiceControlMenu.tsx`
- [SystemReadinessModal.tsx](../../../frontend/src/components/system/SystemReadinessModal.tsx) · P10 · `frontend/src/components/system/SystemReadinessModal.tsx`
- [api.ts](../../../frontend/src/config/api.ts) · P01 / 共享界面 · `frontend/src/config/api.ts`
- [businessGlossary.ts](../../../frontend/src/content/businessGlossary.ts) · P01 / 共享界面 · `frontend/src/content/businessGlossary.ts`
- [userGuideContent.ts](../../../frontend/src/content/userGuideContent.ts) · P01 / 共享界面 · `frontend/src/content/userGuideContent.ts`
- [index.css](../../../frontend/src/index.css) · P01 / 共享界面 · `frontend/src/index.css`
- [main.tsx](../../../frontend/src/main.tsx) · P01 / 共享界面 · `frontend/src/main.tsx`
- [readOnlyShell.ts](../../../frontend/src/navigation/readOnlyShell.ts) · P01 / 共享界面 · `frontend/src/navigation/readOnlyShell.ts`
- [strategyContext.ts](../../../frontend/src/navigation/strategyContext.ts) · P01 / 共享界面 · `frontend/src/navigation/strategyContext.ts`
- [workspaceNavigation.tsx](../../../frontend/src/navigation/workspaceNavigation.tsx) · P01 / 共享界面 · `frontend/src/navigation/workspaceNavigation.tsx`
- [ActualPerformance.tsx](../../../frontend/src/pages/ActualPerformance.tsx) · P05 · `frontend/src/pages/ActualPerformance.tsx`
- [Alerts.tsx](../../../frontend/src/pages/Alerts.tsx) · P10 · `frontend/src/pages/Alerts.tsx`
- [Analysis.tsx](../../../frontend/src/pages/Analysis.tsx) · P03 / P13 · `frontend/src/pages/Analysis.tsx`
- [Assets.tsx](../../../frontend/src/pages/Assets.tsx) · P02 · `frontend/src/pages/Assets.tsx`
- [Backtest.tsx](../../../frontend/src/pages/Backtest.tsx) · P05 · `frontend/src/pages/Backtest.tsx`
- [DailyReviews.tsx](../../../frontend/src/pages/DailyReviews.tsx) · P09 · `frontend/src/pages/DailyReviews.tsx`
- [Dashboard.tsx](../../../frontend/src/pages/Dashboard.tsx) · P02 · `frontend/src/pages/Dashboard.tsx`
- [DividendLowVol.tsx](../../../frontend/src/pages/DividendLowVol.tsx) · P06 · `frontend/src/pages/DividendLowVol.tsx`
- [EquityGridResearchResults.tsx](../../../frontend/src/pages/EquityGridResearchResults.tsx) · P06 · `frontend/src/pages/EquityGridResearchResults.tsx`
- [FundDetail.tsx](../../../frontend/src/pages/FundDetail.tsx) · P03 · `frontend/src/pages/FundDetail.tsx`
- [InvestmentPolicy.tsx](../../../frontend/src/pages/InvestmentPolicy.tsx) · P08 · `frontend/src/pages/InvestmentPolicy.tsx`
- [Operations.tsx](../../../frontend/src/pages/Operations.tsx) · P10 · `frontend/src/pages/Operations.tsx`
- [PortfolioComparison.tsx](../../../frontend/src/pages/PortfolioComparison.tsx) · P05 · `frontend/src/pages/PortfolioComparison.tsx`
- [Positions.tsx](../../../frontend/src/pages/Positions.tsx) · P02 · `frontend/src/pages/Positions.tsx`
- [RelativeRotation.tsx](../../../frontend/src/pages/RelativeRotation.tsx) · P04 · `frontend/src/pages/RelativeRotation.tsx`
- [ResearchDividendLowVolV2.tsx](../../../frontend/src/pages/ResearchDividendLowVolV2.tsx) · P06 · `frontend/src/pages/ResearchDividendLowVolV2.tsx`
- [ResearchHistoryWorkspace.css](../../../frontend/src/pages/ResearchHistoryWorkspace.css) · P06 · `frontend/src/pages/ResearchHistoryWorkspace.css`
- [ResearchHistoryWorkspace.tsx](../../../frontend/src/pages/ResearchHistoryWorkspace.tsx) · P06 · `frontend/src/pages/ResearchHistoryWorkspace.tsx`
- [StockAnalysis.tsx](../../../frontend/src/pages/StockAnalysis.tsx) · P03 · `frontend/src/pages/StockAnalysis.tsx`
- [StrategyLanding.tsx](../../../frontend/src/pages/StrategyLanding.tsx) · P08 · `frontend/src/pages/StrategyLanding.tsx`
- [StrategyPromotion.tsx](../../../frontend/src/pages/StrategyPromotion.tsx) · P07 · `frontend/src/pages/StrategyPromotion.tsx`
- [StrategyWorkspace.tsx](../../../frontend/src/pages/StrategyWorkspace.tsx) · P08 · `frontend/src/pages/StrategyWorkspace.tsx`
- [Transactions.tsx](../../../frontend/src/pages/Transactions.tsx) · P02 · `frontend/src/pages/Transactions.tsx`
- [UserGuide.tsx](../../../frontend/src/pages/UserGuide.tsx) · P11 · `frontend/src/pages/UserGuide.tsx`
- [CapitalWeights.ts](../../../frontend/src/qqq-app-integration/CapitalWeights.ts) · P06 · `frontend/src/qqq-app-integration/CapitalWeights.ts`
- [entryResearch.css](../../../frontend/src/qqq-app-integration/entry-research/entryResearch.css) · P06 · `frontend/src/qqq-app-integration/entry-research/entryResearch.css`
- [EntryResearch.tsx](../../../frontend/src/qqq-app-integration/entry-research/EntryResearch.tsx) · P06 · `frontend/src/qqq-app-integration/entry-research/EntryResearch.tsx`
- [payload.ts](../../../frontend/src/qqq-app-integration/entry-research/payload.ts) · P06 · `frontend/src/qqq-app-integration/entry-research/payload.ts`
- [isolation.tsx](../../../frontend/src/qqq-app-integration/isolation.tsx) · P06 · `frontend/src/qqq-app-integration/isolation.tsx`
- [modules.d.ts](../../../frontend/src/qqq-app-integration/modules.d.ts) · P06 · `frontend/src/qqq-app-integration/modules.d.ts`
- [UsIndexResearchPage.tsx](../../../frontend/src/qqq-app-integration/UsIndexResearchPage.tsx) · P06 · `frontend/src/qqq-app-integration/UsIndexResearchPage.tsx`
- [main.tsx](../../../frontend/src/qqq-research/main.tsx) · P06 · `frontend/src/qqq-research/main.tsx`
- [style.css](../../../frontend/src/qqq-research/style.css) · P06 · `frontend/src/qqq-research/style.css`
- [main.tsx](../../../frontend/src/qqq-six-chart/main.tsx) · P06 · `frontend/src/qqq-six-chart/main.tsx`
- [style.css](../../../frontend/src/qqq-six-chart/style.css) · P06 · `frontend/src/qqq-six-chart/style.css`
- [researchResultsMain.tsx](../../../frontend/src/researchResultsMain.tsx) · P06 · `frontend/src/researchResultsMain.tsx`
- [actualPerformanceService.ts](../../../frontend/src/services/actualPerformanceService.ts) · P05 · `frontend/src/services/actualPerformanceService.ts`
- [analysisService.ts](../../../frontend/src/services/analysisService.ts) · P03 / P13 · `frontend/src/services/analysisService.ts`
- [assetStrategyService.ts](../../../frontend/src/services/assetStrategyService.ts) · P07 · `frontend/src/services/assetStrategyService.ts`
- [investmentPolicyService.ts](../../../frontend/src/services/investmentPolicyService.ts) · P08 · `frontend/src/services/investmentPolicyService.ts`
- [mainlineOperationObserver.ts](../../../frontend/src/services/mainlineOperationObserver.ts) · P10 · `frontend/src/services/mainlineOperationObserver.ts`
- [mainlinePageCache.ts](../../../frontend/src/services/mainlinePageCache.ts) · P01 · `frontend/src/services/mainlinePageCache.ts`
- [platformWorkflowService.ts](../../../frontend/src/services/platformWorkflowService.ts) · P08 · `frontend/src/services/platformWorkflowService.ts`
- [pxExternalBrainBridge.ts](../../../frontend/src/services/pxExternalBrainBridge.ts) · P11 · `frontend/src/services/pxExternalBrainBridge.ts`
- [readOnlySession.ts](../../../frontend/src/services/readOnlySession.ts) · P01 · `frontend/src/services/readOnlySession.ts`
- [relativeRotationService.ts](../../../frontend/src/services/relativeRotationService.ts) · P04 · `frontend/src/services/relativeRotationService.ts`
- [researchDividendLowVolV2Service.ts](../../../frontend/src/services/researchDividendLowVolV2Service.ts) · P06 · `frontend/src/services/researchDividendLowVolV2Service.ts`
- [researchHistoryService.ts](../../../frontend/src/services/researchHistoryService.ts) · P06 · `frontend/src/services/researchHistoryService.ts`
- [researchResultsService.ts](../../../frontend/src/services/researchResultsService.ts) · P06 · `frontend/src/services/researchResultsService.ts`
- [selectionDiagnosticService.ts](../../../frontend/src/services/selectionDiagnosticService.ts) · P06 · `frontend/src/services/selectionDiagnosticService.ts`
- [stockService.ts](../../../frontend/src/services/stockService.ts) · P03 · `frontend/src/services/stockService.ts`
- [chartTheme.ts](../../../frontend/src/styles/chartTheme.ts) · P01 / 共享界面 · `frontend/src/styles/chartTheme.ts`
- [dividendLowVolV3.ts](../../../frontend/src/types/dividendLowVolV3.ts) · P01 / 共享界面 · `frontend/src/types/dividendLowVolV3.ts`
- [pageCache.ts](../../../frontend/src/utils/pageCache.ts) · P01 / 共享界面 · `frontend/src/utils/pageCache.ts`
- [portfolioExecutionObservability.ts](../../../frontend/src/utils/portfolioExecutionObservability.ts) · P01 / 共享界面 · `frontend/src/utils/portfolioExecutionObservability.ts`
- [vite-env.d.ts](../../../frontend/src/vite-env.d.ts) · P01 / 共享界面 · `frontend/src/vite-env.d.ts`
