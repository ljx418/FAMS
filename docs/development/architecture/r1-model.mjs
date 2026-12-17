// Domain, component, title, steward(s), stages, evidence, input, internal route, output, refusal.
const definitions = `
ux web Web工作台 eng-lead R4,M5 frontend/src/pages/DailyReviews.tsx 页面意图 主干导航>账户上下文>封存读回>限制展示 页面视图 旧链接保留标识
ux cli 命令行 eng-lead R4,M5 docs/development/m3/R4.md 原始ID 参数解析>本机请求>合同核验>退出码 命令回执 不支持的命令明确拒绝
ux mcp MCP接入 eng-lead R4,M5 backend/src/mcp/portfolioHttp.ts 宿主请求 协议协商>双端发现>用途检查>断线重连 同ID回执 主体变化拒读
ux skill Codex技能 position,volatility R4,M5 skills/fams-daily-portfolio-review/SKILL.md 截图或请求 宿主识图>来源标注>纪律复核>限制解释 结构化提案 缺字段留空不补造
asset account 渠道账户 eng-lead M1,R3,M5 backend/src/platform/account-context/repository.ts 来源渠道 账户绑定>子户消歧>市场币种>事实时点 账户键 多匹配拒写
asset holdings 持仓与分仓 position,volatility R3,M5 backend/src/platform/account-context/accountTransition.ts 数量与角色 标的归一>批次匹配>核心与波动划分>未分配核算>份额守恒 分仓快照 不明份额禁卖
asset cash 资金与在途 position,volatility R3,M5 backend/src/platform/account-context/ledgerPersistence.ts 流水凭据 币种分账>费用扣除>在途登记>净到账核对>预留去重 可用资金 未到账不可用
asset fills 成交反馈 volatility,position M1,R3,R4 backend/src/services/trade-ledger/tradeLedgerService.ts 成交与委托 来源去重>价量与舍入>父成交配对>部分成交>快照包含判定 记账差异 已含只记流水
asset performance 实仓归因 eng-lead M5 frontend/src/services/actualPerformanceService.ts 现金流与持仓 出入金剔除>净值分段>分仓贡献>四线比较 绩效证据 缺流水不足不填零
flow registry 流程目录 eng-lead R4 backend/src/workflow/router.ts WorkflowSpec 描述校验>版本绑定>执行器探测>撤销登记 能力目录 缺执行器不报完成
flow runner 用例运行 ops-recovery-codex M1,R2,R4 backend/src/services/investment-workflow/platformWorkflowComposition.ts 用例键 解析能力>固定运行版>按渠道派发>终态查证 运行ID 未知仅查证
flow position 支付宝过渡 position,pp M1,R0,R4 backend/src/services/allocation/portfolioAllocationPlanService.ts 账户与政策 历史计划核对>经济暴露>开放批次>净到账>再配置预算>净值风险门 过渡候选 缺真实净值冻结新增风险
flow volatility 同花顺波动 volatility,vol-study M1,R0,R4 backend/src/services/review/volatilityWorkflowService.ts 持仓与委托 委托核对>分仓上限>成交配对>锚点与重锚>分批预算>父子互斥 波动候选 缺父腿不补单
flow draft 人工草案 position,volatility R4,M5 backend/src/services/review/dailyReviewWorkflowService.ts 受限候选 冲突检查>决策绑定>到期重校>幂等确认 复核回执 不授下单权
flow review 复盘与历史 ops-lead R0,R4,M5 backend/src/services/review/dailyReviewService.ts 报告或历史ID 归属校验>封存核对>有序差异>同ID展示 复盘报告 历史不重算
strategy catalog 策略目录 research-lead,eng-lead R5,M5 backend/src/services/portfolio-backtest/portfolioStrategyRegistry.ts StrategySpec 规范键>旧名桥接>规则版>用途与成本>执行器绑定 策略描述 旧C4不继承资格
strategy policy 政策版本 eng-lead R3,R5,M5 backend/src/services/investment-policy/investmentPolicyService.ts 版本草案 差异预览>主体确认>账户激活>版本封存 活动政策 冲突拒绝
strategy engine 策略执行 research-lead,pp,etf,leader,qqq,vol-study,dividend R5,M4 backend/src/services/investment-workflow/investmentWorkflowService.ts 策略快照 固定时钟>规则计算>模型参与标注>候选排序 原始候选 资格不足仅观察
strategy risk 风险预算 position,volatility R3,R4,R5 backend/src/platform/account-context/transitionPlanning.ts 候选及预留 核心保护>合并计额>币种与行业限制>互斥裁决>限制说明 有效候选 预算未知拒增
research experiment 研究实验 research-lead,pp,etf,leader,qqq,vol-study M4,R5 docs/development/m3/RESEARCH.md 授权范围 样本登记>曝光预算>有序池>成本与种子>实验清单 实验版本 无授权不取数
research backtest 回测引擎 research-lead,etf,qqq M4,R5 backend/src/services/relative-rotation/industryEtfRotationBacktestService.ts 点时样本 独立时钟>信号计算>成交模拟>费用与基准>样本外评价 模拟序列 拒未来数据
research archive 结果封存 research-lead R5,M4,M5 backend/prisma/schema.prisma ResultSpec 明细校验>不可变清单>原子索引>版本读器>回放资格 结果引用 缺原件不可复算
research promotion 晋级治理 research-lead,dividend M4,R5,M5 backend/src/platform/strategy-release/readiness.ts 证据清单 研究裁决>用途发布>撤销核对>账户激活 资格包 不直接激活
model market 行情供给 eng-lead R3,R5,M4 backend/src/services/market-data/marketDataService.ts 标的与日期 来源选择>交易日历>复权与币种 点时行情 断源显式降级
model exposure 基金穿透 position,pp R3,R4,R5 backend/src/services/allocation/portfolioExposureCalculator.ts 份额与报告 报告可见日>资产拆分>缺口区间 经济暴露 缺报告不整只归桶
model valuation 估值模型 leader,dividend R5,M4 backend/src/services/valuation/valueAssessmentService.ts 财务与价格 口径对齐>分位计算>估值区间 估值特征 缺样本不外推
model index 股指系统 qqq R5,M4 frontend/qqq-sealed-preview.mjs 固定样本 NDX与XNDX区分>QQQ模拟腿>现金与SPY对照>截尾标记 股指证据 只读包不重算
model fivd FiveD-R research-lead,dividend R5,M4 backend/src/services/analysis/analysisService.ts 标的与用途 版本匹配>适用池>贡献检验>解释隔离 参与状态 禁用全局最新代替
model rrg RRG轮动 etf R5,M4 backend/src/services/relative-rotation/industryEtfGuardedRrgBacktest.ts 冻结池 相对强弱>动量象限>行业拥挤核对 轮动信号 缺有序池不复算
model quality 数据质量 eng-lead R3,R5 backend/src/services/allocation/fundExposureSnapshotService.ts 来源快照 原始摘要>可见时点>修订链>覆盖与缺口>质量标识 可用范围 未来值拒绝
infra dal 统一数据访问 eng-lead R3,R6 backend/src/platform/account-context/repository.ts 范围键 主体与渠道>只读快照>旧表探测>显式派生 数据快照 不隐式派生写
infra transaction 事务与回执 eng-lead R3,R6 backend/src/platform/account-context/ledgerPersistence.ts 命令摘要 原键查证>版本比较>跨户预留复核>事实回执同提交 版本回执 同键异参拒绝
infra cache 缓存与资源 eng-lead R2,R3,M5 backend/src/services/market-data/marketBarCacheService.ts 数据版本 缓存键>时效判断>并发合并 缓存命中 过期不冒充新值
infra tasks 任务生命周期 ops-recovery-codex,eng-lead M1,M2,R2,R6 backend/src/services/operation/operationService.ts 操作键 就绪分域>租约认领>取消查证>未知隔离>终态读取 任务状态 禁止盲重放
ops auth 权限与确认 eng-lead R3,R4 backend/src/platform/account-context/entryGuard.ts 主体与意图 固定主体>渠道归属>权限交集>差异确认 授权范围 读不加批写不越界
ops verify 工程验证 eng-lead R0,R2,R6 backend/tests/m3r0-recovery.test.ts 候选与基线 隔离核验>新旧差分>回退计时 验证记录 未验不切
ops monitor 运行监控 ops-lead M1,M2,R2,R6 backend/src/normalServer.ts 健康事件 持有者核对>分域探测>异常定位 能力状态 健康不等于业务通过
ops publish 发布与回退 ops-recovery-codex M2,R6 scripts/fams-service-controller.mjs 安装清单 核编译闭包>预置双版>静默交接>同ID读回>失败退版 发布记录 不自动还库
`
export const components=definitions.trim().split('\n').map(row=>{
  const [domain,id,label,owners,phases,source,input,path,output,error]=row.split(' ')
  return {domain,id,label,owners:owners.split(','),phases:phases.split(','),source,input,parts:path.split('>'),output,error}
})
