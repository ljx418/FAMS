import { createHash } from 'node:crypto'

export type PortfolioBucket = 'cash' | 'gold' | 'bond' | 'equity'
export type PortfolioWeights = Record<PortfolioBucket, number>

export type PortfolioDecisionStage = {
  stageId: string
  name: string
  startDate: string
  endDate: string | null
  weights: PortfolioWeights
  objective?: string
  estimatedSynchronizedStressLossPercent?: number
}

const BUCKETS: PortfolioBucket[] = ['cash', 'gold', 'bond', 'equity']

const round = (value: number, digits = 4) => {
  const factor = 10 ** digits
  return Math.round((value + Number.EPSILON) * factor) / factor
}

const assertIsoDate = (value: string, code: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new Error(code)
  }
}

const assertWeights = (weights: PortfolioWeights, code: string) => {
  const values = BUCKETS.map((bucket) => Number(weights?.[bucket]))
  if (values.some((value) => !Number.isFinite(value) || value < 0 || value > 100)) throw new Error(code)
  if (Math.abs(values.reduce((sum, value) => sum + value, 0) - 100) > 0.0001) throw new Error(code)
}

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, child]) => [key, canonical(child)]))
}

export function resolvePortfolioDecisionStage(stages: PortfolioDecisionStage[], asOfDate: string) {
  assertIsoDate(asOfDate, 'portfolio_decision_as_of_date_invalid')
  if (!Array.isArray(stages) || stages.length === 0) throw new Error('portfolio_decision_stages_missing')
  stages.forEach((stage, index) => {
    assertIsoDate(stage.startDate, `portfolio_decision_stage_start_invalid:${index}`)
    if (stage.endDate) assertIsoDate(stage.endDate, `portfolio_decision_stage_end_invalid:${index}`)
    assertWeights(stage.weights, `portfolio_decision_stage_weights_invalid:${index}`)
  })
  const active = stages.find((stage) => stage.startDate <= asOfDate && (!stage.endDate || asOfDate <= stage.endDate))
  if (active) return active
  if (asOfDate < stages[0].startDate) return stages[0]
  throw new Error('portfolio_decision_stage_not_resolved')
}

export function buildPortfolioDecisionKernel(input: {
  asOfDate: string
  accountTotal: number
  currentWeights: PortfolioWeights
  terminalTargetWeights: PortfolioWeights
  stages: PortfolioDecisionStage[]
  driftThresholdPercentagePoints: number
}) {
  if (!Number.isFinite(input.accountTotal) || input.accountTotal <= 0) throw new Error('portfolio_decision_account_total_invalid')
  if (!Number.isFinite(input.driftThresholdPercentagePoints) || input.driftThresholdPercentagePoints <= 0) {
    throw new Error('portfolio_decision_drift_threshold_invalid')
  }
  assertWeights(input.currentWeights, 'portfolio_decision_current_weights_invalid')
  assertWeights(input.terminalTargetWeights, 'portfolio_decision_terminal_weights_invalid')
  const activeStage = resolvePortfolioDecisionStage(input.stages, input.asOfDate)

  const bucketDecisions = BUCKETS.map((bucket) => {
    const currentWeightPercent = Number(input.currentWeights[bucket])
    const targetWeightPercent = Number(activeStage.weights[bucket])
    const terminalTargetWeightPercent = Number(input.terminalTargetWeights[bucket])
    const gapPercentagePoints = targetWeightPercent - currentWeightPercent
    const terminalGapPercentagePoints = terminalTargetWeightPercent - currentWeightPercent
    const triggered = Math.abs(gapPercentagePoints) > input.driftThresholdPercentagePoints
    const rawGapAmount = input.accountTotal * gapPercentagePoints / 100
    return {
      bucket,
      currentWeightPercent: round(currentWeightPercent),
      targetWeightPercent: round(targetWeightPercent),
      terminalTargetWeightPercent: round(terminalTargetWeightPercent),
      gapPercentagePoints: round(gapPercentagePoints),
      terminalGapPercentagePoints: round(terminalGapPercentagePoints),
      currentAmount: round(input.accountTotal * currentWeightPercent / 100, 2),
      targetAmount: round(input.accountTotal * targetWeightPercent / 100, 2),
      terminalTargetAmount: round(input.accountTotal * terminalTargetWeightPercent / 100, 2),
      rawGapAmount: round(rawGapAmount, 2),
      gapAmount: round(rawGapAmount, 2),
      recommendedAdjustmentAmount: triggered ? round(rawGapAmount, 2) : null,
      decision: triggered ? (gapPercentagePoints > 0 ? 'increase' : 'decrease') : 'observe',
      direction: gapPercentagePoints > 0.0001 ? 'increase' : gapPercentagePoints < -0.0001 ? 'decrease' : 'hold',
      trigger: {
        rule: 'absolute_gap_strictly_greater_than_threshold',
        thresholdPercentagePoints: input.driftThresholdPercentagePoints,
        satisfied: triggered,
      },
      policyBand: {
        lowerWeightPercent: round(Math.max(0, targetWeightPercent - input.driftThresholdPercentagePoints)),
        upperWeightPercent: round(Math.min(100, targetWeightPercent + input.driftThresholdPercentagePoints)),
        outsideBand: triggered,
      },
    }
  })

  const evidence = {
    schemaVersion: 'portfolio.decision-kernel.v1',
    asOfDate: input.asOfDate,
    accountTotal: round(input.accountTotal, 2),
    activeStageId: activeStage.stageId,
    currentWeights: input.currentWeights,
    implementationTargetWeights: activeStage.weights,
    terminalTargetWeights: input.terminalTargetWeights,
    driftThresholdPercentagePoints: input.driftThresholdPercentagePoints,
    bucketDecisions,
  }
  const decisionKernelHash = createHash('sha256').update(JSON.stringify(canonical(evidence))).digest('hex')

  return {
    ...evidence,
    decisionKernelHash,
    activeStage,
    amountSemantics: {
      rawGapAmount: 'diagnostic_only',
      recommendedAdjustmentAmount: 'null_unless_strict_drift_trigger_is_satisfied',
      automaticOrderCreationAllowed: false,
    },
  }
}
