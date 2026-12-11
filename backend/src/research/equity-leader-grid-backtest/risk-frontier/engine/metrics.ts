/**
 * ELG-E1 — the metrics, the drawdown episodes, the Kaplan-Meier survival and the Pareto
 * frontier.
 *
 * The formulas and the null branches are the ones the accepted ER0 `contract/metrics.json`
 * declares. They are implemented HERE and they are NOT redefined: the ER0 document is the
 * specification and this module is its implementation.
 *
 * The functions run only on small synthetic sequences. Their outputs are FORMULA EVIDENCE,
 * not strategy performance: a fixture NAV path is not a historical NAV path.
 */

import { compareNumbers, compareStrings } from './canonical.js';

/** The comparison tolerance of the campaign. */
export const ELG_E1_COMPARISON_TOLERANCE = 1e-10;

/** The sessions per year. */
export const ELG_E1_SESSIONS_PER_YEAR = 252;

/** The metric values of one NAV path. */
export interface ElgE1Metrics {
  readonly totalReturn: number | null;
  readonly annualizedReturn: number | null;
  readonly annualizedVolatility: number | null;
  readonly sharpe: number | null;
  readonly sortino: number | null;
  readonly maxDrawdown: number | null;
  readonly calmar: number | null;
  readonly ulcerIndex: number | null;
  readonly timeUnderwaterRatio: number | null;
  readonly maxUnderwaterSessions: number | null;
  readonly medianUnderwaterSessions: number | null;
  readonly navSessionCount: number;
}

/** The sample standard deviation of a series, with the (n - 1) denominator. */
export function sampleStd(values: readonly number[]): number | null {
  if (values.length < 2) return null;
  const mean = values.reduce((total, value) => total + value, 0) / values.length;
  const variance =
    values.reduce((total, value) => total + (value - mean) * (value - mean), 0) / (values.length - 1);
  return Math.sqrt(variance);
}

/** The mean of a series. */
export function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

/** The returns of a NAV path. */
export function returnsOf(nav: readonly number[]): number[] {
  const returns: number[] = [];
  for (let index = 1; index < nav.length; index += 1) {
    const previous = nav[index - 1]!;
    if (previous === 0) {
      returns.push(0);
      continue;
    }
    returns.push(nav[index]! / previous - 1);
  }
  return returns;
}

/** The drawdown series of a NAV path: `d_t = V_t / H_t - 1`. */
export function drawdownsOf(nav: readonly number[]): number[] {
  const drawdowns: number[] = [];
  let peak = nav[0] ?? 0;
  for (const value of nav) {
    if (value > peak) peak = value;
    drawdowns.push(peak === 0 ? 0 : value / peak - 1);
  }
  return drawdowns;
}

/** The metric values of a NAV path. */
export function computeMetrics(nav: readonly number[]): ElgE1Metrics {
  const empty: ElgE1Metrics = {
    totalReturn: null,
    annualizedReturn: null,
    annualizedVolatility: null,
    sharpe: null,
    sortino: null,
    maxDrawdown: null,
    calmar: null,
    ulcerIndex: null,
    timeUnderwaterRatio: null,
    maxUnderwaterSessions: null,
    medianUnderwaterSessions: null,
    navSessionCount: nav.length,
  };
  if (nav.length === 0) return empty;
  const first = nav[0]!;
  const last = nav[nav.length - 1]!;
  const totalReturn = first === 0 ? null : last / first - 1;
  const intervals = nav.length - 1;
  const ratio = first === 0 ? null : last / first;
  const annualizedReturn =
    intervals === 0 || ratio === null || ratio <= 0
      ? null
      : Math.pow(ratio, ELG_E1_SESSIONS_PER_YEAR / intervals) - 1;
  const returns = returnsOf(nav);
  const std = sampleStd(returns);
  const average = mean(returns);
  const annualizedVolatility = std === null ? null : std * Math.sqrt(ELG_E1_SESSIONS_PER_YEAR);
  const sharpe =
    std === null || average === null || std === 0
      ? null
      : (Math.sqrt(ELG_E1_SESSIONS_PER_YEAR) * average) / std;
  const downside = returns.filter((value) => value < 0);
  const downsideDenominator =
    downside.length === 0
      ? 0
      : Math.sqrt(
          downside.reduce((total, value) => total + value * value, 0) / returns.length,
        );
  const sortino =
    average === null || downsideDenominator === 0
      ? null
      : (Math.sqrt(ELG_E1_SESSIONS_PER_YEAR) * average) / downsideDenominator;
  const drawdowns = drawdownsOf(nav);
  const maxDrawdown = drawdowns.length === 0 ? null : Math.min(...drawdowns);
  const calmar =
    annualizedReturn === null || maxDrawdown === null || maxDrawdown === 0
      ? null
      : annualizedReturn / Math.abs(maxDrawdown);
  const ulcerIndex =
    drawdowns.length === 0
      ? null
      : Math.sqrt(
          drawdowns.reduce((total, value) => total + (100 * value) * (100 * value), 0) /
            drawdowns.length,
        );
  const underwaterCount = drawdowns.filter((value) => value < 0).length;
  const timeUnderwaterRatio = drawdowns.length === 0 ? null : underwaterCount / drawdowns.length;
  const episodes = extractEpisodes(nav);
  const durations = episodes.map((episode) => episode.canonicalSessions);
  const maxUnderwaterSessions = durations.length === 0 ? null : Math.max(...durations);
  const medianUnderwaterSessions =
    durations.length === 0
      ? null
      : (() => {
          const sorted = [...durations].sort(compareNumbers);
          const middle = Math.floor(sorted.length / 2);
          return sorted.length % 2 === 1
            ? sorted[middle]!
            : (sorted[middle - 1]! + sorted[middle]!) / 2;
        })();
  return {
    totalReturn,
    annualizedReturn,
    annualizedVolatility,
    sharpe,
    sortino,
    maxDrawdown,
    calmar,
    ulcerIndex,
    timeUnderwaterRatio,
    maxUnderwaterSessions,
    medianUnderwaterSessions,
    navSessionCount: nav.length,
  };
}

/** One drawdown episode. */
export interface ElgE1Episode {
  readonly episodeId: string;
  readonly peakSessionIndex: number;
  readonly peakValue: number;
  readonly troughSessionIndex: number;
  readonly troughValue: number;
  readonly canonicalSessions: number;
  readonly recoverySessionIndex: number | null;
  /** the NAV value at the recovery session; it is null for a right-censored episode */
  readonly recoveryValue: number | null;
  readonly censored: boolean;
}

/**
 * Extract the drawdown episodes of a NAV path.
 *
 * The episode EXCLUDES the peak session, counts the following sessions whose drawdown is
 * strictly below zero and recovers at the first session whose value is at or above the peak
 * value; the recovery session is NOT counted. The EARLIEST tied trough wins and an episode
 * that has not recovered at the end of the path is RIGHT CENSORED.
 */
export function extractEpisodes(nav: readonly number[]): ElgE1Episode[] {
  const episodes: ElgE1Episode[] = [];
  let peakIndex = -1;
  let peakValue = Number.NEGATIVE_INFINITY;
  let inEpisode = false;
  let troughIndex = -1;
  let troughValue = 0;

  for (let index = 0; index < nav.length; index += 1) {
    const value = nav[index]!;
    if (!inEpisode) {
      if (value >= peakValue) {
        peakValue = value;
        peakIndex = index;
        continue;
      }
      // The path is below the peak: the episode starts AFTER the peak session.
      inEpisode = true;
      troughIndex = index;
      troughValue = value;
      continue;
    }
    if (value >= peakValue) {
      episodes.push({
        episodeId: `episode|${peakIndex}|${peakValue}`,
        peakSessionIndex: peakIndex,
        peakValue,
        troughSessionIndex: troughIndex,
        troughValue,
        canonicalSessions: troughIndex - peakIndex,
        recoverySessionIndex: index,
        recoveryValue: value,
        censored: false,
      });
      inEpisode = false;
      peakValue = value;
      peakIndex = index;
      troughIndex = -1;
      continue;
    }
    // The EARLIEST tied trough wins: a strictly lower value replaces the trough.
    if (value < troughValue) {
      troughIndex = index;
      troughValue = value;
    }
  }
  if (inEpisode && peakIndex >= 0) {
    episodes.push({
      episodeId: `episode|${peakIndex}|${peakValue}`,
      peakSessionIndex: peakIndex,
      peakValue,
      troughSessionIndex: troughIndex,
      troughValue,
      canonicalSessions: troughIndex - peakIndex,
      recoverySessionIndex: null,
      recoveryValue: null,
      censored: true,
    });
  }
  return episodes;
}

/** The survival input of one episode. */
export interface ElgE1SurvivalInput {
  readonly episodeId: string;
  readonly timeToEventSessions: number;
  /** 1 is a recovery event, 0 is a window-end censoring */
  readonly event: 0 | 1;
  readonly censored: boolean;
  readonly recoveredOnlyEcdfEligible: boolean;
}

/** The survival inputs of a set of episodes. */
export function survivalInputsOf(episodes: readonly ElgE1Episode[]): ElgE1SurvivalInput[] {
  return episodes.map((episode) => ({
    episodeId: episode.episodeId,
    timeToEventSessions: episode.canonicalSessions,
    event: episode.censored ? 0 : 1,
    censored: episode.censored,
    recoveredOnlyEcdfEligible: !episode.censored,
  }));
}

/** One row of the Kaplan-Meier estimate. */
export interface ElgE1SurvivalRow {
  readonly timeSessions: number;
  readonly atRisk: number;
  readonly events: number;
  readonly survival: number;
}

/**
 * The Kaplan-Meier survival estimate.
 *
 * A recovery is an EVENT with the value 1 and a window-end censoring has the value 0. The
 * estimate is the product of the conditional survival factors over the distinct event
 * times.
 */
export function kaplanMeier(inputs: readonly ElgE1SurvivalInput[]): ElgE1SurvivalRow[] {
  const ordered = [...inputs].sort(
    (left, right) =>
      compareNumbers(left.timeToEventSessions, right.timeToEventSessions) ||
      compareStrings(left.episodeId, right.episodeId),
  );
  const rows: ElgE1SurvivalRow[] = [];
  let survival = 1;
  let atRisk = ordered.length;
  let index = 0;
  while (index < ordered.length) {
    const time = ordered[index]!.timeToEventSessions;
    let events = 0;
    let censored = 0;
    while (index < ordered.length && ordered[index]!.timeToEventSessions === time) {
      if (ordered[index]!.event === 1) events += 1;
      else censored += 1;
      index += 1;
    }
    if (atRisk > 0 && events > 0) {
      survival = survival * ((atRisk - events) / atRisk);
    }
    rows.push({ timeSessions: time, atRisk, events, survival });
    atRisk -= events + censored;
  }
  return rows;
}

/** The recovered-only ECDF: a diagnostic that EXCLUDES the censored episodes. */
export function recoveredOnlyEcdf(inputs: readonly ElgE1SurvivalInput[]): {
  readonly timeSessions: number;
  readonly fraction: number;
}[] {
  const recovered = inputs
    .filter((input) => input.recoveredOnlyEcdfEligible)
    .map((input) => input.timeToEventSessions)
    .sort(compareNumbers);
  const rows: { timeSessions: number; fraction: number }[] = [];
  const distinct = [...new Set(recovered)].sort(compareNumbers);
  for (const time of distinct) {
    const count = recovered.filter((value) => value <= time).length;
    rows.push({ timeSessions: time, fraction: recovered.length === 0 ? 0 : count / recovered.length });
  }
  return rows;
}

/** The passive qualification status of one dimension. */
export type ElgE1PassiveStatus = 'PASS' | 'FAIL' | 'INDETERMINATE_CENSORED';

/**
 * The passive qualification of a drawdown tolerance.
 *
 * The duration status FAILS when the observed recovered/censored episode count already
 * exceeds the limit, PASSES only when every episode recovered within the limit and is
 * INDETERMINATE_CENSORED when an open episode is at or below the limit. The threshold
 * EQUALITY passes.
 */
export function passiveQualification(input: {
  readonly maxDrawdown: number | null;
  readonly maxDrawdownLimit: number;
  readonly episodes: readonly ElgE1Episode[];
  readonly maxUnderwaterSessionsLimit: number;
}): {
  readonly mddStatus: 'PASS' | 'FAIL';
  readonly durationStatus: ElgE1PassiveStatus;
  readonly combinedStatus: ElgE1PassiveStatus;
} {
  const mddStatus: 'PASS' | 'FAIL' =
    input.maxDrawdown === null
      ? 'FAIL'
      : Math.abs(input.maxDrawdown) <= input.maxDrawdownLimit
        ? 'PASS'
        : 'FAIL';
  const durations = input.episodes.map((episode) => episode.canonicalSessions);
  const observed = durations.length;
  let durationStatus: ElgE1PassiveStatus;
  if (observed > input.maxUnderwaterSessionsLimit) {
    durationStatus = 'FAIL';
  } else if (input.episodes.some((episode) => episode.censored)) {
    durationStatus = 'INDETERMINATE_CENSORED';
  } else if (durations.every((duration) => duration <= input.maxUnderwaterSessionsLimit)) {
    durationStatus = 'PASS';
  } else {
    durationStatus = 'FAIL';
  }
  const combinedStatus: ElgE1PassiveStatus =
    mddStatus === 'FAIL' || durationStatus === 'FAIL'
      ? 'FAIL'
      : durationStatus === 'PASS'
        ? 'PASS'
        : 'INDETERMINATE_CENSORED';
  return { mddStatus, durationStatus, combinedStatus };
}

/** One row of the Pareto frontier. */
export interface ElgE1ParetoRow {
  readonly cellId: string;
  readonly annualizedReturn: number | null;
  readonly absMaxDrawdown: number | null;
  readonly maxUnderwaterSessions: number | null;
  readonly dominated: boolean;
}

/**
 * The Pareto frontier of the 5bps slice.
 *
 * A dominates B only if the annualized return is no lower, the absolute MDD is no higher
 * and the maximum observed underwater duration is no higher, within the tolerance, with at
 * least one strict improvement. A blocked or null cell stays VISIBLE and stays OUTSIDE the
 * frontier.
 */
export function paretoFrontier(
  rows: readonly {
    readonly cellId: string;
    readonly annualizedReturn: number | null;
    readonly maxDrawdown: number | null;
    readonly maxUnderwaterSessions: number | null;
    readonly status: string;
  }[],
): ElgE1ParetoRow[] {
  const usable = rows.filter(
    (row) =>
      row.status === 'COMPLETE' &&
      row.annualizedReturn !== null &&
      row.maxDrawdown !== null &&
      row.maxUnderwaterSessions !== null,
  );
  const dominates = (
    left: (typeof usable)[number],
    right: (typeof usable)[number],
  ): boolean => {
    const a = left.annualizedReturn!;
    const b = right.annualizedReturn!;
    const aDd = Math.abs(left.maxDrawdown!);
    const bDd = Math.abs(right.maxDrawdown!);
    const aDur = left.maxUnderwaterSessions!;
    const bDur = right.maxUnderwaterSessions!;
    const noWorse =
      a >= b - ELG_E1_COMPARISON_TOLERANCE &&
      aDd <= bDd + ELG_E1_COMPARISON_TOLERANCE &&
      aDur <= bDur + ELG_E1_COMPARISON_TOLERANCE;
    const strictlyBetter =
      a > b + ELG_E1_COMPARISON_TOLERANCE ||
      aDd < bDd - ELG_E1_COMPARISON_TOLERANCE ||
      aDur < bDur - ELG_E1_COMPARISON_TOLERANCE;
    return noWorse && strictlyBetter;
  };
  return rows.map((row) => {
    const usableRow = usable.find((entry) => entry.cellId === row.cellId);
    const dominated =
      usableRow === undefined
        ? false
        : usable.some((entry) => entry.cellId !== row.cellId && dominates(entry, usableRow));
    return {
      cellId: row.cellId,
      annualizedReturn: row.annualizedReturn,
      absMaxDrawdown: row.maxDrawdown === null ? null : Math.abs(row.maxDrawdown),
      maxUnderwaterSessions: row.maxUnderwaterSessions,
      dominated,
    };
  });
}

/**
 * The marginal return per one percentage point of drawdown.
 *
 * The marginal is the difference of the realized absolute MDD between two adjacent active
 * policies; it is null at a zero denominator.
 */
export function marginalPerDrawdownPoint(
  from: { readonly annualizedReturn: number | null; readonly maxDrawdown: number | null },
  to: { readonly annualizedReturn: number | null; readonly maxDrawdown: number | null },
): number | null {
  if (from.annualizedReturn === null || to.annualizedReturn === null) return null;
  if (from.maxDrawdown === null || to.maxDrawdown === null) return null;
  const denominator = Math.abs(to.maxDrawdown) - Math.abs(from.maxDrawdown);
  if (denominator === 0) return null;
  return (to.annualizedReturn - from.annualizedReturn) / denominator;
}
