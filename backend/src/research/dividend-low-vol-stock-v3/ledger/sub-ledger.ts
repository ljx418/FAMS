/**
 * DLV3-302 — the core / satellite sub-ledgers.
 *
 * The sub-ledgers are a VIEW of the same journal: they are never a second
 * source of truth. Every bucket total must close exactly onto the general
 * ledger, for cash, quantity, cost basis, fees and the realised result.
 *
 * The satellite has NO separate cash (the protocol forbids it) and may never
 * borrow the core's quantity: the two buckets share one cash pool, and every
 * cash movement is attributed to the bucket that caused it.
 */

import {
  DAILY_TOLERANCE_CNY, LedgerError, roundCny, type LedgerBucket,
} from './contracts.js';
import type { LedgerState, PositionState } from './ledger.js';

export interface BucketTotals {
  bucket: LedgerBucket;
  cashAttributedCny: number;
  quantity: number;
  costBasisTotal: number;
  feesCny: number;
  realizedPnlCny: number;
  dividendReceivableCny: number;
  dividendCashCny: number;
  symbols: string[];
}

export interface SubLedgerSnapshot {
  buckets: BucketTotals[];
  /** the shared cash of the portfolio: the satellite owns none of it */
  sharedCashCny: number;
  totalQuantity: number;
  totalCostBasisTotal: number;
  totalFeesCny: number;
  totalRealizedPnlCny: number;
  totalDividendReceivableCny: number;
  totalDividendCashCny: number;
}

export interface SubLedgerClosure {
  ok: boolean;
  maxAbsoluteErrorCny: number;
  differences: Array<{ field: string; general: number; subLedger: number; error: number }>;
}

/** The bucket totals of a replayed ledger state. */
export function subLedgerTotals(state: LedgerState): SubLedgerSnapshot {
  const buckets: BucketTotals[] = (['core', 'satellite'] as LedgerBucket[]).map((bucket) => ({
    bucket,
    cashAttributedCny: 0,
    quantity: 0,
    costBasisTotal: 0,
    feesCny: 0,
    realizedPnlCny: 0,
    dividendReceivableCny: 0,
    dividendCashCny: 0,
    symbols: [],
  }));
  const core = buckets[0]!;
  const satellite = buckets[1]!;
  for (const position of state.positions.values()) {
    const target = position.bucket === 'satellite' ? satellite : core;
    target.quantity += position.quantity;
    target.costBasisTotal = roundCny(target.costBasisTotal + position.costBasisTotal);
    target.feesCny = roundCny(target.feesCny + position.feesCny);
    target.realizedPnlCny = roundCny(target.realizedPnlCny + position.realizedPnlCny);
    target.dividendReceivableCny = roundCny(target.dividendReceivableCny + position.dividendReceivableCny);
    target.dividendCashCny = roundCny(target.dividendCashCny + position.dividendCashCny);
    if (position.quantity !== 0 || position.costBasisTotal !== 0) target.symbols.push(position.symbol);
  }
  // the cash is SHARED: every cash movement is attributed to the bucket that
  // caused it, and the two attributions must add up to the portfolio cash.
  let attributed = 0;
  for (const fill of state.fills.values()) {
    const target = fill.bucket === 'satellite' ? satellite : core;
    // the attribution carries the SIGN of the cash movement: a buy consumes
    // cash, a sell produces it.
    const cost = fill.side === 'buy'
      ? roundCny(-(fill.grossCny + fill.commissionCny + fill.stampDutyCny))
      : roundCny(fill.grossCny - fill.commissionCny - fill.stampDutyCny);
    target.cashAttributedCny = roundCny(target.cashAttributedCny + cost);
    attributed = roundCny(attributed + cost);
  }
  for (const position of state.positions.values()) {
    const target = position.bucket === 'satellite' ? satellite : core;
    target.dividendCashCny = roundCny(target.dividendCashCny);
  }
  return {
    buckets,
    sharedCashCny: state.cashCny,
    totalQuantity: core.quantity + satellite.quantity,
    totalCostBasisTotal: roundCny(core.costBasisTotal + satellite.costBasisTotal),
    totalFeesCny: roundCny(core.feesCny + satellite.feesCny),
    totalRealizedPnlCny: roundCny(core.realizedPnlCny + satellite.realizedPnlCny),
    totalDividendReceivableCny: roundCny(core.dividendReceivableCny + satellite.dividendReceivableCny),
    totalDividendCashCny: roundCny(core.dividendCashCny + satellite.dividendCashCny),
  };
}

/**
 * The closure proof: the sub-ledger totals must equal the general ledger
 * exactly (within the frozen tolerance).
 */
export function checkSubLedgerClosure(state: LedgerState): SubLedgerClosure {
  const snapshot = subLedgerTotals(state);
  const generalQuantity = [...state.positions.values()].reduce((a, p) => a + p.quantity, 0);
  const generalCostBasis = [...state.positions.values()].reduce((a, p) => a + p.costBasisTotal, 0);
  const generalFees = [...state.positions.values()].reduce((a, p) => a + p.feesCny, 0);
  const generalRealized = [...state.positions.values()].reduce((a, p) => a + p.realizedPnlCny, 0);
  const generalReceivable = [...state.positions.values()].reduce((a, p) => a + p.dividendReceivableCny, 0);
  const generalDividendCash = [...state.positions.values()].reduce((a, p) => a + p.dividendCashCny, 0);
  const attributedCash = snapshot.buckets.reduce((a, b) => a + b.cashAttributedCny, 0);

  const differences: SubLedgerClosure['differences'] = [];
  const compare = (field: string, general: number, sub: number): void => {
    const error = Math.abs(roundCny(general) - roundCny(sub));
    if (error > DAILY_TOLERANCE_CNY) differences.push({ field, general: roundCny(general), subLedger: roundCny(sub), error });
  };
  compare('quantity', generalQuantity, snapshot.totalQuantity);
  compare('costBasisTotal', generalCostBasis, snapshot.totalCostBasisTotal);
  compare('feesCny', generalFees, snapshot.totalFeesCny);
  compare('realizedPnlCny', generalRealized, snapshot.totalRealizedPnlCny);
  compare('dividendReceivableCny', generalReceivable, snapshot.totalDividendReceivableCny);
  // The portfolio cash is made of three parts: the external contribution, the
  // dividend cash and the fill cash movements. The sub-ledgers attribute the
  // fill movements per bucket, so the attributed sum must close onto the
  // remainder of the general cash.
  compare('cashAttributedCny', roundCny(state.cashCny - state.externalContributionCny - generalDividendCash), attributedCash);
  return {
    ok: differences.length === 0,
    maxAbsoluteErrorCny: differences.reduce((a, d) => Math.max(a, d.error), 0),
    differences,
  };
}

/** The per-symbol position view of a bucket. */
export function positionsOfBucket(state: LedgerState, bucket: LedgerBucket): PositionState[] {
  return [...state.positions.values()].filter((p) => p.bucket === bucket && (p.quantity !== 0 || p.costBasisTotal !== 0));
}

/** Fail closed when the closure does not hold. */
export function assertSubLedgerClosure(state: LedgerState): SubLedgerClosure {
  const closure = checkSubLedgerClosure(state);
  if (!closure.ok) {
    throw new LedgerError('DLV3_LEDGER_SUB_LEDGER_MISMATCH', `the sub-ledger does not close onto the general ledger: ${JSON.stringify(closure.differences)}`, { differences: closure.differences });
  }
  return closure;
}
