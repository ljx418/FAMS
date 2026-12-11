/**
 * DLV3-306 — the corporate-action ledger.
 *
 * RAW prices and EXPLICIT corporate actions are combined; a qfq (adjusted)
 * series is never used next to a cash dividend, because that would count the
 * same distribution twice.
 *
 * The lifecycle of a cash dividend is:
 *
 *   exDate   -> a dividend RECEIVABLE appears (the entitlement is fixed)
 *   payDate  -> the receivable turns into CASH
 *
 * A stock dividend raises the QUANTITY; the total cost basis is unchanged, so
 * the per-share cost falls. An action that is UNKNOWN, that CONFLICTS with
 * another action for the same symbol and date, or that cannot be closed
 * BLOCKS the path: no record is ever picked "because it looks right".
 */

import {
  LedgerError, type CorporateAction, type JournalEvent, type LedgerBucket,
} from './contracts.js';
import { toFen } from './costs.js';
import { eventIdOf } from './journal.js';

export interface CorporateActionPlan {
  /** the events the actions produce, in date order */
  events: Array<Omit<JournalEvent, 'seq'>>;
  /** the actions that blocked the plan */
  blocked: Array<{ eventKey: string; symbol: string; reason: string }>;
}

/**
 * The dividend tax of the frozen protocol.
 *
 * The protocol's `dividendTaxPolicy` is `pending_primary_source` with a 0%
 * default for the synthetic fixture. The stage therefore applies the DEFAULT
 * and records it: the tax is a parameter, not an assumption.
 */
export const DIVIDEND_TAX_RATE_PCT = 0;

/** The CNY value of a whole number of fen. */
const toCny = (fen: number): number => fen / 100;

export interface SleeveHolding {
  bucket: LedgerBucket;
  quantity: number;
}

export interface CorporateActionContext {
  /**
   * The SLEEVES held of every symbol.
   *
   * A symbol may hold a CORE quantity and a SATELLITE quantity at the same
   * time, so the entitlement of a corporate action is computed on the TOTAL
   * holding of the security and then split across the sleeves.
   */
  holdings: Map<string, SleeveHolding[]>;
  /** the tax rate in percent */
  taxRatePct?: number;
  /** the actions that are known to be unverifiable, by event key */
  unverifiable?: Set<string>;
}

/** Reject two actions that describe the same entitlement differently. */
export function assertNoConflictingActions(actions: readonly CorporateAction[]): void {
  const byKey = new Map<string, CorporateAction>();
  for (const action of actions) {
    const existing = byKey.get(action.eventKey);
    if (existing) {
      throw new LedgerError('DLV3_LEDGER_CONFLICTING_CORPORATE_ACTION', `two different actions share the key ${action.eventKey}`, { eventKey: action.eventKey });
    }
    byKey.set(action.eventKey, action);
  }
  // two actions of the same symbol and ex-date with different amounts are a
  // conflict even when their keys differ.
  const bySymbolDate = new Map<string, CorporateAction>();
  for (const action of actions) {
    const key = `${action.symbol}|${action.exDate}`;
    const existing = bySymbolDate.get(key);
    if (existing && (existing.cashPerShare !== action.cashPerShare || existing.bonusSharesPerShare !== action.bonusSharesPerShare)) {
      throw new LedgerError('DLV3_LEDGER_CONFLICTING_CORPORATE_ACTION', `conflicting actions for ${key}`, { key });
    }
    bySymbolDate.set(key, action);
  }
}

/**
 * Fail closed when the price series is an ADJUSTED (qfq / hfq) series.
 *
 * A raw series and an explicit cash dividend belong together; an adjusted
 * series already contains the distribution, so using both would count the
 * same distribution twice. The signature of an adjusted series is that the
 * price drops by exactly the dividend on the ex-date: that is what this
 * guard looks for.
 */
export function assertNoAdjustedSeries(
  bars: ReadonlyMap<string, ReadonlyArray<{ date: string; close: number }>>,
  actions: readonly CorporateAction[],
  toleranceCny = 0.005,
): void {
  for (const action of actions) {
    if (action.kind !== 'cash_dividend' || !(action.cashPerShare > 0)) continue;
    const series = bars.get(action.symbol) ?? [];
    const index = series.findIndex((b) => b.date === action.exDate);
    if (index <= 0) continue;
    const before = series[index - 1]!.close;
    const onExDate = series[index]!.close;
    const drop = toFen(before - onExDate) / 100;
    // the adjusted signature: the drop equals the dividend of the share
    if (Math.abs(drop - action.cashPerShare) <= toleranceCny) {
      throw new LedgerError(
        'DLV3_LEDGER_ADJUSTED_PRICE_DOUBLE_COUNT',
        `the price of ${action.symbol} drops by ${drop} on ${action.exDate}, which is the dividend of ${action.cashPerShare}: the series is adjusted and the dividend would be counted twice`,
        { symbol: action.symbol, exDate: action.exDate, drop, cashPerShare: action.cashPerShare },
      );
    }
  }
}

/**
 * Fail closed when an action cannot be verified against a primary source.
 *
 * An action that may not be verified BLOCKS the path: the portfolio is never
 * built on a record that nobody could confirm.
 */
export function assertVerifiedCorporateActions(
  actions: readonly CorporateAction[],
  unverifiable: ReadonlySet<string>,
): void {
  for (const action of actions) {
    if (unverifiable.has(action.eventKey)) {
      throw new LedgerError(
        'DLV3_LEDGER_UNVERIFIED_CORPORATE_ACTION',
        `the corporate action ${action.eventKey} of ${action.symbol} could not be verified against a primary source`,
        { eventKey: action.eventKey, symbol: action.symbol },
      );
    }
  }
}

/**
 * Split an entitlement across the sleeves of one security.
 *
 * The rule is deterministic: every sleeve receives its proportional share,
 * rounded DOWN, and the remainder goes to the sleeve with the LARGEST
 * quantity (a tie goes to `core`). The sum of the shares is always exactly
 * the entitlement.
 */
export function splitEntitlement(
  totalAmount: number,
  sleeves: readonly SleeveHolding[],
): Array<{ bucket: LedgerBucket; quantity: number; amount: number }> {
  const held = sleeves.filter((s) => s.quantity > 0);
  if (held.length === 0) return [];
  const totalQuantity = held.reduce((a, s) => a + s.quantity, 0);
  const parts = held.map((s) => {
    const amount = Math.floor((totalAmount * s.quantity) / totalQuantity);
    return { bucket: s.bucket, quantity: s.quantity, amount };
  });
  let remainder = totalAmount - parts.reduce((a, p) => a + p.amount, 0);
  // the remainder goes to the largest sleeve; a tie goes to `core`
  const order: Record<LedgerBucket, number> = { core: 0, satellite: 1 };
  const sorted = [...parts].sort((a, b) => (b.quantity - a.quantity) || (order[a.bucket] - order[b.bucket]));
  let index = 0;
  while (remainder > 0 && sorted.length > 0) {
    sorted[index % sorted.length]!.amount += 1;
    remainder -= 1;
    index += 1;
  }
  return parts.sort((a, b) => order[a.bucket] - order[b.bucket]);
}

/**
 * Fail closed when the sleeve split of an entitlement does not add up.
 */
export function assertSleeveSplit(totalAmount: number, parts: ReadonlyArray<{ amount: number }>): void {
  const sum = parts.reduce((a, p) => a + p.amount, 0);
  if (sum !== totalAmount) {
    throw new LedgerError(
      'DLV3_LEDGER_QUANTITY_MISMATCH',
      `the sleeve split adds up to ${sum} but the entitlement is ${totalAmount}`,
      { sum, totalAmount },
    );
  }
}

/**
 * Turn the corporate actions of the portfolio into journal events.
 *
 * An action whose entitlement cannot be closed is NOT silently dropped: it is
 * reported as blocked, and the caller must fail closed on it.
 */
export function planCorporateActions(
  actions: readonly CorporateAction[],
  ctx: CorporateActionContext,
): CorporateActionPlan {
  assertNoConflictingActions(actions);
  const taxRate = (ctx.taxRatePct ?? DIVIDEND_TAX_RATE_PCT) / 100;
  const events: Array<Omit<JournalEvent, 'seq'>> = [];
  const blocked: CorporateActionPlan['blocked'] = [];

  for (const action of [...actions].sort((a, b) => (a.exDate === b.exDate ? (a.eventKey < b.eventKey ? -1 : 1) : (a.exDate < b.exDate ? -1 : 1)))) {
    const sleeves = ctx.holdings.get(action.symbol) ?? [];
    const totalQuantity = sleeves.reduce((a, s) => a + s.quantity, 0);
    if (totalQuantity <= 0) {
      // no entitlement: the action is simply not applicable to the portfolio
      continue;
    }
    if (ctx.unverifiable?.has(action.eventKey)) {
      blocked.push({ eventKey: action.eventKey, symbol: action.symbol, reason: 'the action could not be verified against a primary source' });
      continue;
    }
    if (action.kind === 'cash_dividend') {
      if (!(action.cashPerShare > 0)) {
        blocked.push({ eventKey: action.eventKey, symbol: action.symbol, reason: 'the cash dividend per share is not positive' });
        continue;
      }
      // the entitlement is computed on the TOTAL holding of the security and
      // then split across the sleeves, so the two sub-ledgers close onto the
      // general ledger
      const grossTotal = toFen(action.cashPerShare * totalQuantity);
      const taxTotal = toFen(grossTotal * taxRate);
      const netTotal = grossTotal - taxTotal;
      const grossShares = splitEntitlement(grossTotal, sleeves);
      const taxShares = splitEntitlement(taxTotal, sleeves);
      const netShares = splitEntitlement(netTotal, sleeves);
      for (let i = 0; i < grossShares.length; i += 1) {
        const gross = grossShares[i]!;
        const tax = taxShares.find((t) => t.bucket === gross.bucket)?.amount ?? 0;
        const net = netShares.find((t) => t.bucket === gross.bucket)?.amount ?? 0;
        events.push({
          eventId: eventIdOf('dividend_receivable_accrued', action.exDate, action.symbol, { eventKey: action.eventKey, grossCny: toCny(gross.amount), taxCny: toCny(tax), netCny: toCny(net), bucket: gross.bucket, sleeveQuantity: gross.quantity }),
          date: action.exDate,
          type: 'dividend_receivable_accrued',
          symbol: action.symbol,
          payload: { eventKey: action.eventKey, grossCny: toCny(gross.amount), taxCny: toCny(tax), netCny: toCny(net), bucket: gross.bucket, sleeveQuantity: gross.quantity },
        });
        events.push({
          eventId: eventIdOf('dividend_receivable_settled', action.payDate, action.symbol, { eventKey: action.eventKey, netCny: toCny(net), bucket: gross.bucket }),
          date: action.payDate,
          type: 'dividend_receivable_settled',
          symbol: action.symbol,
          payload: { eventKey: action.eventKey, netCny: toCny(net), bucket: gross.bucket },
        });
      }
    } else {
      if (!(action.bonusSharesPerShare > 0)) {
        blocked.push({ eventKey: action.eventKey, symbol: action.symbol, reason: 'the bonus shares per share are not positive' });
        continue;
      }
      const bonusTotal = Math.floor(action.bonusSharesPerShare * totalQuantity);
      if (bonusTotal <= 0) {
        blocked.push({ eventKey: action.eventKey, symbol: action.symbol, reason: 'the bonus share quantity rounds to zero' });
        continue;
      }
      // the bonus shares are split across the sleeves the same way
      for (const share of splitEntitlement(bonusTotal, sleeves)) {
        if (share.amount <= 0) continue;
        events.push({
          eventId: eventIdOf('stock_dividend_applied', action.exDate, action.symbol, { eventKey: action.eventKey, bonusQuantity: share.amount, bucket: share.bucket }),
          date: action.exDate,
          type: 'stock_dividend_applied',
          symbol: action.symbol,
          payload: { eventKey: action.eventKey, bonusQuantity: share.amount, bonusSharesPerShare: action.bonusSharesPerShare, bucket: share.bucket },
        });
      }
    }
  }
  return { events, blocked };
}
