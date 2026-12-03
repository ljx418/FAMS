/** In-memory admission for projected facts; never opens a file or confers value-read authority. */
import { createHash } from 'node:crypto';
import type { TradeState } from '../../ledger/contracts.js';

type Phase = 'decision' | 'execution';
type FactKind = 'membership' | 'evaluator_input' | 'benchmark_level' | 'bar' | 'actions';
type Basis = 'raw_unadjusted' | 'official_total_return' | 'point_in_time' | 'explicit_actions';
export interface ExpectedFact {
  readonly key: string;
  readonly kind: FactKind;
  readonly symbol: string | null;
  readonly factDate: string;
  readonly sourceSha256: string;
}
export interface ProjectedFact extends ExpectedFact {
  /** Canonical UTC instant of publication/availability, never time of collection. */
  readonly availableAt: string;
  readonly basis: Basis;
  readonly payload: unknown;
}
export interface SliceBoundary {
  readonly decisionDate: string;
  readonly effectiveDate: string;
  readonly earliestDate: string;
  readonly decisionAsOf: string;
  readonly executionAsOf: string;
}
const refuse = (reason: string): never => { throw new Error(`C1T_SLICE_${reason}`); };
const digest = /^[a-f0-9]{64}$/u;
const date = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/u.test(s) && Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
const instant = (s: string): boolean => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
const basis: Record<FactKind, Basis> = {
  membership: 'point_in_time', evaluator_input: 'point_in_time', benchmark_level: 'official_total_return',
  bar: 'raw_unadjusted', actions: 'explicit_actions',
};

/** Commit the expected identities, not the files/rows that happened to be found. */
export function expectedFactDigest(expected: readonly ExpectedFact[]): string {
  const sorted = expected.map((r) => [r.key, r.kind, r.symbol, r.factDate, r.sourceSha256])
    .sort((a, b) => String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0);
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
}

export function assertSliceProjection(
  phase: Phase, boundary: Readonly<SliceBoundary>, expected: readonly ExpectedFact[],
  pinnedExpectedSha256: string, rows: readonly ProjectedFact[],
): void {
  if (!date(boundary.earliestDate) || !date(boundary.decisionDate) || !date(boundary.effectiveDate) ||
    boundary.earliestDate > boundary.decisionDate || boundary.decisionDate >= boundary.effectiveDate ||
    !instant(boundary.decisionAsOf) || !instant(boundary.executionAsOf) ||
    !boundary.decisionAsOf.startsWith(boundary.decisionDate + 'T') ||
    !boundary.executionAsOf.startsWith(boundary.effectiveDate + 'T')) refuse('INVALID_BOUNDARY');
  if (!digest.test(pinnedExpectedSha256) || expectedFactDigest(expected) !== pinnedExpectedSha256) refuse('DENOMINATOR_HASH');
  const required = new Map(expected.map((row) => [row.key, row]));
  if (!required.size || required.size !== expected.length ||
      expected.some(r => !r.key || !(Object.hasOwn(basis, r.kind)) ||
        (r.symbol !== null && !/^\d{6}$/u.test(r.symbol)))) refuse('INVALID_DENOMINATOR');
  const seen = new Set<string>();
  const ceiling = phase === 'decision' ? boundary.decisionAsOf : boundary.executionAsOf;
  const maxDate = phase === 'decision' ? boundary.decisionDate : boundary.effectiveDate;
  for (const row of rows) {
    if (seen.has(row.key)) refuse('DUPLICATE_FACT');
    const rule = required.get(row.key);
    if (!rule || row.kind !== rule.kind || row.symbol !== rule.symbol || row.factDate !== rule.factDate) refuse('UNEXPECTED_IDENTITY');
    if (row.sourceSha256 !== rule!.sourceSha256 || !digest.test(row.sourceSha256)) refuse('SOURCE_HASH');
    if (!date(row.factDate) || row.factDate < boundary.earliestDate || row.factDate > maxDate ||
      !instant(row.availableAt) || row.availableAt > ceiling) refuse('TIME_ESCAPE');
    if (phase === 'decision' && (row.kind === 'bar' || row.kind === 'actions')) refuse('WRONG_PHASE');
    if (phase === 'execution' && ((row.kind !== 'bar' && row.kind !== 'actions' && row.kind !== 'benchmark_level') ||
      (row.kind !== 'benchmark_level' && row.factDate !== boundary.effectiveDate))) refuse('WRONG_PHASE');
    if (row.basis !== basis[row.kind] || row.payload === null || row.payload === undefined) refuse('MISSING_OR_WRONG_BASIS');
    seen.add(row.key);
  }
  if (seen.size !== required.size) refuse('MISSING_FACT');
}

/** The existing execution primitive accepts one session-level state, not per-symbol states.
 * Fail closed at this adapter boundary; never apply one symbol's lock to another.
 */
export function homogeneousTradeState(
  required: readonly string[], states: ReadonlyMap<string, TradeState>,
): Exclude<TradeState, 'unknown'> {
  if (!required.length || new Set(required).size !== required.length || states.size !== required.length) refuse('STATE_EXACT_SET');
  const resolved = new Set<TradeState>();
  for (const symbol of required) {
    const state = states.get(symbol);
    if (state !== 'normal' && state !== 'suspended' && state !== 'limit_up_locked' && state !== 'limit_down_locked') refuse('STATE_NOT_PROVED');
    resolved.add(state!);
  }
  if (resolved.size !== 1) refuse('MIXED_SECURITY_STATE_UNSUPPORTED');
  return [...resolved][0] as Exclude<TradeState, 'unknown'>;
}
