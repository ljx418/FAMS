/**
 * ELG-ER0 — the metric, censoring and Pareto specification.
 *
 * Every formula of the campaign is DECLARED here, exactly as the frozen contract states it.
 * The declaration is a schema: it names the inputs, the formula, the null branches, the
 * tolerance and the output type.
 *
 * ER0 does NOT evaluate these formulas. It does not read a NAV series, it does not produce
 * a return, a drawdown, a duration or a Pareto point. The formulas are frozen here so that
 * E1 and RF1 may not choose their own.
 */

import { canonicalDigest } from './canonical.js';

/** The comparison tolerance of the campaign. */
export const ELG_ER0_COMPARISON_TOLERANCE = 1e-10 as const;

/** The number of trading sessions per year. */
export const ELG_ER0_SESSIONS_PER_YEAR = 252 as const;

/** The output type of a metric. */
export type ElgEr0MetricValueType = 'number' | 'number|null' | 'integer' | 'count';

/** One declared metric formula. */
export interface ElgEr0MetricFormula {
  readonly metricId: string;
  readonly displayName: string;
  readonly valueType: ElgEr0MetricValueType;
  readonly inputs: readonly string[];
  readonly formula: string;
  readonly nullBranches: readonly string[];
  readonly tolerance: number | null;
  readonly notes: readonly string[];
}

/** The declared metric formulas, in canonical order. */
export const ELG_ER0_METRIC_FORMULAS: readonly ElgEr0MetricFormula[] = Object.freeze([
  {
    metricId: 'totalReturn',
    displayName: 'total return',
    valueType: 'number',
    inputs: ['navSeries'],
    formula: 'V_n / V_0 - 1',
    nullBranches: [],
    tolerance: null,
    notes: ['percentages are decimal fractions'],
  },
  {
    metricId: 'annualizedReturn',
    displayName: 'annualized return',
    valueType: 'number|null',
    inputs: ['navSeries'],
    formula: '(V_n / V_0) ^ (252 / n) - 1',
    nullBranches: ['n = 0', 'the ratio V_n / V_0 is not positive'],
    tolerance: null,
    notes: ['n is the number of NAV intervals'],
  },
  {
    metricId: 'annualizedVolatility',
    displayName: 'annualized volatility',
    valueType: 'number|null',
    inputs: ['navSeries'],
    formula: 'sampleStd(r) * sqrt(252)',
    nullBranches: ['n < 2'],
    tolerance: null,
    notes: ['sampleStd uses the (n - 1) denominator', 'r_t = V_t / V_(t-1) - 1'],
  },
  {
    metricId: 'sharpe',
    displayName: 'Sharpe ratio',
    valueType: 'number|null',
    inputs: ['navSeries'],
    formula: 'sqrt(252) * mean(r) / sampleStd(r)',
    nullBranches: ['the risk-free rate is zero by definition', 'the denominator is zero', 'the denominator is insufficient (n < 2)'],
    tolerance: null,
    notes: ['the risk-free rate is zero'],
  },
  {
    metricId: 'sortino',
    displayName: 'Sortino ratio',
    valueType: 'number|null',
    inputs: ['navSeries'],
    formula: 'sqrt(252) * mean(r) / sqrt(mean(min(r, 0) ^ 2))',
    nullBranches: ['the downside denominator is zero'],
    tolerance: null,
    notes: [],
  },
  {
    metricId: 'maxDrawdown',
    displayName: 'maximum drawdown',
    valueType: 'number',
    inputs: ['navSeries'],
    formula: 'min(d_t)',
    nullBranches: [],
    tolerance: null,
    notes: ['the reporting high-water mark is H_t = max(V_0 .. V_t)', 'the drawdown is d_t = V_t / H_t - 1'],
  },
  {
    metricId: 'calmar',
    displayName: 'Calmar ratio',
    valueType: 'number|null',
    inputs: ['navSeries'],
    formula: 'annualizedReturn / abs(MDD)',
    nullBranches: ['MDD is null', 'the denominator abs(MDD) is zero'],
    tolerance: null,
    notes: [],
  },
  {
    metricId: 'ulcerIndex',
    displayName: 'Ulcer index',
    valueType: 'number',
    inputs: ['navSeries'],
    formula: 'sqrt(mean((100 * d_t) ^ 2))',
    nullBranches: [],
    tolerance: null,
    notes: ['the zero sessions are included in the mean'],
  },
  {
    metricId: 'timeUnderwaterRatio',
    displayName: 'time underwater ratio',
    valueType: 'number',
    inputs: ['navSeries'],
    formula: 'count(d_t < 0) / navSessionCount',
    nullBranches: [],
    tolerance: null,
    notes: ['navSessionCount is the number of NAV sessions'],
  },
  {
    metricId: 'maxUnderwaterSessions',
    displayName: 'maximum observed underwater duration',
    valueType: 'integer',
    inputs: ['drawdownEpisodes'],
    formula: 'max(episode.canonicalSessions)',
    nullBranches: [],
    tolerance: null,
    notes: ['an open episode contributes its observed sessions'],
  },
  {
    metricId: 'medianUnderwaterSessions',
    displayName: 'median observed underwater duration',
    valueType: 'number|null',
    inputs: ['drawdownEpisodes'],
    formula: 'median(episode.canonicalSessions)',
    nullBranches: ['there is no episode'],
    tolerance: null,
    notes: [],
  },
]);

/** The drawdown episode boundary rules. */
export const ELG_ER0_EPISODE_RULES = Object.freeze({
  excludesPeakSession: true,
  countsFollowingUnderwaterSessions: 'the episode counts the sessions after the peak whose drawdown is strictly below zero',
  recoveryRule: 'the episode recovers at the first session whose V_t >= peakValue; the recovery session is NOT counted',
  tiedTroughRule: 'the earliest tied trough wins',
  openEpisodeRule: 'an episode that has not recovered at the window end is right-censored',
  episodeIdRule: 'the episode id is stable and derived from the peak session and the peak value',
});

/** The recovery survival specification. */
export const ELG_ER0_SURVIVAL_SPEC = Object.freeze({
  method: 'Kaplan-Meier',
  recoveryEventValue: 1,
  windowEndCensorValue: 0,
  timeUnit: 'canonical_trading_session',
  recoveredOnlyEcdf: {
    diagnosticOnly: true,
    explicitlyExcludesCensoredEpisodes: true,
  },
});

/** The passive qualification rules. */
export const ELG_ER0_PASSIVE_RULES = Object.freeze({
  appliesToCostSliceId: '5bp',
  mddStatus: {
    passWhen: 'abs(maxDrawdown) <= maxDrawdownLimit',
    failWhen: 'abs(maxDrawdown) > maxDrawdownLimit',
  },
  durationStatus: {
    failWhen:
      'the observed recovered/censored episode count already exceeds the limit',
    passWhen: 'every episode recovered within the limit',
    indeterminateWhen:
      'an open episode is at or below the limit',
    statusValues: ['PASS', 'FAIL', 'INDETERMINATE_CENSORED'],
  },
  combinedStatus: {
    failsWhen: 'the MDD status or the duration status fails',
    passesWhen: 'the MDD status and the duration status both pass',
    otherwise: 'INDETERMINATE_CENSORED',
  },
  thresholdEqualityPasses: true,
  economicEffect: 'none: a passive threshold may change only eligible/ineligible and never NAV, orders, fills, returns, drawdown or duration',
});

/** The Pareto rule. */
export const ELG_ER0_PARETO_RULE = Object.freeze({
  appliesToCostSliceId: '5bp',
  dimensions: ['annualizedReturn', 'absMaxDrawdown', 'maxObservedUnderwaterSessions'],
  dominance:
    'A dominates B only if the annualized return is no lower, the absolute MDD is no higher and the maximum observed underwater duration is no higher, within the comparison tolerance, with at least one strict improvement',
  tolerance: ELG_ER0_COMPARISON_TOLERANCE,
  blockedOrNullCells: 'remain visible but stay outside the Pareto set',
  automaticWinnerSelection: 'forbidden: no automatic winner is published',
});

/** The marginal frontier rules. */
export const ELG_ER0_MARGINAL_RULES = Object.freeze({
  perDrawdownStep: {
    formula: '(annualizedReturn(A) - annualizedReturn(B)) / (absMDD(A) - absMDD(B)) * 1pp',
    denominatorUnit: 'one percentage point of realized absolute MDD',
    nullWhen: 'the denominator is zero',
    compares: 'adjacent active policies',
    passiveThresholdsHaveNoEconomicEffect: true,
  },
  perDurationStep: {
    formula: 'annualizedReturn(N_next) - annualizedReturn(N_current)',
    unit: '30 additional underwater sessions',
    compares: ['30', '60', '90'],
    offHasNoNumericMarginal: true,
  },
  rawReturnDifferenceByDepthStep: 'the raw annual-return difference by depth step is reported as well',
});

/** The metric specification manifest. */
export interface ElgEr0MetricSpec {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly sessionsPerYear: number;
  readonly comparisonTolerance: number;
  readonly integerCountsExact: true;
  readonly metricFormulas: readonly ElgEr0MetricFormula[];
  readonly episodeRules: Readonly<Record<string, unknown>>;
  readonly survivalSpec: Readonly<Record<string, unknown>>;
  readonly passiveRules: Readonly<Record<string, unknown>>;
  readonly paretoRule: Readonly<Record<string, unknown>>;
  readonly marginalRules: Readonly<Record<string, unknown>>;
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly declaration: string;
}

/** Build the metric specification manifest. */
export function buildMetricSpec(input: {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly permissions: Readonly<Record<string, boolean>>;
}): ElgEr0MetricSpec {
  return {
    schemaVersion: input.schemaVersion,
    strategyId: input.strategyId,
    campaignId: input.campaignId,
    stageId: input.stageId,
    attempt: input.attempt,
    sessionsPerYear: ELG_ER0_SESSIONS_PER_YEAR,
    comparisonTolerance: ELG_ER0_COMPARISON_TOLERANCE,
    integerCountsExact: true,
    metricFormulas: ELG_ER0_METRIC_FORMULAS,
    episodeRules: ELG_ER0_EPISODE_RULES,
    survivalSpec: ELG_ER0_SURVIVAL_SPEC,
    passiveRules: ELG_ER0_PASSIVE_RULES,
    paretoRule: ELG_ER0_PARETO_RULE,
    marginalRules: ELG_ER0_MARGINAL_RULES,
    permissions: input.permissions,
    declaration:
      'ER0 freezes every metric, censoring, passive, Pareto and marginal formula. It evaluates none of them and produces no economic result.',
  };
}

/** The digest of the metric specification manifest. */
export function metricSpecDigest(manifest: ElgEr0MetricSpec): string {
  return canonicalDigest(manifest);
}
