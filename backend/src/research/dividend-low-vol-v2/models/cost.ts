/**
 * Stage 2 cost / tax / slippage / fill constraint model (rework round 2)
 *
 * Decomposition:
 *   - `feeFor(gross, spec)` returns commission only (no duty).
 *   - `stampDutyFor(side, gross, assetClass, spec)` returns duty only.
 *   - Caller aggregates when needed; cash / cost only summed once.
 */

import type { AssetClass, DataMode } from '../contracts/pit-data.schema.js';

export interface CommissionSpec {
  feeRateBps: number; // 5 = 万5
  minCommissionCny: number; // 10
}

export interface StampDutySpec {
  appliesTo: Array<'buy' | 'sell'>;
  assetClassSpecific: Partial<Record<AssetClass, { rateBps: number }>>;
  fallbackRateBps: number;
}

export interface FeeBreakdown {
  commissionCny: number;
  dutyCny: number;
  totalCny: number;
}

export interface LotSpec {
  lotSize: number;
  rounding: 'down' | 'up' | 'nearest';
}

export interface CostModel {
  commission: CommissionSpec;
  stampDuty: StampDutySpec;
  slippageBpsBaseline: number;
}

/** Commission (no duty). */
export function feeFor(gross: number, spec: CommissionSpec): number {
  if (!(gross > 0)) return 0;
  if (spec.feeRateBps < 0 || spec.feeRateBps > 10000) throw new Error('feeFor: feeRateBps out of [0,10000]');
  if (spec.minCommissionCny < 0) throw new Error('feeFor: minCommissionCny must be >= 0');
  const proportional = (gross * spec.feeRateBps) / 10000;
  return Math.max(spec.minCommissionCny, proportional);
}

/** Stamp duty (sell-only by default; appliesTo controls). */
export function stampDutyFor(
  side: 'buy' | 'sell',
  gross: number,
  assetClass: AssetClass,
  spec: StampDutySpec
): number {
  if (!spec.appliesTo.includes(side)) return 0;
  if (gross <= 0) return 0;
  const entry = spec.assetClassSpecific[assetClass];
  const rateBps = entry ? entry.rateBps : spec.fallbackRateBps;
  if (rateBps <= 0) return 0;
  return (gross * rateBps) / 10000;
}

/** Combined fee breakdown for clarity (commission + duty = total). */
export function breakdownFee(side: 'buy' | 'sell', gross: number, assetClass: AssetClass, commission: CommissionSpec, stampDuty: StampDutySpec): FeeBreakdown {
  const c = feeFor(gross, commission);
  const d = stampDutyFor(side, gross, assetClass, stampDuty);
  return { commissionCny: c, dutyCny: d, totalCny: c + d };
}

export function applySlippage(price: number, side: 'buy' | 'sell', slippageBps: number): number {
  if (price <= 0) throw new Error('applySlippage: price must be positive');
  if (!Number.isFinite(slippageBps) || slippageBps < 0) throw new Error('applySlippage: slippageBps must be >= 0');
  const factor = 1 + (side === 'buy' ? slippageBps / 10000 : -slippageBps / 10000);
  return price * factor;
}

export function roundDownToLot(quantity: number, spec: LotSpec): number {
  if (quantity <= 0 || spec.lotSize <= 0) return 0;
  return Math.floor(quantity / spec.lotSize) * spec.lotSize;
}

/**
 * Round quantity DOWN by lot size while keeping (gross + commission + duty) within budget.
 * Steps quantity down lot-by-lot until total fits.
 */
export function affordableQuantityWithFees(
  price: number,
  budget: number,
  side: 'buy' | 'sell',
  lotSize: number,
  commission: CommissionSpec,
  stampDuty: StampDutySpec,
  assetClass: AssetClass
): { quantity: number; gross: number; commissionCny: number; dutyCny: number; feesTotalCny: number } {
  if (!Number.isFinite(price) || price <= 0) throw new Error('affordableQuantityWithFees: price must be > 0');
  if (!Number.isFinite(budget) || budget < 0) throw new Error('affordableQuantityWithFees: budget must be >= 0');
  let quantity = roundDownToLot(budget / price, { lotSize, rounding: 'down' });
  let gross = price * quantity;
  let fees = breakdownFee(side, gross, assetClass, commission, stampDuty);
  while (quantity > 0 && gross + fees.totalCny > budget + 1e-9) {
    quantity -= lotSize;
    gross = price * quantity;
    fees = breakdownFee(side, gross, assetClass, commission, stampDuty);
  }
  if (quantity < 0) quantity = 0;
  if (quantity === 0) {
    gross = 0;
    fees = { commissionCny: 0, dutyCny: 0, totalCny: 0 };
  }
  return { quantity, gross, commissionCny: fees.commissionCny, dutyCny: fees.dutyCny, feesTotalCny: fees.totalCny };
}

export function taxForDividend(
  grossCashPerShareOrPoint: number,
  taxPolicyId: string,
  taxPolicyTable: Record<string, { ratePct: number; holdingPeriodBucket: string }>
): { taxRatePct: number; taxAmount: number } {
  if (!taxPolicyId) {
    throw new Error('taxForDividend: taxPolicyId required (Stage 2 fail-closed)');
  }
  const entry = taxPolicyTable[taxPolicyId];
  if (!entry) {
    throw new Error(`taxForDividend: unknown taxPolicyId "${taxPolicyId}" (Stage 2 fail-closed)`);
  }
  if (entry.ratePct < 0 || entry.ratePct > 100) {
    throw new Error(`taxForDividend: tax rate out of [0,100] for policy ${taxPolicyId}: ${entry.ratePct}`);
  }
  return { taxRatePct: entry.ratePct, taxAmount: (grossCashPerShareOrPoint * entry.ratePct) / 100 };
}

export function assertSingleDataMode(symbol: string, mode: DataMode, declared: Map<string, DataMode>): void {
  const existing = declared.get(symbol);
  if (existing && existing !== mode) {
    throw new Error(`Mixed data modes for ${symbol}: existing=${existing} incoming=${mode}`);
  }
  declared.set(symbol, mode);
}

/**
 * Decide whether an order can be filled on the given calendar entry.
 *
 * - 'suspended': blocks both buy and sell.
 * - 'limit_up_locked': blocks buy (can't get more); allows sell (price is up, you want out).
 * - 'limit_down_locked': blocks sell (price is down, you can't get out); allows buy.
 * - null / undefined: allowed.
 */
export function canTradeOnCalendar(
  side: 'buy' | 'sell',
  entry: { isTradingDay: boolean; session: 'morning' | 'afternoon' | 'closed'; halt?: 'suspended' | 'limit_up_locked' | 'limit_down_locked' | null }
): { tradable: boolean; reason: string } {
  if (!entry.isTradingDay) return { tradable: false, reason: 'not_a_trading_day' };
  if (entry.session === 'closed') return { tradable: false, reason: 'session_closed' };
  if (entry.halt === 'suspended') return { tradable: false, reason: 'suspended' };
  if (entry.halt === 'limit_up_locked' && side === 'buy') return { tradable: false, reason: 'limit_up_blocks_buy' };
  if (entry.halt === 'limit_down_locked' && side === 'sell') return { tradable: false, reason: 'limit_down_blocks_sell' };
  return { tradable: true, reason: 'allowed' };
}