# FAMS 五策略统一研究晋级路径与开发门禁

> 文档类型：研究晋级合同与后续开发指南  
> 状态：规划基线；不构成研究执行、生产部署或交易授权  
> 版本：v1.0  
> 日期：2026-11-17

协作执行遵守[三级协作规范](FAMS_RESEARCH_DEVELOPMENT_ORCHESTRATION.md)：QQQ人工门后再激活统一调度；龙头由用户直接监督，其[模块交接设计](LEADER_POLICY_MODULE_DEVELOPMENT_HANDOFF.md)沿1278阶段1–7，不因统一Gate映射而产生新的尝试或研究授权。

后续新Campaign按[六里程碑与Agent分工](FAMS_NEXT_STAGE_GATED_CAMPAIGN_PLAN.md)组织完整成果：每开发阶段人工验收、关键路线预先人工决策；最终集中验收不代替中间人工门。研究Gate和产品里程碑不可互相冒充，不为每个内部工作包新增Goal。

## 1. 目的

本文件定义永久组合、QQQ、A股行业ETF、A股龙头和红利低波的统一晋级语言。它解决四类长期混淆：

- 页面和代码完成不等于策略有效；
- 历史表现好不等于独立验证通过；
- 影子运行稳定不等于存在 alpha；
- 人工建议可用不等于正式交易或自动下单可用。

每条策略必须按自身证据逐门通过。账户之间可以共享产品组件，但不得共享研究资格。

## 2. 统一状态机

| Gate | 状态 | 必须回答的问题 | 允许的产品能力 | 禁止声明 |
|---|---|---|---|---|
| G0 | `concept_registered` | 策略解决什么问题、属于哪个账户和篮子？ | 目录占位、规格展示 | 已研究、可建议 |
| G1 | `contract_frozen` | 假设、数据、基准、成本、失败条件是否预注册？ | 启动隔离研究候选 | 有效、盈利 |
| G2 | `data_qualified` | 数据是否点时可得、可重放、口径和用途明确？ | 执行冻结回测 | 正式数据或交易级数据，除非另有门限 |
| G3 | `historical_diagnostic` | 实现正确吗，历史上发生了什么？ | 展示诊断结果 | 独立验证、未来有效 |
| G4 | `independent_validation_passed` | 未参与选择的证据是否通过冻结门槛？ | 进入影子准备 | 实盘就绪、自动交易 |
| G5 | `forward_shadow_passed` | 不调参的前向运行是否稳定、可解释、可恢复？ | 人工建议候选 | alpha 已证明，除非 G4 已独立证明 |
| G6 | `eligible_for_manual_planning` | 建议是否绑定账户事实、版本、风险和过期时间？ | 生成人工计划并由用户执行 | 创建订单、自动执行 |
| G7 | `operational_release_ready` | 产品、审计、恢复、人工验收是否完整？ | 发布只读与人工建议产品 | 正式交易解锁 |
| G8 | `formal_trading_eligible` | 是否有独立生产授权、执行隔离、签核和回滚？ | 仅按单独生产合同允许 | 任何超出精确授权的动作 |

G8 不属于当前五策略产品化路线的默认目标。

## 3. 每个 Gate 的硬验收

### G0：概念登记

必须落盘：

- `strategyKey`、账户、市场、币种、投资周期和目标用户；
- 资产 universe 和禁止资产；
- 策略要解决的决策、输出形式和非目标；
- 与已有策略的重叠、替代或互补关系。

反例：把“同花顺账户”当成一种策略，或让同一持仓同时归两个激活篮子。

### G1：研究合同冻结

必须冻结：

- 可证伪假设和 thesis breaker；
- 开发、验证、holdout 和前向窗口；
- 基准、收益口径、费用、税、滑点、成交时点；
- 候选数、参数数和累计试验账本；
- 唯一实现 owner、C0/R1 预算和终态。

失败条件：在看到结果后更换门槛、增加候选或改变基准但不登记为新研究。

### G2：数据资格

每个输入必须有 provider、instrument、用途、币种、时区、调整语义、版本、hash、覆盖、known missing 和 lineage。公司行动必须区分拆股、现金分红、登记、除权和付款。

至少一个正向和一个 falsifying fixture；数据不足必须 `BLOCKED_EXTERNAL`，不得填补、插值或把候选源描述为正式源。

### G3：历史诊断

必须交付：

- 订单/意图、成交、持仓、现金、费用和公司行动的独立重建；
- CAGR、累计收益、最大回撤、水下期、换手和基准差；
- 多起点或时间敏感性；
- 失败、无交易、截尾、缺数据的完整分母；
- 确定性重放和不可变证据包。

G3 可以接受负向结果。负向接受表示研究问题已被诚实回答，不表示策略晋级。

### G4：独立验证

- 验证数据不得参与参数、universe、基准或门槛选择；
- 只运行预注册候选，失败不得在同一样本上替换挑战者；
- 同时报告收益、风险、稳健性、成本敏感性和 multiple-testing 指标；
- 通过规则必须是合取，不得用一项亮点抵消硬失败。

### G5：前向影子

- 参数和 release hash 冻结；
- 每个交易日记录输入快照、信号、预期动作、未执行原因和次日可核事实；
- 至少 20 个有效交易日，默认目标 40 个；不足只报告进度；
- 预注册 breaker 触发即停止，不允许边运行边调参；
- 影子任务不得读写生产仓位和订单表。

### G6：人工计划

- 建议绑定 `accountSnapshotId + basketId + releaseId + dataAsOf + evidenceRefs`；
- 明确仓位上限、止损/失效条件、现金约束、建议有效期和人工确认；
- 只输出计划草案或观察项，不调用券商、不创建订单；
- 账户事实陈旧、策略未晋级或数据异常时 fail closed。

### G7：产品发布

- REST、MCP、ChatBox 和页面读取相同 sealed result；
- 技术状态、研究状态和权限状态分开显示；
- 冷/热启动、缓存、取消、错误恢复和响应式验收通过；
- 人工验收记录 expected/actual、截图、reviewer 和结论；
- 发布后仍保持四个交易锁为 false。

## 4. 五策略具体晋级路线

### 4.1 永久组合：G6 已具备，目标 G7

**当前判定**：`eligible_for_manual_planning`。软件链已接受，真实账户仍为 `research_manual_only`。

**下一门限**

1. 以永久组合作为统一人工计划 reference implementation；
2. 新鲜支付宝快照进入后，验证持仓、在途、开放份额、费率和到账；
3. 生成计划、人工执行、回填执行事实、核对偏差；
4. 完成集中人工验收后晋级 G7 只读/人工计划产品。

**不得等待的非必要项**：无需重新发明 alpha；永久组合是政策型资产配置，不应强行使用选股策略的胜率门槛。

**失败/降级**：账户事实不完整、费率/到账不明或计划 hash 漂移时退回 G6 blocked，不修改策略规则规避阻断。

### 4.2 A股行业ETF：G3 已完成，目标 G4 -> G5 -> G6

**当前判定**：`historical_candidate`，不是稳定盈利策略。

**G4 前必须补齐**

- 冻结 12 ETF 或正式点时 universe 生成规则；
- 冻结 RRG、均线、MACD、成交量、波动、加仓和退出参数；
- 冻结沪深300风险门、交易时点、费用、滑点和基准；
- 选择未参与参数形成的独立窗口；
- 报告年化目标未达成这一既有事实，不降低门槛。

**G5 验收**

- 20/40 日纸面影子；
- 100% 信号有输入快照和后续可核结果；
- 无未来数据、无同日提前执行、无篮子现金重复占用；
- 实际可交易性和滑点偏差在冻结范围内。

**G6 验收**：只对已确认归属 `industry_etf_rotation_cn` 的同花顺持仓生成人工计划，并执行账户级 70%/15% 等冻结仓位门。

### 4.3 红利低波：G4 挑战失败；当前走 G5 运行资格路线

**当前判定**：U2 为研究基线，X2Q 已退休；C1T 工程准备完成，下一门是前向 collector 授权。

**允许路线 A：运行资格**

1. 不改 C1T 参数和候选定义；
2. 启动独立 forward collector；
3. 收集 20/40 有效 session；
4. 验证数据、信号、恢复、breaker 和人工解释；
5. 只能得出 `operational_shadow_passed` 或 `eligible_for_manual_planning`，不得写“独立 alpha 已通过”。

**允许路线 B：新 alpha 研究**

- 提出不由 Stage 10..17 失败结果反向设计的新假设；
- 使用新的独立证据域；
- 新建累计试验账本并重新走 G1-G4；
- 不能复活、改名或轻调 X2Q。

**硬失败**：影子回撤超过 5%、影子收益低于 -3%、连续两个快照缺失或数据身份漂移时按冻结 breaker 停止。

### 4.4 A股龙头：旧 C4 终止于 G3 负向；新路线 G1 已接受

**旧路线**：`CLOSED_NEGATIVE_ARCHIVED`，不再晋级。

**新路线 G1**

- 策略名：`equity_leader_policy_cycle_cn`；
- 周期：十二五、十三五、十四五、十五五已发生部分；
- 每周期只使用当时可得政策和公司事实更新候选池；
- 本金连续，不按周期重置；
- 比较永久组合，预注册 10% 年化、20% 最大回撤和超额门槛；
- 只允许一个候选，不将旧 C4 参数带入。

上述研究主计划和阶段 1 文档已经接受；唯一当前状态为 `POLICY_RESEARCH_PLAN_ACCEPTED_DATA_FEASIBILITY_NEXT`。下一步不是运行回测，而是激活阶段 2 精确数据可行性合同。

**G2 Gap**

- PIT 政策文件和 A100 历史成员；
- 分红、配股、送转、上市和支付事件；
- 开盘参考、税、碎股和资金冻结；
- 先证明政策原文、四时点母集、12 家公司 PIT 代表链、早期基准小样和独立证据域可得；
- 通过数据可行性后，再冻结新 release 的 runner、跨进程恢复和会计反控。较早 runner 工程不能自动升格为本路线输入资格。

**G3-G5**：在数据资格后才允许一次十年诊断；通过开发门后再使用独立窗口和前向影子。失败则归档，不以“政策周期”名义无限新增因子。

### 4.5 QQQ：产品 G7 技术面已完成；研究仍在 G2/G3 间受阻

**当前判定**：`readonly_product_ready` 与 `strategy_qualified` 必须分开。现有页面可体验，正式 F/QQQ1/QQQ2 仍 false。

**G2 待审候选路线**

以下步骤来自 591 的可审阅实施方案，不是当前执行授权。开始前仍须由 QQQ 最新 checkpoint 冻结精确合同、owner、输入 hash、网络/字节预算和尝试预算。

1. 使用 HF 固定 revision `8b68b07b094cdf156bb317b94d466bfe16eca98a`；
2. 在 research sandbox 中以固定 reader 验 footer、row group、QQQ/SPY 实际成员和最小日期切片；
3. 验 raw/split-adjusted/total-return 语义及公司行动，Range 仅声明实际切片 hash；
4. 免费主路线失败后停止；只有用户另行授权 19.99 美元，才进入 EODHD Historian 单月备选；
5. 不再并列搜索第三批 provider。

**G3/G4 固定重测**

- 输入资格通过后执行原 13 profiles；
- 先独立重建 Q0，再串行执行其余策略；
- 不增臂、不调参、不换源选择好结果；
- 2016..2025 是已暴露验证候选，不得冒称 pristine holdout；
- 原三趋势变体中位 CAGR 低于 Q0 的事实必须保留。

**晋级决策**：若没有候选通过独立门，QQQ 产品保持指数研究和基准诊断工具，不生成策略建议。这是有效产品结论，不是失败页面。

## 5. 策略间共同组合门

单策略通过 G6 后，还必须通过账户组合门，才能进入用户的人工计划：

1. **归属唯一**：每个持仓在一个时间点只有一个激活篮子 owner；
2. **账户现金守恒**：策略建议合计不能超过对应账户可用现金；
3. **硬上限**：账户、篮子、策略、标的和行业上限均使用最严格值；
4. **跨策略暴露**：同一经济敞口跨 ETF/个股重复时告警，不静默抵消；
5. **币种真实**：港美股和人民币账户分开核算；汇率未知时禁止伪造总收益；
6. **建议冲突**：两个策略对同一标的给出相反建议时，不自动择优，进入人工冲突队列；
7. **时效**：任何建议超过 release 定义的 TTL 后失效。

## 6. 每次晋级所需证据包

```text
stage-plan.md
frozen-contract.json
input-manifest.json
attempt-ledger.json
data-qualification.json
run-manifest.json
metrics.json
negative-controls.json
prd-traceability.json
independent-review.md
acceptance-receipt.json
human-checklist.html        # 仅需要人工门时
```

`acceptance-receipt.json` 至少包含：

```json
{
  "strategyKey": "...",
  "releaseId": "...",
  "accountScope": "...",
  "fromGate": "Gx",
  "toGate": "Gy",
  "verdict": "ACCEPTED|CORRECTIVE_R1|BLOCKED_EXTERNAL|INCIDENT|REJECTED",
  "inputHashes": [],
  "artifactHashes": [],
  "mandatoryTests": [],
  "knownLimitations": [],
  "forbiddenActionsNotPerformed": [],
  "nextGate": "..."
}
```

报告自身声称 `passed` 不是证据。semantic validator 必须核文件存在、hash、输入身份、阶段顺序、唯一 gate、状态一致和禁止动作。

## 7. 开发执行顺序

推荐顺序按价值、依赖和风险安排：

1. **统一身份与状态**：三账户、五策略、篮子、release 和 legacy ID；
2. **永久组合 G7 收口**：形成可复用人工计划外壳；
3. **ETF G4/G5**：冻结合同、独立验证、前向影子；
4. **红利低波 G5**：仅启动 C1T collector 和运行资格影子；
5. **QQQ G2/G3**：完成唯一数据路线和固定重测；
6. **龙头 G1/G2**：完成新政策周期策略和事实闭包；
7. **统一回测与人工建议**：只接入实际通过对应门限的 release；
8. **集中人工验收**：最后一次性核验三账户五策略用户路径。

可安全并行的只有不重叠组件和只读审查。不得让多个 Agent 修改同一 adapter、同一策略合同或同一可变数据库。

## 8. 集中人工验收场景

### H1 支付宝永久组合

导入/确认账户事实 -> 查看目标差额 -> 生成人工迁移计划 -> 回填执行/未执行 -> 核对计划版本和组合变化。

### H2 同花顺 ETF

确认 ETF 篮子 -> 查看冻结 release 和数据日期 -> 查看最新影子信号 -> 检查仓位上限和未成交原因 -> 不创建订单。

### H3 同花顺红利低波

查看 U2/C1T 状态 -> 明确 X2Q 已退休 -> 查看 forward session 进度和 breaker -> 未满门限时不得生成晋级建议。

### H4 同花顺龙头

查看旧 C4 负向归档 -> 查看新政策周期进度 -> 数据/runner 未合格时页面只显示 Gap，不显示策略收益建议。

### H5 港美股 QQQ

查看条件十年回放 -> 查看数据资格和 blocked 分母 -> 核对 Q0 与候选 -> 若候选未通过，只展示研究结论，不生成策略建议。

### H6 跨账户治理

同标的跨账户、同账户多篮子、币种缺失、建议冲突、陈旧数据和超仓位上限分别触发正确告警；任何场景均不能创建外部订单。

## 9. 停止与打回规则

- 数据或凭据缺失：`BLOCKED_EXTERNAL`，暂停受影响策略，继续非重叠工作；
- 生产完整性不确定：`INCIDENT`，停止受影响生产活动；
- 冻结合同遗漏必需行为：记录一次 `contract_gap` 后更新合同；
- C0 未通过：只允许一次完整 `R1`；R1 后仍失败由 Codex 接管或以实质不同目标建立新阶段；
- 研究硬门失败：接受负向结果并归档，不自动发明下一策略；
- 任何交易锁变为 true：整个产品化验收 hard fail。

## 10. 与各策略当前检查点的对应

| 策略 | 当前统一 Gate | 当前权威状态 | 下一动作 |
|---|---|---|---|
| 永久组合 | G6 | 软件验收通过，`research_manual_only` | 人工闭环与统一工作台 G7 |
| A股ETF | G3 | 历史候选，年化目标失败 | 冻结独立验证和 forward shadow |
| 红利低波 | G4 失败／G5 准备 | X2Q 退休，C1T provider 边界接受 | 授权并冻结 forward collector |
| A股龙头 | 旧 G3 负向；新 G1 已接受 | C4 归档，政策周期主计划已接受 | 激活阶段 2 数据可行性合同 |
| QQQ | 产品 G7；研究 G2 blocked | 页面上线，正式数据/策略资格 false | HF 最小物理闭环，随后固定重测 |

## 11. 权威参考

- `docs/THREE_ACCOUNT_FIVE_STRATEGY_PRODUCTIZATION_ROADMAP.md`
- `docs/DEVELOPMENT_AND_ACCEPTANCE_WORKFLOW.md`
- `docs/RESEARCH_RUNTIME_ISOLATION.md`
- `docs/workflows/REGISTRY.md`
- 各研究项目 `CURRENT_STAGE_CHECKPOINT.md`

