# R1 第三稿 · 设计追踪索引

由 assemble-r1.mjs 与检查点生成，不手改。编号为候选逻辑接口，非网络地址。证据链接是现状入口，不证明目标已交付。验收步骤见 [实施计划](ROLLOUT.md)，业务字段按[正文](README.md)细化。同一 FIP 的多条接口共同满足要求，须合并验收。

## 组件到内部处理及反向需求

| 域/组件与所有权 | 输入→内部节点→输出 | 例外 | 阶段/职责/依据 | 合同→需求 |
| --- | --- | --- | --- | --- |
| ux/web Web工作台 · 只持视图，不改业务事实 | 页面意图 → web.1 主干导航 → web.2 账户上下文 → web.3 封存读回 → web.4 限制展示 → 页面视图 | 旧链接保留标识 | R4/M5 · eng-lead [依据](../../../frontend/src/pages/DailyReviews.tsx) | web-registry → 21,24<br>web-runner → 20,24<br>web-account → 1,2<br>web-policy → 6,23<br>web-draft → 7,15<br>web-archive → 19,20<br>web-verify → 27<br>review-web → 20<br>web-catalog → 5<br>web-experiment → 8<br>web-review → 19 |
| ux/cli 命令行 · 只持视图，不改业务事实 | 原始ID → cli.1 参数解析 → cli.2 本机请求 → cli.3 合同核验 → cli.4 退出码 → 命令回执 | 不支持的命令明确拒绝 | R4/M5 · eng-lead [依据](../../../docs/development/m3/R4.md) | cli-review → 21 |
| ux/mcp MCP接入 · 只持视图，不改业务事实 | 宿主请求 → mcp.1 协议协商 → mcp.2 双端发现 → mcp.3 用途检查 → mcp.4 断线重连 → 同ID回执 | 主体变化拒读 | R4/M5 · eng-lead [依据](../../../backend/src/mcp/portfolioHttp.ts) | skill-mcp → 2,22<br>mcp-registry → 22<br>mcp-runner → 21,24<br>review-mcp → 22 |
| ux/skill Codex技能 · 只持视图，不改业务事实 | 截图或请求 → skill.1 宿主识图 → skill.2 来源标注 → skill.3 纪律复核 → skill.4 限制解释 → 结构化提案 | 缺字段留空不补造 | R4/M5 · position/volatility [依据](../../../skills/fams-daily-portfolio-review/SKILL.md) | skill-mcp → 2,22<br>skill-auth → 23,26 |
| asset/account 渠道账户 · 渠道账本；写经单事务 | 来源渠道 → account.1 账户绑定 → account.2 子户消歧 → account.3 市场币种 → account.4 事实时点 → 账户键 | 多匹配拒写 | M1/R3/M5 · eng-lead [依据](../../../backend/src/platform/account-context/repository.ts) | web-account → 1,2<br>account-transaction → 2,3,17<br>account-holdings → 1<br>account-cash → 1<br>account-auth → 23<br>account-dal → 3 |
| asset/holdings 持仓与分仓 · 渠道账本；写经单事务 | 数量与角色 → holdings.1 标的归一 → holdings.2 批次匹配 → holdings.3 核心与波动划分 → holdings.4 未分配核算 → holdings.5 份额守恒 → 分仓快照 | 不明份额禁卖 | R3/M5 · position/volatility [依据](../../../backend/src/platform/account-context/accountTransition.ts) | account-holdings → 1<br>holdings-position → 3,9<br>holdings-volatility → 4<br>fills-holdings → 4<br>holdings-performance → 18<br>quality-holdings → 3 |
| asset/cash 资金与在途 · 渠道账本；写经单事务 | 流水凭据 → cash.1 币种分账 → cash.2 费用扣除 → cash.3 在途登记 → cash.4 净到账核对 → cash.5 预留去重 → 可用资金 | 未到账不可用 | R3/M5/R4/M4 · position/volatility [依据](../../../backend/src/platform/account-context/ledgerPersistence.ts) | account-cash → 1<br>cash-position → 9<br>cash-risk → 7<br>fills-cash → 16<br>cash-performance → 18 |
| asset/fills 成交反馈 · 渠道账本；写经单事务 | 成交与委托 → fills.1 来源去重 → fills.2 价量与舍入 → fills.3 父成交配对 → fills.4 部分成交 → fills.5 快照包含判定 → 记账差异 | 已含只记流水 | M1/R3/R4/M5 · volatility/position [依据](../../../backend/src/services/trade-ledger/tradeLedgerService.ts) | fills-volatility → 17<br>runner-fills → 16<br>fills-auth → 2,23<br>fills-transaction → 16,17<br>fills-holdings → 4<br>fills-cash → 16 |
| asset/performance 实仓归因 · 渠道账本；写经单事务 | 现金流与持仓 → performance.1 出入金剔除 → performance.2 净值分段 → performance.3 分仓贡献 → performance.4 四线比较 → 绩效证据 | 缺流水不足不填零 | M5/M4 · eng-lead [依据](../../../frontend/src/services/actualPerformanceService.ts) | cash-performance → 18<br>holdings-performance → 18<br>performance-review → 18 |
| flow/registry 流程目录 · 运行与报告；事实交资产域 | WorkflowSpec → registry.1 描述校验 → registry.2 版本绑定 → registry.3 执行器探测 → registry.4 撤销登记 → 能力目录 | 缺执行器不报完成 | R4 · eng-lead [依据](../../../backend/src/workflow/router.ts) | web-registry → 21,24<br>mcp-registry → 22<br>registry-runner → 22 |
| flow/runner 用例运行 · 运行与报告；事实交资产域 | 用例键 → runner.1 解析能力 → runner.2 固定运行版 → runner.3 按渠道派发 → runner.4 终态查证 → 运行ID | 未知仅查证 | M1/R2/R4 · ops-recovery-codex [依据](../../../backend/src/services/investment-workflow/platformWorkflowComposition.ts) | registry-runner → 22<br>web-runner → 20,24<br>runner-transaction → 9,15,24<br>mcp-runner → 21,24<br>runner-auth → 23<br>runner-tasks → 25<br>runner-position → 9<br>runner-volatility → 15<br>runner-review → 19<br>runner-fills → 16 |
| flow/position 支付宝过渡 · 运行与报告；事实交资产域 | 账户与政策 → position.1 历史计划核对 → position.2 经济暴露 → position.3 开放批次 → position.4 净到账 → position.5 再配置预算 → position.6 净值风险门 → 过渡候选 | 缺真实净值冻结新增风险 | M1/R0/R4/M4 · position/pp [依据](../../../backend/src/services/allocation/portfolioAllocationPlanService.ts) | runner-position → 9<br>holdings-position → 3,9<br>cash-position → 9<br>position-engine → 9<br>exposure-position → 9 |
| flow/volatility 同花顺波动 · 运行与报告；事实交资产域 | 持仓与委托 → volatility.1 委托核对 → volatility.2 分仓上限 → volatility.3 成交配对 → volatility.4 锚点与重锚 → volatility.5 分批预算 → volatility.6 父子互斥 → 波动候选 | 缺父腿不补单 | M1/R0/R4/M4 · volatility/vol-study [依据](../../../backend/src/services/review/volatilityWorkflowService.ts) | runner-volatility → 15<br>fills-volatility → 17<br>holdings-volatility → 4<br>volatility-engine → 15 |
| flow/draft 人工草案 · 运行与报告；事实交资产域 | 受限候选 → draft.1 冲突检查 → draft.2 决策绑定 → draft.3 到期重校 → draft.4 幂等确认 → 复核回执 | 不授下单权 | R4/M5 · position/volatility [依据](../../../backend/src/services/review/dailyReviewWorkflowService.ts) | web-draft → 7,15<br>risk-draft → 15<br>draft-review → 15 |
| flow/review 复盘与历史 · 运行与报告；事实交资产域 | 报告或历史ID → review.1 归属校验 → review.2 封存核对 → review.3 有序差异 → review.4 同ID展示 → 复盘报告 | 历史不重算 | R0/R4/M5 · ops-lead [依据](../../../backend/src/services/review/dailyReviewService.ts) | cli-review → 21<br>fivd-review → 14<br>runner-review → 19<br>draft-review → 15<br>review-web → 20<br>review-mcp → 22<br>performance-review → 18<br>review-dal → 19<br>archive-review → 19<br>web-review → 19 |
| strategy/catalog 策略目录 · 策略版本与政策；执行只产候选 | StrategySpec → catalog.1 规范键 → catalog.2 旧名桥接 → catalog.3 规则版 → catalog.4 用途与成本 → catalog.5 执行器绑定 → 策略描述 | 旧C4不继承资格 | R5/M5 · research-lead/eng-lead [依据](../../../backend/src/services/portfolio-backtest/portfolioStrategyRegistry.ts) | catalog-engine → 5,9,10,11,12,13,22,28<br>catalog-policy → 5<br>web-catalog → 5<br>catalog-experiment → 8 |
| strategy/policy 政策版本 · 策略版本与政策；执行只产候选 | 版本草案 → policy.1 差异预览 → policy.2 主体确认 → policy.3 账户激活 → policy.4 版本封存 → 活动政策 | 冲突拒绝 | R3/R5/M5 · eng-lead [依据](../../../backend/src/services/investment-policy/investmentPolicyService.ts) | policy-transaction → 6,23<br>web-policy → 6,23<br>policy-risk → 7<br>catalog-policy → 5<br>policy-engine → 6<br>promotion-policy → 6,11 |
| strategy/engine 策略执行 · 策略版本与政策；执行只产候选 | 策略快照 → engine.1 固定时钟 → engine.2 规则计算 → engine.3 模型参与标注 → engine.4 候选排序 → 原始候选 | 资格不足仅观察 | R5/M4/M5 · research-lead/pp/etf/leader/qqq/vol-study/dividend [依据](../../../backend/src/services/investment-workflow/investmentWorkflowService.ts) | catalog-engine → 5,9,10,11,12,13,22,28<br>position-engine → 9<br>volatility-engine → 15<br>engine-risk → 7<br>policy-engine → 6<br>fivd-engine → 14<br>rrg-engine → 10 |
| strategy/risk 风险预算 · 策略版本与政策；执行只产候选 | 候选及预留 → risk.1 核心保护 → risk.2 合并计额 → risk.3 币种与行业限制 → risk.4 互斥裁决 → risk.5 限制说明 → 有效候选 | 预算未知拒增 | R3/R4/R5/M4/M5 · position/volatility [依据](../../../backend/src/platform/account-context/transitionPlanning.ts) | cash-risk → 7<br>engine-risk → 7<br>policy-risk → 7<br>risk-draft → 15 |
| research/experiment 研究实验 · 隔离实验与封存，不写生产 | 授权范围 → experiment.1 样本登记 → experiment.2 曝光预算 → experiment.3 有序池 → experiment.4 成本与种子 → experiment.5 实验清单 → 实验版本 | 无授权不取数 | M4/R5 · research-lead/pp/etf/leader/qqq/vol-study [依据](../../../docs/development/m3/RESEARCH.md) | catalog-experiment → 8<br>experiment-backtest → 8<br>web-experiment → 8 |
| research/backtest 回测引擎 · 隔离实验与封存，不写生产 | 点时样本 → backtest.1 独立时钟 → backtest.2 信号计算 → backtest.3 成交模拟 → backtest.4 费用与基准 → backtest.5 样本外评价 → 模拟序列 | 拒未来数据 | M4/R5/M5 · research-lead/etf/qqq [依据](../../../backend/src/services/relative-rotation/industryEtfRotationBacktestService.ts) | experiment-backtest → 8<br>index-backtest → 12<br>rrg-backtest → 10<br>valuation-backtest → 13<br>fivd-backtest → 14<br>backtest-archive → 8,19 |
| research/archive 结果封存 · 隔离实验与封存，不写生产 | ResultSpec → archive.1 明细校验 → archive.2 不可变清单 → archive.3 原子索引 → archive.4 版本读器 → archive.5 回放资格 → 结果引用 | 缺原件不可复算 | R5/M4/M5 · research-lead [依据](../../../backend/prisma/schema.prisma) | web-archive → 19,20<br>archive-dal → 19<br>backtest-archive → 8,19<br>archive-promotion → 8,11<br>archive-review → 19 |
| research/promotion 晋级治理 · 隔离实验与封存，不写生产 | 证据清单 → promotion.1 研究裁决 → promotion.2 用途发布 → promotion.3 撤销核对 → promotion.4 账户激活 → 资格包 | 不直接激活 | M4/R5/M5 · research-lead/dividend [依据](../../../backend/src/platform/strategy-release/readiness.ts) | archive-promotion → 8,11<br>promotion-policy → 6,11<br>promotion-verify → 27 |
| model/market 行情供给 · 点时输入与模型证据，不改持仓 | 标的与日期 → market.1 来源选择 → market.2 交易日历 → market.3 复权与币种 → 点时行情 | 断源显式降级 | R3/R5/M4 · eng-lead [依据](../../../backend/src/services/market-data/marketDataService.ts) | market-cache → 25<br>market-quality → 26 |
| model/exposure 基金穿透 · 点时输入与模型证据，不改持仓 | 份额与报告 → exposure.1 报告可见日 → exposure.2 资产拆分 → exposure.3 缺口区间 → 经济暴露 | 缺报告不整只归桶 | R3/R4/R5/M4 · position/pp [依据](../../../backend/src/services/allocation/portfolioExposureCalculator.ts) | quality-exposure → 3<br>exposure-position → 9 |
| model/valuation 估值模型 · 点时输入与模型证据，不改持仓 | 财务与价格 → valuation.1 口径对齐 → valuation.2 分位计算 → valuation.3 估值区间 → 估值特征 | 缺样本不外推 | R5/M4/M5 · leader/dividend [依据](../../../backend/src/services/valuation/valueAssessmentService.ts) | quality-valuation → 14<br>valuation-fivd → 14<br>valuation-backtest → 13 |
| model/index 股指系统 · 点时输入与模型证据，不改持仓 | 固定样本 → index.1 NDX与XNDX区分 → index.2 QQQ模拟腿 → index.3 现金与SPY对照 → index.4 截尾标记 → 股指证据 | 只读包不重算 | R5/M4/M5 · qqq [依据](../../../frontend/qqq-sealed-preview.mjs) | quality-index → 12<br>index-backtest → 12 |
| model/fivd FiveD-R · 点时输入与模型证据，不改持仓 | 标的与用途 → fivd.1 版本匹配 → fivd.2 适用池 → fivd.3 贡献检验 → fivd.4 解释隔离 → 参与状态 | 禁用全局最新代替 | R5/M4/M5 · research-lead/dividend [依据](../../../backend/src/services/analysis/analysisService.ts) | fivd-review → 14<br>valuation-fivd → 14<br>fivd-engine → 14<br>fivd-backtest → 14 |
| model/rrg RRG轮动 · 点时输入与模型证据，不改持仓 | 冻结池 → rrg.1 相对强弱 → rrg.2 动量象限 → rrg.3 行业拥挤核对 → 轮动信号 | 缺有序池不复算 | R5/M4/M5 · etf [依据](../../../backend/src/services/relative-rotation/industryEtfGuardedRrgBacktest.ts) | quality-rrg → 10<br>rrg-engine → 10<br>rrg-backtest → 10 |
| model/quality 数据质量 · 点时输入与模型证据，不改持仓 | 来源快照 → quality.1 原始摘要 → quality.2 可见时点 → quality.3 修订链 → quality.4 覆盖与缺口 → quality.5 质量标识 → 可用范围 | 未来值拒绝 | R3/R5/M4/M5 · eng-lead [依据](../../../backend/src/services/allocation/fundExposureSnapshotService.ts) | market-quality → 26<br>quality-exposure → 3<br>quality-holdings → 3<br>quality-valuation → 14<br>quality-index → 12<br>quality-rrg → 10 |
| infra/dal 统一数据访问 · 技术状态与事务，不拥有业务裁决 | 范围键 → dal.1 主体与渠道 → dal.2 只读快照 → dal.3 旧表探测 → dal.4 显式派生 → 数据快照 | 不隐式派生写 | R3/R6 · eng-lead [依据](../../../backend/src/platform/account-context/repository.ts) | archive-dal → 19<br>account-dal → 3<br>review-dal → 19<br>dal-transaction → 17<br>tasks-dal → 25 |
| infra/transaction 事务与回执 · 技术状态与事务，不拥有业务裁决 | 命令摘要 → transaction.1 原键查证 → transaction.2 版本比较 → transaction.3 跨户预留复核 → transaction.4 事实回执同提交 → 版本回执 | 同键异参拒绝 | R3/R6/R2 · eng-lead [依据](../../../backend/src/platform/account-context/ledgerPersistence.ts) | account-transaction → 2,3,17<br>policy-transaction → 6,23<br>runner-transaction → 9,15,24<br>fills-transaction → 16,17<br>dal-transaction → 17 |
| infra/cache 缓存与资源 · 技术状态与事务，不拥有业务裁决 | 数据版本 → cache.1 缓存键 → cache.2 时效判断 → cache.3 并发合并 → 缓存命中 | 过期不冒充新值 | R2/R3/M5 · eng-lead [依据](../../../backend/src/services/market-data/marketBarCacheService.ts) | market-cache → 25 |
| infra/tasks 任务生命周期 · 技术状态与事务，不拥有业务裁决 | 操作键 → tasks.1 就绪分域 → tasks.2 租约认领 → tasks.3 取消查证 → tasks.4 未知隔离 → tasks.5 终态读取 → 任务状态 | 禁止盲重放 | M1/M2/R2/R6 · ops-recovery-codex/eng-lead [依据](../../../backend/src/services/operation/operationService.ts) | runner-tasks → 25<br>tasks-dal → 25<br>monitor-tasks → 25<br>publish-tasks → 25 |
| ops/auth 权限与确认 · 运维证据与安装版本，不写账 | 主体与意图 → auth.1 固定主体 → auth.2 渠道归属 → auth.3 权限交集 → auth.4 差异确认 → 授权范围 | 读不加批写不越界 | R3/R4/R5/M5 · eng-lead [依据](../../../backend/src/platform/account-context/entryGuard.ts) | skill-auth → 23,26<br>runner-auth → 23<br>account-auth → 23<br>fills-auth → 2,23<br>auth-verify → 23 |
| ops/verify 工程验证 · 运维证据与安装版本，不写账 | 候选与基线 → verify.1 隔离核验 → verify.2 新旧差分 → verify.3 回退计时 → 验证记录 | 未验不切 | R0/R2/R6/R4/M5 · eng-lead [依据](../../../backend/tests/m3r0-recovery.test.ts) | web-verify → 27<br>promotion-verify → 27<br>verify-publish → 27,28<br>auth-verify → 23 |
| ops/monitor 运行监控 · 运维证据与安装版本，不写账 | 健康事件 → monitor.1 持有者核对 → monitor.2 分域探测 → monitor.3 异常定位 → 能力状态 | 健康不等于业务通过 | M1/M2/R2/R6 · ops-lead [依据](../../../backend/src/normalServer.ts) | publish-monitor → 28<br>monitor-tasks → 25 |
| ops/publish 发布与回退 · 运维证据与安装版本，不写账 | 安装清单 → publish.1 核编译闭包 → publish.2 预置双版 → publish.3 静默交接 → publish.4 同ID读回 → publish.5 失败退版 → 发布记录 | 不自动还库 | M2/R6 · ops-recovery-codex [依据](../../../scripts/fams-service-controller.mjs) | verify-publish → 27,28<br>publish-monitor → 28<br>publish-tasks → 25 |

## 域间聚合

主线同 Archify 底图。其余为按需展开的关系，方向为图上消息方向，不一定是调用方向。

| 域间 | 主线 | 合同 |
| --- | --- | --- |
| ux>flow | 是 | web-registry、cli-review、mcp-registry、web-runner、web-draft、mcp-runner、web-review |
| ux>asset | 端口 | web-account |
| asset>infra | 是 | account-transaction、fills-transaction、account-dal |
| strategy>infra | 端口 | policy-transaction |
| ux>strategy | 端口 | web-policy、web-catalog |
| ux>research | 端口 | web-archive、web-experiment |
| research>infra | 端口 | archive-dal |
| model>flow | 端口 | fivd-review、exposure-position |
| ux>ops | 端口 | skill-auth、web-verify |
| flow>infra | 端口 | runner-transaction、runner-tasks、review-dal |
| flow>ops | 端口 | runner-auth |
| asset>ops | 端口 | account-auth、fills-auth |
| asset>flow | 是 | holdings-position、cash-position、fills-volatility、holdings-volatility、performance-review |
| asset>strategy | 端口 | cash-risk |
| flow>strategy | 是 | position-engine、volatility-engine |
| strategy>flow | 端口 | risk-draft |
| flow>ux | 端口 | review-web、review-mcp |
| flow>asset | 端口 | runner-fills |
| model>infra | 端口 | market-cache |
| model>asset | 是 | quality-holdings |
| model>strategy | 是 | fivd-engine、rrg-engine |
| strategy>research | 端口 | catalog-experiment |
| model>research | 端口 | index-backtest、rrg-backtest、valuation-backtest、fivd-backtest |
| research>strategy | 是 | promotion-policy |
| research>ops | 是 | promotion-verify |
| research>flow | 端口 | archive-review |
| ops>infra | 端口 | monitor-tasks、publish-tasks |

## 接口

业务、基础、约束箭头由调用方指向提供方；数据、反馈、研究证据箭头由来源指向使用者。验收：对照关联 FIP 的正例，再注入本行异常与同键重试，核对权限、输出和副作用。

| ID/用途 | 类型 | 消费→提供 | 输入→输出 | 版本/时点 | 读写/重放 | 异常 | 权限 | 兼容 | 验收FIP |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| web-registry 能力发现 | 业务调用 | web → registry | WorkflowSpec / 能力发现 → 能力目录 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 缺执行器不报完成 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 21,24 |
| skill-mcp 结构化提案 | 业务调用 | skill → mcp | 宿主请求 / 结构化提案 → 同ID回执 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 主体变化拒读 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 2,22 |
| cli-review 重连查询 | 业务调用 | cli → review | 报告或历史ID / 重连查询 → 复盘报告 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 历史不重算 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 21 |
| mcp-registry 用例发现 | 业务调用 | mcp → registry | WorkflowSpec / 用例发现 → 能力目录 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 缺执行器不报完成 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 22 |
| registry-runner 固定版本 | 数据供应 | runner → registry | 范围键 + 固定版本 → 能力目录 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 缺执行器不报完成 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 22 |
| web-runner 页面请求 | 业务调用 | web → runner | 用例键 / 页面请求 → 运行ID | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 未知仅查证 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 20,24 |
| web-account 导入预览 | 业务调用 | web → account | 来源渠道 / 导入预览 → 账户键 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 多匹配拒写 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 1,2 |
| account-transaction 确认事实 | 基础依赖 | account → transaction | 命令摘要 / 确认事实 → 版本回执 | v1 · 主体范围、快照版、asOf | 受控变更 · 同键同摘要读原回执；异载拒绝，未知只查 | 同键异参拒绝 | 限所属写者；事实或政策生效须一次差异确认 | 旧版经显式适配；未知只读元数据，不授资格 | 2,3,17 |
| policy-transaction 激活政策 | 基础依赖 | policy → transaction | 命令摘要 / 激活政策 → 版本回执 | v1 · 主体范围、快照版、asOf | 受控变更 · 同键同摘要读原回执；异载拒绝，未知只查 | 同键异参拒绝 | 限所属写者；事实或政策生效须一次差异确认 | 旧版经显式适配；未知只读元数据，不授资格 | 6,23 |
| web-policy 确认并激活 | 业务调用 | web → policy | 账户 + 原版本 + 差异摘要 + 确认键 → 版本切换回执 + 原版指针 | v1 · 主体范围、快照版、asOf | 受控变更 · 同键同摘要读原回执；异载拒绝，未知只查 | 版本冲突拒绝，原政策不变 | 限所属写者；事实或政策生效须一次差异确认 | 旧版经显式适配；未知只读元数据，不授资格 | 6,23 |
| web-draft 选择与重校 | 业务调用 | web → draft | 受限候选 / 选择与重校 → 复核回执 | v1 · 主体范围、快照版、asOf | 受控变更 · 同键同摘要读原回执；异载拒绝，未知只查 | 不授下单权 | 限所属写者；事实或政策生效须一次差异确认 | 旧版经显式适配；未知只读元数据，不授资格 | 7,15 |
| web-archive 旧回测直读 | 业务调用 | web → archive | ResultSpec / 旧回测直读 → 结果引用 | v1 · 样本版、可见日 ≤ asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 缺原件不可复算 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 19,20 |
| archive-dal 封存索引查询 | 基础依赖 | archive → dal | 范围键 / 封存索引查询 → 数据快照 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 不隐式派生写 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 19 |
| fivd-review 仅解释 | 数据供应 | review → fivd | 范围键 + 仅解释 → 参与状态 | v1 · 样本版、可见日 ≤ asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 禁用全局最新代替 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 14 |
| catalog-engine 资格与版本 | 数据供应 | engine → catalog | 范围键 + 资格与版本 → 策略描述 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 旧C4不继承资格 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 5,9,10,11,12,13,22,28 |
| skill-auth 隐私与注入隔离 | 风险权限 | skill → auth | 主体与意图 / 隐私与注入隔离 → 授权范围 | v1 · 主体范围、快照版、asOf | 约束核对 · 按固定版本和原 ID 读取，不重派 | 读不加批写不越界 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 23,26 |
| web-verify 人工裁决 | 业务调用 | web → verify | 候选与基线 / 人工裁决 → 验证记录 | v1 · 主体范围、快照版、asOf | 受控变更 · 同键同摘要读原回执；异载拒绝，未知只查 | 未验不切 | 限所属写者；事实或政策生效须一次差异确认 | 旧版经显式适配；未知只读元数据，不授资格 | 27 |
| runner-transaction 复盘结果提交 | 基础依赖 | runner → transaction | 命令摘要 / 复盘结果提交 → 版本回执 | v1 · 主体范围、快照版、asOf | 受控变更 · 同键同摘要读原回执；异载拒绝，未知只查 | 同键异参拒绝 | 限所属写者；事实或政策生效须一次差异确认 | 旧版经显式适配；未知只读元数据，不授资格 | 9,15,24 |
| mcp-runner 工具请求 | 业务调用 | mcp → runner | 用例键 / 工具请求 → 运行ID | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 未知仅查证 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 21,24 |
| runner-auth 用途核对 | 风险权限 | runner → auth | 主体与意图 / 用途核对 → 授权范围 | v1 · 主体范围、快照版、asOf | 约束核对 · 按固定版本和原 ID 读取，不重派 | 读不加批写不越界 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 23 |
| runner-tasks 任务认领 | 基础依赖 | runner → tasks | 操作键 / 任务认领 → 任务状态 | v1 · 主体范围、快照版、asOf | 受控变更 · 同键同摘要读原回执；异载拒绝，未知只查 | 禁止盲重放 | 限所属写者；事实或政策生效须一次差异确认 | 旧版经显式适配；未知只读元数据，不授资格 | 25 |
| runner-position 仓位复盘 | 业务调用 | runner → position | 账户与政策 / 仓位复盘 → 过渡候选 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 缺真实净值冻结新增风险 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 9 |
| runner-volatility 波动复盘 | 业务调用 | runner → volatility | 持仓与委托 / 波动复盘 → 波动候选 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 缺父腿不补单 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 15 |
| runner-review 历史直读 | 业务调用 | runner → review | 报告或历史ID / 历史直读 → 复盘报告 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 历史不重算 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 19 |
| account-holdings 账户范围 | 数据供应 | holdings → account | 范围键 + 账户范围 → 账户键 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 多匹配拒写 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 1 |
| account-cash 币种范围 | 数据供应 | cash → account | 范围键 + 币种范围 → 账户键 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 多匹配拒写 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 1 |
| account-auth 渠道绑定 | 数据供应 | auth → account | 范围键 + 渠道绑定 → 账户键 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 多匹配拒写 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 23 |
| holdings-position 持仓快照 | 数据供应 | position → holdings | 范围键 + 持仓快照 → 分仓快照 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 不明份额禁卖 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 3,9 |
| cash-position 净到账 | 数据供应 | position → cash | 范围键 + 净到账 → 可用资金 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 未到账不可用 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 9 |
| fills-volatility 父成交 | 数据供应 | volatility → fills | 范围键 + 父成交 → 记账差异 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 已含只记流水 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 17 |
| holdings-volatility 可卖份额 | 数据供应 | volatility → holdings | 范围键 + 可卖份额 → 分仓快照 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 不明份额禁卖 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 4 |
| cash-risk 共享预留 | 数据供应 | risk → cash | 范围键 + 共享预留 → 可用资金 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 未到账不可用 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 7 |
| position-engine 过渡计算 | 业务调用 | position → engine | 策略快照 / 过渡计算 → 原始候选 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 资格不足仅观察 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 9 |
| volatility-engine 锚点计算 | 业务调用 | volatility → engine | 策略快照 / 锚点计算 → 原始候选 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 资格不足仅观察 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 15 |
| engine-risk 预算核对 | 风险权限 | engine → risk | 候选及预留 / 预算核对 → 有效候选 | v1 · 主体范围、快照版、asOf | 约束核对 · 按固定版本和原 ID 读取，不重派 | 预算未知拒增 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 7 |
| policy-risk 额度口径 | 数据供应 | risk → policy | 范围键 + 额度口径 → 活动政策 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 冲突拒绝 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 7 |
| catalog-policy 版本清单 | 数据供应 | policy → catalog | 范围键 + 版本清单 → 策略描述 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 旧C4不继承资格 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 5 |
| policy-engine 账户政策 | 数据供应 | engine → policy | 范围键 + 账户政策 → 活动政策 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 冲突拒绝 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 6 |
| risk-draft 限制链 | 结果反馈 | draft → risk | 范围键 + 限制链 → 有效候选 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 预算未知拒增 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 15 |
| draft-review 人工选择 | 结果反馈 | review → draft | 范围键 + 人工选择 → 复核回执 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 不授下单权 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 15 |
| review-web 复盘结果 | 结果反馈 | web → review | 范围键 + 复盘结果 → 复盘报告 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 历史不重算 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 20 |
| review-mcp 版本回执 | 结果反馈 | mcp → review | 范围键 + 版本回执 → 复盘报告 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 历史不重算 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 22 |
| runner-fills 外部反馈 | 业务调用 | runner → fills | 成交与委托 / 外部反馈 → 记账差异 | v1 · 主体范围、快照版、asOf | 受控变更 · 同键同摘要读原回执；异载拒绝，未知只查 | 已含只记流水 | 限所属写者；事实或政策生效须一次差异确认 | 旧版经显式适配；未知只读元数据，不授资格 | 16 |
| fills-auth 差异确认 | 风险权限 | fills → auth | 主体与意图 / 差异确认 → 授权范围 | v1 · 主体范围、快照版、asOf | 约束核对 · 按固定版本和原 ID 读取，不重派 | 读不加批写不越界 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 2,23 |
| fills-transaction 确认记账 | 基础依赖 | fills → transaction | 命令摘要 / 确认记账 → 版本回执 | v1 · 主体范围、快照版、asOf | 受控变更 · 同键同摘要读原回执；异载拒绝，未知只查 | 同键异参拒绝 | 限所属写者；事实或政策生效须一次差异确认 | 旧版经显式适配；未知只读元数据，不授资格 | 16,17 |
| fills-holdings 批次变化 | 结果反馈 | holdings → fills | 范围键 + 批次变化 → 记账差异 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 已含只记流水 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 4 |
| fills-cash 费用到账 | 结果反馈 | cash → fills | 范围键 + 费用到账 → 记账差异 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 已含只记流水 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 16 |
| cash-performance 出入金 | 数据供应 | performance → cash | 范围键 + 出入金 → 可用资金 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 未到账不可用 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 18 |
| holdings-performance 分仓贡献 | 数据供应 | performance → holdings | 范围键 + 分仓贡献 → 分仓快照 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 不明份额禁卖 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 18 |
| performance-review 实绩对照 | 结果反馈 | review → performance | 范围键 + 实绩对照 → 绩效证据 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 缺流水不足不填零 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 18 |
| account-dal 快照读取 | 基础依赖 | account → dal | 范围键 / 快照读取 → 数据快照 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 不隐式派生写 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 3 |
| review-dal 指定ID | 基础依赖 | review → dal | 范围键 / 指定ID → 数据快照 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 不隐式派生写 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 19 |
| dal-transaction 变更事务 | 基础依赖 | dal → transaction | 命令摘要 / 变更事务 → 版本回执 | v1 · 主体范围、快照版、asOf | 受控变更 · 同键同摘要读原回执；异载拒绝，未知只查 | 同键异参拒绝 | 限所属写者；事实或政策生效须一次差异确认 | 旧版经显式适配；未知只读元数据，不授资格 | 17 |
| tasks-dal 状态读回 | 基础依赖 | tasks → dal | 范围键 / 状态读回 → 数据快照 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 不隐式派生写 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 25 |
| market-cache 行情缓存 | 基础依赖 | market → cache | 数据版本 / 行情缓存 → 缓存命中 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 过期不冒充新值 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 25 |
| market-quality 原始时点 | 数据供应 | quality → market | 范围键 + 原始时点 → 点时行情 | v1 · 样本版、可见日 ≤ asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 断源显式降级 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 26 |
| quality-exposure 报告期 | 数据供应 | exposure → quality | 范围键 + 报告期 → 可用范围 | v1 · 样本版、可见日 ≤ asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 未来值拒绝 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 3 |
| exposure-position 暴露区间 | 数据供应 | position → exposure | 范围键 + 暴露区间 → 经济暴露 | v1 · 样本版、可见日 ≤ asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 缺报告不整只归桶 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 9 |
| quality-holdings 估值输入 | 数据供应 | holdings → quality | 范围键 + 估值输入 → 可用范围 | v1 · 样本版、可见日 ≤ asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 未来值拒绝 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 3 |
| quality-valuation 点时财务 | 数据供应 | valuation → quality | 范围键 + 点时财务 → 可用范围 | v1 · 样本版、可见日 ≤ asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 未来值拒绝 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 14 |
| quality-index 指数序列 | 数据供应 | index → quality | 范围键 + 指数序列 → 可用范围 | v1 · 样本版、可见日 ≤ asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 未来值拒绝 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 12 |
| quality-rrg 板块行情 | 数据供应 | rrg → quality | 范围键 + 板块行情 → 可用范围 | v1 · 样本版、可见日 ≤ asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 未来值拒绝 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 10 |
| valuation-fivd 估值证据 | 数据供应 | fivd → valuation | 范围键 + 估值证据 → 估值特征 | v1 · 样本版、可见日 ≤ asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 缺样本不外推 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 14 |
| fivd-engine 模型参与 | 数据供应 | engine → fivd | 范围键 + 模型参与 → 参与状态 | v1 · 样本版、可见日 ≤ asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 禁用全局最新代替 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 14 |
| rrg-engine 轮动排名 | 数据供应 | engine → rrg | 范围键 + 轮动排名 → 轮动信号 | v1 · 样本版、可见日 ≤ asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 缺有序池不复算 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 10 |
| web-catalog 候选登记 | 业务调用 | web → catalog | StrategySpec / 候选登记 → 策略描述 | v1 · 主体范围、快照版、asOf | 受控变更 · 同键同摘要读原回执；异载拒绝，未知只查 | 旧C4不继承资格 | 限所属写者；事实或政策生效须一次差异确认 | 旧版经显式适配；未知只读元数据，不授资格 | 5 |
| catalog-experiment 规则版本 | 数据供应 | experiment → catalog | 范围键 + 规则版本 → 策略描述 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 旧C4不继承资格 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 8 |
| experiment-backtest 冻结输入 | 业务调用 | experiment → backtest | 点时样本 / 冻结输入 → 模拟序列 | v1 · 样本版、可见日 ≤ asOf | 受控变更 · 同键同摘要读原回执；异载拒绝，未知只查 | 拒未来数据 | 限所属写者；事实或政策生效须一次差异确认 | 旧版经显式适配；未知只读元数据，不授资格 | 8 |
| index-backtest 基准对照 | 数据供应 | backtest → index | 范围键 + 基准对照 → 股指证据 | v1 · 样本版、可见日 ≤ asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 只读包不重算 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 12 |
| rrg-backtest 轮动样本 | 数据供应 | backtest → rrg | 范围键 + 轮动样本 → 轮动信号 | v1 · 样本版、可见日 ≤ asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 缺有序池不复算 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 10 |
| valuation-backtest 龙头估值 | 数据供应 | backtest → valuation | 范围键 + 龙头估值 → 估值特征 | v1 · 样本版、可见日 ≤ asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 缺样本不外推 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 13 |
| fivd-backtest 贡献对照 | 数据供应 | backtest → fivd | 范围键 + 贡献对照 → 参与状态 | v1 · 样本版、可见日 ≤ asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 禁用全局最新代替 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 14 |
| backtest-archive 提交工件 | 业务调用 | backtest → archive | ResultSpec + 原件摘要 → 结果引用 | v1 · 样本版、可见日 ≤ asOf | 受控变更 · 同键同摘要读原回执；异载拒绝，未知只查 | 缺原件不可复算 | 限所属写者；事实或政策生效须一次差异确认 | 旧版经显式适配；未知只读元数据，不授资格 | 8,19 |
| archive-promotion 样本外裁决 | 研究交付 | promotion → archive | 范围键 + 样本外裁决 → 结果引用 | v1 · 样本版、可见日 ≤ asOf | 只读版本引用 · 按固定版本和原 ID 读取，不重派 | 缺原件不可复算 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 8,11 |
| promotion-policy 资格引用 | 研究交付 | policy → promotion | 范围键 + 资格引用 → 资格包 | v1 · 样本版、可见日 ≤ asOf | 只读版本引用 · 按固定版本和原 ID 读取，不重派 | 不直接激活 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 6,11 |
| promotion-verify 送验 | 风险权限 | promotion → verify | 候选与基线 / 送验 → 验证记录 | v1 · 主体范围、快照版、asOf | 约束核对 · 按固定版本和原 ID 读取，不重派 | 未验不切 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 27 |
| archive-review 授权摘要 | 研究交付 | review → archive | 范围键 + 授权摘要 → 结果引用 | v1 · 样本版、可见日 ≤ asOf | 只读版本引用 · 按固定版本和原 ID 读取，不重派 | 缺原件不可复算 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 19 |
| web-experiment 研究请求 | 业务调用 | web → experiment | 授权范围 / 研究请求 → 实验版本 | v1 · 样本版、可见日 ≤ asOf | 受控变更 · 同键同摘要读原回执；异载拒绝，未知只查 | 无授权不取数 | 限所属写者；事实或政策生效须一次差异确认 | 旧版经显式适配；未知只读元数据，不授资格 | 8 |
| web-review 历史链接 | 业务调用 | web → review | 报告或历史ID / 历史链接 → 复盘报告 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 历史不重算 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 19 |
| verify-publish 发布判据 | 风险权限 | verify → publish | 安装清单 / 发布判据 → 发布记录 | v1 · 主体范围、快照版、asOf | 受控变更 · 同键同摘要读原回执；异载拒绝，未知只查 | 不自动还库 | 限所属写者；事实或政策生效须一次差异确认 | 旧版经显式适配；未知只读元数据，不授资格 | 27,28 |
| publish-monitor 双路自检 | 业务调用 | publish → monitor | 健康事件 / 双路自检 → 能力状态 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 健康不等于业务通过 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 28 |
| monitor-tasks 状态探测 | 基础依赖 | monitor → tasks | 操作键 / 状态探测 → 任务状态 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 禁止盲重放 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 25 |
| publish-tasks 写者交接 | 基础依赖 | publish → tasks | 操作键 / 写者交接 → 任务状态 | v1 · 主体范围、快照版、asOf | 受控变更 · 同键同摘要读原回执；异载拒绝，未知只查 | 禁止盲重放 | 限所属写者；事实或政策生效须一次差异确认 | 旧版经显式适配；未知只读元数据，不授资格 | 25 |
| auth-verify 拒绝证据 | 数据供应 | verify → auth | 范围键 + 拒绝证据 → 授权范围 | v1 · 主体范围、快照版、asOf | 读取或计算 · 按固定版本和原 ID 读取，不重派 | 读不加批写不越界 | 限本机主体与用途，禁止跨户 | 旧版经显式适配；未知只读元数据，不授资格 | 23 |

## 交互路径

| 场景 | 主路径 | 含支线接口 |
| --- | --- | --- |
| 支付宝仓位复盘 | skill → mcp → registry → runner → position → engine → risk → draft → review → web | skill-mcp、mcp-registry、registry-runner、runner-position、position-engine、engine-risk、risk-draft、draft-review、review-web、holdings-position、cash-position、exposure-position |
| 同花顺波动复盘 | web → runner → volatility → engine → risk → draft → review → mcp | web-runner、runner-volatility、volatility-engine、engine-risk、risk-draft、draft-review、review-mcp、fills-volatility、holdings-volatility、cash-risk |
| 新增候选策略 | web → catalog → experiment → backtest → archive | web-catalog、catalog-experiment、experiment-backtest、backtest-archive、catalog-policy |
| 历史回测 | web → experiment → backtest → archive → review → web | web-experiment、experiment-backtest、backtest-archive、archive-review、review-web、index-backtest、rrg-backtest、valuation-backtest、fivd-backtest |
| 策略晋级 | archive → promotion → policy → engine | archive-promotion、promotion-policy、policy-engine、promotion-verify |
| 成交反馈与绩效 | web → runner → fills → cash → performance → review → web | web-runner、runner-fills、fills-cash、cash-performance、performance-review、review-web、fills-auth、fills-transaction、fills-holdings、holdings-performance |
| 历史结果查询 | web → review → dal | web-review、review-dal、archive-review、web-archive、archive-dal |
| 发布与回退 | web → verify → publish → monitor → tasks | web-verify、verify-publish、publish-monitor、monitor-tasks、publish-tasks |

## PRD → 场景 → 架构 → 验收

下表用内部节点范围引用上文完整步骤；不是每个步骤都独立满足该需求。

| 需求 | 场景 | 实施 | 验收条件 | 范围 | 合同 |
| --- | --- | --- | --- | --- | --- |
| FIP-001 三账户工作台与真实子账户/币种 | E1三账户输入 | R3a → M5.1 / E1 | 同标的跨账户不串数，未知汇率不伪汇总 | ux/web .1–4<br>asset/account .1–4<br>asset/holdings .1–5<br>asset/cash .1–5 | web-account、account-holdings、account-cash |
| FIP-002 截图、Excel/CSV、手工输入与差异预览 | E1三账户输入 | R3c → M5.1 / E1 | 未确认不写账，图片失败/空/冲突可恢复 | ux/skill .1–4<br>ux/mcp .1–4<br>ux/web .1–4<br>asset/account .1–4<br>infra/transaction .1–4<br>asset/fills .1–5<br>ops/auth .1–4 | skill-mcp、web-account、account-transaction、fills-auth |
| FIP-003 新鲜账户事实快照 | E1三账户输入 | R3b、R3c → M5.1 / E1 | 持仓、现金、在途、委托、行情asOf各自可核 | asset/account .1–4<br>infra/transaction .1–4<br>asset/holdings .1–5<br>flow/position .1–6<br>infra/dal .1–4<br>model/quality .1–5<br>model/exposure .1–3 | account-transaction、holdings-position、account-dal、quality-exposure、quality-holdings |
| FIP-004 篮子、核心／波动份额与接管 | E1三账户输入、E2政策/篮子 | R3c、R4c → M5.1 / E1、E2 | 分份守恒、角色与状态分开、预算归属不授资格、生效历史不丢 | asset/holdings .1–5<br>flow/volatility .1–6<br>asset/fills .1–5 | holdings-volatility、fills-holdings |
| FIP-005 五策略目录与legacy映射 | E2政策/篮子、E3五策略资格 | R5a → M5.2 / E2、E3 | 目录/页面/MCP同资格，无旧C4/波动策略误归 | strategy/catalog .1–5<br>strategy/engine .1–4<br>strategy/policy .1–4<br>ux/web .1–4 | catalog-engine、catalog-policy、web-catalog |
| FIP-006 版本化政策和参数 | E2政策/篮子 | R3b、R5a → M5.2 / E2 | 草案→确认→激活，冲突拒绝，旧版本不可变 | strategy/policy .1–4<br>infra/transaction .1–4<br>ux/web .1–4<br>strategy/engine .1–4<br>research/promotion .1–4 | policy-transaction、web-policy、policy-engine、promotion-policy |
| FIP-007 账户/篮子/标的/行业/币种风险预算 | E2政策/篮子、E4人类决策 | R3b、R4d → M5.1、M5.6 / E2、E4 | 按§3.2核心＋波动合并计额，预留去重，未知不放行新增风险 | ux/web .1–4<br>flow/draft .1–4<br>asset/cash .1–5<br>strategy/risk .1–5<br>strategy/engine .1–4<br>strategy/policy .1–4 | web-draft、cash-risk、engine-risk、policy-risk |
| FIP-008 五策略研究状态与证据 | E3五策略资格 | R5b → M5.3 / E3 | 数据/技术/经济/前向/人工资格分列，失败保留 | strategy/catalog .1–5<br>research/experiment .1–5<br>research/backtest .1–5<br>research/archive .1–5<br>research/promotion .1–4<br>ux/web .1–4 | catalog-experiment、experiment-backtest、backtest-archive、archive-promotion、web-experiment |
| FIP-009 永久组合完整运行链 | E3五策略资格 | R4b、R5b → M5.5、M5.6 / E3 | 使用当前确认政策，不按日历或旧固定比例自动切换 | strategy/catalog .1–5<br>strategy/engine .1–4<br>flow/runner .1–4<br>infra/transaction .1–4<br>flow/position .1–6<br>asset/holdings .1–5<br>asset/cash .1–5<br>model/exposure .1–3 | catalog-engine、runner-transaction、runner-position、holdings-position、cash-position、position-engine、exposure-position |
| FIP-010 ETF完整运行链 | E3五策略资格 | R5b → M5.5、M5.6 / E3 | 冻结规则/池/成本；独立和影子证据足够才激活建议 | strategy/catalog .1–5<br>strategy/engine .1–4<br>model/quality .1–5<br>model/rrg .1–3<br>research/backtest .1–5 | catalog-engine、quality-rrg、rrg-engine、rrg-backtest |
| FIP-011 红利低波完整运行链 | E3五策略资格 | R5b → M5.5、M5.6 / E3 | 分红/行业/可持续性、C1T限制；退休挑战者不可复活 | strategy/catalog .1–5<br>strategy/engine .1–4<br>research/archive .1–5<br>research/promotion .1–4<br>strategy/policy .1–4 | catalog-engine、archive-promotion、promotion-policy |
| FIP-012 QQQ完整运行链 | E3五策略资格 | R5b → M5.3、M5.6 / E3 | 读取接受结果；负向、截尾、现金与完整样本区分 | strategy/catalog .1–5<br>strategy/engine .1–4<br>model/quality .1–5<br>model/index .1–4<br>research/backtest .1–5 | catalog-engine、quality-index、index-backtest |
| FIP-013 龙头完整运行链 | E3五策略资格 | R5b → M5.5、M5.6 / E3 | 当前独立主计划/PIT/门控；新研究不继承旧C4资格 | strategy/catalog .1–5<br>strategy/engine .1–4<br>model/valuation .1–3<br>research/backtest .1–5 | catalog-engine、valuation-backtest |
| FIP-014 统一解释与FIVD-R/资格gate接入 | E3五策略资格 | R5b → R6a BP1/BP3 → M5.4 / E3 | LLM只解释，结构化数值/限制可追溯，不能绕过策略资格 | model/fivd .1–4<br>flow/review .1–4<br>model/quality .1–5<br>model/valuation .1–3<br>strategy/engine .1–4<br>research/backtest .1–5 | fivd-review、quality-valuation、valuation-fivd、fivd-engine、fivd-backtest |
| FIP-015 统一人工计划与冲突裁决 | E2政策/篮子、E4人类决策 | R4a、R4d → M5.6 / E2、E4 | 核心/波动不输出互相打架的委托清单；接受/修改/拒绝及过期重校 | ux/web .1–4<br>flow/draft .1–4<br>flow/runner .1–4<br>infra/transaction .1–4<br>flow/volatility .1–6<br>strategy/engine .1–4<br>strategy/risk .1–5<br>flow/review .1–4 | web-draft、runner-transaction、runner-volatility、volatility-engine、risk-draft、draft-review |
| FIP-016 外部手工交易与事实录入 | E5外部交易闭环 | R4b、R4c → M5.6 / E5 | 不代下单；委托、成交、撤单、费用、到账独立记录 | flow/runner .1–4<br>asset/fills .1–5<br>infra/transaction .1–4<br>asset/cash .1–5 | runner-fills、fills-transaction、fills-cash |
| FIP-017 成交去重/匹配/对账 | E1三账户输入、E5外部交易闭环 | R3b、R4d → M5.6 / E1、E5 | 历史已入快照的成交record_only，不重复增减持仓 | asset/account .1–4<br>infra/transaction .1–4<br>asset/fills .1–5<br>flow/volatility .1–6<br>infra/dal .1–4 | account-transaction、fills-volatility、fills-transaction、dal-transaction |
| FIP-018 统一绩效与建议复盘 | E6绩效复盘 | R4d → M5.7 / E6 | 核心/波动贡献对账、原亏损保留；基准/不执行/建议/实际同口径，缺流水则insufficient | asset/cash .1–5<br>asset/performance .1–4<br>asset/holdings .1–5<br>flow/review .1–4 | cash-performance、holdings-performance、performance-review |
| FIP-019 历史运行与审计打开 | E6绩效复盘、E9主干体验 | R2b、R5b → M5.3、M5.7 / E6、E9 | 直接读封存，不隐式抓行情/重回测；失败项可折叠但不删除 | ux/web .1–4<br>research/archive .1–5<br>infra/dal .1–4<br>flow/runner .1–4<br>flow/review .1–4<br>research/backtest .1–5 | web-archive、archive-dal、runner-review、review-dal、backtest-archive、archive-review、web-review |
| FIP-020 主干导航和真实状态可视化 | E9主干体验 | R4d → R6a BP3 → M5.7 / E9 | 总览→资产/仓位/配置→研究/运行/回测→治理可直达 | ux/web .1–4<br>flow/runner .1–4<br>research/archive .1–5<br>flow/review .1–4 | web-runner、web-archive、review-web |
| FIP-021 本地MCP服务独立可用 | E7MCP连续任务 | R2a → M5.6 / E7 | 官方协议、stdio与loopback HTTP，宿主退出后状态可恢复 | ux/web .1–4<br>flow/registry .1–4<br>ux/cli .1–4<br>flow/review .1–4<br>ux/mcp .1–4<br>flow/runner .1–4 | web-registry、cli-review、mcp-runner |
| FIP-022 五策略MCP工作流覆盖 | E7MCP连续任务 | R4d、R5b → M5.6 / E7 | 发现能力/readiness/运行/结果/计划/事实/对账形成同一闭环 | ux/skill .1–4<br>ux/mcp .1–4<br>flow/registry .1–4<br>flow/runner .1–4<br>strategy/catalog .1–5<br>strategy/engine .1–4<br>flow/review .1–4 | skill-mcp、mcp-registry、registry-runner、catalog-engine、review-mcp |
| FIP-023 确认授权与工具隔离 | E1三账户输入、E4人类决策、E7MCP连续任务、E8故障与隐私 | R3a、R4a → M5.6 / E1、E4、E7、E8 | 复用本机确认策略；缺确认、跨账户或换内容拒绝，重放不重复生效 | strategy/policy .1–4<br>infra/transaction .1–4<br>ux/web .1–4<br>ux/skill .1–4<br>ops/auth .1–4<br>flow/runner .1–4<br>asset/account .1–4<br>asset/fills .1–5<br>ops/verify .1–3 | policy-transaction、web-policy、skill-auth、runner-auth、account-auth、fills-auth、auth-verify |
| FIP-024 页面/API/MCP一致性 | E3五策略资格、E7MCP连续任务 | R4d、R5b → R6a BP2 → M5.7 / E3、E7 | 同一input/release/run得到同结论/风险/证据 | ux/web .1–4<br>flow/registry .1–4<br>flow/runner .1–4<br>infra/transaction .1–4<br>ux/mcp .1–4 | web-registry、web-runner、runner-transaction、mcp-runner |
| FIP-025 异步运行、缓存、取消和恢复 | E7MCP连续任务、E8故障与隐私、E9主干体验 | R2b → M5.7 / E7–E9 | 可读进度，不反复热刷新，不堵正常持仓工作流 | flow/runner .1–4<br>infra/tasks .1–5<br>infra/dal .1–4<br>model/market .1–3<br>infra/cache .1–3<br>ops/monitor .1–3<br>ops/publish .1–5 | runner-tasks、tasks-dal、market-cache、monitor-tasks、publish-tasks |
| FIP-026 数据健康、隐私与降级 | E8故障与隐私 | R3c、R5b → M5.4、M5.6 / E8 | 公开报告脱敏；缺源不补造；截图不默认传云 | ux/skill .1–4<br>ops/auth .1–4<br>model/market .1–3<br>model/quality .1–5 | skill-auth、market-quality |
| FIP-027 每阶段人工验收与关键决策 | E10阶段与最终裁决 | R2–R6、M5 各包 → L0 / E10 | 人验及关键决定绑定精确版本，未批准不自动晋级 | ux/web .1–4<br>ops/verify .1–3<br>research/promotion .1–4<br>ops/publish .1–5 | web-verify、promotion-verify、verify-publish |
| FIP-028 总体完成与限制披露 | E3五策略资格、E10阶段与最终裁决 | R6b、M4 裁决 → M5.7、L0 / E3、E10 | 工程/研究/运营/人工分开；五策略全生效不能靠占位通过 | strategy/catalog .1–5<br>strategy/engine .1–4<br>ops/verify .1–3<br>ops/publish .1–5<br>ops/monitor .1–3 | catalog-engine、verify-publish、publish-monitor |

| 场景 | 操作 | FIP |
| --- | --- | --- |
| E1三账户输入 | 分账户上传→看差异→改一行→确认；跨账户相同标的不合并，重传不双记 | 1,2,3,4,17,23 |
| E2政策/篮子 | 设真实预算/版本→确认激活；冲突、超仓、缺币种或并发超额应拒绝 | 4,5,6,7,15 |
| E3五策略资格 | 逐个打开版本/研究/风险；合格版本出计划，不合格版本明确阻断；状态目录/MCP一致 | 5,8,9,10,11,12,13,14,24,28 |
| E4人类决策 | 接受/修改/拒绝，修改后重校；过期/旧票/越权/内容篡改均拒绝 | 7,15,23 |
| E5外部交易闭环 | 用户外部手工执行→录入部分成交/撤单→确认匹配→对账；不自动造订单或重复改仓 | 16,17 |
| E6绩效复盘 | 同一输入比较建议/不执行/实际/基准，点曲线看持仓；流水不足/截尾不填零 | 18,19 |
| E7MCP连续任务 | 本地真实Agent握手→readiness→运行→确认→结果→重连续读；与页面相同 | 21,22,23,24,25 |
| E8故障与隐私 | provider失败、进度中断、cancel、缓存过期、坏hash、注入资料和隐私导出 | 23,25,26 |
| E9主干体验 | 三账户端到端导航、历史、告警、热导航、移动/键盘体验 | 19,20,25 |
| E10阶段与最终裁决 | 每阶段人工H票和关键D卡；全部FIP验收及五策略资格分别签结论 | 27,28 |

## 迁移矩阵

| 旧实体或边 | 处置 | 目标 | 依据与原因 | 影响 | 阶段与负责人 | 回归 |
| --- | --- | --- | --- | --- | --- | --- |
| user | 保留 | ux/web、ux/skill | [依据](../../../docs/workflows/REGISTRY.md) 使用者是系统外决策人，不是内部服务 | 网页和受信助手承接录入与确认，外部执行权不迁入 | R4 · ops-lead | 只读复盘不弹生效确认，用户接受建议不产生订单 |
| ui | 拆分 | ux/web、ux/cli、ux/mcp、ux/skill | [依据](../../../frontend/src/App.tsx) 页面路由、令牌工具、协议客户端和操作指引职责不同 | 保留资产、仓位、分析、策略与历史深链；CLI 现有授权工具不等于业务全覆盖 | R4 · eng-lead | 旧链接直达原对象，工具与页面同户同权限，未接入命令明确拒绝 |
| api | 拆分 | ops/auth、flow/registry、flow/runner、ux/mcp | [依据](../../../backend/src/services/investment-workflow/platformWorkflowComposition.ts) Fastify 组合根按配置绑定主体和用途，不能把路由存在当授权 | 拟分离入口鉴权、工作流发现与派发；兼容 REST、MCP 及可选扩展 | R2 · eng-lead | 关闭可选宿主不影响基础查询；未配置账户拒绝写入，旧工具名仍可识别 |
| tasks | 拆分 | infra/tasks、ops/monitor、ops/publish、infra/transaction | [依据](../../../backend/src/services/operation/operationService.ts) Operation 长任务、调度和宿主维护共用进程但恢复条件不同 | 独立管理租约、进度、取消、告警及单写者交接；备份不随普通查询启动 | R2 · eng-lead | 模拟进程中断，按原 ID 读终态；未知提交不重放，持锁时第二写者失败 |
| market | 拆分 | model/market、model/exposure、model/valuation、model/quality、infra/cache | [依据](../../../backend/src/services/market-data/marketDataService.ts) 报价、复权序列、基本面和基金穿透时点不同 | 保留多市场行情、技术筛选及估值来源，缓存按用途和数据版本隔离 | R5 · eng-lead | 跨市场同码不串价，缺汇率不合计，过期行情不能标为新鲜 |
| account | 拆分 | asset/account、asset/holdings、asset/cash、infra/dal、infra/transaction | [依据](../../../backend/src/platform/account-context/repository.ts) 现有账户上下文同时承载主体、份额和资金，部分证据覆盖不全 | 统一同户快照及事务入口；保留固定渠道、真实子户与核心波动份额，不默认开通新市场 | R3 · eng-lead | 同码跨户互不可见，份额和现金守恒；事务失败不留下半条事实 |
| policy | 拆分 | strategy/policy、strategy/catalog、strategy/engine、strategy/risk | [依据](../../../backend/src/services/investment-policy/investmentPolicyService.ts) 投资政策有草案、覆盖、生效版本与买入容量，不能混作执行算法 | 独立管理版本、适用策略及组合风险，沿用已确认过渡条件 | R5 · eng-lead | 同版重读决策一致；冲突版本不激活，旧政策仍可查 |
| workflow | 拆分 | flow/registry、flow/runner、flow/position、flow/volatility、flow/draft、flow/review | [依据](../../../docs/workflows/REGISTRY.md) 仓位按计划版本读回，波动按对账和运行身份出报告 | 共用注册与运行合同，分开仓位过渡和波动草案，保留不同确认及失效门 | R4 · ops-lead | 隔离对照两路成功和拒绝；单路失败另一条可读，历史成交不重放 |
| rrg | 拆分 | model/rrg、model/market、research/backtest | [依据](../../../backend/src/routes/relativeRotation.ts) 持仓、自选轮动和行业拥挤查询不同于 ETF 历史计算 | 保留基准、市场和区间选择；专题回测由研究侧消费，不自动改变核心仓 | R5 · research-lead | 同截面复核轮动象限和基准，缺基准显示缺口，浏览不新建回测 |
| fivd | 拆分 | model/fivd、model/valuation、model/quality | [依据](../../../backend/src/services/analysis/analysisService.ts) FiveD-R 评分、估值区间、纪律和干预复验依赖不同证据 | 保留分析入口和回放解释，缺证据限制建议，不设为全部工作流前置 | R5 · eng-lead | 同版输入复核评分、区间和限制；估值缺失不授交易资格 |
| release | 拆分 | research/promotion、strategy/catalog、strategy/risk | [依据](../../../backend/src/platform/strategy-release/readiness.ts) 现有 P1 读回即使研究结论有效仍限定只读 | 分离研究资格、独立验证、前向影子、人工计划资格、版本发布和账户激活 | R5 · research-lead | 已封存但无资格或过期时可查限制，不得激活；撤回不删原版本 |
| ledger | 拆分 | asset/fills、asset/cash、infra/transaction | [依据](../../../backend/src/services/trade-ledger/tradeLedgerService.ts) 观察委托、待确认成交和实际到账有不同事实身份 | 成交、费用、部分履约、撤单及净到账分记，按来源去重并原子入账 | R3 · eng-lead | 同凭据重送只入账一次；价量金额不符和错户拒绝，冲突不改余额 |
| pilot | 适配 | strategy/catalog、model/valuation | [依据](../../../backend/src/services/dividend-low-vol/dividendLowVolFivdRAdapter.ts) 红利低波适配器仅输出候选证据格式，非通用评分调用 | 保留观察、提示和草案限制；产品候选留档与本期研究队列分开 | R5 · research-lead | 候选输出保留来源和限制，无增减仓权限，不因登记启动试验 |
| advice | 替换 | strategy/engine、strategy/risk | [依据](../../../backend/src/services/position/positionAdviceService.ts) 现有建议引用最近扫描或锦标赛，不能证明当前标的和版本通过 | 拟用同标的、策略版本、时点及用途的证据替换全局判据，等价前保留观察保护 | R5 · eng-lead | 他标的成功或旧版成功均只观察；匹配证据仍受风险门限制 |
| review | 拆分 | flow/review、flow/draft、infra/cache | [依据](../../../backend/src/services/review/dailyReviewService.ts) 每日复盘兼做证据刷新、建议解释和人工清单投影 | 报告保留缓存来源、降级与历史，草案独立校验父单、预算、重锚及互斥 | R4 · volatility | 合成双向新增两笔，保留同档后仅余一笔，过期报价零新增；顶层禁止时不得泄露执行精度 |
| research | 拆分 | research/experiment、research/backtest、model/index | [依据](../../../docs/development/m3/RESEARCH.md) 通用研究与独立股指工具的运行、资料和准入边界不同 | 隔离试验身份和计算；保留股指固定历史、六图、入场模型和纸上记录，不把研究队列当产品资格 | R5 · research-lead | 产品五策略与本期队列分别对表；旧股指制品可定位，缺样本仅禁复算 |
| archive | 归并 | research/archive、infra/dal | [依据](../../../backend/prisma/schema.prisma) BacktestResult、Operation 和专题封存并非同一存储 | 归并只读索引而非搬迁载荷；按类型、版本和制品身份保留旧读器 | R5 · research-lead | 旧运行与固定制品分别按原身份读回，摘要不符显式失败，不重签历史 |
| history | 归并 | ux/web | [依据](../../../frontend/src/pages/ResearchHistoryWorkspace.tsx) 回测页与研究历史工作台存在多种定位入口 | 统一网页历史导航，保留旧 URL、原参数、基准、局限和不可复算提示 | R5 · eng-lead | 深链刷新仍为指定运行；不存在的 ID 不回落到最新结果或新建任务 |
| routine | 拆分 | ops/auth、strategy/risk、infra/transaction | [依据](../../../docs/FAMS_LOCAL_CONFIRMATION_POLICY.md) 查询、派生写和事实生效按实际副作用区分，不能按 HTTP 动词判断 | 只读与未生效草稿不加审批；真实变更绑定一次确认、版本和同户事务 | R3 · eng-lead | 只读零写；确认过期、错户或版本变化拒绝；相同请求无重复副作用 |
| verification | 保留 | ops/verify | [依据](../../../docs/development/m3/BASELINE.md) 变更影响范围决定应重验的不变量 | 复用有效证据，区分合成通过、缺陷复现和现场验收 | R2 · eng-lead | 已知错误被接受记作缺陷；修正后须由同一反例证明拒绝，未测能力不标通过 |
| publication | 适配 | ops/publish、ops/monitor | [依据](../../../docs/development/m3/ROLLOUT.md) 生产安装身份、代码回退与账本恢复不能混用 | 按渠道和用例分包切换，先排空写者再接续，失败保留已确认事实 | R6 · ops-recovery-codex | 正常与失败各三轮隔离计时，目标分别不超过120秒和含回退300秒；旧版可续办新写入 |
| incident | 退役 | ops/monitor、ops/publish | [依据](../../../docs/FAMS_PLATFORM_COORDINATION_CHECKPOINT.md) 检查点已记录撤销全局 B，历史受限对象仍需追溯 | 退役常态全局阻断假设，保留定域隔离、证据及回退能力，不删除历史对象 | R2 · ops-lead | 旧对象及关联不变，新任务可完成且同 ID 可读；局部故障不阻断无关查询 |
| actual | 拆分 | asset/performance、ux/web | [依据](../../../backend/src/services/strategy/actualPerformanceReadModel.ts) 实仓读模型与展示需要区分确认序列和模拟曲线 | 按账户、区间、币种展示真实净值、贡献和缺口，不用预算或研究收益补值 | R3 · eng-lead | 缺期初净值或汇率时明确不可算；影子记录不计入同户真实收益 |
| user>ui | 适配 | ux/skill、ux/mcp | [依据](../../../skills/fams-daily-portfolio-review/SKILL.md) 外部用户从页面或助手发起，入口之间不是自动调用 | 使用者意图经技能到受信工具，网页保留并行入口；历史询问与新运行分流 | R4 · ops-lead | 历史询问无新运行，明确发起才返回可追踪任务，助手不代用户确认 |
| ui>api | 适配 | ux/web、ops/auth | [依据](../../../backend/src/services/investment-workflow/platformWorkflowComposition.ts) Web 会话和 MCP 授权各有身份来源，CLI 令牌只赋指定作用域 | 入口到服务端统一核主体和渠道，保留原协议与受限工具 | R4 · eng-lead | 同一主体在页面及工具读取一致，撤销令牌或只读凭据写入被拒 |
| api>tasks | 适配 | flow/runner、infra/tasks | [依据](../../../backend/src/services/operation/operationService.ts) 显式执行和进度查询共用业务入口但副作用不同 | 派发附任务类型、归属和幂等键，查询只读原操作 | R2 · eng-lead | 重复提交复用原 ID，轮询和重启不重复执行已完成任务 |
| ui>account | 适配 | ux/web、asset/account | [依据](../../../frontend/src/pages/Positions.tsx) 页面选择账户不构成服务端授权 | 经授权用例按主体及账户读取持仓、现金与时点，不允许网页直连账本 | R3 · eng-lead | 切户后迟到响应不覆盖新户，伪造账户参数读不到他户事实 |
| api>policy | 适配 | ops/auth、strategy/policy | [依据](../../../backend/src/services/investment-policy/investmentPolicyService.ts) 查看政策、编辑草案和激活需要不同权限 | 向政策用例传递已核身份与授权范围；变更须绑定目标版本 | R3 · eng-lead | 只读能查不能激活，跨户版本拒绝，同一确认不重复生效 |
| tasks>workflow | 保留 | infra/tasks、flow/runner | [依据](../../../backend/src/services/review/volatilityWorkflowService.ts) 操作与业务运行各有 ID，恢复不能等于重新派发 | 持续关联原运行、进度、取消和失败原因，仓位读回不隐式执行波动 | R2 · ops-recovery-codex | 取消后原 ID 可读终态，未知提交进入核对而非重试，另一流程仍可用 |
| market>account | 适配 | model/valuation、asset/holdings | [依据](../../../backend/src/services/valuation/valueAssessmentService.ts) 价格及穿透估值是派生事实而非持仓确认 | 按市场、币种、来源和时点附估值及缺口，不覆盖数量和成本 | R3 · eng-lead | 陈旧报价标记过期，缺穿透不视作零风险，重估前后原份额一致 |
| account>policy | 适配 | asset/holdings、strategy/policy | [依据](../../../backend/src/platform/account-context/transitionPlanning.ts) 持仓、现金、份额和预留必须来自同一账本版本 | 同事务供应可用额与批次，合并核心和波动风险，未结卖款不充现金 | R3 · eng-lead | 并发争用仅合法金额通过，重复预留只扣一次，过期快照拒绝生效 |
| policy>workflow | 拆分 | strategy/policy、flow/position | [依据](../../../docs/development/m3/PRD_REVIEW.md) 当期过渡计划与波动网格的触发、版本和计算单位不同 | 仓位按10/30/30/30长期目标及实际净到账重算；波动另按锚点、核心和预算编译 | R4 · position | 赎回按份额、申购按金额，未到账不预支；波动回补等父成交，旧版不替代当期计划 |
| market>rrg | 保留 | model/market、model/rrg | [依据](../../../backend/src/routes/relativeRotation.ts) 轮动强弱依赖同期价格、样本池和基准 | 固定交易日、复权、市场和可用截面，保持自选与持仓视图分离 | R5 · eng-lead | 错位基准不生成有效象限，未来行情不改变既有历史截面 |
| account>fivd | 适配 | asset/holdings、model/fivd | [依据](../../../backend/src/services/analysis/analysisService.ts) 分析依赖同户持仓和风险暴露，不应反向改账 | 将可用范围与事实时点送入评分，缺项保留限制 | R5 · eng-lead | 相同证券跨户缓存不串用；缺持仓证据不输出无条件增仓，分析零账本写入 |
| release>policy | 适配 | research/promotion、strategy/policy | [依据](../../../backend/src/platform/strategy-release/readiness.ts) 研究读回有只读限制，不能直接视为正式政策输入 | 拟仅传递适用版本、用途和有效期，账户另行激活；旧结果仅供解释 | R5 · eng-lead | P1 只读、过期及撤回版本均不得激活；合格版本也不能自动切换账户 |
| workflow>ledger | 适配 | flow/runner、asset/fills | [依据](../../../docs/workflows/WORKFLOW-portfolio-execution-fact-state-machine.md) 工作流产出计划不等于外部成交 | 只接收经核实的外部凭据，按计划、账户和来源版本绑定费用与实际到账 | R4 · ops-lead | 仅采纳草案不记账，部分成交按实计，快照已含成交不重复增减仓 |
| fivd>advice | 替换 | model/fivd、strategy/engine | [依据](../../../backend/src/services/position/positionAdviceService.ts) 这是估值与验证证据流，不代表评分服务直接批准动作 | 替换最近全局扫描的资格推断，按标的、策略版本、用途与时点核验 | R5 · eng-lead | 不匹配的锦标赛通过结果不能解除观察限制；缺估值明确降级 |
| advice>review | 适配 | strategy/engine、flow/review | [依据](../../../backend/src/services/review/dailyReviewService.ts) 复盘可由隔离刷新或缓存取得建议，建议不等于网格指令 | 报告展示证据年龄与降级原因，新增草案另过对账、风险及权限门 | R4 · volatility | 单标的刷新超时仅该项降级；有正向建议但无父成交不生成活动回补 |
| pilot>fivd | 保留 | model/valuation、model/fivd | [依据](../../../backend/src/services/dividend-low-vol/dividendLowVolFivdRAdapter.ts) 现状仅兼容 FIVD-R 候选证据格式，并无评分调用 | 维持字段、来源和允许动作边界，不引入同步评分依赖 | R5 · research-lead | 不用通用评分服务也能解析候选；返回动作不含直接加仓或减仓 |
| pilot>research | 待确认 | strategy/catalog、research/experiment | [依据](../../../docs/development/m3/RESEARCH.md) 原图标为目标接线，尚无获准研究执行或正式晋级证明 | 拟仅向隔离试点提供已授权候选证据，不自动发起试验或获取数据 | R5 · research-lead | 仅以合成证据核标的、版本、时点和用途，任一不符拒收且不创建经济试验 |
| rrg>research | 适配 | model/rrg、research/backtest | [依据](../../../backend/src/services/relative-rotation/industryEtfGuardedRrgBacktest.ts) 专题 ETF 研究依赖轮动指标及历史可得样本而非当前看板 | 拟冻结指标版本、基准、池和费用，结果只供隔离研究 | R5 · research-lead | 合成截面排除未来成员，缺池版本拒绝比较，研究结果不改账户分配 |
| research>archive | 适配 | research/backtest、research/archive | [依据](../../../docs/development/m3/RESEARCH.md) 运行完成与可复核封存是两个状态 | 按运行身份封存输入版本、参数、指标、限制和制品摘要；复算另建关联 ID | R5 · research-lead | 缺明细或摘要不一致不得发布清单；复算不覆盖原结果和失败记录 |
| archive>history | 保留 | research/archive、ux/web | [依据](../../../frontend/qqq-sealed-preview.mjs) 旧回测按运行 ID、股指固定结果按制品身份读取 | 保留历史深链及只读预览，网页区分可查看、可复算和缺件 | R5 · eng-lead | 断开行情仍可查原封存；缺件明确报错，读取不触发下载、回测或写库 |
| archive>release | 适配 | research/archive、research/promotion | [依据](../../../backend/src/platform/strategy-release/readiness.ts) 封存只证明结果身份，不证明适用性或获准发布 | 读取清单摘要、验收凭据、研究结论和限制，逐项审查资格 | R5 · research-lead | 篡改摘要拒收，缺资格期限标未证明，合法只读回执不得转成激活许可 |
| ledger>actual | 适配 | asset/fills、asset/performance | [依据](../../../backend/src/services/strategy/actualPerformanceReadModel.ts) 只有经核对的实仓事实可进入实际区间绩效 | 结合费用、净到账和外部现金流归因，研究与影子净值分离 | R3 · eng-lead | 未确认成交不计收益，重复凭据只算一次，缺期初或期末证据不伪造收益率 |
| routine>verification | 保留 | ops/auth、ops/verify | [依据](../../../docs/development/m3/RECOVERY.md) 研发依赖：业务不变量决定正反例，不是线上请求触发测试 | 将同户、确认时效、版本、资金守恒映射到隔离回归条件 | R3 · eng-lead | 合法变更恰一次，错户、过期和价量矛盾均拒绝且事实不变 |
| verification>publication | 适配 | ops/verify、ops/publish | [依据](../../../docs/development/m3/ROLLOUT.md) 研发依赖：隔离测试只能支持对应候选，不能授权安装 | 将前后像、差分、兼容及回退证据绑定到精确发布包 | R6 · eng-lead | 候选摘要变化使对应证据失效；旧版不能续办新事实则阻止切换 |
| incident>tasks | 退役 | ops/monitor、infra/tasks | [依据](../../../docs/FAMS_PLATFORM_COORDINATION_CHECKPOINT.md) 研发依赖：全局事故恢复模式已撤销，不能作为普通任务前提 | 去除全局拦截依赖，保留已识别对象及关联写域隔离和审计 | R2 · ops-lead | 模拟局部故障，受影响任务停派且旧队列不重放，无关任务和历史读取可用 |
| publication>api | 适配 | ops/publish、ops/auth | [依据](../../../docs/development/m3/ROLLOUT.md) 研发依赖：源码接线不能证明当前安装身份或权限配置 | 拟按发布清单核组合根、监听、账户作用域及旧 API 和 MCP 兼容性 | R6 · ops-recovery-codex | 目标不符不切换；隔离冒烟验证旧入口、越权拒绝及失败退版后原 ID 可读 |
