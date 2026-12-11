/**
 * ELG-E1V — the observer.
 *
 * The observer is the ONLY component that talks to the immutable engine. It calls
 * `reduceSession()` EXACTLY ONCE per input row, in order, and captures the returned
 * complete state immediately after every call. It never uses `runBundle()` and never
 * reconstructs an observed state from a published artifact.
 *
 * Before and after every call the observer proves that the deep canonical digest of the
 * input state is unchanged: the reducer is a pure transition and the observer is the proof.
 */

import { canonicalDigest } from './canonical.js';
import { validateFixtureBundle } from '../engine/fixtures.js';
import { initialEngineState, reduceSession } from '../engine/reducer.js';
import type { ElgE1FixtureValidation } from '../engine/fixtures.js';
import type {
  ElgE1EngineState,
  ElgE1Event,
  ElgE1FixtureBundle,
} from '../engine/types.js';

/** One observed session boundary. */
export interface ElgE1vObservedSession {
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly isCanonicalSession: boolean;
  /** the deep canonical digest of the input state before the call */
  readonly inputDigestBefore: string;
  /** the deep canonical digest of the input state after the call */
  readonly inputDigestAfter: string;
  /** the complete engine state captured immediately after the call */
  readonly state: ElgE1EngineState;
  /** the engine events this session produced */
  readonly newEvents: ElgE1Event[];
}

/** The complete observation of one fixture. */
export interface ElgE1vObservation {
  readonly bundle: ElgE1FixtureBundle;
  readonly validation: ElgE1FixtureValidation;
  readonly sessions: ElgE1vObservedSession[];
  /** every input state kept its deep canonical digest */
  readonly inputStateUnchanged: boolean;
  /** the session indices whose input digest changed */
  readonly mutatedInputSessionIndices: number[];
}

/** The deep canonical digest of an engine state. */
export function engineStateDigest(state: ElgE1EngineState): string {
  return canonicalDigest(state);
}

/**
 * Observe one fixture session by session.
 *
 * The observer is deliberately the only place that calls the reducer: the independent
 * replay never calls it and never trusts an event without comparing it with the observed
 * boundary.
 */
export function observeFixture(bundle: ElgE1FixtureBundle): ElgE1vObservation {
  const validation = validateFixtureBundle(bundle);
  let state = initialEngineState(bundle);
  const sessions: ElgE1vObservedSession[] = [];
  const mutatedInputSessionIndices: number[] = [];
  for (let sessionIndex = 0; sessionIndex < bundle.sessions.length; sessionIndex += 1) {
    const session = bundle.sessions[sessionIndex]!;
    const inputDigestBefore = engineStateDigest(state);
    const previousEventCount = state.events.length;
    const next = reduceSession(state, bundle, sessionIndex, validation);
    const inputDigestAfter = engineStateDigest(state);
    if (inputDigestBefore !== inputDigestAfter) {
      mutatedInputSessionIndices.push(sessionIndex);
    }
    sessions.push({
      sessionIndex,
      sessionDate: session.sessionDate,
      isCanonicalSession: session.isCanonicalSession,
      inputDigestBefore,
      inputDigestAfter,
      state: next,
      newEvents: next.events.slice(previousEventCount),
    });
    state = next;
  }
  return {
    bundle,
    validation,
    sessions,
    inputStateUnchanged: mutatedInputSessionIndices.length === 0,
    mutatedInputSessionIndices,
  };
}
