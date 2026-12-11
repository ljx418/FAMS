/**
 * ELG-PHASE41 — the signal and target adapter of the new model.
 *
 * The signal and the target arithmetic of the frozen ARC-1 engine are REUSED unchanged:
 * the mean, the sample standard deviation, the moving averages, the returns, the ranking,
 * the tie-break, the group selection, the stock selection and the target weights are the
 * accepted ones. The adapter only decides WHICH symbols enter the engine and how the
 * accepted target reaches the E3 kernel.
 *
 * The accepted engine catches an unavailable window per symbol and EXCLUDES that symbol
 * from the breadth denominator. That catch is a silent shrink of the denominator, so the
 * adapter classifies the observability of every parent member BEFORE the call:
 *
 *   - a member whose window is complete is OBSERVABLE and enters the engine;
 *   - a member whose window is short because it was NOT YET LISTED is WARMUP_INSUFFICIENT;
 *     it stays in the parent denominator and leaves the breadth denominator, and the fact is
 *     reported;
 *   - a member whose window is short because a required close is MISSING blocks the
 *     complete boundary; it is never excluded silently.
 *
 * Because the engine receives exactly the observable set, its internal catch can never
 * trigger and can never shrink a denominator.
 *
 * The ARC-1 risk scaler is NEUTRALIZED in the new model: the E3 risk layer is the single
 * exposure scaler, so the ARC-1 target and the E3 risk scale are never applied twice.
 */

import {
  ARC1_BASELINE_CONFIG,
  ARC1_C4_CONFIG,
  Arc1CandidateConfig,
  Arc1MarketSnapshot,
  Arc1PortfolioState,
  Arc1Signal,
  Arc1TargetPlan,
  computeArc1Signal,
  computeArc1TargetPlan,
} from '../../../../services/investment-workflow/arc1C4SignalEngine.js';

/** The observability class of one parent member at the decision session. */
export type Phase41Observability =
  | 'OBSERVABLE'
  | 'WARMUP_INSUFFICIENT_IPO'
  | 'BLOCKED_MISSING_FACT';

/** The observability of one parent member. */
export interface Phase41MemberObservability {
  readonly symbol: string;
  readonly class: Phase41Observability;
  readonly detail: string;
}

/** The result of the observability classification. */
export interface Phase41ObservabilityResult {
  readonly observableSymbols: readonly string[];
  readonly warmupInsufficient: readonly Phase41MemberObservability[];
  readonly blocked: readonly Phase41MemberObservability[];
  readonly parentDenominator: number;
}

/** The market facts of one symbol over the whole calendar. */
export interface Phase41SymbolSeries {
  readonly qfqClose: readonly (number | null)[];
  readonly rawClose: readonly (number | null)[];
  readonly volume: readonly (number | null)[];
  /** the ATR of 20 sessions at each session index, in the same unit as the close */
  readonly atr20: readonly (number | null)[];
}

/** The refusal of the signal layer. */
export class Phase41SignalError extends Error {
  constructor(readonly rule: string, readonly detail: string) {
    super(`PHASE41_SIGNAL_REFUSED ${rule}: ${detail}`);
    this.name = 'Phase41SignalError';
  }
}

/** The window of a node, relative to the decision index. */
const WINDOW_END_OFFSET = 1; // the averages end at the execution index, which includes the decision close

/** Are all the values of the window finite? */
function windowComplete(
  values: readonly (number | null)[],
  startIndex: number,
  endIndex: number,
): boolean {
  if (startIndex < 0 || endIndex >= values.length) return false;
  for (let index = startIndex; index <= endIndex; index += 1) {
    const value = values[index] ?? null;
    if (value === null || !Number.isFinite(value)) return false;
  }
  return true;
}

/**
 * Classify the observability of every parent member at the decision session.
 *
 * The classification is exhaustive: every parent member is OBSERVABLE, WARMUP_INSUFFICIENT
 * or BLOCKED. There is no fourth class and no silent exclusion.
 */
export function classifyPhase41Observability(input: {
  readonly sessions: readonly string[];
  readonly decisionIndex: number;
  readonly parentMembers: readonly string[];
  readonly seriesBySymbol: ReadonlyMap<string, Phase41SymbolSeries>;
  readonly listingEffectiveBySymbol: ReadonlyMap<string, string>;
  readonly sessionIndexByDate: ReadonlyMap<string, number>;
}): Phase41ObservabilityResult {
  const decisionIndex = input.decisionIndex;
  const executionIndex = decisionIndex + WINDOW_END_OFFSET;
  const observable: string[] = [];
  const warmup: Phase41MemberObservability[] = [];
  const blocked: Phase41MemberObservability[] = [];

  for (const symbol of input.parentMembers) {
    const series = input.seriesBySymbol.get(symbol);
    if (series === undefined) {
      blocked.push({
        symbol,
        class: 'BLOCKED_MISSING_FACT',
        detail: 'the symbol carries no market series at all',
      });
      continue;
    }
    const closes = series.qfqClose;
    const volumes = series.volume;

    // The IPO determination: the member is not yet listed early enough to own a complete
    // 121-session close window. The determination is source-confirmed by the listing
    // registry, never inferred from the missing bars.
    const listedFrom = input.listingEffectiveBySymbol.get(symbol);
    const listedIndex = listedFrom === undefined ? undefined : input.sessionIndexByDate.get(listedFrom);
    const requiredFirstIndex = decisionIndex - 120;
    if (listedIndex !== undefined && listedIndex > requiredFirstIndex) {
      warmup.push({
        symbol,
        class: 'WARMUP_INSUFFICIENT_IPO',
        detail: `the member was listed on ${listedFrom} and cannot own a 121-session close window`,
      });
      continue;
    }

    const failures: string[] = [];
    if (!windowComplete(closes, decisionIndex, decisionIndex)) {
      failures.push('no close at the decision session');
    }
    if (!windowComplete(closes, executionIndex - 20, executionIndex - 1)) {
      failures.push('the MA20 window is incomplete');
    }
    if (!windowComplete(closes, executionIndex - 60, executionIndex - 1)) {
      failures.push('the MA60 window is incomplete');
    }
    if (!windowComplete(closes, executionIndex - 5 - 20, executionIndex - 5 - 1)) {
      failures.push('the lagged MA20 window is incomplete');
    }
    if (!windowComplete(closes, decisionIndex - 120, decisionIndex)) {
      failures.push('the R120 window is incomplete');
    }
    if (!windowComplete(closes, decisionIndex - 39, decisionIndex)) {
      failures.push('the 40-session close window is incomplete');
    }
    if (!windowComplete(volumes, executionIndex - 20, executionIndex - 1)) {
      failures.push('the 20-session volume window is incomplete');
    }
    if (!windowComplete(volumes, executionIndex - 60, executionIndex - 1)) {
      failures.push('the 60-session volume window is incomplete');
    }
    const prior120 = closes[decisionIndex - 120] ?? null;
    if (prior120 === null || prior120 === 0) {
      failures.push('the R120 reference close is absent');
    }
    const prior60 = closes[decisionIndex - 60] ?? null;
    if (prior60 === null || prior60 === 0) {
      failures.push('the R60 reference close is absent');
    }
    const prior20 = closes[decisionIndex - 20] ?? null;
    if (prior20 === null || prior20 === 0) {
      failures.push('the R20 reference close is absent');
    }
    const volume60Window = volumes.slice(executionIndex - 60, executionIndex).filter(
      (value): value is number => value !== null && Number.isFinite(value),
    );
    if (volume60Window.length !== 60) {
      failures.push('the 60-session volume window is incomplete');
    } else if (volume60Window.reduce((total, value) => total + value, 0) === 0) {
      failures.push('the 60-session volume window is empty');
    }
    if (failures.length > 0) {
      blocked.push({
        symbol,
        class: 'BLOCKED_MISSING_FACT',
        detail: failures.join('; '),
      });
      continue;
    }
    observable.push(symbol);
  }

  return {
    observableSymbols: [...observable].sort(),
    warmupInsufficient: warmup,
    blocked,
    parentDenominator: input.parentMembers.length,
  };
}

/**
 * The neutral ARC-1 portfolio state.
 *
 * The reporting peak, the local peak, the recovery counter and the cooldown are neutral, so
 * the ARC-1 risk scale is exactly 1 and the E3 risk layer is the only exposure scaler.
 */
export function phase41NeutralArc1State(equity: number): Arc1PortfolioState {
  return {
    equity,
    reportingPeak: equity,
    localPeak: equity,
    recoveryCounter: 0,
    riskState: 'NORMAL',
    rebuildCounter: 0,
    cooldownUntilDate: null,
    holdings: [],
  };
}

/** The ARC-1 configuration of an arm. */
export function phase41Arc1ConfigOf(armId: string): Arc1CandidateConfig {
  if (armId === 'ELG-R15-CONTROL') return ARC1_BASELINE_CONFIG;
  if (
    armId === 'ELG-C4-CONTROL' ||
    armId === 'ELG-C4-D3-ATR15' ||
    armId === 'ELG-C4-D4-ATR20'
  ) {
    return ARC1_C4_CONFIG;
  }
  throw new Phase41SignalError('arm_unknown', `the arm ${armId} has no ARC-1 configuration`);
}

/**
 * Build the ARC-1 market snapshot of one decision session.
 *
 * The arrays are truncated at the decision close, so nothing after the decision is visible.
 */
export function buildPhase41Arc1Snapshot(input: {
  readonly sessions: readonly string[];
  readonly decisionIndex: number;
  readonly benchmarkClose: readonly (number | null)[];
  readonly observableSymbols: readonly string[];
  readonly seriesBySymbol: ReadonlyMap<string, Phase41SymbolSeries>;
  readonly groupOf: ReadonlyMap<string, string>;
  readonly groupIds: readonly string[];
  readonly groupSeries: ReadonlyMap<string, readonly (number | null)[]>;
  readonly groupMembers: ReadonlyMap<string, string[]>;
}): Arc1MarketSnapshot {
  const decisionIndex = input.decisionIndex;
  const truncate = (values: readonly (number | null)[]): number[] =>
    values.slice(0, decisionIndex + 1).map((value) => (value === null ? Number.NaN : value));
  const benchmark: number[] = [];
  for (let index = 0; index <= decisionIndex; index += 1) {
    const value = input.benchmarkClose[index] ?? null;
    benchmark.push(value === null ? Number.NaN : value);
  }
  const qfqClose = new Map<string, number[]>();
  const rawClose = new Map<string, number[]>();
  const volume = new Map<string, number[]>();
  for (const symbol of input.observableSymbols) {
    const series = input.seriesBySymbol.get(symbol);
    if (series === undefined) {
      throw new Phase41SignalError('series_missing', `the observable symbol ${symbol} carries no series`);
    }
    qfqClose.set(symbol, truncate(series.qfqClose));
    rawClose.set(symbol, truncate(series.rawClose));
    volume.set(symbol, truncate(series.volume));
  }
  const groupSeries = new Map<string, number[]>();
  for (const groupId of input.groupIds) {
    const values = input.groupSeries.get(groupId) ?? [];
    const truncated: number[] = [];
    for (let index = 0; index <= decisionIndex; index += 1) {
      const value = values[index] ?? null;
      truncated.push(value === null ? Number.NaN : value);
    }
    groupSeries.set(groupId, truncated);
  }
  return {
    calendar: [...input.sessions],
    benchmarkClose: benchmark,
    symbols: [...input.observableSymbols],
    groupIds: [...input.groupIds],
    groupOf: new Map(input.groupOf),
    qfqClose,
    volume,
    rawClose,
    groupSeries,
    groupMembers: new Map(input.groupMembers),
  };
}

/** The outcome of the signal and target derivation of one arm. */
export interface Phase41SignalOutcome {
  readonly armId: string;
  readonly signal: Arc1Signal;
  readonly targetPlan: Arc1TargetPlan;
  /** the selected symbols and their structural weight inside the exposure budget */
  readonly symbolWeights: readonly { readonly symbol: string; readonly weightPpm: number }[];
  readonly selectedSymbols: readonly string[];
}

/**
 * Compute the signal and the target of one arm.
 *
 * The signal comes from the accepted ARC-1 engine. The target weights that reach the E3
 * kernel are the STRUCTURAL weights: the ARC-1 absolute weight divided by the ARC-1 market
 * budget. The single exposure scaler is the E3 risk layer.
 */
export function computePhase41SignalAndTarget(input: {
  readonly armId: string;
  readonly snapshot: Arc1MarketSnapshot;
  readonly decisionIndex: number;
  readonly equity: number;
  readonly heldSymbols?: Set<string>;
}): Phase41SignalOutcome {
  const config = phase41Arc1ConfigOf(input.armId);
  const signal = computeArc1Signal(
    input.snapshot,
    input.decisionIndex,
    config,
    input.heldSymbols ?? new Set<string>(),
  );
  const targetPlan = computeArc1TargetPlan(
    signal,
    config,
    phase41NeutralArc1State(input.equity),
    input.snapshot,
    input.decisionIndex,
  );
  const budget = targetPlan.marketBudget;
  const symbolWeights = targetPlan.rows
    .filter((row) => row.selected && row.weight > 0)
    .map((row) => ({
      symbol: row.symbol,
      weightPpm: budget > 0 ? Math.floor((row.weight / budget) * 1_000_000) : 0,
    }))
    .filter((row) => row.weightPpm > 0)
    .sort((left, right) => left.symbol.localeCompare(right.symbol));
  return {
    armId: input.armId,
    signal,
    targetPlan,
    symbolWeights,
    selectedSymbols: [...signal.selectedSymbols],
  };
}
