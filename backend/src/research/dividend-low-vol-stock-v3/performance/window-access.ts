/**
 * DLV3-401 — the date access guard (pure functions).
 *
 * The four windows of the frozen plan are closed, and every data entry point
 * validates the calendar, the capability, the AUTHORIZATION GRANT and the
 * window BEFORE anything is opened:
 *
 *   * a date must be a REAL calendar date (`2022-02-30` does not exist);
 *   * a series must be strictly increasing and free of duplicates;
 *   * the `p4_prevalidation` capability requires a grant that is bound to
 *     the identity of the checkpoint that issued it; P4-PREP never issues it;
 *   * the hold-out is refused under every capability.
 */

import {
  ACCESS_CAPABILITIES, IMPLEMENTED_CAPABILITIES, P4_MAX_READABLE_DATE, P4_MIN_READABLE_DATE,
  P4_PREP_GRANT_AUTHORITY, PerformanceContractError, WINDOWS,
  type AccessCapability, type AccessGrant, type AccessGrantAuthority,
} from './contracts.js';

export type WindowId = 'warmup' | 'p4_prevalidation' | 'extended_development' | 'final_holdout';

export interface DateWindow {
  id: WindowId;
  from: string;
  to: string;
}

/** The four frozen windows, in order. */
export const DATE_WINDOWS: readonly DateWindow[] = Object.freeze([
  WINDOWS.warmup,
  WINDOWS.p4Prevalidation,
  WINDOWS.extendedDevelopment,
  WINDOWS.finalHoldout,
] as unknown as readonly DateWindow[]);

/** A strict `YYYY-MM-DD` calendar date that really exists. */
export function isRealCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed)) return false;
  const back = new Date(parsed).toISOString().slice(0, 10);
  return back === value;
}

/** Fail closed when a date is not a real calendar date. */
export function assertRealCalendarDate(date: string): void {
  if (!isRealCalendarDate(date)) {
    throw new PerformanceContractError('CALENDAR_INVALID', `the date ${date} is not a real calendar date`, { date });
  }
}

/**
 * Validate a series of dates: they must be real, strictly increasing and
 * free of duplicates. A missing day is never filled.
 */
export function assertCalendarSeries(dates: readonly string[]): void {
  const seen = new Set<string>();
  let previous: string | null = null;
  for (const date of dates) {
    assertRealCalendarDate(date);
    if (seen.has(date)) {
      throw new PerformanceContractError('DUPLICATE_DATE', `the date ${date} appears twice in the series`, { date });
    }
    seen.add(date);
    if (previous !== null && date <= previous) {
      throw new PerformanceContractError('SERIES_NOT_INCREASING', `the date ${date} does not follow ${previous}`, { date, previous });
    }
    previous = date;
  }
}

/** The window a date belongs to. */
export function classifyDate(date: string): WindowId {
  assertRealCalendarDate(date);
  for (const window of DATE_WINDOWS) {
    if (date >= window.from && date <= window.to) return window.id;
  }
  throw new PerformanceContractError('P4_WINDOW_EXCEEDED', `the date ${date} is outside every frozen window`, { date });
}

/** The window of a date, or `undefined` when the date is outside them all. */
export function windowOf(date: string): DateWindow | undefined {
  if (!isRealCalendarDate(date)) return undefined;
  return DATE_WINDOWS.find((window) => date >= window.from && date <= window.to);
}

export interface AccessDecision {
  allowed: boolean;
  capability: AccessCapability;
  date: string;
  window: WindowId | undefined;
  /** the reason the access was refused */
  refusal?: 'HOLDOUT_READ_FORBIDDEN' | 'P4_WINDOW_EXCEEDED' | 'UNKNOWN_ACCESS_CAPABILITY' | 'ACCESS_GRANT_REQUIRED' | 'CALENDAR_INVALID';
  factRead: boolean;
}

/**
 * The grant check.
 *
 * The grant must exist, must carry the capability, and must be bound to the
 * identity of the checkpoint that issued it. A capability string alone is
 * never enough.
 */
export function assertGrantBound(
  checkpointSha256: string,
  grant: AccessGrant | undefined,
  authority: AccessGrantAuthority = P4_PREP_GRANT_AUTHORITY,
): void {
  if (!grant) {
    throw new PerformanceContractError('ACCESS_GRANT_REQUIRED', 'the p4_prevalidation capability requires a checkpoint-bound grant', { checkpointSha256 });
  }
  if (grant.capability !== 'p4_prevalidation') {
    throw new PerformanceContractError('ACCESS_GRANT_REQUIRED', `the grant carries the capability ${grant.capability}`, { grant });
  }
  if (grant.checkpointSha256 !== checkpointSha256) {
    throw new PerformanceContractError('ACCESS_GRANT_REQUIRED', `the grant is bound to the checkpoint ${grant.checkpointSha256}, not to ${checkpointSha256}`, { grant, checkpointSha256 });
  }
  if (!/^[a-f0-9]{64}$/.test(checkpointSha256)
    || !authority.authorizedCheckpointSha256s.includes(checkpointSha256)
    || !authority.authorizedIssuers.includes(grant.issuedBy)
    || Number.isNaN(Date.parse(grant.issuedAt))) {
    throw new PerformanceContractError('ACCESS_GRANT_REQUIRED', 'the grant was not issued by the trusted checkpoint authority', {
      checkpointSha256, issuedBy: grant.issuedBy, issuedAt: grant.issuedAt,
    });
  }
}

/**
 * Decide whether a capability may read a date.
 *
 * `metadata_only` may NEVER read a fact row: it may only carry the identity
 * metadata. The P4 capability needs a checkpoint-bound grant and may never
 * read beyond 2024-09-30; the hold-out is refused under every capability.
 */
export function decideAccess(
  capability: string,
  date: string,
  kind: 'metadata' | 'fact' = 'metadata',
  options: { grant?: AccessGrant; checkpointSha256?: string; authority?: AccessGrantAuthority } = {},
): AccessDecision {
  if (!(ACCESS_CAPABILITIES as readonly string[]).includes(capability)) {
    return { allowed: false, capability: capability as AccessCapability, date, window: undefined, refusal: 'UNKNOWN_ACCESS_CAPABILITY', factRead: kind === 'fact' };
  }
  if (!isRealCalendarDate(date)) {
    return { allowed: false, capability: capability as AccessCapability, date, window: undefined, refusal: 'CALENDAR_INVALID', factRead: kind === 'fact' };
  }
  const window = windowOf(date);
  const known = capability as AccessCapability;
  if (known === 'metadata_only') {
    // the metadata capability carries identities, never values
    if (kind === 'fact') {
      return { allowed: false, capability: known, date, window: window?.id, refusal: 'P4_WINDOW_EXCEEDED', factRead: true };
    }
    return { allowed: true, capability: known, date, window: window?.id, factRead: false };
  }
  if (known === 'p4_prevalidation') {
    if (date >= WINDOWS.finalHoldout.from) {
      return { allowed: false, capability: known, date, window: 'final_holdout', refusal: 'HOLDOUT_READ_FORBIDDEN', factRead: kind === 'fact' };
    }
    if (date > P4_MAX_READABLE_DATE || date < P4_MIN_READABLE_DATE) {
      return { allowed: false, capability: known, date, window: window?.id, refusal: 'P4_WINDOW_EXCEEDED', factRead: kind === 'fact' };
    }
    // the capability string alone is never enough
    try {
      assertGrantBound(options.checkpointSha256 ?? '', options.grant, options.authority);
    } catch {
      return { allowed: false, capability: known, date, window: window?.id, refusal: 'ACCESS_GRANT_REQUIRED', factRead: kind === 'fact' };
    }
    return { allowed: true, capability: known, date, window: window?.id, factRead: kind === 'fact' };
  }
  // p5_development and p5_final_holdout are not implemented by this contract
  return { allowed: false, capability: known, date, window: window?.id, refusal: 'UNKNOWN_ACCESS_CAPABILITY', factRead: kind === 'fact' };
}

/** Fail closed when the access is refused. */
export function assertAccessAllowed(
  capability: string,
  date: string,
  kind: 'metadata' | 'fact' = 'metadata',
  options: { grant?: AccessGrant; checkpointSha256?: string; authority?: AccessGrantAuthority } = {},
): AccessDecision {
  const decision = decideAccess(capability, date, kind, options);
  if (!decision.allowed) {
    throw new PerformanceContractError(decision.refusal ?? 'UNKNOWN_ACCESS_CAPABILITY', `the capability ${capability} may not read ${date} (${kind})`, {
      capability, date, kind, window: decision.window,
    });
  }
  return decision;
}

/** The capabilities this contract actually issues. */
export function issuedCapabilities(): AccessCapability[] {
  return [...IMPLEMENTED_CAPABILITIES];
}
