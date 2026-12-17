# M3-R0/R1 支付宝仓位隔离核验

结论：已隔离运行真实计划生成器及动态有效性读回，得到非零逐产品申赎草案；**未证明从单户事实到可执行申赎的完整链路**。复用代码中的产品日程、政策和算法，账户、份额、金额及读回行均为合成输入。未接生产服务、数据库或交易，未做研究回测。

## 历史纪律

- [过渡复核](../../workflows/WORKFLOW-current-portfolio-advice.md#支付宝过渡复核)：只计支付宝单户；按已确认阶段及穿透暴露判断，终局差额仅展示。旧快照、口头偏好、同意草案均不能替代活动版本读回。逐腿和整份计划分别标明有效期。
- 009725、013785 仅过渡。逐批核持有期、实际开放份额、费率及在途占用，红利再投尾仓单核。首批候选不使后批自动全赎。累计净值用于趋势，单位净值才可估算赎回；金额记账单位不是份额，预计回款不是可用现金。
- [保守迁移纪律](../../workflows/WORKFLOW-conservative-staged-allocation-migration.md)：核实净到账后重算全桶缺口，按适用版本复核冷静期、现金底线、同桶间隔、单批及月度累计、价格与回撤。冻结新增不等于卖出现仓；不得从历史参数推定今日资格。

## 复验

在仓库的 `backend/` 目录，用已有依赖和 Node 22.22.1 分别执行[策略测试](../../../backend/tests/m3r0-position.test.ts)与[计划测试](../../../backend/tests/m3r0-position-plan.test.ts)：

```sh
TSX_DISABLE_CACHE=1 node --import tsx --test tests/m3r0-position.test.ts
node --experimental-strip-types --test tests/m3r0-position-plan.test.ts
```

两次退出码均为 0，分别 7/7、5/5，0 跳过。策略第 3 项和计划第 5 项为同一缺口的两条复现路径，不能计作保护通过。下列数字仅为测试断言。

## 计划生成与失效

查阅了仓内 [运行回归](../../../backend/scripts/verify-portfolio-suggestion-runtime.ts) 和 [计划合同测试](../../../backend/scripts/verify-portfolio-allocation-plan-contract.ts)。前者会运行研究流程，后者使用预制计划，均未作为本轮生成证据。新测试用 Node 加载钩子替代存储、配置同步和研究读取，禁止执行研究引擎；固定时钟，未替换生成器、逐腿限额、单笔压力门禁、决策内核、投影或动态有效性算法。综合场景评估明确为 `evaluation_failed`，未伪造研究通过。

1. [普通调用方](../../../backend/src/services/review/alipayResearchWorkflowService.ts#L652)使用的 [portfolioStrategyAdviceService.build(userId)](../../../backend/src/services/allocation/portfolioStrategyAdviceService.ts#L225) 实测：从[两期模板](../../../backend/src/services/allocation/alipayAllocationStrategy.ts#L147)提取产品、方向、日期和阶段，输入合成预算。009725 赎回 250 份、估额 500，状态 `due`；020045、014086 各输入 500，单标的与当次总额约束将实施上限分别压至 300、100，均为 `risk_review_required`。黄金先被灾年门禁阻断，权益待未来价格证据，均为零。首次断言误将黄金也判为待证据，按实际门禁顺序更正后复跑。**赎回份额与估额沿用日程，不是由净值计算；申购额是条件上限，不是到账证明。**
2. [过渡分析调用方](../../../backend/src/services/review/alipayTransitionAnalysis.ts#L55)使用的 `build(userId, { exposureId, targetHash })` 也得到非零内部腿，账户回撤门禁冻结；任一绑定变化拒绝生成。实调 [projectTradePrecisionForPublic(plan, false)](../../../backend/src/services/allocation/portfolioPublicProjection.ts#L82)，汇总及分期腿的份额、估额与实施上限均隐藏。
3. 保持日程和预算不变，仅改变穿透暴露，模拟赎回后债券缺口回到带内，两条债基申购均转为 `observe`、实施额为 null。时钟跨过赎回日后重建，原赎回腿为 `overdue_requires_reconciliation`，不再列入近期计划。逾期不是成交。
4. 普通分支输出经真实计划哈希、内存合成行、[getActive](../../../backend/src/services/allocation/portfolioAllocationPlanService.ts#L500) 和 [决策快照完整性校验](../../../backend/src/services/allocation/portfolioDecisionSnapshotService.ts#L337) 读回。基准只可人工复核，不可执行。单独改变快照哈希、停用目标或增加待重算执行事实，分别命中 `exposure_snapshot_changed`、`target_strategy_not_active`、`execution_fact_requires_recalculation`。推进四天使三天证据过期，命中 `decision_snapshot_expired` 和 `actual_account_nav_stale`，撤销复核资格。此处是证据过期，不代表所有计划均有独立截止字段。

## 策略与执行事实

| 样例 | 实际函数与证据 |
| --- | --- |
| 1 | [决策内核](../../../backend/src/services/allocation/portfolioDecisionKernel.ts)给出黄金 +1000、债券 -500 的阶段调整额。回到正负 3 个百分点时哈希变化，触发消失，建议额为 null。不是可下单金额。 |
| 2、4 | [执行状态机](../../../backend/src/services/allocation/portfolioExecutionState.ts)区分锁定、开放、成交与到账。开放 250 份拒绝 251 份；缺费率、零价格、错净额被拒。赎回毛额 500 扣费 5 后净额 495；申购 100 接受 98 加费 2，拒绝加费 3。 |
| 3 | 同一状态机分别接受标记为累计净值的价格和 250 份、价格 3、毛额 500 的矛盾事实。见下方缺口。 |
| 5、6 | [阶段与容量校验](../../../backend/src/platform/account-context/ppStageEvidence.ts)：有效期前 1 毫秒通过，到期或换版要求复核；总额或份额不一致阻断。黄金申购 150 通过，151 超批次，含费超净款及危险状态分别阻断。 |
| 7 | [价格和回撤门禁](../../../backend/src/services/allocation/portfolioPriceAwareExecutionPolicy.ts)：行情年龄 7 天仍有非零上限，8 天、未来观察或回撤 20% 时归零。 |

## 未闭合项

1. **价量缺陷向上追溯。** 静态核查：[事件路由](../../../backend/src/routes/portfolioExecution.ts#L65)要求显式确认后转交对象；[appendEvent](../../../backend/src/services/allocation/portfolioExecutionFactService.ts#L889)调用本文件的[成交分支](../../../backend/src/services/allocation/portfolioExecutionFactService.ts#L351)，不是[阶段证据重放](../../../backend/src/platform/account-context/ppStageEvidence.ts#L253)所用的独立状态机。两份函数均实测接受累计净值标签和矛盾价量，超提交份额仍拒绝。未见上述路由及写入前分支补验净值口径或价量等式；未发 HTTP 请求、未执行写入，不能声称真实落库。仓位实现负责人需统一两处净值来源、日期、份额单位与舍入规则，修复后将两项复现改为拒绝断言。
2. 未执行上层研究及分析工作流、配置签发、数据库持久化或查询本身。最小合成上下文未证明真实持有期、净到账、交易日历、完整占用历史、计划独立到期及人工批准。历史日程和模拟回款不得充当当期可用资金或订单。
3. 本次仅执行指定测试，不含全量类型检查、部署或生产验收。
