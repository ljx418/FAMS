import { buildTechnicalState } from '../../adaptive/state-machine.js';

type Level = { date: string; close: number };

/**
 * Find a pre-decision point where the frozen U3 result no longer depends on
 * the unobserved initial state. Inputs must have passed source and calendar admission.
 * This proves a state anchor; it never substitutes a state or changes the plan.
 */
export function proveTechnicalWarmup(decisionAt: string, expectedPriorSessions: readonly string[], history: readonly Level[]) {
  if (history.length !== expectedPriorSessions.length || history.length < 200 ||
      history.some((row, i) => row.date !== expectedPriorSessions[i] || row.date >= decisionAt ||
        (i > 0 && history[i - 1]!.date >= row.date) || !Number.isFinite(row.close) || row.close <= 0)) {
    throw new Error('C1T_U3_WARMUP_HISTORY_INCOMPLETE');
  }
  const states = buildTechnicalState([...history], history.map(row => row.date));
  let run = 0;
  let previous: typeof states[number]['desired'] | undefined;
  for (const state of states) {
    // The default RED emitted before a full signal window is not proof of convergence.
    if (state.trendOK === null || state.volOK === null) continue;
    run = state.desired === previous ? run + 1 : 1;
    previous = state.desired;
    // RED is immediate. AMBER needs up to 5 observations from RED; GREEN needs
    // up to 5 for each of RED->AMBER->GREEN. At the end the pending counter is
    // zero regardless of the incoming state/counter. Future transitions agree.
    const minimum = state.desired === 'RED' ? 1 : state.desired === 'AMBER' ? 5 : 10;
    if (run >= minimum) return { anchorDate: state.date, state: state.desired, consecutiveDesired: minimum, priorSessions: history.length };
  }
  throw new Error('C1T_U3_WARMUP_ANCHOR_UNPROVED');
}
