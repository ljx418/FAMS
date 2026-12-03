const TRADE_PRECISION_KEYS = new Set([
  'amount',
  'fullAmount',
  'firstTrancheAmount',
  'first_tranche_amount',
  'suggestedAmount',
  'suggested_amount',
  'suggestedQuantity',
  'suggested_quantity',
  'quantity',
  'shares',
  'requestedShares',
  'redeemableShares',
  'openShares',
  'lockedShares',
  'estimatedAmount',
  'baseApprovedAmount',
  'implementationApprovedAmount',
  'riskApprovedAmount',
  'manualReviewAmount',
  'approvedAmount',
  'approvedDeploymentThisReviewAmount',
  'baseApprovedAmountCny',
  'notionalCny',
  'costCny',
  'targetValue',
  'target_value',
  'gapValue',
  'gap_value',
  'lowerAmount',
  'upperAmount',
  'currentAmount',
  'targetAmount',
  'gapAmount',
  'terminalTargetAmount',
  'finalTargetValue',
  'bondReductionTarget',
  'goldIncreaseTarget',
  'equityNetIncreaseTarget',
  'cashIncreaseTarget',
  'rawApprovedAmountBeforeTacticalOverlay',
  'finalApprovedAmount',
  'withheldAmount',
  'maxPerBatchAmount',
  'maxCombinedRiskAddsPerMonthAmount',
  'simulatedPostTradeBucketAmount',
  'stageBucketCeilingAmount',
  'simulatedPostTradeCashAmount',
  'stageCashFloorAmount',
  'maxAnyInstrumentBuyAmount',
  'maxTotalDeploymentPerReviewAmount',
])

function redactTradePrecision(value: any): any {
  if (Array.isArray(value)) return value.map(redactTradePrecision)
  if (!value || typeof value !== 'object' || value instanceof Date) return value
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [
    key,
    TRADE_PRECISION_KEYS.has(key) ? null : redactTradePrecision(child),
  ]))
}

export function projectTradePrecisionForPublic<T>(value: T, transactionGrade: boolean): T {
  if (transactionGrade) return value
  const projected = redactTradePrecision(value) as T
  if (!projected || typeof projected !== 'object' || Array.isArray(projected)) return projected
  return {
    ...projected,
    amountDisclosure: 'withheld_non_transaction_grade',
    precisionRedacted: true,
  }
}

export function projectAllocationPlanForPublic<T>(value: T, transactionGrade: boolean): T {
  return projectTradePrecisionForPublic(value, transactionGrade)
}

export function projectOneClickContextForPublic<T extends Record<string, any>>(value: T, transactionGrade: boolean): T {
  if (transactionGrade) return value
  return {
    ...value,
    allocation: value.allocation ? {
      ...value.allocation,
      plan: projectAllocationPlanForPublic(value.allocation.plan, false),
      accountSummary: projectTradePrecisionForPublic(value.allocation.accountSummary, false),
    } : value.allocation,
    tradeDrafts: projectTradePrecisionForPublic(value.tradeDrafts || [], false),
    amountDisclosure: 'withheld_non_transaction_grade',
    precisionRedacted: true,
  }
}

export function projectReviewReportForPublic<T extends Record<string, any>>(value: T): T {
  const transactionGrade = value?.allocation?.plan?.executionDecisionBindingValid === true
    || value?.oneClickWorkflow?.allocation?.plan?.executionDecisionBindingValid === true
  if (transactionGrade) return value
  return {
    ...value,
    allocation: value.allocation ? projectTradePrecisionForPublic(value.allocation, false) : value.allocation,
    oneClickWorkflow: value.oneClickWorkflow
      ? projectOneClickContextForPublic(value.oneClickWorkflow, false)
      : value.oneClickWorkflow,
    amountDisclosure: 'withheld_non_transaction_grade',
    precisionRedacted: true,
  }
}
