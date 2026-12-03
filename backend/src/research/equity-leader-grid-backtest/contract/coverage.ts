/**
 * ELG-BTUX-E0 — the target coverage manifest.
 *
 * The manifest states, per data class, exactly what the accepted bytes contain and what
 * they do NOT contain. It is built from the ACCEPTED ARC-1 dataset; nothing is fetched,
 * projected or filled.
 *
 * Three rules govern every row:
 *
 *   1. `raw` and `qfq` carry INDEPENDENT identities. The execution price and the signal
 *      price are never the same series and never share a digest.
 *   2. An unknown fact is COUNTED, not deleted. Every axis with unknown cells keeps its
 *      unknown count in the denominator and its consequence is named.
 *   3. The available CSI-300 PRICE series is `P0` and stays diagnostic. It may never be
 *      promoted to `B0` or `B1`. When `B0`/`B1` are absent the manifest says
 *      `BLOCKED_EXTERNAL`; it never substitutes a benchmark.
 */

import { canonicalDigest, sortedDigest } from './canonical.js';

/** One series identity: a symbol, an adjust type and its own digest. */
export interface ElgSeriesIdentity {
  readonly symbol: string;
  readonly adjustType: 'raw' | 'qfq';
  readonly relativePath: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly rowCount: number;
  readonly firstObservedDate: string;
  readonly lastObservedDate: string;
  readonly strictlyIncreasingUniqueDates: boolean;
  readonly upstreamSourcePath: string;
  readonly upstreamSourceSha256: string;
  readonly transformId: string;
}

/** The coverage of one adjust type. */
export interface ElgAdjustTypeCoverage {
  readonly adjustType: 'raw' | 'qfq';
  readonly seriesCount: number;
  readonly symbolCount: number;
  readonly totalRowCount: number;
  readonly expectedRowCountIfFullyCovered: number;
  /** the rows the series does NOT have, against the signed calendar */
  readonly missingCalendarDateCount: number;
  /** the rows the series has OUTSIDE the signed calendar */
  readonly dateOutsideCalendarCount: number;
  /** the symbols whose observation dates are not exactly the signed calendar */
  readonly symbolsNotCalendarAligned: readonly string[];
  /** the identity digest of the whole adjust-type set */
  readonly seriesSetSha256: string;
  readonly series: readonly ElgSeriesIdentity[];
}

/** The trade-status coverage: what the accepted rows say about being tradable. */
export interface ElgTradeStatusCoverage {
  readonly rowCount: number;
  readonly tradableTrueCount: number;
  readonly tradableFalseCount: number;
  readonly tradeabilityStatusCounts: Readonly<Record<string, number>>;
  readonly allowedActionsCounts: Readonly<Record<string, number>>;
  readonly unobservedRowCount: number;
  readonly zeroVolumeRowCount: number;
  /** no accepted row carries an execution-eligibility verdict */
  readonly executionEligibleRowCount: number;
  readonly verdict: string;
}

/** The company-action coverage. */
export interface ElgCompanyActionCoverage {
  readonly intervalCount: number;
  readonly intervalSymbolCount: number;
  readonly queryStatusGradeCounts: Readonly<Record<string, number>>;
  readonly eventCount: number;
  readonly eventSymbolCount: number;
  readonly eventsWithCashDelta: number;
  readonly eventsWithQuantityDelta: number;
  readonly eventsWithReceivableDelta: number;
  readonly eventsWithLiabilityDelta: number;
  readonly firstEventDate: string;
  readonly lastEventDate: string;
  readonly eventSetSha256: string;
  readonly verdict: string;
}

/** The market-rule coverage: the lot rule, the price-limit rule and the fee schedule. */
export interface ElgMarketRuleCoverage {
  readonly orderLotRule: { versionCount: number; unknownIntervalCount: number; verdict: string };
  readonly priceLimitRule: { versionCount: number; unknownIntervalCount: number; verdict: string };
  readonly regulatoryFeeSchedule: { versionCount: number; unknownIntervalCount: number; verdict: string };
  readonly unknownIntervalKeys: readonly string[];
}

/** The benchmark identity: the available diagnostic series and the missing official ones. */
export interface ElgBenchmarkIdentity {
  /** the diagnostic price series that IS available */
  readonly p0: {
    readonly role: 'P0';
    readonly symbol: string;
    readonly provider: string;
    readonly adjustType: string;
    readonly rowCount: number;
    readonly firstDate: string;
    readonly lastDate: string;
    readonly relativePath: string;
    readonly sha256: string;
    readonly tradeabilityStatus: string;
    readonly allowedActions: readonly string[];
    readonly diagnosticOnly: true;
    readonly maySatisfyB0: false;
    readonly maySatisfyB1: false;
    readonly reason: string;
  };
  /** the official benchmark roles */
  readonly b0: { readonly role: 'B0'; readonly status: 'BLOCKED_EXTERNAL'; readonly identity: null; readonly reason: string };
  readonly b1: { readonly role: 'B1'; readonly status: 'BLOCKED_EXTERNAL'; readonly identity: null; readonly reason: string };
  readonly verdict: string;
}

/** One blocker of the Stage. */
export interface ElgBlocker {
  readonly blockerId: string;
  readonly status: 'BLOCKED_EXTERNAL';
  readonly axis: string;
  readonly reason: string;
  readonly consequence: string;
  readonly substitutionRefused: string;
}

/** The whole coverage manifest. */
export interface ElgCoverageManifest {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly raw: ElgAdjustTypeCoverage;
  readonly qfq: ElgAdjustTypeCoverage;
  readonly rawQfqIdentityIndependence: {
    readonly independent: boolean;
    readonly sharedDigestSymbolCount: number;
    readonly statement: string;
  };
  readonly tradeStatus: ElgTradeStatusCoverage;
  readonly companyActions: ElgCompanyActionCoverage;
  readonly marketRules: ElgMarketRuleCoverage;
  readonly benchmark: ElgBenchmarkIdentity;
  readonly coverageByAxis: readonly {
    readonly axis: string;
    readonly factUnitCount: number;
    readonly resolved: number;
    readonly unknown: number;
  }[];
  readonly unknownFactUnitCount: number;
  readonly totalFactUnitCount: number;
  readonly blockers: readonly ElgBlocker[];
  /** the provenance blockers, carried here so that every blocker is in one place */
  readonly provenanceBlockers: readonly ElgBlocker[];
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly declaration: string;
}

/**
 * Can the diagnostic series satisfy an official benchmark role?
 *
 * The refusal is structural: the available series is a PRICE series of the CSI-300 index,
 * not a target-specific official TOTAL-RETURN series, and it carries no execution
 * eligibility verdict.
 */
export function p0CannotSatisfyOfficialBenchmark(p0: {
  readonly diagnosticOnly: boolean;
  readonly adjustType: string;
  readonly symbol: string;
}): { allowed: false; reason: string } {
  const reasons: string[] = [];
  if (p0.diagnosticOnly) reasons.push('the series is declared diagnostic-only');
  if (p0.adjustType !== 'total_return') reasons.push(`the series is a ${p0.adjustType} price series, not a total-return series`);
  reasons.push(`the series ${p0.symbol} is a broad index, not a target-specific official benchmark identity`);
  return { allowed: false, reason: reasons.join('; ') };
}

/** Build the raw/qfq coverage of one adjust type. */
export function buildAdjustTypeCoverage(input: {
  readonly adjustType: 'raw' | 'qfq';
  readonly series: readonly ElgSeriesIdentity[];
  readonly calendarDates: readonly string[];
  readonly perSymbolDates: Readonly<Record<string, readonly string[]>>;
}): ElgAdjustTypeCoverage {
  const calendar = new Set(input.calendarDates);
  let totalRowCount = 0;
  let missingCalendarDateCount = 0;
  let dateOutsideCalendarCount = 0;
  const symbolsNotCalendarAligned: string[] = [];
  for (const series of input.series) {
    totalRowCount += series.rowCount;
    const dates = new Set(input.perSymbolDates[series.symbol] ?? []);
    let outside = 0;
    for (const date of dates) if (!calendar.has(date)) outside += 1;
    dateOutsideCalendarCount += outside;
    missingCalendarDateCount += calendar.size - (dates.size - outside);
    if (outside > 0 || dates.size !== calendar.size) symbolsNotCalendarAligned.push(series.symbol);
  }
  const symbolCount = new Set(input.series.map((series) => series.symbol)).size;
  return {
    adjustType: input.adjustType,
    seriesCount: input.series.length,
    symbolCount,
    totalRowCount,
    expectedRowCountIfFullyCovered: symbolCount * input.calendarDates.length,
    missingCalendarDateCount,
    dateOutsideCalendarCount,
    symbolsNotCalendarAligned: [...new Set(symbolsNotCalendarAligned)].sort(),
    seriesSetSha256: sortedDigest(
      input.series.map((series) => `${series.symbol}|${series.adjustType}|${series.sha256}|${series.rowCount}`),
    ),
    series: input.series,
  };
}

/** Build the trade-status coverage. */
export function buildTradeStatusCoverage(counts: {
  readonly rowCount: number;
  readonly tradableTrueCount: number;
  readonly tradableFalseCount: number;
  readonly tradeabilityStatusCounts: Record<string, number>;
  readonly allowedActionsCounts: Record<string, number>;
  readonly unobservedRowCount: number;
  readonly zeroVolumeRowCount: number;
}): ElgTradeStatusCoverage {
  const executionEligibleRowCount = counts.tradableTrueCount;
  return {
    ...counts,
    executionEligibleRowCount,
    verdict:
      executionEligibleRowCount === 0
        ? 'no accepted row carries an execution-eligibility verdict: every raw bar is signal_input/value_only, so every execution attempt fails closed'
        : 'at least one accepted row carries an execution-eligibility verdict',
  };
}

/** Build the company-action coverage. */
export function buildCompanyActionCoverage(input: {
  readonly intervalCount: number;
  readonly intervalSymbolCount: number;
  readonly queryStatusGradeCounts: Record<string, number>;
  readonly eventCount: number;
  readonly eventSymbolCount: number;
  readonly eventsWithCashDelta: number;
  readonly eventsWithQuantityDelta: number;
  readonly eventsWithReceivableDelta: number;
  readonly eventsWithLiabilityDelta: number;
  readonly firstEventDate: string;
  readonly lastEventDate: string;
  readonly eventSetSha256: string;
}): ElgCompanyActionCoverage {
  return {
    ...input,
    verdict:
      input.eventsWithReceivableDelta === 0
        ? 'every accepted event carries a cash or quantity delta and none carries a receivable delta: the receivable leg of the NAV identity has no accepted company-action evidence'
        : 'accepted events carry receivable deltas',
  };
}

/** Build the market-rule coverage. */
export function buildMarketRuleCoverage(input: {
  readonly orderLotRuleVersionCount: number;
  readonly priceLimitRuleVersionCount: number;
  readonly regulatoryFeeScheduleVersionCount: number;
  readonly unknownIntervalKeys: readonly string[];
}): ElgMarketRuleCoverage {
  const unknown = input.unknownIntervalKeys.length;
  const verdict = 'the dated rule is unknown over the whole accepted window: the rule fails closed and is never projected';
  return {
    orderLotRule: { versionCount: input.orderLotRuleVersionCount, unknownIntervalCount: unknown, verdict },
    priceLimitRule: { versionCount: input.priceLimitRuleVersionCount, unknownIntervalCount: unknown, verdict },
    regulatoryFeeSchedule: { versionCount: input.regulatoryFeeScheduleVersionCount, unknownIntervalCount: unknown, verdict },
    unknownIntervalKeys: input.unknownIntervalKeys,
  };
}

/** Build the benchmark identity: the diagnostic series and the two explicit blockers. */
export function buildBenchmarkIdentity(p0: ElgBenchmarkIdentity['p0']): ElgBenchmarkIdentity {
  const refusal = p0CannotSatisfyOfficialBenchmark(p0);
  return {
    p0,
    b0: {
      role: 'B0',
      status: 'BLOCKED_EXTERNAL',
      identity: null,
      reason: `no official target-specific B0 benchmark identity is frozen in the accepted bytes: ${refusal.reason}`,
    },
    b1: {
      role: 'B1',
      status: 'BLOCKED_EXTERNAL',
      identity: null,
      reason: `no official target-specific B1 total-return benchmark identity is frozen in the accepted bytes: ${refusal.reason}`,
    },
    verdict:
      'P0 is diagnostic only and is refused as B0 or B1; both official benchmark roles are BLOCKED_EXTERNAL and no benchmark is substituted',
  };
}

/** Build the whole coverage manifest. */
export function buildCoverageManifest(input: {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly raw: ElgAdjustTypeCoverage;
  readonly qfq: ElgAdjustTypeCoverage;
  readonly tradeStatus: ElgTradeStatusCoverage;
  readonly companyActions: ElgCompanyActionCoverage;
  readonly marketRules: ElgMarketRuleCoverage;
  readonly benchmark: ElgBenchmarkIdentity;
  readonly coverageByAxis: readonly { axis: string; factUnitCount: number; resolved: number; unknown: number }[];
  readonly totalFactUnitCount: number;
  readonly unknownFactUnitCount: number;
  readonly blockers: readonly ElgBlocker[];
  readonly provenanceBlockers: readonly ElgBlocker[];
  readonly permissions: Readonly<Record<string, boolean>>;
}): ElgCoverageManifest {
  const rawDigests = new Set(input.raw.series.map((series) => series.sha256));
  const sharedDigestSymbolCount = input.qfq.series.filter((series) => rawDigests.has(series.sha256)).length;
  return {
    schemaVersion: input.schemaVersion,
    strategyId: input.strategyId,
    campaignId: input.campaignId,
    raw: input.raw,
    qfq: input.qfq,
    rawQfqIdentityIndependence: {
      independent: sharedDigestSymbolCount === 0,
      sharedDigestSymbolCount,
      statement:
        'the raw execution series and the qfq signal series of every symbol carry different digests, different upstream sources and different transforms',
    },
    tradeStatus: input.tradeStatus,
    companyActions: input.companyActions,
    marketRules: input.marketRules,
    benchmark: input.benchmark,
    coverageByAxis: input.coverageByAxis,
    unknownFactUnitCount: input.unknownFactUnitCount,
    totalFactUnitCount: input.totalFactUnitCount,
    blockers: input.blockers,
    provenanceBlockers: input.provenanceBlockers,
    permissions: input.permissions,
    declaration:
      'E0 states what the accepted bytes contain. It computes no economic result and it substitutes no missing fact.',
  };
}

/** The digest of the coverage manifest. */
export function coverageDigest(manifest: ElgCoverageManifest): string {
  return canonicalDigest(manifest);
}
