/**
 * DLV3-204 — the deterministic ranking.
 *
 * The order is FIXED: score descending, then symbol ascending. No database
 * order, no locale order, no object insertion order and no run time may be a
 * tie-breaker, so the same inputs always produce the same ranking.
 *
 * The comparison uses the FULL precision score; the published score is rounded
 * to six decimals. Two names whose published scores are equal but whose full
 * precision scores differ are therefore ordered by their full precision score,
 * which is still deterministic.
 */

export interface RankableCandidate {
  symbol: string;
  /** the full precision score; never rounded before comparison */
  score: number;
}

/** The published score precision. */
export const SCORE_PRECISION = 6;

export function publishedScore(score: number): number {
  const factor = 10 ** SCORE_PRECISION;
  return Math.round(score * factor) / factor;
}

/** Sort by score descending, then symbol ascending. The input is not mutated. */
export function rankCandidates<T extends RankableCandidate>(candidates: readonly T[]): T[] {
  return [...candidates].sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    return a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0;
  });
}
