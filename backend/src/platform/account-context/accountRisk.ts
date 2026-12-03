import { decimal, units } from './contracts.js'
import { validateValuation } from './instances.js'
import { hasCompleteFactCoverage, type AccountContext } from './repository.js'

// This is an asset-completeness projection, not an estimate of future loss or trading authority.
export function projectAccountRisk(ctx: AccountContext, now: Date, coverageRequired=false) {
  const snapshot = ctx.snapshot, blockers = new Set<string>()
  const stale = (at: string) => !Number.isFinite(Date.parse(at)) || Date.parse(at) > now.getTime() || now.getTime() - Date.parse(at) > 86400000
  let valuation = ctx.valuation
  try { if (valuation) validateValuation(ctx, valuation, now) } catch { valuation = null; blockers.add('ACCOUNT_VALUATION_INVALID') }
  if (!snapshot) blockers.add('ACCOUNT_INPUT_REQUIRED')
  if(coverageRequired&&!hasCompleteFactCoverage(ctx))blockers.add('ACCOUNT_COVERAGE_REQUIRED')
  if (snapshot && stale(snapshot.asOf)) blockers.add('ACCOUNT_FACTS_STALE')
  let holdingTotal = 0n
  const holdings = (snapshot?.holdings ?? []).map(h => {
    const row = valuation?.rows.find(v => v.holdingId === h.holdingId && v.expectedHoldingVersion === h.version)
    const value = units(h.quantity) === 0n ? '0' : row?.cnyValue ?? null
    if (value === null) blockers.add('ACCOUNT_HOLDING_VALUE_UNKNOWN')
    else holdingTotal += units(value, 2)
    if (units(h.quantity) > 0n && (stale(h.asOf) || !row || stale(row.observedAt) || stale(row.publishedAt))) blockers.add('ACCOUNT_HOLDING_VALUE_STALE')
    if (units(h.quantity) > 0n && h.currency !== 'CNY' && (!row?.fx || stale(row.fx.observedAt) || stale(row.fx.publishedAt))) blockers.add('ACCOUNT_HOLDING_FX_REQUIRED')
    return { holdingId: h.holdingId, cnyValue: value, observedAt: row?.observedAt ?? null, sourceSha256: row?.sourceSha256 ?? null }
  })
  const cash = snapshot?.cash
  if (cash && stale(cash.asOf)) blockers.add('ACCOUNT_CASH_STALE')
  const fx = valuation?.cashFx
  const amounts = (['availableAmount', 'frozenAmount', 'inTransitAmount'] as const).map(key => {
    const amount = cash?.[key] ?? null
    if (amount === null) blockers.add('ACCOUNT_CASH_UNKNOWN')
    let cnyValue: string | null = null
    if (amount !== null) {
      if (snapshot?.currency === 'CNY' || units(amount, 2) === 0n) cnyValue = amount
      else if (fx) cnyValue = decimal(units(amount, 2) * units(fx.rate) / 100000000n, 2)
      else blockers.add('ACCOUNT_CASH_FX_REQUIRED')
    }
    if (amount !== null && units(amount, 2) > 0n && snapshot?.currency !== 'CNY' && fx && (stale(fx.observedAt) || stale(fx.publishedAt))) blockers.add('ACCOUNT_CASH_FX_STALE')
    return { kind: key, amount, currency: snapshot?.currency ?? null, cnyValue }
  })
  const cashTotal = amounts.reduce((sum, row) => sum + (row.cnyValue === null ? 0n : units(row.cnyValue, 2)), 0n)
  const knownTotal = holdingTotal + cashTotal, complete = blockers.size === 0
  return { schemaVersion: 'fams.account-risk-summary.v1', status: complete ? 'complete' : 'insufficient',
    computedAt: now.toISOString(), snapshotAsOf: snapshot?.asOf ?? null, valuationAsOf: valuation?.asOf ?? null,
    cashAsOf: cash?.asOf ?? null, cashSourceRef: cash?.sourceRef ?? null, cashFxSourceRef: fx?.sourceRef ?? null,
    holdings, cash: amounts, knownHoldingsCny: decimal(holdingTotal, 2), knownCashCny: decimal(cashTotal, 2),
    knownAssetsCny: decimal(knownTotal, 2), totalAssetsCny: complete ? decimal(knownTotal, 2) : null,
    holdingsWeightPercent: complete && knownTotal > 0n ? decimal(holdingTotal * 10000n / knownTotal, 2) : null,
    denominator: 'all_account_holdings_plus_available_frozen_intransit_cash',
    internalReservationsCountedAsAdditionalAsset: false, targetCeilingsUsedAsAssets: false,
    blockers: [...blockers].sort() }
}
