/**
 * DLV3-308 — the fundamental exit as a TRADE.
 *
 * A fundamental exit is not a flag: it is a full-exit SELL ORDER that goes
 * through the same order and fill path as every other order (T+1, the
 * sellable quantity, the suspension, the limit-down lock, the unknown trade
 * state, the next trading day's open and the five-day maximum delay).
 *
 * Two rules are enforced here:
 *
 *   * an exit may only be `filled` when its orders are filled AND the
 *     security holds no quantity in any sleeve any more (the state is DERIVED
 *     by the ledger, never asserted);
 *   * while an exit is active the security may not be bought back: the frozen
 *     protocol defines no re-qualification, so the fail-closed rule applies.
 */

import { LedgerError, type LedgerBucket } from './contracts.js';

export interface SleeveQuantity {
  bucket: LedgerBucket;
  /** the quantity held in the sleeve */
  quantity: number;
  /** the quantity that may be sold today (T+1) */
  sellableQuantity: number;
}

/**
 * The quantities of a full exit: every sellable share of EVERY sleeve.
 *
 * The satellite sleeve and the core sleeve are exited independently, because
 * a position is identified by (symbol, bucket).
 */
export function exitOrderQuantities(sleeves: readonly SleeveQuantity[]): SleeveQuantity[] {
  return sleeves
    .filter((s) => s.sellableQuantity > 0)
    .map((s) => ({ bucket: s.bucket, quantity: s.sellableQuantity, sellableQuantity: s.sellableQuantity }));
}

/**
 * Fail closed when the lifecycle denominator is not conserved.
 *
 * The denominator of a decision instant is the held-or-pending identity set,
 * frozen before the facts of the month are read. A missing verdict may never
 * shrink the denominator, and a duplicate or an extra identity is a failure.
 */
export function assertLifecycleDenominator(
  expected: readonly string[],
  produced: readonly string[],
  decisionAt: string,
): void {
  const expectedSet = new Set(expected);
  const producedSet = new Set(produced);
  const missing = [...expectedSet].filter((s) => !producedSet.has(s)).sort();
  const extra = [...producedSet].filter((s) => !expectedSet.has(s)).sort();
  const duplicates = produced.filter((s, i) => produced.indexOf(s) !== i);
  if (missing.length > 0 || extra.length > 0 || duplicates.length > 0) {
    throw new LedgerError(
      'DLV3_LEDGER_LIFECYCLE_DENOMINATOR',
      `the lifecycle denominator of ${decisionAt} is not conserved: missing ${missing.join(', ') || 'none'}, extra ${extra.join(', ') || 'none'}, duplicates ${[...new Set(duplicates)].join(', ') || 'none'}`,
      { decisionAt, missing, extra, duplicates: [...new Set(duplicates)] },
    );
  }
}

/**
 * Fail closed when the capital of a profile is not the FROZEN primary capital
 * of the protocol.
 */
export function assertFrozenCapital(capitalCny: number, frozenCapitalCny: number): void {
  if (capitalCny !== frozenCapitalCny) {
    throw new LedgerError(
      'DLV3_LEDGER_CAPITAL_MISMATCH',
      `the profile uses ${capitalCny} CNY, the frozen primary capital is ${frozenCapitalCny} CNY`,
      { capitalCny, frozenCapitalCny },
    );
  }
}

/**
 * Fail closed when a raw bar carries no OPEN.
 *
 * The frozen execution timing is the next trading day's OPEN: a close may
 * never stand in for an open.
 */
export function assertRawOpenAvailable(bars: ReadonlyArray<{ date: string; open?: number; close?: number }>, label: string): void {
  for (const bar of bars) {
    if (bar.open === undefined || !Number.isFinite(bar.open) || bar.open <= 0) {
      throw new LedgerError(
        'DLV3_LEDGER_RAW_OPEN_UNAVAILABLE',
        `the raw bar of ${label} on ${bar.date} carries no usable open: the frozen execution timing needs the raw open, a close may not stand in for it`,
        { label, date: bar.date },
      );
    }
  }
}

/**
 * Fail closed when a security is bought back while its exit is active.
 *
 * The frozen protocol defines no re-qualification after a fundamental exit,
 * so a buy-back is refused instead of being silently allowed.
 */
export function assertNoRebuyDuringExit(
  symbol: string,
  side: 'buy' | 'sell',
  exitActive: boolean,
): void {
  if (side === 'buy' && exitActive) {
    throw new LedgerError(
      'DLV3_LEDGER_EXIT_REBUY',
      `the buy of ${symbol} is refused because its fundamental exit is still active and the frozen protocol defines no re-qualification`,
      { symbol, side },
    );
  }
}
