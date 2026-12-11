/**
 * DLV3-401 — the attribution, the turnover and the concentration (pure).
 *
 * Every amount is an integer number of FEN and every accumulation is an
 * integer addition: the 0.01 CNY tolerance of the contract is exactly one
 * fen. The attribution is a CONSERVATION identity: the change of the equity
 * must be explained within one fen, and a larger residual is a failure, never
 * a patched number.
 */

import {
  ARM_DIFFERENCE_LABELS, assertFen, PerformanceContractError, type ArmDifferenceLabel, type Fen,
} from './contracts.js';

/** The tolerance of the attribution identity: one fen. */
export const ATTRIBUTION_TOLERANCE_FEN = 1;

function exactFen(values: readonly number[], label: string): Fen {
  const total = values.reduce((sum, value) => sum + BigInt(assertFen(value, label)), 0n);
  return assertFen(Number(total), label);
}

function subtractFen(left: Fen, right: Fen, label: string): Fen {
  return exactFen([left, -right], label);
}

export interface AttributionInputs {
  /** the equity at the window start, in FEN */
  startingEquityFen: Fen;
  /** the equity at the window end, in FEN */
  endingEquityFen: Fen;
  coreRealizedFen: Fen;
  coreUnrealizedFen: Fen;
  satelliteRealizedFen: Fen;
  satelliteUnrealizedFen: Fen;
  netCashDividendsFen: Fen;
  commissionFen: Fen;
  stampDutyFen: Fen;
  slippageFen: Fen;
  /** the cash interest; the plan freezes it at 0 */
  cashInterestFen: Fen;
  /** every other explicit item */
  otherItemsFen: Fen;
}

export interface AttributionResult {
  equityChangeFen: Fen;
  explainedFen: Fen;
  residualFen: Fen;
  withinTolerance: boolean;
  components: {
    coreRealizedFen: Fen;
    coreUnrealizedFen: Fen;
    satelliteRealizedFen: Fen;
    satelliteUnrealizedFen: Fen;
    netCashDividendsFen: Fen;
    commissionFen: Fen;
    stampDutyFen: Fen;
    slippageFen: Fen;
    cashInterestFen: Fen;
    otherItemsFen: Fen;
  };
}

/** The attribution identity: the equity change is explained within one fen. */
export function computeAttribution(inputs: AttributionInputs): AttributionResult {
  for (const [label, value] of Object.entries(inputs)) assertFen(value, label);
  const equityChangeFen = subtractFen(inputs.endingEquityFen, inputs.startingEquityFen, 'equityChangeFen');
  const explainedFen = exactFen([
    inputs.coreRealizedFen, inputs.coreUnrealizedFen, inputs.satelliteRealizedFen, inputs.satelliteUnrealizedFen,
    inputs.netCashDividendsFen, -inputs.commissionFen, -inputs.stampDutyFen, -inputs.slippageFen,
    inputs.cashInterestFen, inputs.otherItemsFen,
  ], 'explainedFen');
  const residualFen = subtractFen(equityChangeFen, explainedFen, 'residualFen');
  const withinTolerance = Math.abs(residualFen) <= ATTRIBUTION_TOLERANCE_FEN;
  if (!withinTolerance) {
    throw new PerformanceContractError('CONSERVATION_MISMATCH', `the attribution residual is ${residualFen} fen, the tolerance is ${ATTRIBUTION_TOLERANCE_FEN} fen`, {
      equityChangeFen, explainedFen, residualFen,
    });
  }
  return {
    equityChangeFen,
    explainedFen,
    residualFen,
    withinTolerance,
    components: {
      coreRealizedFen: inputs.coreRealizedFen,
      coreUnrealizedFen: inputs.coreUnrealizedFen,
      satelliteRealizedFen: inputs.satelliteRealizedFen,
      satelliteUnrealizedFen: inputs.satelliteUnrealizedFen,
      netCashDividendsFen: inputs.netCashDividendsFen,
      commissionFen: inputs.commissionFen,
      stampDutyFen: inputs.stampDutyFen,
      slippageFen: inputs.slippageFen,
      cashInterestFen: inputs.cashInterestFen,
      otherItemsFen: inputs.otherItemsFen,
    },
  };
}

export interface TurnoverInput {
  /** the gross amount of every fill, in FEN */
  fillGrossAmountsFen: readonly Fen[];
  /** the daily equity of the window, in FEN */
  dailyEquityFen: readonly Fen[];
}

/**
 * The turnover in BOTH conventions.
 *
 * `grossTurnover` is the sum of the absolute fill amounts divided by the
 * average daily equity; `oneWayTurnover` is half of it. An empty or a
 * non-positive denominator is refused: the turnover is never reported as 0.
 */
export function computeTurnover(input: TurnoverInput): {
  grossTurnover: number;
  oneWayTurnover: number;
  averageDailyEquityFen: Fen;
  totalFillGrossFen: Fen;
  fillCount: number;
} {
  if (input.dailyEquityFen.length === 0) {
    throw new PerformanceContractError('TURNOVER_DENOMINATOR_INVALID', 'the turnover has no daily equity', { fillCount: input.fillGrossAmountsFen.length });
  }
  input.dailyEquityFen.forEach((value, index) => assertFen(value, `dailyEquityFen[${index}]`));
  input.fillGrossAmountsFen.forEach((value, index) => assertFen(value, `fillGrossAmountsFen[${index}]`));
  const equitySum = input.dailyEquityFen.reduce((sum, value) => sum + BigInt(value), 0n);
  const divisor = BigInt(input.dailyEquityFen.length);
  const averageDailyEquityFen = assertFen(Number((equitySum + divisor / 2n) / divisor), 'averageDailyEquityFen');
  if (averageDailyEquityFen <= 0) {
    throw new PerformanceContractError('TURNOVER_DENOMINATOR_INVALID', `the average daily equity ${averageDailyEquityFen} fen is not positive`, { averageDailyEquityFen });
  }
  const totalFillGrossFen = exactFen(input.fillGrossAmountsFen.map((value) => Math.abs(value)), 'totalFillGrossFen');
  const grossTurnover = totalFillGrossFen / averageDailyEquityFen;
  return {
    grossTurnover,
    oneWayTurnover: grossTurnover / 2,
    averageDailyEquityFen,
    totalFillGrossFen,
    fillCount: input.fillGrossAmountsFen.length,
  };
}

export interface ClosedTrade {
  tradeId: string;
  /** the net realised result, in FEN, after the allocated costs */
  netRealizedFen: Fen;
}

/** The win rate: the breakeven trades count in the denominator and never as a win. */
export function computeWinRate(trades: readonly ClosedTrade[]): number | null {
  trades.forEach((trade, index) => assertFen(trade.netRealizedFen, `trades[${index}].netRealizedFen`));
  if (trades.length === 0) return null;
  const wins = trades.filter((t) => t.netRealizedFen > 0).length;
  return wins / trades.length;
}

/** The profit/loss ratio; null without trades or without a negative result. */
export function computeProfitLossRatio(trades: readonly ClosedTrade[]): {
  profitLossRatio: number | null;
  positiveFen: Fen;
  negativeFen: Fen;
} {
  trades.forEach((trade, index) => assertFen(trade.netRealizedFen, `trades[${index}].netRealizedFen`));
  const positiveFen = exactFen(trades.filter((t) => t.netRealizedFen > 0).map((t) => t.netRealizedFen), 'positiveFen');
  const negativeFen = exactFen(trades.filter((t) => t.netRealizedFen < 0).map((t) => t.netRealizedFen), 'negativeFen');
  const ratio = negativeFen === 0 ? null : positiveFen / Math.abs(negativeFen);
  return { profitLossRatio: ratio, positiveFen, negativeFen };
}

/** The average cash weight: the arithmetic mean of the daily cash share. */
export function computeAverageCashWeight(dailyCashFen: readonly Fen[], dailyTotalEquityFen: readonly Fen[]): number | null {
  if (dailyCashFen.length === 0 || dailyCashFen.length !== dailyTotalEquityFen.length) return null;
  dailyCashFen.forEach((value, index) => assertFen(value, `dailyCashFen[${index}]`));
  dailyTotalEquityFen.forEach((value, index) => assertFen(value, `dailyTotalEquityFen[${index}]`));
  if (dailyTotalEquityFen.some((value) => value <= 0)) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', 'the daily total equity must be positive for the cash weight', { dailyTotalEquityFen });
  }
  const weights = dailyCashFen.map((cash, i) => {
    const total = dailyTotalEquityFen[i]!;
    return cash / total;
  });
  return weights.reduce((a, v) => a + v, 0) / weights.length;
}

/**
 * The cash drag against B1: the negative sum of the previous day's cash
 * times the B1 daily return, on the COMMON days only.
 */
export function computeCashDrag(
  dailyCashFen: readonly Fen[],
  dailyB1Return: readonly number[],
  commonIndices: readonly number[],
): Fen | null {
  if (commonIndices.length === 0) return null;
  dailyCashFen.forEach((value, index) => assertFen(value, `dailyCashFen[${index}]`));
  dailyB1Return.forEach((value, index) => {
    if (!Number.isFinite(value)) throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `dailyB1Return[${index}] is not finite`, { value, index });
  });
  let dragFen = 0;
  for (const index of commonIndices) {
    if (!Number.isInteger(index) || index < 0 || index >= dailyB1Return.length || index >= dailyCashFen.length) {
      throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the common index ${index} is out of range`, { index });
    }
    const previousCash = index > 0 ? dailyCashFen[index - 1]! : 0;
    const term = assertFen(Math.round(-(previousCash * dailyB1Return[index]!)), `cashDragFen[${index}]`);
    dragFen = exactFen([dragFen, term], 'cashDragFen');
  }
  return dragFen;
}

export interface RecoveryInput {
  netCashDividendFen: Fen;
  realizedSatelliteProfitFen: Fen;
  allCostsFen: Fen;
  cumulativeExternalContributionFen: Fen;
}

/** The external recovery, the remaining economic cost and the recovery ratio. */
export function computeCostRecovery(input: RecoveryInput): {
  externalRecoveryFen: Fen;
  economicRemainingCostFen: Fen;
  recoveryRatio: number | null;
} {
  for (const [label, value] of Object.entries(input)) assertFen(value, label);
  const externalRecoveryFen = exactFen([input.netCashDividendFen, input.realizedSatelliteProfitFen, -input.allCostsFen], 'externalRecoveryFen');
  const remaining = subtractFen(input.cumulativeExternalContributionFen, externalRecoveryFen, 'economicRemainingCostFen');
  const economicRemainingCostFen = Math.max(0, remaining);
  const recoveryRatio = input.cumulativeExternalContributionFen > 0 ? externalRecoveryFen / input.cumulativeExternalContributionFen : null;
  return { externalRecoveryFen, economicRemainingCostFen, recoveryRatio };
}

export interface Contribution {
  /** the symbol or the industry */
  key: string;
  /** the net contribution, in FEN */
  netContributionFen: Fen;
}

export interface ConcentrationResult {
  concentration: number | null;
  largestPositiveKey: string | null;
  largestPositiveFen: Fen;
  totalNetProfitFen: Fen;
  status: 'COMPUTED' | 'NON_POSITIVE_TOTAL_PROFIT' | 'NO_POSITIVE_CONTRIBUTION';
}

/**
 * The contribution concentration: the largest POSITIVE contribution over the
 * total net profit.
 *
 * A total net profit that is not positive yields a null concentration and
 * the explicit status `NON_POSITIVE_TOTAL_PROFIT`; the negatives are never
 * dropped.
 */
export function computeConcentration(contributions: readonly Contribution[]): ConcentrationResult {
  contributions.forEach((contribution, index) => assertFen(contribution.netContributionFen, `contributions[${index}].netContributionFen`));
  const totalNetProfitFen = exactFen(contributions.map((contribution) => contribution.netContributionFen), 'totalNetProfitFen');
  const positives = contributions.filter((c) => c.netContributionFen > 0).sort((a, b) => b.netContributionFen - a.netContributionFen);
  const largest = positives[0];
  if (!(totalNetProfitFen > 0)) {
    return {
      concentration: null,
      largestPositiveKey: largest?.key ?? null,
      largestPositiveFen: largest?.netContributionFen ?? 0,
      totalNetProfitFen,
      status: 'NON_POSITIVE_TOTAL_PROFIT',
    };
  }
  if (!largest) {
    return { concentration: null, largestPositiveKey: null, largestPositiveFen: 0, totalNetProfitFen, status: 'NO_POSITIVE_CONTRIBUTION' };
  }
  return {
    concentration: largest.netContributionFen / totalNetProfitFen,
    largestPositiveKey: largest.key,
    largestPositiveFen: largest.netContributionFen,
    totalNetProfitFen,
    status: 'COMPUTED',
  };
}

export interface ArmDifferenceInput {
  /** the label of the compared arms */
  label: ArmDifferenceLabel;
  /** the differences of the shared dimensions; they must all be empty */
  sharedDimensionDifferences: ReadonlyArray<{ dimension: string; left: string; right: string }>;
}

/**
 * The arm difference contract.
 *
 * The dimension each label may explain is FIXED INSIDE the label: a caller
 * may not pass it, so a satellite difference can never be presented as the
 * build difference.
 */
export function assertArmDifferenceIsExplainable(input: ArmDifferenceInput): void {
  const allowedDimension = ARM_DIFFERENCE_LABELS[input.label];
  if (!allowedDimension) {
    throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the arm difference label ${input.label} is unknown`, { label: input.label });
  }
  const offending = input.sharedDimensionDifferences.filter((d) => d.dimension !== allowedDimension && d.left !== d.right);
  if (offending.length > 0) {
    throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the arms differ in a shared dimension: ${offending.map((d) => `${d.dimension} (${d.left} vs ${d.right})`).join('; ')}`, {
      label: input.label, allowedDimension, offending,
    });
  }
}

/**
 * Apply a dividend tax rate to a gross dividend amount.
 *
 * The rate is a PARAMETER: the frozen protocol leaves the real main rate
 * open (`GAP-P4-TAX-001`), so the readiness layer implements the arithmetic
 * and the synthetic 0 %/10 %/20 % vectors, and never chooses the real rate.
 */
export function applyDividendTax(grossFen: Fen, ratePct: number): { taxFen: Fen; netFen: Fen } {
  assertFen(grossFen, 'grossFen');
  if (!Number.isFinite(ratePct) || ratePct < 0 || ratePct > 100) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the dividend tax rate ${String(ratePct)} is not a percentage`, { ratePct });
  }
  if (!Number.isSafeInteger(ratePct)) throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the tax rate ${ratePct} is not an exact integer percent`, { ratePct });
  const taxFen = assertFen(Number((BigInt(grossFen) * BigInt(ratePct) + 50n) / 100n), 'taxFen');
  return { taxFen, netFen: subtractFen(grossFen, taxFen, 'netFen') };
}
