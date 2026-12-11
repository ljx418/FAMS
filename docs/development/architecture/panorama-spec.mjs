const node = (id, type, label, sublabel, tag, x, y, plane, detail) => ({
  id, type, label, sublabel, tag, pos: [x, y], size: [238, 76], plane, detail
})
const n = node
export const entities = [
  n('user','external','使用者','录入／发起／人工决定','系统外',46,68,'L0','从网页或受信本机工作流进入；只有外部执行凭据和核对后的事实才能回填。'),
  n('ui','frontend','前端页面和本机入口','Assets / Positions / DailyReviews','P01',378,68,'P01','还包括 StrategyWorkspace、Backtest、ResearchHistoryWorkspace、Analysis 及 MCP 客户端；页面不绕过服务端账户和用途约束。'),
  n('api','security','API、组合根与授权','Fastify / REST / MCP','按配置接线',710,68,'P01 / P11','index.ts、platformWorkflowComposition.ts 与 normalRegistration.ts。Chat、External Brain、扩展和独立 MCP 宿主各有凭据与作用域。'),
  n('tasks','backend','任务、宿主与维护','Operation / scheduler / controller','P10–P12',1042,68,'P10 / P12','包括进度、取消/恢复、告警、调度、完整性、备份、桌面启动和独立宿主；运行能力不等于策略资格。'),
  n('market','cloud','行情、基本面与估值','MarketBar / valuation / StockFactSet','P03',46,248,'P03','含技术分析、筛选、Sina US 行情和基金穿透。来源、市场、时效、复权及币种不能混用。'),
  n('account','database','账户体系与仓位','AccountContext / Position / 份额','按户隔离',378,248,'P02 / P08','principalId + accountId。确认数量、现金与时点；支付宝永久组合，同花顺核心与波动分仓共用现金约束；港美股有工作台/研究投影，不代表已开放生产。'),
  n('policy','backend','策略管理与仓位计划','InvestmentPolicy / transitionPlanning','计划版本',710,248,'P08','结合持仓份额、预算、风险、实际净到账和已准入版本。长期 10/30/30/30 不自动改政策、不自动执行。'),
  n('workflow','backend','仓位与波动工作流','allocationPlan / volatilityWorkflow','不同路径',1042,248,'P09','支付宝生成/读回过渡计划，同花顺输出波动复盘及网格草案；操作记录可按 run ID 追查，旧对象隔离单独验。'),
  n('rrg','backend','RRG、行业拥挤和 ETF','relativeRotation / industryEtf','分析／研究',46,428,'P04','持仓/自选和跨市场基准，行业拥挤及行业 ETF 历史回测均可区分；展示和回测不等于核心仓已获准。'),
  n('fivd','backend','FIVD-R 估值、纪律和回放','analysisService / FivdRAdapter','受证据约束',378,428,'P13','Analysis → /analysis/fivd-r；读取持仓/行情后做候选评分、估值区间、纪律、复验和干预。可通过 positionAdvice、红利候选适配提供证据；不是通用工作流前置。'),
  n('release','security','策略验证、影子与晋级','strategy-release / FormalRelease','资格独立',710,428,'P07','历史诊断、独立验证、前向影子、人工计划资格和发布分别举证。没有生产准入就只读研究或显示限制。'),
  n('ledger','database','外部成交回填与对账','TradeLedger / PlanExecution / CAS','确认事实',1042,428,'P09','委托观察、成交、实际净到账、确认和对账分别记。网格草稿和复盘不冒充真实订单；写入核同户、版本、幂等。'),
  n('pilot','cloud','红利低波候选适配','dividendLowVolFivdRAdapter','候选 API',46,608,'P13 / FIP-014','现有候选接口返回 FIVD-R 格式，不调用统一评分主链，不放行增减仓。下一步只用隔离夹具或获准封存输入试验证据读回；核标的、策略版本、时点和用途。'),
  n('advice','backend','持仓建议计算','positionAdviceService','源码接线',378,608,'P13','旧路径读取最近扫描或锦标赛验证，不按当前标的、策略版本或用途筛选。缺通过结果时建议降为 OBSERVE；不能用该全局结果证明具体候选资格。替代验证前不撤原保护。'),
  n('review','backend','每日复盘报告','dailyReviewService','源码接线',710,608,'P09 / P13','报告会展示持仓建议；同花顺可能从缓存读取或由隔离 worker 刷新。网格草案另核对对账、额度及策略版本；未证明 FIVD-R 直接放行草案。'),
  n('research','cloud','五策略隔离研究','永久／ETF／红利／龙头／QQQ','隔离环境',46,788,'P06','冻结样本和规则，独立研究服务或工具执行。美股股指含固定历史、六图、入场模型、纸上运行；不是 Fastify 主后端的一项下单功能。'),
  n('archive','database','回测运行及封存结果','BacktestResult / Operation / seal','可按 ID 读',378,788,'P05 / P06','通用回测与专题研究封存的存储不同；必须区分新产生的 run 和历史查询。数据来源、基准和限制不可丢。'),
  n('history','frontend','历史回测与结果页','Backtest / ResearchHistory','读回不重算',710,788,'P05','历史按 run ID 或固定制品身份读取。QQQ fixed 在 Vite 走封存读取；机构或浏览器的行情不是该结果 API。'),
  n('routine','security','日常业务校验','同户／版本／确认／资金守恒','政策',46,-112,'治理','只读、计算、未生效草稿不加人批；事实或政策生效一次确认，保留绑定、幂等和审计。HTTP GET 不保证没有派生写入。'),
  n('verification','security','受影响工程验证','合成夹具／正反例／复用证据','工程',378,-112,'治理','先记录哪条不变量被变化影响；复用仍有效的结果；隔离测试不借生产库，真实现场和合成通过分开。'),
  n('publication','security','精确生产发布','目标／身份／范围／回退','运维',710,-112,'治理','独立核现场安装目标与受影响路径。代码回退不把账本回滚；实际数据风险才用适用的可恢复材料，不要求每次例行全库备份。'),
  n('incident','security','事故隔离与退役','B 模式／旧特定对象','事故期',1042,-112,'治理','保留现役保护；替换之前验旧对象及关联无变化、新任务完成、同 ID 读回、回退保全已确认事实。不是所有正常请求的前置。'),
  n('actual','frontend','实仓绩效与资产读回','ActualPerformance / 已确认序列','非研究净值',1042,608,'P05','只用本户真实的来源、币种和区间，不以影子、研究曲线或预算填补缺失。')
]
const e = (id, from, to, label, extra = {}) => ({ id, from, to, label, ...extra })
const d = (id, from, to, label, extra = {}) => e(id, from, to, label, { kind:'研发依赖', ...extra })
const t = (id, from, to, label, extra = {}) => e(id, from, to, label, { kind:'目标接线', ...extra })
const down = (x,y) => ({ fromSide:'bottom',toSide:'top',labelAt:[x,y] })
const up = (x,y) => ({ fromSide:'top',toSide:'bottom',labelAt:[x,y] })
export const connections = [
  e('open','user','ui','进入或录入'), e('request','ui','api','调用与身份'),
  e('job','api','tasks','明确任务'), e('facts','ui','account','按户取事实',down(497,196)),
  e('scoped','api','policy','授权用例',down(829,196)), e('track','tasks','workflow','关联运行 ID',down(1161,196)),
  e('valuation','market','account','价格及估值'), e('balances','account','policy','持仓／现金／份额'),
  e('execute-plan','policy','workflow','当期计划'),
  e('market-rrg','market','rrg','时点行情',down(165,376)),
  e('fivd-input','account','fivd','持仓和风险输入',down(497,376)),
  e('qualified','release','policy','获准版本',up(829,376)),
  e('ingest','workflow','ledger','实际凭据回填',down(1161,376)),
  e('advice-input','fivd','advice','估值与验证约束',down(497,556)),
  e('review-advice','advice','review','持仓建议与降级'),
  e('candidate-format','pilot','fivd','候选证据格式，非调用',
    {fromSide:'top',toSide:'left',via:[[165,550],[331,550],[331,466]],labelAt:[248,536]}),
  t('candidate-pilot','pilot','research','只读证据试点',down(165,738)),
  e('rrg-study','rrg','research','轮动研究输入',
    {fromSide:'left',toSide:'left',via:[[18,466],[18,826]], labelAt:[90,723]}),
  e('seal','research','archive','结果和限制'), e('readback','archive','history','指定 ID 回读'),
  e('release-evidence','archive','release','封存证据',
    {fromSide:'top',toSide:'bottom',via:[[497,736],[982,736],[982,550],[829,550]],labelAt:[728,722]}),
  e('confirmed','ledger','actual','已确认区间事实',down(1161,556)),
  d('verify-controls','routine','verification','验正反例',{labelAt:[331,-22]}),
  d('publication-proof','verification','publication','候选证据',{labelAt:[663,-22]}),
  d('incident-proof','incident','tasks','仅限事故范围',down(1161,13)),
  d('publication-target','publication','api','核当前安装与权限',down(829,13))
]

export const journeys = [
  { id:'holdings', label:'仓位管理', steps:[
    ['open','打开资产或仓位页，选择查看或录入。'],
    ['facts','按业务账户读取事实版本、数量、可用现金和份额；录入须按确认流程。'],
    ['balances','策略管理消费账户约束，不从研究账户复制资金。'],
    ['execute-plan','已授权计划进入仓位或波动用例；输出不等于外部委托。']
  ]},
  { id:'strategy', label:'策略管理与晋级', steps:[
    ['seal','从研究页发起获准试验；将版本、指标和限制封存，供独立复核。'],
    ['release-evidence','独立验证、前向影子和人工计划资格分别审查。'],
    ['qualified','仅把适用的合格版本接入业务账户政策。'],
    ['execute-plan','用户预览计划；必要时确认差异，不自动交易。']
  ]},
  { id:'workflow-run', label:'仓位工作流与波动复盘', steps:[
    ['request','网页或本机工作流提交同户请求与作用域。'],
    ['job','显式启动时创建或恢复适用任务，不借查询重放旧队列。'],
    ['track','按运行 ID 跟踪：支付宝仓位回读当期计划；同花顺波动生成复盘和网格草案。'],
    ['ingest','用户实际外部操作后，核成交和实际到账凭据，再确认回填。'],
    ['confirmed','账户绩效从确认后的实际序列读回，不用研究结果填补。']
  ]},
  { id:'history-run', label:'新回测与历史读回', steps:[
    ['seal','新回测：用户从回测页显式启动计算，形成新的 run 和结果。'],
    ['readback','历史查询：按已有 run ID 或制品身份读原结果，不启动计算。'],
    ['confirmed','实仓绩效是并列路径，不与模拟净值或历史回放合并。']
  ]},
  { id:'model-run', label:'FIVD-R 分析与建议', steps:[
    ['valuation','行情和估值事实按时点进入账户分析。'],
    ['fivd-input','分析页读取持仓和证据，形成缺口、估值区间和纪律限制。'],
    ['advice-input','当前持仓建议消费估值与扫描验证结果，不把该结果当具体候选正式通过。'],
    ['review-advice','每日复盘显示建议；不替代同花顺网格自身的检查。'],
    ['candidate-format','红利候选 API 输出 FIVD-R 证据格式，不调用 FIVD-R 通用引擎，也不授资格。'],
    ['candidate-pilot','目标先用红利低波只读研究证据试点；现有红利适配只输出观察或草案候选，未接正式晋级。']
  ]}
]

export const layers = [
  {label:'L0 系统上下文', hint:'关注使用者、入口、FAMS 业务边界及外部市场与隔离研究。', nodes:['user','ui','api','market','research']},
  {label:'L1 业务域与联动', hint:'展开账户、策略、工作流、FIVD-R、研究和执行事实的联动。', nodes:['account','policy','workflow','fivd','release','ledger','archive','history','actual','rrg','advice','review']},
  {label:'L2 实体与数据契约', hint:'点击图中实体读取文件、数据及边界；总图布局保持不变。', nodes:entities.map(({id}) => id)}
]

const checkpoint = 'docs/FAMS_PLATFORM_COORDINATION_CHECKPOINT.md'
const plan = 'docs/FAMS_COORDINATED_RESEARCH_ENGINEERING_PLAN_2026-11-22.md'
const audit = 'docs/development/RECOVERY_SIMPLIFICATION_AUDIT_20261209.md'
export const tracks = [
  {id:'user',label:'用户交互', paths:journeys},
  {id:'development',label:'研发与下一阶段', paths:[
    {id:'operations',label:'生产运维', owner:'生产领域负责人／两工作流 owner', source:checkpoint, steps:[
      ['publication-target','支付宝候选尚未安装；待同户具名权属、当期计划和精确装配／回退证据。','未部署'],
      ['incident-proof','旧对象隔离为待审替代方向；不撤当前保护，不重复试跑。同花顺独立核正规入口与连续成交证据。','暂停恢复'],
      ['track','重启本线须有正式恢复决定及对应现场前置；只接受真实业务运行 ID 或具体拒绝。','下一触发']]},
    {id:'platform',label:'平台工程', owner:'工程领域负责人', source:plan, steps:[
      ['balances','S-B 同户账户、实际到账与核心／波动份额；既有隔离收据按范围复用。','已有隔离证据'],
      ['readback','S-C 查归档、按 ID 回读而不重算；已封存研究不重新签发。','证据消费'],
      ['publication-proof','S-E 先验 Agent 最小旅程及回退；S-F 网页完整旅程与实仓区分后置，不以合成验收冒充现场。','后续待证']]},
    {id:'research-queue',label:'策略研究', owner:'研究领域负责人／五策略 owner', source:checkpoint, steps:[
      ['seal','永久组合只核当期过渡、实际净到账及再平衡，不重跑经典回测。','已限范围'],
      ['release-evidence','行业 ETF、红利低波、龙头、QQQ 分别提交证据与执行方案；各自审核后才能启动依赖试验。','逐支待审'],
      ['candidate-pilot','仅建议用隔离夹具或既有获准封存输入做红利低波只读对照；不改经济试验或晋级。','目标／未实施']]}
  ]},
  {id:'controls',label:'验证与授权', paths:[
    {id:'business',label:'日常业务校验', source:'docs/FAMS_LOCAL_CONFIRMATION_POLICY.md', steps:[
      ['facts','按本机既有身份与同户范围读取；读、算、草稿不加人批。HTTP GET 仍按实际副作用核验。','日常规则'],
      ['verify-controls','状态生效只确认一次真实差异；错户、过期事实、版本冲突及失败写入必须拒绝，无重复副作用。','保留硬约束']]},
    {id:'engineering',label:'受影响工程验证',source:'docs/DEVELOPMENT_AND_ACCEPTANCE_WORKFLOW.md',steps:[
      ['verify-controls','先列变更与失效证据，选最小正反例，复用其他证据；隔离数据不开生产库。','工程证据'],
      ['readback','独立核历史读回不重跑、取消后状态和原 ID；缺证据只阻对应域。','验证场景']]},
    {id:'deploy',label:'生产发布与事故隔离',source:audit,steps:[
      ['publication-proof','选定候选和受影响路径，证明目标身份、现场差量、回退与冒烟；隔离通过不是安装或授权。','发布条件'],
      ['publication-target','普通部署与真实账本变更分开；代码回退保住确认事实，数据库风险按适用恢复点处理。','回退边界'],
      ['incident-proof','只保护已识别旧对象及关联写域；旧不变、新完成、同 ID 读回、回退保持事实均通过才可替换 B。','退役条件']]}
  ]}
]

export const sources = {
  user: ['docs/workflows/REGISTRY.md'],
  ui: ['frontend/src/App.tsx','frontend/src/pages/Positions.tsx','frontend/src/pages/StrategyWorkspace.tsx'],
  api: ['backend/src/index.ts','backend/src/services/investment-workflow/platformWorkflowComposition.ts'],
  tasks: ['backend/src/services/operation/operationService.ts','scripts/fams-service-controller.mjs'],
  market: ['backend/src/services/valuation/valueAssessmentService.ts','backend/src/services/market-data/marketDataService.ts'],
  account: ['backend/src/platform/account-context/repository.ts','backend/src/platform/account-context/accountTransition.ts'],
  policy: ['backend/src/services/investment-policy/investmentPolicyService.ts','backend/src/platform/account-context/transitionPlanning.ts'],
  workflow: ['backend/src/services/allocation/portfolioAllocationPlanService.ts','backend/src/services/review/volatilityWorkflowService.ts','docs/workflows/REGISTRY.md'],
  rrg: ['backend/src/routes/relativeRotation.ts','backend/src/services/relative-rotation/industryEtfGuardedRrgBacktest.ts'],
  fivd: ['backend/src/services/analysis/analysisService.ts','backend/src/services/dividend-low-vol/dividendLowVolFivdRAdapter.ts'],
  pilot: [plan,'backend/src/services/dividend-low-vol/dividendLowVolFivdRAdapter.ts'],
  advice: ['backend/src/services/position/positionAdviceService.ts'],
  review: ['backend/src/services/review/dailyReviewService.ts','backend/src/services/review/volatilityWorkflowService.ts'],
  routine: ['docs/FAMS_LOCAL_CONFIRMATION_POLICY.md'],
  verification: ['docs/DEVELOPMENT_AND_ACCEPTANCE_WORKFLOW.md'],
  publication: ['docs/FAMS_PRODUCTION_DEVELOPMENT_BOUNDARIES.md'],
  incident: [audit],
  release: ['backend/src/platform/strategy-release/readiness.ts','docs/FIVE_STRATEGY_RESEARCH_PROMOTION_PATH.md'],
  ledger: ['backend/src/services/trade-ledger/tradeLedgerService.ts','backend/src/platform/account-context/ledgerPersistence.ts'],
  research: ['docs/FAMS_COORDINATED_RESEARCH_ENGINEERING_PLAN_2026-11-22.md','backend/scripts/research/qqq-research/six_chart/server.mjs'],
  archive: ['backend/prisma/schema.prisma','frontend/qqq-sealed-preview.mjs'],
  history: ['frontend/src/pages/Backtest.tsx','frontend/src/pages/ResearchHistoryWorkspace.tsx','backend/src/services/review/alipayResearchWorkflowService.ts'],
  actual: ['frontend/src/pages/ActualPerformance.tsx','frontend/src/services/actualPerformanceService.ts']
}
