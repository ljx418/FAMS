/**
 * ELG-E2 — the producer's run.
 *
 * The run is a pure function of the fixture: the same fixture bytes always produce the
 * same journal, the same projected state and the same per-session digests.
 */

import { canonicalDigest } from './canonical.js';
import { E2Event, E2Fixture, E2ProjectedState } from './types.js';
import { E2Working, e2ProjectState, emit, initialWorking } from './engine.js';
import { runSession } from './session.js';

/** The result of one producer run. */
export interface E2RunResult {
  readonly fixture: E2Fixture;
  readonly events: readonly E2Event[];
  readonly finalState: E2ProjectedState;
  readonly sessionStateSha256s: readonly string[];
}

/** The run of one fixture. */
export function e2RunFixture(fixture: E2Fixture): E2RunResult {
  const work: E2Working = initialWorking(fixture);
  const firstSession = fixture.sessions[0];

  // ---- genesis -------------------------------------------------------------------------------
  emit(
    work,
    'ENGINE_INITIALIZED',
    0,
    firstSession === undefined ? '' : firstSession.sessionDate,
    [],
    {
      initialization: fixture.initialization,
      initializationSha256: canonicalDigest(fixture.initialization),
    },
  );
  work.availableCashFen = fixture.initialization.initialCashFen;
  for (const lot of fixture.initialization.lots) work.lots.set(lot.lotId, lot);
  for (const order of fixture.initialization.orders) work.orders.set(order.orderId, order);
  for (const reservation of fixture.initialization.reservations) {
    work.reservations.set(reservation.reservationId, reservation);
  }
  for (const attempt of fixture.initialization.attempts) work.attempts.set(attempt.attemptId, attempt);
  for (const fill of fixture.initialization.fills) work.fills.set(fill.fillId, fill);
  for (const chain of fixture.initialization.chains) work.chains.set(chain.chainId, chain);
  for (const receivable of fixture.initialization.receivables) {
    work.receivables.set(receivable.receivableId, receivable);
  }
  for (const action of fixture.initialization.appliedActions) {
    work.appliedActions.set(action.actionId, action);
  }
  for (const policy of fixture.initialization.positionPolicies) {
    work.positionPolicies.set(policy.symbol, policy);
  }
  for (const row of fixture.initialization.riskStates) {
    work.riskStates.set(`${row.scopeId}|${row.localOrGlobal}`, row);
  }

  const sessionStateSha256s: string[] = [];
  for (const session of fixture.sessions) {
    runSession(work, fixture, session);
    sessionStateSha256s.push(canonicalDigest(e2ProjectState(work)));
  }

  const finalState = e2ProjectState(work);
  return {
    fixture,
    events: work.events,
    finalState,
    sessionStateSha256s,
  };
}
