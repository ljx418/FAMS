/**
 * G4-R1-06 — the SINGLE PIT-visible industry accessor.
 *
 * An industry interval is visible at a decision instant only when BOTH
 * conditions hold:
 *
 *   * the interval is EFFECTIVE at the decision instant
 *     (`effectiveFrom <= decisionAt < effectiveTo`), and
 *   * the interval was PUBLISHED no later than the decision instant
 *     (`availableAt <= decisionAt`).
 *
 * The evaluator (E08), the score input and the industry cap all consume THIS
 * result, so the peer set, the score and the allocation can never disagree
 * about which industry a name belonged to. A CURRENT label is never an
 * interval: it is recorded as a rejection fixture and fails closed.
 */

export interface PITIndustryInterval {
  symbol: string;
  industryCode: string;
  industryName?: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  availableAt: string;
}

export interface PITIndustryDecision {
  symbol: string;
  industryCode: string;
  industryName: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  availableAt: string;
  /** the number of visible intervals; a decision is only made when it is 1 */
  visibleIntervalCount: number;
  /** the intervals that were visible, for the lineage */
  visibleIntervals: PITIndustryInterval[];
}

export class IndustryVisibilityError extends Error {
  readonly code: 'FUTURE_INDUSTRY_INTERVAL_REJECTED' | 'INDUSTRY_INTERVAL_AMBIGUOUS';
  constructor(code: 'FUTURE_INDUSTRY_INTERVAL_REJECTED' | 'INDUSTRY_INTERVAL_AMBIGUOUS', message: string) {
    super(message);
    this.name = 'IndustryVisibilityError';
    this.code = code;
  }
}

/** Every interval of a symbol that is visible at the decision instant. */
export function pitVisibleIndustryIntervals(
  intervals: readonly PITIndustryInterval[],
  symbol: string,
  decisionAt: string,
): PITIndustryInterval[] {
  return intervals.filter((iv) => (
    iv.symbol === symbol
    && iv.effectiveFrom <= decisionAt
    && (iv.effectiveTo === null || decisionAt < iv.effectiveTo)
    && iv.availableAt <= decisionAt
  ));
}

/**
 * The one industry of a symbol at a decision instant.
 *
 * `null` means there is no decidable industry (no visible interval, or more
 * than one). The caller fails closed; an unknown industry may never be used to
 * bypass the industry cap.
 */
export function resolvePITIndustry(
  intervals: readonly PITIndustryInterval[],
  symbol: string,
  decisionAt: string,
): PITIndustryDecision | null {
  const visible = pitVisibleIndustryIntervals(intervals, symbol, decisionAt);
  if (visible.length !== 1) return null;
  const iv = visible[0]!;
  return {
    symbol,
    industryCode: iv.industryCode,
    industryName: iv.industryName ?? null,
    effectiveFrom: iv.effectiveFrom,
    effectiveTo: iv.effectiveTo,
    availableAt: iv.availableAt,
    visibleIntervalCount: visible.length,
    visibleIntervals: visible,
  };
}

/**
 * The guard used by the production entry points: a future-published interval
 * may not be used, and an ambiguous interval set may not be resolved.
 */
export function assertPITIndustryDecision(
  decision: PITIndustryDecision | null,
  symbol: string,
  decisionAt: string,
  allIntervals: readonly PITIndustryInterval[] = [],
): PITIndustryDecision {
  if (decision) return decision;
  const symbolIntervals = allIntervals.filter((iv) => iv.symbol === symbol);
  const futureOnly = symbolIntervals.filter((iv) => (
    iv.effectiveFrom <= decisionAt
    && (iv.effectiveTo === null || decisionAt < iv.effectiveTo)
    && iv.availableAt > decisionAt
  ));
  if (futureOnly.length > 0) {
    throw new IndustryVisibilityError(
      'FUTURE_INDUSTRY_INTERVAL_REJECTED',
      `FUTURE_INDUSTRY_INTERVAL_REJECTED: ${symbol} has ${futureOnly.length} industry interval(s) effective at ${decisionAt} but published later; a current label may not backfill history`,
    );
  }
  throw new IndustryVisibilityError(
    'INDUSTRY_INTERVAL_AMBIGUOUS',
    `INDUSTRY_INTERVAL_AMBIGUOUS: ${symbol} has no single visible industry interval at ${decisionAt}`,
  );
}
