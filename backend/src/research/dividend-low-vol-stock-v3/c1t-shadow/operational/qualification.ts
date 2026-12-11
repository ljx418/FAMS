/**
 * DLV3 C1-T operational shadow — the session qualification and the forward gate.
 *
 * A DATE COUNTS ONCE. Four rows of the same date are one session.
 *
 * The state is DERIVED. The caller cannot pass it in and cannot override it: a session
 * qualifies only when ALL of the following hold:
 *
 *   - the session is closed and its facts are complete;
 *   - the applicable prediction receipt is strictly before 09:15 of that session;
 *   - the PIT set, the exact set, the trade state, the corporate actions and both
 *     benchmarks are complete;
 *   - the ledger conserves to the fen;
 *   - there is no identity drift, no lease loss, no reconciliation failure and no breaker.
 *
 * THE BREAKERS ARE COMPUTED, NOT INJECTED. Three of them come from the NAV series itself:
 *
 *   - `shadow_drawdown_above_5pct`: the drawdown from the running peak is worse than 5%;
 *   - `cumulative_return_below_minus_3pct`: the cumulative return is worse than -3%;
 *   - `two_consecutive_missing_snapshots`: two sessions in a row have no snapshot.
 *
 * A bootstrap, a historical or an unknown session never counts as a forward session, and a
 * paused, a drifted and a not-qualified session never counts either.
 */

import {
  C1T_MINIMUM_FORWARD_SESSIONS, C1T_PREFERRED_FORWARD_SESSIONS,
  type C1TBreakerCode, type C1TProvenance, type C1TSessionState,
} from './contracts.js';
import { canonicalJson, economicHash } from './identity.js';

/** The thresholds of the controller breakers. They are FROZEN. */
export const C1T_DRAWDOWN_BREAKER_BPS = 500;
export const C1T_CUMULATIVE_RETURN_BREAKER_BPS = -300;
export const C1T_MISSING_SNAPSHOT_STREAK = 2;

/** One point of the NAV series. A missing snapshot is PRESENT = false. */
export interface NavSeriesPoint {
  readonly tradingDate: string;
  /** the NAV of the session; zero when the snapshot is missing */
  readonly navFen: number;
  /** whether the session produced a snapshot at all */
  readonly present: boolean;
}

/** The facts of the session that is qualified. */
export interface SessionQualificationFacts {
  readonly strategyVersion: string;
  readonly tradingDate: string;
  readonly revision: number;
  readonly provenance: C1TProvenance;
  readonly closed: boolean;
  readonly factsComplete: boolean;
  readonly receiptBeforeDeadline: boolean;
  readonly ledgerConserved: boolean;
  readonly identityStable: boolean;
  readonly leaseHeld: boolean;
  readonly reconciled: boolean;
  /** the drift flag of the revision */
  readonly drift: boolean;
  /** the breakers OBSERVED in the session itself (a cap breach, an identity drift, ...) */
  readonly observedBreakers: readonly C1TBreakerCode[];
}

export interface SessionQualificationInput {
  readonly session: SessionQualificationFacts;
  /** the NAV series, oldest first. It INCLUDES the session that is qualified. */
  readonly navSeries: readonly NavSeriesPoint[];
}

export interface SessionQualification {
  readonly qualificationId: string;
  readonly strategyVersion: string;
  readonly tradingDate: string;
  readonly revision: number;
  readonly state: C1TSessionState;
  readonly forward: boolean;
  readonly reasons: readonly string[];
  readonly breakers: readonly C1TBreakerCode[];
  readonly inputHash: string;
  readonly qualificationJson: string;
}

/**
 * The breakers that are COMPUTED from the NAV series.
 *
 * The series is the evidence: the drawdown from the running peak, the cumulative return
 * from the first present snapshot and the streak of missing snapshots.
 */
export function computeSeriesBreakers(navSeries: readonly NavSeriesPoint[]): C1TBreakerCode[] {
  const breakers: C1TBreakerCode[] = [];
  const present = navSeries.filter((point) => point.present && point.navFen > 0);
  if (present.length > 0) {
    let peak = present[0]!.navFen;
    for (const point of present) {
      if (point.navFen > peak) peak = point.navFen;
      const drawdownBps = peak === 0 ? 0 : Math.round(((peak - point.navFen) * 10_000) / peak);
      if (drawdownBps > C1T_DRAWDOWN_BREAKER_BPS) {
        breakers.push('shadow_drawdown_above_5pct');
        break;
      }
    }
    const first = present[0]!.navFen;
    const last = present.at(-1)!.navFen;
    const cumulativeBps = first === 0 ? 0 : Math.round(((last - first) * 10_000) / first);
    if (cumulativeBps < C1T_CUMULATIVE_RETURN_BREAKER_BPS) {
      breakers.push('cumulative_return_below_minus_3pct');
    }
  }
  let streak = 0;
  for (const point of navSeries) {
    if (point.present) {
      streak = 0;
      continue;
    }
    streak += 1;
    if (streak >= C1T_MISSING_SNAPSHOT_STREAK) {
      breakers.push('two_consecutive_missing_snapshots');
      break;
    }
  }
  return [...new Set(breakers)].sort();
}

/** Qualify one session. */
export function qualifySession(input: SessionQualificationInput): SessionQualification {
  const session = input.session;
  const reasons: string[] = [];
  if (!session.closed) reasons.push('session_not_closed');
  if (!session.factsComplete) reasons.push('facts_incomplete');
  if (!session.receiptBeforeDeadline) reasons.push('prediction_receipt_after_deadline');
  if (!session.ledgerConserved) reasons.push('ledger_not_conserved');
  if (!session.identityStable) reasons.push('identity_drift');
  if (!session.leaseHeld) reasons.push('lease_lost');
  if (!session.reconciled) reasons.push('reconciliation_failed');
  for (const breaker of session.observedBreakers) reasons.push(`breaker_${breaker}`);
  if (session.drift) reasons.push('drift');

  const computedBreakers = computeSeriesBreakers(input.navSeries);
  for (const breaker of computedBreakers) reasons.push(`breaker_${breaker}`);
  if (session.provenance !== 'forward') reasons.push(`provenance_${session.provenance}`);

  const breakers = [...new Set([...session.observedBreakers, ...computedBreakers])].sort();
  // The state is DERIVED. A caller cannot pass it in.
  const state: C1TSessionState = breakers.length > 0 ? 'paused'
    : session.drift ? 'drift'
      : reasons.length === 0 ? 'qualified' : 'not_qualified';
  // A paused, a drifted and a not-qualified session NEVER count as forward.
  const forward = session.provenance === 'forward' && state === 'qualified';
  if (session.provenance === 'forward' && !forward) reasons.push('state_not_qualified');

  const inputHash = economicHash({ session, navSeries: input.navSeries, state, breakers });
  const body = {
    qualificationId: `qualification-${inputHash.slice(0, 24)}`,
    strategyVersion: session.strategyVersion,
    tradingDate: session.tradingDate,
    revision: session.revision,
    state,
    forward,
    reasons: [...new Set(reasons)].sort(),
    breakers,
    inputHash,
  };
  return { ...body, qualificationJson: canonicalJson(body) };
}

export interface ForwardGate {
  readonly distinctQualifiedSessions: number;
  readonly minimumReached: boolean;
  readonly preferred: boolean;
  readonly minimum: number;
  readonly preferredMinimum: number;
  readonly sessions: readonly string[];
}

/**
 * The forward gate.
 *
 * A DATE COUNTS ONCE: the distinct qualified forward dates are counted, not the rows.
 */
export function forwardGate(qualifications: readonly SessionQualification[]): ForwardGate {
  const sessions = [...new Set(
    qualifications
      .filter((qualification) => qualification.state === 'qualified' && qualification.forward)
      .map((qualification) => qualification.tradingDate),
  )].sort();
  return {
    distinctQualifiedSessions: sessions.length,
    minimumReached: sessions.length >= C1T_MINIMUM_FORWARD_SESSIONS,
    preferred: sessions.length >= C1T_PREFERRED_FORWARD_SESSIONS,
    minimum: C1T_MINIMUM_FORWARD_SESSIONS,
    preferredMinimum: C1T_PREFERRED_FORWARD_SESSIONS,
    sessions,
  };
}
