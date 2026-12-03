/**
 * ELG-E2 — the verifier's own frozen economics.
 *
 * An independent implementation of the frozen rules of contract §10 and of contract 36. The
 * verifier never reads a producer-supplied economic value: every number below is derived
 * here from the sealed facts and from the verifier's own prior state.
 */

import { verifierRoundHalfUp } from './canonical.js';

/** The frozen cost slices, in basis points. */
export const V_COST_SLICE_BPS: Readonly<Record<string, number>> = Object.freeze({
  '5bp': 5,
  '20bp': 20,
  '50bp': 50,
});

/** The frozen regime budgets, in parts per million. */
export const V_REGIME_BUDGET_PPM: Readonly<Record<string, number>> = Object.freeze({
  strong: 900_000,
  riskOn: 850_000,
  recovery: 0,
  riskOff: 0,
});

/** The frozen risk constants. */
export const V_RISK_CONSTANTS = Object.freeze({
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
export const V_POSITION_CONSTANTS = Object.freeze({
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
export const V_GRID_CONSTANTS = Object.freeze({
  maxLevels: 3,
  d3MultiplierNumerator: 3,
  d3MultiplierDenominator: 2,
  d4MultiplierNumerator: 2,
  d4MultiplierDenominator: 1,
});

/** The frozen decision priority, in the frozen order. */
export const V_DECISION_PRIORITY: readonly string[] = Object.freeze([
  'PORTFOLIO_DEPTH_EXIT',
  'PORTFOLIO_DURATION_EXIT',
  'HARD_STOP',
  'TRAILING_STOP',
  'INVALIDATION',
  'PROFIT_TIER_1',
  'PROFIT_TIER_2',
  'GRID_SEED',
  'GRID_PARENT',
  'GRID_CHILD',
  'GRID_REBUY',
  'REBALANCE_EXIT',
  'REBALANCE_SELL',
  'REBALANCE_BUY',
]);

/** The rank of one decision reason in the frozen priority. */
export function vDecisionRank(reason: string): number {
  const index = V_DECISION_PRIORITY.indexOf(reason);
  return index < 0 ? V_DECISION_PRIORITY.length : index;
}

/** The cost slice of one fixture, in basis points. */
export function vCostBps(costSliceId: string): number {
  const value = V_COST_SLICE_BPS[costSliceId];
  if (value === undefined) throw new Error(`the cost slice ${costSliceId} is unknown`);
  return value;
}

/** The all-in one-way cost of a raw-open notional, in fen. */
export function vCostFen(notionalFen: number, costBps: number): number {
  return verifierRoundHalfUp(notionalFen * costBps, 10_000);
}

/** Floor a quantity to whole buy lots. */
export function vFloorToLot(qty: number): number {
  if (qty <= 0) return 0;
  return Math.floor(qty / 100) * 100;
}

/** The grid spacing multiplier of one arm, as an exact rational. */
export function vGridMultiplier(armId: string): { n: number; d: number } | null {
  if (armId === 'ELG-C4-D3-ATR15') {
    return { n: V_GRID_CONSTANTS.d3MultiplierNumerator, d: V_GRID_CONSTANTS.d3MultiplierDenominator };
  }
  if (armId === 'ELG-C4-D4-ATR20') {
    return { n: V_GRID_CONSTANTS.d4MultiplierNumerator, d: V_GRID_CONSTANTS.d4MultiplierDenominator };
  }
  return null;
}

/** The raw grid spacing, in fen. */
export function vGridSpacingFen(input: {
  readonly qfqAtr20Fen: number | null;
  readonly rawCloseFen: number | null;
  readonly qfqCloseFen: number | null;
  readonly armId: string;
}): number | null {
  const multiplier = vGridMultiplier(input.armId);
  if (multiplier === null) return null;
  const { qfqAtr20Fen, rawCloseFen, qfqCloseFen } = input;
  if (qfqAtr20Fen === null || rawCloseFen === null || qfqCloseFen === null) return null;
  if (qfqAtr20Fen <= 0 || rawCloseFen <= 0 || qfqCloseFen <= 0) return null;
  const spacing = verifierRoundHalfUp(
    qfqAtr20Fen * rawCloseFen * multiplier.n,
    qfqCloseFen * multiplier.d,
  );
  return spacing < 1 ? 1 : spacing;
}

/** The buy limit of a new lower parent. */
export function vParentBuyLimitFen(anchorRawFen: number, spacingFen: number): number {
  return Math.floor(anchorRawFen - spacingFen);
}

/** The child sell limit of a chain: the parent raw VWAP plus the spacing. */
export function vChildSellLimitFen(
  parentNotionalFen: number,
  parentFilledQty: number,
  spacingFen: number,
): number | null {
  if (parentFilledQty <= 0) return null;
  return Math.ceil((parentNotionalFen + spacingFen * parentFilledQty) / parentFilledQty);
}

/** The conditional-rebuy buy limit: the parent raw VWAP minus the spacing. */
export function vRebuyLimitFen(
  parentNotionalFen: number,
  parentFilledQty: number,
  spacingFen: number,
): number | null {
  if (parentFilledQty <= 0) return null;
  const limit = Math.floor((parentNotionalFen - spacingFen * parentFilledQty) / parentFilledQty);
  return limit < 1 ? null : limit;
}

/** Is a new parent or rebuy affordable? Equality blocks. */
export function vGridAffordable(input: {
  readonly rawSpacingFen: number;
  readonly qty: number;
  readonly buyLimitFen: number;
  readonly sellLimitFen: number | null;
  readonly costBps: number;
}): boolean {
  if (input.qty <= 0) return false;
  if (input.sellLimitFen === null) return false;
  const spaceFen = input.rawSpacingFen * input.qty;
  const roundTripFen = verifierRoundHalfUp(
    (input.buyLimitFen + input.sellLimitFen) * input.qty * input.costBps,
    10_000,
  );
  return spaceFen > roundTripFen;
}

/** The quantity of one full tactical level. */
export function vGridLevelQty(tacticalTargetQty: number): number {
  if (tacticalTargetQty <= 0) return 0;
  return vFloorToLot(Math.floor(tacticalTargetQty / V_GRID_CONSTANTS.maxLevels));
}

/** The result of one eligible attempt. */
export interface VAttemptEvaluation {
  readonly outcome: 'FILLED' | 'PARTIAL' | 'NO_FILL' | 'BLOCKED';
  readonly reasonCode: string | null;
  readonly filledQty: number;
  readonly rawOpenFen: number | null;
}

/** Evaluate one eligible attempt against the sealed facts. */
export function vEvaluateAttempt(input: {
  readonly side: 'buy' | 'sell';
  readonly orderType: string;
  readonly limitPriceFen: number | null;
  readonly remainingQty: number;
  readonly rawOpenFen: number | null;
  readonly maxFillQty: number | null;
  readonly isSuspended: boolean | null;
  readonly upperLimitFen: number | null;
  readonly lowerLimitFen: number | null;
  readonly grade: string;
}): VAttemptEvaluation {
  const block = (reasonCode: string): VAttemptEvaluation => ({
    outcome: 'BLOCKED',
    reasonCode,
    filledQty: 0,
    rawOpenFen: input.rawOpenFen,
  });
  if (input.grade === 'U') return block('UNKNOWN_FACT');
  if (input.isSuspended === null) return block('UNKNOWN_FACT');
  if (input.isSuspended === true) return block('SUSPENDED');
  if (input.rawOpenFen === null) return block('NO_MARKET');
  if (input.maxFillQty === null) return block('UNKNOWN_FACT');
  if (input.maxFillQty === 0) return block('NO_LIQUIDITY');
  if (input.side === 'buy') {
    if (input.upperLimitFen === null) return block('PRICE_LIMIT_UNKNOWN');
    if (input.rawOpenFen >= input.upperLimitFen) return block('LIMIT_UP');
    if (input.orderType === 'LIMIT_RAW_OPEN_BUY') {
      if (input.limitPriceFen === null) return block('UNKNOWN_FACT');
      if (input.rawOpenFen > input.limitPriceFen) {
        return {
          outcome: 'NO_FILL',
          reasonCode: 'ABOVE_LIMIT',
          filledQty: 0,
          rawOpenFen: input.rawOpenFen,
        };
      }
    }
  } else {
    if (input.lowerLimitFen === null) return block('PRICE_LIMIT_UNKNOWN');
    if (input.rawOpenFen <= input.lowerLimitFen) return block('LIMIT_DOWN');
    if (input.orderType === 'LIMIT_RAW_OPEN_SELL') {
      if (input.limitPriceFen === null) return block('UNKNOWN_FACT');
      if (input.rawOpenFen < input.limitPriceFen) {
        return {
          outcome: 'NO_FILL',
          reasonCode: 'BELOW_LIMIT',
          filledQty: 0,
          rawOpenFen: input.rawOpenFen,
        };
      }
    }
  }
  const wanted = Math.min(input.remainingQty, input.maxFillQty);
  if (wanted <= 0) {
    return {
      outcome: 'NO_FILL',
      reasonCode: 'NOTHING_REMAINING',
      filledQty: 0,
      rawOpenFen: input.rawOpenFen,
    };
  }
  return {
    outcome: wanted < input.remainingQty ? 'PARTIAL' : 'FILLED',
    reasonCode: null,
    filledQty: wanted,
    rawOpenFen: input.rawOpenFen,
  };
}

/** The reservation amount of one buy order, in fen. */
export function vReservationFen(input: {
  readonly side: 'buy' | 'sell';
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
    return notional + vCostFen(notional, input.costBps);
  }
  if (input.upperLimitFen === null || input.upperLimitFen <= 0) return null;
  const notional = input.upperLimitFen * input.qty;
  return notional + vCostFen(notional, input.costBps);
}

/** The local brake of one depth profile, in ppm. */
export function vDepthBrakePpm(depthProfileId: string): number {
  if (depthProfileId === 'MODERATE') return 150_000;
  if (depthProfileId === 'RELAXED') return 200_000;
  return 100_000;
}

/** The local exit of one depth profile, in ppm. */
export function vDepthExitPpm(depthProfileId: string): number {
  if (depthProfileId === 'MODERATE') return 200_000;
  if (depthProfileId === 'RELAXED') return 300_000;
  return 160_000;
}

/** The duration limit of one duration policy, in sessions. */
export function vDurationLimit(durationPolicyId: string): number | null {
  if (durationPolicyId === '30') return 30;
  if (durationPolicyId === '60') return 60;
  if (durationPolicyId === '90') return 90;
  return null;
}

/** The initial risk rows of one cohort. */
export function vInitialRiskRows(): VRiskRow[] {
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

/** The verifier's view of one risk row. */
export interface VRiskRow {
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

/** The result of one risk decision. */
export interface VRiskDecision {
  readonly global: VRiskRow;
  readonly local: VRiskRow;
  readonly depthExit: boolean;
  readonly durationExit: boolean;
  readonly triggerKind: string;
  readonly priorityRank: number;
}

/** The risk decision of one session. */
export function vRiskDecision(input: {
  readonly armId: string;
  readonly sessionIndex: number;
  readonly priorCloseNavFen: number;
  readonly global: VRiskRow;
  readonly local: VRiskRow;
  readonly depthProfileId: string;
  readonly durationPolicyId: string;
  readonly regime: string;
  readonly breadth60Ppm: number | null;
}): VRiskDecision {
  const k = V_RISK_CONSTANTS;
  const gradualRebuild = input.armId === 'ELG-R15-CONTROL';

  const breadthQualifies =
    input.breadth60Ppm !== null && input.breadth60Ppm >= k.confirmedRecoveryBreadthPpm;
  const recoveryCounter =
    breadthQualifies && input.regime !== 'riskOff' ? input.global.recoveryCounter + 1 : 0;
  const recovering = recoveryCounter >= k.confirmedRecoverySessions;

  const reportingPeakFen = Math.max(input.global.reportingPeakFen, input.priorCloseNavFen);
  const globalDrawdownPpm =
    reportingPeakFen > 0
      ? Math.floor(((reportingPeakFen - input.priorCloseNavFen) * 1_000_000) / reportingPeakFen)
      : 0;

  let globalState = input.global.state;
  let rebuildCounter = 0;
  if (gradualRebuild) {
    if (globalState === 'NORMAL' && globalDrawdownPpm >= k.globalDrawdownThresholdPpm) {
      globalState = 'DEFENSIVE';
      rebuildCounter = 0;
    } else if (globalState === 'DEFENSIVE') {
      if (globalDrawdownPpm >= k.globalDrawdownThresholdPpm) rebuildCounter = 0;
      else if (recovering) {
        globalState = 'REBUILD';
        rebuildCounter = 1;
      }
    } else if (globalState === 'REBUILD') {
      if (globalDrawdownPpm >= k.globalDrawdownThresholdPpm) {
        globalState = 'DEFENSIVE';
        rebuildCounter = 0;
      } else rebuildCounter = input.global.recoveryCounter + 1;
    }
  }

  let globalScalePpm = 1_000_000;
  if (globalDrawdownPpm >= k.globalDrawdownThresholdPpm) {
    globalScalePpm = recovering ? k.globalScaleRecoveringPpm : k.globalScaleNotRecoveringPpm;
  }
  if (gradualRebuild && globalState === 'REBUILD') {
    globalScalePpm = Math.min(
      1_000_000,
      k.globalScaleRecoveringPpm +
        k.rebuildStepPpm * Math.floor(rebuildCounter / k.rebuildStepSessions),
    );
    if (globalScalePpm >= 1_000_000) globalState = 'NORMAL';
  }

  const cooldownUntilIndex = input.local.cooldownUntilIndex;
  const inCooldown = cooldownUntilIndex !== null && input.sessionIndex <= cooldownUntilIndex;
  const peakReset = cooldownUntilIndex !== null && input.sessionIndex === cooldownUntilIndex + 1;
  const policyPeakFen = peakReset
    ? input.priorCloseNavFen
    : Math.max(input.local.policyPeakFen, input.priorCloseNavFen);
  const accountDrawdownPpm =
    policyPeakFen > 0
      ? Math.floor(((policyPeakFen - input.priorCloseNavFen) * 1_000_000) / policyPeakFen)
      : 0;
  const brakePpm = vDepthBrakePpm(input.depthProfileId);
  const exitPpm = vDepthExitPpm(input.depthProfileId);
  const localScalePpm =
    accountDrawdownPpm >= brakePpm
      ? recovering
        ? k.localScaleRecoveringPpm
        : k.localScaleNotRecoveringPpm
      : 1_000_000;

  let durationCounter = input.local.durationCounter;
  if (accountDrawdownPpm === 0 || peakReset) durationCounter = 0;
  else durationCounter += 1;

  const durationLimit = vDurationLimit(input.durationPolicyId);
  const depthExit = accountDrawdownPpm >= exitPpm && !inCooldown;
  const durationExit =
    durationLimit !== null &&
    durationCounter >= durationLimit &&
    !inCooldown &&
    input.local.state !== 'DURATION_RECOVERY_HOLD';

  let nextCooldownUntilIndex = cooldownUntilIndex;
  let localState = input.local.state;
  if (depthExit) {
    nextCooldownUntilIndex = input.sessionIndex + k.cooldownSessions;
    localState = 'EXIT_PENDING';
  } else if (durationExit) {
    nextCooldownUntilIndex = input.sessionIndex + k.cooldownSessions;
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

  const budgetPpm = V_REGIME_BUDGET_PPM[input.regime] ?? 0;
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
  const triggerReason = depthExit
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
    priorityRank: vDecisionRank(triggerReason),
  };
}

/**
 * Split a signed realized profit and loss across the consumed lots.
 *
 * The split uses the integer largest-remainder method over the allocated raw basis plus the
 * allocated buy cost, with the lexical lot id as the tie-break, so no fen is created and no
 * fen is lost.
 */
export function vAllocateRealizedPnlFen(
  totalFen: number,
  allocations: readonly { readonly lotId: string; readonly rawBasisFen: number; readonly buyCostFen: number }[],
): Map<string, number> {
  const ordered = [...allocations].sort((left, right) =>
    left.lotId < right.lotId ? -1 : left.lotId > right.lotId ? 1 : 0,
  );
  if (ordered.length === 0) return new Map();
  const weights = ordered.map((entry) => entry.rawBasisFen + entry.buyCostFen);
  for (const weight of weights) {
    if (!Number.isSafeInteger(weight) || weight < 0) {
      throw new Error('the realized profit and loss weights must be non-negative safe integers');
    }
  }
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  if (totalWeight === 0) {
    return new Map(ordered.map((entry, index) => [entry.lotId, index === 0 ? totalFen : 0]));
  }
  const negative = totalFen < 0;
  const magnitude = BigInt(Math.abs(totalFen));
  const denominator = BigInt(totalWeight);
  const shares = ordered.map((entry, index) => {
    const numerator = magnitude * BigInt(weights[index]!);
    return {
      lotId: entry.lotId,
      quotient: Number(numerator / denominator),
      remainder: numerator % denominator,
    };
  });
  let undistributed = Math.abs(totalFen) - shares.reduce((sum, share) => sum + share.quotient, 0);
  const ranked = [...shares].sort((left, right) => {
    if (left.remainder !== right.remainder) {
      return left.remainder > right.remainder ? -1 : 1;
    }
    return left.lotId < right.lotId ? -1 : left.lotId > right.lotId ? 1 : 0;
  });
  for (let index = 0; index < ranked.length && undistributed > 0; index += 1) {
    ranked[index]!.quotient += 1;
    undistributed -= 1;
  }
  const sign = negative ? -1 : 1;
  return new Map(shares.map((share) => [share.lotId, sign * share.quotient]));
}
