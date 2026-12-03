export type PortfolioExecutionAction = 'redeem' | 'buy'

export type PortfolioExecutionStatus =
  | 'draft'
  | 'blocked_locked'
  | 'release_verified'
  | 'awaiting_settlement'
  | 'awaiting_fill'
  | 'settled'
  | 'cooling_off'
  | 'recalculation_ready'
  | 'execution_reconciled'
  | 'voided'

export type PortfolioExecutionEventType =
  | 'share_lock_observed'
  | 'share_opening_observed'
  | 'redemption_submitted'
  | 'settlement_in_transit'
  | 'actual_fill_confirmed'
  | 'settlement_confirmed'
  | 'cooling_started'
  | 'cooling_completed'
  | 'purchase_submitted'
  | 'batch_voided'

export const EXECUTION_ACTIONS: PortfolioExecutionAction[] = ['redeem', 'buy']
export const EXECUTION_EVENT_TYPES: PortfolioExecutionEventType[] = [
  'share_lock_observed',
  'share_opening_observed',
  'redemption_submitted',
  'settlement_in_transit',
  'actual_fill_confirmed',
  'settlement_confirmed',
  'cooling_started',
  'cooling_completed',
  'purchase_submitted',
  'batch_voided',
]

export interface PortfolioExecutionState {
  status: PortfolioExecutionStatus
  eligibility?: {
    asOf: string
    totalShares: number
    openShares: number
    lockedShares: number
    unlockAt: string | null
    feeRate: number | null
    quotedFeeAmount: number | null
    evidenceRef: string
  }
  submission?: {
    submittedAt: string
    quantity: number | null
    amount: number | null
    externalReference: string
    evidenceRef: string
  }
  inTransit?: {
    observedAt: string
    expectedSettlementDate: string | null
    evidenceRef: string
  }
  actualFill?: {
    filledAt: string
    quantity: number
    grossAmount: number
    price: number | null
    feeAmount: number
    evidenceRef: string
  }
  settlement?: {
    settledAt: string
    grossAmount: number
    feeAmount: number
    netAmount: number
    evidenceRef: string
  }
  coolingOff?: {
    startedAt: string
    eligibleReviewDate: string
    minimumCommonTradingDays: number
    completedAt: string | null
    commonTradingDaysElapsed: number
    evidenceRef: string
  }
  voidReason?: string
}

export interface ApplyPortfolioExecutionEventInput {
  action: PortfolioExecutionAction
  current: PortfolioExecutionState
  eventType: PortfolioExecutionEventType
  payload: Record<string, unknown>
  occurredAt: string
}

export function workflowError(message: string, code: string, statusCode = 409) {
  const error = new Error(message) as Error & { statusCode?: number; code?: string }
  error.statusCode = statusCode
  error.code = code
  return error
}

export function finiteNonNegative(value: unknown, field: string) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) throw workflowError(`${field} must be a finite non-negative number`, 'EXECUTION_FACT_INVALID', 400)
  return parsed
}

export function finitePositive(value: unknown, field: string) {
  const parsed = finiteNonNegative(value, field)
  if (parsed <= 0) throw workflowError(`${field} must be greater than zero`, 'EXECUTION_FACT_INVALID', 400)
  return parsed
}

export function requiredText(value: unknown, field: string) {
  const parsed = typeof value === 'string' ? value.trim() : ''
  if (!parsed) throw workflowError(`${field} is required`, 'EXECUTION_FACT_INVALID', 400)
  return parsed
}

export function optionalIsoDate(value: unknown, field: string) {
  if (value == null || value === '') return null
  const parsed = requiredText(value, field)
  if (!/^\d{4}-\d{2}-\d{2}/.test(parsed) || !Number.isFinite(Date.parse(parsed))) {
    throw workflowError(`${field} must be an ISO date`, 'EXECUTION_FACT_INVALID', 400)
  }
  return parsed
}

function assertStatus(current: PortfolioExecutionState, allowed: PortfolioExecutionStatus[], eventType: PortfolioExecutionEventType) {
  if (!allowed.includes(current.status)) {
    throw workflowError(
      `${eventType} cannot be applied while batch is ${current.status}`,
      'EXECUTION_FACT_TRANSITION_INVALID',
    )
  }
}

function moneyEquationValid(grossAmount: number, feeAmount: number, netAmount: number) {
  return Math.abs(grossAmount - feeAmount - netAmount) <= Math.max(0.02, grossAmount * 0.000001)
}

function assertNotBefore(value: string, anchor: string | undefined, label: string) {
  if (anchor && Date.parse(value) < Date.parse(anchor)) {
    throw workflowError(`${label} cannot precede the prior confirmed fact`, 'EXECUTION_FACT_TIME_ORDER_INVALID', 400)
  }
}

export function applyPortfolioExecutionEvent(input: ApplyPortfolioExecutionEventInput): PortfolioExecutionState {
  if (!EXECUTION_ACTIONS.includes(input.action)) throw workflowError('Unsupported execution action', 'EXECUTION_FACT_ACTION_INVALID', 400)
  if (!EXECUTION_EVENT_TYPES.includes(input.eventType)) throw workflowError('Unsupported execution event type', 'EXECUTION_FACT_EVENT_INVALID', 400)
  const current = structuredClone(input.current)
  const evidenceRef = requiredText(input.payload.evidenceRef, 'evidenceRef')
  const occurredAt = optionalIsoDate(input.occurredAt, 'occurredAt')!

  switch (input.eventType) {
    case 'share_lock_observed': {
      if (input.action !== 'redeem') throw workflowError('Share lock facts only apply to redemptions', 'EXECUTION_FACT_ACTION_MISMATCH')
      assertStatus(current, ['draft', 'blocked_locked', 'release_verified'], input.eventType)
      const totalShares = finitePositive(input.payload.totalShares, 'totalShares')
      const openShares = finiteNonNegative(input.payload.openShares ?? 0, 'openShares')
      const lockedShares = finiteNonNegative(input.payload.lockedShares, 'lockedShares')
      if (openShares + lockedShares > totalShares + 0.000001) throw workflowError('Open and locked shares exceed total shares', 'EXECUTION_FACT_SHARE_TOTAL_INVALID', 400)
      current.eligibility = {
        asOf: occurredAt,
        totalShares,
        openShares,
        lockedShares,
        unlockAt: optionalIsoDate(input.payload.unlockAt, 'unlockAt'),
        feeRate: null,
        quotedFeeAmount: null,
        evidenceRef,
      }
      current.status = 'blocked_locked'
      return current
    }
    case 'share_opening_observed': {
      if (input.action !== 'redeem') throw workflowError('Share opening facts only apply to redemptions', 'EXECUTION_FACT_ACTION_MISMATCH')
      assertStatus(current, ['draft', 'blocked_locked', 'release_verified'], input.eventType)
      const totalShares = finitePositive(input.payload.totalShares, 'totalShares')
      const openShares = finitePositive(input.payload.openShares, 'openShares')
      const lockedShares = finiteNonNegative(input.payload.lockedShares ?? Math.max(0, totalShares - openShares), 'lockedShares')
      const feeRate = finiteNonNegative(input.payload.feeRate, 'feeRate')
      const quotedFeeAmount = input.payload.quotedFeeAmount == null ? null : finiteNonNegative(input.payload.quotedFeeAmount, 'quotedFeeAmount')
      if (feeRate > 0.1) throw workflowError('feeRate above 10% requires correction before planning', 'EXECUTION_FACT_FEE_ABNORMAL', 400)
      if (openShares + lockedShares > totalShares + 0.000001) throw workflowError('Open and locked shares exceed total shares', 'EXECUTION_FACT_SHARE_TOTAL_INVALID', 400)
      current.eligibility = {
        asOf: occurredAt,
        totalShares,
        openShares,
        lockedShares,
        unlockAt: optionalIsoDate(input.payload.unlockAt, 'unlockAt'),
        feeRate,
        quotedFeeAmount,
        evidenceRef,
      }
      current.status = 'release_verified'
      return current
    }
    case 'redemption_submitted': {
      if (input.action !== 'redeem') throw workflowError('Redemption submission only applies to redemption batches', 'EXECUTION_FACT_ACTION_MISMATCH')
      assertStatus(current, ['release_verified'], input.eventType)
      const quantity = finitePositive(input.payload.quantity, 'quantity')
      if (!current.eligibility || quantity > current.eligibility.openShares + 0.000001) {
        throw workflowError('Submitted redemption exceeds the latest confirmed open shares', 'EXECUTION_FACT_OPEN_SHARES_EXCEEDED')
      }
      assertNotBefore(occurredAt, current.eligibility.asOf, 'Redemption submission')
      current.submission = {
        submittedAt: occurredAt,
        quantity,
        amount: input.payload.amount == null ? null : finitePositive(input.payload.amount, 'amount'),
        externalReference: requiredText(input.payload.externalReference, 'externalReference'),
        evidenceRef,
      }
      current.status = 'awaiting_settlement'
      return current
    }
    case 'purchase_submitted': {
      if (input.action !== 'buy') throw workflowError('Purchase submission only applies to buy batches', 'EXECUTION_FACT_ACTION_MISMATCH')
      assertStatus(current, ['draft', 'recalculation_ready'], input.eventType)
      current.submission = {
        submittedAt: occurredAt,
        quantity: input.payload.quantity == null ? null : finitePositive(input.payload.quantity, 'quantity'),
        amount: input.payload.amount == null ? null : finitePositive(input.payload.amount, 'amount'),
        externalReference: requiredText(input.payload.externalReference, 'externalReference'),
        evidenceRef,
      }
      if (current.submission.quantity == null && current.submission.amount == null) {
        throw workflowError('Purchase submission requires quantity or amount', 'EXECUTION_FACT_INVALID', 400)
      }
      current.status = 'awaiting_fill'
      return current
    }
    case 'settlement_in_transit': {
      if (input.action !== 'redeem') throw workflowError('Settlement transit only applies to redemption batches', 'EXECUTION_FACT_ACTION_MISMATCH')
      assertStatus(current, ['awaiting_settlement'], input.eventType)
      assertNotBefore(occurredAt, current.submission?.submittedAt, 'Settlement transit observation')
      current.inTransit = {
        observedAt: occurredAt,
        expectedSettlementDate: optionalIsoDate(input.payload.expectedSettlementDate, 'expectedSettlementDate'),
        evidenceRef,
      }
      return current
    }
    case 'actual_fill_confirmed': {
      assertStatus(current, input.action === 'redeem' ? ['awaiting_settlement'] : ['awaiting_fill'], input.eventType)
      assertNotBefore(occurredAt, current.submission?.submittedAt, 'Actual fill')
      const quantity = finitePositive(input.payload.quantity, 'quantity')
      const grossAmount = finitePositive(input.payload.grossAmount, 'grossAmount')
      const feeAmount = finiteNonNegative(input.payload.feeAmount ?? 0, 'feeAmount')
      if (current.actualFill) throw workflowError('Actual fill was already confirmed for this batch', 'EXECUTION_FACT_FILL_ALREADY_CONFIRMED')
      if (current.submission?.quantity != null && quantity > current.submission.quantity + 0.000001) {
        throw workflowError('Actual fill quantity exceeds submitted quantity', 'EXECUTION_FACT_FILL_EXCEEDED')
      }
      if (input.action === 'buy'
        && current.submission?.amount != null
        && grossAmount + feeAmount > current.submission.amount + 0.02) {
        throw workflowError('Actual buy fill plus fee exceeds submitted amount', 'EXECUTION_FACT_FILL_EXCEEDED')
      }
      current.actualFill = {
        filledAt: occurredAt,
        quantity,
        grossAmount,
        price: input.payload.price == null ? null : finitePositive(input.payload.price, 'price'),
        feeAmount,
        evidenceRef,
      }
      current.status = input.action === 'buy' ? 'execution_reconciled' : 'awaiting_settlement'
      return current
    }
    case 'settlement_confirmed': {
      if (input.action !== 'redeem') throw workflowError('Settlement confirmation only applies to redemption batches', 'EXECUTION_FACT_ACTION_MISMATCH')
      assertStatus(current, ['awaiting_settlement'], input.eventType)
      if (!current.actualFill) throw workflowError('Settlement requires a separately confirmed actual fill', 'EXECUTION_FACT_FILL_REQUIRED')
      assertNotBefore(occurredAt, current.actualFill.filledAt, 'Settlement')
      const grossAmount = finitePositive(input.payload.grossAmount, 'grossAmount')
      const feeAmount = finiteNonNegative(input.payload.feeAmount ?? 0, 'feeAmount')
      const netAmount = finitePositive(input.payload.netAmount, 'netAmount')
      if (!moneyEquationValid(grossAmount, feeAmount, netAmount)) {
        throw workflowError('grossAmount - feeAmount must equal netAmount', 'EXECUTION_FACT_SETTLEMENT_MISMATCH', 400)
      }
      if (current.actualFill && Math.abs(current.actualFill.grossAmount - grossAmount) > Math.max(0.02, grossAmount * 0.000001)) {
        throw workflowError('Settlement gross amount conflicts with confirmed fill', 'EXECUTION_FACT_SETTLEMENT_MISMATCH')
      }
      if (current.actualFill && Math.abs(current.actualFill.feeAmount - feeAmount) > 0.02) {
        throw workflowError('Settlement fee conflicts with confirmed fill', 'EXECUTION_FACT_SETTLEMENT_MISMATCH')
      }
      current.settlement = { settledAt: occurredAt, grossAmount, feeAmount, netAmount, evidenceRef }
      current.status = 'settled'
      return current
    }
    case 'cooling_started': {
      if (input.action !== 'redeem') throw workflowError('Cooling off only applies after a redemption settlement', 'EXECUTION_FACT_ACTION_MISMATCH')
      assertStatus(current, ['settled'], input.eventType)
      assertNotBefore(occurredAt, current.settlement?.settledAt, 'Cooling period start')
      const eligibleReviewDate = optionalIsoDate(input.payload.eligibleReviewDate, 'eligibleReviewDate')!
      const minimumCommonTradingDays = finitePositive(input.payload.minimumCommonTradingDays ?? 5, 'minimumCommonTradingDays')
      if (minimumCommonTradingDays < 5) throw workflowError('Cooling period must cover at least five common trading days', 'EXECUTION_FACT_COOLING_TOO_SHORT', 400)
      if (Date.parse(eligibleReviewDate) <= Date.parse(current.settlement!.settledAt)) {
        throw workflowError('eligibleReviewDate must be after settlement', 'EXECUTION_FACT_COOLING_DATE_INVALID', 400)
      }
      current.coolingOff = {
        startedAt: occurredAt,
        eligibleReviewDate,
        minimumCommonTradingDays,
        completedAt: null,
        commonTradingDaysElapsed: 0,
        evidenceRef,
      }
      current.status = 'cooling_off'
      return current
    }
    case 'cooling_completed': {
      assertStatus(current, ['cooling_off'], input.eventType)
      const commonTradingDaysElapsed = finiteNonNegative(input.payload.commonTradingDaysElapsed, 'commonTradingDaysElapsed')
      const coolingOff = current.coolingOff!
      if (commonTradingDaysElapsed < coolingOff.minimumCommonTradingDays) {
        throw workflowError('Cooling period has not reached the minimum common trading days', 'EXECUTION_FACT_COOLING_INCOMPLETE')
      }
      if (Date.parse(occurredAt) < Date.parse(coolingOff.eligibleReviewDate)) {
        throw workflowError('Cooling completion precedes the eligible review date', 'EXECUTION_FACT_COOLING_INCOMPLETE')
      }
      current.coolingOff = { ...coolingOff, completedAt: occurredAt, commonTradingDaysElapsed, evidenceRef }
      current.status = 'recalculation_ready'
      return current
    }
    case 'batch_voided': {
      if (['execution_reconciled', 'voided'].includes(current.status)) {
        throw workflowError('Terminal execution batches cannot be voided or reopened', 'EXECUTION_FACT_TERMINAL_STATE')
      }
      current.voidReason = requiredText(input.payload.reason, 'reason')
      current.status = 'voided'
      return current
    }
  }
}
