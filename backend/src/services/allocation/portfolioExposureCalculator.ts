import { createHash } from 'node:crypto'

export const PORTFOLIO_EXPOSURE_POLICY_VERSION = 'fams.portfolio-exposure-policy.v1'
export const PORTFOLIO_EXPOSURE_POLICY_HASH = `sha256:${createHash('sha256').update(JSON.stringify({
  version: PORTFOLIO_EXPOSURE_POLICY_VERSION,
  reportMaxAgeDays: 135,
  recognizedRiskRangePct: [80, 130],
  fundInternalCashIsDiscretionary: false,
  triggerThresholdPctPoint: 3,
  uncertainty: 'whole_interval_must_cross_threshold',
})).digest('hex')}`

export type ExposureBucketKey = 'cash' | 'gold' | 'bond' | 'equity'
export type ExposureVector = Record<ExposureBucketKey, number>

export type ExposureSnapshotInput = {
  id: string
  exposureType: string
  reportDate: Date
  publishedAt: Date
  sourceProvider: string
  sourceRef: string
  sourceHash: string
  normalizedStockPct: number
  normalizedBondPct: number
  normalizedGoldPct: number
  rawCashPct: number | null
  uncertaintyPctPoint: number
  policyVersion: string
}

export type ExposurePositionInput = {
  positionId: string
  assetId: string
  symbol: string
  name: string
  assetType: string
  marketValue: number
  directBucket: ExposureBucketKey | null
  snapshot: ExposureSnapshotInput | null
  directVector?: ExposureVector | null
  blocker?: string | null
}

export type ExposureBucketResult = {
  amount: number
  ratioPct: number
  lowerAmount: number
  upperAmount: number
  lowerPct: number
  upperPct: number
}

export type ExposureTradeInput = {
  tradeId: string
  symbol: string
  side: 'buy' | 'sell'
  amount: number
  exposureVector: ExposureVector | null
  availableMarketValue?: number | null
  locked?: boolean
}

const keys: ExposureBucketKey[] = ['cash', 'gold', 'bond', 'equity']
const zeroVector = (): ExposureVector => ({ cash: 0, gold: 0, bond: 0, equity: 0 })
const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100
const ratio = (value: number) => Math.round((value + Number.EPSILON) * 10_000) / 10_000

function sha256(value: unknown) {
  return `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`
}

function vectorFromSnapshot(snapshot: ExposureSnapshotInput): ExposureVector {
  return {
    cash: 0,
    gold: snapshot.normalizedGoldPct,
    bond: snapshot.normalizedBondPct,
    equity: snapshot.normalizedStockPct,
  }
}

export function simulatePostTradeExposure(input: {
  accountTotal: number
  currentAmounts: ExposureVector
  trades: ExposureTradeInput[]
}) {
  const blockers: string[] = []
  const nextAmounts = Object.fromEntries(keys.map((key) => [key, money(input.currentAmounts[key])])) as ExposureVector
  const appliedTrades: Array<ExposureTradeInput & { cashDelta: number }> = []
  const orderedTrades = [
    ...input.trades.filter((trade) => trade.side === 'sell'),
    ...input.trades.filter((trade) => trade.side === 'buy'),
  ]

  for (const trade of orderedTrades) {
    const amount = money(Number(trade.amount))
    if (!Number.isFinite(amount) || amount <= 0) {
      blockers.push(`trade_amount_invalid:${trade.tradeId}`)
      continue
    }
    if (!trade.exposureVector) {
      blockers.push(`trade_exposure_vector_missing:${trade.symbol}`)
      continue
    }
    const vectorTotal = keys.reduce((sum, key) => sum + Number(trade.exposureVector![key] || 0), 0)
    if (Math.abs(vectorTotal - 100) > 0.0001) {
      blockers.push(`trade_exposure_vector_invalid:${trade.symbol}`)
      continue
    }
    if (trade.locked) {
      blockers.push(`trade_position_locked:${trade.symbol}`)
      continue
    }
    if (trade.side === 'sell' && Number.isFinite(Number(trade.availableMarketValue))
      && amount - Number(trade.availableMarketValue) > 0.01) {
      blockers.push(`trade_sell_exceeds_available:${trade.symbol}`)
      continue
    }
    if (trade.side === 'buy' && amount - nextAmounts.cash > 0.01) {
      blockers.push(`trade_cash_insufficient:${trade.symbol}`)
      continue
    }
    const direction = trade.side === 'buy' ? 1 : -1
    nextAmounts.cash = money(nextAmounts.cash - direction * amount)
    for (const key of keys) {
      nextAmounts[key] = money(nextAmounts[key] + direction * amount * trade.exposureVector[key] / 100)
    }
    appliedTrades.push({ ...trade, amount, cashDelta: trade.side === 'buy' ? -amount : amount })
  }

  const beforeTotal = money(keys.reduce((sum, key) => sum + input.currentAmounts[key], 0))
  const afterTotal = money(keys.reduce((sum, key) => sum + nextAmounts[key], 0))
  if (Math.abs(beforeTotal - afterTotal) > 0.01) blockers.push('post_trade_exposure_money_conservation_failed')
  if (keys.some((key) => nextAmounts[key] < -0.01)) blockers.push('post_trade_exposure_negative_bucket')
  const denominator = Number(input.accountTotal)

  return {
    schemaVersion: 'fams.post-trade-exposure-preview.v1' as const,
    calculationMode: 'economic_exposure_lookthrough' as const,
    status: blockers.length === 0 ? 'ready' as const : 'blocked' as const,
    blockers: [...new Set(blockers)],
    beforeTotal,
    afterTotal,
    effectiveExposure: Object.fromEntries(keys.map((key) => [key, {
      amount: money(nextAmounts[key]),
      ratioPct: denominator > 0 ? ratio(nextAmounts[key] / denominator * 100) : 0,
    }])) as Record<ExposureBucketKey, { amount: number; ratioPct: number }>,
    appliedTrades,
  }
}

export function calculatePortfolioExposure(input: {
  userId: string
  positions: ExposurePositionInput[]
  accountTotal: number | null
  asOf: Date
  accountTotalEvidenceRef?: string | null
}) {
  const blockers: string[] = []
  const warnings: string[] = []
  const directAmounts = zeroVector()
  const pointAmounts = zeroVector()
  const lowerAmounts = zeroVector()
  const upperAmounts = zeroVector()
  const positionMarketValueTotal = money(input.positions.reduce((sum, item) => sum + item.marketValue, 0))
  const accountTotal = Number(input.accountTotal)
  if (!Number.isFinite(accountTotal) || accountTotal <= 0) blockers.push('account_total_missing')
  const denominator = Number.isFinite(accountTotal) && accountTotal > 0 ? accountTotal : positionMarketValueTotal
  const unreconciledAccountValue = money(denominator - positionMarketValueTotal)
  if (Math.abs(unreconciledAccountValue) > 0.01) blockers.push('account_total_unreconciled')

  const positionContributions = input.positions.map((position) => {
    if (position.directBucket) directAmounts[position.directBucket] += position.marketValue
    if (position.blocker) blockers.push(position.blocker)
    const vector = position.directVector || (position.snapshot ? vectorFromSnapshot(position.snapshot) : null)
    if (!vector) {
      if (position.marketValue > 0 && !position.blocker) blockers.push(`fund_exposure_missing:${position.symbol}`)
      return {
        positionId: position.positionId,
        assetId: position.assetId,
        symbol: position.symbol,
        name: position.name,
        marketValue: money(position.marketValue),
        directBucket: position.directBucket,
        exposureVector: null,
        uncertaintyPctPoint: null,
        fundExposureSnapshotId: position.snapshot?.id || null,
        effectiveAmounts: null,
      }
    }
    const uncertainty = position.snapshot?.uncertaintyPctPoint || 0
    const effectiveAmounts = zeroVector()
    const lower = zeroVector()
    const upper = zeroVector()
    for (const key of keys) {
      const pointPct = vector[key]
      effectiveAmounts[key] = money(position.marketValue * pointPct / 100)
      lower[key] = money(position.marketValue * Math.max(0, pointPct - uncertainty) / 100)
      upper[key] = money(position.marketValue * Math.min(100, pointPct + uncertainty) / 100)
      pointAmounts[key] += effectiveAmounts[key]
      lowerAmounts[key] += lower[key]
      upperAmounts[key] += upper[key]
    }
    return {
      positionId: position.positionId,
      assetId: position.assetId,
      symbol: position.symbol,
      name: position.name,
      marketValue: money(position.marketValue),
      directBucket: position.directBucket,
      exposureVector: vector,
      uncertaintyPctPoint: uncertainty,
      fundExposureSnapshotId: position.snapshot?.id || null,
      reportDate: position.snapshot?.reportDate.toISOString().slice(0, 10) || null,
      sourceRef: position.snapshot?.sourceRef || 'direct_position',
      rawFundCashPct: position.snapshot?.rawCashPct ?? null,
      effectiveAmounts,
      lowerAmounts: lower,
      upperAmounts: upper,
    }
  })

  const pointTotal = money(keys.reduce((sum, key) => sum + pointAmounts[key], 0))
  if (blockers.length === 0 && Math.abs(pointTotal - positionMarketValueTotal) > 0.01) {
    blockers.push('effective_exposure_money_conservation_failed')
  }
  const effectiveExposure = Object.fromEntries(keys.map((key) => [key, {
    amount: money(pointAmounts[key]),
    ratioPct: denominator > 0 ? ratio(pointAmounts[key] / denominator * 100) : 0,
    lowerAmount: money(lowerAmounts[key]),
    upperAmount: money(upperAmounts[key]),
    lowerPct: denominator > 0 ? ratio(lowerAmounts[key] / denominator * 100) : 0,
    upperPct: denominator > 0 ? ratio(upperAmounts[key] / denominator * 100) : 0,
  }])) as Record<ExposureBucketKey, ExposureBucketResult>
  const directAllocation = Object.fromEntries(keys.map((key) => [key, {
    amount: money(directAmounts[key]),
    ratioPct: denominator > 0 ? ratio(directAmounts[key] / denominator * 100) : 0,
  }])) as Record<ExposureBucketKey, { amount: number; ratioPct: number }>
  const fundExposureInputs = input.positions.filter((position) => position.snapshot).map((position) => ({
    symbol: position.symbol,
    snapshotId: position.snapshot!.id,
    exposureType: position.snapshot!.exposureType,
    reportDate: position.snapshot!.reportDate.toISOString().slice(0, 10),
    publishedAt: position.snapshot!.publishedAt.toISOString(),
    sourceProvider: position.snapshot!.sourceProvider,
    sourceRef: position.snapshot!.sourceRef,
    sourceHash: position.snapshot!.sourceHash,
    uncertaintyPctPoint: position.snapshot!.uncertaintyPctPoint,
  }))
  const uniqueBlockers = [...new Set(blockers)]
  const inputHash = sha256({
    userId: input.userId,
    asOfDate: input.asOf.toISOString().slice(0, 10),
    accountTotal: denominator,
    positions: input.positions.map((position) => ({
      id: position.positionId,
      value: money(position.marketValue),
      snapshotId: position.snapshot?.id || null,
      blocker: position.blocker || null,
    })),
    policyHash: PORTFOLIO_EXPOSURE_POLICY_HASH,
  })
  return {
    schemaVersion: 'fams.portfolio-exposure-snapshot.v1' as const,
    calculationMode: 'economic_exposure_lookthrough' as const,
    rebalanceDecisionBasis: 'effectiveExposure' as const,
    asOf: input.asOf.toISOString(),
    accountTotal: money(denominator),
    accountTotalEvidenceRef: input.accountTotalEvidenceRef || null,
    positionMarketValueTotal,
    unreconciledAccountValue,
    directAllocation,
    effectiveExposure,
    positionContributions,
    fundExposureInputs,
    dataQuality: {
      status: uniqueBlockers.length === 0 ? 'ready' as const : 'blocked' as const,
      blockers: uniqueBlockers,
      warnings: [...new Set(warnings)],
    },
    exposurePolicy: {
      version: PORTFOLIO_EXPOSURE_POLICY_VERSION,
      hash: PORTFOLIO_EXPOSURE_POLICY_HASH,
      reportMaxAgeDays: 135,
      recognizedRiskRangePct: [80, 130],
    },
    inputHash,
  }
}

