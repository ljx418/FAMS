type BucketWeights = { cash: number; gold: number; bond: number; equity: number }
type InvestedBucket = Exclude<keyof BucketWeights, 'cash'>

type AttributionRow = {
  bucket: string
  grossPnlCny: number
  contributionPercentOfInitialCapital?: number
  shareOfTotalPnlPercent?: number
}

type StrategyEvidence = {
  strategy: { strategyId: string; displayName: string; weights: BucketWeights }
  metrics: { actualPnlCny?: number }
  assetAttribution?: AttributionRow[]
}

const round = (value: number, digits = 2) => {
  const factor = 10 ** digits
  return Math.round((value + Number.EPSILON) * factor) / factor
}

export const PORTFOLIO_DISASTER_RISK_POLICY = {
  schemaVersion: 'fams.portfolio-disaster-risk-policy.v1',
  version: '1.0.0',
  status: 'review',
  evidence: {
    goldSpotUsdPerOz: 4_016.30,
    goldSpotAsOf: '2026-10-23',
    goldSpotSource: 'https://pmm.umicore.com/en/prices/gold/',
    goldPeakUsdPerOz: 5_595,
    goldPeakDate: '2026-01-29',
    goldPeakSource: 'https://www.gold.org/goldhub/research/gold-mid-year-outlook-2026',
    industryAiscUsdPerOz: 1_785,
    industryAiscPeriod: '2026-Q1',
    industryAiscPublishedAt: '2026-08-24',
    industryAiscSource: 'https://www.gold.org/goldhub/gold-focus/2026/08/record-gold-prices-outpace-rising-mining-costs-q126',
  },
  thresholds: {
    spotToAisc: { warning: 2.25, danger: 3.00 },
    drawdownFromPeakPercent: { warning: -20, danger: -35 },
    goldShareOfTotalPnlPercent: { warning: 50, danger: 65 },
    goldWeightPercent: { policyLowerBand: 27, policyUpperBand: 33, danger: 33 },
    stressLossPercent: { warning: -10, danger: -15 },
    evidenceAgeDays: { marketBlocked: 7, costWarning: 183, costBlocked: 366 },
  },
  controls: {
    normal: 'follow_3pp_policy_band',
    warning: 'cap_incremental_gold_at_27pct_without_new_human_confirmation',
    danger: 'freeze_incremental_gold_and_compare_lower_gold_policies',
    blocked: 'freeze_incremental_gold_until_evidence_is_refreshed',
    automaticGoldSale: false,
  },
} as const

const rawStressLoss = (weights: BucketWeights, shocks: BucketWeights) => (
  weights.cash * shocks.cash + weights.gold * shocks.gold + weights.bond * shocks.bond + weights.equity * shocks.equity
) / 100
const stressLoss = (weights: BucketWeights, shocks: BucketWeights) => round(rawStressLoss(weights, shocks), 2)

export const PROPOSED_TRADE_STRESS_SCENARIOS = [
  { id: 'gold_down_35', label: '黄金单独下跌35%', shocks: { cash: 0, gold: -35, bond: 0, equity: 0 } },
  { id: 'equity_down_45', label: '权益单独下跌45%', shocks: { cash: 0, gold: 0, bond: 0, equity: -45 } },
  { id: 'synchronized_disaster', label: '黄金-35% / 权益-30% / 债券-8%', shocks: { cash: 0, gold: -35, bond: -8, equity: -30 } },
] as const

export function evaluateProposedTradeStressGate(input: {
  accountTotal: number
  currentBucketAmounts: BucketWeights
  targetBucket: InvestedBucket
  proposedAmount: number
  stageRiskBudgetWeights: BucketWeights
}) {
  const total = Number(input.accountTotal)
  const requested = Math.max(0, Number(input.proposedAmount))
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(requested)) {
    throw new Error('proposed_trade_stress_gate_input_invalid')
  }
  const toWeights = (amount: number): BucketWeights => ({
    cash: Math.max(0, Number(input.currentBucketAmounts.cash) - amount) / total * 100,
    gold: (Number(input.currentBucketAmounts.gold) + (input.targetBucket === 'gold' ? amount : 0)) / total * 100,
    bond: (Number(input.currentBucketAmounts.bond) + (input.targetBucket === 'bond' ? amount : 0)) / total * 100,
    equity: (Number(input.currentBucketAmounts.equity) + (input.targetBucket === 'equity' ? amount : 0)) / total * 100,
  })
  const preTradeWeights = toWeights(0)
  const limits = PROPOSED_TRADE_STRESS_SCENARIOS.map((scenario) => ({
    ...scenario,
    maximumAllowedLossPercent: rawStressLoss(input.stageRiskBudgetWeights, scenario.shocks),
    preTradeLossPercent: rawStressLoss(preTradeWeights, scenario.shocks),
  }))
  const evaluateAmount = (amount: number) => {
    const weights = toWeights(amount)
    const scenarios = limits.map((scenario) => {
      const postTradeLossPercent = rawStressLoss(weights, scenario.shocks)
      return {
        id: scenario.id,
        label: scenario.label,
        maximumAllowedLossPercent: scenario.maximumAllowedLossPercent,
        preTradeLossPercent: scenario.preTradeLossPercent,
        postTradeLossPercent,
        passed: postTradeLossPercent >= scenario.maximumAllowedLossPercent - 1e-9,
      }
    })
    return { weights, scenarios, passed: scenarios.every((scenario) => scenario.passed) }
  }
  const zero = evaluateAmount(0)
  let approved = 0
  if (zero.passed && requested > 0) {
    const full = evaluateAmount(requested)
    if (full.passed) approved = requested
    else {
      let low = 0
      let high = requested
      for (let index = 0; index < 48; index += 1) {
        const midpoint = (low + high) / 2
        if (evaluateAmount(midpoint).passed) low = midpoint
        else high = midpoint
      }
      approved = Math.floor((low + Number.EPSILON) * 100) / 100
    }
  }
  const approvedEvaluation = evaluateAmount(approved)
  const failed = approvedEvaluation.scenarios.filter((scenario) => !scenario.passed)
  const bindingScenario = approvedEvaluation.scenarios
    .map((scenario) => ({
      ...scenario,
      remainingBudgetPercentagePoints: round(scenario.postTradeLossPercent - scenario.maximumAllowedLossPercent, 4),
    }))
    .sort((left, right) => left.remainingBudgetPercentagePoints - right.remainingBudgetPercentagePoints)[0] || null
  return {
    schemaVersion: 'portfolio.proposed-trade-stress-gate.v1',
    status: approved + 0.005 >= requested ? 'passed' : approved > 0 ? 'reduced' : 'blocked',
    targetBucket: input.targetBucket,
    requestedAmount: round(requested, 2),
    approvedAmount: round(approved, 2),
    withheldAmount: round(Math.max(0, requested - approved), 2),
    preTradeWeights: Object.fromEntries(Object.entries(preTradeWeights).map(([key, value]) => [key, round(value, 4)])) as BucketWeights,
    postTradeWeights: Object.fromEntries(Object.entries(approvedEvaluation.weights).map(([key, value]) => [key, round(value, 4)])) as BucketWeights,
    preExistingBreach: !zero.passed,
    bindingScenarioId: bindingScenario?.id || null,
    scenarios: approvedEvaluation.scenarios.map((scenario) => ({
      ...scenario,
      maximumAllowedLossPercent: round(scenario.maximumAllowedLossPercent, 4),
      preTradeLossPercent: round(scenario.preTradeLossPercent, 4),
      postTradeLossPercent: round(scenario.postTradeLossPercent, 4),
    })),
    blockingCodes: [
      ...(!zero.passed ? ['pre_trade_stage_stress_budget_already_breached'] : []),
      ...(approved + 0.005 < requested ? ['proposed_trade_stress_budget_exceeded'] : []),
      ...(failed.length > 0 ? ['approved_amount_still_fails_stress_budget'] : []),
    ],
  }
}

export function buildPortfolioDisasterRiskAssessment(input: {
  asOfDate: string
  currentWeights: BucketWeights
  targetStrategy: StrategyEvidence
}) {
  const policy = PORTFOLIO_DISASTER_RISK_POLICY
  const attribution = input.targetStrategy.assetAttribution?.find((row) => row.bucket === 'gold')
  const totalPnl = Number(input.targetStrategy.metrics.actualPnlCny || 0)
  const goldShareOfTotalPnlPercent = round(
    Number.isFinite(Number(attribution?.shareOfTotalPnlPercent))
      ? Number(attribution?.shareOfTotalPnlPercent)
      : Math.abs(totalPnl) > 0.0001
        ? Number(attribution?.grossPnlCny || 0) / totalPnl * 100
        : 0,
  )
  const goldContributionPercentOfInitialCapital = round(Number(attribution?.contributionPercentOfInitialCapital || 0))
  const spotToAisc = round(policy.evidence.goldSpotUsdPerOz / policy.evidence.industryAiscUsdPerOz, 3)
  const drawdownFromPeakPercent = round((policy.evidence.goldSpotUsdPerOz / policy.evidence.goldPeakUsdPerOz - 1) * 100)
  const ageDays = (date: string) => Math.max(0, Math.floor((Date.parse(`${input.asOfDate}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000))
  const marketEvidenceAgeDays = ageDays(policy.evidence.goldSpotAsOf)
  const costEvidenceAgeDays = ageDays(policy.evidence.industryAiscPublishedAt)
  const evidenceBlocked = !Number.isFinite(policy.evidence.goldSpotUsdPerOz)
    || !Number.isFinite(policy.evidence.industryAiscUsdPerOz)
    || marketEvidenceAgeDays > policy.thresholds.evidenceAgeDays.marketBlocked
    || costEvidenceAgeDays > policy.thresholds.evidenceAgeDays.costBlocked

  const triggers = [
    {
      code: 'evidence_freshness',
      level: evidenceBlocked ? 'blocked' : costEvidenceAgeDays > policy.thresholds.evidenceAgeDays.costWarning ? 'warning' : 'normal',
      value: Math.max(marketEvidenceAgeDays, costEvidenceAgeDays),
      unit: 'days since publication/observation',
      interpretation: `行情证据${marketEvidenceAgeDays}日；AISC发布证据${costEvidenceAgeDays}日。行情超过7日或成本发布超过366日时冻结新增黄金。`,
    },
    {
      code: 'gold_spot_to_industry_aisc_elevated',
      level: spotToAisc >= policy.thresholds.spotToAisc.danger ? 'danger' : spotToAisc >= policy.thresholds.spotToAisc.warning ? 'warning' : 'normal',
      value: spotToAisc,
      unit: 'x',
      interpretation: '衡量矿企利润和供给激励，不是黄金公允价值倍数。',
    },
    {
      code: 'gold_drawdown_from_2026_peak',
      level: drawdownFromPeakPercent <= policy.thresholds.drawdownFromPeakPercent.danger ? 'danger' : drawdownFromPeakPercent <= policy.thresholds.drawdownFromPeakPercent.warning ? 'warning' : 'normal',
      value: drawdownFromPeakPercent,
      unit: '%',
      interpretation: '显示高波动和趋势破坏；回撤本身不等于便宜。',
    },
    {
      code: 'gold_profit_attribution_concentration',
      level: goldShareOfTotalPnlPercent >= policy.thresholds.goldShareOfTotalPnlPercent.danger ? 'danger' : goldShareOfTotalPnlPercent >= policy.thresholds.goldShareOfTotalPnlPercent.warning ? 'warning' : 'normal',
      value: goldShareOfTotalPnlPercent,
      unit: '% of total strategy PnL',
      interpretation: '使用黄金累计毛损益除以组合累计盈利；与占期初本金贡献率分开。',
    },
    {
      code: 'current_gold_weight_policy_band',
      level: input.currentWeights.gold > policy.thresholds.goldWeightPercent.danger ? 'danger' : 'normal',
      value: round(input.currentWeights.gold),
      unit: '% portfolio weight',
      interpretation: '当前穿透黄金权重，超过33%才构成政策上限突破。',
    },
  ] as const

  const liveLevel = triggers.some((item) => item.level === 'blocked')
    ? 'blocked'
    : triggers.some((item) => item.level === 'danger')
    ? 'danger'
    : triggers.some((item) => item.level === 'warning')
      ? 'warning'
      : 'normal'
  const stressScenarios = [
    { id: 'gold_down_20', label: '黄金单独下跌20%', shocks: { cash: 0, gold: -20, bond: 0, equity: 0 }, estimatedPortfolioLossPercent: stressLoss(input.targetStrategy.strategy.weights, { cash: 0, gold: -20, bond: 0, equity: 0 }) },
    { id: 'gold_down_35', label: '黄金单独下跌35%', shocks: { cash: 0, gold: -35, bond: 0, equity: 0 }, estimatedPortfolioLossPercent: stressLoss(input.targetStrategy.strategy.weights, { cash: 0, gold: -35, bond: 0, equity: 0 }) },
    { id: 'gold_down_45', label: '黄金单独下跌45%', shocks: { cash: 0, gold: -45, bond: 0, equity: 0 }, estimatedPortfolioLossPercent: stressLoss(input.targetStrategy.strategy.weights, { cash: 0, gold: -45, bond: 0, equity: 0 }) },
    { id: 'synchronized_disaster', label: '黄金-35% / 权益-30% / 债券-8%', shocks: { cash: 0, gold: -35, bond: -8, equity: -30 }, estimatedPortfolioLossPercent: stressLoss(input.targetStrategy.strategy.weights, { cash: 0, gold: -35, bond: -8, equity: -30 }) },
  ]
  const worstStress = Math.min(...stressScenarios.map((item) => item.estimatedPortfolioLossPercent))
  const stressLevel = worstStress <= policy.thresholds.stressLossPercent.danger ? 'danger' : worstStress <= policy.thresholds.stressLossPercent.warning ? 'warning' : 'normal'

  return {
    schemaVersion: 'portfolio.disaster-risk-assessment.v1',
    policyVersion: policy.version,
    generatedAt: new Date().toISOString(),
    asOfDate: input.asOfDate,
    status: liveLevel,
    valuationConclusion: 'elevated_margin_and_high_uncertainty_not_a_cost_based_fair_value_proof',
    evidence: policy.evidence,
    metrics: {
      spotToIndustryAisc: spotToAisc,
      drawdownFrom2026PeakPercent: drawdownFromPeakPercent,
      goldShareOfTotalPnlPercent,
      goldContributionPercentOfInitialCapital,
      currentGoldWeightPercent: round(input.currentWeights.gold),
      targetGoldWeightPercent: round(input.targetStrategy.strategy.weights.gold),
      marketEvidenceAgeDays,
      costEvidenceAgeDays,
    },
    triggers,
    stressScenarios,
    stressLevel,
    controls: {
      automaticGoldSale: false,
      incrementalGoldAction: liveLevel === 'blocked'
        ? 'freeze_until_evidence_refresh'
        : liveLevel === 'danger'
        ? 'freeze'
        : liveLevel === 'warning'
          ? 'cap_at_27pct_then_require_human_confirmation'
          : 'follow_target_band',
      manualReviewRequired: liveLevel !== 'normal',
      targetPolicyChanged: false,
      alternativePoliciesRequiredOnDanger: ['10/20/35/35', '10/25/35/30', '10/30/30/30'],
    },
    caveats: [
      '黄金没有现金流，AISC不能作为DCF意义上的内在价值。',
      '全球存量黄金远大于年度新增开采量，价格由货币、实际利率、汇率、央行与投资需求共同决定。',
      '压力场景用于检验承受力，不是价格预测。',
    ],
  }
}

