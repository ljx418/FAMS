export type PortfolioBucket = 'cash' | 'gold' | 'bond' | 'equity'

export type PortfolioWeights = Partial<Record<PortfolioBucket, number>>

export type PriceState = 'stable' | 'mixed' | 'neutral' | 'falling' | 'stress' | 'blocked' | 'not_applicable'
export type ResearchInputStatus = 'ready' | 'missing' | 'future_pending'

export type PortfolioDrawdownGate = {
  status?: string
  state?: string
  inputStatus?: ResearchInputStatus | string
  drawdownPercent?: number | null
  multiplier?: number | null
  blockingCodes?: string[]
  reasons?: string[]
  curveBasis?: string
  executionQualified?: boolean
}

export type PriceAwareExecutionPolicy = {
  schemaVersion?: string
  mode?: string
  reviewFrequency?: string
  evaluatedAsOf?: string | null
  nextReviewDate?: string | null
  portfolioDrawdownGate?: PortfolioDrawdownGate | null
  priceGates?: Partial<Record<'gold' | 'equity', {
    inputStatus?: string
    state?: PriceState | string
    multiplier?: number | null
    evidenceLastDate?: string | null
    blockingCodes?: string[]
    reasons?: string[]
    indicators?: {
      drawdownFrom52WeekHighPercent?: number | null
      volatilityPercentile?: number | null
    } | null
  }>> | null
  missingRiskDataAction?: string
  scenarioReview?: {
    status?: string
    approvalInputHash?: string | null
    blockingCodes?: string[]
    promotionAssessment?: {
      status?: string
      automaticTradingAllowed?: boolean
      gates?: Array<{ gate?: string; observed?: number; required?: string; passed?: boolean }>
    }
  } | null
  proposedTradeStressReview?: {
    status?: string
    buyLegCount?: number
    reviewedLegCount?: number
    reducedLegCount?: number
    blockedLegCount?: number
    approvalInputHash?: string | null
    automaticTradingAllowed?: boolean
  } | null
}

export type PriceAwareLegExecution = {
  appliesToRiskBuy?: boolean
  inputStatus?: ResearchInputStatus | string
  priceState?: PriceState | string
  rawApprovedAmountBeforeTacticalOverlay?: number | null
  priceMultiplier?: number | null
  portfolioDrawdownMultiplier?: number | null
  finalApprovedAmount?: number | null
  blockingCodes?: string[]
  reasons?: string[]
  evaluatedAsOf?: string | null
  nextReviewDate?: string | null
}

export type PortfolioTradeLeg = {
  id?: string
  scheduledDate?: string
  action?: string
  symbol?: string
  name?: string
  implementationApprovedAmount?: number | null
  riskApprovedAmount?: number | null
  allocationControls?: { targetBucket?: PortfolioBucket | string } | null
  proposedTradeStressGate?: {
    status?: 'passed' | 'reduced' | 'blocked' | string
    requestedAmount?: number | null
    approvedAmount?: number | null
    withheldAmount?: number | null
    bindingScenarioId?: string | null
    blockingCodes?: string[]
    approvalInputHash?: string | null
  } | null
  priceAwareExecution?: PriceAwareLegExecution | null
}

export type PortfolioAdviceObservabilitySource = {
  currentWeights?: PortfolioWeights | null
  targetWeights?: PortfolioWeights | null
  terminalTargetWeights?: PortfolioWeights | null
  implementationTarget?: {
    stageId?: string
    stageName?: string
    weights?: PortfolioWeights | null
  } | null
  priceAwareExecutionPolicy?: PriceAwareExecutionPolicy | null
  tradeAdvice?: PortfolioTradeLeg[] | null
  transactionReadiness?: {
    isTransactionGrade?: boolean
    blockingGates?: string[]
  } | null
}

export type NormalizedRiskLeg = {
  id: string
  scheduledDate: string
  symbol: string
  name: string
  inputStatus: ResearchInputStatus
  priceState: PriceState
  rawApprovedAmount: number | null
  priceMultiplier: number | null
  drawdownMultiplier: number | null
  finalApprovedAmount: number | null
  displayFinalApprovedAmount: number
  frozenBySafetyFallback: boolean
  blockingCodes: string[]
  reasons: string[]
  evaluatedAsOf: string | null
  nextReviewDate: string | null
  stressGateStatus: 'passed' | 'reduced' | 'blocked' | 'missing'
  stressWithheldAmount: number | null
  stressBindingScenarioId: string | null
  stressApprovalInputHash: string | null
}

const BUCKETS: PortfolioBucket[] = ['cash', 'gold', 'bond', 'equity']

const finiteNumberOrNull = (value: unknown) => {
  const parsed = Number(value)
  return value !== null && value !== undefined && Number.isFinite(parsed) ? parsed : null
}

const toStringList = (value: unknown) => Array.isArray(value)
  ? value.map(item => String(item)).filter(Boolean)
  : []

export const normalizeWeights = (value: PortfolioWeights | null | undefined): Record<PortfolioBucket, number | null> => (
  Object.fromEntries(BUCKETS.map(bucket => [bucket, finiteNumberOrNull(value?.[bucket])])) as Record<PortfolioBucket, number | null>
)

export const isRiskBuyLeg = (leg: PortfolioTradeLeg) => {
  if (leg.action !== 'buy') return false
  if (leg.priceAwareExecution?.appliesToRiskBuy != null) return Boolean(leg.priceAwareExecution.appliesToRiskBuy)
  if (leg.riskApprovedAmount != null) return true
  return ['gold', 'equity'].includes(String(leg.allocationControls?.targetBucket || ''))
}

const normalizeInputStatus = (value: unknown): ResearchInputStatus => (
  value === 'ready' || value === 'future_pending' ? value : 'missing'
)

const normalizePriceState = (value: unknown): PriceState => (
  ['stable', 'mixed', 'neutral', 'falling', 'stress', 'blocked', 'not_applicable'].includes(String(value))
    ? value as PriceState
    : 'blocked'
)

const isUnitMultiplier = (value: number | null) => value != null && value >= 0 && value <= 1
const isKnownPriceState = (value: unknown) => (
  ['stable', 'mixed', 'neutral', 'falling', 'stress', 'blocked', 'not_applicable'].includes(String(value))
)

const isDrawdownPolicyReady = (policy: PriceAwareExecutionPolicy | null | undefined) => {
  const gate = policy?.portfolioDrawdownGate
  return Boolean(policy)
    && normalizeInputStatus(gate?.inputStatus) === 'ready'
    && finiteNumberOrNull(gate?.drawdownPercent) != null
    && isUnitMultiplier(finiteNumberOrNull(gate?.multiplier))
    && Boolean(policy?.evaluatedAsOf)
    && Boolean(policy?.nextReviewDate)
}

const hasValidPerLegStressEvidence = (leg: PortfolioTradeLeg) => {
  if (leg.action !== 'buy') return true
  const gate = leg.proposedTradeStressGate
  const approvedAmount = finiteNumberOrNull(gate?.approvedAmount)
  const implementationApprovedAmount = finiteNumberOrNull(leg.implementationApprovedAmount)
  const overlayFinalAmount = finiteNumberOrNull(leg.priceAwareExecution?.finalApprovedAmount)
  return ['passed', 'reduced', 'blocked'].includes(String(gate?.status))
    && Boolean(gate?.approvalInputHash)
    && approvedAmount != null
    && approvedAmount >= 0
    && implementationApprovedAmount != null
    && Math.abs(approvedAmount - implementationApprovedAmount) <= 0.01
    && overlayFinalAmount != null
    && Math.abs(approvedAmount - overlayFinalAmount) <= 0.01
}

export const normalizeRiskLeg = (
  leg: PortfolioTradeLeg,
  policy: PriceAwareExecutionPolicy | null | undefined,
): NormalizedRiskLeg => {
  const overlay = leg.priceAwareExecution
  const inputStatus = normalizeInputStatus(overlay?.inputStatus)
  const rawApprovedAmount = finiteNumberOrNull(overlay?.rawApprovedAmountBeforeTacticalOverlay)
  const priceMultiplier = finiteNumberOrNull(overlay?.priceMultiplier)
  const drawdownMultiplier = finiteNumberOrNull(overlay?.portfolioDrawdownMultiplier)
  const backendFinal = finiteNumberOrNull(overlay?.finalApprovedAmount)
  const stressApprovedAmount = finiteNumberOrNull(leg.proposedTradeStressGate?.approvedAmount)
  const stressApprovalInputHash = String(leg.proposedTradeStressGate?.approvalInputHash || '') || null
  const stressGateReady = ['passed', 'reduced', 'blocked'].includes(String(leg.proposedTradeStressGate?.status))
    && stressApprovedAmount != null
    && stressApprovedAmount >= 0
    && stressApprovalInputHash != null
    && backendFinal != null
    && Math.abs(stressApprovedAmount - backendFinal) <= 0.01
  const researchReady = Boolean(overlay)
    && inputStatus === 'ready'
    && isDrawdownPolicyReady(policy)
    && rawApprovedAmount != null
    && rawApprovedAmount >= 0
    && isUnitMultiplier(priceMultiplier)
    && isUnitMultiplier(drawdownMultiplier)
    && backendFinal != null
    && backendFinal >= 0
    && backendFinal <= rawApprovedAmount + 0.01
    && stressGateReady
    && isKnownPriceState(overlay?.priceState)
    && Boolean(overlay?.evaluatedAsOf)
    && Boolean(overlay?.nextReviewDate || policy?.nextReviewDate)
  const frozenBySafetyFallback = !researchReady || backendFinal == null
  const stressGateStatus = ['passed', 'reduced', 'blocked'].includes(String(leg.proposedTradeStressGate?.status))
    ? leg.proposedTradeStressGate!.status as 'passed' | 'reduced' | 'blocked'
    : 'missing'
  const fallbackReason = inputStatus === 'future_pending'
    ? '计划日尚未到达；不沿用今天的价格信号，届时重新运行工作流。'
    : '研究数据不足/暂停风险买入。'
  return {
    id: String(leg.id || `${leg.scheduledDate || 'undated'}:${leg.symbol || 'unknown'}`),
    scheduledDate: String(leg.scheduledDate || '—'),
    symbol: String(leg.symbol || '—'),
    name: String(leg.name || '未命名标的'),
    inputStatus,
    priceState: normalizePriceState(overlay?.priceState),
    rawApprovedAmount,
    priceMultiplier,
    drawdownMultiplier,
    finalApprovedAmount: researchReady ? backendFinal : null,
    displayFinalApprovedAmount: researchReady && backendFinal != null ? backendFinal : 0,
    frozenBySafetyFallback,
    blockingCodes: [
      ...toStringList(policy?.portfolioDrawdownGate?.blockingCodes),
      ...toStringList(overlay?.blockingCodes),
      ...toStringList(leg.proposedTradeStressGate?.blockingCodes),
      ...(frozenBySafetyFallback ? ['FRONTEND_FAIL_CLOSED'] : []),
    ].filter((item, index, list) => list.indexOf(item) === index),
    reasons: [
      ...toStringList(policy?.portfolioDrawdownGate?.reasons),
      ...toStringList(overlay?.reasons),
      ...(frozenBySafetyFallback ? [fallbackReason] : []),
    ].filter((item, index, list) => list.indexOf(item) === index),
    evaluatedAsOf: overlay?.evaluatedAsOf ? String(overlay.evaluatedAsOf) : null,
    nextReviewDate: overlay?.nextReviewDate
      ? String(overlay.nextReviewDate)
      : policy?.nextReviewDate
        ? String(policy.nextReviewDate)
        : null,
    stressGateStatus,
    stressWithheldAmount: finiteNumberOrNull(leg.proposedTradeStressGate?.withheldAmount),
    stressBindingScenarioId: leg.proposedTradeStressGate?.bindingScenarioId
      ? String(leg.proposedTradeStressGate.bindingScenarioId)
      : null,
    stressApprovalInputHash,
  }
}

export const normalizePortfolioExecutionObservability = (advice: PortfolioAdviceObservabilitySource) => {
  const policy = advice.priceAwareExecutionPolicy || null
  const drawdownInputStatus = normalizeInputStatus(policy?.portfolioDrawdownGate?.inputStatus)
  const policyReady = isDrawdownPolicyReady(policy)
  const scenarioReviewReady = policy?.scenarioReview?.status === 'eligible_for_manual_review'
    && Boolean(policy.scenarioReview.approvalInputHash)
    && toStringList(policy.scenarioReview.blockingCodes).length === 0
    && policy.scenarioReview.promotionAssessment?.status === 'ELIGIBLE_FOR_MANUAL_REVIEW'
  const buyLegs = (advice.tradeAdvice || []).filter(leg => leg.action === 'buy')
  const proposedTradeStressReady = policy?.proposedTradeStressReview?.status === 'complete_manual_review_only'
    && Boolean(policy.proposedTradeStressReview.approvalInputHash)
    && Number(policy.proposedTradeStressReview.reviewedLegCount || 0) === Number(policy.proposedTradeStressReview.buyLegCount || 0)
    && Number(policy.proposedTradeStressReview.buyLegCount || 0) === buyLegs.length
    && buyLegs.every(hasValidPerLegStressEvidence)
  const transactionPolicyReady = policyReady
    && policy?.portfolioDrawdownGate?.executionQualified === true
    && scenarioReviewReady
    && proposedTradeStressReady
    && advice.transactionReadiness?.isTransactionGrade === true
  const riskLegs = (advice.tradeAdvice || [])
    .filter(isRiskBuyLeg)
    .map(leg => normalizeRiskLeg(leg, policy))
  return {
    currentWeights: normalizeWeights(advice.currentWeights),
    stageWeights: normalizeWeights(advice.implementationTarget?.weights || advice.targetWeights),
    terminalWeights: normalizeWeights(advice.terminalTargetWeights),
    stageId: advice.implementationTarget?.stageId || null,
    stageName: advice.implementationTarget?.stageName || null,
    policy,
    policyReady,
    transactionPolicyReady,
    scenarioReviewReady,
    proposedTradeStressReady,
    drawdownInputStatus,
    riskLegs,
    failClosed: !transactionPolicyReady || riskLegs.some(leg => leg.frozenBySafetyFallback),
  }
}

