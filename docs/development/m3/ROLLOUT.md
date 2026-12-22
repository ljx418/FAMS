# M3-R1 第三稿：实施与验收计划

> 2026-12-17 · **第三稿已获批，[R2](R2.md) 后推进至 [R3 隔离验收](R3.md)，[R4 隔离验收](R4.md) 已通过，[R5](R5.md) 隔离验收通过，[R6a](R6.md) 集成中，未授权生产切换。** M1、M2 已完成；[检查点](../../FAMS_PLATFORM_COORDINATION_CHECKPOINT.md) 11:06:51 CST 所载第二稿仅作输入。[R0](BASELINE.md) 的 24 项专项含两项缺陷复现，旧套件原有 8 项未过，R4 已修复并复验 19/19。以[工程审计](AUDIT.md)、[独立复审](PRD_REVIEW.md)和[现状映射](../architecture/CURRENT_SOURCE_MAP.md)定差距，不以目标图推断已实现。

## 工程量与出门条件

保留模块化单体。先隔离故障，再统一事实，之后接入 Agent，最后换计算内核：否则很难区分任务重放、事实漂移和策略差异。R2–R5 只在隔离环境逐包包住旧入口，按用例、渠道、实现版本路由，默认旧版，任务开始即固定版；原安装继续服务。下表条件与各包断言均需满足，缺证只挡依赖包。出门由主责交件、领域负责人复核、L0 按原门槛裁决。

| 阶段 | 净人日 | 出门所需的最小证据 |
|---|---:|---|
| M3-R2 | 5–8 | 基线清单、能力就绪矩阵、故障隔离和无重放记录 |
| M3-R3 | 10–15 | 跨户拒绝、历史零写、两条价量反例转拒绝，确认只生效一次 |
| M3-R4 | 12–18 | 旧套件逐项闭合，双路与第三流程跨端同 ID 等价 |
| M3-R5 | 14–22 | 候选注册、版本读器、模型双用途和退役演练均可撤回 |
| M3-R6 | 6–10 | 三轮双场景计时、获准切换回执和完整业务周期复核 |
| M4 | 5–9.75 | 本期五支各有可审裁决、贡献说明与用途限制；仅计首件及证据审查 |
| M5 | 34–52（原预算） | 原 FIP 索引逐条判定，E1–E10 实走和人验；失败或未验不算通过 |

按 8 小时/人日，**立项时 R2–R6 合计 47–73，连同 M5 为 81–125，计入 M4 已估部分共 86–134.75 人日**。这不是当前剩余量；R2–R5 已隔离验收，[R6 余量与选项](R6.md#e48-replan)按未交结果重估。含工程实现、隔离回归、复核、演练、交件；不含审批及到件等待、生产窗口等待、未知修复、采购、迁库、经济试验或前向观察。并行不减总劳动量。

## 派包约定

- 按[总计划](../../FAMS_COORDINATED_RESEARCH_ENGINEERING_PLAN_2026-11-22.md)执行。R2 对应 M3.1、M3.2，R3 至 R6 分别对应 M3.3 至 M3.6；不是新增审查轮次。每段先交最小纵切，再做受影响回归。M4 独立并行，M3 不等待研究成功；M5 仅在 M3 通过、M4 五支及贡献和晋级回退结论齐备、经原阶段门确认后排期。明确不晋级也是结论，有逐项证据并经裁决的“不足”可结项，单纯等件不算完成。
- 表中主责是交付责任，不是在线会话或派工许可。当前 R6 依据[执行分工](../EXECUTION_ROUTING.md)由 Codex 负责总控和独立验收，MiniMax Code M4 单窗交付隔离工程包。平台工程负责启动、注册、共享应用服务与公共契约；跨包同文件串行交还。生产共享服务写权仍仅归获准的生产维护执行人。L0 处理冲突及阶段验收，不另设签字人。
- 路径相对 `backend/src/`，A/ = `platform/account-context/`，I/ = `services/investment-workflow/`，R/ = `services/review/`，F/ = `frontend/src/`（仓库根起算）。表中箭头为施工顺序，非当前调用证明。所有文件是落点，不是本次写入范围。
- 每包交同一份可追溯记录：基线提交及脏差异、改动路径和哈希、输入与时钟标识、命令/环境、通过失败跳过数、旧新差分、回退前后同 ID 读回、负责人和未验项。附表中专项证据，公开仅留脱敏摘要。沿用原 A1–A7 适用门槛及阶段人验，不按每包重复申请。
- 验证从 [RECOVERY 的隔离方法](RECOVERY.md#复现)起步，按包冻结挂载白名单；断外网、排除宿主配置和数据库，显式临时库并校验真实路径。旧新各用独立同源合成夹具，固定时钟，禁双写。变更文件及调用方做严格类型检查；大验证先记资源峰值并串行。隔离失败即停，不回落默认库。文中测试都是计划，非本轮结果。

## R2 生命周期与任务隔离

用户结果：单个坏任务不阻断无关入口；取消、失败、恢复和历史查询可区分，不必靠重复提交探测结果。

| 包 / 主责 / 人日 | 目标组件与当前缺口 | 依赖与施工 | 验证和专项交付 | 失败回滚 |
|---|---|---|---|---|
| R2a 生命周期 / 平台工程 / 2–3 | `ops:monitor` `infra:transaction` `ops:verify`｜监听前串行恢复，可选初始化失败影响未分级 | 用户集中审核通过且授权 R2、M2 加 M1-R 增量、R0/R1 合同 → `index.ts` 分流 → `normalServer.ts` 明确启动、停止次序 → `db/sqliteWriterShutdown.ts`、`db/sqliteWriterRelease.ts` 收束资源 | 假锁和隔离子进程注入初始化、关闭、断连失败及重复停止；断言暂停不进普通分支，未获锁不启动。交启动事件序列、持有者和退出码 | 撤新编排，回原入口；锁或子进程归属不明保留现场，不强解锁 |
| R2b 任务 / 任务负责人 / 3–5 | `infra:tasks` `infra:cache` `flow:runner`｜三类恢复条件不同，取消与认领间存在窗口 | R2a → `services/operation/operationService.ts` 先冻结类型/租约/过期表 → `R/dailyReviewService.ts`、`services/mcp/portfolioWorkflowFacade.ts` 分设恢复器 → `routes/operation.ts`、`workflow/router.ts` 统一状态与取消读回 | 时钟越界、双认领、迟到心跳、扫描后取消、坏关联、重启；一旧任务冻结时另一合成任务可完成，旧 ID 可读且副作用不增。交各类型状态转移、认领次数、缓存命中及无重放记录 | 关闭新派发，保留原键和未决记录；确认无新持有者后退回旧读取路径，未知效果不重试 |

**R2 验证顺序。** 以 R0 的安装清单而非 HEAD 固定 N 版依赖、配置、生成物及恢复指令；先量化启动、查询、导入、复盘、建议、历史、研究、治理及 MCP 的可用性与冷热延迟，再在 `services/runtime/runtimeHealthService.ts` 区分历史可读、账户可信、各渠道分析、可写和研究就绪。注入研究失联、行情超时、坏任务；核另一渠道不受影响。身份、库版或写锁未知则关写；旧任务效果不明隔离对象及共享预算关联域。缓存按主体、渠道、输入和版本隔离，过期不能证明新鲜。

## R3 数据访问与账户事实

[验收、复现与剩余风险](R3.md)。下表为原始范围和估算，不代表未完成工作量。

用户结果：本机默认进入固定渠道，不加登录或选户；同标的、同命令键不能跨户误用，读取不会暗中变更账户事实。

| 包 / 主责 / 人日 | 目标组件与当前缺口 | 依赖与施工 | 验证和专项交付 | 失败回滚 |
|---|---|---|---|---|
| R3a 身份 / 平台工程 / 2–3 | `ops:auth` `asset:account`｜旧任务按 ID 调用未传主体，渠道标记不能证明归属 | R2b → `I/platformWorkflowComposition.ts` 固定主体映射 → `A/entryGuard.ts`、`A/accountObservations.ts` 校验范围 → `routes/operation.ts`、`routes/dailyReview.ts` 将归属传至查询及变更谓词 | 伪造请求用户、跨户 ID、只读写入、过期会话和正常本机路径；交 REST/MCP/内部任务权限矩阵及拒绝零业务写证明 | 撤新映射，拒绝未能证明归属的动作；不退回任意请求用户 |
| R3b 数据边界 / DAL 负责人 / 4–6 | `infra:dal` `infra:transaction` `infra:cache`｜查询可写敞口，预算读取绕出仓储 | R3a → `A/repository.ts` 承接同事务预算读取 → `I/twoStrategyApplicationService.ts` 注入读取接口 → `services/allocation/allocationPolicyService.ts` 分离计算与派生写 → `services/position/positionService.ts`、`services/investment-policy/investmentPolicyService.ts` 指明用途 | 两账户同标的、同键异载荷、并发版本、缺表挂载、提交前后 ACK 丢失；以 `backend/tests/m3r0-recovery.test.ts` 为基准，交查询写集合、审计计数、CAS 及旧记录可读证明 | 按调用方逆序切回原仓储；保留合法命令与派生记录，禁止改库抵消差异 |
| R3c 事实 / 账户负责人 / 4–6 | `asset:holdings` `asset:cash` `asset:fills` `model:quality`｜两项错误输入仍被接受，来源成交与父腿关联不全 | R3b → `I/accountScopeResolver.ts` 解释旧标记 → `services/capture/screenshotCaptureService.ts` 预览、确认 → `A/currentAdviceConsumer.ts` 绑定快照 → `services/allocation/portfolioExecutionFactService.ts` 与 `services/allocation/portfolioExecutionState.ts` 共用单位净值、份额、舍入和净额校验 | 重传、冲突渠道、空行、缺时点、现金与在途分离、只改一行、[POS](POS.md) 策略第 3 与计划第 5 项改为拒绝，合法舍入及实际到账通过；交预览差异、确认摘要及同快照读回 | 停新导入，保留未决预览与已确认历史；禁止自动再确认 |

**R3 验证顺序。** 以事务计数证明旧建议、失败任务和历史计划读取零写、零刷新，派生快照仅由显式用例写。按渠道、来源行、外部成交和父腿核去重及剩余量；已进快照者仅记流水，不猜配对。实际可用额与在途分列，无可靠现金流调整净值和高水位时风险仍冻结。

## R4 工作流及 Agent 接入

用户结果：仓位和波动各自能从事实走到可解释的有效草案或明确拒绝；计划意图、外部事实和到账分开。保持现有冻结。

| 包 / 主责 / 人日 | 目标组件与当前缺口 | 依赖与施工 | 验证和专项交付 | 失败回滚 |
|---|---|---|---|---|
| R4a 决策基准 / 平台工程 / 2–3 | `flow:runner` `flow:draft` `ops:verify`｜旧夹具缺资格、日历或成员，部分负例先命中身份约束 | R3c → 对照 `backend/scripts/platform/verify-two-strategy-decisions.ts` 与 `I/twoStrategyApplicationService.ts`，先定位夹具、合同或实现差异，再修正对应层 | [原套件](RECOVERY.md) 11/19，逐条交 8 个失败的最小复现、首个分歧字段、修复依据和复验；保留 3 项专项。无未解释失败且原断言或经确认的等价断言通过才放行 | 保留原红例，撤有争议修订；不得把 blocked 当 succeeded 或删除断言 |
| R4b 仓位 / 仓位负责人 / 3–4 | `flow:position` `model:exposure` `asset:cash`｜旧一键绑定未证，冻结分析不能证明可执行方案 | R4a → 复用 R3c 事实校验 → `services/allocation/portfolioDecisionKernel.ts` 分桶 → `A/ppStageEvidence.ts` → `R/alipayOneClickReviewService.ts` 复盘读回 | 复验 R3c 两条拒绝断言与入口读回；测穿透缺失、分批占用、净到账后重算、阶段与逐腿到期、重试时证据漂移。交逐腿来源和原 ID 状态差分 | 退原适配；不可信估值继续阻断，未到账不释放，旧计划不续期 |
| R4c 波动 / 波动负责人 / 3–5 | `flow:volatility` `flow:draft` `strategy:risk`｜跨批预约、锚点切换和多个子单累计未证 | R4a，可与 R4b 并行 → `services/strategy/gridStrategyService.ts` → `R/volatilityDraftSafetyService.ts` → `R/volatilityWorkflowService.ts` | 扩展 [VOL](VOL.md) 的部分成交重复、跨批撤改、子单累计、交易日转换、跨标的含费预算、重锚及过期；交父子对应、核心仓守恒和草案/报告一致性表 | 撤新草案接线，冻结有冲突批次；不改外部委托或补造成交 |
| R4d 注册与联验 / 平台工程 / 4–6 | `flow:registry` `flow:review` `ux:skill` `ux:cli` `ux:mcp` `ux:web`｜部分模板只记完成，非零条件草案未贯通各端 | R4b、R4c → `routes/dailyReview.ts`、`R/dailyReviewWorkflowService.ts`、`services/mcp/portfolioWorkflowFacade.ts` 对齐输出 | 同一合成事实经两入口核对任务、复盘、草案、限制和有效期；一支失败另一支可读。交配对证据和隔离故障录像或日志 | 单支撤接线，公共合同不兼容则两支退回原读器，保留失败任务 |

**R4 贯通。** 仓位将 S1 与现金/金/债/股终局 10/30/30/30 分列，严格偏离超过 3 个百分点仅触发复核；净到账、共同交易日和冷静期满足后重算，申购金额与赎回份额分开。波动按历史成交、有效锚和待决重锚逐批核父子互斥、可卖量与预算。合成正例必须核对非零条件方案与执行权限，不能通过解除冻结造正例。

R4a 后先固化 WorkflowSpec（流程 ID、版、能力、输入输出、处理器、恢复规则），R4d 再经 `workflow/router.ts` 注册只读“历史复盘差异”。`mcp/portfolioStdio.ts`、`mcp/portfolioHttp.ts`、`F/pages/DailyReviews.tsx` 以及仓库根 `skills/fams-daily-portfolio-review/SKILL.md` 共用结果；候选 `backend/scripts/workflow-client.ts` 只调同一用例，不把令牌 CLI 当业务入口。真实隔离客户端核两封存 ID、跨户拒绝、缺执行器不得成功、掉线重连和零写；撤登记停新请求，保留旧任务版本与链接。

## R5 策略、研究及模型内核

用户结果：同一版本与输入能解释策略归属、限制与拒绝原因；新模型不能静默改变旧草案。

| 包 / 主责 / 人日 | 目标组件与当前缺口 | 依赖与施工 | 验证和专项交付 | 失败回滚 |
|---|---|---|---|---|
| R5a 规则与目录 / 策略工程负责人 / 4–6 | `strategy:catalog` `strategy:policy` `strategy:engine` `strategy:risk`｜四处归一与多份名单可能漂移 | R4d → 从 `I/accountScopeResolver.ts` 提取纯归一规则 → `I/assetStrategyAssignmentService.ts`、`I/investmentWorkflowService.ts`、`I/rotationVolatilityStrategyService.ts` 逐个转接 → `I/strategyAssignmentResolver.ts` 核归属 | 四调用方旧新差分，覆盖前导零、多市场、同码跨篮子、歧义和旧 C4；交兼容导出清单及分配不变证明 | 逐调用方退回旧导出，不重写持仓键或旧策略映射 |
| R5b 资格接口 / 平台工程，研究负责人核用途 / 3–5 | `research:promotion` `strategy:policy` `ops:auth`｜研究合格、发布、账户激活未逐层证明 | R5a、[研究接口](RESEARCH.md) → `platform/strategy-release/validate.ts`、`platform/strategy-release/reader.ts` 核身份 → `A/volatilityAdapter.ts` 核用途隔离（不导入研究参数） → `services/position/positionAdviceService.ts` 输出参与状态 | 产品五支与波动分别以冻结合同和合成反例测错版、错用途、未来可得、截尾、到期、缺资格；交输入摘要、版本、限制及账户零变更差分。无真实授权包标未验，不重算 | 撤新消费者，未知资格降为观察或阻断，不借历史版本补位 |
| R5c 实验与封存 / 研究接口工程负责人 / 4–6 | `research:experiment` `research:backtest` `research:archive`｜删除链可影响历史，能看不等于可复算 | R5a 后与 R5b 并行 → `services/portfolio-backtest/portfolioStrategyRegistry.ts` 绑定 ExperimentSpec 和 ResultSpec → `routes/portfolioBacktest.ts` 独立只读投影 → `F/pages/ResearchHistoryWorkspace.tsx` 选择读器 | 对照 `backend/prisma/schema.prisma` 的级联删除链，用合成封存件验证新增带单位指标与图表、未知版本降级、缺值非零填充、坏摘要拒读。交退役前后 ID/摘要、零重算和依赖清单 | 停候选登记，保留旧读器和证据，策略只标退役不级联删 |
| R5d 模型与来源 / 模型工程负责人 / 3–5 | `model:market` `model:exposure` `model:valuation` `model:index` `model:fivd` `model:rrg` `model:quality`｜最新审计不证明适用版本，展示不证明决策消费 | R5b、R5c → `services/analysis/analysisService.ts` 限定证据 → `services/allocation/fundExposureSnapshotService.ts`、`services/valuation/valueAssessmentService.ts`、`routes/relativeRotation.ts` 及 `services/dividend-low-vol/dividendLowVolFivdRAdapter.ts` 接版本化 ModelSpec、DataSourceSpec | 固定点时输入，在隔离回测消费者与生产解释适配器中注入同一合成模型，交来源、观测/可得/决策时间、模型版本、单位、用途及对照；前视、错标的或缺源拒绝，不跑经济回测 | 撤新模型和来源注册，旧解释标明未参与；不改活动参数 |

**R5 合同边界。** R5a 用 StrategySpec 统一策略键、规则版、允许用途、成本与执行器，新增仅研究合成候选，验证同版政策冲突拒绝、核心与波动共用预算，不得通过生产入口运行。R5b 按“研究裁决 → 指定用途发布 → 账户另行激活”分别核三份版本引用，缺一不得放行。R5c 只在输入、规则、环境及许可完整时标可复算；未实测不得标已复算。R5d 分别核行情、穿透、估值、股指、FIVD-R、RRG 的质量和消费点，解释与决策输出分列。

## R6 生产切换与稳定验收

用户结果：同一入口可继续查原记录；单包撤回不重复启动任务、不丢确认历史。演练通过不等于已上线。

| 包 / 主责 / 人日 | 目标组件与当前缺口 | 依赖与施工 | 验证和专项交付 | 失败回滚 |
|---|---|---|---|---|
| R6a 候选演练 / 平台工程 / 4–6 | `ops:verify` `ops:publish` `infra:transaction`｜旧读新版不等于安全续写，未有三轮计时 | R2–R5 验收证据齐 → 冻结 `index.ts`、`normalServer.ts`、`A/normalRegistration.ts`、`I/platformWorkflowComposition.ts` 及传递依赖前后像 → 隔离环境按生命周期、账户、工作流、策略顺序逐包换线 | N、C 分别读旧记录，C 生成合成记录后由 R 读回并安全续办，再回 C；模拟切换中断、无权账户、旧任务冻结及新任务完成。交兼容矩阵、依赖哈希、逐步回退耗时；R 不可安全接续则禁止切换 | 逆序撤候选，保留旧入口与证据。默认无 DDL；若需数据迁移，单列恢复方案后再评审 |
| R6b 切换裁决 / 生产维护执行人，L0 验收 / 2–4 | `ops:publish` `ops:monitor` `infra:tasks`｜健康不证明双路、历史与下次启动可用 | R6a、双域释放、适用人验及精确发布范围满足后，按候选清单核对上述入口、目标身份、占用、静默和恢复物，再串行执行获准范围；未获准只交待切换包 | 以同版静态自检、健康、限定同 ID 读回和无重复派发验收；交前后版本、实际影响、失败日志、已切/未切清单。无生产回执不称发布 | 身份或占用不明则不切。已切异常先停新派发，由唯一维护人恢复自有代码配置并复核原服务；数据效果未知隔离上报，不自动还库或重放 |

**R6a 复工顺序（不加阶段，不改验收）。** 按[12 月 21 日复审](R6.md#r6-reset-20261221)，先核交付源能否脱离私有工作目录重建，并行核两路正常入口、研究历史 074 的最小反例。相同失败没有新假设或输入变化不重跑。只要失败涉及同一接线，先对照源码、构建产物和已装入口；同一缺陷只记一次。局部修复只验最小受影响路径，成功后才对最终同一清单完整验收。按工作流记录结果 ID 和独立读回；保护性拒绝、模块回放、真实业务通过分开记录。保留失败原件，不以历史版本补足轮次。

**R6 计时与止损。** 按[连续性审查](PRD_REVIEW.md)每个最终候选正常与失败各连续三轮，暂停接单至双路恢复计时，含排空、判错及回退。测启动失败、提交后丢回执、回退中断、研究失联、旧 UI 对新 API。按已批准的[兼容回退基线](r6/rollback/README.md)，原 N 不改，C 写后只能用 R 证明安全续办再回 C，重复提交无新增效果。保留原 N 失败证据，不能用 N 直接接续 C 新写。旧端忽略关键约束、不可逆 DDL 或无验证退路均禁止切换。

- 正常目标 ≤120 秒，失败含回退 ≤300 秒；最迟放弃秒数取 min(120, 300 − 实测最慢回退 − 30)。非正、超窗或测量缺失不切。单写者排空及冷启动耗时尚未实测，目标并非零停机保证。
- 同机同样本冷热分测，关键入口各至少 30 次热读，P95 ≤ N 的 1.2 倍并满足原预算；热导航主内容 P95 ≤1 秒，冷导航 3 秒内出现页面与真实准备态。现役可用功能新增失败、重复业务写、事实及研究成果丢失均须为零。
- R6b 预检后排空，未静默撤切换，不抢锁；原写者退出才启唯一新写者。核旧链接、同 ID、双路再恢复派发。留 N 包一完整业务周期，核首轮获准双路、下一次正常启动及历史读回后再评估退役。无法安全续写只留已证安全读取，上报最后成功键。

<a id="r6-human"></a>

### R6 人工验收单（未到执行时点）

**当前不用用户操作。** 由总控在隔离技术验收通过后提供同一候选的只读证据索引、确切版本、隔离地址、已准备的合成场景和回退实录。没有地址或版本不一致则标未验，不能拿现役页面代验。用户只复核结果，不操作锁、数据库、服务停启或交易。以下步骤沿用既有验收，不增设逐项审批。

| 顺序 | 用户复核动作 | 应看到的结果 |
|---|---|---|
| 1. 认版本 | 打开随包入口，对照候选摘要、前端资源和报告日期，选择隔离复盘页。 | 与技术报告同版；原生产 N 独立保留，无需选户或重新导入账户。 |
| 2. 支付宝 | 分别打开准备好的成功、风险冻结和业务前置不足样例；从历史进入同一复盘。 | 当前阶段、长期目标、来源与限制分开；冻结说明零操作原因，无伪造草案。前置拒绝不产生新 ID，更不能显示为完成。 |
| 3. 同花顺 | 检查仅生成复盘和草案的确认范围；核对锚价、核心/波动份额、父腿、预算及历史成交。 | 有条件草案可追溯；缺父成交或可卖量不足有明确原因。历史与详情同一 ID，草案不等于委托。 |
| 4. 刷新续办 | 用预置丢回执样例刷新，按原键查询。对照错场次、错详情、重复点击和旧标签页恢复样例。 | 正确命中只跳一次，不重发。错配或未知保留原键，不显示成功；列表加载失败不抹掉已接受结果。 |
| 5. 回退与发布 | 查三轮正常、三轮失败的分轮计时、冷热 P95 和 C → R → C 同一记录；查看旧历史、受限功能和逐项差异。 | 详情、流程、页眉与原操作一致，重放无新增，异约束明确拒绝。按上列时限核对退出余量、备份身份与回退责任人。 |

记录：候选摘要、场景号、预期/实见、证据链接、通过/失败/未验和限制。任一关键失败或未验退回对应项，保留 N。**体验验收不是生产批准**：只有明确批准该摘要和范围才允许切换。随后由唯一维护执行人提供正常启动、双路新 ID 与独立读回、历史读回、无重复效果、下一次启动和完整业务周期记录；现场报告另列，不用合成结果补签。

## M4 五策略研究

与 M3 共享 M2 基线，不依赖 R6。本轮仅设计；以下是[研究负责人原估算](RESEARCH.md)的分项预算，**不是取数或试验授权**。沿用原席位，身份见研究文档。先由各支交目标、实证、差距、选项、许可及成本，研究负责人汇总供用户逐支审阅，再冻结获准范围。首收永久与 ETF 原输入，波动同步核接口，其余到件即独立接续。每行缺件时停该支推断，交缺件清单，不用替代样本。

| 原队列 / 责任 / 人时 | 组件和首件缺口 | 到件后核对顺序、交件与停止条件 |
|---|---|---|
| M4.1 永久组合 / 永久负责人，仓位核来源 / 2–4 | `flow:position` `asset:cash` `model:exposure`；缺同户政策、结算与估值可引用链，净值及高水位不足 | 仅复核过渡版本 → 分片费用与实际净到账守恒 → 再平衡条件；交适用与冻结表。缺证停相关腿，不跑经典组合 |
| 波动（无旧编号）/ 研究负责人，波动负责人核接口 / 4–6 | `flow:volatility` `research:experiment`；V5 历史 5/8，缺版本、样本曝光与用途证明 | 核版本差异、八门及前向缺口，区分持仓回放与候选验证；交逐门表，未过不晋级，不调旧窗 |
| M4.3 行业 ETF / ETF 负责人 / 4–8 | `model:rrg` `research:archive`；缺原清单、规则、有序池、源行和许可 | 原件对 specificationHash、snapshotHash → 核已曝光范围、成本及收益门；交双摘要差异表。不符仅可查历史 |
| M4.4 十五五龙头 / 龙头负责人 / 8–16 | `model:quality` `research:experiment`；缺医药点时母集、双键桥和独立基准 | 仅首件核成员进出、财报可得日、分母与许可，交分层排除表；未过不扩行业，不继承 C4 |
| M4.5 QQQ / QQQ 负责人 / 4–8 | `model:index` `model:market`；缺纽约 10:00 ETF 与在岸汇率同刻序列和留存权 | 查连续 61 共同月末、60 区间、事件、换汇费用及未曝光交集；交对齐表，缺项不以旧回放作配置结论 |
| M4.6 贡献 / 研究负责人 / 8–16 | `strategy:risk` `model:fivd` `asset:performance`；展示不能证明参与 | 每支到件后核调用点、版本、池、时窗、费用、币种及穿透；交模型/策略/汇率归因可比表，未参与不填零，不做数值试验 |
| M4.7 裁决 / 各支交件，研究负责人复核 / 10–20 | `research:promotion` `research:archive`；缺本期同口径用途裁决 | 每支 2–4 小时核摘要、失败原件、曝光账、五维资格及允许用途，出支持/负面/不足结论。身份不符撤候选引用，回读仍获准版本或仅观察 |

首件 22–42 小时，加贡献与五份裁决为 **40–78 小时**。假设一次齐件、仅现有许可材料、研究库零新增。未覆盖研究执行总成本：需按支另报数据许可报价、计算与前向周期、跨卷常驻及临时峰值、恢复成本；新增前须满足首批冷迁验收和容量约束，不将迁盘当扩容。原 **M4.2 红利低波** 由原红利负责人保留，独立授权及同版首件到达才核分母和修订链；预检 2–4、验证准备 8–16 人时另计，不转给波动。产品五支仍含红利而非波动；M5 必须独立核红利资格，不能用本期五份结论代签。

## M5 工程平台产品化

仅在前述双门满足后实施。下列为[PRD 第 5、9 节](../../FAMS_INVESTMENT_PLATFORM_PRD.md)的产品闭环，不把 M3 内部接口算成页面验收。三账户目标使用获准范围；未授权账户仅用隔离夹具，不能据此声称真实接通。

**按差额交付，不按模块重建。** 七包是验收覆盖范围；人日为原整包预算，不是净剩余工时。按 FIP 条目对照同版实物和既有证据：已覆盖且依赖未变的直接复用，证据不足的只补受影响路径的验证，只有确认缺失或回归的行为才立开发项。分别计入集成、缺陷修复和验收，避免与 M3 接口、M4 研究重复计费。

<a id="rrg-scope"></a>

以 RRG 为例：复用 `F/pages/RelativeRotation.tsx`、`routes/relativeRotation.ts` 和 `services/relative-rotation/` 下的计算与行业 ETF 回测，以及[多市场自选验收记录](../../RRG_WATCHLIST_TRACEABILITY_MATRIX.md)。M3 保持合同、历史读取及兼容；M4 逐策略判断适用范围；M5.4 只查用户能否从结果回溯信号、数据时点和实际用途。未引用的模型显示“未参与”，不为展示而接入决策，不复做算法或重跑经济试验。

[原版与 C60 对照](R6.md#rrg-reuse)：轮动公式核心与行业 ETF 回测保留。行情来源和完整交易日校验有变，只复核受影响的输入与展示。时间轴无参与证据时返回“未参与”；先查现有结果页能否说明原因，能说明则本项新增开发为零，不能说明才补相应字段或展示。

验收时分开核对轮动图、持仓波动回测和行业 ETF 专题，三者不互相代验。对 C60 已查明的“无 RRG”对照，保留原标签、结果和版本，注明仅关闭入选约束，排序与退出仍可参与；两项同参不算独立对照。真正移除全部 RRG 影响的试验属于另行审议的研究问题，不是 M5 重做事项或上线前置。

| 包 / 主责 / 人日 | 目标组件与当前缺口 | 前置 → 文件与拆分顺序 | 用户结果、测试与交付 | 失败回滚 |
|---|---|---|---|---|
| M5.1 账户 / 账户负责人 / 4–6 | `asset:account` `asset:holdings` `asset:cash` `strategy:risk`｜双渠道未证明第三工作台、子户及汇率处理 | 双门 → `A/intake.ts`、`A/roleAllocation.ts`、`A/accountRisk.ts` → `routes/platformWorkflow.ts` → `F/pages/Assets.tsx`、`F/pages/Positions.tsx` | 逐户预览、确认和看预算。E1/E2 三渠道输入、币种未知、并发超额；交差异、角色合计与账户读回 | 退新输入和分份视图，保留已确认版本 |
| M5.2 策略管理 / 策略工程负责人 / 4–6 | `strategy:catalog` `strategy:policy` `ux:web`｜研究队列、产品目录与生效版易混 | M5.1 → `services/strategy/assetStrategyCatalog.ts`、`services/strategy/managedStrategyConfigService.ts` → `F/pages/InvestmentPolicy.tsx`、`F/pages/StrategyWorkspace.tsx` | 看五支目录、版本与可用范围。E2/E3 测冲突激活、旧版不可变；交目录和历史版本差分 | 停新激活，保留活动版本和旧版读回，不自动换政策 |
| M5.3 研究历史 / 研究接口负责人 / 5–7 | `research:archive` `research:backtest` `model:index`｜封存预览未证明原输入齐全或独立复算 | 双门，可与 M5.1 并行 → `platform/strategy-release/readiness.ts` → `F/pages/ResearchHistoryWorkspace.tsx`、`F/qqq-app-integration/UsIndexResearchPage.tsx` | 查封存、失败和截尾。E3/E6/E8 离线开历史，坏哈希拒绝；交逐支证据索引及零隐式取数记录 | 退到已验证只读索引，缺包显示不可用 |
| M5.4 模型复用与用途核对 / 分析负责人 / 原整包 4–6 | `model:fivd` `model:valuation` `model:rrg` `model:quality`｜已有图表；结果能否追溯信号来源及实际用途待核 | M5.2、M5.3 → `routes/relativeRotation.ts`、`services/analysis/analysisService.ts`、`services/valuation/valueAssessmentService.ts` → `F/pages/RelativeRotation.tsx`、`F/components/stock/ValuationCards.tsx` | 区分已参与、仅解释、未参与和缺源。E3/E8 注入错时点、缺源与不可信文本，比较解释前后数值；交结构化字段溯源 | 停解释层，保留原数值和拒绝码 |
| M5.5 晋级 / 平台工程，五支研究负责人逐支复核 / 3–5 | `research:promotion` `strategy:engine` `ops:auth`｜逐支用途、撤销和激活边界待联验 | M5.4 → `services/formal-release/releaseGateService.ts`、`routes/formalRelease.ts` → `F/pages/StrategyPromotion.tsx` | 查每支可用、观察或不晋级原因。E3/E10 核错用途、过期、撤回及人工决定；交五份独立资格与回退结论 | 撤候选引用，失效资格继续阻断，不复活退休版本 |
| M5.6 Agent 与人工事实 / 平台工程，账务负责人接续 / 7–11 | `ux:mcp` `ux:cli` `ux:skill` `flow:draft` `asset:fills`｜双路协议覆盖不能替代产品五支和外部对账 | M5.1、M5.2 后可测拒绝链；正向联验等 M5.5 → `A/platformUseCases.ts` → `mcp/portfolioStdio.ts`、`mcp/portfolioHttp.ts`、`mcp/publicPortfolioServer.ts` → `services/trade-ledger/tradeLedgerService.ts`、`F/pages/Transactions.tsx` | 本地发现、运行、决定、录入外部事实、对账。E4/E5/E7/E8 双传输真实客户端重连，合成分笔与撤单；交协议记录、确认摘要及账前后计数，不发订单 | 关新工具及写入口，保留历史读回、未决键和对账状态 |
| M5.7 主干与绩效 / 前端负责人，L0 汇总 / 7–11 | `ux:web` `asset:performance` `flow:review` `ops:verify`｜四序列口径、旧链接与热导航缺同版证据 | M5.3、M5.4、M5.5、M5.6 收口 → `A/performanceSeries.ts`、`F/services/platformWorkflowService.ts` → `F/App.tsx`、`F/pages/ActualPerformance.tsx`、`F/pages/Operations.tsx` | 从总览到绩效及治理。E6/E9 逐点核对、390/768/1440 宽度、键盘焦点、对比度及 R6 性能预算实测；复用同版 E1–E8 回执补缺，E10 汇总。交脱敏截图、三端差分、逐项裁决 | 退新路由和投影，缺流水显示不足；未过项保留失败，不签整体完成 |

## FIP 逐项验收索引

左侧包提供基础证据，箭头后为产品收口责任包；E 编号沿用 PRD。下列均为验收断言，不是通过声明。

| 需求 | 基础 → 收口 / 场景 | 用户可核结果 |
|---|---|---|
| FIP-001 | R3a → M5.1 / E1 | 三账户、真实子账户与币种独立，同码不串，未知汇率不合计 |
| FIP-002 | R3c → M5.1 / E1 | 截图、Excel/CSV、手工均可纠错重传，空图可恢复，确认前不入账 |
| FIP-003 | R3b、R3c → M5.1 / E1 | 持仓、现金、在途、委托、行情各有时点及过期标记 |
| FIP-004 | R3c、R4c → M5.1 / E1、E2 | 篮子接管前后份额守恒，核心与波动角色、状态、生效史分列 |
| FIP-005 | R5a → M5.2 / E2、E3 | 五策略目录和旧映射在页面与工具一致，旧 C4 不冒充新策略 |
| FIP-006 | R3b、R5a → M5.2 / E2 | 草案、确认、激活可追，冲突拒绝，原版本可打开 |
| FIP-007 | R3b、R4d → M5.1、M5.6 / E2、E4 | 账户、篮子、标的、行业、币种合计核心与波动，预留去重，未知禁增风险 |
| FIP-008 | R5b → M5.3 / E3 | 五支数据、技术、经济、前向、人验分别展示，失败可查 |
| FIP-009 | R4b、R5b → M5.5、M5.6 / E3 | 永久组合按当前确认过渡、净到账及再平衡条件裁决，不按旧比例或日期切换 |
| FIP-010 | R5b → M5.5、M5.6 / E3 | ETF 绑定规则、池、成本；缺独立或影子证据不激活 |
| FIP-011 | R5b → M5.5、M5.6 / E3 | 红利低波列分红、行业、可持续性及 C1T 限制，退休候选不可用 |
| FIP-012 | R5b → M5.3、M5.6 / E3 | QQQ 只读接受结果，负向、截尾、现金与完整样本分列 |
| FIP-013 | R5b → M5.5、M5.6 / E3 | 龙头核独立计划、PIT 可得时点与资格，不继承旧 C4 |
| FIP-014 | R5b → M5.4 / E3 | FIVD-R 证据可追，LLM 改解释不能改数值或放行 |
| FIP-015 | R4a、R4d → M5.6 / E2、E4 | 核心与波动合并裁冲突；接受、修改、拒绝可读，修改重校，到期拒绝 |
| FIP-016 | R4b、R4c → M5.6 / E5 | 外部委托、成交、撤单、费用、到账分记，接受计划不等于执行 |
| FIP-017 | R3b、R4d → M5.6 / E1、E5 | 匹配回执可追，快照已含成交只作 record_only，不重复改仓 |
| FIP-018 | R4d → M5.7 / E6 | 核心与波动贡献可对账，保留原亏损，基准/不执行/建议/实际同口径，缺流水 insufficient |
| FIP-019 | R2b、R5b → M5.3、M5.7 / E6、E9 | 历史直接读封存，失败可折叠不删除，不取行情或重跑 |
| FIP-020 | R4d → M5.7 / E9 | 总览直达资产、仓位、配置、研究、运行、回测历史及治理，显示真实状态 |
| FIP-021 | R2a → M5.6 / E7 | 官方协议 stdio 与回环 HTTP 均可独立握手，宿主退出后原 ID 可读 |
| FIP-022 | R4d、R5b → M5.6 / E7 | 五支逐一验证能力发现、就绪、运行、结果、计划、事实、对账；不合格支验证阻断，不算成功运行 |
| FIP-023 | R3a、R4a → M5.6 / E1、E4、E7、E8 | 按本机政策对实际差异一次批量确认，缺确认、跨户、换内容拒绝，同键不重复生效 |
| FIP-024 | R4d、R5b → M5.7 / E3、E7 | 同 input/release/run 的 Web、API、MCP 结论、风险和证据逐字段相同 |
| FIP-025 | R2b → M5.7 / E7–E9 | 可追进度、取消和恢复；缓存到期与热导航可计数，不挤占正常持仓任务 |
| FIP-026 | R3c、R5b → M5.4、M5.6 / E8 | 缺源降级不补造，导出脱敏，截图默认不外传，注入文本无工具权限 |
| FIP-027 | R2–R6、M5 各包 → L0 / E10 | 逐阶段核对版本绑定的 H 票和关键 D 卡，缺批准不自动晋级 |
| FIP-028 | R6b、M4 裁决 → M5.7、L0 / E3、E10 | 工程、研究、运营、人验分别列通过/失败/未验及限制，逐支列资格，不用占位代替 |

**最终判定：** L0 按 PRD §5.3 分别记录平台路径是否完整（`platformWorkflowReady`）与五支是否逐一具备接受版本、研究及前向证据、人验和指定账户激活（`fiveStrategyManualGuidanceReady`）。两者同时满足才可称总体目标完成。任何一项都不授予自动交易权限。
