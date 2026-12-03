/**
 * ELG-PHASE41 — the independent formulas of the verifier.
 *
 * This module belongs to the VERIFIER closure. It implements its OWN arithmetic and its OWN
 * selection. It never imports the producer economics, the producer decision layer, the
 * producer session layer or the accepted ARC-1 signal engine, and it never reads a
 * producer-supplied expected value.
 *
 * The implementations are deliberately written with a different shape from the accepted
 * engine: the rounding uses exact integer arithmetic, the moving average accumulates with a
 * running sum, the sample standard deviation uses the two-pass form and the ATR uses the
 * Wilder true range. Two independent implementations that agree are evidence; one
 * implementation that checks itself is not.
 */

import type { Phase41DateRule } from '../date-rules.js';

/** The exact half-up rounding of a rational, computed with integers. */
export function v41RoundHalfUp(numerator: number, denominator: number): number {
  if (denominator === 0) throw new Error('a rational denominator may not be zero');
  const negative = numerator < 0;
  const n = BigInt(negative ? -numerator : numerator);
  const d = BigInt(denominator);
  const magnitude = (2n * n + d) / (2n * d);
  return negative ? -Number(magnitude) : Number(magnitude);
}

/** The mean of a list of numbers, or null when the list is empty. */
export function v41Mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

/** The sample standard deviation of a list of numbers. */
export function v41SampleStd(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const mean = v41Mean(values) as number;
  let accumulator = 0;
  for (const value of values) accumulator += (value - mean) * (value - mean);
  return Math.sqrt(accumulator / (values.length - 1));
}

/** The mean of the window that ends at `end` and covers `length` values. */
export function v41MovingAverage(
  values: readonly (number | null)[],
  end: number,
  length: number,
): number | null {
  if (end - length < 0) return null;
  let sum = 0;
  for (let index = end - length; index < end; index += 1) {
    const value = values[index] ?? null;
    if (value === null || !Number.isFinite(value)) return null;
    sum += value;
  }
  return sum / length;
}

/** The return of `length` sessions that ends at `index`. */
export function v41Return(
  values: readonly (number | null)[],
  index: number,
  length: number,
): number | null {
  const prior = index - length;
  if (prior < 0) return null;
  const a = values[prior] ?? null;
  const b = values[index] ?? null;
  if (a === null || b === null || !Number.isFinite(a) || !Number.isFinite(b) || a === 0) {
    return null;
  }
  return b / a - 1;
}

/**
 * The average true range of the last `period` sessions.
 *
 * The true range of a session is the maximum of the intraday range and the two gaps to the
 * PREVIOUS close. The ATR of the frozen model is the arithmetic mean of the last `period`
 * true ranges, so it needs the close of the session before its window.
 */
export function v41Atr20(input: {
  readonly high: readonly (number | null)[];
  readonly low: readonly (number | null)[];
  readonly close: readonly (number | null)[];
  readonly index: number;
  readonly period?: number;
}): number | null {
  const period = input.period ?? 20;
  const trueRanges: number[] = [];
  for (let index = input.index - period + 1; index <= input.index; index += 1) {
    const high = input.high[index] ?? null;
    const low = input.low[index] ?? null;
    const previousClose = input.close[index - 1] ?? null;
    if (high === null || low === null || previousClose === null) return null;
    if (!Number.isFinite(high) || !Number.isFinite(low) || !Number.isFinite(previousClose)) {
      return null;
    }
    const intraday = high - low;
    const gapUp = Math.abs(high - previousClose);
    const gapDown = Math.abs(low - previousClose);
    trueRanges.push(Math.max(intraday, gapUp, gapDown));
  }
  if (trueRanges.length !== period) return null;
  return v41Mean(trueRanges);
}

/** The legal buy quantity of the verifier. It is computed with the integer remainder. */
export function v41FloorBuyQty(targetQty: number, rule: Phase41DateRule): number {
  if (!Number.isSafeInteger(targetQty) || targetQty <= 0) return 0;
  if (targetQty < rule.minBuyQty) return 0;
  const excess = targetQty - rule.minBuyQty;
  const steps = Math.floor(excess / rule.buyQtyStep);
  return rule.minBuyQty + steps * rule.buyQtyStep;
}

/** The legal sell quantity of the verifier. */
export function v41FloorSellQty(targetQty: number, rule: Phase41DateRule): number {
  if (!Number.isSafeInteger(targetQty) || targetQty <= 0) return 0;
  if (targetQty < rule.minSellQty) return 0;
  if (rule.oddLotSellPolicy === 'SELL_ODD_LOT_IN_FULL') {
    const remainder = targetQty % rule.sellQtyStep;
    return remainder === 0 ? targetQty : targetQty;
  }
  const steps = Math.floor(targetQty / rule.sellQtyStep);
  return steps * rule.sellQtyStep;
}

/** Is this buy quantity legal under the rule? */
export function v41IsBuyQtyLegal(qty: number, rule: Phase41DateRule): boolean {
  if (!Number.isSafeInteger(qty) || qty <= 0) return false;
  if (qty < rule.minBuyQty) return false;
  return (qty - rule.minBuyQty) % rule.buyQtyStep === 0;
}

/** Is this sell quantity legal under the rule? */
export function v41IsSellQtyLegal(qty: number, rule: Phase41DateRule): boolean {
  if (!Number.isSafeInteger(qty) || qty <= 0) return false;
  if (qty < rule.minSellQty) return false;
  if (rule.oddLotSellPolicy === 'SELL_ODD_LOT_IN_FULL') return true;
  return qty % rule.sellQtyStep === 0;
}

/** The one-way all-in cost of a notional, in fen. */
export function v41CostFen(notionalFen: number, costBps: number): number {
  return v41RoundHalfUp(notionalFen * costBps, 10_000);
}

/** One row of the independent group chain. */
export interface V41GroupPoint {
  readonly groupId: string;
  readonly sessionIndex: number;
  readonly participants: readonly string[];
  readonly meanReturn: number | null;
  readonly value: number | null;
}

/**
 * The independent re-derivation of the dynamic industry chain.
 *
 * The implementation walks the sessions from the warm-up session and chains the mean
 * member return forward. It recomputes the participants from the parent membership and the
 * PUBLISHED classification of the previous session.
 */
export function v41BuildGroupChain(input: {
  readonly sessions: readonly string[];
  readonly parentMembersBySession: ReadonlyMap<string, readonly string[]>;
  readonly groupIdBySession: ReadonlyMap<string, ReadonlyMap<string, string | null>>;
  readonly closeBySession: ReadonlyMap<string, ReadonlyMap<string, number | null>>;
  readonly groupIds: readonly string[];
}): Map<string, V41GroupPoint[]> {
  const result = new Map<string, V41GroupPoint[]>();
  for (const groupId of input.groupIds) {
    const points: V41GroupPoint[] = [];
    let carried: number | null = 100;
    for (let index = 0; index < input.sessions.length; index += 1) {
      const session = input.sessions[index]!;
      if (index === 0) {
        points.push({ groupId, sessionIndex: 0, participants: [], meanReturn: null, value: 100 });
        continue;
      }
      const previousSession = input.sessions[index - 1]!;
      const members = input.parentMembersBySession.get(previousSession) ?? [];
      const assignments = input.groupIdBySession.get(previousSession) ?? new Map<string, string | null>();
      const previousCloses = input.closeBySession.get(previousSession) ?? new Map<string, number | null>();
      const currentCloses = input.closeBySession.get(session) ?? new Map<string, number | null>();
      const participants: string[] = [];
      const returns: number[] = [];
      const missingFact: string[] = [];
      for (const member of members) {
        if ((assignments.get(member) ?? null) !== groupId) continue;
        const previousClose = previousCloses.get(member) ?? null;
        const currentClose = currentCloses.get(member) ?? null;
        if (
          previousClose === null ||
          currentClose === null ||
          !Number.isFinite(previousClose) ||
          !Number.isFinite(currentClose) ||
          previousClose === 0
        ) {
          // A published member with a missing close BLOCKS the group. It is never dropped
          // silently and it never contributes a zero return.
          missingFact.push(member);
          continue;
        }
        participants.push(member);
        returns.push(currentClose / previousClose - 1);
      }
      if (missingFact.length > 0 || participants.length === 0 || carried === null) {
        points.push({ groupId, sessionIndex: index, participants, meanReturn: null, value: null });
        carried = null;
        continue;
      }
      const meanReturn = v41Mean(returns) as number;
      carried = carried * (1 + meanReturn);
      points.push({
        groupId,
        sessionIndex: index,
        participants: [...participants].sort(),
        meanReturn,
        value: carried,
      });
    }
    result.set(groupId, points);
  }
  return result;
}

/** The independent technical row of one symbol. */
export interface V41TechnicalRow {
  readonly symbol: string;
  readonly priorClose: number;
  readonly ma20: number;
  readonly ma60: number;
  readonly ma20Lag5: number;
  readonly r20: number;
  readonly r60: number;
  readonly r120: number;
  readonly volumeRatio: number;
  readonly volatility: number;
  /** the score WITHOUT the overheat adjustment */
  readonly baseScore: number;
  /** the score WITH the overheat adjustment */
  readonly score: number;
  readonly eligible: boolean;
}

/** The independent parameters of the ARC-1 configuration. */
export interface V41Arc1Parameters {
  readonly topGroups: number;
  readonly stocksPerGroup: number;
  readonly exposure: Readonly<Record<string, number>>;
  readonly stockOverheatPenalty: number;
}

/**
 * The independent re-derivation of the technical row of one symbol.
 *
 * The scoring, the eligibility conditions and the volume ratio are re-implemented, so a
 * drift of the producer's arithmetic is visible.
 */
export function v41TechnicalRow(input: {
  readonly symbol: string;
  readonly qfqClose: readonly (number | null)[];
  readonly volume: readonly (number | null)[];
  readonly decisionIndex: number;
  readonly benchmark: {
    readonly r20: number;
    readonly r60: number;
    readonly r120: number;
  };
  readonly overheatPenalty: number;
}): V41TechnicalRow | null {
  const { decisionIndex } = input;
  const executionIndex = decisionIndex + 1;
  const closes = input.qfqClose;
  const volumes = input.volume;
  const priorClose = closes[decisionIndex] ?? null;
  const ma20 = v41MovingAverage(closes, executionIndex, 20);
  const ma60 = v41MovingAverage(closes, executionIndex, 60);
  const ma20Lag5 = v41MovingAverage(closes, executionIndex - 5, 20);
  const r20 = v41Return(closes, decisionIndex, 20);
  const r60 = v41Return(closes, decisionIndex, 60);
  const r120 = v41Return(closes, decisionIndex, 120);
  const vol20 = v41MovingAverage(volumes, executionIndex, 20);
  const vol60 = v41MovingAverage(volumes, executionIndex, 60);
  const close40: number[] = [];
  for (let index = executionIndex - 40; index < executionIndex; index += 1) {
    const value = closes[index] ?? null;
    if (value === null || !Number.isFinite(value)) return null;
    close40.push(value);
  }
  if (priorClose === null || ma20 === null || ma60 === null || ma20Lag5 === null) return null;
  if (r20 === null || r60 === null || r120 === null || vol20 === null || vol60 === null) return null;
  if (close40.length !== 40) return null;
  const dailyReturns: number[] = [];
  for (let index = 1; index < close40.length; index += 1) {
    dailyReturns.push(close40[index]! / close40[index - 1]! - 1);
  }
  const volatility = v41SampleStd(dailyReturns);
  const volumeRatio = vol60 === 0 ? 1 : vol20 / vol60;
  const baseScore =
    (r20 - input.benchmark.r20) * 0.2 +
    (r60 - input.benchmark.r60) * 0.5 +
    (r120 - input.benchmark.r120) * 0.3 +
    Math.min(0.01, Math.max(-0.006, (volumeRatio - 1) * 0.006)) -
    volatility * 0.1;
  const overheatAdjustment = -(input.overheatPenalty * Math.max(0, priorClose / ma20 - 1));
  return {
    symbol: input.symbol,
    priorClose,
    ma20,
    ma60,
    ma20Lag5,
    r20,
    r60,
    r120,
    volumeRatio,
    volatility,
    baseScore,
    score: baseScore + overheatAdjustment,
    eligible: priorClose > ma60 && ma20 >= ma20Lag5 && r60 > 0.05 && r120 > -0.05,
  };
}
