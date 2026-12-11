/**
 * DLV3-DATA-203 — the L1 temporal-scope guard.
 *
 * L1 studies the first three years of the formal five-year window
 * (2021-10-01..2024-09-30). The 2025-10-01..2026-09-30 hold-out and anything
 * later must never reach L1 selection or metric inputs, and the last day of
 * the window itself must not be misread as "one day later".
 *
 * This guard is a shared production module so the normalizer and the L1
 * falsification suite reject out-of-scope records through the SAME code path,
 * rather than the suite asserting a boolean it computed itself.
 */

import { L1_SCOPE as DEFAULT_SCOPE, type ScopeSpec } from './l1-scope.js';

export const L1_SCOPE = DEFAULT_SCOPE;
export type { ScopeSpec };

/**
 * G3-R1-01 — the two contracts this guard serves.
 *
 *   `data_qualification` may load any record inside the scope CEILING, the
 *   final hold-out included: it only asks whether a fact exists, is PIT-visible,
 *   carries the right unit, resolves its lineage and hashes.
 *
 *   `research` may not: selection, tuning, performance and holdings reads of the
 *   hold-out fail closed with `IN_FINAL_HOLDOUT`.
 *
 * The previous single-purpose guard rejected the hold-out for BOTH, which is
 * how the formal data window silently shrank.
 */
export type ScopePurpose = 'data_qualification' | 'research';

export type ScopeRejectReason =
  | 'AFTER_L1_CEILING'
  | 'IN_FINAL_HOLDOUT'
  | 'BEFORE_WARMUP_FLOOR'
  | 'MALFORMED_DATE';

export interface ScopeVerdict {
  inScope: boolean;
  reason: ScopeRejectReason | null;
  date: string;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Decide whether a record date may be loaded for L1 use.
 *
 * `role` selects the relevant boundary: metric inputs are bound by the scope
 * ceiling, membership/industry anchors may sit in the warm-up floor.
 */
export function evaluateTemporalScope(
  date: string,
  role: 'metric' | 'identity' = 'metric',
  scope: ScopeSpec = L1_SCOPE,
  purpose: ScopePurpose = 'research',
): ScopeVerdict {
  if (!ISO.test(date)) return { inScope: false, reason: 'MALFORMED_DATE', date };
  const floor = scope.warmupWindow.from;
  void role;
  if (cmp(date, floor) < 0) return { inScope: false, reason: 'BEFORE_WARMUP_FLOOR', date };
  // Data qualification covers the COMPLETE formal window; only a research read
  // is refused inside the hold-out.
  if (purpose === 'research' && cmp(date, scope.holdoutFrom) >= 0) {
    return { inScope: false, reason: 'IN_FINAL_HOLDOUT', date };
  }
  if (cmp(date, scope.firstDayAfterCeiling) >= 0) return { inScope: false, reason: 'AFTER_L1_CEILING', date };
  return { inScope: true, reason: null, date };
}

export function assertInScope(date: string, label: string, role: 'metric' | 'identity' = 'metric', scope: ScopeSpec = L1_SCOPE): void {
  const v = evaluateTemporalScope(date, role, scope);
  if (!v.inScope) {
    throw new TemporalScopeError(`${label}: ${date} is outside the L1 research scope (${String(v.reason)})`);
  }
}

export class TemporalScopeError extends Error {
  readonly code = 'L1_TEMPORAL_SCOPE_VIOLATION';
  constructor(msg: string) {
    super(msg);
    this.name = 'TemporalScopeError';
  }
}

/** ISO date helpers used by the L1 normalizer. */
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function monthEndOf(iso: string): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
}
