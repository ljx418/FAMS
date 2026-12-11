/**
 * DLV3-401 — the P4-RUN production guards (pure functions).
 *
 * The negative controls of the G6-01..22 matrix call a REAL production entry
 * point and must hit a REAL guard: a control that throws the expected error
 * itself, or that mutates a returned object, is a false green. Every guard
 * below therefore takes an INPUT, checks it against a FROZEN rule and refuses
 * with a CLOSED error code.
 *
 * The guards are the ones the frozen contract, the addendum and the accepted
 * Gate 5 modules imply:
 *
 *   * the arm configuration may not drift from the frozen arm definitions;
 *   * the holding lifecycle may never confirm an exit on a single failure and
 *     may never count a `data_insufficient` evaluation as a failure;
 *   * an unsold lot may never produce a cash tax and an entitlement may never
 *     be taxed twice;
 *   * the seller stamp duty follows the HISTORICAL schedule and the buyer
 *     never pays it;
 *   * a contribution may never be dropped from the attribution;
 *   * the primary capital and the sensitivity capitals stay isolated and a
 *     stress run may change the slippage only;
 *   * the report keeps every case, every failure and every pending item.
 */

import {
  ARM_DEFINITIONS, PerformanceContractError, STRATEGY_ARMS, type StrategyArm,
} from './contracts.js';
import { stampDutyFen } from './policy.js';
import {
  ALL_CAPITALS_CNY, BASELINE_SLIPPAGE_BPS, PRIMARY_CAPITAL_CNY, SLIPPAGE_BPS,
  type ArmConfig, type RunCell,
} from './run-config.js';

// ---------------------------------------------------------------------------
// the arm configuration
// ---------------------------------------------------------------------------

/**
 * Fail closed when an arm configuration drifts from the frozen definition.
 *
 * The arm label, the build schedule, the satellite flag and the two sleeve
 * weights are all frozen: a configuration that claims to be R2 but splits the
 * completed target 50/50 is refused, and so is a configuration that claims to
 * be R1 but enables the satellite.
 */
export function assertArmConfig(arm: StrategyArm, config: ArmConfig): void {
  const definition = ARM_DEFINITIONS[arm];
  if (!definition) {
    throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the arm ${arm} is not one of ${STRATEGY_ARMS.join(', ')}`, { arm });
  }
  if (config.arm !== arm) {
    throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the configuration of ${arm} carries the label ${config.arm}`, { arm, label: config.arm });
  }
  if (config.buildSchedule !== definition.buildSchedule) {
    throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the arm ${arm} uses the build schedule ${config.buildSchedule}, the frozen one is ${definition.buildSchedule}`, {
      arm, observed: config.buildSchedule, frozen: definition.buildSchedule,
    });
  }
  if (config.satelliteEnabled !== definition.satelliteEnabled) {
    throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the arm ${arm} enables the satellite: ${config.satelliteEnabled}, the frozen value is ${definition.satelliteEnabled}`, {
      arm, observed: config.satelliteEnabled, frozen: definition.satelliteEnabled,
    });
  }
  if (definition.satelliteEnabled) {
    const core = config.coreWeight;
    const satellite = config.satelliteWeight;
    if (core === null || satellite === null) {
      throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the arm ${arm} enables the satellite without its two weights`, { arm, core, satellite });
    }
    if (Math.abs(core + satellite - 1) > 1e-9) {
      throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the arm ${arm} splits ${core + satellite} instead of 1`, { arm, core, satellite });
    }
    if (core !== definition.coreWeightOfCompletedTarget || satellite !== definition.satelliteWeightOfCompletedTarget) {
      throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the arm ${arm} splits ${core}/${satellite}, the frozen split is ${String(definition.coreWeightOfCompletedTarget)}/${String(definition.satelliteWeightOfCompletedTarget)}`, {
        arm, observed: { core, satellite }, frozen: { core: definition.coreWeightOfCompletedTarget, satellite: definition.satelliteWeightOfCompletedTarget },
      });
    }
  } else {
    if (config.coreWeight !== null || config.satelliteWeight !== null) {
      throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the arm ${arm} has no satellite but carries the weights ${String(config.coreWeight)}/${String(config.satelliteWeight)}`, {
        arm, core: config.coreWeight, satellite: config.satelliteWeight,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// the holding lifecycle
// ---------------------------------------------------------------------------

export type LifecycleDecisionState = 'held' | 'watch' | 'exit_confirmed' | 'evaluation_blocked';

export interface LifecycleDecision {
  state: LifecycleDecisionState;
  /** the number of consecutive deterministic failures */
  consecutiveFailures: number;
  /** whether the decision month's hard-filter evaluation was deterministic */
  deterministicFailure: boolean;
  /** whether the decision-time facts were sufficient */
  dataSufficient: boolean;
  /** the reason the evaluation was blocked */
  blockedReason?: string;
}

/**
 * Fail closed when a lifecycle decision contradicts the frozen policy.
 *
 * The addendum (§4):
 *   * `data_insufficient` blocks the evaluation: it is neither a pass nor a
 *     deterministic failure, so it may never clear or increase the streak;
 *   * the exit needs TWO consecutive deterministic failures;
 *   * a deterministic pass clears the streak.
 */
export function assertLifecycleDecision(decision: LifecycleDecision): void {
  if (!Number.isInteger(decision.consecutiveFailures) || decision.consecutiveFailures < 0) {
    throw new PerformanceContractError('STATUS_MISMATCH', `the consecutive failure count ${decision.consecutiveFailures} is not a counter`, { decision });
  }
  if (!decision.dataSufficient) {
    if (decision.state !== 'evaluation_blocked') {
      throw new PerformanceContractError('STATUS_MISMATCH', `the state ${decision.state} reports a decision that the facts cannot support: the evaluation is blocked`, { decision });
    }
    if (decision.deterministicFailure) {
      throw new PerformanceContractError('STATUS_MISMATCH', 'a data_insufficient evaluation may never count as a deterministic failure', { decision });
    }
    return;
  }
  if (decision.state === 'evaluation_blocked') {
    throw new PerformanceContractError('STATUS_MISMATCH', 'a sufficient evaluation may not be blocked', { decision });
  }
  if (decision.state === 'exit_confirmed' && decision.consecutiveFailures < 2) {
    throw new PerformanceContractError('STATUS_MISMATCH', `the exit is confirmed after ${decision.consecutiveFailures} consecutive failures, the frozen rule needs two`, { decision });
  }
  if (decision.state === 'watch' && decision.consecutiveFailures !== 1) {
    throw new PerformanceContractError('STATUS_MISMATCH', `the watch state carries ${decision.consecutiveFailures} consecutive failures`, { decision });
  }
  if (decision.state === 'held' && decision.consecutiveFailures !== 0) {
    throw new PerformanceContractError('STATUS_MISMATCH', `the held state carries ${decision.consecutiveFailures} consecutive failures: a deterministic pass clears the streak`, { decision });
  }
}

// ---------------------------------------------------------------------------
// the dividend tax
// ---------------------------------------------------------------------------

export interface DividendTaxSettlement {
  /** the quantity that was disposed of */
  soldQuantity: number;
  /** the cash tax that is charged */
  taxFen: number;
  /** the entitlements the tax is charged on */
  entitlementIds: readonly string[];
  /** the entitlements that were already taxed */
  alreadyTaxedEntitlementIds?: readonly string[];
}

/**
 * Fail closed when a dividend tax settlement is not allowed.
 *
 * The addendum (§2):
 *   * a lot that is not sold produces NO cash tax (its tax is a CONTINGENT
 *     amount, reported separately and never deducted);
 *   * an entitlement may never be taxed twice.
 */
export function assertDividendTaxSettlement(settlement: DividendTaxSettlement): void {
  if (!Number.isInteger(settlement.soldQuantity) || settlement.soldQuantity < 0) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the disposed quantity ${settlement.soldQuantity} is not a share count`, { settlement });
  }
  if (!Number.isSafeInteger(settlement.taxFen) || settlement.taxFen < 0) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the dividend tax ${settlement.taxFen} is not a non-negative integer number of fen`, { settlement });
  }
  if (settlement.soldQuantity === 0 && settlement.taxFen !== 0) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `an unsold lot produced a cash tax of ${settlement.taxFen} fen: the tax of an unsold lot is a contingent amount`, { settlement });
  }
  const already = new Set(settlement.alreadyTaxedEntitlementIds ?? []);
  const doubleTaxed = settlement.entitlementIds.filter((id) => already.has(id));
  if (doubleTaxed.length > 0) {
    throw new PerformanceContractError('CONSERVATION_MISMATCH', `the entitlements ${doubleTaxed.join(', ')} are taxed twice`, { settlement, doubleTaxed });
  }
  const duplicates = settlement.entitlementIds.filter((id, index) => settlement.entitlementIds.indexOf(id) !== index);
  if (duplicates.length > 0) {
    throw new PerformanceContractError('CONSERVATION_MISMATCH', `the settlement carries the entitlement ${[...new Set(duplicates)].join(', ')} twice`, { settlement });
  }
}

// ---------------------------------------------------------------------------
// the historical stamp duty
// ---------------------------------------------------------------------------

export interface StampDutyClaim {
  side: 'buy' | 'sell';
  /** the gross amount of the fill, in fen */
  grossFen: number;
  /** the date of the fill */
  fillDate: string;
  /** the duty that the caller claims */
  claimedFen: number;
}

/**
 * Fail closed when a stamp duty does not follow the HISTORICAL schedule.
 *
 * The addendum (§3): the seller pays 10 bps before 2023-08-28 and 5 bps from
 * that day; the buyer never pays it. A static 5 bps over the whole window is
 * refused, and so is a duty on a buy.
 */
export function assertStampDutyConsistent(claim: StampDutyClaim): void {
  if (!Number.isSafeInteger(claim.grossFen) || claim.grossFen < 0) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the gross ${claim.grossFen} is not a non-negative integer number of fen`, { claim });
  }
  if (!Number.isSafeInteger(claim.claimedFen) || claim.claimedFen < 0) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the claimed duty ${claim.claimedFen} is not a non-negative integer number of fen`, { claim });
  }
  const expected = stampDutyFen(claim.side, claim.grossFen, claim.fillDate);
  if (claim.claimedFen !== expected) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the ${claim.side} of ${claim.grossFen} fen on ${claim.fillDate} claims a stamp duty of ${claim.claimedFen} fen, the historical schedule gives ${expected} fen`, {
      claim, expected, observed: claim.claimedFen,
    });
  }
}

// ---------------------------------------------------------------------------
// the attribution
// ---------------------------------------------------------------------------

export interface ContributionLike {
  key: string;
  netContributionFen: number;
}

/**
 * Fail closed when the contributions do not add up to the declared total.
 *
 * A negative contribution may never be dropped from the attribution: the
 * concentration is computed over the WHOLE set.
 */
export function assertContributionConservation(
  contributions: readonly ContributionLike[],
  declaredTotalFen: number,
): void {
  if (!Number.isSafeInteger(declaredTotalFen)) {
    throw new PerformanceContractError('CONSERVATION_MISMATCH', `the declared total ${declaredTotalFen} is not an integer number of fen`, { declaredTotalFen });
  }
  const sum = contributions.reduce((total, contribution) => {
    if (!Number.isSafeInteger(contribution.netContributionFen)) {
      throw new PerformanceContractError('CONSERVATION_MISMATCH', `the contribution of ${contribution.key} is not an integer number of fen`, { contribution });
    }
    return total + contribution.netContributionFen;
  }, 0);
  if (!Number.isSafeInteger(sum)) {
    throw new PerformanceContractError('CONSERVATION_MISMATCH', 'the accumulation of the contributions overflows the safe integer range', { sum });
  }
  if (sum !== declaredTotalFen) {
    throw new PerformanceContractError('CONSERVATION_MISMATCH', `the contributions add up to ${sum} fen, the declared total is ${declaredTotalFen} fen`, {
      sum, declaredTotalFen, dropped: contributions.filter((c) => c.netContributionFen <= 0).map((c) => c.key),
    });
  }
}

// ---------------------------------------------------------------------------
// the run matrix
// ---------------------------------------------------------------------------

/**
 * Fail closed when the primary capital and the sensitivities are not isolated.
 *
 * The primary capital is 300,000 CNY; the sensitivities are 100,000, 500,000
 * and 1,000,000 CNY and they run INDEPENDENTLY: a sensitivity capital may
 * never be reported as the primary result.
 */
export function assertCapitalIsolation(cells: readonly RunCell[]): void {
  for (const cell of cells) {
    const expectedRole = cell.capitalCny === PRIMARY_CAPITAL_CNY ? 'primary' : 'sensitivity';
    if (cell.capitalRole !== expectedRole) {
      throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the cell ${cell.arm}/${cell.capitalCny} declares the role ${cell.capitalRole}, the frozen role is ${expectedRole}`, {
        cell, expectedRole,
      });
    }
    if (cell.capitalRole === 'sensitivity' && !ALL_CAPITALS_CNY.includes(cell.capitalCny)) {
      throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the cell ${cell.arm}/${cell.capitalCny} uses a capital that is not part of the frozen matrix`, { cell });
    }
  }
}

/**
 * Fail closed when a stress run changes a dimension other than the slippage.
 *
 * The baseline and the stress levels (5, 10 and 20 bps) run the SAME arm and
 * the SAME capital: only the slippage may differ.
 */
export function assertStressOnlySlippage(cells: readonly RunCell[]): void {
  const baseline = cells.filter((cell) => cell.slippageRole === 'baseline');
  const stress = cells.filter((cell) => cell.slippageRole === 'stress');
  // the SET of (arm, capital) pairs must be the same at every slippage level:
  // a stress level may not run another arm or another capital
  const baselinePairs = baseline.map((cell) => `${cell.arm}|${cell.capitalCny}`).sort();
  for (const cell of cells) {
    const pairs = cells
      .filter((other) => other.slippageBps === cell.slippageBps)
      .map((other) => `${other.arm}|${other.capitalCny}`)
      .sort();
    if (pairs.length !== baselinePairs.length || pairs.some((pair, index) => pair !== baselinePairs[index])) {
      throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the slippage level ${cell.slippageBps} does not run the frozen (arm, capital) pairs`, {
        slippageBps: cell.slippageBps, observed: pairs, frozen: baselinePairs,
      });
    }
  }
  for (const cell of stress) {
    if (cell.slippageBps === BASELINE_SLIPPAGE_BPS) {
      throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the stress cell ${cell.arm}/${cell.capitalCny} carries the baseline slippage`, { cell });
    }
    if (!SLIPPAGE_BPS.includes(cell.slippageBps)) {
      throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the stress cell ${cell.arm}/${cell.capitalCny} carries the slippage ${cell.slippageBps}, which is not a frozen level`, { cell });
    }
    const counterpart = baseline.find((other) => other.arm === cell.arm && other.capitalCny === cell.capitalCny);
    if (!counterpart) {
      throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the stress cell ${cell.arm}/${cell.capitalCny} has no baseline counterpart`, { cell });
    }
  }
  for (const cell of baseline) {
    if (cell.slippageBps !== BASELINE_SLIPPAGE_BPS) {
      throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the baseline cell ${cell.arm}/${cell.capitalCny} carries the slippage ${cell.slippageBps}`, { cell });
    }
  }
}

// ---------------------------------------------------------------------------
// the report
// ---------------------------------------------------------------------------

export interface ReportCase {
  id: string;
  passed: boolean;
  /** the state of the case: passed, failed, blocked or pending */
  state: string;
}

/**
 * Fail closed when a report drops a case or repackages a failure.
 *
 * The report keeps the successes, the failures, the blocked items and the
 * pending items: a missing case is a MANIFEST problem and a failed case that
 * is reported as passed is a STATUS problem.
 */
export function assertReportIntegrity(expectedCaseIds: readonly string[], reported: readonly ReportCase[]): void {
  const expected = new Set(expectedCaseIds);
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const entry of reported) {
    if (seen.has(entry.id)) duplicates.push(entry.id);
    seen.add(entry.id);
  }
  const missing = [...expected].filter((id) => !seen.has(id)).sort();
  const extra = [...seen].filter((id) => !expected.has(id)).sort();
  if (missing.length > 0 || extra.length > 0 || duplicates.length > 0) {
    throw new PerformanceContractError('MANIFEST_MISMATCH', `the report is not the exact set of the cases: missing ${missing.join(', ') || 'none'}, extra ${extra.join(', ') || 'none'}, duplicates ${[...new Set(duplicates)].join(', ') || 'none'}`, {
      missing, extra, duplicates: [...new Set(duplicates)],
    });
  }
  for (const entry of reported) {
    if (!entry.passed && entry.state === 'passed') {
      throw new PerformanceContractError('STATUS_MISMATCH', `the case ${entry.id} failed but is reported as passed`, { entry });
    }
  }
}
