/**
 * G4-R1-01 — the ONE canonical, PIT-safe signal-price history adapter.
 *
 * The scoring maths needs a price path. The frozen selection contract says the
 * path must carry the Gate 3 signal / total-return semantics, that the raw
 * close may stay only as an EXECUTION / REFERENCE price, and that an explicit
 * cash or stock action may never be counted a second time.
 *
 * The accepted Gate 3 candidate already publishes the authoritative series: the
 * E16 signal window of every (symbol, decisionAt) — 250 daily LOG total
 * returns of the signal-only total-return-adjusted close, reconciled against an
 * independent qfq corpus. This adapter turns that series into a price path:
 *
 *   levels[0] = 1
 *   levels[i] = levels[i-1] * exp(returns[i-1])
 *
 * and then ANCHORS the path at the raw close of the decision instant. The
 * anchor is a pure scale: every ratio the score uses (volatility, drawdown,
 * moving averages, RSI, the high-zone distance) is scale invariant, and the
 * dividend yield keeps its contractual meaning because the last level IS the
 * raw close. The explicit cash dividend is NOT added again — the returns
 * already contain the reinvested distribution — so nothing is double counted.
 *
 * The path is TAGGED with its basis and its provenance digest, and a validator
 * re-derives it from the sealed source bytes. A raw-close history substituted
 * for the signal history, or an action added on top, is therefore rejected by a
 * PRODUCTION guard instead of silently changing a score.
 */

import { createHash } from 'node:crypto';

export const SIGNAL_HISTORY_BASIS = 'gate3_e16_signal_total_return';
export const SIGNAL_HISTORY_SOURCE = 'gate3_accepted_candidate:l2v2/e16-signal-series.json';

export class SignalHistoryError extends Error {
  readonly code:
    | 'SIGNAL_HISTORY_UNAVAILABLE'
    | 'SIGNAL_HISTORY_BASIS_MISMATCH'
    | 'SIGNAL_HISTORY_PROVENANCE_MISMATCH'
    | 'SIGNAL_HISTORY_WINDOW_MISMATCH';
  constructor(code: SignalHistoryError['code'], message: string) {
    super(`${code}: ${message}`);
    this.name = 'SignalHistoryError';
    this.code = code;
  }
}

export interface CanonicalSignalHistory {
  basis: typeof SIGNAL_HISTORY_BASIS;
  symbol: string;
  decisionAt: string;
  /** the 251 trading dates of the window, ending at the decision instant */
  dates: string[];
  /** the 251 levels of the anchored total-return path */
  levels: number[];
  /** the 250 daily log total returns of the accepted Gate 3 series */
  returns: number[];
  /** the raw close at the decision instant: the execution / reference price */
  anchorPrice: number;
  /** the digest of the (symbol, decisionAt, dates, returns) tuple */
  windowDigest: string;
  source: string;
  sourceSha256: string | null;
  /** the explicit actions are NOT in this path; the count proves it */
  explicitActionsApplied: 0;
}

export interface SignalHistoryInput {
  symbol: string;
  decisionAt: string;
  /** the 250 daily log total returns of the accepted Gate 3 E16 series */
  returns: readonly number[] | undefined;
  /** the 251 trading dates of the window, ending at the decision instant */
  windowDates: readonly string[] | undefined;
  /** the raw close at the decision instant (execution / reference price) */
  anchorPrice: number | undefined;
  /** the sha256 of the sealed source file the series was read from */
  sourceSha256: string | null;
}

/** Independently loaded expectation from the accepted Gate 3 bytes. */
export interface SignalHistoryExpectation {
  symbol: string;
  decisionAt: string;
  returns: readonly number[];
  dates: readonly string[];
  source: typeof SIGNAL_HISTORY_SOURCE;
  sourceSha256: string;
}

const sha256Of = (v: string): string => createHash('sha256').update(v).digest('hex');

/** The digest of the window tuple: the provenance of one signal path. */
export function signalWindowDigest(symbol: string, decisionAt: string, dates: readonly string[], returns: readonly number[]): string {
  return sha256Of(`${symbol}|${decisionAt}|${dates.join(',')}|${returns.join(',')}`);
}

/**
 * Build the canonical signal history.
 *
 * Returns `undefined` when the accepted series is not available for this
 * identity: the missing semantics are "the signal series is absent", never a
 * fallback to raw closes and never a zero.
 */
export function buildCanonicalSignalHistory(input: SignalHistoryInput): CanonicalSignalHistory | undefined {
  const { symbol, decisionAt, returns, windowDates, anchorPrice } = input;
  if (!returns || returns.length !== 250) return undefined;
  if (!windowDates || windowDates.length !== 251) return undefined;
  if (anchorPrice === undefined || !Number.isFinite(anchorPrice) || anchorPrice <= 0) return undefined;
  for (const r of returns) if (!Number.isFinite(r)) return undefined;

  const levels: number[] = [1];
  for (const r of returns) levels.push(levels[levels.length - 1]! * Math.exp(r));
  const scale = anchorPrice / levels[levels.length - 1]!;
  const anchored = levels.map((l) => l * scale);

  return {
    basis: SIGNAL_HISTORY_BASIS,
    symbol,
    decisionAt,
    dates: [...windowDates],
    levels: anchored,
    returns: [...returns],
    anchorPrice,
    windowDigest: signalWindowDigest(symbol, decisionAt, windowDates, returns),
    source: SIGNAL_HISTORY_SOURCE,
    sourceSha256: input.sourceSha256,
    explicitActionsApplied: 0,
  };
}

/**
 * The PRODUCTION validator.
 *
 * It re-derives the path from the tagged series and compares it with the path
 * that is about to be scored. A raw-close history, a path with an explicit
 * action added, or a path from a different window is rejected here.
 */
export function assertCanonicalSignalHistory(
  history: CanonicalSignalHistory,
  expected: SignalHistoryExpectation,
): void {
  if (history.basis !== SIGNAL_HISTORY_BASIS) {
    throw new SignalHistoryError('SIGNAL_HISTORY_BASIS_MISMATCH',
      `${history.symbol}@${history.decisionAt}: the scoring history basis is "${history.basis}", expected "${SIGNAL_HISTORY_BASIS}"`);
  }
  if (history.explicitActionsApplied !== 0) {
    throw new SignalHistoryError('SIGNAL_HISTORY_PROVENANCE_MISMATCH',
      `${history.symbol}@${history.decisionAt}: the scoring history carries ${history.explicitActionsApplied} explicit actions; the total-return series already contains them`);
  }
  if (history.symbol !== expected.symbol || history.decisionAt !== expected.decisionAt) {
    throw new SignalHistoryError('SIGNAL_HISTORY_PROVENANCE_MISMATCH',
      `the scoring history belongs to ${history.symbol}@${history.decisionAt}, not ${expected.symbol}@${expected.decisionAt}`);
  }
  if (history.source !== expected.source || history.sourceSha256 !== expected.sourceSha256) {
    throw new SignalHistoryError('SIGNAL_HISTORY_PROVENANCE_MISMATCH',
      `${history.symbol}@${history.decisionAt}: the scoring history is not bound to the sealed accepted Gate 3 signal source`);
  }
  if (history.returns.length !== expected.returns.length
    || history.returns.some((r, i) => r !== expected.returns[i])) {
    throw new SignalHistoryError('SIGNAL_HISTORY_PROVENANCE_MISMATCH',
      `${history.symbol}@${history.decisionAt}: the scoring history does not carry the accepted Gate 3 signal returns`);
  }
  if (history.dates.length !== expected.dates.length
    || history.dates.some((d, i) => d !== expected.dates[i])) {
    throw new SignalHistoryError('SIGNAL_HISTORY_WINDOW_MISMATCH',
      `${history.symbol}@${history.decisionAt}: the scoring history window does not match the accepted 251-trading-day window`);
  }
  if (history.windowDigest !== signalWindowDigest(history.symbol, history.decisionAt, history.dates, history.returns)) {
    throw new SignalHistoryError('SIGNAL_HISTORY_PROVENANCE_MISMATCH',
      `${history.symbol}@${history.decisionAt}: the window digest does not match its own series`);
  }
  // Re-derive the anchored path: any manual level edit (for example an added
  // cash dividend) is caught here.
  const levels: number[] = [1];
  for (const r of history.returns) levels.push(levels[levels.length - 1]! * Math.exp(r));
  const scale = history.anchorPrice / levels[levels.length - 1]!;
  const expectedLevels = levels.map((l) => l * scale);
  if (history.levels.length !== expectedLevels.length
    || history.levels.some((l, i) => Math.abs(l - expectedLevels[i]!) > 1e-9)) {
    throw new SignalHistoryError('SIGNAL_HISTORY_PROVENANCE_MISMATCH',
      `${history.symbol}@${history.decisionAt}: the scoring path is not the anchored total-return path of its own series`);
  }
}

/** The scoring history rows: the signal path, with no turnover (the signal series carries none). */
export function toScoreHistory(history: CanonicalSignalHistory): Array<{ date: string; close: number; amount: number | undefined }> {
  return history.dates.map((date, i) => ({ date, close: history.levels[i]!, amount: undefined }));
}
