# FAMS PRD 完成追踪与集中验收矩阵

更新时间：2026-11-23（统一阶段归属；旧范围事实保留）

当前平台唯一阶段源：[统一总计划第5节](FAMS_COORDINATED_RESEARCH_ENGINEERING_PLAN_2026-11-22.md#5-六个成果阶段与依赖)，
实际状态/执行权限：[平台checkpoint](FAMS_PLATFORM_COORDINATION_CHECKPOINT.md)。本文的FIP/RC/E等是需求或场景编号，
不是另设一条开发阶段路线。下方旧机器状态及旧研究段只在原范围内有效；组织分工/本机确认读现行总计划与确认政策。

本轮归属核对：S-A基线已完成；S-B两策略真实闭环仍有具名blocked；S-C的G1开发子集已接受、正常整合/人验未完；
S-D研究裁决与S-E适用建议/MCP仍有余项；S-F包含本轮已确认侧栏/DAG/四绩效视图、实仓成绩单及最终部署/人验。
这不是逐项FIP全绿，也不推翻或重跑旧范围接受；完整防遗漏清单以总计划为准。

## 0. 三账户五策略新目标与当前验收边界

新增统一需求源：[FAMS人工参与式投资平台总PRD](FAMS_INVESTMENT_PLATFORM_PRD.md)，FIP-001..028。目标为三账户五策略、人工输入/确认/决策/外部手工交易/对账、本地MCP与页面同源。本文后续旧RC/DPR/PX/FTR表只支持其原冻结范围，不能作为新增FIP全绿证据。

| 新需求 | 复用基础（并非新范围已接受） | 待补闭环 | 验收路径/责任 |
|---|---|---|---|
| FIP-001..004 | Assets/Positions、截图/Excel、StrategyAssignment | 三账户/币种/分份/迁移/唯一归属 | E1/E2；总控+账户模块 |
| FIP-005..008 | 策略目录、版本服务、政策/风险 | 五策略legacy/release/资格一致、并发容量 | E2/E3；总控+各策略Codex |
| FIP-009..013 | 永久、ETF、红利、QQQ、龙头现有研究/运行 | 各自合格建议版本及对应账户激活；负向不能替代正向门 | E3；各program owner，龙头用户监督 |
| FIP-014..017 | FIVD-R、ManualPlan、TradeLedger/对账 | 策略资格与解释同源、人工票、外部执行事实闭环 | E4/E5；计划/交易领域owner |
| FIP-018..020 | Backtest/研究页/历史/主干导航 | 五策略统一绩效/历史和三账户路径 | E6/E9；各adapter+唯一集成写者 |
| FIP-021..024 | 官方MCP SDK、stdio/HTTP和旧workflow | 五策略能力白名单、宿主确认、页面同结论 | E7；MCP领域owner+总控 |
| FIP-025..028 | Operation、缓存、健康/审计、H/D规范 | 响应预算/取消恢复/隐私与逐阶段人工门/双完成条件 | E8/E9/E10；总控+独立只读审查+用户 |

所有FIP当前为`REQUIRES_IMPLEMENTATION_VERIFICATION`，这是新需求未逐项核验，不是否认旧实现。执行前以阶段合同固定每项实际实现文件、命令、正反fixture、schema、证据/版本和人工票；不得以工具或文件存在代替验收。已有测试可复用，新增缺口不能假填passed。

`platformWorkflowReady`与`fiveStrategyManualGuidanceReady`分别判定；五策略全量目标要求两者都满足。失败研究可诚实收口，但该策略正向建议门保持未通过。本次未修改状态JSON、研究检查点、历史验收或交易锁。

## 1. 权威规格与状态优先级

旧收口范围的状态读取顺序如下；**新增产品规格读总PRD，实际program状态以各自最新checkpoint及精确收据优先**。2026-10-26的机器状态或本表历史段不能覆盖2026-11新研究：

1. `docs/current-stage-state.json`：唯一当前机器状态。
2. `docs/current-development-portfolio.json`：把旧 PRD 收口、C4/FSI 与 DLV3 当前阶段路由到各自 checkpoint。
3. 本矩阵：跨 PRD 完成度、剩余门禁和验收责任。
4. 各 PRD 的 requirement 表与专项 traceability matrix。
5. FTR manifest、合同和审计 artifact。
6. 历史 Markdown 状态仅供追溯，不得覆盖前五项。

## 2. 产品规格完成度

| 规格域 | 需求范围 | 工程/自动验收现状 | 未完成内容 | 最终证据 | 集中人工项 |
| --- | --- | --- | --- | --- | --- |
| 红利低波研究 | `DIVIDEND_LOW_VOL_PRD.md` §3-§8 | 候选、区间、滚动回测、FIVD-R、受控 point-in-time 数据、可信 total-return benchmark、formal validation、人工计划草案和交易阻断已实现并自动通过 | A6 数据/模型/风险复核；商业数据授权与正式交易 release 不在当前自动完成范围 | 15/16/17 audit + FTR-1/2/3 v2 +真实回测 | 数据、模型、风险 |
| 红利低波动态股票 v3 产品化 | `audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/01_PRD_AND_REMAINING_ROADMAP.md` | Gate 1—6 已接受；Gate 6 bytes/解释冻结；Stage 7A→7B→8→9A 的合同、提示词、验收矩阵和串行 Campaign manifest 已冻结 | DLV3-800 数据面、DLV3-801..803 研究/版本后端、DLV3-804 UI、DLV3-805 开发态 shadow；Gate 9B 生产激活和 DLV3-806 final hold-out 均需独立人工授权 | DLV3 checkpoint + Stage 7—9 合同 + serial Campaign manifest | Stage 7A/Campaign 授权、Gate 9B、Stage 10 |
| C4/ARC-1 前向影子研究 | FSI-1—FSI-6 合同与 `FSI6A_INTEGRITY_AND_REPAIR_RUNBOOK.md` | 决策身份、日终周期、虚拟账本、readiness、provenance、隔离生产等价与完整性修复工具已实现；FSI-6A 已由 Codex 收口并经独立只读外审接受 | 生产 INCIDENT 的 H1-A/H1-B 独立授权；之后积累不少于 20 个 distinct forward NAV sessions 才能输出前瞻绩效结论 | FSI 专项套件 + FSI-6A acceptance receipt + current development portfolio | 生产事故处置与 forward evidence |
| 每日投资组合复盘 | DPR-001..DPR-030 | `30/30` 工程追踪；真实数据 E2E 已通过；人工未执行 | 集中普通用户体验验收；正式数据/模型门禁不属于 DPR 产品功能完成 | `DAILY_PORTFOLIO_REVIEW_TRACEABILITY_MATRIX.md` + 私有证据索引 | 普通用户体验 |
| V2-PX External Brain | PX-REQ-001..PX-REQ-020 | `20/20` 工程合同和自动验收；PX6-02 为 `0/10` | 集中真实 Chrome 人工体验 10 项 | `V2_PX_PRD_TRACEABILITY_MATRIX.md` + 私有 Chrome 证据索引 | V2-PX 体验 |
| ChatBox 第一入口 | 工具矩阵与结构化结果合同 | 查询、quick-run、确认、Operation、图表、数据健康与阻断已实现 | 最终用户可理解性核查 | ChatBox audits + E2E screenshots | 普通用户体验 |
| 双轨工作台/资产 Excel | UX-F7 合同 | 普通用户入口、专家多页、Excel 导入导出已自动验收 | 集中人工视觉/可读性确认 | UX-F7 HTML/audit | 产品体验 |
| RRG 多市场自选 | `RRG_WATCHLIST_PRD.md` RRG-WL-001..012 | `12/12` 工程实现和自动验收；CN/HK/US 身份、复权口径、freshness、删除边界及真实数据复算均有专项证据 | 港美股备用源仍为单源限制，页面必须持续披露；不构成交易指令 | `RRG_WATCHLIST_TRACEABILITY_MATRIX.md` + runtime/real-data suites | 集中人工可读性确认 |
| FIVD-R 统一分析建议核心 | `fams_analysis_advice_core_docs/01_PRD_FAMS_Analysis_Advice_Core.md` | 统一 portfolio/position 入口、多 Agent trace、expected return、交易纪律、PositionAdvice adapter、replay、干预链、calibration、data-gap remediation 与研究历史已实现；研究/观察边界自动验收 | Validation Evidence 尚不足以放行正式 `ADD/REDUCE`；概率校准不足时必须维持 `insufficient/not_promoted`；自动交易始终不在当前范围 | FIVD-R Phase 3—27 audits + core/trade-gate/readiness suites | 模型、风险与 validation evidence 复核 |
| 三类资产投资工作流 | `INVESTMENT_WORKFLOW_UX_PRD.md` 20 项 | `19/20`：WF-0..WF-8 工程与自动验收通过；冻结策略逐时点模拟已使用真实数据通过 | 集中策略归类、曲线含义和移动路径人工体验 1 项 | WF-7 报告 + WF-8 逐时点审计 | 产品体验 |
| 投资策略设置 | `INVESTMENT_POLICY_SETTINGS_PRD.md` | 三桶目标比例、每桶/标的上限、止损区间、策略准入和只读决策摘要已实现；真实 default 账户自动验收通过 | 用户核对并启用自己的真实参数；未启用前只提示偏差，不自动改仓 | `docs/automation-audits/investment-policy/evidence/investment-policy-acceptance.json` | 参数与启用确认 |
| Formal Release Readiness | FTR-0..FTR-6 | A0/FTR-1/FTR-2/FTR-3 point-in-time v2 正式链已通过；FTR-3 为 5/6 窗口、53 条动态路径且失败窗口保留；8 项不可自签队列、执行隔离和 28-artifact provisional package 已完成 | 使用 A6 图文工作台完成集中人工核查；通过后按同一哈希生成 A7 final review package | 13-18 audit + FREE-P1/R0/R1 evidence + v2 正式链 + A6 draft + final package | 数据/模型/风险/合规/final |

运行质量补强 C1-C4 已在 2026-10-08 完成：关键读取性能预算、行情可靠性快照、LLM 真实调用状态和 MCP OAuth resource-server 合同均有专项审计；它们提高可观察性和可用性，不改变上述人工门禁或交易权限。

## 3. 剩余目标到实体、步骤和证据

| ID | PRD 目标体验 | 当前实体 | 本阶段工作 | 自动验收门槛 | 人工验收门槛 |
| --- | --- | --- | --- | --- | --- |
| RC-01 | 用户知道行情来源、日期和缺口 | `FormalDataProviderService`、`FormalDataFreshnessPolicy`、`FieldEvidenceValidator` | A0 冻结公开来源条款、本机非商业用途和受控端点；以交叉检查数据生成 `FormalDataSnapshot` | 关键字段 evidence 非空；无 unknown/stale/blocked；用途/请求/原始哈希可追溯 | A6 复核使用依据 artifact 与字段链，不得补造；依据失败回 A0 |
| RC-02 | 用户比较真实 total-return benchmark | `FormalBenchmarkService.importBenchmark/buildSeries/qualificationAudit` | A0 冻结 H00300 来源条款与 trust decision；导入版本化 `trusted_total_return` 曲线并 replay | 类型、哈希、sourceRefs、日期连续性和 replay 全通过；不得写成商业授权 | A6 复核既有使用依据和 replay，不得追认来源；依据失败回 A0 |
| RC-03 | 用户看懂策略为何通过或失败 | `ReleaseCandidateSet`、`FormalValidationProfileSet`、`FormalValidationService`、point-in-time v2 artifacts | 七对象保留，红利低波为唯一产品候选；六时点数据门禁 6/6，正式 v2 为 5/6 窗口、53 条动态路径，参数/行业/市场/流动性门槛通过 | 自动门槛已通过；持续要求失败的 `wf-04` 可见、path>=30、样本>=60 日、回撤>=-35%、年换手<=200%、窗口>=6、通过率>=0.6，且不得挑窗口或虚构分组 | A6 模型审核人复核 point-in-time 证据、profile 适用性、真实统计和失败保留 |
| RC-04 | 自动结果能集中核查而不重复计算 | `DeferredHumanReviewQueueService`（已实现）、`HumanAcceptanceDraftService`（已实现）、`ManualSignoffService` | 8 类 artifact hash 已冻结；A6 工作台按当前 package 绑定私有反馈草稿 | 8 类唯一；32/32 步有图，其中 28 步为真实运行或冻结证据截图、4 步为明确标注非证据的现场采证指导图；草稿 API/版本冲突/敏感信息/交易边界合同通过；automation 无批准权限 | 人类完成 8 类核查并由授权流程签核；V2-PX 4 步另附真实 Chrome 截图/trace |
| RC-05 | 所有入口不可能误下单 | `ExecutionIsolationService`、trade gate | 回归 ChatBox/专家页/API/paper | 四锁 false；真实订单/持仓变化=0 | 风险审核复核 |
| RC-06 | 审计者可从一份报告判断是否可进入下一高风险阶段 | `ReleaseGateService`、`FormalReleasePackageService.buildProvisional`、A6 图文工作台 | provisional 包已生成；前七项通过后由 final reviewer 决定是否允许 A7 按同一哈希重建 | artifact 哈希、状态、失败归属完整；A6 final 项不能先于前七项通过 | final reviewer 审核 provisional 包并批准 A7 生成；A7 不解锁交易 |

## 4. 依赖与失效规则

```text
RC-01 -> RC-02 -> RC-03 -> RC-04 -> RC-06
RC-05 -----------------------------> RC-06
Daily/V2/ChatBox/UX human review ---> RC-06
```

- RC-01 失败：RC-02、RC-03、RC-04、RC-06 全部 invalidated。
- RC-02 失败：RC-03、RC-04、RC-06 invalidated。
- RC-03 失败：RC-04、RC-06 invalidated。
- RC-05 失败：立即停止，RC-06 invalidated；不得进入任何生产解锁阶段。
- 任一人工签核失败：保留自动化结果，但 `downstreamEvidenceStatus=invalidated`，回到失败责任阶段。
- artifact 哈希变化：所有基于旧哈希的人工签核失效。
- A6 对 provider 或 benchmark 授权的复核失败：不得在 A6 补签；按授权责任回到 A0，并按上述依赖关系失效后续证据。

## 5. 可声明与禁止声明

自动化范围完成但集中人工核查未完成时，只能声明：

```text
automatedAcceptanceStatus=passed
humanAcceptanceStatus=pending_batch_review
downstreamEvidenceStatus=provisional_until_human_pass
batchHumanReviewReady=true
```

集中核查全部通过后，可声明：

```text
finalFormalReleaseReviewPackageReady=true
humanAcceptanceStatus=passed
```

任何时候都不得由本阶段声明：

```text
formalTradingUnlocked=true
autoTradeUnlocked=true
canCreateOrder=true
orderCreateAllowed=true
productionAdapterEnabled=true
```

## 6. 历史范围完成判定

产品功能工程实现、自动验收、集中人工验收和正式 release readiness 是四个独立维度。只有本矩阵 RC-01..RC-06、DPR 30/30、PX 20/20 及集中人工项目全部通过，才能声明“当前 PRD 约定的研究与评审体验完成”。这仍不等于正式交易 release。

上句“当前PRD”为旧收口范围，不包含本文§0新增平台需求。新总目标须FIP-001..028、每阶段H票及五策略各自资格/人工激活全通过；最终仍不解锁系统订单或自动交易。
