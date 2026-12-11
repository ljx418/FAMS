/**
 * ELG-E2 — the conversion of the sealed diagnostic fixtures into the E2 fixture format.
 *
 * The diagnostic fixtures are READ-ONLY vectors from the rejected E1 CODEX_FIX attempt. The
 * conversion binds their exact bytes: every fact carries the SHA-256 of its own content and
 * every session carries the SHA-256 of its session fact. Both the producer and the verifier
 * receive IDENTICAL immutable fixture bytes.
 *
 * Two representation changes are applied and are frozen by the engine contract:
 *
 *   1. the breadth ratios of the diagnostic facts become INTEGER parts per million, because
 *      contract §4 forbids a float in an economic byte;
 *   2. the company actions are partitioned by their ex date: a session carries exactly the
 *      actions whose ex date is that session's date. An action whose ex date is not a
 *      session date is deferred and is never applied.
 */

import { readFileSync } from 'node:fs';

import { canonicalDigest, deterministicId, sha256OfBytes } from './canonical.js';
import {
  E2_FIXTURE_SCHEMA_VERSION,
  E2_INITIAL_CASH_FEN,
  E2Session,
  E2SessionFact,
  E2SymbolFact,
  E2CompanyActionFact,
  E2Fixture,
  E2Initialization,
} from './types.js';

/** The raw diagnostic fixture as it is read from the rejected E1 attempt. */
export interface DiagnosticFixture {
  readonly schemaVersion: string;
  readonly fixtureId: string;
  readonly armId: string;
  readonly cellId: string;
  readonly depthProfileId: string;
  readonly durationPolicyId: string;
  readonly costSliceId: string;
  readonly description: string;
  readonly initialCapitalFen: number;
  readonly symbols: readonly string[];
  readonly companyActions: readonly DiagnosticCompanyAction[];
  readonly sessions: readonly DiagnosticSession[];
}

/** One raw company action of a diagnostic fixture. */
export interface DiagnosticCompanyAction {
  readonly actionId: string;
  readonly symbol: string;
  readonly actionType: 'CASH_DIVIDEND' | 'STOCK_DIVIDEND' | 'SPLIT';
  readonly announcedAt: string;
  readonly recordDate: string | null;
  readonly exDate: string | null;
  readonly payDate: string | null;
  readonly dividendPerShareFen: number | null;
  readonly shareFactorNumerator: number | null;
  readonly shareFactorDenominator: number | null;
}

/** One raw session of a diagnostic fixture. */
export interface DiagnosticSession {
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly isCanonicalSession: boolean;
  readonly sessionCloseAt: string;
  readonly factId: string;
  readonly regime: 'strong' | 'riskOn' | 'recovery' | 'riskOff';
  readonly breadth20: number | null;
  readonly breadth60: number | null;
  readonly selectedSymbols: readonly string[];
  readonly symbolWeights: readonly { readonly symbol: string; readonly weightPpm: number }[];
  readonly facts: readonly Record<string, unknown>[];
}

/** The parts per million of one ratio, rounded half up. */
function ratioToPpm(value: number | null): number | null {
  if (value === null) return null;
  if (!Number.isFinite(value)) return null;
  const scaled = value * 1_000_000;
  return Math.floor(scaled + 0.5);
}

/** The SHA-256 of a raw symbol fact, over the fact content without the digest itself. */
function symbolFactDigest(fact: Record<string, unknown>): string {
  const copy: Record<string, unknown> = { ...fact };
  delete copy['factSha256'];
  return canonicalDigest(copy);
}

/** Convert one raw diagnostic symbol fact into an E2 symbol fact. */
function toSymbolFact(fact: Record<string, unknown>): E2SymbolFact {
  const digest = symbolFactDigest(fact);
  const base = { ...fact, factSha256: digest } as unknown as Record<string, unknown>;
  return {
    factId: String(base['factId']),
    symbol: String(base['symbol']),
    observedAt: String(base['observedAt']),
    effectiveAt: String(base['effectiveAt']),
    grade: base['grade'] as 'A' | 'B' | 'C' | 'U',
    qfqOpenFen: (base['qfqOpenFen'] as number | null) ?? null,
    qfqHighFen: (base['qfqHighFen'] as number | null) ?? null,
    qfqLowFen: (base['qfqLowFen'] as number | null) ?? null,
    qfqCloseFen: (base['qfqCloseFen'] as number | null) ?? null,
    qfqAtr20Fen: (base['qfqAtr20Fen'] as number | null) ?? null,
    rawOpenFen: (base['rawOpenFen'] as number | null) ?? null,
    rawHighFen: (base['rawHighFen'] as number | null) ?? null,
    rawLowFen: (base['rawLowFen'] as number | null) ?? null,
    rawCloseFen: (base['rawCloseFen'] as number | null) ?? null,
    rawVolume: (base['rawVolume'] as number | null) ?? null,
    maxFillQty: (base['maxFillQty'] as number | null) ?? null,
    isSuspended: (base['isSuspended'] as boolean | null) ?? null,
    isSt: (base['isSt'] as boolean | null) ?? null,
    upperLimitFen: (base['upperLimitFen'] as number | null) ?? null,
    lowerLimitFen: (base['lowerLimitFen'] as number | null) ?? null,
    qfqProvenanceId: String(base['qfqProvenanceId']),
    rawProvenanceId: String(base['rawProvenanceId']),
    trendValid: (base['trendValid'] as boolean | null) ?? null,
    factSha256: digest,
  };
}

/** The empty initialization of one cohort: every array is PRESENT and empty. */
export function emptyInitialization(): E2Initialization {
  return {
    initialCashFen: E2_INITIAL_CASH_FEN,
    orders: [],
    reservations: [],
    attempts: [],
    fills: [],
    lots: [],
    chains: [],
    receivables: [],
    liabilities: [],
    appliedActions: [],
    positionPolicies: [],
    riskStates: [],
  };
}

/** Convert one diagnostic fixture file into an E2 fixture. */
export function convertDiagnosticFixture(
  absolutePath: string,
  repositoryRelativePath: string,
): E2Fixture {
  const bytes = readFileSync(absolutePath);
  const raw = JSON.parse(bytes.toString('utf8')) as DiagnosticFixture;
  const sourceFixtureSha256 = sha256OfBytes(bytes);

  const sessions: E2Session[] = raw.sessions.map((session) => {
    const sessionFactBase = {
      factId: session.factId,
      sessionIndex: session.sessionIndex,
      sessionDate: session.sessionDate,
      sessionCloseAt: session.sessionCloseAt,
      isCanonicalSession: session.isCanonicalSession,
      regime: session.regime,
      breadth20Ppm: ratioToPpm(session.breadth20),
      breadth60Ppm: ratioToPpm(session.breadth60),
      selectedSymbols: [...session.selectedSymbols],
      symbolWeights: session.symbolWeights.map((weight) => ({
        symbol: weight.symbol,
        weightPpm: weight.weightPpm,
      })),
    };
    const sessionFact: E2SessionFact = {
      ...sessionFactBase,
      factSha256: canonicalDigest(sessionFactBase),
    };
    const companyActionFacts: E2CompanyActionFact[] = raw.companyActions
      .filter((action) => action.exDate === session.sessionDate)
      .map((action) => {
        const base = {
          factId: `fact|${raw.fixtureId}|${action.actionId}|${session.sessionDate}`,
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
        };
        return { ...base, factSha256: canonicalDigest(base) };
      });
    return {
      sessionIndex: session.sessionIndex,
      sessionDate: session.sessionDate,
      isCanonicalSession: session.isCanonicalSession,
      sessionCloseAt: session.sessionCloseAt,
      sessionFact,
      symbolFacts: session.facts.map((fact) => toSymbolFact(fact)),
      companyActionFacts,
      expectedVectorId: deterministicId([
        'expected-vector',
        raw.fixtureId,
        sourceFixtureSha256,
        session.sessionIndex,
      ]),
    };
  });

  const fixtureBase = {
    schemaVersion: E2_FIXTURE_SCHEMA_VERSION,
    fixtureId: raw.fixtureId,
    sourceFixturePath: repositoryRelativePath,
    sourceFixtureSha256,
    armId: raw.armId,
    cellId: raw.cellId,
    depthProfileId: raw.depthProfileId,
    durationPolicyId: raw.durationPolicyId,
    costSliceId: raw.costSliceId,
    initialization: emptyInitialization(),
    sessions: sessions.map((session) => ({
      ...session,
      expectedVectorId: deterministicId([
        'expected-vector',
        raw.fixtureId,
        sourceFixtureSha256,
        session.sessionIndex,
      ]),
    })),
  };
  return fixtureBase as E2Fixture;
}
