# M3-R0/R1 工程审计：账户、双工作流与任务边界

2026-12-16，工作树静态抽查，HEAD 定位 `1268ecf8`。行号对应阅读时的文件，不证明工作树等于提交、M2 归档或运行版本。R0 记录现状与保护合同，R1 给出隔离迁移顺序。仅审计下列后端路径，未运行服务、任务、测试或研究，未查库。处置为建议，不是已改动、派工或发布。

**优先结论：先固定入口身份、读写副作用和中断语义，再拆服务。** 目前有两套账户表示、多种恢复策略和一个内存编排器。可以共用归一化和状态观测；不能按同名字段合账、把所有中断都重新排队，或把平台授权推定到旧接口。

## R0 逐文件证据

路径相对 `backend/src/`；下文 I = `services/investment-workflow/`，R = `services/review/`，A = `platform/account-context/`，S = `platform/strategy-release/`。每行末列为拟议处置与禁止丢失的行为。

### 数据访问与宿主

| 文件:行 | 观察 | 处置与保护 |
|---|---|---|
| `db/databaseUrl.ts:25,105` | 日志模式、URL 解析含默认文件 | 复用。隔离测试显式指定目标且先验真实路径，拒绝默认回落 |
| `db/prisma.ts:5-15` | 模块加载即构造共享客户端，初始化另有入口 | 适配。业务依赖显式注入客户端或事务；纯测试不导入启动树 |
| `db/sqliteWriterAdmission.ts:123,367,395` | 目录规范化和同步、异步准入 | 复用。保留目录身份、占用与不安全路径拒绝 |
| `db/sqliteWriterLock.ts:70` | 获取写锁 | 复用。准入不是持有权，禁止替其他持有者释放 |
| `db/sqliteWriterShutdown.ts:8,19`、`db/sqliteWriterRelease.ts:110` | 普通启动检查、关闭编排与断连后释放分层 | 复用。分别注入关闭、断连、释放失败；不可在业务 finally 无条件解锁 |
| `A/applicationHost.ts:15-42` | attach 校验已有表结构；只有 initialize_candidate 初始化并逐主体恢复 | 复用。缺表或结构不符不得自动建表；候选恢复不代表普通启动行为 |
| `A/normalRegistration.ts:37` | attached 且传入库才尝试挂载；runtime 可有空 application | 适配。能力、可观察来源与可写账户分开判定，不回落候选库 |
| `A/repository.ts:56,112-151` | 平台表独立 SQL；实体按主体、账户、种类、ID 参数绑定；特定历史种类拒绝异值覆盖，旧来源行另查 | 复用。不可把所有 put 视为不可变，也不能用新外部 ID 重记旧来源 |
| `A/repository.ts:152-193` | command 先占写位，按主体和命令键查旧结果，再比账户及请求哈希；校验非空预期版本，变更才增 revision，审计与命令同行事务 | 复用。保持幂等命中早于版本校验；过期版本、CAS 冲突、锁忙和业务拒绝分型 |
| `I/twoStrategyApplicationService.ts:195,5119` | snapshotReader 复用 tx；strategyBudgets 直接按主体查询上下文和预留 | 重构。把预算读取移入仓储且透传同一 tx；全账户风险汇总不能缩为当前令牌可见集合，输出仍按授权裁剪 |
| `services/allocation/allocationPolicyService.ts:418,442` | getCurrentPlan 内 upsert 派生敞口快照 | 重构。分离计算和持久化，迁移前标作可能写；不得当只读探针 |
| `services/position/positionService.ts:286`、`services/investment-policy/investmentPolicyService.ts:240` | 均调上述方法，后者 catch 后置空 | 适配。分别固定失败返回，区分无计划与依赖失败；保留估值时点和输入身份 |

### 账户与权限

| 文件:行 | 观察 | 处置与保护 |
|---|---|---|
| `index.ts:37-49,124-151` | 非回环绑定拒绝；普通、暂停、离线分支分开 | 复用。仅本地单用户、渠道账户固定；回环不等于资源授权 |
| `normalServer.ts:174-204` | 旧 REST、内部 MCP、平台组合、登录回调、可选公开 MCP 分别注册 | 适配。按入口列权限矩阵，不能靠一个插件覆盖全部 |
| `routes/auth.ts:13,43-49`、`utils/user.ts:6` | 密码校验后可签平台会话；ensureUser 可创建默认用户或显式允许的本地用户 | 复用登录，隔离建户副作用；用户存在不证明已登录 |
| `I/platformWorkflowComposition.ts:36,48,57` | 固定配置、模式和不同 grant 映射；汇集已知账户 | 复用。配置不符拒绝，账户清单不扩大个人权限 |
| `A/entryGuard.ts:11-67` | 会话有受信源、过期和注销；本地签发还要求本地 grant、回环、专用头 | 复用。测伪造来源、过期、注销、重复签发使旧会话失效 |
| `routes/platformWorkflow.ts:27,42`、`A/accountObservations.ts:7` | 路由取主体；授权函数校验 ID、账户集合与读写 scope | 复用。I/twoStrategyApplicationService.ts:191 已委托同一函数；保留服务层复核 |
| `mcp/portfolioHttp.ts:34`、`services/mcp/portfolioMcpAuthService.ts:140,160`、`mcp/publicPortfolioServer.ts:100,138,198` | HTTP Bearer 认证、工具 scope、主体用户读回分层 | 适配。分别测令牌、工具权限、平台映射和结果归属，不以公开工具权限替代平台写权 |
| `routes/operation.ts:283-293`、`services/operation/operationService.ts:1185,4038,4195` | 通用详情、重试、取消只传 ID；读取预期用户可选，重试从旧输入或任务取用户 | 优先重构。入口绑定可信本地主体，查询和状态变更同时约束归属；未静态证明全链隔离，也不推断已发生越权 |
| `I/accountScopeResolver.ts:47-89,177` | 标记解析返回渠道及账户键，篮子另解 | 适配。只作旧标记解释，不推导授权；未知、双渠道、跨篮子须有显式处理 |
| `I/investmentWorkflowService.ts:45-53,188-256,384` | 本地标记函数只返渠道；建议和确认均可 upsert，研究快照另写 | 重构。旧返回投影兼容后退役局部解析；建议不升格为确认，研究记录不并入事实 |
| `services/capture/screenshotCaptureService.ts:157,738,773` | 受限过滤与确认事务分开 | 复用。核对归属、来源、选中行及原子失败，不能以提取成功代替确认 |

### 工作流、任务与恢复

| 文件:行 | 观察 | 处置与保护 |
|---|---|---|
| `routes/dailyReview.ts:16,67,93-135,195-219` | 对账、仓位启动、LLM 重试、波动运行、版本激活及读回分别调用；多处请求用户缺省 default | 适配。入口统一绑定渠道，保留独立动作、原 ID 和拒绝码 |
| `A/currentAdviceConsumer.ts:36-86` | 读取器挂接、复盘范围和建议身份各自处理 | 复用。锁定授权范围、时点、输入身份，拒绝错用其他账户结果 |
| `R/alipayOneClickReviewService.ts:260,330-334,457,502,574,713` | inspect、事务内预检、启动、结束、重试与草案决定分开 | 适配。重试只针对原复盘；合成期间证据或有效期变化不得发布；保留风险冻结 |
| `R/volatilityWorkflowService.ts:311,327,373,481,615,647` | 普通和读作用域对账、运行、重锚决定、受限结算准备、结果查询 | 适配。只读检查不得隐式启动；partial、待对账、草案有效性独立回报 |
| `R/dailyReviewWorkflowService.ts:86`、`R/dailyReviewService.ts:1938,1953` | 工作流视图和复盘读取支持预期用户 | 复用。对外适配器必须传归属，同 ID 核对任务与最终草案 |
| `workflow/router.ts:53,186,247-264` | 执行记录在进程 Map，取消可下传 Operation | 评估退役内存状态作为权威来源。先盘点模板消费者、父子关联和重启行为，不能按名称替换正式双工作流 |
| `db/taskRecoveryMode.ts:62,113,133,155-164` | 暂停标记、归档、执行与指定派发检查 | 复用。暂停、隔离、未知效果不得走普通重试；历史恢复入口不因去重移除 |
| `normalServer.ts:215-251` | 监听前依次调用三类恢复；随后启动调度器 | 复用顺序。恢复返回计数不表示异步子任务成功；测试不得导入真实启动器 |
| `services/operation/operationService.ts:786-922,3106,3151,3961-4038,4195` | 认领、完成、失败、取消和进度使用租约相关方法；启动过期与恢复各写一份类型清单 | 重构为按类型声明的恢复策略。普通启动传 12 小时、取 2；旧项批量标失败不受取 2 限制，窗口内排除已请求取消者；手动重试仅 failed/cancelled/partial |
| `R/dailyReviewService.ts:2081` | 暂停返回；最多取 10 个排队或运行中复盘。类型和用户匹配且含字符串 currentAdviceIdentity 时记中断失败，其余排微任务 | 适配。保留分支；缺关联、错用户、坏输入落入其他分支的风险须专项验证，未知效果禁止自动重放 |
| `services/mcp/portfolioWorkflowFacade.ts:190-223,297-325` | 独立复盘类型，最多取 10，延时认领、租约心跳、按用户和类型读回 | 重构。扫描过滤 cancelRequested，认领谓词未重复该条件；构造扫描后取消竞态，断言不产生新子任务，不据此断言实际重复执行 |
| `I/twoStrategyApplicationService.ts:3302-3332,4305-4339,4786,5648-5656` | V1/V2 分派、哈希和确认校验；候选恢复将未完 run 标 RUN_INTERRUPTED_NO_REPLAY，写权限另做过期维护；撤销检查预留与外部状态 | 拆分命令校验、预留维护、运行调度；不迁入通用自动重试。保留 V1 拒绝新上下文、V2 独立版本规则及关闭时清定时器 |

### 策略与去重

| 文件:行 | 观察 | 处置与保护 |
|---|---|---|
| `I/assetStrategyAssignmentService.ts:55`、`I/rotationVolatilityStrategyService.ts:69`、`I/investmentWorkflowService.ts:45`、`I/accountScopeResolver.ts:85` | 四处均 trim、转大写、去 SH/SZ/BJ/SS 后缀，最后一处正则另有 i | 提取无存储依赖纯函数，旧导出先转发再退役副本；保留前导零、未知后缀及原始标识，不用归一值单独合并资产 |
| `I/strategyAssignmentResolver.ts:40-46,119,230,279,451` | 显式冲突、旧分配歧义、篮子要求、代码匹配形式与重复暴露 | 复用纯解析；匹配变体不是简单去后缀，冲突不降级为推荐 |
| `A/industryEtfAdapter.ts:123-138`、`A/volatilityAdapter.ts:440,470,793` | 分账户证据及冲突集合、旧计划来源过滤和父单/批次占用 | 适配。来源互斥、父单配对、批次数量守恒，旧计划不能凭归一化获得现行资格 |
| `services/strategy/gridStrategyService.ts:231-301,459,536-555` | 市场规则、方向舍入、数量分摊、收盘、验证和激活 | 复用纯计算；版本激活单独确认并保留事务 |
| `R/volatilityDraftSafetyService.ts:31,121` | 单草案收口与组合预算分层 | 复用两层，逐项通过不能替代总预算、核心仓和在途约束 |
| `S/reader.ts:8-24`、`S/validate.ts:24`、`S/readiness.ts:3` | 读取先验证、构造 DTO、比对投影并复核未变；另有独占发布；validate 的 hash 是格式断言 | 复用只读合同，区分消费授权和资格过期；不接发布。勿与 `A/contracts.ts:114` 的摘要计算或 `I/investmentWorkflowService.ts:34` 的序列化按名称合并 |

## R1 责任队列与迁移验收

以下均待实施授权。只用隔离合成夹具、固定钟、假调度器和独立临时库，禁连真实服务、供应商和生产路径。新旧版本分别从相同初始夹具运行，比较脱敏 DTO、错误码、身份、状态序列、写集合和审计条数；不双写。故意收紧的拒绝须单列预期差异。

| 顺序 / 主责 | 最小验证与放行条件 |
|---|---|
| 1 平台工程负责人，账户与权限 | 先冻结接口和副作用矩阵。两主体同资源名、同主体两渠道、只读令牌、过期会话、错来源、缺 grant；详情/取消/重试/结果均不得越界，拒绝不产生业务写。普通 attach 缺表不建库；派生写与纯读分别计数 |
| 2 平台数据访问负责人 | 同键同请求返原结果且审计一次；同键跨账户或改载荷冲突；并发旧版本仅一方成功，实体写后故障全回滚。历史异值拒绝，写锁争用不抢占，断连异常保留证据 |
| 3 平台任务负责人 | 固定时钟测窗口前/等于/后、批量上限、有效/过期租约、双认领、旧令牌迟到、取消竞态、暂停、重复启动。分四类断言恢复动作与子任务次数；内存父记录丢失不得触发补跑 |
| 4 仓位负责人、波动负责人各验本域，平台负责人独占共享文件 | 仓位验确认时界、数据漂移、历史与现行隔离；波动验在途、父子配对、核心仓、费用预算和收盘失效。按同一任务/复盘 ID 对齐最终状态、阻断原因与草案，拒绝也保留证据 |
| 5 工程策略接口负责人 | 四套归一函数差分覆盖空值、大小写、空格、后缀与前导零；渠道标记覆盖冲突、未知、标签及篮子。封存投影篡改和过期必须可辨；不做经济试验 |
| 6 平台负责人复核，L0 收口 | 仅在调用方、导出、持久化旧记录和恢复依赖盘清，兼容回归及隔离回退通过后退役副本。失败即停该项，撤回适配接线，保留旧读器、失败证据和未决任务；不得借回滚重放或覆盖事实 |

**现有测试线索（只读，未执行）：** `backend/src/routes/operationHoldingsHistory.test.ts:7` 仅覆盖特定刷新入口，不能替通用任务归属背书；`backend/src/services/review/alipayOneClickRetryFreshness.test.ts:269,325,396,429` 覆盖重试、证据变化、确认时界与归属；工作树 `backend/tests/m3r0-volatility.test.ts:57-153` 有草案边界用例，不证明整条工作流通过。

**缺口：** 尚无本轮运行证据、生产映射或迁移回退实测；未穷举前端、内部 MCP、离线恢复脚本、全部调度器及历史外部调用方。工程负责人先补入口到写点的调用清单和上述负例，双工作流负责人核对各自合同后再判断可退役范围。未授权删接口、改表、启动 M5 或改变交易权限。
