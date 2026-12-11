/**
 * DLV3-401 — the frozen P4-RUN configuration (pure functions).
 *
 * The run matrix is fixed by the contract and the addendum:
 *
 *   * the arms R0, R1 and R2 share the selection, the facts, the costs, the
 *     corporate actions and the execution model; only the arm definition
 *     differs;
 *   * the primary capital is 300,000 CNY; the sensitivity capitals are
 *     100,000, 500,000 and 1,000,000 CNY and they run INDEPENDENTLY;
 *   * the slippage levels are the baseline 0 bps and the stress 5, 10 and
 *     20 bps; only the slippage dimension may change;
 *   * the clock is INJECTED: no result, fact or hash may depend on the
 *     system time.
 */

import { PerformanceContractError, STRATEGY_ARMS, type StrategyArm } from './contracts.js';

export interface ArmConfig {
  arm: StrategyArm;
  /** the build schedule of the core sleeve */
  buildSchedule: 'direct_target_core' | 'forty_thirty_thirty';
  /** the satellite sleeve is enabled */
  satelliteEnabled: boolean;
  /** the share of the completed target that the core sleeve holds */
  coreWeight: number | null;
  /** the share of the completed target that the satellite sleeve holds */
  satelliteWeight: number | null;
}

export const ARM_CONFIGS: Readonly<Record<StrategyArm, ArmConfig>> = Object.freeze({
  R0: { arm: 'R0', buildSchedule: 'direct_target_core', satelliteEnabled: false, coreWeight: null, satelliteWeight: null },
  R1: { arm: 'R1', buildSchedule: 'forty_thirty_thirty', satelliteEnabled: false, coreWeight: null, satelliteWeight: null },
  R2: { arm: 'R2', buildSchedule: 'forty_thirty_thirty', satelliteEnabled: true, coreWeight: 0.7, satelliteWeight: 0.3 },
});

/** The completed per-symbol target allocated to each sleeve. */
export function coreTargetFen(arm: StrategyArm, completedTargetFen: number): number {
  return Math.round(completedTargetFen * (ARM_CONFIGS[arm].coreWeight ?? 1));
}

export function satelliteTargetFen(arm: StrategyArm, completedTargetFen: number): number {
  return Math.round(completedTargetFen * (ARM_CONFIGS[arm].satelliteWeight ?? 0));
}

/** The primary capital and the three sensitivity capitals, in CNY. */
export const PRIMARY_CAPITAL_CNY = 300000;
export const SENSITIVITY_CAPITALS_CNY = Object.freeze([100000, 500000, 1000000]);
export const ALL_CAPITALS_CNY = Object.freeze([PRIMARY_CAPITAL_CNY, ...SENSITIVITY_CAPITALS_CNY]);

/** The slippage levels in basis points: the baseline and the three stress levels. */
export const SLIPPAGE_BPS = Object.freeze([0, 5, 10, 20]);
export const BASELINE_SLIPPAGE_BPS = 0;

/** The injected clock: the run never reads the system time. */
export interface RunClock {
  /** the ISO instant the run is anchored at */
  nowIso: string;
  /** the frozen trading calendar the run uses */
  tradingDates: readonly string[];
}

export interface RunCell {
  arm: StrategyArm;
  capitalCny: number;
  slippageBps: number;
  capitalRole: 'primary' | 'sensitivity';
  slippageRole: 'baseline' | 'stress';
}

/** The full run matrix: three arms × four capitals × four slippage levels. */
export function runMatrix(): RunCell[] {
  const cells: RunCell[] = [];
  for (const arm of STRATEGY_ARMS) {
    for (const capitalCny of ALL_CAPITALS_CNY) {
      for (const slippageBps of SLIPPAGE_BPS) {
        cells.push({
          arm,
          capitalCny,
          slippageBps,
          capitalRole: capitalCny === PRIMARY_CAPITAL_CNY ? 'primary' : 'sensitivity',
          slippageRole: slippageBps === BASELINE_SLIPPAGE_BPS ? 'baseline' : 'stress',
        });
      }
    }
  }
  return cells;
}

/** The shared dimensions of the arms: they may never drift. */
export const SHARED_RUN_DIMENSIONS = Object.freeze([
  'selectionFactsDigest',
  'decisionDatesDigest',
  'executionModelId',
  'corporateActionsDigest',
  'costModelId',
  'taxPolicyId',
  'holdingLifecyclePolicyId',
] as const);

export interface SharedDimensionSnapshot {
  selectionFactsDigest: string;
  decisionDatesDigest: string;
  executionModelId: string;
  corporateActionsDigest: string;
  costModelId: string;
  taxPolicyId: string;
  holdingLifecyclePolicyId: string;
}

/** Fail closed when two arms differ in a shared dimension. */
export function assertSharedDimensions(
  left: SharedDimensionSnapshot,
  right: SharedDimensionSnapshot,
  label: string,
): void {
  const offending = (SHARED_RUN_DIMENSIONS as readonly string[]).filter((key) => left[key as keyof SharedDimensionSnapshot] !== right[key as keyof SharedDimensionSnapshot]);
  if (offending.length > 0) {
    throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the arms ${label} differ in a shared dimension: ${offending.join(', ')}`, {
      label, offending,
    });
  }
}
