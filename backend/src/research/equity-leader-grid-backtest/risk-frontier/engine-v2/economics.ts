/**
 * ELG-E2 — the producer's frozen economics.
 *
 * The economics are the frozen E1 economics of contract 36: one cash pool, the 70/30
 * accounting sleeves, whole lots, T+1, raw-open execution, the qfq signal lineage, the
 * D3/D4 spacing, the reservation priority, the execution blockers, the company actions, the
 * cost slices and the depth/duration risk.
 *
 * Every value is an integer. Ratios are integer parts per million. The helpers here are
 * PURE: they read the facts and the prior state and they return the derived decisions.
 */

import { roundHalfUp } from './canonical.js';
import {
  E2_BUY_LOT_SIZE,
  E2_COST_SLICE_BPS,
  E2OrderReason,
  E2Side,
  e2DecisionRank,
} from './types.js';

/** The frozen regime budgets. */
export const E2_REGIME_BUDGET_PPM: Readonly<Record<string, number>> = Object.freeze({
  strong: 900_000,
  riskOn: 850_000,
  recovery: 0,
  riskOff: 0,
});

/** The frozen risk constants. */
export const E2_RISK_CONSTANTS = Object.freeze({
  globalDrawdownThresholdPpm: 120_000,
  confirmedRecoverySessions: 5,
  confirmedRecoveryBreadthPpm: 600_000,
  cooldownSessions: 20,
  localScaleRecoveringPpm: 800_000,
  localScaleNotRecoveringPpm: 500_000,
  globalScaleRecoveringPpm: 600_000,
  globalScaleNotRecoveringPpm: 350_000,
  rebuildStepPpm: 100_000,
  rebuildStepSessions: 5,
});

/** The frozen position constants. */
export const E2_POSITION_CONSTANTS = Object.freeze({
  maxPositionPpm: 230_000,
  maxGroupPpm: 460_000,
  tradeBandPpm: 60_000,
  hardStopPpm: 90_000,
  trailingActivationPpm: 180_000,
  trailingStopPpm: 120_000,
  profitTier1Ppm: 200_000,
  profitTier2Ppm: 350_000,
  coreWeightPpm: 700_000,
  tacticalWeightPpm: 300_000,
});

/** The frozen grid constants. */
export const E2_GRID_CONSTANTS = Object.freeze({
  maxLevels: 3,
  d3MultiplierNumerator: 3,
  d3MultiplierDenominator: 2,
  d4MultiplierNumerator: 2,
  d4MultiplierDenominator: 1,
});

/** The grid spacing multiplier of one arm, as an exact rational. */
export function e2GridMultiplier(armId: string): { n: number; d: number } | null {
  if (armId === 'ELG-C4-D3-ATR15') return { n: E2_GRID_CONSTANTS.d3MultiplierNumerator, d: E2_GRID_CONSTANTS.d3MultiplierDenominator };
  if (armId === 'ELG-C4-D4-ATR20') return { n: E2_GRID_CONSTANTS.d4MultiplierNumerator, d: E2_GRID_CONSTANTS.d4MultiplierDenominator };
  return null;
}

/** The cost slice of one fixture, in basis points. */
export function e2CostBps(costSliceId: string): number {
  const value = E2_COST_SLICE_BPS[costSliceId];
  if (value === undefined) throw new Error(`the cost slice ${costSliceId} is unknown`);
  return value;
}

/** The all-in one-way cost of a raw-open notional, in fen. */
export function e2CostFen(notionalFen: number, costBps: number): number {
  return roundHalfUp(notionalFen * costBps, 10_000);
}

/** Floor a quantity to whole buy lots. */
export function e2FloorToLot(qty: number): number {
  if (qty <= 0) return 0;
  return Math.floor(qty / E2_BUY_LOT_SIZE) * E2_BUY_LOT_SIZE;
}

/** The raw grid spacing, in fen: the prior ATR and the prior close only. */
export function e2GridSpacingFen(input: {
  readonly qfqAtr20Fen: number | null;
  readonly rawPriorCloseFen: number | null;
  readonly qfqPriorCloseFen: number | null;
  readonly armId: string;
}): number | null {
  const multiplier = e2GridMultiplier(input.armId);
  if (multiplier === null) return null;
  const { qfqAtr20Fen, rawPriorCloseFen, qfqPriorCloseFen } = input;
  if (qfqAtr20Fen === null || rawPriorCloseFen === null || qfqPriorCloseFen === null) return null;
  if (!Number.isFinite(qfqAtr20Fen) || qfqAtr20Fen <= 0) return null;
  if (!Number.isFinite(rawPriorCloseFen) || rawPriorCloseFen <= 0) return null;
  if (!Number.isFinite(qfqPriorCloseFen) || qfqPriorCloseFen <= 0) return null;
  const numerator = qfqAtr20Fen * rawPriorCloseFen * multiplier.n;
  const denominator = qfqPriorCloseFen * multiplier.d;
  const spacing = roundHalfUp(numerator, denominator);
  return spacing < 1 ? 1 : spacing;
}

/** The buy limit of a new lower parent. */
export function e2ParentBuyLimitFen(anchorRawFen: number, spacingFen: number): number {
  return Math.floor(anchorRawFen - spacingFen);
}

/** The child sell limit of a chain: the parent raw VWAP plus the spacing. */
export function e2ChildSellLimitFen(
  parentNotionalFen: number,
  parentFilledQty: number,
  spacingFen: number,
): number | null {
  if (parentFilledQty <= 0) return null;
  return Math.ceil((parentNotionalFen + spacingFen * parentFilledQty) / parentFilledQty);
}

/** The conditional-rebuy buy limit: the parent raw VWAP minus the spacing. */
export function e2RebuyLimitFen(
  parentNotionalFen: number,
  parentFilledQty: number,
  spacingFen: number,
): number | null {
  if (parentFilledQty <= 0) return null;
  const limit = Math.floor((parentNotionalFen - spacingFen * parentFilledQty) / parentFilledQty);
  return limit < 1 ? null : limit;
}

/** Is a new parent or rebuy affordable? Equality blocks. */
export function e2GridAffordable(input: {
  readonly rawSpacingFen: number;
  readonly qty: number;
  readonly buyLimitFen: number;
  readonly sellLimitFen: number | null;
  readonly costBps: number;
}): boolean {
  if (input.qty <= 0) return false;
  if (input.sellLimitFen === null) return false;
  const spaceFen = input.rawSpacingFen * input.qty;
  const roundTripFen = roundHalfUp(
    (input.buyLimitFen + input.sellLimitFen) * input.qty * input.costBps,
    10_000,
  );
  return spaceFen > roundTripFen;
}

/** The quantity of one full tactical level. */
export function e2GridLevelQty(tacticalTargetQty: number): number {
  if (tacticalTargetQty <= 0) return 0;
  return e2FloorToLot(Math.floor(tacticalTargetQty / E2_GRID_CONSTANTS.maxLevels));
}

/** The evaluation of one eligible attempt. */
export interface E2AttemptEvaluation {
  readonly outcome: 'FILLED' | 'PARTIAL' | 'NO_FILL' | 'BLOCKED';
  readonly reasonCode: string | null;
  readonly filledQty: number;
  readonly rawOpenFen: number | null;
}

/** Evaluate one eligible attempt against the sealed facts. */
export function e2EvaluateAttempt(input: {
  readonly side: E2Side;
  readonly orderType: string;
  readonly limitPriceFen: number | null;
  readonly remainingQty: number;
  readonly rawOpenFen: number | null;
  readonly maxFillQty: number | null;
  readonly isSuspended: boolean | null;
  readonly upperLimitFen: number | null;
  readonly lowerLimitFen: number | null;
  readonly grade: string;
}): E2AttemptEvaluation {
  const blocked = (reasonCode: string): E2AttemptEvaluation => ({
    outcome: 'BLOCKED',
    reasonCode,
    filledQty: 0,
    rawOpenFen: input.rawOpenFen,
  });
  if (input.grade === 'U') return blocked('UNKNOWN_FACT');
  if (input.isSuspended === null) return blocked('UNKNOWN_FACT');
  if (input.isSuspended === true) return blocked('SUSPENDED');
  if (input.rawOpenFen === null) return blocked('NO_MARKET');
  if (input.maxFillQty === null) return blocked('UNKNOWN_FACT');
  if (input.maxFillQty === 0) return blocked('NO_LIQUIDITY');
  if (input.side === 'buy') {
    if (input.upperLimitFen === null) return blocked('PRICE_LIMIT_UNKNOWN');
    if (input.rawOpenFen >= input.upperLimitFen) return blocked('LIMIT_UP');
    if (input.orderType === 'LIMIT_RAW_OPEN_BUY') {
      if (input.limitPriceFen === null) return blocked('UNKNOWN_FACT');
      if (input.rawOpenFen > input.limitPriceFen) {
        return { outcome: 'NO_FILL', reasonCode: 'ABOVE_LIMIT', filledQty: 0, rawOpenFen: input.rawOpenFen };
      }
    }
  } else {
    if (input.lowerLimitFen === null) return blocked('PRICE_LIMIT_UNKNOWN');
    if (input.rawOpenFen <= input.lowerLimitFen) return blocked('LIMIT_DOWN');
    if (input.orderType === 'LIMIT_RAW_OPEN_SELL') {
      if (input.limitPriceFen === null) return blocked('UNKNOWN_FACT');
      if (input.rawOpenFen < input.limitPriceFen) {
        return { outcome: 'NO_FILL', reasonCode: 'BELOW_LIMIT', filledQty: 0, rawOpenFen: input.rawOpenFen };
      }
    }
  }
  const wanted = Math.min(input.remainingQty, input.maxFillQty);
  if (wanted <= 0) {
    return { outcome: 'NO_FILL', reasonCode: 'NOTHING_REMAINING', filledQty: 0, rawOpenFen: input.rawOpenFen };
  }
  return {
    outcome: wanted < input.remainingQty ? 'PARTIAL' : 'FILLED',
    reasonCode: null,
    filledQty: wanted,
    rawOpenFen: input.rawOpenFen,
  };
}

/** The reservation amount of one buy order, in fen. */
export function e2ReservationFen(input: {
  readonly side: E2Side;
  readonly orderType: string;
  readonly limitPriceFen: number | null;
  readonly upperLimitFen: number | null;
  readonly qty: number;
  readonly costBps: number;
}): number | null {
  if (input.side === 'sell') return null;
  if (input.orderType === 'LIMIT_RAW_OPEN_BUY') {
    if (input.limitPriceFen === null) return null;
    const notional = input.limitPriceFen * input.qty;
    return notional + e2CostFen(notional, input.costBps);
  }
  if (input.upperLimitFen === null || input.upperLimitFen <= 0) return null;
  const notional = input.upperLimitFen * input.qty;
  return notional + e2CostFen(notional, input.costBps);
}

/** The risk state of one scope. */
export interface E2RiskRow {
  readonly scopeId: string;
  readonly localOrGlobal: 'LOCAL' | 'GLOBAL';
  readonly state: string;
  readonly reportingPeakFen: number;
  readonly policyPeakFen: number;
  readonly drawdownPpm: number;
  readonly durationCounter: number;
  readonly cooldownUntilIndex: number | null;
  readonly recoveryCounter: number;
  readonly targetExposurePpm: number;
  readonly scalePpm: number;
}

/** The initial risk rows of one cohort. */
export function e2InitialRiskRows(): E2RiskRow[] {
  return [
    {
      scopeId: 'global',
      localOrGlobal: 'GLOBAL',
      state: 'NORMAL',
      reportingPeakFen: 0,
      policyPeakFen: 0,
      drawdownPpm: 0,
      durationCounter: 0,
      cooldownUntilIndex: null,
      recoveryCounter: 0,
      targetExposurePpm: 0,
      scalePpm: 1_000_000,
    },
    {
      scopeId: 'local',
      localOrGlobal: 'LOCAL',
      state: 'LOCAL_NORMAL',
      reportingPeakFen: 0,
      policyPeakFen: 0,
      drawdownPpm: 0,
      durationCounter: 0,
      cooldownUntilIndex: null,
      recoveryCounter: 0,
      targetExposurePpm: 0,
      scalePpm: 1_000_000,
    },
  ];
}

/** The outcome of one risk decision. */
export interface E2RiskDecision {
  readonly global: E2RiskRow;
  readonly local: E2RiskRow;
  readonly depthExit: boolean;
  readonly durationExit: boolean;
  readonly triggerKind: string;
  readonly priorityRank: number;
}

/**
 * The risk decision of one session.
 *
 * The decision is derived from the prior risk rows, the prior NAV and the sealed facts. It
 * never reads a producer-supplied after value.
 */
export function e2RiskDecision(input: {
  readonly armId: string;
  readonly sessionIndex: number;
  readonly priorCloseNavFen: number;
  readonly global: E2RiskRow;
  readonly local: E2RiskRow;
  readonly depthProfileId: string;
  readonly durationPolicyId: string;
  readonly regime: string;
  readonly breadth60Ppm: number | null;
}): E2RiskDecision {
  const constants = E2_RISK_CONSTANTS;
  const globalRebuild = input.armId === 'ELG-R15-CONTROL';

  // ---- the confirmed recovery -------------------------------------------------------------
  const breadthQualifies =
    input.breadth60Ppm !== null && input.breadth60Ppm >= constants.confirmedRecoveryBreadthPpm;
  const recoveryCounter =
    breadthQualifies && input.regime !== 'riskOff' ? input.global.recoveryCounter + 1 : 0;
  const recovering = recoveryCounter >= constants.confirmedRecoverySessions;

  // ---- the global scope --------------------------------------------------------------------
  const reportingPeakFen = Math.max(input.global.reportingPeakFen, input.priorCloseNavFen);
  const globalDrawdownPpm =
    reportingPeakFen > 0
      ? Math.floor(((reportingPeakFen - input.priorCloseNavFen) * 1_000_000) / reportingPeakFen)
      : 0;
  let globalState = input.global.state;
  let rebuildCounter = 0;
  if (globalRebuild) {
    if (globalState === 'NORMAL' && globalDrawdownPpm >= constants.globalDrawdownThresholdPpm) {
      globalState = 'DEFENSIVE';
      rebuildCounter = 0;
    } else if (globalState === 'DEFENSIVE') {
      if (globalDrawdownPpm >= constants.globalDrawdownThresholdPpm) rebuildCounter = 0;
      else if (recovering) {
        globalState = 'REBUILD';
        rebuildCounter = 1;
      }
    } else if (globalState === 'REBUILD') {
      if (globalDrawdownPpm >= constants.globalDrawdownThresholdPpm) {
        globalState = 'DEFENSIVE';
        rebuildCounter = 0;
      } else rebuildCounter = input.global.recoveryCounter + 1;
    }
  }
  let globalScalePpm = 1_000_000;
  if (globalDrawdownPpm >= constants.globalDrawdownThresholdPpm) {
    globalScalePpm = recovering
      ? constants.globalScaleRecoveringPpm
      : constants.globalScaleNotRecoveringPpm;
  }
  if (globalRebuild && globalState === 'REBUILD') {
    globalScalePpm = Math.min(
      1_000_000,
      constants.globalScaleRecoveringPpm +
        constants.rebuildStepPpm * Math.floor(rebuildCounter / constants.rebuildStepSessions),
    );
    if (globalScalePpm >= 1_000_000) globalState = 'NORMAL';
  }

  // ---- the local scope ---------------------------------------------------------------------
  const cooldownUntilIndex = input.local.cooldownUntilIndex;
  const inCooldown = cooldownUntilIndex !== null && input.sessionIndex <= cooldownUntilIndex;
  const peakReset =
    cooldownUntilIndex !== null && input.sessionIndex === cooldownUntilIndex + 1;
  const policyPeakFen = peakReset
    ? input.priorCloseNavFen
    : Math.max(input.local.policyPeakFen, input.priorCloseNavFen);
  const accountDrawdownPpm =
    policyPeakFen > 0
      ? Math.floor(((policyPeakFen - input.priorCloseNavFen) * 1_000_000) / policyPeakFen)
      : 0;
  const brakePpm = e2DepthBrakePpm(input.depthProfileId);
  const exitPpm = e2DepthExitPpm(input.depthProfileId);
  const localScalePpm =
    accountDrawdownPpm >= brakePpm
      ? recovering
        ? constants.localScaleRecoveringPpm
        : constants.localScaleNotRecoveringPpm
      : 1_000_000;

  let durationCounter = input.local.durationCounter;
  if (accountDrawdownPpm === 0 || peakReset) durationCounter = 0;
  else durationCounter += 1;

  const durationLimit = e2DurationLimit(input.durationPolicyId);
  const depthExit = accountDrawdownPpm >= exitPpm && !inCooldown;
  const durationExit =
    durationLimit !== null &&
    durationCounter >= durationLimit &&
    !inCooldown &&
    input.local.state !== 'DURATION_RECOVERY_HOLD';

  let nextCooldownUntilIndex = cooldownUntilIndex;
  let localState = input.local.state;
  if (depthExit) {
    nextCooldownUntilIndex = input.sessionIndex + constants.cooldownSessions;
    localState = 'EXIT_PENDING';
  } else if (durationExit) {
    nextCooldownUntilIndex = input.sessionIndex + constants.cooldownSessions;
    localState = 'DURATION_RECOVERY_HOLD';
  } else if (localState === 'EXIT_PENDING' && !inCooldown) {
    localState = 'LOCAL_NORMAL';
  } else if (localState === 'DURATION_RECOVERY_HOLD') {
    if (recovering && !inCooldown) {
      localState = 'LOCAL_NORMAL';
      durationCounter = 0;
    }
  } else if (accountDrawdownPpm >= brakePpm) {
    localState = 'LOCAL_BRAKE_SCALED';
  } else {
    localState = 'LOCAL_NORMAL';
  }

  const budgetPpm = E2_REGIME_BUDGET_PPM[input.regime] ?? 0;
  const zeroTarget =
    inCooldown || localState === 'DURATION_RECOVERY_HOLD' || input.regime === 'riskOff';
  const targetExposurePpm = zeroTarget
    ? 0
    : Math.floor((budgetPpm * localScalePpm * globalScalePpm) / 1_000_000_000_000);

  const triggerKind = depthExit
    ? 'PORTFOLIO_DEPTH_EXIT'
    : durationExit
      ? 'PORTFOLIO_DURATION_EXIT'
      : localState === 'LOCAL_BRAKE_SCALED'
        ? 'LOCAL_BRAKE'
        : 'NONE';
  const triggerReason: E2OrderReason = depthExit
    ? 'PORTFOLIO_DEPTH_EXIT'
    : durationExit
      ? 'PORTFOLIO_DURATION_EXIT'
      : 'REBALANCE_BUY';

  return {
    global: {
      scopeId: 'global',
      localOrGlobal: 'GLOBAL',
      state: globalState,
      reportingPeakFen,
      policyPeakFen: input.global.policyPeakFen,
      drawdownPpm: globalDrawdownPpm,
      durationCounter: input.global.durationCounter,
      cooldownUntilIndex: input.global.cooldownUntilIndex,
      recoveryCounter,
      targetExposurePpm,
      scalePpm: globalScalePpm,
    },
    local: {
      scopeId: 'local',
      localOrGlobal: 'LOCAL',
      state: localState,
      reportingPeakFen: input.global.reportingPeakFen,
      policyPeakFen,
      drawdownPpm: accountDrawdownPpm,
      durationCounter,
      cooldownUntilIndex: nextCooldownUntilIndex,
      recoveryCounter: input.local.recoveryCounter,
      targetExposurePpm,
      scalePpm: localScalePpm,
    },
    depthExit,
    durationExit,
    triggerKind,
    priorityRank: e2DecisionRank(triggerReason),
  };
}

/** The local brake of one depth profile, in ppm. */
export function e2DepthBrakePpm(depthProfileId: string): number {
  if (depthProfileId === 'MODERATE') return 150_000;
  if (depthProfileId === 'RELAXED') return 200_000;
  return 100_000;
}

/** The local exit of one depth profile, in ppm. */
export function e2DepthExitPpm(depthProfileId: string): number {
  if (depthProfileId === 'MODERATE') return 200_000;
  if (depthProfileId === 'RELAXED') return 300_000;
  return 160_000;
}

/** The duration limit of one duration policy, in sessions. */
export function e2DurationLimit(durationPolicyId: string): number | null {
  if (durationPolicyId === '30') return 30;
  if (durationPolicyId === '60') return 60;
  if (durationPolicyId === '90') return 90;
  return null;
}

/**
 * Allocate one signed realized-P&L amount across consumed lots without creating or losing a
 * fen.
 *
 * The allocation uses integer largest remainders over the allocated raw basis plus the
 * allocated buy cost, with the lexical lot id as the tie-break.
 */
export function e2AllocateRealizedPnlFen(
  totalFen: number,
  allocations: readonly { readonly lotId: string; readonly rawBasisFen: number; readonly buyCostFen: number }[],
): Map<string, number> {
  if (!Number.isSafeInteger(totalFen)) {
    throw new Error('the realized P&L must be a safe integer');
  }
  const ordered = [...allocations].sort((left, right) =>
    left.lotId < right.lotId ? -1 : left.lotId > right.lotId ? 1 : 0,
  );
  if (ordered.length === 0) return new Map();
  const weights = ordered.map((entry) => entry.rawBasisFen + entry.buyCostFen);
  for (const weight of weights) {
    if (!Number.isSafeInteger(weight) || weight < 0) {
      throw new Error('the realized P&L weights must be non-negative safe integers');
    }
  }
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  if (totalWeight === 0) {
    return new Map(ordered.map((entry, index) => [entry.lotId, index === 0 ? totalFen : 0]));
  }
  const sign = totalFen < 0 ? -1 : 1;
  const magnitude = BigInt(Math.abs(totalFen));
  const denominator = BigInt(totalWeight);
  const rows = ordered.map((entry, index) => {
    const numerator = magnitude * BigInt(weights[index]!);
    return {
      lotId: entry.lotId,
      quotient: Number(numerator / denominator),
      remainder: numerator % denominator,
    };
  });
  let undistributed = Math.abs(totalFen) - rows.reduce((sum, row) => sum + row.quotient, 0);
  const remainderOrder = [...rows].sort((left, right) => {
    if (left.remainder !== right.remainder) {
      return left.remainder > right.remainder ? -1 : 1;
    }
    return left.lotId < right.lotId ? -1 : left.lotId > right.lotId ? 1 : 0;
  });
  for (let index = 0; index < remainderOrder.length && undistributed > 0; index += 1) {
    remainderOrder[index]!.quotient += 1;
    undistributed -= 1;
  }
  return new Map(rows.map((row) => [row.lotId, sign * row.quotient]));
}
