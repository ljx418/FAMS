/**
 * ELG-PHASE41 — the producer runner of the date-rule model.
 *
 * The runner drives the forked session transition of the new model. The genesis, the event
 * order, the atomic resolution, the working state and the state digest are the ACCEPTED
 * ones: the runner only adds the date-rule map that the forked session and decision layers
 * consume.
 *
 * The runner never writes to the repository and never touches a business path. It returns
 * the canonical journal, the final projected state and the per-session close digests.
 */

import {
  E3Event,
  E3Fixture,
  E3ProjectedState,
  E3SessionClose,
} from '../../shared-v3/types.js';
import {
  E3Working,
  e3InitialWorking,
  e3ProjectState,
  e3StateDigest,
} from '../../engine-v3/projector.js';
import { e3EmitGenesis, e3RunSession, Phase41SessionRuleMap } from './session.js';
export type { Phase41SessionRuleMap };

/** The result of one arm run. */
export interface Phase41RunResult {
  readonly fixtureId: string;
  readonly armId: string;
  readonly cellId: string;
  readonly journal: {
    readonly fixtureId: string;
    readonly sessionCount: number;
    readonly eventCount: number;
    readonly events: readonly E3Event[];
  };
  readonly finalState: E3ProjectedState;
  readonly sessionCloses: readonly E3SessionClose[];
  readonly sessionStateSha256s: readonly string[];
}

/** Run one fixture under the date rules. */
export function phase41RunFixture(
  fixture: E3Fixture,
  rulesBySession: Phase41SessionRuleMap,
): Phase41RunResult {
  const work: E3Working = e3InitialWorking(fixture);
  e3EmitGenesis(work, fixture);
  for (const session of fixture.sessions) {
    e3RunSession(work, fixture, session, rulesBySession);
  }
  const finalState = e3ProjectState(work);
  const sessionStateSha256s = work.sessionCloses.map((close) => close.preCloseStateSha256);
  return {
    fixtureId: fixture.fixtureId,
    armId: fixture.armId,
    cellId: fixture.cellId,
    journal: {
      fixtureId: fixture.fixtureId,
      sessionCount: fixture.sessions.length,
      eventCount: work.events.length,
      events: work.events,
    },
    finalState,
    sessionCloses: work.sessionCloses,
    sessionStateSha256s,
  };
}

/** The digest of the final state of one arm run. */
export function phase41FinalStateDigest(state: E3ProjectedState): string {
  return e3StateDigest(state);
}
