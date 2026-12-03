/**
 * ELG-E2 — the verifier's public surface.
 *
 * The verifier answers one question: does the observed journal of one fixture equal the
 * journal that the sealed facts REQUIRE? It answers it twice: once by deriving the expected
 * events from the facts, and once by replaying the observed journal through an independent
 * projector that checks every equation.
 */

import { verifierCanonicalDigest, verifierCanonicalJson } from './canonical.js';
import { VEvent, VFixture, VProjectedState } from './types.js';
import { vDeriveJournal } from './derive.js';
import { VReplayResult, vReplayJournal } from './replay.js';

export * from './canonical.js';
export * from './types.js';
export * from './economics.js';
export * from './state.js';
export * from './derive.js';
export * from './replay.js';
export * from './closed-schemas.js';
export * from './source-guard.js';
export * from './publication.js';

/** One verification check. */
export interface E2VerificationCheck {
  readonly checkId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** The result of the verification of one fixture. */
export interface E2VerificationResult {
  readonly fixtureId: string;
  readonly ok: boolean;
  readonly checks: readonly E2VerificationCheck[];
  readonly failedCheckIds: readonly string[];
  readonly expectedEventCount: number;
  readonly observedEventCount: number;
  readonly verifiedBoundaryCount: number;
  readonly firstDivergentSequence: number | null;
  readonly expectedJournalSha256: string;
  readonly observedJournalSha256: string;
  readonly derivedStateSha256: string;
  readonly observedStateSha256: string;
  readonly replay: VReplayResult;
}

/** One hand vector of the fixture manifest. */
export interface E2HandVector {
  readonly fixtureId?: string;
  readonly sessionIndex: number;
  readonly expectedEventKinds: readonly string[];
  readonly expectedEventIds: readonly string[];
  readonly expectedEventCount: number;
  readonly expectedPreCloseStateSha256: string;
  readonly expectedOrderCount?: number;
  readonly expectedFillCount?: number;
  readonly expectedLotCount?: number;
  readonly expectedEventId?: string;
}

/** Verify the observed journal of one fixture against the sealed facts. */
export function verifyE2Fixture(
  fixture: VFixture,
  observedEvents: readonly VEvent[],
  observedState: VProjectedState | null,
  handVectors: readonly E2HandVector[] = [],
): E2VerificationResult {
  const checks: E2VerificationCheck[] = [];
  const add = (checkId: string, name: string, ok: boolean, detail: string): void => {
    checks.push({ checkId, name, ok, detail });
  };

  const derived = vDeriveJournal(fixture);
  const expectedEvents = derived.events;

  // ---- 1. the event count and the order --------------------------------------------------
  const countOk = expectedEvents.length === observedEvents.length;
  add(
    'E2-VF-01',
    'the observed journal has the expected number of events',
    countOk,
    countOk
      ? `the journal carries ${observedEvents.length} events`
      : `the journal carries ${observedEvents.length} events instead of ${expectedEvents.length}`,
  );

  // ---- 2. the event-by-event comparison ---------------------------------------------------
  let firstDivergentSequence: number | null = null;
  const divergences: string[] = [];
  let boundaryCount = 0;
  for (let index = 0; index < Math.max(expectedEvents.length, observedEvents.length); index += 1) {
    const expected = expectedEvents[index];
    const observed = observedEvents[index];
    if (expected === undefined || observed === undefined) {
      divergences.push(`the sequence ${index} is missing on one side`);
      if (firstDivergentSequence === null) firstDivergentSequence = index;
      continue;
    }
    if (expected.kind !== observed.kind) {
      divergences.push(`the sequence ${index} is ${observed.kind} instead of ${expected.kind}`);
      if (firstDivergentSequence === null) firstDivergentSequence = index;
      continue;
    }
    if (expected.eventId !== observed.eventId) {
      divergences.push(`the event identifier of the sequence ${index} differs`);
      if (firstDivergentSequence === null) firstDivergentSequence = index;
      continue;
    }
    if (expected.eventSha256 !== observed.eventSha256) {
      divergences.push(`the event hash of the sequence ${index} differs`);
      if (firstDivergentSequence === null) firstDivergentSequence = index;
      continue;
    }
    if (verifierCanonicalJson(expected.payload) !== verifierCanonicalJson(observed.payload)) {
      divergences.push(`the payload of the sequence ${index} differs`);
      if (firstDivergentSequence === null) firstDivergentSequence = index;
      continue;
    }
    if (expected.kind === 'SESSION_CLOSED') boundaryCount += 1;
  }
  add(
    'E2-VF-02',
    'every expected event is observed with the exact kind, identifier, hash and payload',
    divergences.length === 0,
    divergences.length === 0
      ? `the ${expectedEvents.length} derived events match the observation exactly`
      : divergences.slice(0, 5).join('; '),
  );

  // ---- 3. the independent replay ------------------------------------------------------------
  const replay = vReplayJournal(fixture, observedEvents);
  for (const check of replay.checks) {
    add(check.checkId, check.name, check.ok, check.detail);
  }

  // ---- 4. the final state ---------------------------------------------------------------------
  const derivedStateSha256 = verifierCanonicalDigest(derived.state);
  const observedStateSha256 =
    observedState === null ? '' : verifierCanonicalDigest(observedState);
  const stateOk =
    observedState !== null && verifierCanonicalJson(derived.state) === verifierCanonicalJson(observedState);
  add(
    'E2-VF-03',
    'the observed final state equals the independently projected final state',
    stateOk,
    stateOk
      ? 'the final state matches exactly'
      : 'the final state differs from the independently projected final state',
  );

  // ---- 5. the hand vectors ---------------------------------------------------------------------
  const handFailures: string[] = [];
  for (const vector of handVectors) {
    const sessionEvents = expectedEvents.filter(
      (event) => event.sessionIndex === vector.sessionIndex,
    );
    const kinds = sessionEvents.map((event) => event.kind);
    const ids = sessionEvents.map((event) => event.eventId);
    if (kinds.length !== vector.expectedEventCount) {
      handFailures.push(
        `the session ${vector.sessionIndex} carries ${kinds.length} events instead of ${vector.expectedEventCount}`,
      );
    }
    if (verifierCanonicalJson(kinds) !== verifierCanonicalJson(vector.expectedEventKinds)) {
      handFailures.push(`the event kinds of the session ${vector.sessionIndex} differ`);
    }
    if (verifierCanonicalJson(ids) !== verifierCanonicalJson(vector.expectedEventIds)) {
      handFailures.push(`the event identifiers of the session ${vector.sessionIndex} differ`);
    }
    const close = sessionEvents.find((event) => event.kind === 'SESSION_CLOSED');
    if (close === undefined) {
      handFailures.push(`the session ${vector.sessionIndex} carries no close event`);
    } else {
      if (close.payload['preCloseStateSha256'] !== vector.expectedPreCloseStateSha256) {
        handFailures.push(`the pre-close state digest of the session ${vector.sessionIndex} differs`);
      }
      if (
        vector.expectedEventId !== undefined &&
        close.eventId !== vector.expectedEventId
      ) {
        handFailures.push(`the close event identifier of the session ${vector.sessionIndex} differs`);
      }
    }
    // The integer deltas are counted over the derived events up to the session.
    const upTo = expectedEvents.filter((event) => event.sessionIndex <= vector.sessionIndex);
    const orderCount = upTo.filter((event) => event.kind === 'ORDER_CREATED').length;
    const fillCount = upTo.filter(
      (event) => event.kind === 'BUY_FILL_APPLIED' || event.kind === 'SELL_FILL_APPLIED',
    ).length;
    const lotCount = upTo.filter((event) => event.kind === 'BUY_FILL_APPLIED').length;
    if (vector.expectedOrderCount !== undefined && vector.expectedOrderCount !== orderCount) {
      handFailures.push(
        `the order delta of the session ${vector.sessionIndex} is ${orderCount} instead of ${vector.expectedOrderCount}`,
      );
    }
    if (vector.expectedFillCount !== undefined && vector.expectedFillCount !== fillCount) {
      handFailures.push(
        `the fill delta of the session ${vector.sessionIndex} is ${fillCount} instead of ${vector.expectedFillCount}`,
      );
    }
    if (vector.expectedLotCount !== undefined && vector.expectedLotCount !== lotCount) {
      handFailures.push(
        `the lot delta of the session ${vector.sessionIndex} is ${lotCount} instead of ${vector.expectedLotCount}`,
      );
    }
  }
  add(
    'E2-VF-04',
    'the hand vectors of the fixture manifest are reproduced',
    handFailures.length === 0,
    handFailures.length === 0
      ? `the ${handVectors.length} hand vectors are reproduced exactly`
      : handFailures.join('; '),
  );

  const failedCheckIds = checks.filter((check) => !check.ok).map((check) => check.checkId);
  return {
    fixtureId: fixture.fixtureId,
    ok: failedCheckIds.length === 0,
    checks,
    failedCheckIds,
    expectedEventCount: expectedEvents.length,
    observedEventCount: observedEvents.length,
    verifiedBoundaryCount: boundaryCount,
    firstDivergentSequence,
    expectedJournalSha256: verifierCanonicalDigest(expectedEvents),
    observedJournalSha256: verifierCanonicalDigest(observedEvents),
    derivedStateSha256,
    observedStateSha256,
    replay,
  };
}
