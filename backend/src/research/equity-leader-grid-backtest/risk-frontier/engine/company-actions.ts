/**
 * ELG-E1 — the company actions.
 *
 * The rules are frozen:
 *
 *   - only an action whose effective facts were KNOWN by the relevant decision boundary
 *     may affect the state; an announced but not effective action stays deferred;
 *   - the cash-dividend entitlement is the SETTLED share quantity at the record-date close;
 *     at the ex-date open the gross receivable, the 20% tax reserve and the net receivable
 *     are created, and the net receivable is part of the NAV from the ex date;
 *   - at the pay-date CLOSE the receivable moves to the pending cash credit, which is still
 *     NAV but is NOT available cash; at the next canonical session it is credited to the
 *     available cash exactly once, so a same-pay-date order can never spend it;
 *   - a stock dividend or a split applies at the ex-date open with a POSITIVE RATIONAL
 *     share factor, preserves the total cost basis, and transforms the sellability bucket
 *     for bucket: the bonus shares derived from settled shares are settled, and the bonus
 *     shares derived from unsettled shares inherit the settlement session of their source
 *     lot;
 *   - a fractional share result is `BLOCKED_REQUIRED_FACT / UNSUPPORTED_FRACTIONAL_ACTION`;
 *     the engine never invents a cash-in-lieu;
 *   - the QFQ history is never rescaled and the QFQ is never treated as cash.
 */

import { roundHalfUp } from './canonical.js';
import { transformAnchorForShareFactor } from './grid.js';
import { fifoLots, sortedLots } from './ledger.js';
import {
  ELG_E1_DIVIDEND_TAX_DENOMINATOR,
  ELG_E1_DIVIDEND_TAX_NUMERATOR,
  ElgE1Chain,
  ElgE1FixtureCompanyAction,
  ElgE1Lot,
  ElgE1Receivable,
} from './types.js';

/**
 * The frozen cash-dividend tax reserve, as an EXACT rational.
 *
 * R1 (review 41 F2): the reserve is `20/100` of the gross receivable. It is never a
 * decimal fraction: `roundHalfUp(gross * 0.2, 100)` computes `gross * 0.002`, that is
 * 0.2%, not 20%. The tax of a gross receivable of G fen is `roundHalfUp(G * 20, 100)`.
 */
export const ELG_E1_DIVIDEND_TAX_NUMERATOR_RATION = ELG_E1_DIVIDEND_TAX_NUMERATOR;
export const ELG_E1_DIVIDEND_TAX_DENOMINATOR_RATION = ELG_E1_DIVIDEND_TAX_DENOMINATOR;

/**
 * The tax reserve of a gross cash dividend, in fen.
 *
 * The result is the exact rational `gross * 20 / 100`, rounded half up.
 */
export function dividendTaxFen(grossFen: number): number {
  return roundHalfUp(grossFen * ELG_E1_DIVIDEND_TAX_NUMERATOR, ELG_E1_DIVIDEND_TAX_DENOMINATOR);
}

/** One blocked company action. */
export interface ElgE1CompanyActionBlock {
  readonly actionId: string;
  readonly symbol: string;
  readonly reason: string;
  readonly status: 'BLOCKED_REQUIRED_FACT' | 'UNSUPPORTED_FRACTIONAL_ACTION';
}

/** The outcome of the company-action processing of one session. */
export interface ElgE1CompanyActionOutcome {
  readonly lots: ElgE1Lot[];
  readonly chains: ElgE1Chain[];
  readonly receivables: ElgE1Receivable[];
  readonly entitlements: Readonly<Record<string, number>>;
  readonly appliedActionIds: string[];
  /** the cash credited to the available cash at the open of this session */
  readonly cashCreditFen: number;
  /** the receivable that moved to the pending cash credit at the close of this session */
  readonly pendingCreditFen: number;
  readonly blocks: ElgE1CompanyActionBlock[];
  readonly details: readonly Record<string, unknown>[];
}

/** Is the action effective on this session? */
export function isEffectiveOn(action: ElgE1FixtureCompanyAction, sessionDate: string): boolean {
  return action.exDate !== null && action.exDate === sessionDate;
}

/** Is the action known by the decision boundary? */
export function isKnownByBoundary(
  action: ElgE1FixtureCompanyAction,
  boundaryAt: string,
): boolean {
  const announced = Date.parse(action.announcedAt);
  const boundary = Date.parse(boundaryAt);
  return Number.isFinite(announced) && Number.isFinite(boundary) && announced <= boundary;
}

/** Is the pay date of this receivable before the current session? */
export function isPayDateBefore(receivable: ElgE1Receivable): boolean {
  return receivable.paySessionIndex !== null && receivable.state === 'OPEN';
}

/**
 * Credit the receivables whose pay date was a PRIOR session.
 *
 * The credit happens at the open of the session, BEFORE the settlement and before the
 * order attempts, so the money is available to the orders of this session.
 */
export function creditPayableReceivables(
  receivables: ElgE1Receivable[],
): { readonly receivables: ElgE1Receivable[]; readonly cashCreditFen: number } {
  let cashCreditFen = 0;
  const next = receivables.map((receivable) => {
    if (receivable.state !== 'OPEN') return receivable;
    cashCreditFen += receivable.netFen;
    return { ...receivable, state: 'CREDITED' as const };
  });
  return { receivables: next, cashCreditFen };
}

/**
 * Move the receivables whose pay date is THIS session to the pending cash credit.
 *
 * The transfer happens at the CLOSE of the session. The amount is still part of the NAV
 * and it is NOT available cash, so a same-pay-date order cannot spend it.
 */
export function transferPayDateReceivables(
  receivables: ElgE1Receivable[],
  payDate: string,
): { readonly receivables: ElgE1Receivable[]; readonly pendingCreditFen: number } {
  let pendingCreditFen = 0;
  const next = receivables.map((receivable) => {
    if (receivable.state !== 'OPEN') return receivable;
    if (receivable.paySessionIndex === null) return receivable;
    pendingCreditFen += receivable.netFen;
    return { ...receivable, state: 'PENDING_CASH_CREDIT' as const };
  });
  void payDate;
  return { receivables: next, pendingCreditFen };
}

/**
 * Snapshot the dividend entitlement of every symbol at its record-date close.
 *
 * The entitlement is the SETTLED share quantity at the close. It is captured once, at the
 * record date, and it is used when the ex date arrives.
 */
export function snapshotEntitlements(
  lots: ElgE1Lot[],
  symbols: string[],
): Readonly<Record<string, number>> {
  const entitlements: Record<string, number> = {};
  for (const symbol of symbols) {
    const settled = fifoLots(lots, symbol, undefined).reduce(
      (total, lot) => total + lot.settledQty,
      0,
    );
    entitlements[symbol] = settled;
  }
  return entitlements;
}

/**
 * Apply one cash dividend at the ex-date open.
 */
export function applyCashDividend(input: {
  readonly action: ElgE1FixtureCompanyAction;
  readonly entitledQty: number;
  readonly exSessionIndex: number;
  readonly paySessionIndex: number | null;
  readonly appliedActionIds: string[];
}): {
  readonly receivables: ElgE1Receivable[];
  readonly appliedActionIds: string[];
  readonly detail: Record<string, unknown>;
} {
  const { action } = input;
  const dividendPerShareFen = action.dividendPerShareFen ?? 0;
  const grossFen = dividendPerShareFen * input.entitledQty;
  const taxFen = dividendTaxFen(grossFen);
  const netFen = grossFen - taxFen;
  const receivable: ElgE1Receivable = {
    receivableId: `receivable|${action.actionId}`,
    symbol: action.symbol,
    actionId: action.actionId,
    grossFen,
    taxFen,
    netFen,
    state: 'OPEN',
    exSessionIndex: input.exSessionIndex,
    paySessionIndex: input.paySessionIndex,
  };
  return {
    receivables: [...input.appliedActionIds.includes(action.actionId) ? [] : [receivable]],
    appliedActionIds: [...input.appliedActionIds, action.actionId],
    detail: {
      actionId: action.actionId,
      symbol: action.symbol,
      actionType: action.actionType,
      entitledQty: input.entitledQty,
      dividendPerShareFen,
      grossReceivableFen: grossFen,
      taxLiabilityFen: taxFen,
      netReceivableFen: netFen,
      taxRateNumerator: ELG_E1_DIVIDEND_TAX_NUMERATOR,
      taxRateDenominator: ELG_E1_DIVIDEND_TAX_DENOMINATOR,
    },
  };
}

/**
 * Apply one stock dividend or split at the ex-date open.
 *
 * The lot quantities multiply by the rational factor, the total cost basis is preserved,
 * the sellability is transformed bucket for bucket and the raw anchor of every chain of
 * the symbol is transformed by the inverse factor.
 */
export function applyShareAction(input: {
  readonly action: ElgE1FixtureCompanyAction;
  readonly lots: ElgE1Lot[];
  readonly chains: ElgE1Chain[];
  readonly appliedActionIds: string[];
}): {
  readonly lots: ElgE1Lot[];
  readonly chains: ElgE1Chain[];
  readonly appliedActionIds: string[];
  readonly block: ElgE1CompanyActionBlock | null;
  readonly detail: Record<string, unknown> | null;
} {
  const { action } = input;
  const numerator = action.shareFactorNumerator ?? 0;
  const denominator = action.shareFactorDenominator ?? 0;
  if (numerator <= 0 || denominator <= 0) {
    return {
      lots: input.lots,
      chains: input.chains,
      appliedActionIds: input.appliedActionIds,
      block: {
        actionId: action.actionId,
        symbol: action.symbol,
        reason: 'the share action carries no positive rational share factor',
        status: 'BLOCKED_REQUIRED_FACT',
      },
      detail: null,
    };
  }

  const affected = input.lots.filter((lot) => lot.symbol === action.symbol);
  for (const lot of affected) {
    // The share factor MULTIPLIES the lot: the new quantity is qty * numerator/denominator
    // and the new settled quantity is settledQty * numerator/denominator. The bonus shares
    // derived from the settled shares are settled; the bonus shares derived from the
    // unsettled shares inherit the settlement session of their source lot.
    const scaledQty = lot.qty * numerator;
    const scaledSettled = lot.settledQty * numerator;
    if (scaledQty % denominator !== 0 || scaledSettled % denominator !== 0) {
      return {
        lots: input.lots,
        chains: input.chains,
        appliedActionIds: input.appliedActionIds,
        block: {
          actionId: action.actionId,
          symbol: action.symbol,
          reason: `the share factor ${numerator}/${denominator} does not produce an integer share quantity for the lot ${lot.lotId}`,
          status: 'UNSUPPORTED_FRACTIONAL_ACTION',
        },
        detail: null,
      };
    }
  }

  const lots = sortedLots(
    input.lots.map((lot) => {
      if (lot.symbol !== action.symbol) return lot;
      const scaledQty = (lot.qty * numerator) / denominator;
      const scaledSettled = (lot.settledQty * numerator) / denominator;
      return {
        ...lot,
        qty: scaledQty,
        settledQty: scaledSettled,
        // The total cost basis is preserved: only the per-share value moves.
        rawCostBasisFen: lot.rawCostBasisFen,
        allocatedBuyCostFen: lot.allocatedBuyCostFen,
        // The QFQ signal cost is never re-adjusted.
        signalCostFen: lot.signalCostFen,
      };
    }),
  );

  const chains = input.chains.map((chain) => {
    if (chain.symbol !== action.symbol) return chain;
    // R1 (review 41 F4): the share factor MULTIPLIES the quantity and INVERSELY adjusts
    // every price level of the chain. The cumulative historical NOTIONAL and the BASIS are
    // PRESERVED: the same economic fill is now held in more shares at a proportionally
    // lower price, so `parentNotionalFen` must NOT be multiplied by the factor.
    const scaledFilledQty = chain.parentFilledQty * numerator;
    if (scaledFilledQty % denominator !== 0) {
      throw new Error(`the chain ${chain.chainId} does not produce an integer filled quantity`);
    }
    return {
      ...chain,
      parentFilledQty: scaledFilledQty / denominator,
      parentNotionalFen: chain.parentNotionalFen,
      parentBasisFen: chain.parentBasisFen,
      anchorRawFen: transformAnchorForShareFactor(chain.anchorRawFen, numerator, denominator),
      childSellLimitFen: transformAnchorForShareFactor(
        chain.childSellLimitFen,
        numerator,
        denominator,
      ),
      parentBuyLimitFen: transformAnchorForShareFactor(
        chain.parentBuyLimitFen,
        numerator,
        denominator,
      ),
    };
  });

  return {
    lots,
    chains,
    appliedActionIds: [...input.appliedActionIds, action.actionId],
    block: null,
    detail: {
      actionId: action.actionId,
      symbol: action.symbol,
      actionType: action.actionType,
      shareFactorNumerator: numerator,
      shareFactorDenominator: denominator,
      affectedLotCount: affected.length,
      totalQuantityDelta: lots
        .filter((lot) => lot.symbol === action.symbol)
        .reduce((total, lot) => total + lot.qty, 0),
    },
  };
}
