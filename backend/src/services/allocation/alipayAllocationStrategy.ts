export const ALIPAY_ALLOCATION_STRATEGY = {
  id: 'approved_allocation_v5_balanced_10_30_30_30_2026',
  name: '支付宝目标组合10/30/30/30',
  label: '现金10%/黄金30%/债券30%/权益30%',
  effectiveFrom: '2026-10-23',
  effectiveUntil: null as string | null,
  weights: {
    cash: 10,
    gold: 30,
    bond: 30,
    equity: 30,
  },
} as const

export const ALIPAY_TARGET_INSTRUMENT_PLAN = [
  { symbol: 'CASH_ALIPAY', name: '余额宝', bucket: 'cash', targetWeightPercent: 10, targetAmountAtBaseline: 39_199.23, role: '再平衡储备' },
  { symbol: '002611', name: '博时黄金ETF联接C', bucket: 'gold', targetWeightPercent: 30, targetAmountAtBaseline: 117_597.70, role: '黄金核心仓' },
  { symbol: '020045', name: '东方红中债0-3年政策性金融债指数C', bucket: 'bond', targetWeightPercent: 20, targetAmountAtBaseline: 78_398.47, role: '短久期政策金融债' },
  { symbol: '014086', name: '兴全恒悦180天持有期债券A', bucket: 'bond', targetWeightPercent: 10, targetAmountAtBaseline: 39_199.23, role: '持有期债券' },
  { symbol: '007467', name: '华泰柏瑞中证红利低波动ETF联接C', bucket: 'equity', targetWeightPercent: 15.2840, targetAmountAtBaseline: 59_911.95, role: '红利低波权益' },
  { symbol: '022430', name: '华夏中证A500ETF联接A', bucket: 'equity', targetWeightPercent: 10.4296, targetAmountAtBaseline: 40_883.39, role: 'A500宽基权益' },
  { symbol: '021634', name: '招商中证香港科技ETF联接(QDII)C', bucket: 'equity', targetWeightPercent: 4.2864, targetAmountAtBaseline: 16_802.36, role: '港股科技观察仓；2027-01复核' },
] as const

export const ALIPAY_TRANSITION_BASELINE = {
  asOf: '2026-10-23T21:45:00+08:00',
  accountTotal: 391_992.33,
  calculationMode: 'economic_exposure_lookthrough',
  mixedFundExposureAssumption: { bond: 92.5782, equity: 7.4218 },
  precision: 'indicative_recalculate_after_settlement',
  note: '金额以用户2026-10-23晚间截图和当时穿透比例估算；待处理交易、净值与开放份额变化后必须重算。',
} as const

export const ALIPAY_CONSERVATIVE_TRANSITION_POLICY = {
  schemaVersion: 'fams.alipay-conservative-transition.v1',
  policyId: 'alipay_conservative_staged_10_30_30_30_2026_2028',
  name: '支付宝保守分阶段迁移至10/30/30/30',
  startDate: '2026-10-24',
  targetCompletionNotBefore: '2028-12-31',
  mode: 'stage_ceiling_floor',
  controls: {
    settlementCoolingOffCommonTradingDays: 5,
    maxRiskBucketIncreasePerBatchPercent: 1.5,
    maxCombinedGoldEquityIncreasePerCalendarMonthPercent: 3,
    maxAnyInstrumentBuyPerBatchPercent: 3,
    maxTotalDeploymentPerReviewPercent: 4,
    minimumDaysBetweenSameRiskBucketAdds: 20,
    lastKnownRiskBucketIncreaseDate: {
      gold: '2026-10-23',
      equity: '2026-10-23',
    },
    temporaryCashAboveTargetAllowedWhenRiskBlocked: true,
    defensiveOverflowAllocation: [
      { symbol: '020045', weight: 2 },
      { symbol: '014086', weight: 1 },
    ],
  },
  stages: [
    { stageId: 'S0_STABILIZE_CASH', name: '稳定现金层', startDate: '2026-10-24', endDate: '2026-10-31', weights: { cash: 10, gold: 15, bond: 47.5, equity: 27.5 }, estimatedSynchronizedStressLossPercent: -17.30, objective: '仅补足账户内现金并核清在途，不增加风险仓。' },
    { stageId: 'S1_CONSERVATIVE_REBUILD', name: '保守重构层', startDate: '2026-11-01', endDate: '2027-01-31', weights: { cash: 10, gold: 20, bond: 42.5, equity: 27.5 }, estimatedSynchronizedStressLossPercent: -18.65, objective: '退出已开放混合基金份额，以纯债承接大部分资金，小批增加黄金和A500。' },
    { stageId: 'S2_DEFENSIVE_BALANCE', name: '防守均衡层', startDate: '2027-02-01', endDate: '2027-06-30', weights: { cash: 10, gold: 22.5, bond: 37.5, equity: 30 }, estimatedSynchronizedStressLossPercent: -19.88, objective: '013785解禁后继续以纯债为主承接，并用两次以上复核逐步增加风险桶。' },
    { stageId: 'S3_NEUTRAL_TRANSITION', name: '中性过渡层', startDate: '2027-07-01', endDate: '2027-12-31', weights: { cash: 10, gold: 25, bond: 35, equity: 30 }, estimatedSynchronizedStressLossPercent: -20.55, objective: '只有风险门禁允许时，按季度把少量纯债切换到黄金。' },
    { stageId: 'S4_APPROACH_TARGET', name: '接近目标层', startDate: '2028-01-01', endDate: '2028-06-30', weights: { cash: 10, gold: 27.5, bond: 32.5, equity: 30 }, estimatedSynchronizedStressLossPercent: -21.23, objective: '维持黄金不高于27.5%，保留高于终局目标的债券缓冲。' },
    { stageId: 'S5_TERMINAL_TARGET', name: '长期目标层', startDate: '2028-07-01', endDate: null, weights: { cash: 10, gold: 30, bond: 30, equity: 30 }, estimatedSynchronizedStressLossPercent: -21.90, objective: '最早在2028-12-31人工确认终局目标仍适用后完成；不因日历到期自动补仓。' },
  ],
} as const

export const ALIPAY_TARGET_TRANSITION_SCHEDULE_LEGACY = [
  {
    scheduledDate: '2026-10-26',
    summary: '赎回009725旧开放份额并补足账户内现金储备',
    legs: [
      { action: 'redeem', symbol: '009725', name: '东方红优质甄选一年持有期混合A', quantity: 6_510.06, estimatedAmount: 6_761.35, destination: 'CASH_ALIPAY', status: 'planned', condition: '平台再次显示6,510.06份开放且费率已确认；保留仍锁定及红利再投资份额', reason: '先把账户内现金提高至10%附近' },
      { action: 'verify', symbol: '007467', name: '华泰柏瑞中证红利低波动ETF联接C', quantity: 600, estimatedAmount: 962.94, destination: 'CASH_ALIPAY', status: 'review', condition: '只核对已提交卖出是否到账，不重复卖出', reason: '已提交交易的到账核对' },
    ],
  },
  {
    scheduledDate: '2026-11-06',
    summary: '009725第一批解禁后补现金与黄金',
    legs: [
      { action: 'redeem', symbol: '009725', name: '东方红优质甄选一年持有期混合A', quantity: 28_823.10, estimatedAmount: 29_935.67, destination: 'CASH_ALIPAY', status: 'planned', condition: '平台显示该批份额已开放且赎回费率已确认', reason: '退出偏债混合过量债券暴露' },
      { action: 'reserve', symbol: 'CASH_ALIPAY', name: '余额宝', quantity: null, estimatedAmount: 1_709.36, destination: 'CASH_ALIPAY', status: 'planned', condition: '按到账日总资产重算现金10%缺口', reason: '形成只用于调仓的10%现金储备' },
      { action: 'buy', symbol: '002611', name: '博时黄金ETF联接C', quantity: null, estimatedAmount: 28_226.31, destination: '002611', status: 'planned', condition: '赎回款到账且黄金低于27%下沿时，按黄金30%缺口重算', reason: '补充黄金目标仓，不按跌幅追买' },
    ],
  },
  {
    scheduledDate: '2026-12-04',
    summary: '009725第二批解禁后继续补黄金',
    legs: [
      { action: 'redeem', symbol: '009725', name: '东方红优质甄选一年持有期混合A', quantity: 12_498.42, estimatedAmount: 12_980.86, destination: 'CASH_ALIPAY', status: 'planned', condition: '平台显示该批份额已开放', reason: '退出偏债混合' },
      { action: 'buy', symbol: '002611', name: '博时黄金ETF联接C', quantity: null, estimatedAmount: 12_980.86, destination: '002611', status: 'planned', condition: '赎回款到账且黄金仍低于27%下沿时，最多补至30%', reason: '按目标带宽补充黄金，不因下跌无限加仓' },
    ],
  },
  {
    scheduledDate: '2026-12-18',
    summary: '009725第三批解禁后完成四桶目标',
    legs: [
      { action: 'redeem', symbol: '009725', name: '东方红优质甄选一年持有期混合A', quantity: 48_089.35, estimatedAmount: 49_945.60, destination: 'CASH_ALIPAY', status: 'planned', condition: '平台显示该批份额已开放', reason: '退出偏债混合' },
      { action: 'buy', symbol: '002611', name: '博时黄金ETF联接C', quantity: null, estimatedAmount: 17_481.28, destination: '002611', status: 'planned', condition: '到账日按黄金30%缺口重算；若已达到27%带宽下沿则转补其他缺口', reason: '补足黄金至目标附近' },
      { action: 'buy', symbol: '020045', name: '东方红中债0-3年政策性金融债指数C', quantity: null, estimatedAmount: 8_779.77, destination: '020045', status: 'planned', condition: '按到账日债券30%缺口及20/10产品切面重算', reason: '保留纯债核心' },
      { action: 'buy', symbol: '014086', name: '兴全恒悦180天持有期债券A', quantity: null, estimatedAmount: 3_469.79, destination: '014086', status: 'planned', condition: '按到账日债券30%缺口及20/10产品切面重算', reason: '保留债券分散' },
      { action: 'buy', symbol: '022430', name: '华夏中证A500ETF联接A', quantity: null, estimatedAmount: 20_214.76, destination: '022430', status: 'planned', condition: '按到账日权益30%缺口重算；不重复计算在途1,000元申购', reason: '补足宽基权益' },
    ],
  },
  {
    scheduledDate: '2027-01-29',
    summary: '复核香港科技观察仓',
    legs: [
      { action: 'review', symbol: '021634', name: '招商中证香港科技ETF联接(QDII)C', quantity: null, estimatedAmount: null, destination: '022430', status: 'review', condition: '仅在用户重新确认退出时执行；否则继续持有', reason: '用户要求2027年1月重新确认状态' },
    ],
  },
  {
    scheduledDate: '2027-02-01',
    summary: '013785全部解禁后换入纯债与宽基权益',
    legs: [
      { action: 'redeem', symbol: '013785', name: '东方红优质甄选一年持有期混合C', quantity: 57_636.89, estimatedAmount: 59_625.36, destination: 'CASH_ALIPAY', status: 'planned', condition: '2027-01-30后首个实际开放日，平台确认全部可赎回', reason: '退出偏债混合' },
      { action: 'buy', symbol: '020045', name: '东方红中债0-3年政策性金融债指数C', quantity: null, estimatedAmount: 39_561.18, destination: '020045', status: 'planned', condition: '赎回款到账后按债券缺口重算', reason: '替代混合基金债券暴露' },
      { action: 'buy', symbol: '014086', name: '兴全恒悦180天持有期债券A', quantity: null, estimatedAmount: 15_638.96, destination: '014086', status: 'planned', condition: '赎回款到账后按债券缺口重算', reason: '债券分散' },
      { action: 'buy', symbol: '022430', name: '华夏中证A500ETF联接A', quantity: null, estimatedAmount: 4_425.22, destination: '022430', status: 'planned', condition: '赎回款到账后按权益缺口重算', reason: '替代混合基金权益暴露' },
    ],
  },
  {
    scheduledDate: '2027-04-19',
    summary: '处理009725红利再投资尾仓',
    legs: [
      { action: 'redeem', symbol: '009725', name: '东方红优质甄选一年持有期混合A', quantity: 459.53, estimatedAmount: 477.27, destination: 'CASH_ALIPAY', status: 'blocked', condition: '只有支付宝确认已达到免赎回费持有期才执行', reason: '清理红利再投资尾仓' },
      { action: 'buy', symbol: '020045', name: '东方红中债0-3年政策性金融债指数C', quantity: null, estimatedAmount: 316.67, destination: '020045', status: 'blocked', condition: '尾仓赎回款到账且债券仍有缺口', reason: '保持债券目标' },
      { action: 'buy', symbol: '014086', name: '兴全恒悦180天持有期债券A', quantity: null, estimatedAmount: 125.18, destination: '014086', status: 'blocked', condition: '尾仓赎回款到账且债券仍有缺口', reason: '保持债券目标' },
      { action: 'buy', symbol: '022430', name: '华夏中证A500ETF联接A', quantity: null, estimatedAmount: 35.42, destination: '022430', status: 'blocked', condition: '尾仓赎回款到账且权益仍有缺口', reason: '保持权益目标' },
    ],
  },
] as const

// Conservative implementation schedule.  Release dates only create cash; every
// risk-asset leg is reviewed after settlement and a separate cooling-off window.
// Amounts are planning ceilings, not executable orders, and are recalculated at
// each review against the active stage target and risk controls above.
export const ALIPAY_TARGET_TRANSITION_SCHEDULE = [
  {
    scheduledDate: '2026-10-26', stageId: 'S0_STABILIZE_CASH', eventType: 'release',
    summary: '核对在途并赎回009725旧开放份额；本日不买入',
    legs: [
      { action: 'redeem', symbol: '009725', name: '东方红优质甄选一年持有期混合A', quantity: 6_510.06, estimatedAmount: 6_761.35, destination: 'CASH_ALIPAY', status: 'planned', condition: '平台再次显示6,510.06份开放、费率已确认；到账前不安排买入', reason: '先恢复现金缓冲，避免同日赎回和追价买入' },
      { action: 'verify', symbol: '007467', name: '华泰柏瑞中证红利低波动ETF联接C', quantity: 600, estimatedAmount: 962.94, destination: 'CASH_ALIPAY', status: 'review', condition: '只核对已提交卖出是否到账，不重复卖出', reason: '核对在途交易' },
    ],
  },
  {
    scheduledDate: '2026-11-06', stageId: 'S1_CONSERVATIVE_REBUILD', eventType: 'release',
    summary: '009725第一批解禁赎回；等待到账与冷静期',
    legs: [
      { action: 'redeem', symbol: '009725', name: '东方红优质甄选一年持有期混合A', quantity: 28_823.10, estimatedAmount: 29_935.67, destination: 'CASH_ALIPAY', status: 'planned', condition: '平台显示该批份额已开放且赎回费率已确认；到账后至少等待5个共同交易日', reason: '退出偏债混合，先形成可核验现金' },
    ],
  },
  {
    scheduledDate: '2026-11-13', stageId: 'S1_CONSERVATIVE_REBUILD', eventType: 'post_settlement_review',
    summary: '第一批到账后按S1上限小批重构',
    legs: [
      { action: 'buy', symbol: '020045', name: '东方红中债0-3年政策性金融债指数C', quantity: null, estimatedAmount: 14_090.45, destination: '020045', status: 'review', condition: '到账凭证已核对、现金不低于10%，按当日穿透缺口重算', reason: '防守资金主要进入短久期政策金融债' },
      { action: 'buy', symbol: '014086', name: '兴全恒悦180天持有期债券A', quantity: null, estimatedAmount: 7_045.22, destination: '014086', status: 'review', condition: '到账凭证已核对、按当日纯债缺口重算', reason: '债券分散' },
      { action: 'buy', symbol: '002611', name: '博时黄金ETF联接C', quantity: null, estimatedAmount: 5_800, destination: '002611', status: 'review', condition: '黄金风险门禁允许，且本笔、当月、间隔约束均满足', reason: '不追跌，单批不超过账户1.5%' },
      { action: 'buy', symbol: '022430', name: '华夏中证A500ETF联接A', quantity: null, estimatedAmount: 3_000, destination: '022430', status: 'review', condition: '权益低于S1目标且本月黄金加权益增量仍低于3%', reason: '极小批补宽基，不追求一次到位' },
    ],
  },
  {
    scheduledDate: '2026-12-04', stageId: 'S1_CONSERVATIVE_REBUILD', eventType: 'release',
    summary: '009725第二批解禁赎回；本日不买入',
    legs: [
      { action: 'redeem', symbol: '009725', name: '东方红优质甄选一年持有期混合A', quantity: 12_498.42, estimatedAmount: 12_980.86, destination: 'CASH_ALIPAY', status: 'planned', condition: '平台显示该批份额已开放；到账后至少等待5个共同交易日', reason: '退出偏债混合' },
    ],
  },
  {
    scheduledDate: '2026-12-11', stageId: 'S1_CONSERVATIVE_REBUILD', eventType: 'post_settlement_review',
    summary: '第二批到账后优先增配纯债',
    legs: [
      { action: 'buy', symbol: '020045', name: '东方红中债0-3年政策性金融债指数C', quantity: null, estimatedAmount: 6_653.91, destination: '020045', status: 'review', condition: '到账凭证已核对、现金不低于10%，按S1穿透缺口重算', reason: '短久期纯债承接' },
      { action: 'buy', symbol: '014086', name: '兴全恒悦180天持有期债券A', quantity: null, estimatedAmount: 3_326.95, destination: '014086', status: 'review', condition: '到账凭证已核对、按S1纯债缺口重算', reason: '债券分散' },
      { action: 'buy', symbol: '002611', name: '博时黄金ETF联接C', quantity: null, estimatedAmount: 3_000, destination: '002611', status: 'review', condition: '距上次黄金实盘买入至少20日，风险门禁和月度总额均允许', reason: '以时间间隔代替短期价格判断' },
    ],
  },
  {
    scheduledDate: '2026-12-18', stageId: 'S1_CONSERVATIVE_REBUILD', eventType: 'release',
    summary: '009725第三批解禁赎回；本日不买入',
    legs: [
      { action: 'redeem', symbol: '009725', name: '东方红优质甄选一年持有期混合A', quantity: 48_089.35, estimatedAmount: 49_945.60, destination: 'CASH_ALIPAY', status: 'planned', condition: '平台显示该批份额已开放；到账后至少等待5个共同交易日', reason: '退出偏债混合' },
    ],
  },
  {
    scheduledDate: '2026-12-31', stageId: 'S1_CONSERVATIVE_REBUILD', eventType: 'post_settlement_review',
    summary: '第三批到账后完成S1防守切面复核',
    legs: [
      { action: 'buy', symbol: '002611', name: '博时黄金ETF联接C', quantity: null, estimatedAmount: 4_350, destination: '002611', status: 'review', condition: '距上次黄金实盘买入至少20日，且12月黄金加权益实盘增量合计不超过账户3%', reason: '受月度风险预算约束' },
      { action: 'buy', symbol: '022430', name: '华夏中证A500ETF联接A', quantity: null, estimatedAmount: 4_350, destination: '022430', status: 'review', condition: '距上次A500实盘买入至少20日，且12月黄金加权益实盘增量合计不超过账户3%', reason: '受月度风险预算约束' },
      { action: 'buy', symbol: '020045', name: '东方红中债0-3年政策性金融债指数C', quantity: null, estimatedAmount: 27_497.07, destination: '020045', status: 'review', condition: '到账凭证已核对、现金不低于10%，按S1穿透缺口和复核日总投入上限重算', reason: '防守债券分批承接' },
      { action: 'buy', symbol: '014086', name: '兴全恒悦180天持有期债券A', quantity: null, estimatedAmount: 13_748.53, destination: '014086', status: 'review', condition: '到账凭证已核对、按S1纯债缺口和复核日总投入上限重算', reason: '债券分散；可顺延到下一复核日' },
    ],
  },
  {
    scheduledDate: '2027-01-29', stageId: 'S1_CONSERVATIVE_REBUILD', eventType: 'stage_review',
    summary: 'S1季度复核与香港科技观察仓复核',
    legs: [
      { action: 'review', symbol: '021634', name: '招商中证香港科技ETF联接(QDII)C', quantity: null, estimatedAmount: null, destination: '022430', status: 'review', condition: '仅在用户重新确认退出时执行；否则继续持有', reason: '遵守2027年1月复核约束' },
      { action: 'review', symbol: '020045', name: '东方红中债0-3年政策性金融债指数C', quantity: null, estimatedAmount: 11_600, destination: 'CASH_ALIPAY', status: 'review', condition: '仅当穿透债券超过S1上限且风险桶存在经确认缺口', reason: '为未来小批风险增量提供来源' },
      { action: 'buy', symbol: '002611', name: '博时黄金ETF联接C', quantity: null, estimatedAmount: 5_800, destination: '002611', status: 'review', condition: '风险门禁、阶段上限、月度上限和20日间隔全部通过', reason: '单批风险预算上限' },
      { action: 'buy', symbol: '022430', name: '华夏中证A500ETF联接A', quantity: null, estimatedAmount: 5_800, destination: '022430', status: 'review', condition: '风险门禁、阶段上限、月度上限和20日间隔全部通过', reason: '单批风险预算上限' },
    ],
  },
  {
    scheduledDate: '2027-02-01', stageId: 'S2_DEFENSIVE_BALANCE', eventType: 'release',
    summary: '013785全部解禁后首个开放日赎回；本日不买入',
    legs: [
      { action: 'redeem', symbol: '013785', name: '东方红优质甄选一年持有期混合C', quantity: 57_636.89, estimatedAmount: 59_625.36, destination: 'CASH_ALIPAY', status: 'planned', condition: '2027-01-30后首个实际开放日，平台确认全部可赎回；到账后至少等待5个共同交易日', reason: '退出偏债混合' },
    ],
  },
  {
    scheduledDate: '2027-02-19', stageId: 'S2_DEFENSIVE_BALANCE', eventType: 'post_settlement_review',
    summary: '013785到账后按S2目标小批重构',
    legs: [
      { action: 'buy', symbol: '002611', name: '博时黄金ETF联接C', quantity: null, estimatedAmount: 5_800, destination: '002611', status: 'review', condition: '黄金风险门禁、S2上限、月度上限和20日间隔全部通过', reason: '小批增加黄金' },
      { action: 'buy', symbol: '022430', name: '华夏中证A500ETF联接A', quantity: null, estimatedAmount: 5_800, destination: '022430', status: 'review', condition: '权益低于S2目标，且月度上限和20日间隔全部通过', reason: '小批增加宽基权益' },
      { action: 'buy', symbol: '020045', name: '东方红中债0-3年政策性金融债指数C', quantity: null, estimatedAmount: 32_016.91, destination: '020045', status: 'review', condition: '到账凭证已核对、按S2穿透缺口和复核日总投入上限重算', reason: '防守债券分批承接' },
      { action: 'buy', symbol: '014086', name: '兴全恒悦180天持有期债券A', quantity: null, estimatedAmount: 16_008.45, destination: '014086', status: 'review', condition: '到账凭证已核对、按S2纯债缺口和复核日总投入上限重算', reason: '债券分散；可顺延到下一复核日' },
    ],
  },
  {
    scheduledDate: '2027-04-19', stageId: 'S2_DEFENSIVE_BALANCE', eventType: 'release',
    summary: '处理009725红利再投资尾仓',
    legs: [
      { action: 'redeem', symbol: '009725', name: '东方红优质甄选一年持有期混合A', quantity: 459.53, estimatedAmount: 477.27, destination: 'CASH_ALIPAY', status: 'blocked', condition: '只有支付宝确认已达到免赎回费持有期才执行', reason: '清理红利再投资尾仓' },
    ],
  },
  ...[
    ['2027-04-30', 'S2_DEFENSIVE_BALANCE'], ['2027-06-30', 'S2_DEFENSIVE_BALANCE'],
    ['2027-09-30', 'S3_NEUTRAL_TRANSITION'], ['2027-12-31', 'S3_NEUTRAL_TRANSITION'],
    ['2028-03-31', 'S4_APPROACH_TARGET'], ['2028-06-30', 'S4_APPROACH_TARGET'],
    ['2028-09-30', 'S5_TERMINAL_TARGET'], ['2028-12-31', 'S5_TERMINAL_TARGET'],
  ].map(([scheduledDate, stageId]) => ({
    scheduledDate, stageId, eventType: 'stage_review',
    summary: `${stageId}阶段复核；不因日期自动交易`,
    legs: [
      { action: 'review', symbol: '020045', name: '东方红中债0-3年政策性金融债指数C', quantity: null, estimatedAmount: 5_800, destination: 'CASH_ALIPAY', status: 'review', condition: '只在债券超过阶段目标、风险桶低于阶段目标且所有门禁通过时切换', reason: '资金来源复核，不是自动赎回指令' },
      { action: 'buy', symbol: '002611', name: '博时黄金ETF联接C', quantity: null, estimatedAmount: 5_800, destination: '002611', status: 'review', condition: '风险门禁、阶段上限、月度上限、20日间隔及实际现金均通过', reason: '单批风险预算上限' },
      { action: 'buy', symbol: '022430', name: '华夏中证A500ETF联接A', quantity: null, estimatedAmount: 5_800, destination: '022430', status: 'review', condition: '阶段权益存在缺口、月度上限、20日间隔及实际现金均通过', reason: '单批风险预算上限' },
    ],
  })),
] as const

export const ALIPAY_PERMANENT_PORTFOLIO_STRATEGY = {
  id: 'approved_allocation_v4_permanent_25_25_25_25',
  name: '支付宝永久组合25/25/25/25',
  label: '现金25%/黄金25%/长期债券25%/股票25%',
  effectiveFrom: '2027-01-01',
  effectiveUntil: null,
  weights: {
    cash: 25,
    gold: 25,
    bond: 25,
    equity: 25,
  },
} as const

export const ALIPAY_STRATEGY_TRANSITION_SCHEMA_VERSION = 'fams.alipay-strategy-transition.v1'

export type AlipayStrategyTransitionConfirmation = {
  schemaVersion: typeof ALIPAY_STRATEGY_TRANSITION_SCHEMA_VERSION
  confirmed: true
  confirmedAt: string
  confirmedBy: string
  fromStrategyId: typeof ALIPAY_ALLOCATION_STRATEGY.id
  toStrategyId: typeof ALIPAY_PERMANENT_PORTFOLIO_STRATEGY.id
}

export type AlipayAllocationStrategyStatus =
  | 'not_yet_effective'
  | 'active'
  | 'expired'
  | 'transition_confirmation_required'
  | 'permanent_active'

const shanghaiDate = (date: Date) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function getAlipayAllocationStrategyStatus(asOf = new Date()): AlipayAllocationStrategyStatus {
  const date = shanghaiDate(asOf)
  if (date < ALIPAY_ALLOCATION_STRATEGY.effectiveFrom) return 'not_yet_effective'
  if (ALIPAY_ALLOCATION_STRATEGY.effectiveUntil && date > ALIPAY_ALLOCATION_STRATEGY.effectiveUntil) return 'expired'
  return 'active'
}

export function isValidAlipayStrategyTransitionConfirmation(
  value: unknown,
): value is AlipayStrategyTransitionConfirmation {
  if (!value || typeof value !== 'object') return false
  const confirmation = value as Record<string, unknown>
  return confirmation.schemaVersion === ALIPAY_STRATEGY_TRANSITION_SCHEMA_VERSION
    && confirmation.confirmed === true
    && typeof confirmation.confirmedAt === 'string'
    && !Number.isNaN(Date.parse(confirmation.confirmedAt))
    && typeof confirmation.confirmedBy === 'string'
    && confirmation.confirmedBy.trim().length > 0
    && confirmation.fromStrategyId === ALIPAY_ALLOCATION_STRATEGY.id
    && confirmation.toStrategyId === ALIPAY_PERMANENT_PORTFOLIO_STRATEGY.id
}

export function resolveAlipayAllocationStrategy(
  settings: Record<string, unknown> = {},
  asOf = new Date(),
) {
  const highDefenseStatus = getAlipayAllocationStrategyStatus(asOf)
  const rawConfirmation = settings.alipayAllocationStrategyTransition
  const confirmation = isValidAlipayStrategyTransitionConfirmation(rawConfirmation)
    ? rawConfirmation
    : null

  if (highDefenseStatus === 'expired' && confirmation) {
    return {
      strategy: ALIPAY_PERMANENT_PORTFOLIO_STRATEGY,
      status: 'permanent_active' as const,
      confirmationRequired: false,
      manualDraftAllowed: true,
      confirmation,
      nextStrategy: null,
    }
  }

  if (highDefenseStatus === 'expired') {
    return {
      strategy: ALIPAY_ALLOCATION_STRATEGY,
      status: 'transition_confirmation_required' as const,
      confirmationRequired: true,
      manualDraftAllowed: false,
      confirmation: null,
      nextStrategy: ALIPAY_PERMANENT_PORTFOLIO_STRATEGY,
    }
  }

  return {
    strategy: ALIPAY_ALLOCATION_STRATEGY,
    status: highDefenseStatus,
    confirmationRequired: false,
    manualDraftAllowed: highDefenseStatus === 'active',
    confirmation: null,
    nextStrategy: highDefenseStatus === 'active' && ALIPAY_ALLOCATION_STRATEGY.effectiveUntil
      ? ALIPAY_PERMANENT_PORTFOLIO_STRATEGY
      : null,
  }
}
