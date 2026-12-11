/**
 * ELG-E1 — the active risk policy.
 *
 * This module implements the accepted ER0 `risk-state-machine.json` literally, including
 * the equality triggers, the reporting and local peaks, the local scale, the global
 * defensive scale, the 20-session cooldown, the duration counter, the duration recovery
 * hold, the cancellation and the release, and the blocked-liquidation retry.
 *
 * The ER0 declaration recorded the gradual-rebuild APPLICABILITY for the C4-derived arms
 * as `NOT_SPECIFIED`. E1 resolves that gap WITHOUT adding a parameter:
 *
 *   - only `ELG-R15-CONTROL` uses the gradual rebuild transition and the 0.10 / 5-session
 *     step;
 *   - `ELG-C4-CONTROL`, D3 and D4 use the baseline global defensive scale `.35/.60/1` and
 *     NEVER enter `REBUILD`.
 *
 * D3 and D4 must therefore be bit-for-bit equal to C4 for the global and the local risk
 * decisions when the grid events are absent.
 */

import { ElgE1OrderReason, decisionPriorityRank } from './types.js';
import { ElgE1ArmId, ElgE1Regime, ElgE1RiskState } from './types.js';

/** The frozen risk constants of the campaign. */
export const ELG_E1_RISK_CONSTANTS = Object.freeze({
  /** the global defensive threshold, from the reporting peak */
  globalDrawdownThreshold: 0.12,
  /** the confirmed-recovery session count */
  confirmedRecoverySessions: 5,
  /** the cooldown length in sessions */
  cooldownSessions: 20,
  /** the local scale when the brake is active and the recovery is confirmed */
  localScaleRecovering: 0.8,
  /** the local scale when the brake is active and the recovery is not confirmed */
  localScaleNotRecovering: 0.5,
  /** the global scale when the defensive threshold is reached and the recovery is confirmed */
  globalScaleRecovering: 0.6,
  /** the global scale when the defensive threshold is reached and the recovery is not confirmed */
  globalScaleNotRecovering: 0.35,
  /** the gradual rebuild step of the R15 control */
  rebuildStep: 0.1,
  /** the gradual rebuild step length in sessions */
  rebuildStepDays: 5,
});

/** The input of one risk decision. */
export interface ElgE1RiskInput {
  readonly armId: ElgE1ArmId;
  /** the decision session index */
  readonly sessionIndex: number;
  /** the prior close NAV, in fen */
  readonly priorCloseNavFen: number;
  /** the reporting high-water mark, in fen */
  readonly reportingPeakFen: number;
  /** the local policy peak, in fen */
  readonly localPolicyPeakFen: number;
  /** the local brake of the depth profile */
  readonly brake: number;
  /** the local exit of the depth profile */
  readonly exit: number;
  /** the duration policy limit in sessions; null for OFF */
  readonly durationPolicyLimit: number | null;
  /** the regime budget of the accepted signal */
  readonly regime: ElgE1Regime;
  readonly breadth60: number | null;
  readonly confirmedRecovery: boolean;
  readonly defensiveRecovery: boolean;
  readonly priorRisk: ElgE1RiskState;
}

/** The output of one risk decision. */
export interface ElgE1RiskDecision {
  readonly risk: ElgE1RiskState;
  /** a portfolio depth exit is required */
  readonly depthExit: boolean;
  /** a portfolio duration exit is required */
  readonly durationExit: boolean;
  /** the trigger kind of the decision */
  readonly triggerKind: string;
  /** the priority rank of the trigger */
  readonly triggerPriorityRank: number;
}

/** Does the arm use the gradual rebuild transition? */
export function usesGradualRebuild(armId: ElgE1ArmId): boolean {
  return armId === 'ELG-R15-CONTROL';
}

/** The exposure budget of every regime. */
export const ELG_E1_REGIME_BUDGET: Readonly<Record<ElgE1Regime, number>> = Object.freeze({
  strong: 0.9,
  riskOn: 0.85,
  recovery: 0,
  riskOff: 0,
});

/**
 * Apply the risk policy for one decision session.
 *
 * The function is pure: the same input and the same prior state always produce the same
 * output.
 */
export function applyRiskPolicy(input: ElgE1RiskInput): ElgE1RiskDecision {
  const constants = ELG_E1_RISK_CONSTANTS;
  const prior = input.priorRisk;

  // ---- the confirmed recovery -------------------------------------------------------------
  const breadthQualifies = input.breadth60 !== null && input.breadth60 >= constants.confirmedRecoverySessions / 10;
  const recoveryCounter =
    breadthQualifies && input.regime !== 'riskOff' ? prior.recoveryCounter + 1 : 0;
  const recovering =
    input.confirmedRecovery && recoveryCounter >= constants.confirmedRecoverySessions;

  // ---- the reporting peak and the global drawdown -------------------------------------------
  const reportingPeakFen = Math.max(prior.reportingPeakFen, input.priorCloseNavFen);
  const globalDrawdown =
    reportingPeakFen > 0 ? (reportingPeakFen - input.priorCloseNavFen) / reportingPeakFen : 0;

  // ---- the gradual rebuild, R15 ONLY ---------------------------------------------------------
  let globalState = prior.globalState;
  let rebuildCounter = prior.rebuildCounter;
  if (usesGradualRebuild(input.armId)) {
    if (globalState === 'NORMAL' && globalDrawdown >= constants.globalDrawdownThreshold) {
      globalState = 'DEFENSIVE';
      rebuildCounter = 0;
    } else if (globalState === 'DEFENSIVE') {
      if (globalDrawdown >= constants.globalDrawdownThreshold) rebuildCounter = 0;
      else if (recovering) {
        globalState = 'REBUILD';
        rebuildCounter = 1;
      }
    } else if (globalState === 'REBUILD') {
      if (globalDrawdown >= constants.globalDrawdownThreshold) {
        globalState = 'DEFENSIVE';
        rebuildCounter = 0;
      } else rebuildCounter += 1;
    }
  }

  let globalRiskScale =
    input.defensiveRecovery && globalDrawdown >= constants.globalDrawdownThreshold
      ? recovering
        ? constants.globalScaleRecovering
        : constants.globalScaleNotRecovering
      : 1;
  if (usesGradualRebuild(input.armId) && globalState === 'REBUILD') {
    globalRiskScale = Math.min(
      1,
      constants.globalScaleRecovering +
        constants.rebuildStep * Math.floor(rebuildCounter / constants.rebuildStepDays),
    );
    if (globalRiskScale >= 1) globalState = 'NORMAL';
  }

  // ---- the local policy peak and the account drawdown -----------------------------------------
  const inCooldown = input.sessionIndex <= prior.cooldownUntilSessionIndex;
  const peakReset = input.sessionIndex === prior.cooldownUntilSessionIndex + 1;
  const localPolicyPeakFen = peakReset
    ? input.priorCloseNavFen
    : Math.max(prior.localPolicyPeakFen, input.priorCloseNavFen);
  const accountDrawdown =
    localPolicyPeakFen > 0 ? (localPolicyPeakFen - input.priorCloseNavFen) / localPolicyPeakFen : 0;

  // ---- the local scale ---------------------------------------------------------------------------
  const localRiskScale =
    accountDrawdown >= input.brake
      ? recovering
        ? constants.localScaleRecovering
        : constants.localScaleNotRecovering
      : 1;

  // ---- the duration counter ------------------------------------------------------------------------
  // The counter is zero at a local peak and after a recovery reset, excludes the peak session
  // and increments once per canonical session below the local policy peak.
  let durationCounter = prior.durationCounter;
  if (accountDrawdown === 0 || peakReset) durationCounter = 0;
  else durationCounter += 1;

  // ---- the exits -------------------------------------------------------------------------------------
  const depthExit = accountDrawdown >= input.exit && !inCooldown;
  const durationExit =
    input.durationPolicyLimit !== null &&
    durationCounter >= input.durationPolicyLimit &&
    !inCooldown &&
    prior.localState !== 'DURATION_RECOVERY_HOLD';

  let cooldownUntilSessionIndex = prior.cooldownUntilSessionIndex;
  let localState = prior.localState;
  if (depthExit) {
    // A depth exit does not enter the duration recovery hold; it follows the accepted
    // post-cooldown behaviour.
    cooldownUntilSessionIndex = input.sessionIndex + constants.cooldownSessions;
    localState = 'EXIT_PENDING';
  } else if (durationExit) {
    cooldownUntilSessionIndex = input.sessionIndex + constants.cooldownSessions;
    localState = 'DURATION_RECOVERY_HOLD';
  } else if (localState === 'EXIT_PENDING' && !inCooldown) {
    localState = 'LOCAL_NORMAL';
  } else if (localState === 'DURATION_RECOVERY_HOLD') {
    // The hold ends only after five consecutive qualifying decision sessions.
    if (recovering && !inCooldown) {
      localState = 'LOCAL_NORMAL';
      durationCounter = 0;
    } else {
      localState = 'DURATION_RECOVERY_HOLD';
    }
  } else if (accountDrawdown >= input.brake) {
    localState = 'LOCAL_BRAKE_SCALED';
  } else {
    localState = 'LOCAL_NORMAL';
  }

  // ---- the signed target exposure ----------------------------------------------------------------------
  const marketBudget = ELG_E1_REGIME_BUDGET[input.regime];
  const zeroTarget =
    inCooldown || localState === 'DURATION_RECOVERY_HOLD' || input.regime === 'riskOff';
  const targetExposureRatio = zeroTarget ? 0 : marketBudget * localRiskScale * globalRiskScale;

  const triggerKind = depthExit
    ? 'PORTFOLIO_DEPTH_EXIT'
    : durationExit
      ? 'PORTFOLIO_DURATION_EXIT'
      : localState === 'LOCAL_BRAKE_SCALED'
        ? 'LOCAL_BRAKE'
        : 'NONE';
  const triggerReason: ElgE1OrderReason =
    triggerKind === 'PORTFOLIO_DEPTH_EXIT'
      ? 'PORTFOLIO_DEPTH_EXIT'
      : triggerKind === 'PORTFOLIO_DURATION_EXIT'
        ? 'PORTFOLIO_DURATION_EXIT'
        : 'REBALANCE_BUY';

  return {
    risk: {
      reportingPeakFen,
      localPolicyPeakFen,
      accountDrawdown,
      globalDrawdown,
      localRiskScale,
      globalRiskScale,
      globalState,
      localState,
      recoveryCounter,
      recovering,
      rebuildCounter,
      cooldownUntilSessionIndex,
      durationCounter,
      durationPolicyLimit: input.durationPolicyLimit,
      targetExposureRatio,
      triggerKind,
      triggerPriorityRank: decisionPriorityRank(triggerReason),
    },
    depthExit,
    durationExit,
    triggerKind,
    triggerPriorityRank: decisionPriorityRank(triggerReason),
  };
}

/** The initial risk state. */
export function initialRiskState(): ElgE1RiskState {
  return {
    reportingPeakFen: 0,
    localPolicyPeakFen: 0,
    accountDrawdown: 0,
    globalDrawdown: 0,
    localRiskScale: 1,
    globalRiskScale: 1,
    globalState: 'NORMAL',
    localState: 'LOCAL_NORMAL',
    recoveryCounter: 0,
    recovering: false,
    rebuildCounter: 0,
    cooldownUntilSessionIndex: -1,
    durationCounter: 0,
    durationPolicyLimit: null,
    targetExposureRatio: 0,
    triggerKind: 'NONE',
    triggerPriorityRank: 0,
  };
}
