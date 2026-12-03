/**
 * ELG-PHASE41-INPUT-ADMISSION — the request surface of the gate.
 *
 * This module owns two things and nothing else:
 *
 *   the DEPENDENCY EXPANSION, which derives the exact dependency set of one request from
 *   the frozen profile and from the request window, and
 *   the UNEXECUTED SYNTHETIC REQUEST, which validates one pinned fixture against the
 *   ACCEPTED `V3_FIXTURE_SCHEMA` validator and stops there.
 *
 * It never executes a fixture, never calls an engine, never produces a NAV, a journal, a
 * fill, a position or a return. The synthetic request it returns is a REQUEST, not a run.
 *
 * The expansion computes the key count with an integer formula BEFORE it allocates a
 * dependency array, so a whole pool can never be held in memory and a denominator can
 * never shrink silently.
 */

import {
  e3CanonicalDigest,
  e3CanonicalJson,
} from '../shared-v3/canonical.js';

import {
  V3_FIXTURE_SCHEMA,
  v3ValidateClosed,
} from '../verifier-v3/schemas.js';

import {
  AdmissionAxis,
  DependencyUsage,
  EXECUTION_AXES,
  EvidenceRef,
  FROZEN_FIXTURE_SHA256,
  HistoricalAdmissionRequest,
  MAX_DEPENDENCY_KEYS,
  ParseOutcome,
  dependencyKeyOf,
  digestOfBytes,
  referenceAxesOf,
  shanghaiDateOfInstant,
  signalAxesOf,
} from './contracts.js';

/* -------------------------------------------------------------------- the specs */

/** One derived dependency key of one request. */
export interface DependencySpec {
  dependencyKey: string;
  axis: AdmissionAxis;
  symbol: string | null;
  sessionDate: string | null;
  actionKey: string | null;
  usage: DependencyUsage;
}

/** The outcome of one dependency expansion. */
export type ExpansionOutcome =
  | { readonly ok: true; readonly specs: readonly DependencySpec[]; readonly keyCount: number }
  | { readonly ok: false; readonly code: 'REQUEST_TOO_LARGE'; readonly keyCount: number };

/** The window of one request, derived from the request and never from the caller. */
export interface RequestWindow {
  startSession: string;
  endSession: string;
}

/** The listed corporate action event of the trusted evidence. */
export interface ListedActionEvent {
  symbol: string;
  actionKey: string;
}

/**
 * The window of one historical request.
 *
 * The start is the first declared signal session, or the execution session when the
 * caller declares no warm-up session. The end is always the execution session.
 */
export function windowOf(request: HistoricalAdmissionRequest): RequestWindow {
  const startSession =
    request.signalSessions.length > 0 ? (request.signalSessions[0] as string) : request.executionSession;
  return { startSession, endSession: request.executionSession };
}

/** The number of calendar years that one request's company action coverage spans. */
export function coverageYearCount(request: HistoricalAdmissionRequest): number {
  const window = windowOf(request);
  const startYear = Number(window.startSession.slice(0, 4));
  const endYear = Number(window.endSession.slice(0, 4));
  return endYear - startYear + 1;
}

/**
 * The number of dependency keys one request expands to.
 *
 * The formula is an integer expression over the lengths of the request. It is computed
 * before any array is allocated.
 */
export function dependencyKeyCount(
  request: HistoricalAdmissionRequest,
  eventCount = 0,
): number {
  const profile = request.profile;
  const symbols = request.symbols.length;
  const sessions = request.signalSessions.length;
  const signalKeys = signalAxesOf(profile).length * symbols * sessions;
  const executionKeys = EXECUTION_AXES.length * symbols;
  const calendarKeys = sessions + 1;
  const benchmarkKeys = referenceAxesOf(profile).length * (sessions + 1);
  const coverageKeys = symbols * coverageYearCount(request);
  return signalKeys + executionKeys + calendarKeys + benchmarkKeys + coverageKeys + eventCount;
}

/**
 * Expand one historical request into its exact dependency set.
 *
 * The axes, the symbols, the sessions, the usages and the action coverage keys are all
 * derived from the frozen profile and from the request window. The caller can neither
 * delete an inconvenient key nor add one.
 */
export function expandDependencies(
  request: HistoricalAdmissionRequest,
  events: readonly ListedActionEvent[] = [],
): ExpansionOutcome {
  const profile = request.profile;
  const keyCount = dependencyKeyCount(request, events.length);
  if (keyCount > MAX_DEPENDENCY_KEYS) {
    return { ok: false, code: 'REQUEST_TOO_LARGE', keyCount };
  }
  const window = windowOf(request);
  const tuples: [AdmissionAxis, string | null, string | null, string | null, DependencyUsage][] = [];

  const signalAxes = signalAxesOf(profile);
  for (const axis of signalAxes) {
    for (const symbol of request.symbols) {
      for (const sessionDate of request.signalSessions) {
        tuples.push([axis, symbol, sessionDate, null, 'SIGNAL']);
      }
    }
  }
  for (const axis of EXECUTION_AXES) {
    for (const symbol of request.symbols) {
      tuples.push([axis, symbol, request.executionSession, null, 'EXECUTION']);
    }
  }
  for (const sessionDate of [...request.signalSessions, request.executionSession]) {
    tuples.push(['trading_calendar', null, sessionDate, null, 'REFERENCE']);
    for (const axis of referenceAxesOf(profile)) {
      tuples.push([axis, null, sessionDate, null, 'REFERENCE']);
    }
  }
  const startYear = Number(window.startSession.slice(0, 4));
  const endYear = startYear + coverageYearCount(request) - 1;
  for (const symbol of request.symbols) {
    for (let year = startYear; year <= endYear; year += 1) {
      tuples.push(['company_actions', symbol, null, `COVERAGE:${year}`, 'EXECUTION']);
    }
  }
  for (const event of events) {
    tuples.push(['company_actions', event.symbol, null, `EVENT:${event.actionKey}`, 'EXECUTION']);
  }

  const specs: DependencySpec[] = tuples
    .map((tuple) => ({
      spec: {
        dependencyKey: dependencyKeyOf(tuple[0], tuple[1], tuple[2], tuple[3], tuple[4]),
        axis: tuple[0],
        symbol: tuple[1],
        sessionDate: tuple[2],
        actionKey: tuple[3],
        usage: tuple[4],
      },
      order: canonicalTuple(tuple),
    }))
    .sort((left, right) => (left.order < right.order ? -1 : 1))
    .map((entry) => entry.spec);
  return { ok: true, specs, keyCount };
}

/** The canonical text of one dependency tuple; it fixes the stable output order. */
function canonicalTuple(tuple: readonly (string | null)[]): string {
  return e3CanonicalJson(tuple);
}

/* ---------------------------------------------------------------- the synthetic */

/** The validated and unexecuted synthetic fixture of the manifest. */
export interface ValidatedSyntheticFixture {
  fixtureId: string;
  fixtureSha256: string;
  fixtureInputRef: EvidenceRef;
  fixture: Record<string, unknown>;
}

/**
 * Validate one pinned fixture and produce its UNEXECUTED request.
 *
 * The fixture bytes are verified against the frozen hash, the parsed fixture is verified
 * against the ACCEPTED `V3_FIXTURE_SCHEMA` validator, and the fixture declares its own
 * identity. Nothing else happens here: a valid fixture proves type and request
 * compatibility only. It proves no market fact, no eligibility and no execution.
 */
export function constructUnexecutedSyntheticRequest(
  fixtureId: string,
  fixtureBytes: Buffer,
  fixtureInputRef: EvidenceRef,
): ParseOutcome<ValidatedSyntheticFixture> {
  const expected = FROZEN_FIXTURE_SHA256[fixtureId];
  if (expected === undefined) {
    return { ok: false, errors: [`the fixture ${fixtureId} is not one of the two frozen fixtures`] };
  }
  const actual = digestOfBytes(fixtureBytes);
  if (actual !== expected) {
    return {
      ok: false,
      errors: [`the fixture ${fixtureId} does not match its frozen hash ${expected}`],
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fixtureBytes.toString('utf8'));
  } catch (error) {
    return { ok: false, errors: [`the fixture ${fixtureId} is not JSON: ${String(error)}`] };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, errors: [`the fixture ${fixtureId} is not a closed object`] };
  }
  const validation = v3ValidateClosed(V3_FIXTURE_SCHEMA, parsed);
  if (!validation.ok) {
    return {
      ok: false,
      errors: validation.errors.map((error) => `the fixture ${fixtureId} is invalid: ${error}`),
    };
  }
  const record = parsed as Record<string, unknown>;
  if (record['fixtureId'] !== fixtureId) {
    return {
      ok: false,
      errors: [`the fixture ${fixtureId} declares the identity ${String(record['fixtureId'])}`],
    };
  }
  return {
    ok: true,
    value: {
      fixtureId,
      fixtureSha256: actual,
      fixtureInputRef,
      fixture: record,
    },
  };
}

/* -------------------------------------------------------------- the request use */

/**
 * Check the request against the frozen market time semantics.
 *
 * Every declared signal session is strictly before the execution session, the Shanghai
 * day of the signal cutoff is strictly before the execution session, the cutoff is not
 * later than the review limit, and no declared session is later than the Shanghai day of
 * the cutoff. The check never consults a clock and never consults a trading calendar.
 */
export function checkRequestTimeSemantics(
  request: HistoricalAdmissionRequest,
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  for (const session of request.signalSessions) {
    if (!(session < request.executionSession)) {
      errors.push('every declared signal session must be strictly before the execution session');
    }
  }
  const cutoffDay = shanghaiDateOfInstant(request.signalCutoff);
  if (!(cutoffDay < request.executionSession)) {
    errors.push('the Shanghai day of the signal cutoff must be strictly before the execution session');
  }
  if (Date.parse(request.signalCutoff) > Date.parse(request.asOf)) {
    errors.push('the signal cutoff may not be later than the review limit');
  }
  for (const session of request.signalSessions) {
    if (session > cutoffDay) {
      errors.push('a declared signal session may not be later than the Shanghai day of the cutoff');
    }
  }
  return { ok: errors.length === 0, errors };
}

/** The canonical identity of one admission request. */
export function requestIdentityOf(request: unknown): string {
  return e3CanonicalDigest(request);
}
