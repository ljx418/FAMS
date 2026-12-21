# E48 · 真实入口、合成资料，分开验 H 与 V

[早期回执](evidence.json) 对应组合版 H5 + UI6。沿用 H4 的 3 个 observation 场景、启动方式和身份负例，
未添加建议来源、交易台账、外部模型或真实账户。仅对 H（启动与同 ID 读回）和明确拒绝签收，不代表生产通过。

| 检查 | 结果 | 尚缺 |
| --- | --- | --- |
| 启动 | Prisma 五表初始只缺互斥行；经既有合成初始化、关闭、重新附加后，三个服务均正常启动和退出，锁释放。既有 buy 各读回一次，无变化。 | 不是切换时接管及排空 |
| 身份 | 每个场景 4 个错身份请求、缺渠道和错主体均 403，已核数据版本、表计数及内容。 | 不扩大真实访问范围 |
| 同花顺 H | 对账、首次、确认、同键复用、改约束依次 200/200/200/200/409。第三次 POST 给出期望值；独立核对详情、流程、HTML 页眉和两行主体。首次确认新增一份复盘、一份操作。 | 异步结算的表增量单列。不能以 completed 证明有合法草案。 |
| 同花顺 V | `VOL_FACTS_REQUIRED`。在 r4VolReport.ts:75–78、:163，先验对账和报告阻塞，再调用台账。 | 逐项拆解；未证明抵达后面的父成交、日历与跨批分支。 |
| 支付宝 | 绑定的两格均预检 200、不可运行，首次和重复共四次 409、未开始、无 ID、未改变合成库。 | currentAdvice.ts:32–46 要求唯一有效的 legacyAdviceBinding，观察源不等于事实授权；alipayOneClickReviewService.ts:268 另要求严格模型。 |

## 支付宝绑定与空计划差分

[Q8 审计摘要](mapping-evidence.json) · [准备驱动](mapping.mjs) · [复核](verify.mjs)。合成、断网、临时账本；不代表生产缺表。无模型调用，不把预检或拒绝当零操作通过。三次仅在首格比较以下差异：

| 原始管道 | 账户来源和表 | 预检第一阻断 |
| --- | --- | --- |
| [e5a9a2fd](../release/acceptance.json) | 原观察两户，99 表，不提供建议账户对应关系 | ADVICE_ACCOUNT_BINDING_UNPROVEN |
| 860fa206 | 观察 + 只读 record_facts，99 表 | CURRENT_ADVICE_CONSUMER_NOT_READY |
| ae7daf95 | 同口径新观察和绑定，正式初始化 4 张空表后共 103 表 | CURRENT_ADVICE_ACTIVE_PLAN_REQUIRED |

三组同时保留 strict_llm_unavailable。第二格仅有支付宝观察、未加建议绑定，仍为原错；第三格错主体 403。每组已绑定渠道的两格各自首次和重复均 409、未启动、无操作与业务 ID；逐项核表、内容摘要和 data_version 不变。H 独立正常，V 仍被拒。**零写只指拒绝请求，不含事先建表和 H 的合成业务写入。**

- 只从该次 cap-alipay、采集用户、manifest.json 摘要生成映射，时效不超过 15 分钟。沿用附加模式的正式只读挂载，正常 loadNormalSources 解析；不改变旧证明时间，不增加策略、执行、资金、市场或资格授权。
- 安装层 currentAdviceReadKernel.js:639–642 调 getActiveRowUsing；portfolioAllocationPlanService.ts:482–491 直接读版本表。在第三组建表前实测 P2010 指向缺失的 PortfolioAllocationPlanVersion。alipayOneClickReviewService.ts:64–68 把非业务异常归入通用错误。调用同一服务的 ensureStorage 后验查询为空，四张表均为空；没有补造 active 行。建议将空库初始化作为可弃合成环境准备，**不得把 DDL 放入只读预检**。
- [Q8 回归](../release/README.md#同版功能验收) 069 的旧 R4 计划含 tradeAdvice，不含 currentAdviceBinding，正式内核仍拒绝。057、058、070 仅证明固定时点的合成链；不能平移日期或用 reference_only 代当期。正式链还需要同户有效策略、过渡阶段、实际净到账和来源证据，经应用预览、保存并读回当期建议，且严格模型可用。后者受隔离边界限制，不能因注册一个桩就放行。

复查：从本目录运行 `node mapping.mjs "$W" mapping-NN mapping` 或末参 `storage` 到新空目的地。保持 [Q8 入口](../release/README.md#同版功能验收) 的原围栏，用对应 11 件工具只读挂载、原隔离命令中的脚本换为 attached-mapping.mjs。mapping-02 在运行前发现转义错误，未启动；实际为 mapping-01 和 mapping-03。用相应 Q8_MAPPING 或 Q8_STORAGE 作为 P，执行 `node verify.mjs "$PIPE" "$P"`、`E48_PROFILE="$P" E48_H6_LOG="$PIPE" node --test verify.test.mjs`。两个原档各 12/12，新档各 16/16；不接受误选版本、跨组、写挂载、额外授权、过度证明。

### 逐表复判修正（2026-12-21）

旧判据只查确认、完成时两张主表各增 1 行，没有充分核对其他表和原始前后快照。以 Q8 的内存副本分别添加非预期写入、篡改最终行数、抹去完整采集标记或摘要，旧工具会误收。未修改原回执或数据库。

[复核器](verify.mjs)现从前后快照重算全表净增，核实各次操作的数据版本和摘要与对应快照一致。**限此隔离观察场景**：确认 POST 增 DailyReviewRun、Operation 各 1；异步完成后的累计净增还含 Advice、AdviceInputSnapshot、Alert 各 1 和 ProviderHealth 4，共 6 表 9 行。重用、改约束及投影读取须对应完成后的同一快照且未写。不能据此推断正常交易流程的写集合，也不证明写入期间每个单元格的变化。

按上方命令复核原始 G6、Q8、Q8_MAPPING、Q8_STORAGE，分别 22、22、26、26 项通过，含拒绝反例。文件数、字节、摘要、行表分版核实；旧样本仅改行表标记仍拒绝。

## 再次运行前先看什么

`node diagnose.mjs "$W"` 仅读取 Q8 的精确清单和 12 个安装模块，以及原始脱敏回执。W 指保留的隔离工程根。输出 `observed` 是历史运行结果；`sourceOnly` 是相同清单下的文件、SHA-256 和代码行，不是服务执行凭证。退出 0 只表示校对成功。无法找到原材料或版本不符则不能复核。**不是新增人审或每次运行的前置服务**。

`node diagnose.mjs "$W" K11` 只读版本 `2be785a9`，`observed` 核对[第 11 批三格](k11-observation.json)，`differentials` 核对[两份独立对照](k11-differentials.json)。按驱动摘要和管道原文重算，不用旧版业务结果填补本批。原始材料留在私有根。

**K11 第 11 批** `e5264b5c`：为核新详情读取器，使用同一份非空合成历史及新确认，未重做空库初始化试验。3 个服务正常退出，12 次错身份拒绝、3 次历史读回；同花顺 H 首次确认新增一份复盘和一份操作，最终六表九行；同键复用与异约束拒绝无额外写入，三投影一致。V 为 `VOL_FACTS_REQUIRED`，支付宝为 `ADVICE_ACCOUNT_BINDING_UNPROVEN` 与 `strict_llm_unavailable`，四次拒绝均未启动。该版没有走到 Q8 的后续空计划分支。`E48_PROFILE=K11 E48_H6_LOG="$PIPE" node --test verify.test.mjs` 22/22。无交易、无生产运行、无真实模型。

<a id="k11"></a>

**K11 后续实测（2026-12-21）。** 同一候选分别启动新的可弃合成账本，无外网、交易或真实用户资料。两个入口的对照不能拼成同一次双路成功。

| 受控运行 | 验证到的变化 | 尚未验证 |
| --- | --- | --- |
| 14 · `695cf7a0` | 复用 `mapping-03` 的 11 件工具（驱动 `c9adcc55`）。首格挂载只读 `record_facts`，由服务在预检前初始化 4 张空表，99 → 103。首格已到 `CURRENT_ADVICE_ACTIVE_PLAN_REQUIRED`；另一格未绑仍为 `ADVICE_ACCOUNT_BINDING_UNPROVEN`。两格仍有 `strict_llm_unavailable`，四次 409，零额外写入，错主体 403。 | 未获得规划资格，未构造计划或调用模型；拒绝不是策略决定的零操作。 |
| 15 · `c28020dd` | 复用[固定文件负对照](VOL.md)的驱动 `6f2d2bbb`，只跑双渠道格。文件只读，七项条件通过，V 明确拒绝 `VOL_NO_ACTIVE_DRAFT`，零可操作草案、无放行。 | 2030 年文件不是现行政策，不改日期。未进入台账、日历、开盘和净成交；也未据此推断生产缺件。 |

复查：以 `E48_PROFILE=K11_STORAGE` 或 `K11_VOL_FIXED` 分别指定第 14、15 批的 `E48_H6_LOG` 再运行 `node --test verify.test.mjs`。两档 27/27、30/30。连同 K11 首轮、Q8 三档、G6，共七档 180/180。旧工具的阶段名含 q8 只指夹具名称；版本按后端、前端及清单摘要独立核。14、15 批新增 72、52 KiB，单元退出 0、交换峰值零。S+E 共 140,484 KiB，原 6,072 KiB 余量未动。

| 流程 | 已观察到 | 有哪些变化才值得继续 |
| --- | --- | --- |
| 支付宝（Q8） | 三类前置逐项推进到空表无当期计划；每组 4 次明确拒绝，零额外写入。 | 不重复建表。用同一主体的有效事实、估值、过渡政策及未退役的对应永久组合实例；阶段与所选阶段相同，核策略资格、发布资料、净到账与时效后走预览和确认保存，再读回当期建议。另需获准的严格模型环境。 |
| 同花顺（Q8） | H 确认后同 ID 三投影与幂等成立，V 拒绝 `VOL_FACTS_REQUIRED`。 | 同版启动根需带确切交接文件和合法在用配置；用有效行情与安全条件生成非空草案。只读 G6 的 [V 对照](VOL.md) 说明为什么不能把文件就绪等同于有草案。 |
| 同花顺（后续分支，非已达） | 未验证当前交易时段与跨批。 | `r4VolLedger.js:175,178` 读取已核日历并检查当前时段，随后校验现金政策、当周开盘及执行凭据，再查唯一父订单、净成交与超配。不改时钟，不移用历史父成交，不补造草案。 |

**安装目录内的关键差别**。Q8 复盘两个入口来自 history-01 增量，其余十个被检模块来自基础 build.ready。`twoStrategyApplicationService.js:6287` 从 dist 动态加载 `currentAdviceReadKernel.js`：预览核有效实例和阶段（560），之后核证据（576）；读取检查 active.plan.currentAdviceBinding（665–667）。`platformWorkflowComposition.js:111` 不向正常加载器传 syntheticControl，`normalSources.js:753,370` 因此要求正式规划来源为 authorized_original。不能把固定时期样本标为正式来源。即便计划完备，`alipayOneClickReviewService.js:289` 的严格模型要求仍独立成立。无操作可以是有依据的策略结果，未启动不是这种结果。

同花顺有两种配置路径：正式激活的网格配置，或按标的解析文件中的防御配置。二者不能由“查到 0 条激活”单独推断。空配置会走观察回退（`dailyReviewService.js:1133`），防御路径检查行情时效（1237）。测试文件 positions 为空且无符合条件的策略，不能证明当前业务具备非空草案。这里没有授权引入外部行情、模型、策略资格或交易。

## 复核

1. 以固定 H4 工具和原 E48 工具为只读输入：`node prepare.mjs "$H4" "$TOOLS" "$NEW_EXTRAS"`。
   对照回执的工具摘要，只在独占工程副本补入这四件，若观察器已在，核对字节后复用。不得覆盖旧件。
2. 沿用[组合版入口](../regression/README.md)和原重项控制器，传
   `-- node --import tsx /work/e48-tools/plan-a-attached-g6.mjs probe`。仅私有临时盘、无外网、
   关闭调度与模型。三格都在同一测试根读写这个合成库；退出后独立核对进程、资源和锁。
3. 在授权证据位置运行 `node verify.mjs "$LOG"` 及 `E48_H6_LOG="$LOG" node --test verify.test.mjs`。
   禁止提交原日志。复判器只识别该输入及其预期拒绝，不适合验其他业务结果。
   保留 H4-02 首次失败；修正计数与布尔判据混用，并用独立形态摘要替代旧 DDL 字符串比较。
   新版观察在同一只读连接逐次核对 99 张表，不把只比较行数或一次成功 GET 当作无写证明。
