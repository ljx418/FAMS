/** PHASE41 independent replay fork. Origin verifier-v3/economics.ts SHA256 8b1e8fbae0d6e2d3baeab2fb2daccbc42f2066e9c5116a90e2081db5052c8ae8.
 * Delta: local path relocation and explicitly dated quantity/tick context only.
 * Original accepted verifier bytes remain unchanged. */
/**
 * ELG-E3 — the VERIFIER's own frozen economics.
 *
 * These are the verifier's own implementations of the frozen economics of contract 36 §7 and
 * of the inherited ER0 risk state machine. They are written from the contract, NOT from the
 * producer's source: the producer's algorithms are never copied and the producer's modules
 * are never imported. Only the PURE LITERAL numbers of `shared-v3/constants.js` are borrowed,
 * because contract 92 §9 permits exactly that.
 *
 * Every function here is PURE: it reads its arguments and it returns the derived value. It
 * never reads a producer-supplied after value.
 */

import {
  E3_BUY_LOT_SIZE,
  E3_COST_SLICE_BPS,
  E3_DECISION_PRIORITY,
  E3_DIVIDEND_TAX_DENOMINATOR,
  E3_DIVIDEND_TAX_NUMERATOR,
  E3_GRID_CONSTANTS,
  E3_PPM_SCALE,
  E3_REGIME_BUDGET_PPM,
  E3_RISK_CONSTANTS,
} from '../../../shared-v3/constants.js';
import type { V3OrderReason, V3RiskState } from './types.js';

/**
 * The verifier's own half-up rounding.
 *
 * The rule is the frozen rule of contract 36 §7.2: the result is the integer nearest to the
 * rational value and a tie rounds AWAY from zero. The implementation is exact integer
 * arithmetic: it never uses a binary floating point approximation.
 */
export function v3RoundHalfUp(numerator: number, denominator: number): number {
  if (!Number.isSafeInteger(numerator)) {
    throw new Error('a rounded numerator must be a safe integer');
  }
  if (!Number.isSafeInteger(denominator)) {
    throw new Error('a rounded denominator must be a safe integer');
  }
  if (denominator === 0) throw new Error('a rational denominator may not be zero');
  if (denominator < 0) return v3RoundHalfUp(-numerator, -denominator);
  if (numerator < 0) return -v3RoundHalfUp(-numerator, denominator);
  const quotient = Math.floor(numerator / denominator);
  const remainder = numerator - quotient * denominator;
  return remainder * 2 >= denominator ? quotient + 1 : quotient;
}

/** The cost slice of one fixture, in basis points. */
export function v3CostBps(costSliceId: string): number {
  const value = E3_COST_SLICE_BPS[costSliceId];
  if (value === undefined) throw new Error(`the cost slice ${costSliceId} is unknown`);
  return value;
}

/**
 * The all-in one-way cost of one raw-open notional, in fen.
 *
 * The cost is a fraction of the RAW-OPEN notional and it is rounded to the nearest fen by
 * half-up. It is charged on both buys and sells and it is the ONLY transaction cost.
 */
export function v3CostFen(notionalFen: number, costBps: number): number {
  return v3RoundHalfUp(notionalFen * costBps, 10_000);
}

/** Floor a quantity to whole buy lots. */
export function v3FloorToLot(qty: number): number {
  if (qty <= 0) return 0;
  return Math.floor(qty / E3_BUY_LOT_SIZE) * E3_BUY_LOT_SIZE;
}

/** The rank of one decision reason in the frozen priority order of contract 36 §7.3. */
export function v3DecisionRank(reason: string): number {
  const index = (E3_DECISION_PRIORITY as readonly string[]).indexOf(reason);
  return index < 0 ? E3_DECISION_PRIORITY.length : index;
}

/** The grid spacing multiplier of one arm, as an exact rational. */
export function v3GridMultiplier(armId: string): { n: number; d: number } | null {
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

/**
 * The raw grid spacing of one arm, in fen.
 *
 * The spacing is the rational `roundHalfUp(qfqAtr20Fen * rawPriorCloseFen * multiplierNumerator,
 * qfqPriorCloseFen * multiplierDenominator)` and it is at least one fen. The factor is
 * positive; a missing, non-positive or mismatched fact yields null and blocks new orders.
 */
export function v3GridSpacingFen(input: {
  readonly qfqAtr20Fen: number | null;
  readonly rawPriorCloseFen: number | null;
  readonly qfqPriorCloseFen: number | null;
  readonly armId: string;
}): number | null {
  const multiplier = v3GridMultiplier(input.armId);
  if (multiplier === null) return null;
  const { qfqAtr20Fen, rawPriorCloseFen, qfqPriorCloseFen } = input;
  if (qfqAtr20Fen === null || rawPriorCloseFen === null || qfqPriorCloseFen === null) return null;
  if (!Number.isFinite(qfqAtr20Fen) || qfqAtr20Fen <= 0) return null;
  if (!Number.isFinite(rawPriorCloseFen) || rawPriorCloseFen <= 0) return null;
  if (!Number.isFinite(qfqPriorCloseFen) || qfqPriorCloseFen <= 0) return null;
  const numerator = qfqAtr20Fen * rawPriorCloseFen * multiplier.n;
  const denominator = qfqPriorCloseFen * multiplier.d;
  const spacing = v3RoundHalfUp(numerator, denominator);
  return spacing < 1 ? 1 : spacing;
}

/** The buy limit of a new lower parent: the anchor minus the spacing, rounded DOWN. */
export function v3ParentBuyLimitFen(anchorRawFen: number, spacingFen: number): number {
  return Math.floor(anchorRawFen - spacingFen);
}

/**
 * The child sell limit of a chain: the rational parent raw VWAP plus the spacing, rounded UP.
 */
export function v3ChildSellLimitFen(
  parentNotionalFen: number,
  parentFilledQty: number,
  spacingFen: number,
): number | null {
  if (parentFilledQty <= 0) return null;
  return Math.ceil((parentNotionalFen + spacingFen * parentFilledQty) / parentFilledQty);
}

/** The conditional-rebuy buy limit: the parent raw VWAP minus the spacing, rounded DOWN. */
export function v3RebuyLimitFen(
  parentNotionalFen: number,
  parentFilledQty: number,
  spacingFen: number,
): number | null {
  if (parentFilledQty <= 0) return null;
  const limit = Math.floor((parentNotionalFen - spacingFen * parentFilledQty) / parentFilledQty);
  return limit < 1 ? null : limit;
}

/** Is a new parent or rebuy affordable? EQUALITY BLOCKS. */
export function v3GridAffordable(input: {
  readonly rawSpacingFen: number;
  readonly qty: number;
  readonly buyLimitFen: number;
  readonly sellLimitFen: number | null;
  readonly costBps: number;
}): boolean {
  if (input.qty <= 0) return false;
  if (input.sellLimitFen === null) return false;
  const spaceFen = input.rawSpacingFen * input.qty;
  const roundTripFen = v3RoundHalfUp(
    (input.buyLimitFen + input.sellLimitFen) * input.qty * input.costBps,
    10_000,
  );
  return spaceFen > roundTripFen;
}

/** The quantity of one full tactical grid level. */
export function v3GridLevelQty(tacticalTargetQty: number): number {
  if (tacticalTargetQty <= 0) return 0;
  return v3FloorToLot(Math.floor(tacticalTargetQty / E3_GRID_CONSTANTS.maxLevels));
}

/**
 * The tax reserve of one cash dividend, in fen.
 *
 * The reserve is the frozen simplified twenty percent of the gross receivable and it is
 * rounded to the nearest fen by half-up.
 */
export function v3DividendTaxFen(grossFen: number): number {
  return v3RoundHalfUp(grossFen * E3_DIVIDEND_TAX_NUMERATOR, E3_DIVIDEND_TAX_DENOMINATOR);
}

/**
 * Distribute one signed integer amount over weighted rows without creating or losing a unit.
 *
 * The distribution is the integer LARGEST-REMAINDER method over the weights. A tie of the
 * remainder is broken by the LEXICAL row id. A zero total weight gives the whole amount to
 * the lexically first row. The sum of the shares is always exactly the amount.
 */
export function v3DistributeInteger(
  totalFen: number,
  rows: readonly { readonly id: string; readonly weight: number }[],
): Map<string, number> {
  if (!Number.isSafeInteger(totalFen)) {
    throw new Error('a distributed amount must be a safe integer');
  }
  const ordered = [...rows].sort((left, right) =>
    left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
  );
  if (ordered.length === 0) return new Map();
  for (const row of ordered) {
    if (!Number.isSafeInteger(row.weight) || row.weight < 0) {
      throw new Error('a distribution weight must be a non-negative safe integer');
    }
  }
  const totalWeight = ordered.reduce((sum, row) => sum + row.weight, 0);
  if (totalWeight === 0) {
    const result = new Map<string, number>();
    ordered.forEach((row, index) => result.set(row.id, index === 0 ? totalFen : 0));
    return result;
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
  const distributed = shares.reduce((sum, row) => sum + row.quotient, 0);
  let undistributed = Math.abs(totalFen) - distributed;
  const byRemainder = [...shares].sort((left, right) => {
    if (left.remainder !== right.remainder) return left.remainder > right.remainder ? -1 : 1;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  for (const row of byRemainder) {
    if (undistributed <= 0) break;
    row.quotient += 1;
    undistributed -= 1;
  }
  const result = new Map<string, number>();
  for (const row of shares) result.set(row.id, sign * row.quotient);
  return result;
}

/** The local brake of one depth profile, in ppm. */
export function v3DepthBrakePpm(depthProfileId: string): number {
  if (depthProfileId === 'MODERATE') return 150_000;
  if (depthProfileId === 'RELAXED') return 200_000;
  return 100_000;
}

/** The local exit of one depth profile, in ppm. */
export function v3DepthExitPpm(depthProfileId: string): number {
  if (depthProfileId === 'MODERATE') return 200_000;
  if (depthProfileId === 'RELAXED') return 300_000;
  return 160_000;
}

/** The duration limit of one duration policy, in sessions. `OFF` has no limit. */
export function v3DurationLimit(durationPolicyId: string): number | null {
  if (durationPolicyId === '30') return 30;
  if (durationPolicyId === '60') return 60;
  if (durationPolicyId === '90') return 90;
  return null;
}

/** The initial risk rows of one cohort. */
export function v3InitialRiskRows(): V3RiskState[] {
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
export interface V3RiskDecision {
  readonly global: V3RiskState;
  readonly local: V3RiskState;
  readonly depthExit: boolean;
  readonly durationExit: boolean;
  readonly triggerKind: string;
  readonly priorityRank: number;
}

/**
 * The risk decision of one session.
 *
 * The decision is derived from the prior risk rows, the prior NAV and the sealed facts, in
 * the order of the accepted ER0 state machine:
 *
 *   - the confirmed recovery needs five consecutive decision sessions with breadth60 at or
 *     above sixty percent and a regime that is not `riskOff`;
 *   - the global reporting peak never resets and the global drawdown is measured against it;
 *   - the local policy peak resets on the first decision session after the cooldown;
 *   - the depth exit wins over the duration exit and the cooldown is twenty sessions long;
 *   - the target exposure is the regime budget multiplied by the local scale and the global
 *     scale, and a lower priority can never reverse a zero target.
 */
export function v3RiskDecision(input: {
  readonly armId: string;
  readonly sessionIndex: number;
  readonly priorCloseNavFen: number;
  readonly global: V3RiskState;
  readonly local: V3RiskState;
  readonly depthProfileId: string;
  readonly durationPolicyId: string;
  readonly regime: string;
  readonly breadth60Ppm: number | null;
}): V3RiskDecision {
  const constants = E3_RISK_CONSTANTS;
  // The gradual rebuild belongs to the R15 arm only; the C4-derived arms keep the baseline
  // global defensive scale and never enter REBUILD.
  const gradualRebuild = input.armId === 'ELG-R15-CONTROL';

  // ---- the confirmed recovery -------------------------------------------------------------------
  const breadthQualifies =
    input.breadth60Ppm !== null && input.breadth60Ppm >= constants.confirmedRecoveryBreadthPpm;
  const recoveryCounter =
    breadthQualifies && input.regime !== 'riskOff' ? input.global.recoveryCounter + 1 : 0;
  const recovering = recoveryCounter >= constants.confirmedRecoverySessions;

  // ---- the global scope -------------------------------------------------------------------------
  const reportingPeakFen = Math.max(input.global.reportingPeakFen, input.priorCloseNavFen);
  const globalDrawdownPpm =
    reportingPeakFen > 0
      ? Math.floor(((reportingPeakFen - input.priorCloseNavFen) * E3_PPM_SCALE) / reportingPeakFen)
      : 0;
  let globalState = input.global.state;
  let rebuildCounter = 0;
  if (gradualRebuild) {
    if (globalState === 'NORMAL' && globalDrawdownPpm >= constants.globalDrawdownThresholdPpm) {
      globalState = 'DEFENSIVE';
      rebuildCounter = 0;
    } else if (globalState === 'DEFENSIVE') {
      if (globalDrawdownPpm >= constants.globalDrawdownThresholdPpm) {
        rebuildCounter = 0;
      } else if (recovering) {
        globalState = 'REBUILD';
        rebuildCounter = 1;
      }
    } else if (globalState === 'REBUILD') {
      if (globalDrawdownPpm >= constants.globalDrawdownThresholdPpm) {
        globalState = 'DEFENSIVE';
        rebuildCounter = 0;
      } else {
        rebuildCounter = input.global.recoveryCounter + 1;
      }
    }
  }
  let globalScalePpm = E3_PPM_SCALE;
  if (globalDrawdownPpm >= constants.globalDrawdownThresholdPpm) {
    globalScalePpm = recovering
      ? constants.globalScaleRecoveringPpm
      : constants.globalScaleNotRecoveringPpm;
  }
  if (gradualRebuild && globalState === 'REBUILD') {
    globalScalePpm = Math.min(
      E3_PPM_SCALE,
      constants.globalScaleRecoveringPpm +
        constants.rebuildStepPpm * Math.floor(rebuildCounter / constants.rebuildStepSessions),
    );
    if (globalScalePpm >= E3_PPM_SCALE) globalState = 'NORMAL';
  }

  // ---- the local scope --------------------------------------------------------------------------
  const cooldownUntilIndex = input.local.cooldownUntilIndex;
  const inCooldown = cooldownUntilIndex !== null && input.sessionIndex <= cooldownUntilIndex;
  const peakReset = cooldownUntilIndex !== null && input.sessionIndex === cooldownUntilIndex + 1;
  const policyPeakFen = peakReset
    ? input.priorCloseNavFen
    : Math.max(input.local.policyPeakFen, input.priorCloseNavFen);
  const accountDrawdownPpm =
    policyPeakFen > 0
      ? Math.floor(((policyPeakFen - input.priorCloseNavFen) * E3_PPM_SCALE) / policyPeakFen)
      : 0;
  const brakePpm = v3DepthBrakePpm(input.depthProfileId);
  const exitPpm = v3DepthExitPpm(input.depthProfileId);
  const localScalePpm =
    accountDrawdownPpm >= brakePpm
      ? recovering
        ? constants.localScaleRecoveringPpm
        : constants.localScaleNotRecoveringPpm
      : E3_PPM_SCALE;

  let durationCounter = input.local.durationCounter;
  if (accountDrawdownPpm === 0 || peakReset) durationCounter = 0;
  else durationCounter += 1;

  const durationLimit = v3DurationLimit(input.durationPolicyId);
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

  // ---- the signed target exposure ------------------------------------------------------------------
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
  const triggerReason: V3OrderReason = depthExit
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
      // The local row MIRRORS the reporting peak of the global row as it stands BEFORE the
      // update of this session; the reporting peak itself never resets.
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
    priorityRank: v3DecisionRank(triggerReason),
  };
}
