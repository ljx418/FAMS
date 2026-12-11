# 旧架构导读

**本页不是全量规范。** 当前只维护一套[顶层架构](../FAMS_PLATFORM_TARGET_ARCHITECTURE.md)。
完整实现和源码映射请读[13 个架构平面](architecture/CURRENT_IMPLEMENTATION.md)与[可再生成清册](architecture/CURRENT_SOURCE_MAP.md)。
以下保留原导读，供已有引用和历史追溯，不另行更新为现状。

**形态：**保留本地模块化单体。网页和 Agent 是两个入口；应用层复用授权和业务用例，SQLite 账实唯一，
研究与生产隔离。旧架构中的微服务设想、公网入口和独立签发宿主不构成当前实施要求。产品、候选和研究三类
路径必须分别标身份；下表的“已有”仅指可定位源码或已有分支，不推出部署或验收。

| 层 | 现有实体与责任 | 本轮目标差距 |
| --- | --- | --- |
| 网页入口 | `frontend/src/App.tsx`、`pages/{Assets,Positions,Backtest,DailyReviews}.tsx` 负责进站、资产、仓位、研究/历史及复盘 | 最小功能和风险提示随功能验；不改账户或研究授权。布局、键盘、绩效展示及热导航集中 S-F。 |
| 服务与客户端适配 | `backend/src/index.ts`、`routes/{portfolio,portfolioBacktest,dailyReview,investmentPolicy,platformWorkflow}.ts`；`mcp/{stdio,streamableHttp,server,registry}.ts` | 现有 REST 和 MCP 能力分项复用，Agent 首发验证真实握手、同用例、账户 scope、进度、取消与重连；不是重建协议服务。 |
| 投资应用 | `platformWorkflowComposition.ts`、`twoStrategyApplicationService.ts`；`volatilityWorkflowService.ts` 是原波动入口 | 账户组合根和原波动 writer 保留。三条同花顺新策略只管明确的 core 切片；待验共享事实、可卖预留、统一冲突与同账读回。 |
| 领域和事务 | `backend/src/platform/account-context/` 的过渡规划、仓位、计额、事实审计、幂等及结算边界 | 角色/策略资格/预算归属/管理状态各自显式；核心新增与原波动共享风险与资金，禁止无权切片、重复预留、不实到账。 |
| 事实和行情 | 资产录入、行情/估值、成交来源、现金与在途在各自事实链中可追溯；Schema、账本细则见下方 | 不把预期卖出或跨户意向当到账；缺源或 FX 不能伪造综合敞口和实仓绩效。 |
| 研究与回测 | 独立研究根保存固定规则、时点数据、未曝光样本、结果和限制；历史按准入制品读取 | 候选历史读回不触发重算。技术可读、经济结论、实仓资格分开；工程只消费获准版本与用途。 |
| 运行和治理 | 本地进程、任务、摘要、回滚、操作审计与原工作流 owner；生产和开发不共享可写数据库 | 首发持续性、数据/账户隔离及失败收尾须实测。生产发布、外部成交和正式权限在独立边界，不从构建通过自动提升。 |

**运行链：**授权事实 → 组合根 → 计划/研究就绪 → 草稿与约束检查 → 用户确认 → CAS 和事务提交
→ 用户在外部操作 → 外部事实录入、去重及到账对账 → 审计和绩效。网页和 MCP 读取同一事实版本及结果，
不能以助手文字作为执行证据。无券商订单创建口。

**领域细则与证据入口**
- 基础系统与历史架构：[原系统架构](../ARCHITECTURE.md)、[当前与目标](../ARCHITECTURE_CURRENT_TARGET.md)、[核心数据模型](../CORE_DATA_MODEL_ERD.md)。硬边界按[平台目标架构](../FAMS_PLATFORM_TARGET_ARCHITECTURE.md)及最新检查点。
- 专用合同：[行情服务](../MARKET_DATA_SERVICE_DESIGN.md)、[过渡计划](../FAMS_ACCOUNT_TRANSITION_PLAN.md)、[执行边界](../TRADE_BOUNDARY_CONTRACT.md)、[任务设计](../OPERATION_JOB_DESIGN.md)。
- 运行维护：[部署与开发边界](../FAMS_PRODUCTION_DEVELOPMENT_BOUNDARIES.md)、[研究隔离](../RESEARCH_RUNTIME_ISOLATION.md)、[生产运行手册](../PRODUCTION_READINESS_RUNBOOK.md)。
- 图形：[Agent 首发差距图](../FAMS_AGENT_FIRST_GAP.html)是架构的一个切面，不是全部系统。
