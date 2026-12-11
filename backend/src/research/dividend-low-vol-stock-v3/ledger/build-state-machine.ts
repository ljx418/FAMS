/**
 * DLV3-308 — the 40/30/30 build and the fundamental-exit state machine.
 *
 * The frozen protocol splits the build into three phases of 40 %, 30 % and 30 %
 * of the completed target. Every phase RE-CHECKS the complete gate set; a
 * price that merely makes a new low never adds on its own. The second and the
 * third phase each need at least ten trading days after the previous one.
 *
 * The fundamental exit needs TWO consecutive decision months with a failed hard
 * filter, and it records the whole date chain: the first failure, the
 * confirmation, the submission, the first tradable day and the fill or the
 * termination.
 */

import { LedgerError, type TradingSession } from './contracts.js';

/** The frozen build eligibility gates. */
export const BUILD_ELIGIBILITY_GATES = Object.freeze({
  'dividendYieldPercentile3y': 75,
  'valuationScore': 70,
  'dividendQualityScore': 70,
  'lowVolScore': 65,
  'lowZoneScore': 70,
} as const);

export type BuildGateName = keyof typeof BUILD_ELIGIBILITY_GATES;

/** The gates that are re-checked at every phase. */
export const PHASE_RECHECK_GATES = Object.freeze([
  'dividend', 'quality', 'low_vol', 'valuation', 'tradeability', 'cash', 'position_caps',
] as const);

export type PhaseRecheckGate = (typeof PHASE_RECHECK_GATES)[number];

export interface BuildGateValues {
  dividendYieldPercentile3y: number;
  valuationScore: number;
  dividendQualityScore: number;
  lowVolScore: number;
  lowZoneScore: number;
}

export interface PhaseGateState {
  /** the five frozen eligibility gates */
  eligibility: Record<BuildGateName, boolean>;
  /** the seven re-checked gates */
  recheck: Record<PhaseRecheckGate, boolean>;
}

export type BuildPhase = 'build-1' | 'build-2' | 'build-3';

export const BUILD_PHASES: ReadonlyArray<{ phase: BuildPhase; targetWeightFraction: number }> = Object.freeze([
  { phase: 'build-1', targetWeightFraction: 0.4 },
  { phase: 'build-2', targetWeightFraction: 0.3 },
  { phase: 'build-3', targetWeightFraction: 0.3 },
]);

/** The minimum number of trading days between two build phases. */
export const MIN_TRADING_DAYS_BETWEEN_PHASES = 10;

export interface BuildDecision {
  phase: BuildPhase;
  /** the date the phase was reached */
  date: string;
  /** the fraction of the completed target this phase adds */
  targetWeightFraction: number;
  /**
   * The CUMULATIVE share of the completed target once this phase is done:
   * 40 % after build-1, 70 % after build-2 and 100 % after build-3.
   */
  cumulativeTargetFraction: number;
  /** every gate that was re-checked, and its verdict */
  gates: PhaseGateState;
  /** the reason a phase did not advance */
  blockedReason?: string;
}

/** Evaluate the frozen gate set at one decision instant. */
export function evaluateBuildGates(values: BuildGateValues, recheck: Record<PhaseRecheckGate, boolean>): PhaseGateState {
  const eligibility = {
    dividendYieldPercentile3y: values.dividendYieldPercentile3y >= BUILD_ELIGIBILITY_GATES.dividendYieldPercentile3y,
    valuationScore: values.valuationScore >= BUILD_ELIGIBILITY_GATES.valuationScore,
    dividendQualityScore: values.dividendQualityScore >= BUILD_ELIGIBILITY_GATES.dividendQualityScore,
    lowVolScore: values.lowVolScore >= BUILD_ELIGIBILITY_GATES.lowVolScore,
    lowZoneScore: values.lowZoneScore >= BUILD_ELIGIBILITY_GATES.lowZoneScore,
  };
  return { eligibility, recheck: { ...recheck } };
}

export function allGatesPass(state: PhaseGateState): boolean {
  return Object.values(state.eligibility).every(Boolean) && Object.values(state.recheck).every(Boolean);
}

/**
 * The CUMULATIVE share of the completed target of the phases that are DONE.
 *
 * The order of a phase is sized by the phases that have been COMPLETED, not
 * by the phase the machine advances to: after build-1 the target is 40 %,
 * after build-2 it is 70 % and after build-3 it is 100 %.
 */
export function cumulativeTargetFraction(progress: BuildProgress): number {
  let fraction = 0;
  for (const phase of BUILD_PHASES) {
    if (progress.completedAt[phase.phase] === undefined) break;
    fraction += phase.targetWeightFraction;
  }
  return Math.round(fraction * 100) / 100;
}

/**
 * The target amount of the build at the CURRENT state.
 *
 * It is the completed target multiplied by the cumulative share of the
 * completed phases.
 */
export function buildTargetCny(completedTargetCny: number, progress: BuildProgress): number {
  return Math.round(completedTargetCny * cumulativeTargetFraction(progress) * 100) / 100;
}

export interface BuildProgress {
  /** the phase the symbol is in */
  phase: BuildPhase | 'complete';
  /** the decisions that were taken */
  decisions: BuildDecision[];
  /** the date each phase was completed */
  completedAt: Record<string, string>;
}

/**
 * Advance the build state machine of one symbol.
 *
 * `sessions` is used to measure the ten-trading-day spacing; a phase that
 * arrives too early is simply NOT taken, and the reason is recorded.
 */
export function advanceBuild(
  progress: BuildProgress,
  date: string,
  values: BuildGateValues,
  recheck: Record<PhaseRecheckGate, boolean>,
  sessions: readonly TradingSession[],
): BuildProgress {
  const next: BuildProgress = { phase: progress.phase, decisions: [...progress.decisions], completedAt: { ...progress.completedAt } };
  if (next.phase === 'complete') return next;
  const spec = BUILD_PHASES.find((p) => p.phase === next.phase)!;
  const gates = evaluateBuildGates(values, recheck);
  const previousPhaseName: BuildPhase | undefined = next.phase === 'build-1' ? undefined : (next.phase === 'build-2' ? 'build-1' : 'build-2');
  const previousDate = previousPhaseName ? next.completedAt[previousPhaseName] : undefined;
  if (previousDate) {
    const elapsed = sessions.filter((s) => s.date > previousDate && s.date <= date && s.isTradingDay).length;
    if (elapsed < MIN_TRADING_DAYS_BETWEEN_PHASES) {
      next.decisions.push({ phase: next.phase, date, targetWeightFraction: spec.targetWeightFraction, cumulativeTargetFraction: cumulativeTargetFraction(next), gates, blockedReason: `only ${elapsed} trading days since ${previousPhaseName}` });
      return next;
    }
  }
  if (!allGatesPass(gates)) {
    const failed = [
      ...Object.entries(gates.eligibility).filter(([, ok]) => !ok).map(([k]) => k),
      ...Object.entries(gates.recheck).filter(([, ok]) => !ok).map(([k]) => k),
    ];
    next.decisions.push({ phase: next.phase, date, targetWeightFraction: spec.targetWeightFraction, cumulativeTargetFraction: cumulativeTargetFraction(next), gates, blockedReason: `the gates ${failed.join(', ')} did not pass` });
    return next;
  }
  next.completedAt[next.phase] = date;
  next.decisions.push({ phase: next.phase, date, targetWeightFraction: spec.targetWeightFraction, cumulativeTargetFraction: cumulativeTargetFraction(next), gates });
  const index = BUILD_PHASES.findIndex((p) => p.phase === next.phase);
  next.phase = index + 1 < BUILD_PHASES.length ? BUILD_PHASES[index + 1]!.phase : 'complete';
  return next;
}

// ---------------------------------------------------------------------------
// the fundamental exit
// ---------------------------------------------------------------------------

export type ExitState =
  | 'none'
  | 'first_fail'
  | 'confirmed_fail'
  | 'submitted'
  | 'first_tradable'
  | 'filled'
  | 'terminated';

export interface ExitRecord {
  symbol: string;
  state: ExitState;
  /** the first decision month whose hard filter failed */
  firstFailDate?: string;
  /** the decision month that confirmed the failure */
  confirmFailDate?: string;
  /** the date the exit was submitted */
  submitDate?: string;
  /** the first date the exit could be executed */
  firstTradableDate?: string;
  /** the date the exit was filled or terminated */
  terminalDate?: string;
  /** the dates of the consecutive failures */
  failureDates: string[];
}

/** The frozen rule: two consecutive decision months with a failed hard filter. */
export const FUNDAMENTAL_EXIT_MONTHS = 2;

/** A completed exit belongs to the old holding cycle. A later selection starts a fresh cycle. */
export function resetExitForReentry(record: ExitRecord): ExitRecord {
  if (record.state !== 'filled' && record.state !== 'terminated') return record;
  return { symbol: record.symbol, state: 'none', failureDates: [] };
}

/**
 * Advance the fundamental-exit state machine.
 *
 * The dates are kept: a first failure, the confirmation, the submission, the
 * first tradable day and the terminal day.
 */
export function advanceExit(
  record: ExitRecord,
  date: string,
  hardFilterFailed: boolean,
): ExitRecord {
  const next: ExitRecord = { ...record, failureDates: [...record.failureDates] };
  if (next.state === 'filled' || next.state === 'terminated') return next;
  if (hardFilterFailed) {
    if (next.state === 'none' || next.state === 'first_fail') {
      next.failureDates.push(date);
      next.firstFailDate = next.firstFailDate ?? date;
      next.state = next.failureDates.length >= FUNDAMENTAL_EXIT_MONTHS ? 'confirmed_fail' : 'first_fail';
      if (next.state === 'confirmed_fail') next.confirmFailDate = date;
      return next;
    }
    next.failureDates.push(date);
    return next;
  }
  // the hard filter passed again: the streak is broken and the exit stops
  if (next.state === 'first_fail') {
    next.state = 'none';
    next.failureDates = [];
    next.firstFailDate = undefined;
  }
  return next;
}

/** Submit, make tradable and terminate the exit. */
export function submitExit(record: ExitRecord, date: string): ExitRecord {
  if (record.state !== 'confirmed_fail') {
    throw new LedgerError('DLV3_LEDGER_ILLEGAL_TRANSITION', `the exit of ${record.symbol} cannot be submitted from ${record.state}`, { symbol: record.symbol, state: record.state });
  }
  return { ...record, state: 'submitted', submitDate: date, failureDates: [...record.failureDates] };
}

export function markExitTradable(record: ExitRecord, date: string): ExitRecord {
  if (record.state !== 'submitted') {
    throw new LedgerError('DLV3_LEDGER_ILLEGAL_TRANSITION', `the exit of ${record.symbol} cannot become tradable from ${record.state}`, { symbol: record.symbol, state: record.state });
  }
  return { ...record, state: 'first_tradable', firstTradableDate: date, failureDates: [...record.failureDates] };
}

export function closeExit(record: ExitRecord, date: string, filled: boolean): ExitRecord {
  if (record.state !== 'first_tradable' && record.state !== 'submitted') {
    throw new LedgerError('DLV3_LEDGER_ILLEGAL_TRANSITION', `the exit of ${record.symbol} cannot be closed from ${record.state}`, { symbol: record.symbol, state: record.state });
  }
  return { ...record, state: filled ? 'filled' : 'terminated', terminalDate: date, failureDates: [...record.failureDates] };
}
