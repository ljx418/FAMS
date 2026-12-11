/**
 * DLV3-401 — the frozen P4-RUN economic policies (pure functions).
 *
 * The addendum `dlv3.p4-run-policy-addendum.v1`:
 *
 *   * `dividendTaxPolicyId = cn_a_share_individual_dividend_fifo_20_10_0_cash_basis.v1`
 *     — every buy forms its own FIFO acquisition lot; the record date splits
 *     the gross cash dividend over the lots by their share count; the pay
 *     date collects the gross cash; the tax is charged on the SALE, by the
 *     holding period of the matched lots (20 % up to one calendar month, 10 %
 *     up to one calendar year, 0 % beyond), and a lot that is not sold in the
 *     window produces NO cash tax: its tax is reported as a CONTINGENT amount
 *     and never deducted from the primary net value;
 *   * `stampDutyPolicyId = cn_a_share_sell_stamp_10bps_then_5bps_20230828.v1`
 *     — the seller pays 10 bps before 2023-08-28 and 5 bps from that day; the
 *     buyer pays nothing;
 *   * the commission is 5 bps on both sides with a 10 CNY minimum, the
 *     baseline slippage is 0 bps and 5/10/20 bps are stress levels;
 *   * `holdingLifecyclePolicyId = hold_until_confirmed_fundamental_exit.v1`
 *     — a month in which a name is not selected again does not sell; the
 *     first deterministic hard-filter failure enters the watch, the second
 *     consecutive deterministic failure confirms the exit, and
 *     `data_insufficient` blocks the evaluation instead of counting as a
 *     failure.
 */

import { PerformanceContractError, type Fen } from './contracts.js';
import { addFen, assertSafeFen, bpsFen, halfUpFen, subFen } from './fen.js';

export const DIVIDEND_TAX_POLICY_ID = 'cn_a_share_individual_dividend_fifo_20_10_0_cash_basis.v1';
export const STAMP_DUTY_POLICY_ID = 'cn_a_share_sell_stamp_10bps_then_5bps_20230828.v1';
export const HOLDING_LIFECYCLE_POLICY_ID = 'hold_until_confirmed_fundamental_exit.v1';

/** The date the seller stamp duty was halved. */
export const STAMP_DUTY_HALVED_FROM = '2023-08-28';
/** The seller stamp duty before and from the halving, in basis points. */
export const STAMP_DUTY_BPS_BEFORE = 10;
export const STAMP_DUTY_BPS_FROM = 5;
/** The commission: 5 bps on both sides with a 10 CNY minimum. */
export const COMMISSION_BPS = 5;
export const COMMISSION_MIN_FEN = 1000;
/** The frozen slippage levels: the baseline and the three stress levels. */
export const SLIPPAGE_LEVELS_BPS = Object.freeze([0, 5, 10, 20]);

/** The dividend tax rates by the holding period. */
export const DIVIDEND_TAX_RATES = Object.freeze({
  upToOneMonth: 0.2,
  overOneMonthUpToOneYear: 0.1,
  overOneYear: 0,
} as const);

// ---------------------------------------------------------------------------
// the calendar month and year of a holding period
// ---------------------------------------------------------------------------
/**
 * The number of COMPLETED calendar months of a holding period.
 *
 * The addendum (§2, 财税〔2012〕85号): the holding period runs from the
 * acquisition date to the day BEFORE the transfer, and it is counted in
 * natural months. The day before the transfer is therefore the end of the
 * period, and a month that is not complete is not counted.
 */
export function completedCalendarMonths(fromDate: string, toDate: string): number {
  const start = parseIsoDate(fromDate);
  const end = parseIsoDate(toDate);
  // the period ends the day BEFORE the transfer
  const periodEnd = new Date(end.getTime() - 86400000);
  const months = (periodEnd.getUTCFullYear() - start.getUTCFullYear()) * 12
    + (periodEnd.getUTCMonth() - start.getUTCMonth());
  return periodEnd.getUTCDate() < start.getUTCDate() ? months - 1 : months;
}

/** The date of a string, in UTC, with a fail-closed calendar check. */
function parseIsoDate(value: string): Date {
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || !/^\d{4}-\d{2}-\d{2}$/.test(value.slice(0, 10))) {
    throw new PerformanceContractError('CALENDAR_INVALID', `the date ${value} is not an ISO date`, { value });
  }
  return date;
}

/**
 * The same day of the month, N months later.
 *
 * A day that does not exist in the target month is clamped to the last day
 * of that month, exactly like the calendar arithmetic of the tax rule.
 */
function addCalendarMonths(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const target = new Date(Date.UTC(year, month + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target;
}

/**
 * The tax rate of a holding period: 20 % / 10 % / 0 %.
 *
 * The frozen boundaries are INCLUSIVE: a holding period of exactly one
 * calendar month is still 20 %, and a period of exactly one calendar year is
 * still 10 %. The period ends the day before the transfer, so the sale of
 * the first of a month completes the month of the acquisition.
 */
export function dividendTaxRate(fromDate: string, toDate: string): number {
  const start = parseIsoDate(fromDate);
  const end = parseIsoDate(toDate);
  const periodEnd = new Date(end.getTime() - 86400000);
  const oneMonthLater = addCalendarMonths(start, 1);
  const oneYearLater = addCalendarMonths(start, 12);
  if (periodEnd.getTime() <= oneMonthLater.getTime()) return DIVIDEND_TAX_RATES.upToOneMonth;
  if (periodEnd.getTime() <= oneYearLater.getTime()) return DIVIDEND_TAX_RATES.overOneMonthUpToOneYear;
  return DIVIDEND_TAX_RATES.overOneYear;
}

// ---------------------------------------------------------------------------
// the FIFO acquisition lots
// ---------------------------------------------------------------------------
export interface AcquisitionLot {
  lotId: string;
  /** the acquisition date (the acquisition date is NOT reset by a bonus share) */
  acquiredOn: string;
  quantity: number;
  /** the gross cash dividend entitlements attributed to this lot */
  dividendEntitlements: DividendEntitlement[];
}

export interface DividendEntitlement {
  entitlementId: string;
  /** the gross cash dividend, in fen */
  grossFen: Fen;
  /** the record date the entitlement was fixed at */
  recordDate: string;
  /** the pay date the cash is collected at */
  payDate: string;
  /** the lot the entitlement was attributed to */
  lotId: string;
}

/**
 * Attribute a gross cash dividend over the acquisition lots by their share
 * count, on the record date.
 *
 * The sum of the attributed amounts is exactly the gross amount: the integer
 * fen are conserved.
 */
export function attributeDividend(
  grossFen: Fen,
  lots: readonly AcquisitionLot[],
  entitlementId: string,
  recordDate: string,
  payDate: string,
): { entitlements: DividendEntitlement[]; lotTotals: Map<string, Fen> } {
  const totalQuantity = lots.reduce((a, lot) => a + lot.quantity, 0);
  if (totalQuantity <= 0) return { entitlements: [], lotTotals: new Map() };
  const entitlements: DividendEntitlement[] = [];
  const lotTotals = new Map<string, Fen>();
  let assigned = 0;
  let index = 0;
  for (const lot of lots) {
    if (index === lots.length - 1) {
      // the last lot takes the remainder: the fen are conserved exactly
      const remainder = subFen(grossFen, assigned, 'the dividend attribution');
      entitlements.push({ entitlementId: `${entitlementId}|${lot.lotId}`, grossFen: remainder, recordDate, payDate, lotId: lot.lotId });
      lotTotals.set(lot.lotId, remainder);
      assigned = addFen(assigned, remainder, 'the dividend attribution');
      index += 1;
      continue;
    }
    const share = halfUpFen(grossFen * lot.quantity, totalQuantity, 'the dividend attribution');
    entitlements.push({ entitlementId: `${entitlementId}|${lot.lotId}`, grossFen: share, recordDate, payDate, lotId: lot.lotId });
    lotTotals.set(lot.lotId, share);
    assigned = addFen(assigned, share, 'the dividend attribution');
    index += 1;
  }
  return { entitlements, lotTotals };
}

/**
 * The tax of a disposal: the matched lots are taxed by their own holding
 * period, and the tax is charged only on the sold quantity.
 */
export function dividendTaxOnDisposal(
  lots: readonly AcquisitionLot[],
  soldQuantity: number,
  saleDate: string,
): { taxFen: Fen; matched: Array<{ lotId: string; quantity: number; entitlements: DividendEntitlement[]; taxFen: Fen }> } {
  let remaining = soldQuantity;
  let taxFen = 0;
  const matched: Array<{ lotId: string; quantity: number; entitlements: DividendEntitlement[]; taxFen: Fen }> = [];
  for (const lot of lots) {
    if (remaining <= 0) break;
    const quantity = Math.min(remaining, lot.quantity);
    const rate = dividendTaxRate(lot.acquiredOn, saleDate);
    let lotTax = 0;
    for (const entitlement of lot.dividendEntitlements) {
      // the entitlement is taxed pro rata on the sold quantity
      const share = halfUpFen(entitlement.grossFen * quantity, lot.quantity, 'the dividend tax');
      lotTax = addFen(lotTax, halfUpFen(share * Math.round(rate * 10000), 10000, 'the dividend tax'), 'the dividend tax');
    }
    taxFen = addFen(taxFen, lotTax, 'the dividend tax');
    matched.push({ lotId: lot.lotId, quantity, entitlements: lot.dividendEntitlements, taxFen: lotTax });
    remaining -= quantity;
  }
  return { taxFen, matched };
}

// ---------------------------------------------------------------------------
// the historical seller stamp duty
// ---------------------------------------------------------------------------
/** The seller stamp duty of a fill date, in basis points. */
export function stampDutyBpsFor(fillDate: string): number {
  return fillDate < STAMP_DUTY_HALVED_FROM ? STAMP_DUTY_BPS_BEFORE : STAMP_DUTY_BPS_FROM;
}

/** The seller stamp duty of a fill, in fen (the buyer pays nothing). */
export function stampDutyFen(side: 'buy' | 'sell', grossFen: Fen, fillDate: string): Fen {
  if (side !== 'sell') return 0;
  return bpsFen(grossFen, stampDutyBpsFor(fillDate), 'the stamp duty');
}

/** The commission of a fill, in fen. */
export function commissionFen(grossFen: Fen): Fen {
  const proportional = bpsFen(grossFen, COMMISSION_BPS, 'the commission');
  return Math.max(COMMISSION_MIN_FEN, proportional);
}

// ---------------------------------------------------------------------------
// the holding lifecycle
// ---------------------------------------------------------------------------
export type LifecycleState = 'held' | 'watch' | 'exit_confirmed' | 'evaluation_blocked' | 'exited';

export interface LifecycleEvaluation {
  state: LifecycleState;
  /** the number of consecutive deterministic failures */
  consecutiveFailures: number;
  /** the reason the evaluation was blocked */
  blockedReason?: string;
}

/**
 * The monthly lifecycle evaluation of a held name.
 *
 * A deterministic hard-filter failure enters the watch; the SECOND
 * consecutive deterministic failure confirms the exit; a deterministic pass in
 * between clears the counter; `data_insufficient` blocks the evaluation and
 * never counts as a failure.
 */
export function evaluateHoldingLifecycle(
  previous: { consecutiveFailures: number },
  evaluation: { deterministicFailure: boolean; dataSufficient: boolean; blockedReason?: string },
): LifecycleEvaluation {
  if (!evaluation.dataSufficient) {
    return {
      state: 'evaluation_blocked',
      consecutiveFailures: previous.consecutiveFailures,
      blockedReason: evaluation.blockedReason ?? 'the decision-time facts were insufficient',
    };
  }
  if (evaluation.deterministicFailure) {
    const consecutiveFailures = previous.consecutiveFailures + 1;
    return {
      state: consecutiveFailures >= 2 ? 'exit_confirmed' : 'watch',
      consecutiveFailures,
    };
  }
  return { state: 'held', consecutiveFailures: 0 };
}

// ---------------------------------------------------------------------------
// the safe arithmetic of the run
// ---------------------------------------------------------------------------
export interface CashBook {
  cashFen: Fen;
}

export function creditCash(book: CashBook, amountFen: Fen, label: string): CashBook {
  return { cashFen: addFen(book.cashFen, amountFen, label) };
}

export function debitCash(book: CashBook, amountFen: Fen, label: string): CashBook {
  if (amountFen > book.cashFen) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the debit ${label} of ${amountFen} fen exceeds the cash of ${book.cashFen} fen`, { label, amountFen, cashFen: book.cashFen });
  }
  return { cashFen: subFen(book.cashFen, amountFen, label) };
}

export function assertSafeBook(book: CashBook): Fen {
  return assertSafeFen(book.cashFen, 'the cash');
}
