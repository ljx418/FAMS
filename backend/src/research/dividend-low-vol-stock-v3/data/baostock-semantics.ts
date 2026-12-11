/**
 * G1-R01 — the SINGLE source of truth for BaoStock semantics.
 *
 * Every normalizer, importer, accessor and test MUST decode provider
 * fields through this module. No other module is allowed to map
 * `tradestatus` / `isST` / board rules on its own.
 *
 * BaoStock semantics, verified against the shipped demo
 * (/home/administrator/.local/lib/python3.12/site-packages/baostock/demo/demo_A_stock_k_data.py):
 *
 *   tradestatus = 1  -> the security traded that day
 *   tradestatus = 0  -> the security was suspended that day
 *   tradestatus = '' or anything else -> not disclosed
 *
 * Note the polarity: a value of 1 means TRADING, therefore
 * `suspendedState` is FALSE. The previous implementation had this
 * inverted, which produced rows that were simultaneously
 * suspended=true and tradableAtOpen=true.
 */

import type { TriState } from './contracts.js';

export const BAOSTOCK_TOKENS = {
  TRADING: '1',
  SUSPENDED: '0',
} as const;

/** Raw token values that the provider is documented to emit. */
export const BAOSTOCK_TRADESTATUS_TOKENS: readonly string[] = [
  BAOSTOCK_TOKENS.TRADING,
  BAOSTOCK_TOKENS.SUSPENDED,
];

/** Raw token values observed as ISST. */
export const BAOSTOCK_ISST_TOKENS: readonly string[] = ['0', '1'];

/**
 * Decode BaoStock `tradestatus` into a `suspendedState` tri-state.
 *
 * tradestatus=1 (trading)    -> suspendedState = 'false'
 * tradestatus=0 (suspended)  -> suspendedState = 'true'
 * anything else / empty      -> suspendedState = 'unknown'
 */
export function decodeBaostockSuspendedState(raw: string | number | null | undefined): TriState {
  const token = normalizeToken(raw);
  if (token === BAOSTOCK_TOKENS.TRADING) return 'false';
  if (token === BAOSTOCK_TOKENS.SUSPENDED) return 'true';
  return 'unknown';
}

/** True only when the provider explicitly disclosed the session traded. */
export function isBaostockTradingDay(raw: string | number | null | undefined): boolean {
  return normalizeToken(raw) === BAOSTOCK_TOKENS.TRADING;
}

/** True only when the provider explicitly disclosed a suspension. */
export function isBaostockSuspended(raw: string | number | null | undefined): boolean {
  return normalizeToken(raw) === BAOSTOCK_TOKENS.SUSPENDED;
}

/**
 * Decode BaoStock `isST` into an `isStState` tri-state.
 * isST=1 -> 'true'; isST=0 -> 'false'; undisclosed -> 'unknown'.
 */
export function decodeBaostockIsStState(raw: string | number | null | undefined): TriState {
  const token = normalizeToken(raw);
  if (token === '1') return 'true';
  if (token === '0') return 'false';
  return 'unknown';
}

function normalizeToken(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return '';
    return String(raw);
  }
  return raw.trim();
}

/**
 * Invariant: a security that is suspended can never be tradable at the
 * open. Any producer that emits suspended=true together with
 * tradableAtOpen=true is a defect; this helper is the one place that
 * derives the pair, and `assertTradeStateCoherent` is the gate.
 */
export function assertTradeStateCoherent(state: {
  suspendedState: TriState;
  tradableAtOpenState: TriState;
}): void {
  if (state.suspendedState === 'true' && state.tradableAtOpenState === 'true') {
    throw new Error(
      'incoherent trade state: suspendedState=true must never coexist with tradableAtOpenState=true',
    );
  }
}

/** Non-throwing form used by quality gates over a whole corpus. */
export function isTradeStateCoherent(state: {
  suspendedState: TriState;
  tradableAtOpenState: TriState;
}): boolean {
  return !(state.suspendedState === 'true' && state.tradableAtOpenState === 'true');
}
