/**
 * DLV3-800 / Stage 7A — partition states, conservation, identity sets and the
 * two non-mixable visibility projections.
 *
 * 08 §2 fixes the closed partition-state vocabulary and the conservation
 * identity. 08 §3.1 fixes the two projections of a raw bar. Nothing here
 * re-implements a production field mapping: the daily-state fact is produced
 * by `data/daily-state.ts` and only SELECTED here.
 */

import { createHash } from 'node:crypto';

import {
  Stage7aError,
  STAGE7A_CUTOFF,
  STAGE7A_FACT_STATES,
  STAGE7A_OPEN_PROJECTION_FIELDS,
  STAGE7A_EOD_PROJECTION_FIELDS,
  STAGE7A_PARTITION_STATES,
  sha256Hex,
  type Stage7aDateBasis,
  type Stage7aDomain,
  type Stage7aFactState,
  type Stage7aPartitionState,
} from './stage7a-contract.js';
import type { DailyStateFact } from './daily-state.js';

export interface Stage7aPartitionRecord {
  readonly partitionKey: string;
  readonly domain: Stage7aDomain;
  readonly dateBasis: Stage7aDateBasis;
  /** the candidate-relative path of the partition payload */
  readonly path: string;
  readonly sha256: string;
  readonly rowCount: number;
  readonly minDate: string;
  readonly maxDate: string;
  readonly provider: string;
  readonly endpoint: string;
  readonly semantics: string;
  readonly state: Stage7aPartitionState;
  /** the planned (expected) partition key set is the denominator */
  readonly planned: boolean;
}

export interface Stage7aDomainAccounting {
  readonly domain: Stage7aDomain;
  readonly expected: number;
  readonly counts: Readonly<Record<Stage7aPartitionState, number>>;
  readonly conserved: boolean;
}

export function emptyStateCounts(): Record<Stage7aPartitionState, number> {
  const counts = {} as Record<Stage7aPartitionState, number>;
  for (const state of STAGE7A_PARTITION_STATES) counts[state] = 0;
  return counts;
}

/**
 * Classify one partition.
 *
 * A successful partition with zero rows is `valid_empty`; a partition without
 * a payload is `missing`; a fetch that failed keeps its failure state. An
 * unknown never collapses into `false` or `0`.
 */
export function classifyPartition(input: {
  planned: boolean;
  metadataPresent: boolean;
  payloadPresent: boolean;
  rowCount: number;
  failureState?: Stage7aPartitionState;
  invalidReason?: string;
}): Stage7aPartitionState {
  if (!input.planned) return 'planned';
  if (!input.metadataPresent && !input.payloadPresent) {
    return input.failureState ?? 'missing';
  }
  if (input.invalidReason) return 'invalid_content';
  if (!input.payloadPresent) return input.failureState ?? 'missing';
  return input.rowCount > 0 ? 'valid' : 'valid_empty';
}

/**
 * The unified conservation identity of 08 §2:
 *
 *   expected = valid + valid_empty + invalid_schema + invalid_content
 *            + missing + rate_limited + permission_blocked
 *            + failed_transient + failed_terminal
 *
 * A failure may only ADD to a state; the denominator never shrinks.
 */
export function accountDomain(
  domain: Stage7aDomain,
  records: readonly Stage7aPartitionRecord[],
  expectedOverride?: number,
): Stage7aDomainAccounting {
  const counts = emptyStateCounts();
  for (const record of records) counts[record.state] += 1;
  const expected = expectedOverride ?? records.filter((r) => r.planned).length;
  const accounted = STAGE7A_PARTITION_STATES
    .filter((state) => state !== 'planned' && state !== 'running')
    .reduce((sum, state) => sum + counts[state], 0);
  return {
    domain,
    expected,
    counts,
    conserved: expected === accounted,
  };
}

export function assertPartitionConservation(
  accounting: readonly Stage7aDomainAccounting[],
): void {
  const broken = accounting.filter((a) => !a.conserved);
  if (broken.length > 0) {
    throw new Stage7aError(
      'PARTITION_CONSERVATION_VIOLATION',
      `the partition denominator of ${broken.map((b) => b.domain).join(', ')} is not conserved`,
      { broken: broken.map((b) => ({ domain: b.domain, expected: b.expected, counts: b.counts })) },
    );
  }
}

/**
 * The fact-level conservation of 08 §2:
 *
 *   loaded + duplicate_exact + conflict + missing = expectedFacts
 */
export function accountFacts(counts: Readonly<Record<Stage7aFactState, number>>, expectedFacts: number): boolean {
  const total = STAGE7A_FACT_STATES.reduce((sum, state) => sum + (counts[state] ?? 0), 0);
  return total === expectedFacts;
}

export function assertFactConservation(
  domain: Stage7aDomain,
  counts: Readonly<Record<Stage7aFactState, number>>,
  expectedFacts: number,
): void {
  if (!accountFacts(counts, expectedFacts)) {
    throw new Stage7aError(
      'FACT_CONSERVATION_VIOLATION',
      `the fact denominator of ${domain} is not conserved`,
      { domain, expectedFacts, counts },
    );
  }
}

// ---------------------------------------------------------------------------
// Identity sets
// ---------------------------------------------------------------------------

export interface Stage7aIdentitySet {
  readonly count: number;
  readonly first: string | null;
  readonly last: string | null;
  readonly sha256: string;
}

/**
 * A streaming identity-set accumulator.
 *
 * The identity list of a domain can hold millions of entries, so the set is
 * hashed incrementally in sorted order instead of being materialised. The
 * caller MUST feed identities in ascending lexicographic order.
 */
export class Stage7aIdentityAccumulator {
  private readonly hash = createHash('sha256');
  private count = 0;
  private first: string | null = null;
  private last: string | null = null;
  private previous: string | null = null;

  add(identity: string): void {
    if (this.previous !== null && identity <= this.previous) {
      throw new Stage7aError(
        'PARTITION_CONSERVATION_VIOLATION',
        `the identity ${identity} does not follow ${this.previous} in ascending order`,
        { identity, previous: this.previous },
      );
    }
    this.hash.update(`${identity}\n`);
    this.previous = identity;
    if (this.first === null) this.first = identity;
    this.last = identity;
    this.count += 1;
  }

  get(): Stage7aIdentitySet {
    return {
      count: this.count,
      first: this.first,
      last: this.last,
      sha256: this.hash.digest('hex'),
    };
  }
}

/**
 * The identity set of a domain.
 *
 * The identities are sorted before they are hashed, so the digest does not
 * depend on the order in which the partitions were read.
 */
export function identitySetFrom(identities: readonly string[]): Stage7aIdentitySet {
  const sorted = [...identities].sort();
  const accumulator = new Stage7aIdentityAccumulator();
  for (const identity of sorted) accumulator.add(identity);
  return accumulator.get();
}

/** The identity of a membership interval (08 §3). */
export function membershipIdentity(input: {
  indexCode: string;
  symbol: string;
  effectiveFrom: string;
}): string {
  return `${input.indexCode}|${input.symbol}|${input.effectiveFrom}`;
}

/** The identity of a raw unadjusted bar (08 §3). */
export function rawOhlcIdentity(input: { symbol: string; tradeDate: string }): string {
  return `${input.symbol}|${input.tradeDate}|raw_unadjusted`;
}

/** The identity of a daily state (08 §3). */
export function dailyStateIdentity(input: { symbol: string; tradeDate: string }): string {
  return `${input.symbol}|${input.tradeDate}`;
}

/** The identity of a PIT fundamental fact (08 §3). */
export function fundamentalIdentity(input: {
  symbol: string;
  reportPeriod: string;
  availableAt: string;
}): string {
  return `${input.symbol}|${input.reportPeriod}|${input.availableAt}`;
}

/** The identity of a PIT industry interval (08 §3). */
export function industryIdentity(input: {
  symbol: string;
  industryCode: string;
  effectiveFrom: string;
}): string {
  return `${input.symbol}|${input.industryCode}|${input.effectiveFrom}`;
}

/** The identity of a benchmark or proxy observation (08 §3). */
export function benchmarkIdentity(input: { code: string; tradeDate: string }): string {
  return `${input.code}|${input.tradeDate}`;
}

// ---------------------------------------------------------------------------
// The two visibility projections (08 §3.1)
// ---------------------------------------------------------------------------

export type Stage7aProjectionView = Record<string, unknown> & { date: string };

/**
 * The `open_execution` projection.
 *
 * It exposes the open, the preclose and the states DERIVED from them. It
 * never exposes the high, the low, the close, the volume or the amount, so a
 * mutation of the intraday values cannot change an open fill.
 */
export function projectOpenExecution(fact: DailyStateFact): Stage7aProjectionView {
  const view: Stage7aProjectionView = {
    date: fact.tradeDate,
    open: fact.open,
    preclose: fact.preclose,
    suspendedState: fact.suspendedState,
    atOpenLimitUpState: fact.atOpenLimitUpState,
    atOpenLimitDownState: fact.atOpenLimitDownState,
    tradableAtOpenState: fact.tradableAtOpenState,
    theoreticalLimitUp: fact.theoreticalLimitUp,
    theoreticalLimitDown: fact.theoreticalLimitDown,
    boardRule: fact.boardRule,
    observedAt: fact.observedAt,
  };
  return assertProjectionFields(view, STAGE7A_OPEN_PROJECTION_FIELDS, 'open_execution');
}

/**
 * The `eod_market` projection.
 *
 * It carries the end-of-day values and the end-of-day limit states. Its
 * `availableAt` is the close of the trade date.
 */
export function projectEodMarket(fact: DailyStateFact, volume: number | null, amount: number | null): Stage7aProjectionView {
  const view: Stage7aProjectionView = {
    date: fact.tradeDate,
    open: fact.open,
    high: fact.high,
    low: fact.low,
    close: fact.close,
    preclose: fact.preclose,
    volume,
    amount,
    isStState: fact.isStState,
    suspendedState: fact.suspendedState,
    touchedLimitUpState: fact.touchedLimitUpState,
    touchedLimitDownState: fact.touchedLimitDownState,
    closedLimitUpState: fact.closedLimitUpState,
    closedLimitDownState: fact.closedLimitDownState,
    availableAt: fact.tradeDate,
    observedAt: fact.observedAt,
  };
  return assertProjectionFields(view, STAGE7A_EOD_PROJECTION_FIELDS, 'eod_market');
}

function assertProjectionFields(
  view: Stage7aProjectionView,
  allowed: readonly string[],
  projection: string,
): Stage7aProjectionView {
  for (const key of Object.keys(view)) {
    if (!allowed.includes(key)) {
      throw new Stage7aError(
        'VALUE_VISIBILITY_PURPOSE_MISMATCH',
        `the ${projection} projection must not expose ${key}`,
        { projection, key, allowed },
      );
    }
  }
  return view;
}

/** The canonical bytes of a projection, so a mutation can be detected. */
export function projectionSha256(view: Stage7aProjectionView): string {
  const keys = Object.keys(view).sort();
  const canonical = keys.map((k) => `${k}=${JSON.stringify(view[k])}`).join('\n');
  return sha256Hex(canonical);
}

/** The access gate check of a partition record. */
export function assertPartitionWithinCutoff(record: Stage7aPartitionRecord, cutoff: string = STAGE7A_CUTOFF): void {
  if (record.maxDate > cutoff) {
    throw new Stage7aError(
      'VALUE_ACCESS_DATE_BOUND_EXCEEDED',
      `the partition ${record.path} reaches ${record.maxDate}, beyond ${cutoff}`,
      { path: record.path, maxDate: record.maxDate, cutoff },
    );
  }
}
