/**
 * ELG-E1 — the fixture contract and its fail-closed validation.
 *
 * A fixture bundle is synthetic and Stage-owned. It is sealed by a canonical manifest
 * that carries every file path, byte length and SHA-256.
 *
 * The validation has TWO levels:
 *
 *   - a STRUCTURAL failure invalidates the whole bundle: the session indices are not
 *     contiguous, a date is not canonical, a fact id is not the deterministic one, the QFQ
 *     and the RAW lineage alias the same object, or the cost slice is not one of the three
 *     accepted slices;
 *   - a FACT failure blocks the affected attempt only and REMAINS COUNTED: an unknown,
 *     missing, non-finite, future or contradictory required fact never disappears from a
 *     denominator.
 *
 * The QFQ series is the SIGNAL lineage and the RAW series is the VALUATION and EXECUTION
 * lineage. Only a RAW OPEN may fill.
 *
 * R1 (review 41 F6): every fact carries a deterministic `factId`, and every derived event
 * must bind the exact `sourceFactIds` of the facts it used.
 */

import { canonicalDigest, sha256OfText } from './canonical.js';
import {
  ELG_E1_COST_SLICE_BPS,
  ELG_E1_COST_SLICE_IDS,
  ElgE1CostSliceId,
  ElgE1Fact,
  ElgE1FixtureBundle,
  ElgE1FixtureCompanyAction,
  ElgE1FixtureSession,
} from './types.js';

/** One validation issue. */
export interface ElgE1FixtureIssue {
  readonly kind: string;
  readonly symbol: string | null;
  readonly sessionIndex: number | null;
  readonly detail: string;
}

/** The validation result of one bundle. */
export interface ElgE1FixtureValidation {
  /** the bundle is structurally valid */
  readonly ok: boolean;
  readonly structural: ElgE1FixtureIssue[];
  /** the fact issues; each one blocks its attempt and stays counted */
  readonly facts: ElgE1FixtureIssue[];
  readonly canonicalSessionCount: number;
  readonly sessionCount: number;
  readonly symbolCount: number;
  /** every fact id of the bundle, for the exact-set and provenance checks */
  readonly factIds: string[];
}

/** Is the value a finite number? */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Is the value a canonical `YYYY-MM-DD` date? */
export function isCanonicalDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed)) return false;
  return new Date(parsed).toISOString().slice(0, 10) === value;
}

/** Is the value a strict RFC 3339 date-time? */
export function isStrictDateTime(value: string): boolean {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u.exec(value);
  if (match === null) return false;
  return !Number.isNaN(Date.parse(value));
}

/**
 * The deterministic identity of a symbol fact.
 *
 * The identity is a pure function of the fixture, the symbol and the session date: it
 * never contains a timestamp, a path or a process identity.
 */
export function factIdOf(fixtureId: string, symbol: string, sessionDate: string): string {
  return `fact|${fixtureId}|${symbol}|${sessionDate}`;
}

/** The deterministic identity of a session fact. */
export function sessionFactIdOf(fixtureId: string, sessionDate: string): string {
  return `fact|${fixtureId}|${sessionDate}|session`;
}

/** The deterministic identity of a company-action fact. */
export function companyActionFactIdOf(fixtureId: string, actionId: string): string {
  return `fact|${fixtureId}|company-action|${actionId}`;
}

/**
 * The fact digest of a company action.
 *
 * Two actions with the same `actionId` and the same digest are EXACT duplicates and are
 * idempotent. Two actions with the same `actionId` and different digests CONFLICT and the
 * engine fails closed on the affected symbol.
 */
export function companyActionDigest(action: ElgE1FixtureCompanyAction): string {
  return canonicalDigest({
    actionId: action.actionId,
    symbol: action.symbol,
    actionType: action.actionType,
    announcedAt: action.announcedAt,
    recordDate: action.recordDate,
    exDate: action.exDate,
    payDate: action.payDate,
    dividendPerShareFen: action.dividendPerShareFen,
    shareFactorNumerator: action.shareFactorNumerator,
    shareFactorDenominator: action.shareFactorDenominator,
  });
}

/**
 * Is the fact USABLE at the close of the session?
 *
 * A fact is usable when it was OBSERVED and became EFFECTIVE at or before the close of the
 * session. A future fact is never read: it is neither valued nor decided upon. The rule is
 * simple enough to be recomputed independently by the verifier.
 */
export function isFactUsableAt(
  fact: ElgE1Fact,
  session: ElgE1FixtureSession,
): boolean {
  const boundary = Date.parse(session.sessionCloseAt);
  if (!Number.isFinite(boundary)) return false;
  const observed = Date.parse(fact.observedAt);
  const effective = Date.parse(fact.effectiveAt);
  if (!Number.isFinite(observed) || !Number.isFinite(effective)) return false;
  return observed <= boundary && effective <= boundary;
}

/**
 * Is the fact a valid MARK of the session?
 *
 * A mark needs a usable fact and a finite raw close. The RAW lineage is the valuation
 * lineage; the QFQ lineage is never marked.
 */
export function isMarkableFact(
  fact: ElgE1Fact,
  session: ElgE1FixtureSession,
): boolean {
  if (fact.rawCloseFen === null || !Number.isFinite(fact.rawCloseFen)) return false;
  return isFactUsableAt(fact, session);
}

/**
 * The exact fact set of one session.
 *
 * The set is the session fact plus the fact of every symbol of the session, sorted. Every
 * event that is derived from the WHOLE session binds exactly this set.
 */
export function sessionFactIds(session: ElgE1FixtureSession): string[] {
  return [session.factId, ...session.facts.map((fact) => fact.factId)].sort();
}

/**
 * The exact fact set of one symbol of one session.
 *
 * The set is the session fact plus the fact of the symbol, sorted. Every event that is
 * derived from ONE symbol binds exactly this set.
 */
export function symbolFactIds(session: ElgE1FixtureSession, symbol: string): string[] {
  const fact = session.facts.find((entry) => entry.symbol === symbol);
  return fact === undefined ? [session.factId] : [session.factId, fact.factId].sort();
}

/** The exact fact set for an event caused by a company action. */
export function companyActionFactIds(
  session: ElgE1FixtureSession,
  symbol: string,
  actionFactId: string,
): string[] {
  return [...symbolFactIds(session, symbol), actionFactId].sort();
}

/** The fact issues of one symbol of one session. */
function validateFact(
  fact: ElgE1Fact,
  session: ElgE1FixtureSession,
  fixtureId: string,
): ElgE1FixtureIssue[] {
  const issues: ElgE1FixtureIssue[] = [];
  const push = (kind: string, detail: string): void => {
    issues.push({ kind, symbol: fact.symbol, sessionIndex: session.sessionIndex, detail });
  };

  const expectedFactId = factIdOf(fixtureId, fact.symbol, session.sessionDate);
  if (fact.factId !== expectedFactId) {
    push('NON_DETERMINISTIC_FACT_ID', `the fact id ${fact.factId} is not the deterministic ${expectedFactId}`);
  }

  if (!isStrictDateTime(fact.observedAt)) push('MALFORMED_TIME', `observedAt ${fact.observedAt} is not a strict date-time`);
  if (!isStrictDateTime(fact.effectiveAt)) push('MALFORMED_TIME', `effectiveAt ${fact.effectiveAt} is not a strict date-time`);
  if (isStrictDateTime(fact.observedAt) && isStrictDateTime(fact.effectiveAt)) {
    const boundary = Date.parse(session.sessionCloseAt);
    if (Date.parse(fact.observedAt) > boundary) {
      push('FUTURE_FACT', `the fact was observed after the close of the session`);
    }
    if (Date.parse(fact.effectiveAt) > boundary) {
      push('FUTURE_FACT', `the fact becomes effective after the close of the session`);
    }
    if (Date.parse(fact.effectiveAt) > Date.parse(fact.observedAt)) {
      push('CONTRADICTORY_TIME', 'the fact becomes effective after it was observed');
    }
  }

  if (fact.grade === 'U') {
    push('UNKNOWN_FACT', 'the completeness grade of the fact is U');
  }

  // The QFQ lineage is the signal lineage. It may be absent, but then the SIGNAL is
  // unknown and every attempt that needs it is blocked.
  const qfqValues = [
    fact.qfqOpenFen,
    fact.qfqHighFen,
    fact.qfqLowFen,
    fact.qfqCloseFen,
  ];
  if (!qfqValues.every((value) => value === null || isFiniteNumber(value))) {
    push('NON_FINITE_FACT', 'a QFQ signal value is not finite');
  }
  if (fact.qfqAtr20Fen !== null && (!isFiniteNumber(fact.qfqAtr20Fen) || fact.qfqAtr20Fen <= 0)) {
    push('NON_FINITE_FACT', 'the QFQ ATR20 is not a positive finite number');
  }

  // The RAW lineage is the valuation and the execution lineage.
  const rawValues = [
    fact.rawOpenFen,
    fact.rawHighFen,
    fact.rawLowFen,
    fact.rawCloseFen,
    fact.rawVolume,
  ];
  if (!rawValues.every((value) => value === null || isFiniteNumber(value))) {
    push('NON_FINITE_FACT', 'a RAW execution value is not finite');
  }
  if (fact.rawVolume !== null && isFiniteNumber(fact.rawVolume) && fact.rawVolume < 0) {
    push('CONTRADICTORY_FACT', 'the RAW volume is negative');
  }
  if (
    isFiniteNumber(fact.rawHighFen) &&
    isFiniteNumber(fact.rawLowFen) &&
    fact.rawHighFen < fact.rawLowFen
  ) {
    push('CONTRADICTORY_FACT', 'the RAW high is below the RAW low');
  }
  if (
    isFiniteNumber(fact.rawOpenFen) &&
    isFiniteNumber(fact.rawHighFen) &&
    isFiniteNumber(fact.rawLowFen) &&
    (fact.rawOpenFen > fact.rawHighFen || fact.rawOpenFen < fact.rawLowFen)
  ) {
    push('CONTRADICTORY_FACT', 'the RAW open is outside the RAW high/low band');
  }

  if (fact.maxFillQty !== null && (!isFiniteNumber(fact.maxFillQty) || fact.maxFillQty < 0)) {
    push('CONTRADICTORY_FACT', 'the explicit maximum fill quantity is negative or not finite');
  }

  if (fact.upperLimitFen !== null && (!isFiniteNumber(fact.upperLimitFen) || fact.upperLimitFen <= 0)) {
    push('CONTRADICTORY_FACT', 'the upper price limit is not a positive finite number');
  }
  if (fact.lowerLimitFen !== null && (!isFiniteNumber(fact.lowerLimitFen) || fact.lowerLimitFen <= 0)) {
    push('CONTRADICTORY_FACT', 'the lower price limit is not a positive finite number');
  }
  if (
    isFiniteNumber(fact.upperLimitFen) &&
    isFiniteNumber(fact.lowerLimitFen) &&
    fact.lowerLimitFen > fact.upperLimitFen
  ) {
    push('CONTRADICTORY_FACT', 'the lower price limit is above the upper price limit');
  }

  // The two lineages may never alias the same object, even when the values coincide.
  if (fact.qfqProvenanceId === fact.rawProvenanceId) {
    push('ALIASED_LINEAGE', 'the QFQ and the RAW lineage share one provenance identity');
  }
  if (fact.qfqProvenanceId.length === 0 || fact.rawProvenanceId.length === 0) {
    push('MISSING_PROVENANCE', 'a lineage carries no provenance identity');
  }

  return issues;
}

/** The fact issues of one company action. */
function validateCompanyAction(action: ElgE1FixtureCompanyAction): ElgE1FixtureIssue[] {
  const issues: ElgE1FixtureIssue[] = [];
  const push = (kind: string, detail: string): void => {
    issues.push({ kind, symbol: action.symbol, sessionIndex: null, detail });
  };
  if (!isStrictDateTime(action.announcedAt)) {
    push('MALFORMED_TIME', `announcedAt ${action.announcedAt} is not a strict date-time`);
  }
  for (const [name, value] of [
    ['recordDate', action.recordDate],
    ['exDate', action.exDate],
    ['payDate', action.payDate],
  ] as const) {
    if (value !== null && !isCanonicalDate(value)) {
      push('MALFORMED_DATE', `${name} ${value} is not a canonical date`);
    }
  }
  if (action.actionType === 'CASH_DIVIDEND') {
    if (action.dividendPerShareFen === null || !isFiniteNumber(action.dividendPerShareFen) || action.dividendPerShareFen < 0) {
      push('MISSING_FACT', 'the cash dividend carries no non-negative amount');
    }
    if (action.exDate === null || action.payDate === null) {
      push('MISSING_FACT', 'the cash dividend carries no ex date or no pay date');
    }
  } else {
    if (
      action.shareFactorNumerator === null ||
      action.shareFactorDenominator === null ||
      !isFiniteNumber(action.shareFactorNumerator) ||
      !isFiniteNumber(action.shareFactorDenominator) ||
      action.shareFactorNumerator <= 0 ||
      action.shareFactorDenominator <= 0
    ) {
      push('MISSING_FACT', 'the share action carries no positive rational share factor');
    }
    if (action.exDate === null) {
      push('MISSING_FACT', 'the share action carries no ex date');
    }
  }
  return issues;
}

/** Validate one fixture bundle. */
export function validateFixtureBundle(bundle: ElgE1FixtureBundle): ElgE1FixtureValidation {
  const structural: ElgE1FixtureIssue[] = [];
  const facts: ElgE1FixtureIssue[] = [];
  const factIds: string[] = [];
  const pushStructural = (kind: string, detail: string): void => {
    structural.push({ kind, symbol: null, sessionIndex: null, detail });
  };

  if (!ELG_E1_COST_SLICE_IDS.includes(bundle.costSliceId)) {
    pushStructural('UNKNOWN_COST_SLICE', `the cost slice ${bundle.costSliceId} is not one of the accepted slices`);
  }
  if (bundle.initialCapitalFen !== 10_000_000) {
    pushStructural('WRONG_INITIAL_CAPITAL', 'the initial capital is not exactly CNY 100,000');
  }
  if (bundle.sessions.length === 0) {
    pushStructural('EMPTY_FIXTURE', 'the bundle carries no session');
  }

  const seenDates = new Set<string>();
  let previousDate = '';
  bundle.sessions.forEach((session, index) => {
    if (session.sessionIndex !== index) {
      pushStructural('NON_CONTIGUOUS_INDEX', `the session at position ${index} declares the index ${session.sessionIndex}`);
    }
    if (!isCanonicalDate(session.sessionDate)) {
      pushStructural('MALFORMED_DATE', `the session date ${session.sessionDate} is not canonical`);
    }
    if (seenDates.has(session.sessionDate)) {
      pushStructural('DUPLICATE_DATE', `the session date ${session.sessionDate} occurs twice`);
    }
    seenDates.add(session.sessionDate);
    if (previousDate !== '' && session.sessionDate <= previousDate) {
      pushStructural('NON_MONOTONIC_DATE', `the session date ${session.sessionDate} does not follow ${previousDate}`);
    }
    previousDate = session.sessionDate;
    if (!isStrictDateTime(session.sessionCloseAt)) {
      pushStructural('MALFORMED_TIME', `the session close ${session.sessionCloseAt} is not a strict date-time`);
    }
    const expectedSessionFactId = sessionFactIdOf(bundle.fixtureId, session.sessionDate);
    if (session.factId !== expectedSessionFactId) {
      pushStructural('NON_DETERMINISTIC_FACT_ID', `the session fact id ${session.factId} is not the deterministic ${expectedSessionFactId}`);
    }
    factIds.push(expectedSessionFactId);
    const selected = new Set(session.selectedSymbols);
    for (const weight of session.symbolWeights) {
      if (!selected.has(weight.symbol)) {
        pushStructural('WEIGHT_WITHOUT_SELECTION', `the symbol ${weight.symbol} carries a weight but is not selected`);
      }
      if (!Number.isInteger(weight.weightPpm) || weight.weightPpm < 0) {
        pushStructural('MALFORMED_WEIGHT', `the weight of ${weight.symbol} is not a non-negative integer ppm`);
      }
    }
    for (const symbol of selected) {
      if (!session.symbolWeights.some((weight) => weight.symbol === symbol)) {
        pushStructural('SELECTION_WITHOUT_WEIGHT', `the selected symbol ${symbol} carries no weight`);
      }
    }
    const factSymbols = new Set(session.facts.map((fact) => fact.symbol));
    for (const fact of session.facts) {
      factIds.push(fact.factId);
      facts.push(...validateFact(fact, session, bundle.fixtureId));
    }
    for (const symbol of selected) {
      if (!factSymbols.has(symbol)) {
        facts.push({
          kind: 'MISSING_FACT',
          symbol,
          sessionIndex: session.sessionIndex,
          detail: 'the selected symbol carries no fact for this session',
        });
      }
    }
  });

  // A duplicate action id is NOT a structural failure: an exact duplicate is idempotent
  // and a conflicting one fails closed at RUN time. The engine owns that decision.
  for (const action of bundle.companyActions) {
    factIds.push(action.factId);
    if (action.factId !== companyActionFactIdOf(bundle.fixtureId, action.actionId)) {
      pushStructural(
        'NON_DETERMINISTIC_FACT_ID',
        `the company action ${action.actionId} carries a non-canonical factId`,
      );
    }
    facts.push(...validateCompanyAction(action));
  }

  return {
    ok: structural.length === 0,
    structural,
    facts,
    canonicalSessionCount: bundle.sessions.filter((session) => session.isCanonicalSession).length,
    sessionCount: bundle.sessions.length,
    symbolCount: bundle.symbols.length,
    factIds: [...new Set(factIds)].sort(),
  };
}

/** Is the fact of this symbol of this session blocked? */
export function isFactBlocked(
  validation: ElgE1FixtureValidation,
  symbol: string,
  sessionIndex: number,
): boolean {
  return validation.facts.some(
    (issue) => issue.symbol === symbol && issue.sessionIndex === sessionIndex,
  );
}

/** The basis points of a cost slice. */
export function costBpsOf(costSliceId: ElgE1CostSliceId): number {
  return ELG_E1_COST_SLICE_BPS[costSliceId];
}

/** The canonical manifest of one bundle. */
export function buildFixtureManifest(
  bundle: ElgE1FixtureBundle,
  files: readonly { path: string; bytes: number; sha256: string }[],
): {
  schemaVersion: 'fams.elg-e1.fixture-manifest.v1';
  fixtureId: string;
  files: { path: string; bytes: number; sha256: string }[];
  sessionCount: number;
  canonicalSessionCount: number;
  symbolCount: number;
  companyActionCount: number;
  fixtureSha256: string;
} {
  return {
    schemaVersion: 'fams.elg-e1.fixture-manifest.v1',
    fixtureId: bundle.fixtureId,
    files: [...files].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0)),
    sessionCount: bundle.sessions.length,
    canonicalSessionCount: bundle.sessions.filter((session) => session.isCanonicalSession).length,
    symbolCount: bundle.symbols.length,
    companyActionCount: bundle.companyActions.length,
    fixtureSha256: sha256OfText(bundle.fixtureId),
  };
}
