/**
 * ELG-E3 — the producer's frozen economics.
 *
 * The economics are the frozen economics of contract 36: one cash pool, the 70/30 accounting
 * sleeves, whole lots, T+1, raw-open execution, the qfq signal lineage, the D3/D4 spacing,
 * the reservation priority, the execution blockers, the company actions, the cost slices and
 * the depth/duration risk.
 *
 * Every value is an integer and every helper is PURE: it reads the facts and the prior state
 * and it returns the derived decision. This module belongs to the PRODUCER closure; the
 * verifier implements its own rules.
 */

import {
  E3_BUY_LOT_SIZE,
  E3_COST_SLICE_BPS,
  E3_DECISION_PRIORITY,
  E3_DIVIDEND_TAX_DENOMINATOR,
  E3_DIVIDEND_TAX_NUMERATOR,
  E3_GRID_CONSTANTS,
  E3_PPM_SCALE,
  E3_POSITION_CONSTANTS,
  E3_REGIME_BUDGET_PPM,
  E3_RISK_CONSTANTS,
} from '../shared-v3/constants.js';
import { E3OrderReason, E3RiskState } from '../shared-v3/types.js';

/** The frozen rounding of contract 36: half up on non-negative operands. */
export function e3RoundHalfUp(numerator: number, denominator: number): number {
  if (denominator === 0) throw new Error('a rational denominator may not be zero');
  if (numerator < 0) return -e3RoundHalfUp(-numerator, denominator);
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** The cost slice of one fixture, in basis points. */
export function e3CostBps(costSliceId: string): number {
  const value = E3_COST_SLICE_BPS[costSliceId];
  if (value === undefined) throw new Error(`the cost slice ${costSliceId} is unknown`);
  return value;
}

/** The all-in one-way cost of a raw-open notional, in fen. */
export function e3CostFen(notionalFen: number, costBps: number): number {
  return e3RoundHalfUp(notionalFen * costBps, 10_000);
}

/** Floor a quantity to whole buy lots. */
export function e3FloorToLot(qty: number): number {
  if (qty <= 0) return 0;
  return Math.floor(qty / E3_BUY_LOT_SIZE) * E3_BUY_LOT_SIZE;
}

/** The rank of one decision reason in the frozen priority order. */
export function e3DecisionRank(reason: E3OrderReason): number {
  const index = E3_DECISION_PRIORITY.indexOf(reason);
  return index < 0 ? E3_DECISION_PRIORITY.length : index;
}

/** The grid spacing multiplier of one arm, as an exact rational. */
export function e3GridMultiplier(armId: string): { n: number; d: number } | null {
  if (armId === 'ELG-C4-D3-ATR15') {
    return {
      n: E3_GRID_CONSTANTS.d3MultiplierNumerator,
      d: E3_GRID_CONSTANTS.d3MultiplierDenominator,
    };
  }
  if (armId === 'ELG-C4-D4-ATR20') {
    return {
      n: E3_GRID_CONSTANTS.d4MultiplierNumerator,
      d: E3_GRID_CONSTANTS.d4MultiplierDenominator,
    };
  }
  return null;
}

/** The raw grid spacing, in fen: the prior ATR and the prior close only. */
export function e3GridSpacingFen(input: {
  readonly qfqAtr20Fen: number | null;
  readonly rawPriorCloseFen: number | null;
  readonly qfqPriorCloseFen: number | null;
  readonly armId: string;
}): number | null {
  const multiplier = e3GridMultiplier(input.armId);
  if (multiplier === null) return null;
  const { qfqAtr20Fen, rawPriorCloseFen, qfqPriorCloseFen } = input;
  if (qfqAtr20Fen === null || rawPriorCloseFen === null || qfqPriorCloseFen === null) return null;
  if (!Number.isFinite(qfqAtr20Fen) || qfqAtr20Fen <= 0) return null;
  if (!Number.isFinite(rawPriorCloseFen) || rawPriorCloseFen <= 0) return null;
  if (!Number.isFinite(qfqPriorCloseFen) || qfqPriorCloseFen <= 0) return null;
  const numerator = qfqAtr20Fen * rawPriorCloseFen * multiplier.n;
  const denominator = qfqPriorCloseFen * multiplier.d;
  const spacing = e3RoundHalfUp(numerator, denominator);
  return spacing < 1 ? 1 : spacing;
}

/** The buy limit of a new lower parent. */
export function e3ParentBuyLimitFen(anchorRawFen: number, spacingFen: number): number {
  return Math.floor(anchorRawFen - spacingFen);
}

/** The child sell limit of a chain: the parent raw VWAP plus the spacing. */
export function e3ChildSellLimitFen(
  parentNotionalFen: number,
  parentFilledQty: number,
  spacingFen: number,
): number | null {
  if (parentFilledQty <= 0) return null;
  return Math.ceil((parentNotionalFen + spacingFen * parentFilledQty) / parentFilledQty);
}

/** The conditional-rebuy buy limit: the parent raw VWAP minus the spacing. */
export function e3RebuyLimitFen(
  parentNotionalFen: number,
  parentFilledQty: number,
  spacingFen: number,
): number | null {
  if (parentFilledQty <= 0) return null;
  const limit = Math.floor((parentNotionalFen - spacingFen * parentFilledQty) / parentFilledQty);
  return limit < 1 ? null : limit;
}

/** Is a new parent or rebuy affordable? Equality blocks. */
export function e3GridAffordable(input: {
  readonly rawSpacingFen: number;
  readonly qty: number;
  readonly buyLimitFen: number;
  readonly sellLimitFen: number | null;
  readonly costBps: number;
}): boolean {
  if (input.qty <= 0) return false;
  if (input.sellLimitFen === null) return false;
  const spaceFen = input.rawSpacingFen * input.qty;
  const roundTripFen = e3RoundHalfUp(
    (input.buyLimitFen + input.sellLimitFen) * input.qty * input.costBps,
    10_000,
  );
  return spaceFen > roundTripFen;
}

/** The quantity of one full tactical level. */
export function e3GridLevelQty(tacticalTargetQty: number): number {
  if (tacticalTargetQty <= 0) return 0;
  return e3FloorToLot(Math.floor(tacticalTargetQty / E3_GRID_CONSTANTS.maxLevels));
}

/**
 * The evaluation of one market proposal.
 *
 * The proposal is NON-ECONOMIC: it applies the order's remaining quantity, the market
 * max-fill and the price and limit facts, and it never claims ledger sellability or chain
 * allocation. The allocation is validated by the commit, not here.
 */
export function e3Propose(input: {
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
  readonly hasReservation: boolean;
}): {
  readonly proposedQty: number;
  readonly rawOpenFen: number | null;
  readonly maxFillQty: number | null;
  readonly reasonCode: string;
} {
  const blocked = (reasonCode: string): {
    proposedQty: number;
    rawOpenFen: number | null;
    maxFillQty: number | null;
    reasonCode: string;
  } => ({
    proposedQty: 0,
    rawOpenFen: input.rawOpenFen,
    maxFillQty: input.maxFillQty,
    reasonCode,
  });
  if (input.grade === 'U') return blocked('UNKNOWN_FACT');
  if (input.isSuspended === null) return blocked('UNKNOWN_FACT');
  if (input.isSuspended === true) return blocked('SUSPENDED');
  if (input.rawOpenFen === null) return blocked('NO_MARKET');
  if (input.maxFillQty === null) return blocked('UNKNOWN_FACT');
  if (input.maxFillQty === 0) return blocked('NO_LIQUIDITY');
  if (input.side === 'buy') {
    if (input.hasReservation === false) return blocked('NO_RESERVATION');
    if (input.upperLimitFen === null) return blocked('PRICE_LIMIT_UNKNOWN');
    if (input.rawOpenFen >= input.upperLimitFen) return blocked('LIMIT_UP');
    if (input.orderType === 'LIMIT_RAW_OPEN_BUY') {
      if (input.limitPriceFen === null) return blocked('UNKNOWN_FACT');
      if (input.rawOpenFen > input.limitPriceFen) return blocked('ABOVE_LIMIT');
    }
  } else {
    if (input.lowerLimitFen === null) return blocked('PRICE_LIMIT_UNKNOWN');
    if (input.rawOpenFen <= input.lowerLimitFen) return blocked('LIMIT_DOWN');
    if (input.orderType === 'LIMIT_RAW_OPEN_SELL') {
      if (input.limitPriceFen === null) return blocked('UNKNOWN_FACT');
      if (input.rawOpenFen < input.limitPriceFen) return blocked('BELOW_LIMIT');
    }
  }
  const wanted = Math.min(input.remainingQty, input.maxFillQty);
  if (wanted <= 0) return blocked('ZERO_PROPOSAL');
  return {
    proposedQty: wanted,
    rawOpenFen: input.rawOpenFen,
    maxFillQty: input.maxFillQty,
    reasonCode: 'PROPOSAL_ACCEPTED',
  };
}

/** The reservation amount of one buy order, in fen. */
export function e3ReservationFen(input: {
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
    return notional + e3CostFen(notional, input.costBps);
  }
  if (input.upperLimitFen === null || input.upperLimitFen <= 0) return null;
  const notional = input.upperLimitFen * input.qty;
  return notional + e3CostFen(notional, input.costBps);
}

/** The initial risk rows of one cohort. */
export function e3InitialRiskRows(): E3RiskState[] {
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
      scalePpm: E3_PPM_SCALE,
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
      scalePpm: E3_PPM_SCALE,
    },
  ];
}

/** The outcome of one risk decision. */
export interface E3RiskDecision {
  readonly global: E3RiskState;
  readonly local: E3RiskState;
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
export function e3RiskDecision(input: {
  readonly armId: string;
  readonly sessionIndex: number;
  readonly priorCloseNavFen: number;
  readonly global: E3RiskState;
  readonly local: E3RiskState;
  readonly depthProfileId: string;
  readonly durationPolicyId: string;
  readonly regime: string;
  readonly breadth60Ppm: number | null;
}): E3RiskDecision {
  const constants = E3_RISK_CONSTANTS;
  const globalRebuild = input.armId === 'ELG-R15-CONTROL';

  const breadthQualifies =
    input.breadth60Ppm !== null && input.breadth60Ppm >= constants.confirmedRecoveryBreadthPpm;
  const recoveryCounter =
    breadthQualifies && input.regime !== 'riskOff' ? input.global.recoveryCounter + 1 : 0;
  const recovering = recoveryCounter >= constants.confirmedRecoverySessions;

  const reportingPeakFen = Math.max(input.global.reportingPeakFen, input.priorCloseNavFen);
  const globalDrawdownPpm =
    reportingPeakFen > 0
      ? Math.floor(((reportingPeakFen - input.priorCloseNavFen) * E3_PPM_SCALE) / reportingPeakFen)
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
  let globalScalePpm = E3_PPM_SCALE;
  if (globalDrawdownPpm >= constants.globalDrawdownThresholdPpm) {
    globalScalePpm = recovering
      ? constants.globalScaleRecoveringPpm
      : constants.globalScaleNotRecoveringPpm;
  }
  if (globalRebuild && globalState === 'REBUILD') {
    globalScalePpm = Math.min(
      E3_PPM_SCALE,
      constants.globalScaleRecoveringPpm +
        constants.rebuildStepPpm * Math.floor(rebuildCounter / constants.rebuildStepSessions),
    );
    if (globalScalePpm >= E3_PPM_SCALE) globalState = 'NORMAL';
  }

  const cooldownUntilIndex = input.local.cooldownUntilIndex;
  const inCooldown = cooldownUntilIndex !== null && input.sessionIndex <= cooldownUntilIndex;
  const peakReset =
    cooldownUntilIndex !== null && input.sessionIndex === cooldownUntilIndex + 1;
  const policyPeakFen = peakReset
    ? input.priorCloseNavFen
    : Math.max(input.local.policyPeakFen, input.priorCloseNavFen);
  const accountDrawdownPpm =
    policyPeakFen > 0
      ? Math.floor(((policyPeakFen - input.priorCloseNavFen) * E3_PPM_SCALE) / policyPeakFen)
      : 0;
  const brakePpm = e3DepthBrakePpm(input.depthProfileId);
  const exitPpm = e3DepthExitPpm(input.depthProfileId);
  const localScalePpm =
    accountDrawdownPpm >= brakePpm
      ? recovering
        ? constants.localScaleRecoveringPpm
        : constants.localScaleNotRecoveringPpm
      : E3_PPM_SCALE;

  let durationCounter = input.local.durationCounter;
  if (accountDrawdownPpm === 0 || peakReset) durationCounter = 0;
  else durationCounter += 1;

  const durationLimit = e3DurationLimit(input.durationPolicyId);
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

  const budgetPpm = E3_REGIME_BUDGET_PPM[input.regime] ?? 0;
  const zeroTarget =
    inCooldown || localState === 'DURATION_RECOVERY_HOLD' || input.regime === 'riskOff';
  const targetExposurePpm = zeroTarget
    ? 0
    : Math.floor((budgetPpm * localScalePpm * globalScalePpm) / (E3_PPM_SCALE * E3_PPM_SCALE));

  const triggerKind = depthExit
    ? 'PORTFOLIO_DEPTH_EXIT'
    : durationExit
      ? 'PORTFOLIO_DURATION_EXIT'
      : localState === 'LOCAL_BRAKE_SCALED'
        ? 'LOCAL_BRAKE'
        : 'NONE';
  const triggerReason: E3OrderReason = depthExit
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
    priorityRank: e3DecisionRank(triggerReason),
  };
}

/** The local brake of one depth profile, in ppm. */
export function e3DepthBrakePpm(depthProfileId: string): number {
  if (depthProfileId === 'MODERATE') return 150_000;
  if (depthProfileId === 'RELAXED') return 200_000;
  return 100_000;
}

/** The local exit of one depth profile, in ppm. */
export function e3DepthExitPpm(depthProfileId: string): number {
  if (depthProfileId === 'MODERATE') return 200_000;
  if (depthProfileId === 'RELAXED') return 300_000;
  return 160_000;
}

/** The duration limit of one duration policy, in sessions. */
export function e3DurationLimit(durationPolicyId: string): number | null {
  if (durationPolicyId === '30') return 30;
  if (durationPolicyId === '60') return 60;
  if (durationPolicyId === '90') return 90;
  return null;
}

/** The tax reserve of a cash dividend, in fen. */
export function e3DividendTaxFen(grossFen: number): number {
  return e3RoundHalfUp(grossFen * E3_DIVIDEND_TAX_NUMERATOR, E3_DIVIDEND_TAX_DENOMINATOR);
}

/**
 * Distribute one signed integer amount over weighted rows without creating or losing a unit.
 *
 * The distribution uses integer largest remainders over the weights, with the lexical row id
 * as the tie-break. A zero total weight gives the whole amount to the lexically first row.
 */
export function e3DistributeInteger(
  totalFen: number,
  rows: readonly { readonly id: string; readonly weight: number }[],
): Map<string, number> {
  if (!Number.isSafeInteger(totalFen)) {
    throw new Error('a distributed amount must be a safe integer');
  }
  const ordered = [...rows].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  if (ordered.length === 0) return new Map();
  for (const row of ordered) {
    if (!Number.isSafeInteger(row.weight) || row.weight < 0) {
      throw new Error('a distribution weight must be a non-negative safe integer');
    }
  }
  const totalWeight = ordered.reduce((sum, row) => sum + row.weight, 0);
  if (totalWeight === 0) {
    return new Map(ordered.map((row, index) => [row.id, index === 0 ? totalFen : 0]));
  }
  const sign = totalFen < 0 ? -1 : 1;
  const magnitude = BigInt(Math.abs(totalFen));
  const denominator = BigInt(totalWeight);
  const shares = ordered.map((row) => {
    const numerator = magnitude * BigInt(row.weight);
    return {
      id: row.id,
      quotient: Number(numerator / denominator),
      remainder: numerator % denominator,
    };
  });
  let undistributed = Math.abs(totalFen) - shares.reduce((sum, row) => sum + row.quotient, 0);
  const remainderOrder = [...shares].sort((left, right) => {
    if (left.remainder !== right.remainder) {
      return left.remainder > right.remainder ? -1 : 1;
    }
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  for (let index = 0; index < remainderOrder.length && undistributed > 0; index += 1) {
    remainderOrder[index]!.quotient += 1;
    undistributed -= 1;
  }
  return new Map(shares.map((row) => [row.id, sign * row.quotient]));
}

/** The position constants of the E3, re-exported for the decision layer. */
export const E3_POSITION = E3_POSITION_CONSTANTS;
