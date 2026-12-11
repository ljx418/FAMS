import { L1_SCOPE, type ScopeSpec } from './l1-scope.js';
/**
 * DLV3-G2-R1-01 — the single shared builder for the three frozen L1 identity
 * sets.
 *
 * The first candidate crossed the 399-symbol three-year union with all 36
 * decision dates and used that one number for both the price and the trade-state
 * gate. Membership is scoped, so a denominator must be built from the members
 * who were EFFECTIVE on each date. For the frozen fixture this yields
 * 36 x 300 = 10,800 decision-price identities; that number is an ASSERTION
 * about the fixture, never a production constant.
 *
 * The three sets are independent by construction:
 *   decisionPriceIdentities  active member x decisionDate
 *   tradeStateIdentities     active member x expectedTradingDate
 *   corePitIdentities        (field, symbol, reportPeriod|decisionDate) over the
 *                            applicable subset of the frozen E01..E17 registry
 *
 * A missing datum may only ADD to `missing`. It can never remove an identity.
 */


export interface MembershipInterval {
  effectiveFrom: string;
  effectiveTo: string | null;   // null = open-ended
  memberCount: number;
  members: string[];
}

export interface MembershipClosure {
  anchorDate: string;
  anchorPresent: boolean;
  snapshotCount: number;
  intervals: MembershipInterval[];
  overlaps: string[];           // pairs of overlapping intervals
  gaps: string[];               // calendar gaps inside the required span
  decisionDatesResolvable: boolean;
  unresolvableDecisionDates: string[];
  duplicateMembers: string[];
  uniqueIdentity: boolean;
  ok: boolean;
  problems: string[];
}

const isLeap = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysInMonth = (y: number, m: number): number => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!;

export function addDays(iso: string, n: number): string {
  const [y, m, d] = [Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), Number(iso.slice(8, 10))];
  const t = Date.UTC(y, m - 1, d) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** The members effective on a date, or null when no single interval resolves it. */
export function membersOn(intervals: MembershipInterval[], date: string): string[] | null {
  const hits = intervals.filter((iv) => iv.effectiveFrom <= date && (iv.effectiveTo === null || date <= iv.effectiveTo));
  return hits.length === 1 ? hits[0]!.members : null;
}

/** Every (symbol, date) identity string for the members effective on each date. */
export function buildScopedIdentities(
  intervals: MembershipInterval[],
  dates: string[],
  kind: 'decisionPrice' | 'tradeState',
): { kind: 'decisionPrice' | 'tradeState'; identities: string[]; unresolvable: string[] } {
  const identities: string[] = [];
  const unresolvable: string[] = [];
  for (const d of dates) {
    const members = membersOn(intervals, d);
    if (members === null) { unresolvable.push(d); continue; }
    for (const s of [...members].sort()) identities.push(`${s}|${d}`);
  }
  return { kind, identities, unresolvable };
}

export interface FieldApplicability {
  id: string;
  /** Fields driven by the decision date rather than a report period. */
  dateScoped: boolean;
  applicable: boolean;
}

/**
 * Core PIT identities come from the frozen registry's APPLICABILITY, not from
 * "symbols that happen to have a financial row".
 */
export function buildCorePitIdentities(
  registry: readonly FieldApplicability[],
  membersByDecisionDate: Map<string, string[]>,
  decisionDates: string[],
  periodsBySymbol: Map<string, string[]>,
): { identities: string[] } {
  const applicable = registry.filter((f) => f.applicable).map((f) => f.id).sort();
  const identities: string[] = [];
  for (const f of applicable) {
    // the field record is not needed: the frozen ids carry the shape
    // Identity shape comes from the FROZEN registry, never from convenience:
    //   E02            -> one identity per universe symbol
    //   E05            -> symbol x required observation year
    //   everything else-> active member x decision date
    if (f === 'E02') {
      for (const s of [...periodsBySymbol.keys()].sort()) identities.push(`${f}|${s}`);
    } else if (f === 'E05') {
      for (const s of [...periodsBySymbol.keys()].sort()) {
        for (const p of [...(periodsBySymbol.get(s) ?? [])].sort()) identities.push(`${f}|${s}|${p}`);
      }
    } else {
      for (const d of decisionDates) {
        const members = membersByDecisionDate.get(d) ?? [];
        for (const s of [...members].sort()) identities.push(`${f}|${s}|${d}`);
      }
    }
  }
  identities.sort();
  return { identities };
}

/** Prove the membership chain is fit to build denominators from. */
export function verifyMembershipClosure(
  intervals: MembershipInterval[],
  decisionDates: string[],
  anchorDate: string,
): MembershipClosure {
  const problems: string[] = [];
  const overlaps: string[] = [];
  for (let i = 0; i < intervals.length; i += 1) {
    for (let j = i + 1; j < intervals.length; j += 1) {
      const a = intervals[i]!;
      const b = intervals[j]!;
      const aEnd = a.effectiveTo ?? '9999-12-31';
      const bEnd = b.effectiveTo ?? '9999-12-31';
      if (a.effectiveFrom <= bEnd && b.effectiveFrom <= aEnd) overlaps.push(`${a.effectiveFrom}..${aEnd} / ${b.effectiveFrom}..${bEnd}`);
    }
  }
  const sorted = [...intervals].sort((x, y) => (x.effectiveFrom < y.effectiveFrom ? -1 : 1));
  const gaps: string[] = [];
  for (let i = 1; i < sorted.length; i += 1) {
    const prevEnd = sorted[i - 1]!.effectiveTo;
    if (prevEnd === null) continue;
    const nextStart = sorted[i]!.effectiveFrom;
    if (addDays(prevEnd, 1) !== nextStart) gaps.push(`${addDays(prevEnd, 1)}..${addDays(nextStart, -1)}`);
  }
  const anchorInterval = sorted.find((iv) => iv.effectiveFrom <= anchorDate && (iv.effectiveTo === null || anchorDate <= iv.effectiveTo));
  const anchorPresent = anchorInterval !== undefined;
  if (!anchorPresent) problems.push(`the membership anchor ${anchorDate} does not resolve to any interval`);

  const unresolvable: string[] = [];
  for (const d of decisionDates) {
    if (membersOn(intervals, d) === null) unresolvable.push(d);
  }

  // identity uniqueness across all (symbol, interval) pairs
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const iv of intervals) {
    for (const s of iv.members) {
      const k = `${s}|${iv.effectiveFrom}`;
      if (seen.has(k)) duplicates.push(k);
      seen.add(k);
    }
  }

  if (overlaps.length > 0) problems.push(`${overlaps.length} overlapping membership interval pair(s)`);
  if (gaps.length > 0) problems.push(`${gaps.length} calendar gap(s) between membership intervals`);
  if (unresolvable.length > 0) problems.push(`${unresolvable.length} decision date(s) resolve to zero or many intervals`);
  if (duplicates.length > 0) problems.push(`${duplicates.length} duplicate membership identities`);

  return {
    anchorDate, anchorPresent,
    snapshotCount: intervals.length,
    intervals, overlaps, gaps,
    decisionDatesResolvable: unresolvable.length === 0,
    unresolvableDecisionDates: unresolvable,
    duplicateMembers: [...new Set(duplicates)],
    uniqueIdentity: duplicates.length === 0,
    ok: problems.length === 0,
    problems,
  };
}

/** Trading dates inside the decision window, derived from the calendar source. */
export function decisionDatesFromCalendar(tradingDates: string[], scope: ScopeSpec = L1_SCOPE): string[] {
  const byMonth = new Map<string, string[]>();
  for (const d of tradingDates) {
    if (d < scope.decisionWindow.from || d > scope.decisionWindow.to) continue;
    const k = d.slice(0, 7);
    const list = byMonth.get(k) ?? [];
    list.push(d);
    byMonth.set(k, list);
  }
  return [...byMonth.keys()].sort().map((k) => byMonth.get(k)!.sort().slice(-1)[0]!);
}

/** Expected trading dates for the trade-state denominator (full window). */
export function expectedTradingDates(tradingDates: string[], scope: ScopeSpec = L1_SCOPE): string[] {
  return tradingDates
    .filter((d) => d >= scope.decisionWindow.from && d <= scope.decisionWindow.to)
    .sort();
}

export { daysInMonth };

/**
 * The SINGLE canonical dataset-identity body.
 *
 * Both the normalizer and the independent verifier call this, so the release
 * identity can never be produced by two different formulas. Anything that
 * reads normalized facts must pass them here.
 */
export interface DatasetIdentityInput {
  universeSymbols: string[];
  membershipIntervals: MembershipInterval[];
  calendar: { tradingDates: string[]; decisionDates: string[]; expectedTradingDates: string[] };
  decisionPriceIdentities: string[];
  tradeStateIdentities: string[];
  corePitIdentities: string[];
  perFieldIdentityCount: Record<string, number>;
  priceFactsDigest: string;
  tradeStateDigest: string;
  facts: Record<string, unknown>;
  fieldRegistry: unknown;
  sourceManifest: unknown;
  scope: unknown;
}

export function buildDatasetIdentity(i: DatasetIdentityInput): Record<string, unknown> {
  return {
    universeSymbols: i.universeSymbols,
    membershipIntervals: i.membershipIntervals.map((iv) => ({ from: iv.effectiveFrom, to: iv.effectiveTo, count: iv.memberCount, members: iv.members })),
    calendar: i.calendar,
    decisionPriceIdentities: i.decisionPriceIdentities,
    tradeStateIdentities: i.tradeStateIdentities,
    corePitIdentities: i.corePitIdentities,
    perFieldIdentityCount: i.perFieldIdentityCount,
    facts: { priceFactsDigest: i.priceFactsDigest, tradeStateDigest: i.tradeStateDigest, ...i.facts },
    fieldRegistry: i.fieldRegistry,
    sourceManifest: i.sourceManifest,
    scope: i.scope,
  };
}
