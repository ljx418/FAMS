/**
 * ELG-BTUX-E0 — the denominators and the membership coverage.
 *
 * A denominator is the SET of facts a later stage may use. It is frozen here, sorted and
 * hashed, so that E1 replays exactly these facts and no others.
 *
 * R1 (finding F3): the denominator now carries the CLOSED SETS, not only their counts:
 *
 *   - the exact sorted session set is emitted inline with its digest;
 *   - the fact-unit set is emitted as an IMMUTABLE EXACT REFERENCE: the accepted file, its
 *     observed digest, its observed byte size and the fact-unit id-set digest;
 *   - every monthly decision date is emitted with its PIT membership status.
 *
 * The membership coverage is the part that matters: the accepted ARC-1 package carries a
 * FROZEN CURRENT-LIST universe of 100 symbols, not a historical point-in-time membership
 * series. A current list may NOT be backfilled into history: the manifest therefore
 * records the membership basis as a current list, the number of PIT-covered decision dates
 * as ZERO, and every monthly decision date as `UNKNOWN`.
 *
 * The unknown facts stay in the denominators. A fact that is unknown is never deleted, never
 * projected and never replaced: it is counted, hashed and carried.
 */

import { canonicalDigest, sortedDigest } from './canonical.js';

/** The accepted ARC-1 calendar. */
export interface ElgCalendar {
  readonly schemaVersion: string;
  readonly sourcePath: string;
  readonly sourceSha256: string;
  readonly sessionCount: number;
  readonly firstDate: string;
  readonly lastDate: string;
  readonly dates: readonly string[];
}

/** The accepted ARC-1 group membership: a FIXED CURRENT LIST. */
export interface ElgGroupMembership {
  readonly schemaVersion: string;
  readonly sourceLockHash: string;
  readonly source: string;
  readonly groupCount: number;
  readonly symbolCount: number;
  readonly groupOf: Readonly<Record<string, string>>;
}

/** The accepted ARC-1 fact-unit grade plan and its per-axis coverage. */
export interface ElgEvidenceManifest {
  readonly schemaVersion: string;
  readonly inventoryRoot: string;
  readonly hashFormula: string;
  readonly sourceLockHash: string;
  readonly factUnitIdSetSha256: string;
  readonly acquisitionVersion: string;
  readonly fileCount: number;
  readonly files: ReadonlyArray<{ path: string; bytes: number; sha256: string }>;
  readonly evidenceDatasetHash: string;
  readonly gradeCounts: Readonly<Record<string, number>>;
  readonly perAxis: Readonly<Record<string, { numerator: number; denominator: number }>>;
  readonly companyActionIntervals: number;
  readonly companyActionQueryStatus: Readonly<Record<string, number>>;
  readonly listingMarketResolution: Readonly<Record<string, number | string>>;
}

/** The membership basis of the frozen universe. */
export interface ElgMembershipBasis {
  /** the accepted universe is a CURRENT list, resolved at the snapshot date */
  readonly basis: string;
  readonly snapshotAsOf: string;
  /** a current list may NOT be projected backwards */
  readonly historicalProjectionAllowed: boolean;
  /** the number of decision dates with a POINT-IN-TIME membership series */
  readonly pitCoveredDecisionDates: number;
}

/** The accepted membership basis. */
export const ELG_MEMBERSHIP_BASIS: ElgMembershipBasis = Object.freeze({
  basis: 'frozen_current_list_at_snapshot',
  snapshotAsOf: '2026-10-16',
  historicalProjectionAllowed: false,
  pitCoveredDecisionDates: 0,
});

/** The exact sorted session set. */
export interface ElgSessionSet {
  readonly sessionCount: number;
  readonly sessionDatesSha256: string;
  readonly firstDate: string;
  readonly lastDate: string;
  /** the exact sorted session dates */
  readonly dates: readonly string[];
}

/** The symbol denominator. */
export interface ElgSymbolDenominator {
  readonly symbolCount: number;
  readonly groupCount: number;
  readonly symbols: readonly string[];
  readonly symbolSetSha256: string;
  readonly groupOf: Readonly<Record<string, string>>;
  readonly groupSetSha256: string;
  readonly membershipBasis: ElgMembershipBasis;
}

/** The immutable exact reference to the fact-unit set. */
export interface ElgFactUnitSetReference {
  readonly referenceKind: 'immutable_exact_reference';
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly factUnitIdSetSha256: string;
  readonly factUnitCount: number;
  readonly gradeCounts: Readonly<Record<string, number>>;
  readonly evidenceDatasetHash: string;
  readonly note: string;
}

/** The fact-unit denominator. */
export interface ElgFactUnitDenominator {
  readonly factUnitCount: number;
  readonly factUnitIdSetSha256: string;
  readonly gradeCounts: Readonly<Record<string, number>>;
  readonly evidenceDatasetHash: string;
  readonly evidenceFileCount: number;
  readonly unknownFactUnitCount: number;
  /** the immutable exact reference to the accepted fact-unit file */
  readonly factUnitSet: ElgFactUnitSetReference;
}

/** One monthly decision date and its PIT membership status. */
export interface ElgMonthlyDecisionDate {
  readonly decisionDate: string;
  readonly monthKey: string;
  readonly pitMembershipStatus: 'UNKNOWN';
  readonly pitMembershipEvidence: null;
  readonly membershipBasis: string;
  readonly reason: string;
}

/** One axis of the missing-unit manifest. */
export interface ElgMissingUnitClass {
  readonly unitClass: string;
  readonly axis: string;
  readonly denominator: number;
  readonly resolved: number;
  readonly unknown: number;
  /** what an unknown fact does to the replay */
  readonly consequence: string;
}

/** The denominators of the Stage. */
export interface ElgDenominators {
  readonly schemaVersion: string;
  readonly strategyId: string;
  /** the exact sorted session set */
  readonly calendar: ElgSessionSet;
  readonly symbols: ElgSymbolDenominator;
  readonly factUnits: ElgFactUnitDenominator;
  readonly missingUnitClasses: readonly ElgMissingUnitClass[];
  readonly decisionDateDenominator: {
    readonly canonicalWindowCount: number;
    readonly acceptedWindow: { startDate: string; endDate: string; tradingDateCount: number };
    readonly calendarSessions: number;
    readonly monthlyDecisionDateCount: number;
    /** the monthly decision dates that fall inside the accepted window */
    readonly monthlyDecisionDateCountInAcceptedWindow: number;
    /** the rule that derives a monthly decision date */
    readonly monthlyDecisionDateRule: string;
    /** every monthly decision date with its PIT membership status */
    readonly monthlyDecisionDates: readonly ElgMonthlyDecisionDate[];
  };
}

/** The consequence of an unknown axis, in the words of the frozen contract. */
const AXIS_CONSEQUENCE: Readonly<Record<string, string>> = Object.freeze({
  price_limit_status: 'a limit-up buy and a limit-down sell are UNKNOWN: the order fails closed and stays in the denominator',
  st_risk_warning: 'the ST risk warning is UNKNOWN: the tradability fact is not projected',
  suspension_resume: 'the suspension fact is UNKNOWN: an order on a suspended session fails closed and stays in the denominator',
  order_lot_rule: 'the board lot rule is UNKNOWN: no order may be sized, and every canonical order is mechanically blocked',
  price_limit_rule: 'the price limit regime is UNKNOWN: the limit classification is not projected',
  regulatory_fee_schedule: 'the dated regulatory fee schedule is UNKNOWN: no dated fee version may be booked',
  board: 'the board classification is UNKNOWN: the lot rule cannot be selected per symbol',
  listing_date: 'the listing date is UNKNOWN: the survivorship window cannot be closed',
  listing_status: 'the listing status is UNKNOWN: the delisted universe cannot be reconstructed',
  market: 'the market classification is UNKNOWN: the market interval rules cannot be selected',
  company_action_interval: 'the company action interval is unresolved: the interval stays in the denominator as unknown',
});

/** Build the calendar denominator with the exact sorted session set. */
export function buildCalendarDenominator(calendar: ElgCalendar): ElgSessionSet {
  const dates = [...calendar.dates].sort();
  return {
    sessionCount: dates.length,
    sessionDatesSha256: sortedDigest(dates),
    firstDate: dates[0] ?? calendar.firstDate,
    lastDate: dates[dates.length - 1] ?? calendar.lastDate,
    dates,
  };
}

/** Build the symbol denominator. */
export function buildSymbolDenominator(membership: ElgGroupMembership): ElgSymbolDenominator {
  const symbols = Object.keys(membership.groupOf).sort();
  return {
    symbolCount: membership.symbolCount,
    groupCount: membership.groupCount,
    symbols,
    symbolSetSha256: sortedDigest(symbols),
    groupOf: membership.groupOf,
    groupSetSha256: sortedDigest(symbols.map((symbol) => `${symbol}|${membership.groupOf[symbol] ?? 'UNKNOWN'}`)),
    membershipBasis: ELG_MEMBERSHIP_BASIS,
  };
}

/** Build the fact-unit denominator and its immutable exact reference. */
export function buildFactUnitDenominator(
  manifest: ElgEvidenceManifest,
  factUnitFile: { path: string; sha256: string; bytes: number },
): ElgFactUnitDenominator {
  const factUnitCount = Object.values(manifest.gradeCounts).reduce((total, value) => total + value, 0);
  return {
    factUnitCount,
    factUnitIdSetSha256: manifest.factUnitIdSetSha256,
    gradeCounts: manifest.gradeCounts,
    evidenceDatasetHash: manifest.evidenceDatasetHash,
    evidenceFileCount: manifest.fileCount,
    unknownFactUnitCount: manifest.gradeCounts['U'] ?? 0,
    factUnitSet: {
      referenceKind: 'immutable_exact_reference',
      path: factUnitFile.path,
      sha256: factUnitFile.sha256,
      bytes: factUnitFile.bytes,
      factUnitIdSetSha256: manifest.factUnitIdSetSha256,
      factUnitCount,
      gradeCounts: manifest.gradeCounts,
      evidenceDatasetHash: manifest.evidenceDatasetHash,
      note:
        'the fact-unit set is referenced, not restated: the accepted file, its observed digest, its observed size and the id-set digest identify the exact set; the digest is re-computed from the observed bytes at build time',
    },
  };
}

/** Build the missing-unit manifest: one row per axis, with its unknown count. */
export function buildMissingUnitClasses(manifest: ElgEvidenceManifest): ElgMissingUnitClass[] {
  const rows: ElgMissingUnitClass[] = [];
  for (const [axis, coverage] of Object.entries(manifest.perAxis).sort(([left], [right]) => left.localeCompare(right))) {
    const unknown = coverage.denominator - coverage.numerator;
    if (unknown <= 0) continue;
    rows.push({
      unitClass: axis,
      axis,
      denominator: coverage.denominator,
      resolved: coverage.numerator,
      unknown,
      consequence: AXIS_CONSEQUENCE[axis] ?? 'the fact unit is UNKNOWN: it stays in the denominator and is never projected',
    });
  }
  return rows;
}

/** The monthly decision dates: the first session of every calendar month of the signed calendar. */
export function deriveMonthlyDecisionDates(calendarDates: readonly string[]): string[] {
  const seen = new Set<string>();
  const dates: string[] = [];
  for (const date of [...calendarDates].sort()) {
    const month = date.slice(0, 7);
    if (!seen.has(month)) {
      seen.add(month);
      dates.push(date);
    }
  }
  return dates;
}

/** Build the monthly decision-date rows with their PIT membership status. */
export function buildMonthlyDecisionDates(
  decisionDates: readonly string[],
  membershipBasis: ElgMembershipBasis,
): ElgMonthlyDecisionDate[] {
  return decisionDates.map((decisionDate) => ({
    decisionDate,
    monthKey: decisionDate.slice(0, 7),
    pitMembershipStatus: 'UNKNOWN' as const,
    pitMembershipEvidence: null,
    membershipBasis: membershipBasis.basis,
    reason:
      'the accepted universe is a frozen current list: no point-in-time membership evidence exists for this decision date and the current list may not be projected backwards',
  }));
}

/** Build the whole denominator manifest. */
export function buildDenominators(input: {
  schemaVersion: string;
  strategyId: string;
  calendar: ElgCalendar;
  membership: ElgGroupMembership;
  evidenceManifest: ElgEvidenceManifest;
  factUnitFile: { path: string; sha256: string; bytes: number };
  canonicalWindowCount: number;
  acceptedWindow: { startDate: string; endDate: string; tradingDateCount: number };
  monthlyDecisionDateCount: number;
  monthlyDecisionDateCountInAcceptedWindow: number;
}): ElgDenominators {
  const calendar = buildCalendarDenominator(input.calendar);
  const symbols = buildSymbolDenominator(input.membership);
  const factUnits = buildFactUnitDenominator(input.evidenceManifest, input.factUnitFile);
  const missingUnitClasses = buildMissingUnitClasses(input.evidenceManifest);
  const monthlyDecisionDates = buildMonthlyDecisionDates(deriveMonthlyDecisionDates(input.calendar.dates), symbols.membershipBasis);
  return {
    schemaVersion: input.schemaVersion,
    strategyId: input.strategyId,
    calendar,
    symbols,
    factUnits,
    missingUnitClasses,
    decisionDateDenominator: {
      canonicalWindowCount: input.canonicalWindowCount,
      acceptedWindow: input.acceptedWindow,
      calendarSessions: calendar.sessionCount,
      monthlyDecisionDateCount: input.monthlyDecisionDateCount,
      monthlyDecisionDateCountInAcceptedWindow: input.monthlyDecisionDateCountInAcceptedWindow,
      monthlyDecisionDateRule:
        'the monthly decision date is the first session of a calendar month of the signed target calendar; a month without a session has no decision date and no decision date is invented',
      monthlyDecisionDates,
    },
  };
}

/** The digest of the denominator manifest. */
export function denominatorsDigest(denominators: ElgDenominators): string {
  return canonicalDigest(denominators);
}

/**
 * The membership backfill refusal.
 *
 * A current list may not be projected backwards. Any manifest that claims a PIT membership
 * coverage built from the frozen current list is refused.
 */
export function currentListBackfillRefused(claim: {
  readonly membershipBasis: string;
  readonly pitCoveredDecisionDates: number;
  readonly historicalProjectionAllowed: boolean;
}): { refused: boolean; reason: string | null } {
  if (claim.historicalProjectionAllowed) {
    return { refused: true, reason: 'a current list may not be projected backwards into history' };
  }
  if (claim.membershipBasis !== ELG_MEMBERSHIP_BASIS.basis) {
    return { refused: true, reason: `the membership basis ${claim.membershipBasis} is not the accepted current-list basis` };
  }
  if (claim.pitCoveredDecisionDates !== 0) {
    return { refused: true, reason: 'no point-in-time membership series exists for the accepted universe' };
  }
  return { refused: false, reason: null };
}
