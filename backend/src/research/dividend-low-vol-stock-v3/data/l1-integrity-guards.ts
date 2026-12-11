/**
 * DLV3-DATA-204 — L1 integrity guards.
 *
 * These are PRODUCTION guards, not assertions written by the falsification
 * suite. Each is the code path the normalizer itself relies on, so the L1
 * falsification cases exercise the same function that would reject a bad
 * record in the real pipeline. A suite that only computed its own boolean
 * could manufacture a false green; these cannot.
 */

import { L1_SCOPE } from './l1-temporal-scope.js';

export class IntegrityError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'IntegrityError';
    this.code = code;
  }
}

export interface MembershipInterval {
  effectiveFrom: string;
  effectiveTo: string | null;
  memberCount: number;
  /** Present only when the interval was backfilled from a present-day list. */
  backfilledFromCurrentConstituentsOn?: string;
}

/**
 * Membership may never be reconstructed from the CURRENT constituent list.
 * An interval that claims to start at or before the L1 warm-up floor while
 * also declaring a backfill source is refused.
 */
export function assertNotCurrentConstituentBackfill(intervals: MembershipInterval[]): void {
  if (intervals.length === 0) return;
  const offending = intervals.filter(
    (iv) => typeof iv.backfilledFromCurrentConstituentsOn === 'string' && iv.backfilledFromCurrentConstituentsOn !== ''
      && iv.effectiveFrom <= L1_SCOPE.warmupWindow.to,
  );
  if (offending.length > 0) {
    throw new IntegrityError('CURRENT_CONSTITUENT_BACKFILLED',
      `CURRENT_CONSTITUENT_BACKFILLED: ${offending.length} membership interval(s) were reconstructed from the present-day constituent list; historical membership may only come from dated snapshots`);
  }
}

export interface FieldEvidenceEntry {
  field: string;
  priceBasis?: string;
  qfqLoaded?: boolean;
}

/**
 * Raw prices plus EXPLICIT cash dividends are the formal ledger basis. If an
 * adjusted (qfq/hfq) series is loaded alongside them the dividend would be
 * counted twice, which is the classic silent double count.
 */
export function assertNoPriceBasisDoubleCount(entries: FieldEvidenceEntry[]): void {
  const adjustedLoaded = entries.filter((e) => e.priceBasis === 'qfq_adjusted' || e.priceBasis === 'hfq_adjusted');
  const explicitCashDividends = entries.some((e) => e.field === 'dividCashPsBeforeTax');
  if (adjustedLoaded.length > 0 && explicitCashDividends && adjustedLoaded.some((e) => e.qfqLoaded)) {
    throw new IntegrityError('RAW_AND_QFQ_DOUBLE_COUNT',
      `RAW_AND_QFQ_DOUBLE_COUNT: ${adjustedLoaded.length} adjusted price field(s) were loaded together with explicit cash dividends`);
  }
}

export interface CorporateActionEvent {
  symbol: string;
  announceDate: string;
  recordDate: string | null;
  payDate: string | null;
  dividendPerShare: number | null;
  currency: string;
}

/**
 * A cash-dividend event enters a formal ledger only when it is complete and
 * its dates close in order: announce <= record <= pay.
 */
export function validateCorporateActionEvent(e: CorporateActionEvent): void {
  if (e.dividendPerShare === null || !Number.isFinite(e.dividendPerShare)) {
    throw new IntegrityError('CORPORATE_ACTION_INCOMPLETE',
      `corporate_action_incomplete: ${e.symbol} announced ${e.announceDate} has no dividend per share`);
  }
  if (!e.recordDate || !e.payDate) {
    throw new IntegrityError('CORPORATE_ACTION_INCOMPLETE',
      `corporate_action_incomplete: ${e.symbol} announced ${e.announceDate} is missing its record date or pay date`);
  }
  if (!(e.announceDate <= e.recordDate && e.recordDate <= e.payDate)) {
    throw new IntegrityError('CORPORATE_ACTION_DATE_ORDER',
      `corporate_action_date_order: ${e.symbol} closes out of order (announce ${e.announceDate} record ${e.recordDate} pay ${e.payDate})`);
  }
}

export interface DomainStatsLike {
  expected: number;
  loaded: number;
  missing: number;
  invalid: number;
  validEmpty?: number;
}

/**
 * A `valid_empty` shard is a legitimate observation of "no records". It must
 * stay in the denominator and must never be back-filled with zeros.
 */
export function assertValidEmptyStaysInDenominator(d: DomainStatsLike): void {
  const accounted = d.missing + d.invalid + (d.validEmpty ?? 0) + d.loaded;
  if (accounted < d.expected) {
    throw new IntegrityError('VALID_EMPTY_DROPPED_FROM_DENOMINATOR',
      `valid_empty dropped from the denominator: expected=${d.expected} accounted=${accounted}`);
  }
  // A valid_empty observation means that shard legitimately held no records.
  // It still occupies a slot in the frozen denominator, so the number of
  // loaded facts may not exceed the slots that remain once the empty shards,
  // the missing and the invalid objects have taken theirs. Exceeding it means
  // rows were invented in a slot that should have stayed empty.
  const slotsForFacts = d.expected - d.missing - d.invalid - (d.validEmpty ?? 0);
  if ((d.validEmpty ?? 0) > 0 && d.loaded > slotsForFacts) {
    throw new IntegrityError('VALID_EMPTY_FABRICATED_FACTS',
      `valid_empty fabricated facts: ${d.loaded} loaded rows where a valid_empty observation was recorded`);
  }
}

/**
 * A shard counts as "already verified" for resume purposes only when its
 * payload hash still matches the recorded digest.
 */
export function isShardVerified(payloadExists: boolean, recordedSha: string | null, actualSha: string | null): boolean {
  return payloadExists && recordedSha !== null && actualSha !== null && recordedSha === actualSha;
}
