# FAMS 顶层架构：当前实现、目标设计与验证

> 2026-12-17 · [PRD 复审与迁移设计](development/m3/PRD_REVIEW.md)。[R1 第三稿正文 · 八域与域间合同](development/m3/README.md)（候选，未实施）：保留模块化单体与现役双路，按能力隔离故障、按包回退。新增工作流、候选策略及回测结果使用版本化登记；产品验收集与本期研究队列分列。

> [研发总览](development/architecture/fams-development-overview-v2.html) · [交付顺序](FAMS_COORDINATED_RESEARCH_ENGINEERING_PLAN_2026-11-22.md#交付顺序) · [当前证据](FAMS_PLATFORM_COORDINATION_CHECKPOINT.md)。先恢复并冻结可回退版本，再并行重构与研究，最后开发平台。下文的能力、角色及历史计划不代表已启动。

**唯一维护入口。** 先打开[可缩放的交互总图](development/architecture/fams-architecture-panorama.html)。L0 看系统外部交互，L1 看业务域联动，L2 点实体看源码及数据边界。用户交互、研发与下一阶段、验证与授权是同级视图，在同一拓扑上高亮；研发状态是有日期的检查点快照，不是实时队列。现有关系、研发依赖、目标接线分开标明。

| 阅读视图 | 入口 | 维护范围 |
| --- | --- | --- |
| 当前实现 | [13 个架构平面](development/architecture/CURRENT_IMPLEMENTATION.md) | 前后端、账本、行情估值、RRG、回测、研究、晋级、政策、复盘、运行、外部接入、部署，以及 FIVD-R |
| 源码反查 | [可再生成清册](development/architecture/CURRENT_SOURCE_MAP.md) | 前端路由、后端入口、调度、服务、Prisma 模型、独立宿主和文件归属 |
| 权限和目标差异 | 总图的工作流与账户详情，以及下方目标设计 | 生产账户、遗留对象隔离、恢复和确认边界 |

架构变更先改对应平面章节，再运行清册生成器及 `--check`。总图关系和流程统一维护在 `development/architecture/panorama-spec.mjs`，用同目录的 `build-panorama.mjs` 重建；场景步骤只能引用同一图上的实际数据边。
实际部署、生产运行与策略资格均不由源码清册推导；[检查点](FAMS_PLATFORM_COORDINATION_CHECKPOINT.md)记录它们各自的证据。

## 历史设计输入：单机、单账、双工作流（12 月 9 日）

以[产品要求](FAMS_INVESTMENT_PLATFORM_PRD.md)定义业务，以[开发及验收方案](FAMS_COORDINATED_RESEARCH_ENGINEERING_PLAN_2026-11-22.md)定义出门；本节定义实现和信任边界。下方按日期编写的内容保留原有设计演进与证据，不再发布现状或授权。当前调度和版本状态只读[项目检查点](FAMS_PLATFORM_COORDINATION_CHECKPOINT.md)，12 月 9 日现场依据见[减负审计](development/RECOVERY_SIMPLIFICATION_AUDIT_20261209.md)。

### 1. 分层、责任和差距

| 层 | 代码与交互 | 实现状态及目标 |
| --- | --- | --- |
| 主机与入口 | `backend/src/index.ts` 组装路由；`routes/platformWorkflow.ts`、`routes/investmentWorkflow.ts` 和 `mcp/{stdio,streamableHttp,registry}.ts` 对接网页和 Agent | 已有入口及授权路径；没有证据证明现役两条正常业务路径已恢复。保留 Agent 优先、本机免登录免选户；固定的本机身份不等于对任意 localhost 请求放权。区分同源网页、宿主 Agent 与外部 MCP，外部暴露不扩张。 |
| 应用用例 | `services/investment-workflow/{platformWorkflowComposition,twoStrategyApplicationService}.ts`；既有投资服务和 `services/review/volatilityWorkflowService.ts` | 现有用例与契约并存。统一的是身份、对象及事实边界，不强行将两个成熟工作流重写成一个函数。REST/MCP 调同一适用用例；禁止复制账户业务规则。 |
| 支付宝仓位 | `services/allocation/{portfolioAllocationPlanService,allocationPolicyService,portfolioExecutionFactService}.ts`；平台 `account-context/{accountTransition,transitionPlanning}.ts` | 永久组合是仓位工作流背后的策略；不是第三套工作流。既有过渡能力和五文件接线候选不等于现役已跑通。固定同户，用已确认事实和当期政策生成或复用计划。现金／黄金／债券／权益 10/30/30/30 是长期方向，不替用户选当期阶段、不按日历自动晋级。只用实际净到账再分配，缺失或过期给待办而非自动猜值。 |
| 同花顺双仓 | `services/review/volatilityWorkflowService.ts`、`platform/account-context/volatilityAdapter.ts` 与 `transitionPlanning.ts` | 保留原波动仓、补录口径及重锚／网格规则；待现场证明。行业 ETF、红利低波、龙头只影响合格核心仓。典型冲突是同标的两份计划争用同一现金或可卖库存，统一在原账户事务内验证，不接管存量委托。 |
| 事实与状态 | `platform/account-context/{intake,repository,ledgerPersistence}.ts`、`backend/prisma/schema.prisma`、既有 Operation/Review 记录 | 生产只认唯一账本；按渠道固定内部账户键，不新增一份事实账。事实、政策、计划和 run 有各自的版本；业务读回可能触发派生记录写入，按行为而非 HTTP 动词审查。CAS、幂等及资金守恒保留。 |
| 调度与事故恢复 | 当前受限接线见审计引用的 `backend/dist/index.js`、`routes/taskRecoveryQuarantine.js`；正常业务涉及 `Operation`、`OperationTask`、`DailyReviewRun` | 两工作流在调度、显式启动/重试、推进及有写副作用的读回**之前**查同一遗留对象规则。父对象和关联记录可查不可推进，不影响新 ID；不按名称或时间猜对象、不删除/重放旧队列。规则待实现与验证，不能先停用 B。 |
| 研究与读模型 | 工程子空间 `fams-platform-g1/backend/src/routes/platformResearchHistory.ts`（候选文件，非安装依据）、`services/review/alipayResearchWorkflowService.ts` 的 `loadStudy` | 只读获准封存输出；不调用会新建 Operation 的 `runComparison`。生产不直接读写研究库/原始数据。永久组合优先；其余四策略独立交证据与限制，样本不足不伪造资格。QQQ 不借账户入口取得交易权。 |
| 界面与交付 | `SbAccountWorkspace.tsx`、`StrategyWorkspace.tsx`、`ActualPerformance.tsx`；部署清单、生产日志与回退 | Agent 优先不延期必要的事实读回、一次确认和风险说明；视觉与交互打磨后置 S-F。仓位与波动都以真实运行 ID、结果读回及错误可解释为生产门槛，不以“入口能打开”代替。 |

### 2. 权限审查落点

权限是服务端调用与事务的一部分，不是独立登录产品或每单签发步骤。按[现行本机确认政策](FAMS_LOCAL_CONFIRMATION_POLICY.md)落实：

| 场景 | 在哪里审查 | 允许与拒绝 |
| --- | --- | --- |
| 发现、就绪、只读查询 | 入口检查受信宿主／同源及用途；用例解析固定单户 | 正常不弹确认、不选户；来源、对象不匹配严拒。不能仅因 GET 就声称没有数据库副作用。 |
| 同户预览、正常运行、读回 | 应用用例检查作用域、数据版本与有效期、运行/结果 ID；调度检查对象隔离 | 生成草稿、报告及必要运行日志，不改已确认金融事实；取消只影响精确运行，续读不重复触发运行。 |
| 事实、政策、计划生效 | 网页确认或可信 Agent 转达同一个实际差异；应用服务核同户，在账本事务核预期版本、幂等与守恒 | 同请求响应丢失时返回原结果，不再确认或预留；拒绝或未确认不生效，同键不同载荷拒绝，变化后的新内容需重新预览确认。并发旧版本、跨户和重复扣资拒绝。已观察委托不是授权下单。 |
| 发布、回退及事故处置 | 当班运维校验服务身份、安装对象、影响及恢复方式；共享服务只有一个执行者 | 常规、已授权动作不重复请求；纯代码回退不自动复制数据库，实际数据风险需匹配的可恢复点。事故限制只针对故障面；禁直改账、暗开外部访问、自动下单。 |

每次正常运行仅记录去敏的渠道、用途、作用域、关联 ID、决定、结果与错误；不要记录凭证、原始图片或金融明细作为额外审查材料。运维和研究的写权限分隔，研发 / 生产只合入兼容、可回退的制品，不合并数据库。

**首次绑定与灾后恢复（待实现或核证）**：不能要求一个尚未建立的账户 grant 来查第一次绑定。受信本机运维入口先验证宿主／服务身份及该次明确作用域，再经 FAMS 用例判定唯一已确认旧账键和渠道；同户证据足够才一次建立绑定并记日志，之后正常网页/MCP 复用已存在的会话、主体及作用域检查。无可证旧账、多个候选、错渠道和已存在不同绑定须拒绝，不凭金额或截图猜键，也不因本机同源自动授权。测试无绑定、歧义、错渠道和唯一映射成功四种情况，不将此迁移入口开放为日常查询。

### 3. 场景、验收和回退

1. **输入和输出**：从本机正规入口用最新已确认同户事实运行支付宝；看到事实时点、当期/长期、政策和计划版本、净到账／再平衡或明确暂缓原因。按同 ID 第二次只读查询拿到同一结果，未越权写入。随后独立验证同花顺，看到波动原规则和条件单状态，核心仓输出不会占用波动份额。
2. **故障隔离**：同一受控验证同时看到新任务完成及已知遗留 ID 与关联行保持原状态，覆盖自动调度、显式重试和有推进副作用的读取入口，例如 `operationService.getHoldingsHistoryRefreshOperation` 的过期状态推进。错户、过时版本、丢响应重试、不同载荷及取消传播用最小反例证明。事务中断不留部分写入或预留；发布后回退只回退代码/接线，保留已提交事实与可读回记录。隔离验证未过不撤 B；切换后自检失败，优先撤回候选、恢复原安全边界并记录真实影响。
3. **发布与人工验收**：运维记录能复验的运行 ID、输入版本、结果读回、遗留对象未变和恢复回执。平台能力与策略实际激活分别验收；真钱事实缺失时报具体缺项，而非补零或重复索要同户声明。真实状态不因架构图通过而改变。

以下是历史设计与当时的验证记录。若旧段落写有等待、冻结、候选或批准，以当时范围理解，不作当前规范。

## 0. Agent 优先目标架构（评审稿）

保留模块化单体。网页、REST 与 MCP 是适配层，不复制账户或资金账；
研究不读取现役业务库，生产消费仅取获准封存身份。本节覆盖下文旧调度/实现设想，
历史能力与生产取证不回填为本次通过。完整导览见 [六页差距图](FAMS_AGENT_FIRST_GAP.drawio)、
[中文审阅页](FAMS_AGENT_FIRST_GAP.html)；阶段与 A1–A7 以[总计划](FAMS_COORDINATED_RESEARCH_ENGINEERING_PLAN_2026-11-22.md)为准。

| 层／实际代码实体 | 当前证据 | 目标差异与责任 |
| --- | --- | --- |
| 传输：`backend/src/mcp/{stdio,streamableHttp,server,registry}.ts` | 已有 MCP 服务、profile 和波动工具；不等 Agent 五策略全链通过 | 修改注册与适用作用域，现用工具名不破坏；首次开发冻结 discovery/readiness/run/result/cancel/plan/decision/fact/reconcile 映射、输入/输出 schema 与错误态。传输不直接写账，不扩公网。工程 S-C/E。 |
| 组合根：`platformWorkflowComposition.ts`、`routes/platformWorkflow.ts` | composePlatformWorkflow 与 bindNormalMcpGrant 已有；v2 入口有主体和账号校验 | MCP 与 REST 调用同一 `TwoStrategyApplicationService`；主机及账户复用现行授权，低风险草稿与生效变更分离。需求不要求独立签发系统，按现行本地确认策略复用确认及 CAS。 |
| 领域：`backend/src/platform/account-context/{transitionPlanning,accountTransition,repository,ledgerPersistence}.ts` | 过渡，CAS、计额、结算等已有工程分支；不能证明三策略双仓隔离全量 | **拟新增**内部角色切片校验/冲突单元（暂名 `coreRolePlanGuard.ts`，尚无实现）：从已确认账户/角色版本取 core 份额，三策略输出只允许该集合；共用账户敞口、现金和可卖预留由现有领域/事务保护。现有读写 schema 不增隐式兼容字段。S-B/E。 |
| 波动：`backend/src/services/review/volatilityWorkflowService.ts`、`account-context/volatilityAdapter.ts` | 前者服务原 `volatility_workflow`；后者是既有领域适配，不是迁移或替代生产 owner | 保留原规则、工具、存量配置和写域。新增适用编排只能消费授权事实／预留摘要；冲突交同一人工决策出口，版本不足不自动接管或撤改单。是否需要新接口先查现有返回契约。 |
| 研究与读回：native `routes/platformResearchHistory.ts`、各研究封存 manifest 和既有 reader | 有只读候选和实际限定读回；不同策略的有效接入证据分开 | 只消费已获准 release/输入/输出身份，原始研究隔离执行；经济 verdict 与正式准入不由接口推导。断线续读已持久化 run，不重算。S-C/D。 |
| 网页：`SbAccountWorkspace.tsx`、`SbTransitionPanel.tsx`、`StrategyWorkspace.tsx`、`ActualPerformance.tsx` | 现役和候选分开；目录异常仅离线已验，892 浏览器未到目标用例 | 保留必要入口和风险文案，不因为 Agent 优先接受功能退化；S-F 从同一 DTO 生成绩效及体验，不造净值、不建第二账。 |

**调用与写入顺序**：Agent/网页 → 受账户/主体授权的适配 → 读本户版本、合格策略与 core 份额
→ 生成草稿并投影波动事实、共享约束 → 同证券运行冲突拒绝 → 用户确认 → CAS/幂等事务
→ 外部已发生事实/到账 → 对账与审计读回。操作前失败不占额；重放不新增副作用。
仅收盘数据/研究可得性不足不能产生现役下单腿。没有订单路由，不将观察到的委托视为授下单权。

**风险判定**：不能把代码目录存在当已部署；必须按生产、native 集成候选、研究三个层次记录身份。
避免把研究朝向误当预算或管理标签、把现有波动角色自动迁移、双账户重复扣资、用旧值借出现金、
把工具发现当可执行资格。FIP-004/007/015 对应 A2/A3，FIP-021..025 对应 A1/A4/A6；
完整可见体验与实仓指标对应 A7。用户批准文档前不写代码。

## 2026-12-04 S-B当前实现与部署差集

本节同步实现状态，不改变原模块化单体、S-A..S-F或PRD语义。下节12-03的图是844/088当时现场视图，
仍保留为已安装基线；881/095尚未获本批生产执行批准，不能把该现场图自动改绿。

| 实体与交互 | 当前实现/实证 | 仍待的决定性证据 |
| --- | --- | --- |
| `SbFactsIntake.tsx`、`sbFactsDelimited.ts` → `platformWorkflowService.ts` → `routes/platformWorkflow.ts` → `account-context/intake.ts`/`repository.ts` | 882原App及隔离Fastify/Prisma五组过；合成现金差异、一次确认、重放与旧CAS拒绝；复用原账户事实与事务，不另建CSV账 | 886桌面预览取消的原图可读性、实际served及适用真实账户；882合成不冒真实事实确认 |
| `SbTransitionPolicyEditor.tsx` → 同一应用服务 → `ppStageEvidence.ts`/`accountTransition.ts` | 885具名PP阶段、预览取消、确认读回与来源/时效/跨户反控通过，材料明确合成；用户长期方向未被代选成当期政策 | 利润与转资后继页面原旅程及生产接线；未选真实政策不等平台未实现，也不等策略激活 |
| `SbTransitionReconciliationEditor.tsx`/`SbTransitionHistoryView.tsx` → `twoStrategyApplicationService.ts` → `transitionPlanning.ts`/`ledgerPersistence.ts`/`repository.ts` | 870实际SQLite/HTTP 108项工程控制按原范围复用，普通资金绑定/账户历史885通过；资金结算在同一账、版本/CAS/幂等及事务，卖出预期不冒可用现金 | 利润证据/两类转资页面剩余。885多选关闭顺序是验证脚本缺陷；887外围143没有UI结果，不能归因为产品或记通过 |
| `currentAdvice.ts`/`currentAdviceConsumer.ts` → 原两策略适配与资金/风险边界 → 同一工作台 | 881后台403件与095前端工程候选对限定接受，未新建金融核或重算研究 | 新86行安装范围的维护、实际served/适用真实账户与人验；候选目录及资格正确拒绝不冒五策略生效 |
| `Backtest.tsx`历史恢复及`FixedRuleSensitivityChart` → 原历史读取协议 | 098完整saved-run及隔离served过：可信hover6.00%/click、键盘、取消/超时/retry/cache/迟到隔离；历史727/728点展示与收据下载SHA成立，L0读原结果/看两原图。saved-run业务响应合成，served仅已准入历史 | 不是生产served或真实账户建议/整体S-C通过。DAG顶端遮挡与390轴标签裁切仍原S-F体验缺口；原096/097失败保留，不抹为通过 |
| `mainline-native-publication.mjs` → 固定881/095 → 原唯一安装根 | 原25后台+61前端范围，16精确包装前像例外、其余70原门、守卫独立；工具小控/独审已处置；实际只读prepare86行通过，planSha ff4f3ea6… | `PREPARED_NOT_AUTHORIZED`。原15来源未核实保留，维护提案不是批准；不改DB/client/schema/config或用旧授权安装 |

完整收据、当前owner和实际后继结果只由[checkpoint](FAMS_PLATFORM_COORDINATION_CHECKPOINT.md)维护；
本节不复制任务队列或另开开发路线。旧功能接受/原失败/研究暴露均保留；图表驱动修正只更验证工具，
不以颜色采样或DOM可见代替实际可读截图，最终交互集中优化仍在原S-F。

## 2026-12-03 主线实际交付视图（补充，不替换全域设计）

原路线A/S-A..S-F不变。以下只同步已经核实的主线接缝；下方历史“拟新增/待实现”不作为当前代码缺口判断。
新增同一语义的[Archify交互图](audits/platform-productization-2026-11-21/visual-review/mainline-current-20261203.html)与
[单页Draw.io](audits/platform-productization-2026-11-21/visual-review/mainline-current-20261203.drawio)，
保留既有历史全域图，不改旧接受字节或新增开发阶段。当前图8实体/7关系，不冒称覆盖所有服务或PRD全绿。

| 层/具体实体 | 已有证据 | 仍未满足的目标 |
|---|---|---|
| `frontend/src/pages/StrategyWorkspace.tsx` | 088源0b9经严格构建/089整App/独审后已部署；64条目标读回匹配，收据d2e23747。088真实历史与四指标三宽由7d864bc3证明；旧086提醒关闭与取消现场f5cc复用 | 最终UX仍待；历史研究不等当前账户建议 |
| `routes/portfolioBacktest.ts` → `services/investment-workflow/alipayResearchWorkflowService.ts` → Operation/artifact | 当前FAMS两条精确alipay历史详情真实200、ID一致，各10策略；不重算 | 新后台854仍未安装；不能将历史研究响应当当前精确交易计划 |
| `platformWorkflow.ts` → `twoStrategyApplicationService.ts` | 同一序列预览/确认/CAS与事务读取已存在；平台用例、stdio/MCP同源接线已有源码 | 当前用户未选择政策有效期，不能代选或创建空政策；未验真实分支不借源码签绿 |
| `account-context/performanceSeries.ts` → `services/strategy/actualPerformanceReadModel.ts` | dc88764a适配原TWR/回撤内核，非新金融核；原受影响验收复用 | 真实期间估值/外部流截点、确认与覆盖不足不画过去曲线 |
| `SbAccountWorkspace.tsx`、`ActualPerformance.tsx`、`actualPerformanceService.ts` | 页面/读取适配与series/role版本、主体/账户守卫存在；ActualPerformance1ff已部署。43019f6f/32bb2a08实际三宽只读会话/来源缺件展示与卸载返回通过，最终差量独审限定接受 | 真实账户与四视图仍须目标环境核验，不将来源缺件状态或合成测试当用户事实；390顶部弱叠显/768密度归最终UX |

实际后继：复用088已验历史/指标/来源展示 → 完成原S-B/S-C/S-E功能与绩效数据链 → 原S-F集中UX → 原人验门。
086这次限定历史/取消现场已通过，见[现场限定接受](audits/platform-productization-2026-11-21/SF_FRONTEND_RESULT_LIVE_ACCEPTANCE_20261203.md)，不重开相同自检门。
后台基金会话/原daily消费者交接只阻对应后台发布，不阻上述独立工程；五策略研究与逐项激活仍分开。
本图按原844后台收据及本次088前端实装表达；现补上述限定实际交互，不是全后台健康检查，也不表示854已上线。
原单页图中的“待验”仍包含真实账户/最终UX，不据局部工具通过改成全绿。CSV沿FIP-002补充合同正在原S-B接入同一事实链，未部署。
图形静态showcase校验9/9、0错误/0警告；图区浏览器视觉检查未运行，不把图形校验当产品E2E或图形视觉通过。
Archify规格SHAccf8a2c584d953a083a1366c2d60ccca6fa97138a87ba58c6dff2e2bdc15bd0e，
HTML SHA28ca67d3457a87d333da664551dd4bfe7498cc8e2063d9fb46188838ffe7e35d。
准确实际状态、收据和owner以[当前checkpoint](FAMS_PLATFORM_COORDINATION_CHECKPOINT.md)为准；后文按日期保留设计演进。

### 实仓入口与两种来源不能混用

`ActualPerformance.scopeFromSearch` 在未给source时采用mainline；该展示层经原只读session取得无账户capabilities，
无ApprovedActualFactsReader或账户grant不等于平台业务事实丢失，也不能从bootstrap领取actual权限。
真实平台账户入口是 `SbAccountWorkspace` 的“策略归属区间绩效 → 打开账户实仓绩效”，显式携带
`source=platform/accountId/currency/start/end`，复用 `sbWorkflowService.performance`、同一用例及已确认序列/角色版本。
该入口仅在activeSeriesId、seriesRange、context.snapshot齐备时可用；未确认序列应明确缺件，不借研究净值或补零造账户曲线。
后继验收须分别记录展示层来源状态、平台已授权账户序列及真实正向证据；不能以侧栏空参数入口的mainline状态替代后二者。
这只是现有源码接线说明，未修改默认来源/读取权限或证明当前账户完整绩效；不要求用户重复交付旧亏损曲线。

## 2026-11-29 过渡管理规划器：当前到目标的增量

总PRD最新决定要求所有当前账户默认过渡管理，并生成可持续变更的过渡路径。
现役`transition.ts`主要投影份额/占用，`volatilityAdapter`仍核合格overlay及正式slice，不能冒称已实现存量自主过渡规划。
采用现有模块化单体/同一事实账的增量路线，不复制“仓位工作流”新建一套资产或资金账。

拟新增`account-context/{transitionContracts,accountTransition,transitionPlanning}.ts`：
分别负责严格DTO、账户只读默认模式/版本化政策投影、确定性条件式规划。
原`twoStrategyApplicationService`和`AccountRepository`负责预览/决定/CAS/幂等/持久历史及与原事实的绑定；
页面、REST与获准SDK薄接同一用例。研究合格腿仍经原适配器，原overlay资格守卫不删除。
过渡管理不是第六策略；账户模式不覆盖持仓角色/正式份额或提升研究资格。

目标链：原事实/原规则 → 过渡政策与当期目标 → 释放候选/条件步骤 → 人工决定 →
真实成交/到账/对账 → 资金去向及相关计划后继。卖出预期不作为现金，跨账户转资不自动写两侧余额。
原四页面补“当前→当期目标→长期目标”、步骤状态、资金去向与计划变更差异，不另建应用/导航体系。
当前为待独立前审设计，未修改产品代码/数据库；精确写域/转资约束/正反控以
[原S-B过渡规划草案](FAMS_ACCOUNT_TRANSITION_PLAN.md)冻结后实施，不能据下文历史接受声称本增量已上线。

## 2026-11-28 平台与策略激活双出口

用户批准[S-B验收依赖修订](audits/platform-productization-2026-11-21/SB_PLATFORM_STRATEGY_ACCEPTANCE_AMENDMENT_20261128.md)。
不改模块化单体或增加服务/注册中心：UI/API/SDK仍调用同一AccountRepository与twoStrategyApplicationService，
account-context的归属/角色/预算/事实用例独立交付；industryEtfAdapter、固定PP/波动输入及原资格门继续限制精确建议。
readiness/报告须分别表达平台能力、当前账户资料、各策略激活、实际部署和人验，不能用一个全局blocked遮掉独立功能。
roleAllocation、volatilityAdapter、planCoordination与绩效序列相关工程已有具名隔离接受，准确范围取最新checkpoint；
下方旧表“拟新增/待实现”仅历史，不据此重复开发，也不能据隔离接受宣称现役接线完成。
配置/预算归属不自动成为策略运行资格；未交原波动规则只禁相应子计划消费，不接管旧现役生产者。
本次只变验收依赖，实际字段/组件差量在原S-B一次绑定后实施；历史“待新增”等实体状态取最新checkpoint及具名接受，
不得用本节或下方旧表格反推当前代码已改、策略已激活或已获发布权。

## 2026-11-27 同花顺核心与波动的目标增量

用户批准额度口径A，仅进行存量文档修订。概念及资金规则以[总PRD](FAMS_INVESTMENT_PLATFORM_PRD.md)§3.1/§3.2/§5.1为唯一规范，
本节只定义实现关联；不新增阶段、通用引擎、独立账户、平行账本或新的运行授权。
现有S-B多实例、共享现金、归属历史及F1–F7工程子集已验；角色模型、波动规则适配和统一裁决仍待实现。
下方2026-11-24/21表格是当时实体基线，出现single-policy/new时不覆盖本节当前状态；生产现状不在本轮核实。

### 具体实体与调用落点

以下路径均指native fams-platform-g1；“拟新增/需修改”不是已实现、写域批准或新候选预算。

| 层 | 当前实体与可复用部分 | 目标修改及交互 |
|---|---|---|
| 事实/事务 | backend/src/platform/account-context/{contracts,repository,instances,assignmentHistory,transition}.ts：一份账户事实、多实例、CAS/份额/预算及生效区间 | contracts增量映射角色、确认预算归属、实际管理版本及状态；repository复用现有事务/不可变历史，不把角色当新账户或新现金 |
| 角色管理（拟新增） | backend/src/platform/account-context/roleAllocation.ts | 纯校验与投影；区分研究候选/预算归属/管理资格，拆分份额守恒；输出供transition预算与应用用例消费 |
| 波动规则适配（拟新增） | backend/src/platform/account-context/volatilityAdapter.ts；现有services/review/{volatilityWorkflowService,volatilityDraftSafetyService}.ts及services/volatility-sleeve/volatilitySleeveService.ts只读分析复用 | 从原owner交接的固定规则/有效人工计划读取适用份额、批次与父单；只产候选子计划，不调用旧服务的活库/抓价/执行副作用，不改旧政策 |
| 计划裁决（拟新增） | backend/src/platform/account-context/planCoordination.ts | 纯函数接收核心政策候选、波动子计划、事实/风险/预留，输出冲突/阻断或统一清单；保留原意图，不自动净额掩盖相反交易 |
| 应用入口 | backend/src/services/investment-workflow/twoStrategyApplicationService.ts及account-context/industryEtfAdapter.ts | 核心策略与波动适配各自保持版本/适用范围；所有生效计划在此调用同一裁决，再用现有账户事务重校与预留，角色变更使受影响旧计划失效 |
| 外部事实 | account-context/ledgerPersistence.ts；services/allocation/portfolioExecutionFactService.ts | 延续现有委托/部分成交/撤单/到账状态及record_only；同一成交只入账一次，关联角色子计划、批次与原事实，不迁移时造交易 |
| 绩效 | account-context/performance.ts；services/strategy/actualPerformanceReadModel.ts | 复用区间贡献与既有TWR/MDD核；补角色生效区间和完整事实适配，未实现序列保持insufficient，不把批次配对盈利充作波动全仓盈利 |
| 传输/页面 | backend/src/routes/platformWorkflow.ts、account-context/mcpServer.ts；frontend/src/services/platformWorkflowService.ts、pages/Positions.tsx、components/investment-workflow/SbAccountWorkspace.tsx | 薄接同一用例；原仓位页编辑/预览、运行页统一清单、治理页回填、实仓页下钻，不能在页面或MCP自行再算一套风险 |

目标数据流：已确认账户/外部委托 → 份额角色与预算/管理映射 → 核心政策候选＋固定波动子计划
→ planCoordination → 应用层同事务复核/一次确认及预留 → 人工外部执行 → 同一事实去重/对账 → 绩效只读投影。
旧在运行波动工作流在交接前仍由原owner维护；本图没有到其数据库/调度器/券商的写箭头。

### 兼容与实现前约束

- 当前严格DTO不接收本节新增字段；旧core/swing或仓位数量只能在身份、单位和来源确认后显式桥接，
  不凭旧标签自动生成角色份额、预算归属或策略资格。接口/文件白名单与正反控在原S-B增量合同一次冻结，原v1.2.1字节不改。
- 角色与预算确认共用已有快照/份额/政策CAS及幂等，不另建确认服务；各标的角色数量、费用、现金和预留共同守恒。
  对应策略预算汇总采用PRD§3.2，不给波动实例另复制额度；预算分类确认不提升manual_plan资格。
- 生效计划绑定角色分份、预算归属、核心政策、波动规则及原委托版本。异步旧回包不得覆盖新状态，
  事实或政策变化只使受影响计划失效；只读历史不重算、不抓价、不启动研究。
- 分份/计划/预留/审计在同一现有账户事务提交；取消只释放确可释放的内部预留，真实挂单仍按来源事实处理。
  单策略技术/经济资格、叠加规则适用、当前账户可用、部署权限分别核对，不能互相替代。
- 本次是原S-B/S-D/S-E/S-F范围的contract_gap澄清；缺真实输入为external_blocker，不判已验代码失败。
  先最小纵切再一次稳定受影响回归，不重算研究、不重开F1–F7、不为每个适配器另造Goal。

## 2026-11-24 现行架构增量与规则覆盖

用户批准主线检视建议；采用模块化单体的增量路线，不重写平台、不迁微服务。
总阶段/Goal/条件工期取统一总计划v1.4第5节；本节为S-B/S-E待细化的设计依据，不声称目标已实现。
下方2026-11-21正文与封存收据作为基线保留；现行规则明确如下：

1. 总控已获准协调五策略及QQQ/红利/龙头既有L1；§1/§6/§9/§10的旧组织禁令不再生效，
   但不扩大样本、研究试验、采集、生产或交易权限，派工前核实际owner/活writer。
2. 本机确认以FAMS_LOCAL_CONFIRMATION_POLICY为准，§7的独立签票宿主不是前置。
   复用一次确认、账户scope、内容/CAS、幂等、事务，不建设签票基础设施。
3. AccountRepository负责账户真实快照与账户级事务；S-B V2已有独立实例政策、共享现金及归属历史，
   旧V1单policy保持显式桥接。新增角色/波动叠加仍需精确增量合同，不能从多实例存在推定已支持；
   不原地改变已接受历史DTO，不为每个策略伪造账户，不绕开真实份额和共享现金争用。
4. 复用twoStrategyApplicationService的确认/运行/决定/外部事实用例与既有金融核。
   S-B先实现必要多实例边界/存量过渡及最小UI/API/MCP同源；S-E扩完整能力发现、宿主恢复与合格后继adapter。
   账户现金与预留统一守恒，政策版本按实例隔离，禁止新激活覆盖另一策略的活动政策。
5. 统一研究候选归类、实际资金份额归属、具资格release的当前运行三种对象。
   研究目录/旧assetStrategyCatalog/仓位别名只作显式映射，不把旧C4、农业母集或ETF范围扩成未验证标的。
6. 正常业务组合根复用现有API/MCP应用边界，精确注册、存储来源、生命周期和发布回退在S-B/S-E合同冻结；
   前端进程内presentationHost仅继续已接受只读展示，不承载资金写入、归属写核或研究调度。
7. 原Position/openKey只读桥接与真实账户身份迁移仍分开；生产迁移须精确目标/备份/回退许可，
   本次计划批准不触发业务库访问或后台启停。未具资格策略可读/可记录事实，不开放精确建议。

取舍：增量路线复用已有金融与隔离控制，但需承担旧模型到实例政策的显式兼容；
重写/微服务化虽能重划边界，却增加迁移、运行与回归成本，当前无证据必须采用。

---

版本1.3-rebaseline；2026-11-21；保留已签H0与D1/D3/D5，不是旧v1.2恢复。本版补齐后待一次独审和文档人工确认，不激活代码。需求源为[FIP总PRD](FAMS_INVESTMENT_PLATFORM_PRD.md)，执行状态见[平台检查点](FAMS_PLATFORM_COORDINATION_CHECKPOINT.md)，原字节见[快照](audits/platform-productization-2026-11-21/baseline-v1.3/superseded/FAMS_PLATFORM_TARGET_ARCHITECTURE.md)。

## 1. 最新所有权与边界

- 用户直接驱动“QQQ策略研究”“龙头个股网格策略”“红利低波动态策略”。总控不派工、不停止/重启、不代验其研究、不修改其源码、checkpoint或试验账本。
- 用户完成其研究/回测/开发/验证后，显式交接固定版本；平台此前只定义契约和`awaiting_handoff`槽位。不得读正在写的研究目录并自动提升最新产物。
- 总控负责平台架构、计划、共享代码所有权、集成/总体验收与用户交互；受控“永久组合”“ETF轮动”Codex负责各自剩余研究和模块设计。
- 用户本次授权替代旧“所有工作等待QQQ人工验收、未来接管QQQ/红利”的组织安排：独立平台规划和两新模块可开始；不代表三个用户窗口已交接，不免除每阶段H门或生产授权。
- 每Codex最多5个活跃Claude后代；默认少开、单组件单写者，重任务排队。不得影响既有波动/仓位工作流。

## 2. 架构选择

选择**模块化单体＋研究隔离worker＋封存契约适配**。保留Fastify/Prisma/React/MCP SDK及已接受研究引擎；不迁移微服务、不造通用Agent平台、不部署公网。

平台负责账户/篮子/授权/计划/事实；策略负责规则和研究结论。二者通过不可变、可验证的release/run传递，不共享可变研究数据库。

已选D5方案B：复用/提取`backend/src/services/mcp/portfolioWorkflowFacade.ts`的传输无关用例，复用`portfolioMcpAuthService.ts`认证边界及`services/operation/operationService.ts`状态协议；不能据此宣称当前执行已隔离。P3/P4按实际方法/入口盘点做薄适配，不另建第二套通用工作流、授权、金融决策或调度框架。具体提取文件在对应阶段冻结，不借P1改facade。

备选仅在证据充分时考虑独立研究读取sidecar：优点是复用既有研究服务，代价是端口、生命周期与部署复杂。默认纯reader；若原封存协议确实必须sidecar，D卡批准具体服务后再接。不以直接运行研究脚本作为API fallback。

## 3. 当前实体→目标增量

状态为代码读取结果：`existing`不代表新增FIP验收通过；`new/change`是拟议，未实现。

| 层 | 当前具体实体 | 状态/目标 |
|---|---|---|
| 页面壳 | `frontend/src/App.tsx`、`components/layout/AppLayout.tsx` | existing/change：保留导航与旧URL，集成单写者，禁止回退其他窗口前端改动 |
| 业务页面 | `pages/Assets.tsx`、`Positions.tsx`、`InvestmentPolicy.tsx`、`StrategyWorkspace.tsx`、`Backtest.tsx`、`DailyReviews.tsx` | existing/change：账户/版本一致、确认/计划/回填闭环，不重做图表引擎 |
| 策略目录/参数 | `backend/src/services/strategy/assetStrategyCatalog.ts`、`managedStrategyConfigService.ts`、`strategyPerformanceReadModel.ts` | existing/change：分开技术/研究/建议权限，旧key桥接、绩效只读 |
| 账户解析 | `services/investment-workflow/accountScopeResolver.ts`、`strategyAssignmentResolver.ts` | existing/change：当前账号来源类型只有alipay/tonghuashun；新增hk_us及真实子账户/币种合同，不用标签猜省略账户 |
| 持仓/政策存储 | `prisma/schema.prisma`的Position、AssetStrategyAssignment、ManagedStrategyConfigVersion、InvestmentPolicyVersion | existing/change：Position.openKey仍userId:assetId，不能宣称跨账户持仓已隔离；迁移是单独D门 |
| 组合决策 | `services/allocation/portfolioDecisionKernel.ts`、`portfolioDecisionSnapshotService.ts`、`portfolioStrategyAdviceService.ts`、`portfolioAllocationPlanService.ts` | existing/reuse：只通过受检adapter复用，保留transaction-grade/fail-closed和精确金额边界 |
| 事实与执行 | `services/trade-ledger/tradeLedgerService.ts`、`planExecutionService.ts`；`routes/tradeLedger.ts`、`portfolioExecution.ts` | existing/change：确认外部事实，不创建外部订单；不能以计划代成交 |
| 工作流入口 | `services/investment-workflow/investmentWorkflowService.ts`、`routes/investmentWorkflow.ts` | existing/change：统一account/basket/release/run身份及readiness |
| MCP | `backend/src/mcp/server.ts`、`registry.ts`、`publicPortfolioServer.ts`、`stdio.ts`、`streamableHttp.ts` | existing/change：明确本地白名单，复用认证，不开放full registry充数 |
| 研究运行隔离 | `scripts/research-sandbox.sh`、`docs/RESEARCH_RUNTIME_ISOLATION.md` | existing/reuse：native /work、资源限额；联网另合同 |
| 发布合同（拟） | `backend/src/platform/strategy-release/{contracts,validate,readiness,reader}.ts` | new：无Prisma/网络依赖的接入边界，首个平台代码阶段仅此开发域 |
| 人工授权（拟） | `backend/src/platform/confirmation/{contracts,service,store}.ts` | new：可信本地人工票、版本/内容/账户绑定；不造通用身份服务 |
| 共用应用用例 | `backend/src/services/mcp/portfolioWorkflowFacade.ts`、`portfolioMcpAuthService.ts`、`services/operation/operationService.ts` | existing/change：B方案提取复用；不新建重复facade，不复制领域规则 |
| UI/MCP薄接口（拟） | `frontend/src/services/platformWorkflowService.ts`、`backend/src/routes/platformWorkflow.ts` | new：阶段合同时锁定实际端点，当前不是可用API |

三个用户策略目录/页面组件均视为外部owner；平台不能将旧C4、旧红利或QQQ旧包当作新成果。

## 4. 分层和调用关系

```mermaid
flowchart TB
  UI[React页面与人工确认] --> APP[PortfolioWorkflowFacade共用用例提取]
  MCP[MCP SDK 本地stdio/受保护HTTP] --> APP
  APP --> AUTH[Confirmation service: 绑定人工票]
  APP --> READY[Release/readiness 校验]
  APP --> DOM[既有政策/组合决策/计划/交易事实服务]
  READY --> READER[只读sealed artifact reader]
  READER --> IMPORT[用户交接manifest/accepted receipt]
  AUTH --> STORE[独立确认/消费记录]
  DOM --> DB[账户/篮子/配置/事实业务存储]
  WORK[隔离研究worker] --> SEAL[封存研究结果]
  SEAL --> IMPORT
  DOM --> PLAN[人工计划/观察与阻断]
  PLAN --> HUMAN[用户在外部软件交易]
  HUMAN --> FACTS[成交/委托输入与人工确认]
  FACTS --> DOM
```

图中是目标调用，新增节点不代表已实现。研究与平台存储无反向写入，平台reader不触发研究重算；外部交易节点是人，不是系统调用券商。

## 5. 领域身份、版本与状态

`accountId`为真实资金边界，`accountGroup=alipay/tonghuashun/hk_us`仅UI组；basket绑定账户及币种；strategyInstance绑定basket、definitionKey、immutable release、人工激活及风险政策。

三套状态独立：

1. 技术：implemented / unavailable / failed；
2. 研究：insufficient / diagnostic / negative / independently_supported / operational_shadow；
3. 使用：read_only / review_only / eligible_for_manual_planning / suspended / retired。

没有某字段不能默认true。`lifecycle=live`不作为下单或研究资格。四交易锁固定false；目录修正必须显示历史来源和解释，不改原研究结论。

旧openKey需兼容迁移及回滚设计，不在本文直接改schema/db。跨账户不合并、篮子分份守恒，未知账户/汇率/行业事实阻断新增风险，不隐藏原持仓。

D1已定先只读桥接再显式账户/数量份额。底层真实持仓身份为`userId/accountId/market/assetId/currency`，其下`allocationSliceId`必需；未拆分也建立whole slice。旧`positionLotOrBucket`不作可选隔离键，券商lot须有来源。分份合计不超过底层数量；未知身份unresolved，不猜账户、不静默合并。P2验隔离导出守恒/回滚，生产迁移仍另门。

## 6. 研究交接包与策略adapter

用户交接至少提供：

| 合同组 | 必需内容 |
|---|---|
| 身份 | program、strategyKey、releaseId、schemaVersion、原研究配置hash与runId |
| 权威 | checkpoint引用、明确accepted receipt、用户交接/允许接入的范围，不能只发路径 |
| 产物 | manifest与根hash、文件relative path/size/hash、来源/许可/数据时间及脱敏范围 |
| 结论 | 技术/经济/独立/前向/人工票分别记录；失败/截尾/blocked完整分母 |
| 消费 | 支持的read_result/compare/observe/manual_plan能力；合法account/market/currency |
| 再现与风险 | 复现入口、已知限制、生命周期/降级条件、禁止动作、原累计试验/曝光状态 |

接入`validate(identity/hash/path/compatibility) → read sealed → normalize → expose`；无合格包状态`awaiting_handoff`。路径不接受绝对路径/..、符号或硬链接逃逸、重签manifest伪造、缺父hash；校验规则不复制金融数据/不重算回测。

adapter最小接口：`describeCapabilities()`、`readRun(identity)`、`readEvidence(ref)`、`evaluateReadiness(accountSnapshot,release,policy)`、可选`buildManualPlan(validatedInput)`。没有后者则只读；不得fallback到旧策略。

QQQ/龙头/红利的实际reader接口由**用户交接后**与包一起冻结，不能现在声称已接入或发消息要求其开发者配合。

## 7. 人工确认、计划与事实的事务边界

已定D3：Agent可在scope内直接读、编辑不生效草稿及暂存材料；高危动作由Agent准备、人独立确认、Agent提交并读回。票绑定principal、委托主体、account、action、contentHash、expectedVersion、policy/qualification版本、expiry、nonce。Agent不能签发票；P3/P4须验证人类宿主/凭据/浏览器独立边界，同OS全权限shell、另一浏览器配置、loopback或`confirmed=true`均不是证明。未证独立性只关闭高危提交，不取消合法低风险能力；矩阵见PRD§6.0。

验证票、版本检查、消费票与对应业务写入必须原子；重放同idempotencyKey同内容读回原结果，异内容报冲突。若存储/业务服务暂时无法形成同事务，写流程保持blocked，不能先消费后猜是否成功。

`routes/portfolioExecution.ts`、`routes/tradeLedger.ts`、`routes/investmentWorkflow.ts`及两套MCP/ChatBox/后台写别名均须进入共同守卫。只保护新facade不算覆盖，未知写入口不发布。P3用两个独立连接证明100资金争用两个60请求，票、CAS、预留、事实及审计同事务回滚；P2纯守恒不代替并发证明。

风险预留必须单账户事务内串行核余额/在途/已有预留；超额反控60+60争用100只允许一笔。计划接受不生成成交；外部成交入账经去重/快照record_only/人工归因，对账异常单列。研发夹具DB与生产完全分离。

## 8. 页面、MCP与运行体验

页面和MCP复用同一facade DTO：`principal/account/basket/strategy/release/inputSnapshot/run/operation/asOf/qualification/decision/risk/evidence/confirmation/blockers/nextActions`。MCP只通过受限tool访问，账号由principal约束，不授任意SQL/文件路径。

长计算不进HTTP主线程，Operation只显示bounded进度与已完成产物，run读取不重算。缓存键包含principal/account/basket/strategyInstance/release/inputHash/policyVersion/assignmentVersion/qualificationVersion；读取、生成及提交时重核scope/暂停/过期/版本，通知仅加速失效。合法历史可读，新计划阻断，跨账户不复用；刷新失败不把旧时点标最新。取消/重启可恢复，不永久轮询，前端不自行算收益或资格。

主流程：资产确认→仓位/政策→研究或合格运行→人工计划决定→外部执行→对账→回测复盘。原专家URL保留，历史失败可折叠不可失踪。390/768/1440、键盘/焦点/对比度、热导航和真实错误恢复均验收。

## 9. 首批风险与拒绝条件

- Position旧身份和账户标签不等于新账户模型：执行已定D1，生产迁移另D门，不重选路线或默认大迁移。
- 三个在研owner未交接：只做generic契约，不访问其可变产物/抢写App。
- 多Agent共享文件冲突：共享App/schema/MCP/package/锁文件/注册表总控单写，任务先diff核所有权。
- 接收负向研究包可以展示，不允许因此把manual_planning改true。
- 数据缺失、票据缺失或适配不兼容返回blocked；不造mock成绩、默认本金或默认汇率。
- 生产恢复/部署、provider采集、holdout和资本始终另门；文档和开发接受均不授权。

## 10. H0保留与本版人工确认

H0已签，采用现有单体、B方案共用用例、独立sealed reader、只读桥接后显式份额及受限MCP/独立确认。研究只读槽位不强迫未成熟策略输出建议，三个用户策略只接受主动交接。

本版人工确认只审补齐字节、差量及P1合同，不重做H0选择或授权生产/数据/研究。本Goal不执行代码阶段；之后须精确准入及实施激活才可进入纯reader纵切。

## 11. P1物理边界与数据流

`用户交固定导出+包外授权+预期DTO → 总控核信任锚 → 原生Linux最小export → 隔离validate/reader → /work/verified.json → 新Node进程readback → H1人工只读核验`。

原隔离脚本不提供旧草案`/input`、`/toolchain`。P1使用同hash脚本的最小导出副本，其repo只有5目标文件、最小依赖及授权输入；包映射为`/repo/docs/p1-input/`，依赖为`/repo/backend/node_modules/`。不从完整原项目直接启动，不带其他研究、Prisma或秘密。本Goal没有真实包，不准备导出或运行入口。

[P1冻结合同](audits/platform-productization-2026-11-21/baseline-v1.3/P1_FROZEN_CONTRACT.md)定义字段、路径/链接/竞态、时钟及错误码。P1不注册业务、不建计划，任何原研究结论均返回`manualPlanningAllowed=false`和四锁false。合法负包可读，缺授权/坏包拒绝且不泄露payload。策略资格过期可在有效历史scope内读；消费授权过期则拒绝。P2–P5目标仍待各阶段精确合同，不冒称已可自动执行。
