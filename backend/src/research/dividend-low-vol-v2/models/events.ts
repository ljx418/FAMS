/**
 * Stage 2 events model (rework round 2)
 *
 * Pure rules for holdings-level corp actions.
 *
 *   - Corp actions are applied ONCE to holdings at effectiveDate.
 *   - Bars are NEVER mutated.
 *   - split: multiply; reject non-integer result.
 *   - merge: divide; reject non-integer residual (fail-closed without cash substitution).
 *   - rights_issue: fail-closed in Stage 2 (no model).
 */

import type {
  DividendEvent,
  CorporateActionEvent,
} from '../contracts/pit-data.schema.js';

export interface Holdings {
  quantity: number;
  totalCostCny: number;
}

export function createHoldings(): Holdings {
  return { quantity: 0, totalCostCny: 0 };
}

export function dividendEventsVisibleAt(events: DividendEvent[], actualDate: string): DividendEvent[] {
  return events.filter((e) => e.exDate <= actualDate);
}

export function corpActionEventsVisibleAt(events: CorporateActionEvent[], actualDate: string): CorporateActionEvent[] {
  return events.filter((e) => e.effectiveDate <= actualDate);
}

/**
 * Apply a single corporate action ONCE to holdings (no daily OHLC rewrite).
 *
 * split/merge produce integer-only quantity; reject otherwise.
 * rights_issue: fail-closed (no model).
 */
export function applyCorpActionToHoldings(holdings: Holdings, action: CorporateActionEvent, today: string): Holdings {
  if (action.effectiveDate > today) return { ...holdings };
  if (holdings.quantity <= 0) return { ...holdings };
  switch (action.actionType) {
    case 'split': {
      if (typeof action.ratio !== 'number' || action.ratio <= 0) throw new Error('split requires positive ratio');
      const newQty = holdings.quantity * action.ratio;
      if (!Number.isInteger(newQty)) {
        throw new Error(`split produces non-integer quantity: ${holdings.quantity} * ${action.ratio} = ${newQty} (fail-closed in Stage 2)`);
      }
      return { quantity: newQty, totalCostCny: holdings.totalCostCny };
    }
    case 'merge': {
      if (typeof action.ratio !== 'number' || action.ratio <= 0) throw new Error('merge requires positive ratio');
      const newQty = holdings.quantity / action.ratio;
      if (!Number.isInteger(newQty)) {
        throw new Error(`merge produces non-integer quantity: ${holdings.quantity} / ${action.ratio} = ${newQty} (no cash substitution model in Stage 2; fail-closed)`);
      }
      // integer: scale basis accordingly
      return { quantity: newQty, totalCostCny: (holdings.totalCostCny * newQty) / holdings.quantity };
    }
    case 'rights_issue': {
      throw new Error('rights_issue handling is not implemented in Stage 2 skeleton; declare defaultBehavior=skip and remove from events or implement full subscription logic in Stage 3');
    }
    default:
      throw new Error(`unknown actionType: ${(action as { actionType: string }).actionType}`);
  }
}

export function assertNoEventsForForbiddenMode(
  series: { mode: 'qfqTotalReturnProxy' | 'rawWithExplicitEvents' | 'officialIndexTotalReturn' | 'officialIndexPrice'; cashDividendInPricePath: boolean; forbidExternalDividendEvents: boolean; forbidExternalCorpActions: boolean },
  dividends: DividendEvent[],
  corporateActions: CorporateActionEvent[]
): void {
  if (series.cashDividendInPricePath && dividends.length > 0) {
    throw new Error('qfq/cashDividendInPricePath refuses explicit dividend events');
  }
  if (series.forbidExternalDividendEvents && dividends.length > 0) {
    throw new Error(`${series.mode} refuses external dividend events`);
  }
  if (series.forbidExternalCorpActions && corporateActions.length > 0) {
    throw new Error(`${series.mode} refuses external corporate actions`);
  }
}

export function assertNoExplicitDividend(): void {
  // Bar no longer carries cashDividendCny; PIT rules enforced elsewhere.
}
