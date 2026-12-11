/**
 * DLV3-305 — the cost model.
 *
 * The rates, the minimum and the side rules are the EXISTING production
 * knowledge of `research/dividend-low-vol-v2/models/cost.ts`: the commission
 * is 5 bps with a minimum of 10 CNY on both sides, the stamp duty is 5 bps on
 * the sells only, and the slippage moves the price against the trader.
 *
 * The AMOUNT is computed in whole FEN with one rounding rule, so that the
 * value is exact and an independent verifier can reproduce it bit for bit.
 * The v2 cost primitives return an unrounded float, and a float decides a
 * rounding tie by its representation, so the v3 cost model ADAPTS them: the
 * rate, the minimum and the side rule are taken unchanged, the rounding is
 * applied once, in integers.
 */

import { applySlippage, type CommissionSpec, type StampDutySpec } from '../../../research/dividend-low-vol-v2/models/cost.js';
import { DAILY_TOLERANCE_CNY, LedgerError, MONEY_SCALE, type Side } from './contracts.js';

export const PROTOCOL_COMMISSION: CommissionSpec = { feeRateBps: 5, minCommissionCny: 10 };
export const PROTOCOL_STAMP_DUTY: StampDutySpec = {
  appliesTo: ['sell'],
  assetClassSpecific: { cn_stock_a_share: { rateBps: 5 } },
  fallbackRateBps: 5,
};

/** Round a CNY amount to whole fen, symmetrically, with the unified rule. */
export function toFen(value: number): number {
  const scaled = value * MONEY_SCALE;
  return Math.sign(scaled) * Math.round(Math.abs(scaled) + Number.EPSILON);
}

/** The half-up rounding of an exact rational, in integers. */
export function halfUpFen(numerator: number, denominator: number): number {
  return Math.floor((numerator + denominator / 2) / denominator);
}

export interface TradeCost {
  grossCny: number;
  commissionCny: number;
  stampDutyCny: number;
  totalCostCny: number;
  /** the price the trade was executed at, after the slippage */
  executionPriceCny: number;
  slippageBps: number;
  /** the amounts in whole fen */
  grossFen: number;
  commissionFen: number;
  stampDutyFen: number;
}

/**
 * The per-trade cost breakdown.
 *
 * The gross is the quantity times the execution price, rounded once to the
 * fen. The commission is the protocol commission with its minimum, and the
 * stamp duty applies to the sells only.
 */
export function tradeCost(
  side: Side,
  quantity: number,
  referencePriceCny: number,
  slippageBps = 0,
): TradeCost {
  const executionPrice = slippageBps > 0
    ? applySlippage(referencePriceCny, side, slippageBps)
    : referencePriceCny;
  const grossFen = toFen(quantity * executionPrice);
  const commissionFen = Math.max(
    toFen(PROTOCOL_COMMISSION.minCommissionCny),
    halfUpFen(grossFen * PROTOCOL_COMMISSION.feeRateBps, 10000),
  );
  const dutyRateBps = PROTOCOL_STAMP_DUTY.assetClassSpecific['cn_stock_a_share']?.rateBps ?? PROTOCOL_STAMP_DUTY.fallbackRateBps;
  const stampDutyFen = PROTOCOL_STAMP_DUTY.appliesTo.includes(side)
    ? halfUpFen(grossFen * dutyRateBps, 10000)
    : 0;
  return {
    grossFen,
    commissionFen,
    stampDutyFen,
    grossCny: grossFen / MONEY_SCALE,
    commissionCny: commissionFen / MONEY_SCALE,
    stampDutyCny: stampDutyFen / MONEY_SCALE,
    totalCostCny: (commissionFen + stampDutyFen) / MONEY_SCALE,
    executionPriceCny: executionPrice,
    slippageBps,
  };
}

/** The cash a buy consumes and a sell produces. */
export function netCashOf(cost: TradeCost, side: Side): number {
  return side === 'buy'
    ? (cost.grossFen + cost.commissionFen + cost.stampDutyFen) / MONEY_SCALE
    : (cost.grossFen - cost.commissionFen - cost.stampDutyFen) / MONEY_SCALE;
}

/**
 * Check a cost breakdown against the protocol.
 *
 * The check is the production guard behind the fee counter-examples:
 *   * the gross must be the quantity times the execution price;
 *   * the commission must be the protocol commission, minimum included;
 *   * the stamp duty must be ZERO on a buy (it is sell-only);
 *   * the slippage must move the price against the trader: a buy pays more
 *     than the reference, a sell receives less.
 */
export function assertValidCostBreakdown(
  side: Side,
  quantity: number,
  referencePriceCny: number,
  cost: TradeCost,
  slippageBps = 0,
): void {
  // The slippage direction is checked FIRST: a broken slippage would also
  // break the gross, and the slippage is the more specific guard.
  if (slippageBps > 0) {
    const moved = side === 'buy'
      ? cost.executionPriceCny >= referencePriceCny
      : cost.executionPriceCny <= referencePriceCny;
    if (!moved) {
      throw new LedgerError('DLV3_LEDGER_SLIPPAGE_DIRECTION', `the slippage of a ${side} moved the price to ${cost.executionPriceCny} against ${referencePriceCny}`, {
        side, executionPriceCny: cost.executionPriceCny, referencePriceCny, slippageBps,
      });
    }
  }
  const executionPrice = slippageBps > 0 ? cost.executionPriceCny : referencePriceCny;
  const expectedGrossFen = toFen(quantity * executionPrice);
  if (cost.grossFen !== expectedGrossFen) {
    throw new LedgerError('DLV3_LEDGER_COST_MISMATCH', `the gross of ${side} is ${cost.grossCny} but ${expectedGrossFen / MONEY_SCALE} was expected`, {
      side, quantity, referencePriceCny, gross: cost.grossCny, expectedGross: expectedGrossFen / MONEY_SCALE,
    });
  }
  const expectedCommissionFen = Math.max(
    toFen(PROTOCOL_COMMISSION.minCommissionCny),
    halfUpFen(expectedGrossFen * PROTOCOL_COMMISSION.feeRateBps, 10000),
  );
  if (cost.commissionFen !== expectedCommissionFen) {
    throw new LedgerError('DLV3_LEDGER_COMMISSION_MISMATCH', `the commission of ${side} is ${cost.commissionCny} but ${expectedCommissionFen / MONEY_SCALE} was expected`, {
      side, gross: cost.grossCny, commission: cost.commissionCny, expectedCommission: expectedCommissionFen / MONEY_SCALE,
    });
  }
  const dutyRateBps = PROTOCOL_STAMP_DUTY.assetClassSpecific['cn_stock_a_share']?.rateBps ?? PROTOCOL_STAMP_DUTY.fallbackRateBps;
  const expectedDutyFen = PROTOCOL_STAMP_DUTY.appliesTo.includes(side)
    ? halfUpFen(expectedGrossFen * dutyRateBps, 10000)
    : 0;
  if (side === 'buy' && cost.stampDutyFen > 0) {
    throw new LedgerError('DLV3_LEDGER_STAMP_DUTY_ON_BUY', `a buy of ${quantity} charged a stamp duty of ${cost.stampDutyCny}`, {
      side, stampDutyCny: cost.stampDutyCny,
    });
  }
  if (cost.stampDutyFen !== expectedDutyFen) {
    throw new LedgerError('DLV3_LEDGER_COST_MISMATCH', `the stamp duty of ${side} is ${cost.stampDutyCny} but ${expectedDutyFen / MONEY_SCALE} was expected`, {
      side, gross: cost.grossCny, stampDutyCny: cost.stampDutyCny, expectedDuty: expectedDutyFen / MONEY_SCALE,
    });
  }
  // the tolerance is kept for the callers that compare in CNY
  if (Math.abs(cost.grossCny - expectedGrossFen / MONEY_SCALE) > DAILY_TOLERANCE_CNY) {
    throw new LedgerError('DLV3_LEDGER_COST_MISMATCH', `the gross of ${side} is ${cost.grossCny}`, { side });
  }
}
